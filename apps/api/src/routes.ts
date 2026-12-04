import { Router, Request, Response, NextFunction } from 'express';
import * as bcrypt from 'bcryptjs';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { z } from 'zod';
import { authenticate, currentUserId, getJwtSecret, requireAdmin } from './auth';
import {
  addHolding,
  createAlert,
  createGoal,
  createOrder,
  dashboard,
  jobOperations,
  listAllHoldings,
  listGoals,
  listInstruments,
  reconcile,
  repairHolding,
  runJob,
  settleOrder,
  tamperHolding,
} from './domain';
import { asyncRoute, HttpError, parseBody } from './http';
import {
  EmailLogModel,
  JobRunModel,
  LedgerModel,
  NotificationModel,
  PriceAlertModel,
  ReconReportModel,
  SimOrderModel,
  UserModel,
} from './schemas';

const credentialsSchema = z.object({
  email: z.string().email().max(254).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(8).max(128),
}).strict();
const quantitySchema = z.number().positive().max(1_000_000_000)
  .refine((value) => Number.isInteger(value * 1_000_000), 'Quantity supports at most six decimal places');
const holdingSchema = z.object({
  symbol: z.string().min(1).max(20),
  quantity: quantitySchema,
}).strict();
const goalSchema = z.object({
  name: z.string().trim().min(2).max(100),
  targetAmount: z.number().positive().max(1_000_000_000_000),
  targetDate: z.string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Expected a valid date')
    .refine((value) => value.slice(0, 10) >= new Date().toISOString().slice(0, 10), 'Target date cannot be in the past'),
  monthlyContribution: z.number().min(0).max(1_000_000_000),
  expectedReturnPercent: z.number().min(0).max(100),
  linkedSymbol: z.string().max(20).optional().or(z.literal('')),
}).strict();
const alertSchema = z.object({
  symbol: z.string().min(1).max(20),
  direction: z.enum(['ABOVE', 'BELOW']),
  targetPrice: z.number().min(0).max(1_000_000_000),
}).strict();
const orderSchema = z.object({
  symbol: z.string().min(1).max(20),
  side: z.enum(['BUY', 'SELL']),
  quantity: quantitySchema,
}).strict();
const settlementSchema = z.object({
  eventId: z.string().min(8).max(120),
}).strict();
const tamperSchema = z.object({
  quantity: z.number().min(0).max(1_000_000_000)
    .refine((value) => Number.isInteger(value * 1_000_000), 'Quantity supports at most six decimal places'),
}).strict();

export const authRouter = Router();
export const apiRouter = Router();

authRouter.post('/register', asyncRoute(async (request, response) => {
  const input = parseBody(credentialsSchema, request.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await UserModel.create({ email: input.email, passwordHash, role: 'USER' });
  response.status(201).json(await issueTokens(user.id, user.email, user.role));
}));

authRouter.post('/login', asyncRoute(async (request, response) => {
  const input = parseBody(credentialsSchema, request.body);
  const user = await UserModel.findOne({ email: input.email }).select('+passwordHash');
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new HttpError(401, 'Invalid email or password');
  }
  response.json(await issueTokens(user.id, user.email, user.role));
}));

authRouter.post('/refresh', asyncRoute(async (request, response) => {
  const input = z.object({ refreshToken: z.string().min(20) }).strict().parse(request.body);
  let payload: JwtPayload;
  try {
    const verified = jwt.verify(input.refreshToken, getJwtSecret());
    if (typeof verified === 'string') throw new Error('Invalid token');
    payload = verified;
  } catch {
    throw new HttpError(401, 'Invalid or expired refresh token');
  }
  if (payload.tokenType !== 'refresh' || typeof payload.sub !== 'string') {
    throw new HttpError(401, 'Refresh token required');
  }
  const user = await UserModel.findById(payload.sub).select('email role');
  if (!user) throw new HttpError(401, 'User no longer exists');
  response.json(await issueTokens(user.id, user.email, user.role));
}));

apiRouter.get('/health', (_request, response) => response.json({ status: 'ok', simulationOnly: true }));
apiRouter.use(authenticate);

apiRouter.get('/instruments', asyncRoute(async (_request, response) => {
  response.json(await listInstruments());
}));

apiRouter.get('/dashboard', asyncRoute(async (request, response) => {
  response.json(await dashboard(currentUserId(request)));
}));

apiRouter.get('/holdings', asyncRoute(async (request, response) => {
  const result = await dashboard(currentUserId(request));
  response.json(result.holdings);
}));

apiRouter.post('/holdings', asyncRoute(async (request, response) => {
  const input = parseBody(holdingSchema, request.body);
  response.status(201).json(await addHolding(currentUserId(request), input.symbol, input.quantity));
}));

apiRouter.get('/ledger', asyncRoute(async (request, response) => {
  const entries = await LedgerModel.find({ userId: currentUserId(request) })
    .populate('instrumentId', 'symbol name')
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  response.json(entries);
}));

apiRouter.get('/goals', asyncRoute(async (request, response) => {
  response.json(await listGoals(currentUserId(request)));
}));

apiRouter.post('/goals', asyncRoute(async (request, response) => {
  const input = parseBody(goalSchema, request.body);
  response.status(201).json(await createGoal(currentUserId(request), input));
}));

apiRouter.get('/alerts', asyncRoute(async (request, response) => {
  const alerts = await PriceAlertModel.find({ userId: currentUserId(request) })
    .populate('instrumentId', 'symbol name price')
    .sort({ createdAt: -1 })
    .lean();
  response.json(alerts);
}));

apiRouter.post('/alerts', asyncRoute(async (request, response) => {
  const input = parseBody(alertSchema, request.body);
  response.status(201).json(await createAlert(currentUserId(request), input));
}));

apiRouter.get('/orders', asyncRoute(async (request, response) => {
  const orders = await SimOrderModel.find({ userId: currentUserId(request) })
    .populate('instrumentId', 'symbol name price')
    .sort({ createdAt: -1 })
    .lean();
  response.json(orders);
}));

apiRouter.post('/orders', asyncRoute(async (request, response) => {
  const input = parseBody(orderSchema, request.body);
  response.status(201).json(await createOrder(currentUserId(request), input));
}));

apiRouter.post('/orders/:id/settle', asyncRoute(async (request, response) => {
  const input = parseBody(settlementSchema, request.body);
  response.json(await settleOrder(currentUserId(request), request.params.id, input.eventId));
}));

apiRouter.get('/notifications', asyncRoute(async (request, response) => {
  const notifications = await NotificationModel.find({ userId: currentUserId(request) })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  response.json(notifications);
}));

apiRouter.patch('/notifications/:id/read', asyncRoute(async (request, response) => {
  const notification = await NotificationModel.findOneAndUpdate(
    { _id: request.params.id, userId: currentUserId(request) },
    { $set: { readAt: new Date() } },
    { new: true },
  );
  if (!notification) throw new HttpError(404, 'Notification not found');
  response.json(notification);
}));

apiRouter.get('/email-logs', asyncRoute(async (request, response) => {
  response.json(await EmailLogModel.find({ userId: currentUserId(request) }).sort({ attemptedAt: -1 }).limit(100).lean());
}));

apiRouter.use('/admin', (request: Request, _response: Response, next: NextFunction) => {
  try {
    requireAdmin(request);
    next();
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/admin/reconciliation', asyncRoute(async (_request, response) => {
  response.json(await reconcile());
}));

apiRouter.get('/admin/holdings', asyncRoute(async (_request, response) => {
  response.json(await listAllHoldings());
}));

apiRouter.get('/admin/reconciliation/reports', asyncRoute(async (_request, response) => {
  response.json(await ReconReportModel.find().sort({ createdAt: -1 }).limit(50).lean());
}));

apiRouter.put('/admin/holdings/:id/tamper', asyncRoute(async (request, response) => {
  const input = parseBody(tamperSchema, request.body);
  response.json(await tamperHolding(request.params.id, input.quantity));
}));

apiRouter.post('/admin/holdings/:id/repair', asyncRoute(async (request, response) => {
  response.json(await repairHolding(request.params.id));
}));

apiRouter.post('/admin/jobs/:name', asyncRoute(async (request, response) => {
  const operation = jobOperations[request.params.name];
  if (!operation) throw new HttpError(404, `Unknown job: ${request.params.name}`);
  response.json(await runJob(request.params.name, operation));
}));

apiRouter.get('/admin/jobs/runs', asyncRoute(async (_request, response) => {
  response.json(await JobRunModel.find().sort({ createdAt: -1 }).limit(100).lean());
}));

function issueTokens(userId: string, email: string, role: 'USER' | 'ADMIN') {
  const claims = { sub: userId, email, role };
  const secret = getJwtSecret();
  return {
    accessToken: jwt.sign({ ...claims, tokenType: 'access' }, secret, { expiresIn: '2h' }),
    refreshToken: jwt.sign({ ...claims, tokenType: 'refresh' }, secret, { expiresIn: '7d' }),
    user: { id: userId, email, role },
  };
}
