# Accounts and game API
NestJS + PostgreSQL. From repository root: copy .env.example to .env, docker compose up -d --wait, npm ci, npm run db:migrate, npm run dev:api. In a second terminal run npm run dev and use the exact APP_ORIGIN. To test, use a disposable database: npm run test:api.

POST /api/v1/auth/register, /auth/login, /auth/logout, /auth/logout-all and GET /api/v1/me. Browser mutations require the configured exact Origin, including login and logout. Passwords are hashed with Argon2id; opaque sessions have SHA-256 hashes in the database; session cookie is HttpOnly, SameSite=Lax and Secure with __Host- prefix in production. Login replaces the previous cookie's session. SQL is parameterized; registration is transactional. No real secrets are committed.

This is a development foundation, not a production-ready identity service. Email verification, password recovery, deployment-level traffic controls, expired-session cleanup, account deletion, audit logs and abuse controls are outstanding. No ranked online play until verification/abuse protections exist. No cross-origin deployment: proxy API and static client on the same HTTPS origin. Do not expose the local database or development credentials to the public internet.

See [deployment](../../docs/deployment.md) for the production Postgres write budgets, origin, proxy and readiness settings.

## Optional Stockfish engine
Set `STOCKFISH_PATH` to an absolute path of a trusted native Stockfish executable. `GET /api/v1/ai/status` reports configuration, not a health check. `POST /api/v1/ai/move` requires a signed-in account and exact Origin; body `{moves:["e2e4"],difficulty:"hard"}` contains standard-start UCI history (max 400 plies). The backend replays and validates history, starts the engine without a shell, sets Threads=1 and Hash=16, limits computation and verifies the returned move. The local worker is the fallback. Do not expose the engine service before adding deployment-level CPU/memory isolation and distributed abuse protections.
