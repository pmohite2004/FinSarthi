import { Document, Model, model, models, Schema, Types } from 'mongoose';

export type UserRole = 'USER' | 'ADMIN';
export type AssetClass = 'MUTUAL_FUND' | 'EQUITY' | 'GOLD' | 'FD' | 'CASH';

export interface UserRecord extends Document {
  email: string;
  passwordHash: string;
  role: UserRole;
}

export interface InstrumentRecord extends Document {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  price: number;
}

export interface HoldingRecord extends Document {
  userId: Types.ObjectId;
  instrumentId: Types.ObjectId;
  quantity: number;
  investedAmount: number;
}

export interface LedgerRecord extends Document {
  userId: Types.ObjectId;
  instrumentId: Types.ObjectId;
  type: 'BUY' | 'SELL' | 'SIP' | 'ADJUSTMENT';
  quantityChange: number;
  amountChange: number;
  source: string;
  referenceId?: string;
}

export interface GoalRecord extends Document {
  userId: Types.ObjectId;
  name: string;
  targetAmount: number;
  targetDate: Date;
  monthlyContribution: number;
  expectedReturnPercent: number;
  linkedInstrumentId?: Types.ObjectId;
}

export interface PriceAlertRecord extends Document {
  userId: Types.ObjectId;
  instrumentId: Types.ObjectId;
  direction: 'ABOVE' | 'BELOW';
  targetPrice: number;
  isActive: boolean;
}

export interface SimOrderRecord extends Document {
  userId: Types.ObjectId;
  instrumentId: Types.ObjectId;
  side: 'BUY' | 'SELL';
  quantity: number;
  amount: number;
  status: 'PLACED' | 'SETTLED' | 'REJECTED';
  settledAt?: Date;
}

export interface WebhookEventRecord extends Document {
  eventId: string;
  orderId: Types.ObjectId;
  processedAt: Date;
}

export interface NotificationRecord extends Document {
  userId: Types.ObjectId;
  title: string;
  body: string;
  readAt?: Date;
}

export interface ReconReportRecord extends Document {
  status: 'MATCHED' | 'MISMATCH';
  checkedUsers: number;
  checkedHoldings: number;
  differences: unknown[];
}

export interface JobRunRecord extends Document {
  name: string;
  status: 'SUCCEEDED' | 'FAILED';
  startedAt: Date;
  finishedAt: Date;
  details?: Record<string, unknown>;
}

export interface ValuationSnapshotRecord extends Document {
  userId: Types.ObjectId;
  totalValue: number;
}

export interface EmailLogRecord extends Document {
  userId: Types.ObjectId;
  kind: 'PORTFOLIO_SUMMARY' | 'SIP_REMINDER' | 'PRICE_ALERT' | 'GOAL_MILESTONE';
  status: 'SIMULATED' | 'FAILED';
  attemptedAt: Date;
}

const userSchema = new Schema<UserRecord>({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['USER', 'ADMIN'], required: true, default: 'USER' },
}, { timestamps: true });

const instrumentSchema = new Schema<InstrumentRecord>({
  symbol: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true },
  assetClass: { type: String, enum: ['MUTUAL_FUND', 'EQUITY', 'GOLD', 'FD', 'CASH'], required: true },
  price: { type: Number, required: true, min: 0 },
}, { timestamps: true });

const holdingSchema = new Schema<HoldingRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  instrumentId: { type: Schema.Types.ObjectId, ref: 'Instrument', required: true },
  quantity: { type: Number, required: true, min: 0 },
  investedAmount: { type: Number, required: true, min: 0 },
}, { timestamps: true });
holdingSchema.index({ userId: 1, instrumentId: 1 }, { unique: true });

const ledgerSchema = new Schema<LedgerRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  instrumentId: { type: Schema.Types.ObjectId, ref: 'Instrument', required: true },
  type: { type: String, enum: ['BUY', 'SELL', 'SIP', 'ADJUSTMENT'], required: true },
  quantityChange: { type: Number, required: true },
  amountChange: { type: Number, required: true },
  source: { type: String, required: true },
  referenceId: { type: String },
}, { timestamps: true });
ledgerSchema.index(
  { source: 1, referenceId: 1 },
  { unique: true, partialFilterExpression: { source: 'SCHEDULED_SIP' } },
);

const goalSchema = new Schema<GoalRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true },
  targetAmount: { type: Number, required: true, min: 1 },
  targetDate: { type: Date, required: true },
  monthlyContribution: { type: Number, required: true, min: 0 },
  expectedReturnPercent: { type: Number, required: true, min: 0 },
  linkedInstrumentId: { type: Schema.Types.ObjectId, ref: 'Instrument' },
}, { timestamps: true });

const priceAlertSchema = new Schema<PriceAlertRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  instrumentId: { type: Schema.Types.ObjectId, ref: 'Instrument', required: true },
  direction: { type: String, enum: ['ABOVE', 'BELOW'], required: true },
  targetPrice: { type: Number, required: true, min: 0 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

const simOrderSchema = new Schema<SimOrderRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  instrumentId: { type: Schema.Types.ObjectId, ref: 'Instrument', required: true },
  side: { type: String, enum: ['BUY', 'SELL'], required: true },
  quantity: { type: Number, required: true, min: 0.000001 },
  amount: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['PLACED', 'SETTLED', 'REJECTED'], required: true, default: 'PLACED' },
  settledAt: { type: Date },
}, { timestamps: true });

const webhookEventSchema = new Schema<WebhookEventRecord>({
  eventId: { type: String, required: true, unique: true },
  orderId: { type: Schema.Types.ObjectId, ref: 'SimOrder', required: true },
  processedAt: { type: Date, required: true },
}, { timestamps: true });

const notificationSchema = new Schema<NotificationRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  readAt: { type: Date },
}, { timestamps: true });

const reconReportSchema = new Schema<ReconReportRecord>({
  status: { type: String, enum: ['MATCHED', 'MISMATCH'], required: true },
  checkedUsers: { type: Number, required: true, min: 0 },
  checkedHoldings: { type: Number, required: true, min: 0 },
  differences: { type: [Object], default: [] },
}, { timestamps: true });

const jobRunSchema = new Schema<JobRunRecord>({
  name: { type: String, required: true, index: true },
  status: { type: String, enum: ['SUCCEEDED', 'FAILED'], required: true },
  startedAt: { type: Date, required: true },
  finishedAt: { type: Date, required: true },
  details: { type: Schema.Types.Mixed },
}, { timestamps: true });

const valuationSnapshotSchema = new Schema<ValuationSnapshotRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  totalValue: { type: Number, required: true, min: 0 },
}, { timestamps: true });

const emailLogSchema = new Schema<EmailLogRecord>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['PORTFOLIO_SUMMARY', 'SIP_REMINDER', 'PRICE_ALERT', 'GOAL_MILESTONE'], required: true },
  status: { type: String, enum: ['SIMULATED', 'FAILED'], required: true },
  attemptedAt: { type: Date, required: true },
}, { timestamps: true });

function getModel<T extends Document>(name: string, schema: Schema<T>): Model<T> {
  return (models[name] as Model<T> | undefined) ?? model<T>(name, schema);
}

export const UserModel = getModel('User', userSchema);
export const InstrumentModel = getModel('Instrument', instrumentSchema);
export const HoldingModel = getModel('Holding', holdingSchema);
export const LedgerModel = getModel('LedgerEntry', ledgerSchema);
export const GoalModel = getModel('Goal', goalSchema);
export const PriceAlertModel = getModel('PriceAlert', priceAlertSchema);
export const SimOrderModel = getModel('SimOrder', simOrderSchema);
export const WebhookEventModel = getModel('WebhookEvent', webhookEventSchema);
export const NotificationModel = getModel('Notification', notificationSchema);
export const ReconReportModel = getModel('ReconReport', reconReportSchema);
export const JobRunModel = getModel('JobRun', jobRunSchema);
export const ValuationSnapshotModel = getModel('ValuationSnapshot', valuationSnapshotSchema);
export const EmailLogModel = getModel('EmailLog', emailLogSchema);
