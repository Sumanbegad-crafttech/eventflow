# EventFlow — Project Progress

> **Current State and Next Step**
> - **Current State:** **Any-Page Booking Block, Floating App Embed & Zero-Total Custom Request Orders COMPLETE (2026-12-22)** on local `main` (not pushed). Completed: (1) `booking-form.liquid` works on any page via **Product to book** setting (merchant-only hint if empty off product pages), (2) **Floating booking button** app embed (`target: body`, hidden on cart/checkout, reuses section popup so never opens twice), (3) `After adding to cart` supports **Checkout (skip cart)**, (4) zero-total orders show **No amount set** instead of **Paid**, are never counted as received money, confirm/convert normally, and allow editing **Booking Amount** (`>= 0`) on Booking Detail, (5) unified `7`-day free trial across monthly & yearly plans (`64d0840`) and Bookings list compact Customer cell (`799481f`).
> - **Next Step:** Owner tests the any-page block, floating button, and 0-price Custom Event Request order on `shopify app dev`, pushes `main` (`git push`) when ready, runs `shopify app deploy` (dev) and `shopify app deploy --config production` (production), and fixes the known `/app/plans` 400 upgrade bug before launch.

**Tagline:** "From Booking to Celebration – Manage Every Event with EventFlow."  
**Overall Status:** Phase 11 + Owner Change Requests + Billing Policy Parts A–C Complete on Local `main` (2026-12-18).

---

## Development Roadmap

- [x] **Phase 1: Environment and Shopify App Setup** *(Completed 2026-12-08)*
  - [x] Tooling installed & verified (`node v26.14.0`, `npm 11.21.3`, `git 2.56.1`, `psql 19.0`, `shopify 5.2.2`)
  - [x] Scaffolded official React Router TypeScript app into `D:\EventFlow\event-flow`
  - [x] Verified embedded app load in Shopify Admin (`eventflow-dev-store.myshopify.com`)
- [x] **Phase 2: Database (PostgreSQL + Prisma)** *(Completed 2026-12-08)*
  - [x] Created PostgreSQL user `eventflow_user` (`CREATEDB`) and databases `eventflow` & `eventflow_test` (credentials stored only in `.env`, gitignored)
  - [x] Removed template SQLite migration (`20240530213853_create_session_table`) and `prisma/dev.sqlite`
  - [x] Switched `prisma/schema.prisma` to `postgresql` (Prisma `6.16.3` / `@prisma/client` `6.19.3`, keeping `6.x` major version) with all 11 models (`Shop`, `Session`, `Customer`, `ShopifyOrder`, `Booking`, `Event`, `Vendor`, `EventVendor`, `Task`, `Expense`, `ProcessedWebhook`)
  - [x] Applied initial PostgreSQL migration (`20261208090046_init`) to `eventflow` and `eventflow_test`
  - [x] Re-ran `shopify app dev` and verified `offline_eventflow-dev-store.myshopify.com` row persisted in PostgreSQL `Session` table
  - [x] Installed `vitest` + `dotenv`; ran `npm test` (3/3 tests covering CRUD on all 11 models, Decimal precision, all uniqueness constraints, `Restrict` on assigned Vendor delete, `Event` cascade deletes, and linked `Booking` preservation), `typecheck`, and `lint` (all passed)
- [x] **Phase 3: Frontend Structure** *(Completed 2026-12-08)*
  - [x] Removed template demo files (`app.additional.tsx`, `webhooks.products.update.tsx`), replaced `app._index.tsx` demo, and cleaned `shopify.app.toml` scopes to `read_orders,read_products` (removed `product-price-change`, demo metafield/metaobject)
  - [x] Added server shop bootstrap + Admin GraphQL metadata sync (`app/models/shop.server.ts`, `app/models/shop-sync.server.ts`, migration `20261208092407_shop_metadata_sync` — no silent USD/UTC fallback; retries on next load if GraphQL fails), Decimal finance module (`app/lib/finance.server.ts`), currency/timezone formatters (`app/lib/format.ts`), and reusable Polaris Web Components (`SummaryCard`, `StatusBadge`, `MoneyDisplay`, `DateDisplay`, `EmptyStateCard`, `FormErrorBanner`, `ConfirmModal`, `ListFiltersBar`)
  - [x] Built all 6 module routes + detail/create/edit routes wired to real PostgreSQL loaders (`app._index.tsx`, `app.bookings._index.tsx`, `app.bookings.$id.tsx`, `app.events._index.tsx`, `app.events.new.tsx`, `app.events.$id.tsx`, `app.events.$id.edit.tsx`, `app.vendors.tsx`, `app.tasks.tsx`, `app.expenses.tsx`)
  - [x] Verified `npm test` (`6 passed (6)` across `tests/database.test.ts` and `tests/format.test.ts`), `npm run typecheck`, `npm run lint` (0 errors, 0 warnings), and `npm run build`
  - [x] Owner verified all 6 pages load in Shopify Admin, `product-price-change` removed, and Dashboard displays `₹0.00` (INR)
- [x] **Phase 4: Backend and Module Completion** *(Completed 2026-12-08)*
  - [x] Shared Zod validation schemas (`app/lib/validation.server.ts`) and shop-scoped models (`app/models/vendor.server.ts`, `event.server.ts`, `task.server.ts`, `expense.server.ts`, `booking.server.ts`)
  - [x] Full Create/Edit/Delete/Status/Convert CRUD + App Bridge toasts + `<ConfirmModal>` wired across Vendors, Events (+ Event Detail inline vendor/task/expense management), Tasks (with Overdue section), Expenses (with filtered & per-event totals), Bookings (Confirm/Cancel/Convert + `NODE_ENV === "development"` test booking helper), and live Dashboard aggregates
  - [x] Fixed `currentTarget` async state bug, Vite `dedupe` / `optimizeDeps` config, `suppressHydrationWarning`, and explicit `autocomplete` attributes across all forms and filters
  - [x] Added `tests/phase4.test.ts` (finance precision, validation schemas, booking transitions, shop-scoped data isolation); verified `npm test` (`10 passed (10)`), `typecheck`, `lint` (0 errors, 0 warnings), and `build`
  - [x] Owner completed full manual testing checklist across all 6 modules in Shopify Admin
- [x] **Phase 5: Shopify Integration** *(Completed 2026-12-08)*
  - [x] Scope cleanup (`read_orders,read_products`) and Admin GraphQL shop `currencyCode` + `ianaTimezone` sync completed in Phase 3
  - [x] Added `ProcessedWebhook.notes` migration (`20261208104759_processed_webhook_notes`) applied to `eventflow` and `eventflow_test`
  - [x] Webhook subscriptions in `shopify.app.toml` and routes (`orders/create`, `orders/updated`, `app/uninstalled`, `app/scopes_update`, `customers/data_request`, `customers/redact`, `shop/redact`)
  - [x] Idempotent order & compliance services (`app/services/orders.server.ts`, `app/services/compliance.server.ts`) + paginated Admin GraphQL **Sync Shopify orders** action (without `Order.customer`, keeping `read_orders,read_products` scopes only)
  - [x] Generated & implemented Theme App Extension (`extensions/eventflow-booking/blocks/booking-form.liquid`, CSS, JS using Cart AJAX `cart/add.js` + line item properties)
  - [x] Owner verified live Bogus Gateway order `#1001` (`₹75,000.00` INR): `ORDERS_UPDATED` (`createdBookings: 1`) + `ORDERS_CREATE` (`createdBookings: 0, existingBookings: 1`), and verified Cart showed only `Event Type`, `Event Date`, `Event Location`, `Guests`
  - [x] Verified real Admin GraphQL `syncRecentShopifyOrders` against `eventflow-dev-store.myshopify.com`: `{"scannedOrders":1,"createdBookings":0,"existingBookings":1}`
  - [x] Owner verified in Shopify Admin: `Sync Shopify orders` returned `"0 new, 1 already existed"` with no error, `Create Dev Test Booking` button removed, and Priya Sharma's `#1001` booking Confirm → Convert to Event created an Event with `₹75,000.00`
  - [x] Verified `npm test` (`14 passed (14)` across 4 test files), `typecheck`, `lint` (0 errors, 0 warnings), and `build`; pushed to `origin/main`
- [x] **Phase 6: Testing and Finalisation** *(Completed 2026-12-09)*
  - [x] Wrote `tests/phase6.test.ts` (4 tests: `Asia/Kolkata` midnight rollover overdue edge case, webhook HMAC `401`/`400`/`200` verification, booking cancel preserves `ShopifyOrder`, Dashboard 9-card aggregate accuracy & multi-shop isolation in PostgreSQL)
  - [x] Replaced template `D:\EventFlow\event-flow\README.md` with EventFlow setup, `.env`, PostgreSQL migration, run, PCD, Theme App Extension (`eventflow-package` tag), and test guide
  - [x] Triggered live compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) via `shopify app webhook trigger` against running `shopify app dev` using throwaway `shop.myshopify.com` (`gid://shopify/Customer/1916538025` / `john@example.com`): verified HTTP `200`, `ProcessedWebhook.notes` export summary, Customer/Booking PII anonymization with retained `bookingAmount`, cascade deletion on `shop/redact`, and zero impact on `eventflow-dev-store.myshopify.com`
  - [x] Audited all 6 pages in Shopify Admin at `390x844` mobile width; resolved React 18 `<s-table>` `onNextPage` SSR hydration warning via shared `app/components/PaginatedTable.tsx` and shortened Events mobile search placeholder, then re-verified zero console/hydration errors and zero horizontal overflow across all 6 modules
  - [x] Verified all 9 items in `MASTER_PROMPT.md` Section 18 (Definition of Done) with evidence
  - [x] Updated `PROJECT_PROGRESS.md`, `PROJECT_ARCHITECTURE.md`, and `DEVELOPMENT_NOTES.md`; verified `npm test` (`5 passed (5)` files, `18 passed (18)` tests), `typecheck`, `lint` (0 errors/warnings), `build`, and clean Git history secret scan

- [x] **Post-Phase 6 Manual QA Refinements (Batches 1–5)** *(Completed 2026-12-09)*
  - [x] **Batch 1 (`545c40c`):** Fixed Event Edit route shadowing (`app.events.$id.tsx` → `app.events.$id._index.tsx`) and post-action Shopify redirects; extracted `app/models/dashboard.server.ts`, added Dashboard **Recent Events** section, and ensured **Upcoming Events** shows non-cancelled, non-completed events dated today or later (`View all` link) (`tests/batch1.test.ts`, 3 tests).
  - [x] **Batch 2 (`80ea10d`):** Enforced ₹500 minimum Estimated Budget on Event Create/Edit (without blocking booking conversion) and enabled Enter-to-search with sibling filter preservation across all 5 list pages (`app/lib/event-form-validation.ts`, `ListFiltersBar.tsx`, `tests/batch2.test.ts`, 2 tests).
  - [x] **Batch 3 (`be1a68e` + refinement):** Made all 9 Dashboard KPI cards clickable (`SummaryCard` `<s-clickable>`) navigating directly with visibly applied filters (`?upcoming=1`, `?status=COMPLETED`, `?status=PENDING`, `?status=OPEN`), added sequential `#` row numbers to Dashboard & all 5 list tables (continuing across pages), and enforced fixed default list orders (`app/models/list-queries.server.ts`, `tests/batch3.test.ts`, 3 tests).
  - [x] **Batch 4 (`e05d1cc`):** Added vendor contact numbers to Event vendor picker & Assigned Vendors table, added Vendor `Free`/`Booked` status & booked-date lists on `/app/vendors`, disabled conflicting vendors in the Event picker (`Booked for <event> on <date>`), and enforced transaction-safe (`FOR UPDATE` row lock) conflict checks on assign, date edit, and event reactivation (`tests/batch4.test.ts`, 5 tests).
  - [x] **Batch 5 (`31f9dee`):** Ordered Tasks with non-completed (`TODO`/`IN_PROGRESS`) tasks first by due date (preserving `<OverdueBadge />` and the separate **Overdue Tasks** section) and `COMPLETED` tasks always last (`tests/batch5.test.ts`, 1 test).

---

## Core Modules Status

| Module | Status | Notes |
|---|---|---|
| 1. Dashboard | Complete (MVP) | Live PostgreSQL counts & `₹` profit calculations verified |
| 2. Booking Management | Complete (MVP) | Confirm/Cancel/Convert, webhook idempotency & GraphQL sync verified |
| 3. Event Management | Complete (MVP) | Manual create, edit, delete, status, Event Detail + financials verified |
| 4. Vendor Management | Complete (MVP) | CRUD, search/filter, many-to-many assignment & delete protection verified |
| 5. Task Management | Complete (MVP) | CRUD, filters, and timezone-aware Overdue section verified |
| 6. Expense Management | Complete (MVP) | CRUD, filters, per-event totals & Decimal profit math verified |

---

## Test & Verification Summary

- **Phase 1 (2026-12-08):** `typecheck`, `lint`, and embedded Admin load verified.
- **Phase 2 (2026-12-08):** `prisma migrate dev` (`20261208090046_init`), PostgreSQL `Session` row verified, `npm test` `3 passed (3)`, `typecheck` & `lint` passed.
- **Phase 3 (2026-12-08):** `20261208092407_shop_metadata_sync` applied; Admin GraphQL `INR` (`₹0.00`) & `Asia/Kolkata` verified in Shopify Admin across all 6 pages; `npm test` `6 passed (6)`, `typecheck`, `lint`, `build` passed.
- **Phase 4 (2026-12-08):** Full CRUD, Zod validation, `Decimal` math, shop isolation, `autocomplete` UX fix, and live Shopify Admin browser tests verified across all 6 modules; `npm test` `10 passed (10)`, `typecheck`, `lint`, `build` passed.
- **Phase 5 (2026-12-08):** `20261208104759_processed_webhook_notes` applied; live Bogus Gateway order `#1001` (`₹75,000`) created 1 booking via webhook idempotently; real Admin API `syncRecentShopifyOrders` verified (`{"scannedOrders":1,"createdBookings":0,"existingBookings":1}`); dev helper removed; `npm test` `14 passed (14)`, `typecheck`, `lint`, `build` passed.
- **Phase 6 (2026-12-09):** `tests/phase6.test.ts` (4 tests), `README.md`, live throwaway `shopify app webhook trigger` tests (`customers/data_request`, `customers/redact`, `shop/redact`), `390x844` mobile browser audit + `PaginatedTable.tsx` hydration fix, `npm test` (`5 passed (5)` files, `18 passed (18)` tests), `typecheck`, `lint`, `build`, clean secret scan, and Section 18 DoD audit all passed.
- **Batches 1–5 & Filter Auto-Submit (2026-12-09):** Event Edit routing/redirect fix, Dashboard Recent Events & clickable KPI cards, `>= 500` budget minimum & Enter-to-search, immediate dropdown & valid-date filter auto-submit, sequential `#` row numbers, fixed automatic list ordering (Events/Bookings by event date asc with nulls last, Expenses newest first, Vendors A–Z, Tasks pending-first asc & Completed last), transaction-locked vendor date availability & contact numbers all verified via `npm test`, `typecheck`, `lint`, `build`, and live Shopify Admin browser checks.
- **Phase 7 — Visual Design Polish (2026-12-10):** Display-only visual overhaul across shared design tokens (`app/styles/eventflow.css`), display helpers (`app/lib/display-helpers.ts`, `tests/display-helpers.test.ts`), reusable primitives & inline SVG/CSS charts (`DesignPrimitives.tsx`, `MiniCharts.tsx`, `StatusBadge.tsx`, `EmptyStateCard.tsx`, `MoneyDisplay.tsx`, `SummaryCard.tsx`, `ListFiltersBar.tsx`), compact status-tab + collapsible filter toolbars (`app/lib/filter-controls.ts`, `tests/filter-controls.test.ts`), all 8 embedded Admin route pages, and the Storefront Booking Form theme app extension (`extensions/eventflow-booking/`).
- **Phase 7B — Colour Theme & Visual Consistency Round (2026-12-10 to 2026-12-15):** Extended `:root` and dark-mode CSS tokens in `app/styles/eventflow.css` with 7 topic families (Bookings indigo, Events violet, Vendors teal, Tasks amber, Expenses rose, Profit green, Customer blue) + `--ef-page-bg` tinted neutral canvas + `.ef-card` / `.ef-hero` / `.ef-table-wrap` / `.ef-table-summary-row` consistency across every Admin route, plus `--ef-sf-accent` `color-mix` tints on the Storefront Booking Form (`9bb472d`). All Admin pages were verified at `1280×800` and `390×844` in Shopify Admin (live storefront browser preview was explicitly skipped after storefront CSS commit `9bb472d`), and full `typecheck`, `lint`, `build`, `npm test` (`12` test files, `42` tests), and Git secret scan passed.

---

## Phase 7 & 7B Design Polish Commits (`event-flow`, `main`)

### Phase 7 & Compact Filters (`cf7a3b7` and earlier)
1. `8e91d56` — `chore(phase-7): save point before visual design polish`
2. `deecb28` — `design(phase-7): add shared design system, tokens, and components`
3. `217ad15` — `design(phase-7): dashboard`
4. `027e0d7` — `design(phase-7): bookings list and detail`
5. `250cfbd` — `design(phase-7): events list`
6. `b00dd96` — `design(phase-7): event detail`
7. `f4a4414` — `design(phase-7): event create and edit forms`
8. `e4933ea` — `design(phase-7): vendors`
9. `0b69b2a` — `design(phase-7): tasks`
10. `a4ca939` — `design(phase-7): expenses`
11. `2a0cc54` — `design(phase-7): storefront booking form`
12. Compact filter layout commits ending at `cf7a3b7` (`design(layout): compact filter bar and active chips on expenses list`)

### Phase 7B: Colour Theme & Visual Consistency Round (`9bb472d`)
1. `9530f10` — `chore(phase-7b): save point before colour theme and consistency round`
2. `29a0ea4` — `design(phase-7b): extend shared tint tokens, topic cards, and components` (`app/styles/eventflow.css`, `DesignPrimitives.tsx`, `SummaryCard.tsx`, `EmptyStateCard.tsx`, `StatusBadge.tsx`, `MiniCharts.tsx`, `ListFiltersBar.tsx`)
3. `e5d662f` — `design(phase-7b): dashboard colour theme and consistency` (`app/routes/app._index.tsx`)
4. `277521e` — `design(phase-7b): bookings list and detail colour polish` (`app/routes/app.bookings._index.tsx`, `app/routes/app.bookings.$id.tsx`)
5. `0384973` — `design(phase-7b): events list colour polish` (`app/routes/app.events._index.tsx`)
6. `05f7929` — `design(phase-7b): event detail topic colour sections` (`app/routes/app.events.$id._index.tsx`)
7. `568a6f7` — `design(phase-7b): event create and edit tinted sections` (`app/routes/app.events.new.tsx`, `app/routes/app.events.$id.edit.tsx`)
8. `63f26b1` — `design(phase-7b): vendors teal colour polish` (`app/routes/app.vendors.tsx`)
9. `59a13ea` — `design(phase-7b): tasks amber and overdue colour polish` (`app/routes/app.tasks.tsx`)
10. `382785b` — `design(phase-7b): expenses rose colour polish` (`app/routes/app.expenses.tsx`)
11. `9bb472d` — `design(phase-7b): storefront booking form colour polish` (`extensions/eventflow-booking/assets/eventflow-booking.css`)

- **Phase 10 — Vercel Deployment Preparation (2026-12-15):** Configured `@vercel/react-router` (`react-router.config.ts` with `VERCEL`/`REACT_ROUTER_VERCEL` guard preserving local `react-router-serve` and `Dockerfile`), `vercel.json` (`iad1` region + `npx prisma generate && npx prisma migrate deploy && npm run build`), Neon pooled + direct Prisma datasource (`directUrl = env("DIRECT_URL")` + serverless `PrismaClient` global cache in `app/db.server.ts`), `GET /healthz`, webhook/sync timeout guards (`2500ms` / `20000ms`), complete `.env.example`, `shopify.app.production.toml`, `docs/` centralization, and [DEPLOYMENT_NOTES.md](file:///D:/EventFlow/event-flow/docs/DEPLOYMENT_NOTES.md). Verified via `typecheck`, `lint`, `build`, production boot check (`npm run start` + `/healthz`), `REACT_ROUTER_VERCEL=1 npm run build`, `npm test`, and Git secret scan (no live `vercel deploy` or `shopify app deploy` executed).
- **Phase 8 — Money Logic Improvements & Profit Visibility Gate (2026-12-15):** Completed across 6 atomic batch commits (`444180e`, `93ccecd`, `15af3d3`, `080b993`, `44588ae`, `d4a015a`) after save point `cbbc076`:
  - **Batch 1 (`444180e`):** Additive migration `20261215065857_phase8_batch1_tax_amount` (`Booking.taxAmount`, `Event.taxAmount`), Shopify tax extraction (line-item `tax_lines` / proportional order tax fallback), Create/Edit tax field, unchanged-budget edit rule (`parseUpdateEventWithSavedBudget`), shared `Decimal` finance metrics, and `?profit=1` server gate (`shouldRevealProfit`).
  - **Batch 2 (`93ccecd`):** Additive migration `20261215070809_phase8_batch2_expense_vendor` (`Expense.eventVendorId` with `onDelete: SetNull`), Event Detail per-vendor agreed/paid/pending breakdown, `"Add expense"` prefill + `"Fully paid"` badge, and linked-expense preservation on vendor removal.
  - **Batch 3 (`15af3d3`):** Event Detail Plan/Actual/Forecast Financial Summary blocks, display warnings (over budget, negative profit under `?profit=1`, Completed with unpaid vendors, refunded/cancelled Shopify order notice), and Events list `?profit=1` `"Calculate profit"` button & Profit column.
  - **Batch 4 (`080b993`):** Dashboard `Revenue`, `Total Expenses`, `Pending Vendor Payments` (clickable to `/app/vendors?status=PENDING_PAYMENTS`), and `?profit=1`-gated `Actual Profit`, `Projected Profit`, and `Events at Risk` table, plus Vendors `Pending Payments` tab & badge.
  - **Batch 5 (`44588ae`):** Expenses `?vendorId=` filter and `Total Paid per Vendor` summary cards.
  - **Batch 6 (`d4a015a`):** Additive migration `20261215083538_phase8_batch6_event_payments` (`EventPayment` model), Event Detail `Payments Received` CRUD + `Received` & `Balance due` summary cards, Dashboard `Balance due` card (excluding cancelled events, visible without `?profit=1`), and idempotent auto-payment on paid Shopify order conversion.
- **Pre-Launch Features Round (Phase 9 + Selected Phase 11 Items — Completed, 2026-12-15):** Save point `1034ae7`: Batches 1–5 & 6a (`1d88f93`, `25f50c8`, `034b4b8`, `4dded60`, `546d13e`, `8bed45c`), plus `0d08a40` (14-day Dashboard upcoming calendar strip), `eb52586` (compact calendar grid), and Indigo Design System updates (`61818bc`).
- **Phase 11 — Billing & Plan Limits (In Progress, Batches 1–2 Complete, 2026-12-15):**
  - **Step 0 Decision:** Chose Shopify GraphQL Billing API (`appSubscriptionCreate`) over Partner-Dashboard Managed App Pricing so `Free / Growth ($19/mo, $190/yr) / Pro ($39/mo, $390/yr)`, 14-day trials, monthly/yearly switching (`APPLY_IMMEDIATELY`), `BILLING_TEST_MODE` test charges, and the programmatic **30% Founding Merchant discount for the first 50 merchants (12 months)** all work cleanly with zero extra scopes.
  - **Batch 1 (`4ccbb9d`):** Added `app/lib/plans.ts` (`free`, `growth`, `pro`, feature flags including `customTemplates` coming-soon gate), additive `Shop` billing columns (`20261215115746_phase11_batch1_billing_subscription`), `app/models/billing.server.ts` (`syncShopSubscriptionState`, `createPlanSubscription`, `cancelToFreePlan`, `handleSubscriptionUpdateWebhook`, `isFoundingDiscountEligible`, `getShopActiveUsage`), `app/routes/webhooks.app_subscriptions.update.tsx`, TOML webhook subscriptions (`shopify.app.toml`, `shopify.app.production.toml`), `BILLING_TEST_MODE` env documentation, and `tests/phase11-billing.test.ts`.
  - **Batch 2 (`6e6ec45` + `0dc156e`):** Added `<s-link href="/app/plans">Plans</s-link>` in `app/routes/app.tsx`, created `app/routes/app.plans.tsx` (current plan/usage meters, Monthly/Yearly toggle, plan cards with Founding discount pricing, comparison table with `Coming soon` for `customTemplates`, Upgrade/Downgrade top-level redirect + Cancel-to-Free confirmation modal), and added the compact Dashboard plan usage strip with an 80% upgrade nudge (`app/models/dashboard.server.ts`, `app/routes/app._index.tsx`).
  - **Batch 3 (`a603bf2`):** Added server-side enforcement across `app/models/billing.server.ts`, `event.server.ts`, `booking.server.ts`, `vendor.server.ts`, `dashboard.server.ts`, and all Admin route loaders/actions (`typecheck`, `lint`, `react-router build`, and `18` test files / `85` tests passing via `tests/phase11-enforcement.test.ts`).
  - **Batch 4 (`db5c5b0`):** Added `app/components/PlanLock.tsx` (`LockedFeatureCard`, `LockedInlineCue`, `LimitReachedBanner`) + `.ef-locked-card` / `.ef-locked-inline` styles and wired locked UI cues and limit banners across Dashboard, Booking Detail, Events list/new/detail/edit, Calendar, Printable Summary, Vendors, Expenses, and Settings (`typecheck`, `lint`, `react-router build`, and `18` test files / `85` tests passing).
  - **Free Plan Tweaks (`9d87379` & vendor cap update):** Enabled `calendar`, `printableSummary`, and `whatsapp` on the Free plan and raised Free vendor limit from `5` to `10` (active events remain `2 / 15 / unlimited`), while keeping `advancedMoney`, `customerPayments`, `csvExport` Pro-only and `vendorAvailability`, `defaultTasks`, `hideBadge` Growth/Pro.
  - **Batch 5 (`061ca90`):** Added `"Powered by EventFlow"` badge on the storefront booking form for Free stores using a scope-free `AppInstallation` app-data metafield (`eventflow.hide_badge`) synced in `syncShopSubscriptionState`, `cancelToFreePlan`, and `webhooks.app_subscriptions.update.tsx`.
  - **Batch 6 (`9a6c91a`):** Added trial/cancelled/downgrade, over-limit order sync, shop isolation, and `?profit=1` integration tests (`tests/phase11-enforcement.test.ts`, `18` test files / `87` tests passing), ran full `typecheck`, `lint`, `react-router build`, and clean Git secret scan.
  - **Bug Fix Round (`d8dee69`):** Fixed embedded iframe blank pages on `/app/events/:id/print` and `/app/calendar` (`PageHeaderBand` and `app.calendar.tsx` switched to React Router `<Link>`), added readable `ErrorBoundary` (`RouteErrorState.tsx`) to Event Detail & Print routes, fixed Zod v4 `DecimalError` crash in `validation.server.ts`, and fixed Expense form `<s-select>` empty-option normalization + inline error visibility (`tests/phase11-bugfix-regressions.test.ts`).
  - **Calendar Tasks View:** Added `?view=events|tasks|both` (default `events`) and `?taskStatus=open|all|pending|overdue|completed` (default `open` = Pending + Overdue) to `/app/calendar` (`app/models/calendar.server.ts`, `app/routes/app.calendar.tsx`), with timezone-aware overdue styling, square task markers vs event dots, `"N tasks have no due date"` notice, React Router `<Link>` navigation to events, zero money fields, and `tests/calendar-tasks.test.ts`.

- **2026-12-19 — Storefront Booking Form Popup Mode:** Updated `extensions/eventflow-booking` (`blocks/booking-form.liquid`, `assets/eventflow-booking.{css,js}`, `locales/en.default.json`) with default `Button with popup` (`display_mode: "popup"` / `"inline"`), opener settings (`opener_label`, `opener_style`, `opener_width`, `opener_helper`), accessible native `<dialog>` modal (390px full-screen sheet, ESC/backdrop/`×` close, body scroll lock, focus trap & return, live variant/price sync), `[data-eventflow-open]` and `#eventflow-book` openers, `<noscript>`/`onerror` contact fallback, and `tests/booking-popup.test.ts` (`5` tests; `25` test files / `116` tests passing).

- **2026-12-21 — Bookings Order & Active-Event Limit Popup:** Sorted Bookings list non-cancelled first by `createdAt` desc (`e20ed10`), added active-event limit warning popup on Confirm when at limit (`2157096`) while skipping popup under the limit (`e73ef37`), and dropped the direct-submission / no-checkout idea (Shopify cart/checkout flow stays).

---

## Current Status

**Bookings Order, Limit Popup & Storefront Button-with-Popup Complete on `main` (2026-12-21):** Direct-submission / no-checkout idea dropped (checkout flow stays). Ready for owner QA, `shopify app deploy --config production` when ready, and pre-launch `/app/plans` 400 fix.
