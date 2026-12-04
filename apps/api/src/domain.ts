import { Types } from 'mongoose';
import { HttpError } from './http';
import {
  EmailLogModel,
  GoalModel,
  GoalRecord,
  HoldingModel,
  InstrumentModel,
  JobRunModel,
  LedgerModel,
  NotificationModel,
  PriceAlertModel,
  ReconReportModel,
  SimOrderModel,
  UserModel,
  ValuationSnapshotModel,
  WebhookEventModel,
} from './schemas';
import { monthlySipNeeded, sipFutureValue, sipGap } from './math';

type GoalProjection = {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  targetAmount: number;
  targetDate: Date;
  monthlyContribution: number;
  expectedReturnPercent: number;
  linkedInstrumentId?: Types.ObjectId;
  currentValue: number;
  projectedValue: number;
  monthlyNeeded: number;
  monthlyGap: number;
};

export async function listInstruments() {
  return InstrumentModel.find().sort({ assetClass: 1, symbol: 1 }).lean();
}

export async function dashboard(userId: string) {
  const holdings = await HoldingModel.find({ userId }).lean();
  const instruments = await InstrumentModel.find({ _id: { $in: holdings.map((holding) => holding.instrumentId) } }).lean();
  const byId = new Map(instruments.map((instrument) => [instrument._id.toString(), instrument]));
  const details = holdings.map((holding) => {
    const instrument = byId.get(holding.instrumentId.toString());
    if (!instrument) throw new HttpError(500, `Instrument for holding ${holding._id} is missing`);
    return {
      id: holding._id.toString(),
      symbol: instrument.symbol,
      name: instrument.name,
      assetClass: instrument.assetClass,
      quantity: holding.quantity,
      investedAmount: holding.investedAmount,
      currentPrice: instrument.price,
      currentValue: roundMoney(holding.quantity * instrument.price),
    };
  });
  const totalValue = roundMoney(details.reduce((sum, item) => sum + item.currentValue, 0));
  const totalInvested = roundMoney(details.reduce((sum, item) => sum + item.investedAmount, 0));
  const byAssetClass = details.reduce<Record<string, number>>((summary, item) => {
    summary[item.assetClass] = roundMoney((summary[item.assetClass] ?? 0) + item.currentValue);
    return summary;
  }, {});
  return {
    simulationOnly: true,
    totalValue,
    totalInvested,
    profitLoss: roundMoney(totalValue - totalInvested),
    holdings: details,
    byAssetClass,
  };
}

export async function addHolding(userId: string, symbol: string, quantity: number) {
  const instrument = await findInstrument(symbol);
  const amount = roundMoney(quantity * instrument.price);
  const session = await HoldingModel.db.startSession();
  try {
    await session.withTransaction(async () => {
      await HoldingModel.findOneAndUpdate(
        { userId: new Types.ObjectId(userId), instrumentId: instrument._id },
        { $inc: { quantity, investedAmount: amount }, $setOnInsert: { userId, instrumentId: instrument._id } },
        { upsert: true, new: true, setDefaultsOnInsert: true, session },
      );
      await LedgerModel.create([{
        userId: new Types.ObjectId(userId),
        instrumentId: instrument._id,
        type: 'BUY',
        quantityChange: quantity,
        amountChange: amount,
        source: 'MANUAL_SIMULATION',
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return HoldingModel.findOne({ userId, instrumentId: instrument._id }).lean();
}

export async function listGoals(userId: string): Promise<GoalProjection[]> {
  const goals = await GoalModel.find({ userId }).lean();
  const holdings = await HoldingModel.find({ userId }).lean();
  const instruments = await InstrumentModel.find({ _id: { $in: holdings.map((holding) => holding.instrumentId) } }).lean();
  const priceById = new Map(instruments.map((instrument) => [instrument._id.toString(), instrument.price]));
  return goals.map((goal): GoalProjection => {
    const linkedHolding = goal.linkedInstrumentId
      ? holdings.find((holding) => holding.instrumentId.toString() === goal.linkedInstrumentId?.toString())
      : undefined;
    const currentValue = linkedHolding
      ? linkedHolding.quantity * (priceById.get(linkedHolding.instrumentId.toString()) ?? 0)
      : 0;
    const remaining = Math.max(0, goal.targetAmount - currentValue);
    const months = monthsUntil(goal.targetDate);
    return {
      ...goal,
      currentValue: roundMoney(currentValue),
      projectedValue: roundMoney(sipFutureValue(goal.monthlyContribution, goal.expectedReturnPercent, months) + currentValue),
      monthlyNeeded: roundMoney(monthlySipNeeded(remaining, goal.expectedReturnPercent, months)),
      monthlyGap: roundMoney(sipGap(remaining, goal.monthlyContribution, goal.expectedReturnPercent, months)),
    };
  });
}

export async function createGoal(userId: string, input: {
  name: string;
  targetAmount: number;
  targetDate: string;
  monthlyContribution: number;
  expectedReturnPercent: number;
  linkedSymbol?: string;
}): Promise<GoalRecord> {
  const linkedInstrument = input.linkedSymbol ? await findInstrument(input.linkedSymbol) : undefined;
  return GoalModel.create({
    userId: new Types.ObjectId(userId),
    name: input.name.trim(),
    targetAmount: input.targetAmount,
    targetDate: new Date(input.targetDate),
    monthlyContribution: input.monthlyContribution,
    expectedReturnPercent: input.expectedReturnPercent,
    linkedInstrumentId: linkedInstrument?._id,
  });
}

export async function createAlert(userId: string, input: { symbol: string; direction: 'ABOVE' | 'BELOW'; targetPrice: number }) {
  const instrument = await findInstrument(input.symbol);
  return PriceAlertModel.create({
    userId: new Types.ObjectId(userId),
    instrumentId: instrument._id,
    direction: input.direction,
    targetPrice: input.targetPrice,
    isActive: true,
  });
}

export async function createOrder(userId: string, input: { symbol: string; side: 'BUY' | 'SELL'; quantity: number }) {
  const instrument = await findInstrument(input.symbol);
  if (input.side === 'SELL') {
    const holding = await HoldingModel.findOne({ userId, instrumentId: instrument._id }).lean();
    if (!holding || holding.quantity < input.quantity) {
      throw new HttpError(400, 'Sell quantity exceeds the simulated holding');
    }
  }
  return SimOrderModel.create({
    userId: new Types.ObjectId(userId),
    instrumentId: instrument._id,
    side: input.side,
    quantity: input.quantity,
    amount: roundMoney(input.quantity * instrument.price),
    status: 'PLACED',
  });
}

export async function settleOrder(userId: string, orderId: string, eventId: string) {
  if (await WebhookEventModel.exists({ eventId })) {
    return { duplicate: true, status: 'SETTLED', message: 'Event already processed (idempotency)' };
  }
  const session = await SimOrderModel.db.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await SimOrderModel.findOne({ _id: orderId, userId }).session(session);
      if (!order) throw new HttpError(404, 'Simulated order not found');
      if (order.status !== 'PLACED') throw new HttpError(409, 'Order is not awaiting settlement');
      const instrument = await InstrumentModel.findById(order.instrumentId).session(session);
      if (!instrument) throw new HttpError(404, 'Order instrument not found');

      await WebhookEventModel.create([{ eventId, orderId: order._id, processedAt: new Date() }], { session });
      const holdingFilter = { userId: order.userId, instrumentId: order.instrumentId };
      const holding = await HoldingModel.findOne(holdingFilter).session(session);
      if (order.side === 'SELL' && (!holding || holding.quantity < order.quantity)) {
        throw new HttpError(400, 'Sell quantity exceeds the simulated holding');
      }
      const basisDelta = roundMoney(order.side === 'BUY'
        ? order.amount
        : -((holding!.investedAmount / holding!.quantity) * order.quantity));
      const quantityChange = order.side === 'BUY' ? order.quantity : -order.quantity;
      if (order.side === 'BUY') {
        await HoldingModel.findOneAndUpdate(
          holdingFilter,
          { $inc: { quantity: order.quantity, investedAmount: order.amount }, $setOnInsert: holdingFilter },
          { upsert: true, new: true, session, setDefaultsOnInsert: true },
        );
      } else {
        await HoldingModel.updateOne(
          holdingFilter,
          { $inc: { quantity: quantityChange, investedAmount: basisDelta } },
          { session },
        );
      }
      await LedgerModel.create([{
        userId: order.userId,
        instrumentId: order.instrumentId,
        type: order.side,
        quantityChange,
        amountChange: basisDelta,
        source: 'SIMULATED_SETTLEMENT',
        referenceId: eventId,
      }], { session });
      order.status = 'SETTLED';
      order.settledAt = new Date();
      await order.save({ session });
      await NotificationModel.create([{
        userId: order.userId,
        title: 'Simulated order settled',
        body: `${order.side} order for ${order.quantity} ${instrument.symbol} units was settled.`,
      }], { session });
    });
  } catch (error) {
    if (isDuplicateKey(error) && await WebhookEventModel.exists({ eventId })) {
      return { duplicate: true, status: 'SETTLED', message: 'Event already processed (idempotency)' };
    }
    throw error;
  } finally {
    await session.endSession();
  }
  const settled = await SimOrderModel.findById(orderId).select('status').lean();
  return { duplicate: false, status: settled?.status ?? 'SETTLED' };
}

export async function reconcile() {
  const [users, holdings, ledgerTotals, instruments] = await Promise.all([
    UserModel.find().select('_id').lean(),
    HoldingModel.find().lean(),
    LedgerModel.aggregate([
      { $group: {
        _id: { userId: '$userId', instrumentId: '$instrumentId' },
        quantity: { $sum: '$quantityChange' },
        investedAmount: { $sum: '$amountChange' },
      } },
    ]),
    InstrumentModel.find().lean(),
  ]);
  const ledgerByKey = new Map<string, { quantity: number; investedAmount: number }>(
    ledgerTotals.map((row) => [
      `${row._id.userId.toString()}:${row._id.instrumentId.toString()}`,
      { quantity: row.quantity as number, investedAmount: row.investedAmount as number },
    ]),
  );
  const holdingsByKey = new Map(holdings.map((holding) => [
    `${holding.userId.toString()}:${holding.instrumentId.toString()}`,
    holding,
  ]));
  const instrumentById = new Map(instruments.map((instrument) => [instrument._id.toString(), instrument]));
  const keys = new Set([...ledgerByKey.keys(), ...holdingsByKey.keys()]);
  const differences: Array<Record<string, unknown>> = [];
  for (const key of keys) {
    const holding = holdingsByKey.get(key);
    const ledger = ledgerByKey.get(key);
    const [userId, instrumentId] = key.split(':');
    const instrument = instrumentById.get(instrumentId);
    const holdingQty = holding?.quantity ?? 0;
    const ledgerQty = ledger?.quantity ?? 0;
    const holdingInvested = holding?.investedAmount ?? 0;
    const ledgerInvested = ledger?.investedAmount ?? 0;
    const quantityDiff = roundQuantity(holdingQty - ledgerQty);
    const investedDiff = roundMoney(holdingInvested - ledgerInvested);
    if (Math.abs(quantityDiff) > 0.000001 || Math.abs(investedDiff) > 0.01 || !instrument) {
      differences.push({
        userId,
        symbol: instrument?.symbol ?? 'UNKNOWN',
        holdingQty,
        ledgerQty,
        quantityDiff,
        holdingInvested: roundMoney(holdingInvested),
        ledgerInvested: roundMoney(ledgerInvested),
        investedDiff,
      });
    }
  }
  const status = differences.length === 0 ? 'MATCHED' : 'MISMATCH';
  const report = await ReconReportModel.create({
    status,
    checkedUsers: users.length,
    checkedHoldings: holdings.length,
    differences,
  });
  return {
    id: report.id,
    status,
    checkedUsers: users.length,
    checkedHoldings: holdings.length,
    differences,
    note: users.length === 0
      ? 'No users existed at audit time; no accounts were checked'
      : differences.length === 0
        ? 'Holdings match ledger for all instruments'
        : 'One or more holdings differ from ledger totals',
  };
}

export async function tamperHolding(holdingId: string, quantity: number) {
  const holding = await HoldingModel.findByIdAndUpdate(holdingId, { $set: { quantity } }, { new: true });
  if (!holding) throw new HttpError(404, 'Holding not found');
  return { id: holding.id, quantity: holding.quantity, warning: 'Admin-only test operation; ledger was not changed' };
}

export async function listAllHoldings() {
  return HoldingModel.find()
    .populate('userId', 'email')
    .populate('instrumentId', 'symbol name')
    .sort({ userId: 1 })
    .lean();
}

export async function repairHolding(holdingId: string) {
  const holding = await HoldingModel.findById(holdingId);
  if (!holding) throw new HttpError(404, 'Holding not found');
  const [totals] = await LedgerModel.aggregate([
    { $match: { userId: holding.userId, instrumentId: holding.instrumentId } },
    { $group: {
      _id: null,
      quantity: { $sum: '$quantityChange' },
      investedAmount: { $sum: '$amountChange' },
    } },
  ]);
  holding.quantity = totals?.quantity ?? 0;
  holding.investedAmount = totals?.investedAmount ?? 0;
  await holding.save();
  return { id: holding.id, quantity: holding.quantity, investedAmount: holding.investedAmount, status: 'REPAIRED_FROM_LEDGER' };
}

export async function runPriceUpdates() {
  const instruments = await InstrumentModel.find();
  for (const instrument of instruments) {
    instrument.price = roundMoney(Math.max(0.01, instrument.price * (1 + (Math.random() * 0.02 - 0.01))));
    await instrument.save();
  }
  return { updatedInstruments: instruments.length };
}

export async function runValuationSnapshots() {
  const users = await UserModel.find().select('_id').lean();
  for (const user of users) {
    const summary = await dashboard(user._id.toString());
    await ValuationSnapshotModel.create({ userId: user._id, totalValue: summary.totalValue });
    await EmailLogModel.create({
      userId: user._id,
      kind: 'PORTFOLIO_SUMMARY',
      status: 'SIMULATED',
      attemptedAt: new Date(),
    });
  }
  return { snapshottedUsers: users.length };
}

export async function runMonthlySip() {
  const goals = await GoalModel.find({ monthlyContribution: { $gt: 0 }, linkedInstrumentId: { $exists: true } });
  const period = new Date().toISOString().slice(0, 7);
  let applied = 0;
  for (const goal of goals) {
    if (!goal.linkedInstrumentId) continue;
    const referenceId = `${goal.id}:${period}`;
    if (await LedgerModel.exists({ source: 'SCHEDULED_SIP', referenceId })) continue;
    const instrument = await InstrumentModel.findById(goal.linkedInstrumentId);
    if (!instrument) continue;
    const quantity = roundQuantity(goal.monthlyContribution / instrument.price);
    const session = await GoalModel.db.startSession();
    try {
      const didApply = await session.withTransaction(async () => {
        if (await LedgerModel.exists({ source: 'SCHEDULED_SIP', referenceId }).session(session)) return false;
        await HoldingModel.findOneAndUpdate(
          { userId: goal.userId, instrumentId: instrument._id },
          { $inc: { quantity, investedAmount: goal.monthlyContribution }, $setOnInsert: { userId: goal.userId, instrumentId: instrument._id } },
          { upsert: true, new: true, session, setDefaultsOnInsert: true },
        );
        await LedgerModel.create([{
          userId: goal.userId,
          instrumentId: instrument._id,
          type: 'SIP',
          quantityChange: quantity,
          amountChange: goal.monthlyContribution,
          source: 'SCHEDULED_SIP',
          referenceId,
        }], { session });
        return true;
      });
      if (didApply) {
        await EmailLogModel.create({
          userId: goal.userId,
          kind: 'SIP_REMINDER',
          status: 'SIMULATED',
          attemptedAt: new Date(),
        });
        applied += 1;
      }
    } finally {
      await session.endSession();
    }
  }
  return { appliedGoals: applied };
}

export async function runPriceAlerts() {
  const alerts = await PriceAlertModel.find({ isActive: true });
  let triggered = 0;
  for (const alert of alerts) {
    const instrument = await InstrumentModel.findById(alert.instrumentId);
    if (!instrument) continue;
    const hit = alert.direction === 'ABOVE'
      ? instrument.price >= alert.targetPrice
      : instrument.price <= alert.targetPrice;
    if (!hit) continue;
    await NotificationModel.create({
      userId: alert.userId,
      title: 'Simulated price alert',
      body: `${instrument.symbol} reached ₹${instrument.price.toFixed(2)} (target ₹${alert.targetPrice.toFixed(2)}).`,
    });
    alert.isActive = false;
    await alert.save();
    await EmailLogModel.create({
      userId: alert.userId,
      kind: 'PRICE_ALERT',
      status: 'SIMULATED',
      attemptedAt: new Date(),
    });
    triggered += 1;
  }
  return { triggered };
}

export async function settlePendingOrders() {
  const orders = await SimOrderModel.find({ status: 'PLACED' }).select('_id userId').limit(100).lean();
  let settled = 0;
  for (const order of orders) {
    const result = await settleOrder(order.userId.toString(), order._id.toString(), `scheduled-${order._id.toString()}`);
    if (!result.duplicate) settled += 1;
  }
  return { settled };
}

export const jobOperations: Record<string, () => Promise<Record<string, unknown>>> = {
  'price-updates': runPriceUpdates,
  'valuation-snapshots': runValuationSnapshots,
  'monthly-sip': runMonthlySip,
  'price-alerts': runPriceAlerts,
  'pending-orders': settlePendingOrders,
  reconciliation: reconcile,
};

export async function runJob(name: string, operation: () => Promise<Record<string, unknown>>) {
  const startedAt = new Date();
  try {
    const details = await operation();
    await JobRunModel.create({ name, status: 'SUCCEEDED', startedAt, finishedAt: new Date(), details });
    return details;
  } catch (error) {
    await JobRunModel.create({
      name,
      status: 'FAILED',
      startedAt,
      finishedAt: new Date(),
      details: { error: error instanceof Error ? error.message : 'Unknown error' },
    });
    throw error;
  }
}

export async function findInstrument(symbol: string) {
  const instrument = await InstrumentModel.findOne({ symbol: symbol.trim().toUpperCase() });
  if (!instrument) throw new HttpError(404, `Instrument ${symbol} was not found`);
  return instrument;
}

function monthsUntil(date: Date): number {
  const now = new Date();
  return Math.max(0, (date.getFullYear() - now.getFullYear()) * 12 + date.getMonth() - now.getMonth() + (date.getDate() > now.getDate() ? 1 : 0));
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function isDuplicateKey(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
