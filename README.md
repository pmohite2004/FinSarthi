# FinSarthi

FinSarthi is a simulated personal-wealth dashboard. It brings sample mutual funds, equity, gold, fixed deposits, and cash into one view, with goals/SIP projections, price alerts, paper orders, and a traceable ledger.

**This project uses simulated data only. It does not connect to banks or brokers, move real money, execute real trades, or provide financial advice.**

## Stack

- **API:** Node.js, Express, TypeScript, MongoDB/Mongoose
- **Web:** React, TypeScript, Vite
- **Auth:** bcrypt password hashes, short-lived JWT access tokens, refresh tokens, and server-side role checks

## Run locally

Requirements: Node.js 20+ with npm, and Docker Desktop (or a MongoDB replica set).

1. Copy `.env.example` to `.env`. Change `JWT_SECRET` and demo passwords for any shared environment.
2. Start the local MongoDB replica set:

   ```powershell
   docker compose up -d
   ```

   The API uses MongoDB transactions for simulated order settlement and ledger updates, so a replica set is required.
3. Install dependencies and load demo accounts/data:

   ```powershell
   npm install
   npm run seed
   ```
4. Start the API and web app:

   ```powershell
   npm run dev
   ```

   - Web: <http://localhost:5173>
   - API health: <http://localhost:3000/api/health>
   - Demo user: `demo@finsarthi.local` / `DemoPass123!`
   - Admin: `admin@finsarthi.local` / `AdminPass123!`

Set `VITE_API_URL` if the web app needs to call an API at a different origin. `WEB_ORIGIN` controls API CORS. Configuration is read from the repository-root `.env`.

## Useful commands

```powershell
npm run build       # Type-check and build the API and web app
npm test            # API unit tests
npm run seed        # Idempotently create demo/admin users and simulated positions
```

The seed command does not overwrite existing user passwords, and it does not create duplicate seed ledger entries on repeat runs.

## Core behavior

- Holdings are summaries. The append-only ledger records each simulated acquisition, SIP, or settlement and is used by reconciliation.
- The admin reconciliation checks **all users**, reports how many users and holdings were examined, and compares quantity and invested amount against ledger totals. An audit of zero users is called out as such rather than being presented as a verified portfolio.
- Order settlement runs in a MongoDB transaction. A unique event ID makes repeated settlement deliveries idempotent.
- Admin tools include a deliberate holding-tamper action and repair-from-ledger action to demonstrate reconciliation.
- Six scheduled jobs update simulated prices, snapshot valuations, apply monthly SIPs, check price alerts, settle pending paper orders, and reconcile holdings. Job runs and simulated alert email attempts are recorded.
- Input bodies are strictly validated. Admin routes require an admin JWT role; protected routes require an access token.

## API outline

All routes are prefixed with `/api`.

| Area | Routes |
| --- | --- |
| Health/auth | `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh` |
| Portfolio | `GET /dashboard`, `GET/POST /holdings`, `GET /instruments`, `GET /ledger` |
| Planning | `GET/POST /goals`, `GET/POST /alerts` |
| Simulated orders | `GET/POST /orders`, `POST /orders/:id/settle` |
| Activity | `GET /notifications`, `PATCH /notifications/:id/read`, `GET /email-logs` |
| Admin | `POST /admin/reconciliation`, `GET /admin/reconciliation/reports`, tamper/repair holding routes, job controls and run history |

`scripts/reconciliation-demo.ps1` exercises the system-wide tamper → mismatch → repair → matched sequence, duplicate settlement handling, and auth/role checks against a locally running API.

## Limitations

Market prices and returns are illustrative and randomly simulated. SIP estimates assume a fixed annual return and are not forecasts. Email delivery is logged as simulated; there is no external mail provider. This is a local educational MVP, not production financial software.
