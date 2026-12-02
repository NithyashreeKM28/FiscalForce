# LIQUIDFLOW

LIQUIDFLOW is a local full-stack demonstration of customer cash requests, bank-side cash management, branch redistribution, and cash-van operations. It includes a persistent API/database, role-specific portals, a Leaflet/OpenStreetMap map, simulated GPS, Socket.IO updates, note denominations, QR collection tokens, and audit history.

All banks, accounts, balances, requests, history, and vehicle locations are fictional simulated data. No real bank integrations, withdrawals, transfers, or borrowing are connected.

## Run locally

In PowerShell:

```powershell
cd C:\Users\nithy\OneDrive\Desktop\nextgen
npm run setup
npm run dev
```

Open `http://localhost:5173`. The API listens on `http://localhost:4000`. Keep the terminal open while using the app; press `Ctrl+C` to stop both services.

For an already-installed workspace, use `npm run dev`. Database migrations run automatically on API startup. `npm run setup` installs the client/server dependencies and creates the seeded demo database.

## Demo credentials

Password for all demo users: `Demo@123`

| Portal | Email |
|---|---|
| Customer | `customer@liquiditylink.demo` |
| SBI bank administrator | `bank@liquidflow.demo` |
| Branch manager | `branch@liquidflow.demo` |
| Cash operations manager | `ops@liquidflow.demo` |
| Cash van driver | `driver1@liquidflow.demo` |
| Platform administrator | `platform@liquidflow.demo` |
| Other bank administrators | `bank1@liquidflow.demo` through `bank5@liquidflow.demo` |

## Demo workflow

1. Sign in as the customer. Three simulated accounts are linked to SBI, Canara Bank, and HDFC.
2. Submit a cash request; select an account, preferred branch, collection time, and denomination mix. A PDF/JPG/PNG may be attached.
3. If the branch is short, choose a suggested alternative branch.
4. Sign in as the bank administrator and approve or reject the request. Approval reserves both cash and notes and issues the customer a QR collection token.
5. In **My cash requests**, open the request timeline or collection QR. The bank verifies the token before cash is deducted and the request is completed.
6. Sign in as the cash operations manager. **Transfers** proposes surplus-to-shortage redistributions. Propose and approve one with an available vehicle/driver.
7. Sign in as the assigned driver. Confirm loading, start the journey, share actual device GPS with permission or use labelled simulated playback, then confirm arrival.
8. In **Transfers**, verify received notes to credit destination inventory and close the transfer.
9. The platform administrator can reset all demo data from **System overview**.

## Portals and operations

- **Customer:** simulated account linking, balance/limit validation, requests, branch comparison/map, document uploads, status history, notifications, and QR token.
- **Bank administrator:** tenant-scoped requests, approvals/rejections, liquidity/physical cash analysis, denominations, branch inventory, alerts, funding comparison, transfers, fleet map, and audit events.
- **Branch manager:** assigned-branch request, cash, inventory, and transfer operations. Bank-level liquidity/funding figures are restricted.
- **Cash operations manager:** branch redistribution recommendations, transfer authorization, van/driver assignment, fleet tracking, and receipt reconciliation.
- **Driver:** assigned trips, loading and dispatch confirmation, GPS updates, and arrival confirmation.
- **Platform administrator:** demo-data reset.

## Demo modeling notes

- The local database is SQLite with foreign keys, write-ahead logging, startup migrations, and transactional reservation/transfer updates. PostgreSQL/Prisma is not configured in this local build.
- Forecasting uses a clearly labelled weekday historical-average baseline with a simple month-end factor; demo history is simulated and must not be interpreted as real forecasting evidence.
- Funding options are illustrative records. The engine ranks eligible configured single options by cost and does not execute borrowing.
- OpenStreetMap provides map tiles. Branch and van coordinates are demo coordinates; device location requires user permission. Simulated GPS playback is explicitly identified. Routes on the map are straight-line visualizations; OSRM road routing is not connected.
- Account linking is a deterministic simulation and never requests real bank credentials, PINs, or OTPs.

## API reference

All protected routes use `Authorization: Bearer <JWT>`.

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET/POST/DELETE /api/customers/accounts`
- `POST /api/requests`, `GET /api/requests`, `PATCH /api/requests/:id/cancel`
- `POST /api/availability/compare`, `GET /api/customer/branches?bankId=...`
- `POST /api/requests/:id/documents`, `GET /api/requests/:id/history`, `GET /api/requests/:id/collection-token`
- `GET /api/bank/requests`, `POST /api/bank/requests/:id/approve`, `/reject`, `/respond`, `/complete`
- `GET /api/bank/liquidity/overview`, `/projections`, `/forecasts`, `POST /api/bank/liquidity/simulate`
- `GET /api/bank/branches`, `GET/PUT /api/bank/branches/:id/denominations`
- `GET /api/bank/transfers/recommendations`, `GET/POST /api/bank/transfers`, transfer approve/receive routes
- `GET /api/driver/trips`, driver load/start/GPS/arrival routes
- `GET /api/bank/fleet/map`, `GET /api/bank/alerts`, `GET /api/bank/audit`
- `POST /api/platform/reset-demo-data` (platform administrator only)

Socket.IO requires the same JWT in the connection auth payload. Events are scoped to the user's or bank's authorized room.

## Validation

```powershell
npm run build
npm --prefix server test
```

The backend runs migrations on startup. Re-seed with `npm --prefix server run seed` or clear/reseed via the platform administrator portal.
