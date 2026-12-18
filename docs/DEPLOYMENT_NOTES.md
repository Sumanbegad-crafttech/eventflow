# EventFlow — Deployment Notes (Vercel + Neon + Shopify Production)

> **Status:** Prepared in Phase 10 (not yet deployed). **Do not store real `.env` secrets in this file.** Local dev continues using `.env` + `shopify app dev` against local PostgreSQL; gitignored `.env.production` holds a local reference copy of Vercel/Neon variables.

---

## 1. Environment Variables

Set these in **Vercel → Project → Settings → Environment Variables** (Production / Preview):

| Variable | Required | Where Used | Notes |
|---|---|---|---|
| `SHOPIFY_API_KEY` | Yes | Remix/React Router runtime & Vite | Client ID of your **Production** Partner app (`shopify.app.production.toml` `client_id`) |
| `SHOPIFY_API_SECRET` | Yes | Runtime HMAC & OAuth | Client Secret of your Production Partner app |
| `SCOPES` | Yes | Runtime OAuth | Exact match to TOML: `read_orders,read_products` |
| `SHOPIFY_APP_URL` | Yes | Runtime + `vite.config.ts` | Canonical HTTPS URL with **no trailing slash**, e.g. `https://eventflow-gamma-five.vercel.app` |
| `DATABASE_URL` | Yes | Prisma Client runtime | Neon **pooled** URL (`-pooler` hostname) with `?sslmode=require&pgbouncer=true&connection_limit=5` |
| `DIRECT_URL` | Yes | Prisma CLI (`prisma migrate deploy`) | Neon **direct / unpooled** URL (no `-pooler` suffix) with `?sslmode=require` (in Neon Vercel integration this comes from `DATABASE_URL_UNPOOLED` — ensure `DIRECT_URL` is also set!) |
| `NODE_ENV` | Recommended | Runtime | Vercel sets `production` automatically |
| `SHOP_CUSTOM_DOMAIN` | Optional | `app/shopify.server.ts` | Leave unset unless a custom shop domain override is explicitly required |
| `SUPPORT_EMAIL` | Recommended | `/privacy`, `/terms`, `/support` | Public support email displayed on legal & support pages (no personal email hard-coded) |
| `LEGAL_ENTITY_NAME` | Optional | `/privacy`, `/terms`, `/support` | Registered business or operator name shown on legal & support pages |
| `BILLING_TEST_MODE` | Required | `app/lib/plans.ts` | Defaults to `true` (Shopify test charges only); set `false` only after live App Store billing approval |
| `APP_INSTALL_URL` | Optional | `app/routes/_index/route.tsx` | Public HTTPS Shopify App Store install URL for the landing page CTAs (shows `"Coming soon"` when unset) |
| `TEST_DATABASE_URL` | Local only | `vitest` (`tests/globalSetup.ts`) | Never set in Vercel; local `_test` PostgreSQL DB only |

---

## 2. Build, Migration & Health Commands

- **Vercel Preset Switch (`react-router.config.ts`):**
  - Activates `@vercel/react-router`'s `vercelPreset()` automatically when `VERCEL=1` / `VERCEL_ENV` is set (or `REACT_ROUTER_VERCEL=1` locally), while keeping standard `./build/server/index.js` builds for `npm run start` (`react-router-serve`) and `Dockerfile` (`npm run docker-start`).
- **Vercel Build & Migrate (`vercel.json`):**
  - `"regions": ["iad1"]` — pins Vercel Functions to US East (`iad1`) alongside Neon `us-east-1` (`aws.neon.tech`).
  - `"buildCommand": "npx prisma generate && npx prisma migrate deploy && npm run build"` — generates Prisma Client and applies forward-only PostgreSQL migrations via `DIRECT_URL` during every release (never uses `migrate dev` or `db push`).
- **`package.json` Scripts:**
  - `npm run postinstall`: `prisma generate`
  - `npm run build`: `prisma generate && react-router build`
  - `npm run start`: `react-router-serve ./build/server/index.js` (Node / Docker production path)
  - `npm run docker-start`: `npm run setup && npm run start` (Docker container unaffected)
- **Health Endpoint:**
  - `GET /healthz`: unauthenticated HTTP `200` (`{"ok":true,"service":"eventflow"}`, `Cache-Control: no-store`, zero customer data or secrets).
  - `GET /healthz?check=db`: optional database readiness ping (`SELECT 1`; returns `200` when healthy or `503` if PostgreSQL cannot be reached).

---

## 3. What Changes Between Dev (`shopify.app.toml`) & Production (`shopify.app.production.toml`)

| Setting | Local Dev (`shopify.app.toml`) | Production (`shopify.app.production.toml`) |
|---|---|---|
| Partner App (`client_id`) | Dev app Client ID | **Separate** Production Partner app Client ID (`shopify app config link --config production`) |
| `name` | `EventFlow` (dev) | `EventFlow` (production listing name) |
| `application_url` | Managed dynamically by `shopify app dev` Cloudflare tunnel | `https://eventflow-gamma-five.vercel.app` |
| `[auth] redirect_urls` | Dev tunnel `/api/auth` | Production `/auth/callback`, `/auth/shopify/callback`, `/api/auth` on Vercel domain |
| `[webhooks]` | Relative paths routed to tunnel | Same relative paths (`orders/create`, `orders/updated`, `app/uninstalled`, `app/scopes_update`, GDPR compliance topics) resolved against production `application_url` |
| `[access_scopes]` | `read_orders,read_products` | `read_orders,read_products` |
| `embedded` | `true` | `true` |

> **Why a separate Production Client ID matters:** If you link production and dev to the same `client_id`, running `shopify app dev` will overwrite your production app's `application_url` in Shopify Partners with a temporary `trycloudflare.com` tunnel URL, breaking live merchants.

---

## 4. Linux / Serverless Pre-Deploy Checklist

- [x] **No hardcoded dev URLs, store domains, or Windows paths** in `app/`, `extensions/`, or `prisma/` (`eventflow-dev-store`, `trycloudflare`, `D:\EventFlow`, `C:\Users` verified absent).
- [x] **Case-sensitive POSIX imports:** all route/model/component filenames and imports match exact casing on Linux build containers.
- [x] **Single `PrismaClient` reuse (`app/db.server.ts`):** `globalThis.prismaGlobal` caches `PrismaClient` in **production** too (no connection leak per warm container).
- [x] **`PrismaSessionStorage` pooling compatibility (`app/shopify.server.ts`):** works over PgBouncer transaction pool (`?sslmode=require&pgbouncer=true&connection_limit=5`).
- [x] **Webhook 5s budget protection (`app/services/orders.server.ts`):** `fetchProductTagsForWebhookPayload` skips Admin GraphQL when `_eventflow` line item property is present and enforces a `2500ms` timeout fallback if product tags are fetched.
- [x] **Order sync timeout guard (`syncRecentShopifyOrders`):** paginates `first: 25`, defaults `maxPages = 4` (`100` orders max per trigger), and stops cleanly before `20_000ms` elapsed.
- [x] **Docker compatibility intact:** `Dockerfile`, `npm run docker-start`, `npm run setup`, and `npm run start` continue producing `./build/server/index.js`.

---

## 5. Step-by-Step Beginner Runbook (Neon + Vercel + Shopify Production)

1. **Prepare Neon PostgreSQL:**
   - Open your Neon project (`us-east-1`, region matching Vercel `iad1`).
   - Copy the **Pooled** connection string (`-pooler` in hostname), ensure it has `?sslmode=require&pgbouncer=true&connection_limit=5` → save for `DATABASE_URL`.
   - Copy the **Direct / Unpooled** connection string (`DATABASE_URL_UNPOOLED`, no `-pooler` suffix) with `?sslmode=require` → save for `DIRECT_URL`.
2. **Create a Separate Production App in Shopify Partners:**
   - Go to **Shopify Partners Dashboard → Apps → Create app → Create app manually** (e.g. `EventFlow`).
   - Note the new **Client ID** (`SHOPIFY_API_KEY`) and **Client secret** (`SHOPIFY_API_SECRET`).
   - Locally inside `D:\EventFlow\event-flow`, link the new app to `shopify.app.production.toml`:
     ```powershell
     npx shopify app config link --config production
     ```
     Select your **new** Production app (not your dev app) so `shopify.app.production.toml` gets the production `client_id` while `shopify.app.toml` keeps your dev `client_id`.
3. **Configure & Deploy on Vercel:**
   - Import the GitHub repo (`Sumanbegad-crafttech/eventflow`, root directory `event-flow` if prompted, Node `22.x` / `24.x`).
   - Add all Environment Variables from Section 1 (`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `SHOPIFY_APP_URL`, `DATABASE_URL`, `DIRECT_URL`).
   - Trigger the Vercel deployment from GitHub `main`. Vercel runs `vercel.json` (`npx prisma generate && npx prisma migrate deploy && npm run build`) with `VERCEL=1` (activating `vercelPreset()`).
   - Open `https://eventflow-gamma-five.vercel.app/healthz` and `https://eventflow-gamma-five.vercel.app/healthz?check=db` to confirm both return HTTP `200` `"ok"`.
4. **Push Shopify Production Config & Extension:**
   - From `D:\EventFlow\event-flow`, deploy app config, webhooks, and the `eventflow-booking` Theme App Extension to Shopify:
     ```powershell
     npx shopify app deploy --config production
     ```
   - Verify URLs in Partner Dashboard match `https://eventflow-gamma-five.vercel.app`, then install the production app on a clean test store, complete Protected Customer Data (PCD) access setup in Partner Dashboard, add the Theme App Extension block, and test an end-to-end Bogus Gateway booking.

---

## 6. Rollback Plan

- **Application Code Rollback:** In **Vercel Dashboard → Deployments**, select the previous working deployment and click **Instant Rollback**.
- **Shopify Config Rollback:** Re-deploy a prior release of `shopify.app.production.toml` from git history via `npx shopify app deploy --config production` (or update URLs in Partner Dashboard).
- **Database Migration Safety:** Never run destructive down-migrations automatically; keep Prisma migrations additive / backward-compatible (expand-then-contract) so an app rollback on Vercel remains compatible with the current Neon schema.

---

## 7. Honest List of Serverless Risks for EventFlow

1. **Cold Starts + Neon Wake-Up vs Shopify 5-Second Webhook Timeout:** On Vercel Hobby or after Neon auto-suspend (~5 min idle on free/launch tiers), the very first webhook request after inactivity can spend `1.5–4s` initializing Node, Prisma, and waking Neon. Shopify retries timed-out webhooks automatically (and EventFlow handles duplicate deliveries idempotently), but sustained production traffic benefits from Neon keep-warm / paid compute (`suspend_timeout` disabled) + Fluid Compute.
2. **Synchronous Webhook & Sync Execution (No Background Queue Yet):** Webhook routes (`orders/create`, `orders/updated`) verify HMAC and write to PostgreSQL inline; fallback tagged-product orders make one bounded `2500ms` Admin GraphQL request before DB write. Manual **Sync Shopify orders** caps at `4` pages (`100` orders) / `20s`, so very high-volume historical backfills would require clicking Sync again or moving to a queue later.
3. **PgBouncer Transaction Pooling Constraints:** All runtime Prisma queries must avoid session-level temp tables or advisory locks over `-pooler`; long-running or interactive migrations must use `DIRECT_URL`. (EventFlow's `SELECT ... FOR UPDATE` vendor availability check runs inside a short single transaction, which is supported by PgBouncer transaction mode.)
4. **Separate Theme Extension Deploy Cycle:** Pushing code to GitHub redeploys the Node/React Router app on Vercel, **not** `extensions/eventflow-booking/`. Extension updates always require `npx shopify app deploy --config production`.
5. **Local `.env` vs Vercel Integration Env Names:** Vercel's Neon integration creates `DATABASE_URL_UNPOOLED` by default; `DIRECT_URL` must be mapped explicitly in Vercel env vars so `prisma migrate deploy` runs against the unpooled host rather than PgBouncer.
