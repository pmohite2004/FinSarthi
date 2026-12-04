import './config';
import * as bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { mongoUri } from './config';
import {
  GoalModel,
  HoldingModel,
  InstrumentModel,
  InstrumentRecord,
  LedgerModel,
  UserModel,
} from './schemas';

async function seed() {
  await mongoose.connect(mongoUri());
  try {
    const demoUser = await ensureUser(
      process.env.DEMO_USER_EMAIL ?? 'demo@finsarthi.local',
      process.env.DEMO_USER_PASSWORD ?? 'DemoPass123!',
      'USER',
    );
    await ensureUser(
      process.env.ADMIN_USER_EMAIL ?? 'admin@finsarthi.local',
      process.env.ADMIN_USER_PASSWORD ?? 'AdminPass123!',
      'ADMIN',
    );

    const catalog = [
      { symbol: 'SFCF', name: 'Sarthi Flexi Cap Fund', assetClass: 'MUTUAL_FUND', price: 142.5 },
      { symbol: 'INFY', name: 'Infosys Ltd (simulated)', assetClass: 'EQUITY', price: 1840 },
      { symbol: 'GOLD24K', name: '24K Gold (per gram)', assetClass: 'GOLD', price: 7200 },
      { symbol: 'FD5Y', name: 'Five-year fixed deposit (unit)', assetClass: 'FD', price: 1.08 },
      { symbol: 'CASH', name: 'Cash reserve (unit)', assetClass: 'CASH', price: 1 },
    ] as const;
    const saved = new Map<string, InstrumentRecord>();
    for (const instrument of catalog) {
      const current = await InstrumentModel.findOneAndUpdate(
        { symbol: instrument.symbol },
        { $set: instrument },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      if (!current) throw new Error(`Could not seed instrument ${instrument.symbol}`);
      saved.set(instrument.symbol, current);
    }

    const demoPositions = [['SFCF', 600], ['INFY', 8], ['GOLD24K', 12], ['FD5Y', 2500], ['CASH', 12000]] as const;
    for (const [symbol, quantity] of demoPositions) {
      const instrument = saved.get(symbol);
      if (!instrument) throw new Error(`Seed instrument ${symbol} is missing`);
      if (!await LedgerModel.exists({ userId: demoUser._id, instrumentId: instrument._id, source: 'SEED' })) {
        await LedgerModel.create({
          userId: demoUser._id,
          instrumentId: instrument._id,
          type: 'BUY',
          quantityChange: quantity,
          amountChange: roundMoney(quantity * instrument.price),
          source: 'SEED',
        });
      }
      const [totals] = await LedgerModel.aggregate([
        { $match: { userId: demoUser._id, instrumentId: instrument._id } },
        { $group: { _id: null, quantity: { $sum: '$quantityChange' }, investedAmount: { $sum: '$amountChange' } } },
      ]);
      await HoldingModel.findOneAndUpdate(
        { userId: demoUser._id, instrumentId: instrument._id },
        { $set: { quantity: totals?.quantity ?? 0, investedAmount: totals?.investedAmount ?? 0 } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }

    const fund = saved.get('SFCF');
    if (!fund) throw new Error('Seed fund is missing');
    await GoalModel.updateOne(
      { userId: demoUser._id, name: 'Home down payment' },
      {
        $setOnInsert: {
          userId: demoUser._id,
          name: 'Home down payment',
          targetAmount: 1800000,
          targetDate: new Date(new Date().getFullYear() + 5, new Date().getMonth(), 1),
          monthlyContribution: 12000,
          expectedReturnPercent: 8,
          linkedInstrumentId: fund._id,
        },
      },
      { upsert: true },
    );
    console.log(`Seed complete: ${demoUser.email}; admin ${process.env.ADMIN_USER_EMAIL ?? 'admin@finsarthi.local'}`);
  } finally {
    await mongoose.disconnect();
  }
}

async function ensureUser(emailInput: string, password: string, role: 'USER' | 'ADMIN') {
  if (password.length < 8) throw new Error(`Password for ${emailInput} must have at least 8 characters`);
  const email = emailInput.trim().toLowerCase();
  const user = await UserModel.findOne({ email });
  if (user) {
    if (user.role !== role) throw new Error(`Existing user ${email} has role ${user.role}, expected ${role}`);
    return user;
  }
  return UserModel.create({ email, passwordHash: await bcrypt.hash(password, 12), role });
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

void seed().catch((error: unknown) => {
  console.error('FinSarthi seed failed:', error);
  process.exitCode = 1;
});
