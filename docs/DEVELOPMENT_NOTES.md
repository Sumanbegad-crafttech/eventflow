# EventFlow — Development Notes

## 1. Beginner-Friendly Overview of How the Pieces Fit Together

- **Shopify CLI:** Creates the `eventflow` app project, runs the local server with a secure HTTPS tunnel, and pushes app config/extensions to Shopify.
- **React Router (Shopify App Framework):** Runs both backend routes (loaders/actions in Node.js) and frontend UI (React + Polaris) in one TypeScript project.
- **Shopify Polaris & App Bridge:** Polaris gives native Shopify Admin UI; App Bridge embeds EventFlow inside Shopify Admin and provides navigation & toast notifications.
- **PostgreSQL + Prisma:** PostgreSQL stores all data reliably; Prisma defines the schema, runs versioned migrations (`prisma migrate dev`), and provides type-safe queries.
- **Theme App Extension:** Lets merchants place the EventFlow Booking Form onto product pages in the Theme Editor without editing theme files.
- **Webhooks:** Signed HTTP notifications from Shopify when orders are placed/updated or compliance events occur.

---

## 2. Environment Variables (Names Only — Values Live in `.env`, Never Committed)

*(Exact template-generated variable names will be recorded in Phase 1 & 2.)*
- `SHOPIFY_API_KEY`
- `SHOPIFY_API_SECRET`
- `SCOPES`
- `SHOPIFY_APP_URL`
- `DATABASE_URL` (PostgreSQL connection string for `eventflow`)
- `TEST_DATABASE_URL` (PostgreSQL connection string for `eventflow_test` used by Vitest)

---

## 3. Setup Commands & Workflow Notes

*(To be verified and recorded step-by-step during Phase 1 & 2.)*
- Windows Package Manager (`winget.exe`) was found on the machine, though sandboxed PowerShell blocks `WindowsApps` execution aliases (`winget.exe`); system-level installs will run outside the sandbox only after explicit owner approval.
- Shopify CLI app folder will be created at `D:\EventFlow\eventflow`, keeping `PROJECT_PROGRESS.md`, `PROJECT_ARCHITECTURE.md`, `DEVELOPMENT_NOTES.md`, and `MASTER_PROMPT.md` at `D:\EventFlow\`.
- Local Git repo will live at `D:\EventFlow` (or `D:\EventFlow\eventflow` — we will place `.gitignore` cleanly in `D:\EventFlow` so planning docs + `eventflow/` are versioned together while ignoring `node_modules`, `.env`, `build`, `.shopify`, and logs).

---

## 4. Key Technical Decisions & Deviations Log

- **2026-12-08 (App Directory Name):** Running `shopify app init --name EventFlow` created the project folder as `D:\EventFlow\event-flow` (kebab-case slug of `EventFlow`). Keeping `D:\EventFlow\event-flow` as created by Shopify CLI rather than renaming to avoid breaking CLI/Git metadata.
- **2026-12-08 (Polaris Flavour):** The official React Router template (`@shopify/shopify-app-react-router` v4.0.0) uses **Polaris Web Components** (`<s-app-nav>`, `<s-link>`, `<s-page>`, `<s-section>`, typed by `@shopify/polaris-types` v2.0.0) rather than `@shopify/polaris` React component library. Per `MASTER_PROMPT.md` Section 5, we will use Polaris Web Components exclusively without mixing in a second UI library.

---

## 5. Known Issues & Troubleshooting

- **2026-12-08:** `Get-CimInstance Win32_OperatingSystem` and `winget --version` failed inside the restricted terminal sandbox (`ResourceUnavailable` / CIM access denied). Running `winget` commands requires `BypassSandbox: true` (after owner approval) or running directly in the owner's PowerShell terminal.
- **2026-12-08 (PowerShell Execution Policy):** Running bare `npm` or `shopify` in PowerShell 5.1 failed because `npm.ps1` is blocked by default `Restricted` execution policy. Invoking `npm.cmd` and `shopify.cmd` works cleanly without modifying system execution policy.
- **2026-12-08 (PostgreSQL Version & User PATH):** PostgreSQL `19.0` was installed at `C:\Program Files\PostgreSQL\19\bin` (instead of 17; confirmed acceptable by owner). Added `C:\Program Files\PostgreSQL\19\bin` to the Windows User `PATH` registry key.
- **2026-12-08 (Git Config):** Git `2.56.1.windows.2` installed by owner; global config set (`user.name = Sumanbegad-crafttech`, `user.email = sumanbegad.crafttech@gmail.com`, `core.editor = notepad`, `init.defaultBranch = main`). Development store created: `eventflow-dev-store.myshopify.com`.
- **2026-12-08 (Phase 3 Route Naming & Polaris Types):**
  - Used `app.bookings._index.tsx` + `app.bookings.$id.tsx` and `app.events._index.tsx` + `app.events.new.tsx` + `app.events.$id.tsx` + `app.events.$id.edit.tsx` so React Router `flatRoutes()` keeps list and detail pages independent instead of nesting detail pages inside list layouts.
  - Added `import type {} from "@shopify/app-bridge-react";` in `app/routes/app.tsx` so `@shopify/app-bridge-types` registers `<s-app-nav>` on `JSX.IntrinsicElements`.
  - `<s-empty-state>` uses `<s-text slot="subheading">` for its subheading text in `@shopify/polaris-types` `2.0.0`.
  - Cleaned template demo routes (`app.additional.tsx`, `webhooks.products.update.tsx`) and `shopify.app.toml` scopes (`read_orders,read_products` only).
- **2026-12-08 (Shop Currency & Timezone Sync Fix):** Removed `@default("USD")` and `@default("UTC")` from `Shop` (`20261208092407_shop_metadata_sync`) and split `syncShopMetadata` into `app/models/shop-sync.server.ts` so `requireAuthenticatedShop` fetches `shop { name currencyCode ianaTimezone }` via Admin GraphQL and retries automatically if `metadataSyncedAt` is null. `formatMoney` never falls back silently to USD. Added `tests/format.test.ts`.
- **2026-12-08 (Phase 4 Backend & UI Notes):**
  - Controlled React state paired with `<input type="hidden">` in `ListFiltersBar` and filter bars ensures Polaris Web Components (`<s-search-field>`, `<s-select>`, `<s-date-field>`) always submit reliable `FormData` values.
  - `s-date-field` `onChange` exposes `e.currentTarget.value` directly on `DateField`.
  - Temporary dev-only helper (`createDevTestBooking` + "Create Dev Test Booking" button on `/app/bookings`) is strictly gated on `process.env.NODE_ENV === "development"` and throws `403` otherwise; it will be removed in Phase 5 once real Shopify order webhooks are active.
  - Added explicit `autocomplete` attributes (`name`/`email` where appropriate, `off` on business names, notes, titles, locations, amounts, search) because Polaris Web Components default `autocomplete` to `on`. Note `<s-date-field>` only accepts date autocomplete tokens and `<s-text-field>` excludes `tel` in `@shopify/polaris-types` `2.0.0`, so phone text fields use `autocomplete="off"`.
- **2026-12-08 (Phase 5 Webhooks & Theme Extension):**
  - Added `ProcessedWebhook.notes` (`20261208104759_processed_webhook_notes`) to record `customers/data_request` compiled export summaries without adding an extra database model.
  - `orders.server.ts` dynamically imports `../shopify.server` inside `fetchProductTagsForWebhookPayload` so Vitest tests can import `orders.server.ts` without evaluating `shopifyApp()` when `SHOPIFY_APP_URL` is unset.
  - Once `extensions/eventflow-booking` (Theme App Extension) is present, `shopify app dev` requires the dev store's storefront password interactively (non-interactive background shell fails with `Failed to prompt: Enter your store password`), so the owner runs `shopify.cmd app dev` in their terminal.
  - **Admin GraphQL Order Sync Scope Rule:** Querying `Order.customer` in GraphQL requires the `read_customers` scope. To preserve minimal scopes (`read_orders,read_products` only), `SYNC_ORDERS_QUERY` omits `Order.customer` and takes contact details from line item properties (`_ef_name`, `_ef_email`, `_ef_phone`) with fallback to `Order.email` / `Order.phone`.
  - Removed temporary Phase 4 `createDevTestBooking` helper and button after verifying live storefront Bogus Gateway order `#1001`.
- **2026-12-09 (Phase 6 Testing, Compliance & Documentation):**
  - Replaced template `README.md` with EventFlow setup, PostgreSQL migrations, `read_orders,read_products`, PCD, Theme App Extension, webhook/compliance, and test verification guide (`EVENTFLOW_PACKAGE_TAG = "eventflow-package"`).
  - Added `tests/phase6.test.ts` testing midnight IST vs UTC overdue task edge cases, real HMAC `401`/`400`/`200` verification against webhook route actions, `ShopifyOrder` preservation on booking cancel, and Dashboard 9-card aggregate parity + multi-shop isolation.
  - Verified live `shopify app webhook trigger` delivery for `customers/data_request`, `customers/redact`, and `shop/redact` using a throwaway shop (`shop.myshopify.com`, customer `gid://shopify/Customer/1916538025` / `john@example.com`), confirming HTTP `200`, `ProcessedWebhook.notes` export write, PII anonymization with retained financial amount, cascade deletion on `shop/redact`, and zero impact on `eventflow-dev-store.myshopify.com`.
  - Audited all 6 embedded modules at `390x844` mobile viewport in Shopify Admin and extracted `app/components/PaginatedTable.tsx` to attach Polaris `<s-table>` `nextpage` / `previouspage` listeners via `useEffect`, resolving React 18 custom-element `onNextPage` SSR hydration warnings on Bookings, Events, and Vendors.
- **2026-12-09 (Post-Phase 6 Refinements — Batches 1–5):**
  - Renamed `app.events.$id.tsx` to `app.events.$id._index.tsx` so React Router `flatRoutes()` does not swallow `/app/events/:id/edit`, and switched post-action redirects to Shopify's authenticated `redirect(...)` helper so embedded iframe params persist.
  - Added `<s-clickable href={...}>` support to `SummaryCard` so all 9 Dashboard cards link directly to filtered views (`?upcoming=1`, `?status=PENDING`, `?status=COMPLETED`, `?status=OPEN`), plus `app/models/list-queries.server.ts` for fixed automatic ordering (`Events`/`Bookings` by event date ascending with nulls last, `Expenses` newest first, `Vendors` A–Z, `Tasks` non-completed first with `COMPLETED` last) and `ListFiltersBar` immediate dropdown & valid-date filter auto-submit.
  - Enforced single-booking-per-vendor-per-calendar-day inside PostgreSQL transactions using `SELECT ... FOR UPDATE` on `Vendor` rows in `assignVendorToEvent`, `updateEvent`, and `updateEventStatus` (excluding `CANCELLED` events so cancelling frees the date, while `COMPLETED` events still hold their own date).
- **2026-12-10 (Phase 7 Visual Design Polish):**
  - **SSR Hydration inside `<s-option>`:** Splitting expressions inside `<s-option>` (e.g. `{c.fullName} {c.email ? ... : ""}`) triggers React 18 text-node hydration warnings in Polaris Web Components; always pass a single template string expression (`{c.email ? `${c.fullName} (${c.email})` : c.fullName}`).
  - **Storefront Theme CSS Adaptation:** Applying an OS `@media (prefers-color-scheme: dark)` dark background directly on `.ef-booking-card` while inheriting theme foreground `color` breaks contrast when visitors use dark OS mode on a light storefront theme. Instead, `.ef-booking-card` uses a subtle translucent surface (`rgba(128, 128, 128, 0.025)`) and inherits theme `color` from the merchant's product section, paired with explicit legible `<option>` styles and merchant-configurable `accent_color` / `corner_radius` settings.
  - **Timezone-Safe UI Labels:** Time-relative labels (`getGreeting`, `getDaysUntilLabel`, `getRelativeDueLabel`) are computed in route loaders using `shop.ianaTimezone` so server-rendered HTML and client hydration always match.
  - **Browser Diagnostic Finding (`webview_browser` vs Real Chrome):** In automated headless `webview_browser` tests, client-side App Bridge `.data` navigation occasionally lacked an attached `Authorization` header (`boundary.error` bounce `ErrorResponseImpl`), whereas direct route loads and interactive Chrome sessions (`hasAuth=true`) authenticated normally.
- **2026-12-11 / 2026-12-15 (Phase 7B Colour Theme & Visual Consistency Round):**
  - **Opaque Card Tinting with Dual Background Layer:** Layering `background-color: var(--ef-surface)` + `background-image: linear-gradient(var(--ef-topic-tint), var(--ef-topic-tint))` renders clean `5–5.5%` light-mode / `12%` dark-mode topic pastels without washout or transparency bleed-through.
  - **Polaris `<s-table-row>` JSX Props:** `@shopify/polaris-types` `2.0.0` does not expose `className` on `<s-table-row>`; tinted summary footers inside `.ef-table-wrap` use `<div className="ef-table-summary-row">` immediately after `</s-table>`, which also preserves clean mobile card stacking.
  - **Storefront Accent-Driven Tints:** `extensions/eventflow-booking/assets/eventflow-booking.css` computes `--ef-sf-tint` (`4.5%`), `--ef-sf-tint-strong` (`9%`), and `--ef-sf-tint-border` (`26%`) via `color-mix(in srgb, var(--ef-sf-accent) ..., transparent)` over subtle neutral fallbacks so `.ef-booking-card`, `.ef-booking-package-bar`, `.ef-step-legend`, and focus rings adapt to light and dark storefront themes without hardcoded clashing colours.
  - **Current Automated Test Coverage:** `12` Vitest files / `42` tests passing (`database`, `format`, `phase4`, `phase5`, `phase6`, `batch1`–`batch5`, `display-helpers`, `filter-controls`).
- **2026-12-15 (Phase 10 Vercel & Neon Deployment Preparation):**
  - **Conditional `@vercel/react-router` Preset (`react-router.config.ts`):** `vercelPreset()` transforms React Router output for Vercel Functions instead of producing `./build/server/index.js` needed by `react-router-serve` (`npm run start` and `Dockerfile` `docker-start`). Guarding `presets: useVercelPreset ? [vercelPreset()] : []` via `VERCEL`/`VERCEL_ENV`/`REACT_ROUTER_VERCEL=1` keeps local production `start`, Docker builds, and `shopify app dev` working alongside native Vercel builds.
  - **Prisma `directUrl` & `DIRECT_URL` Requirement:** Prisma `6.16.3` throws `Environment variable not found: DIRECT_URL` if `directUrl = env("DIRECT_URL")` is present in `prisma/schema.prisma` without `DIRECT_URL` defined in `.env`. Both `.env` (local DB), `.env.example`, `.env.production` (Neon unpooled URL), and `tests/globalSetup.ts` now provide `DIRECT_URL`, while production `DATABASE_URL` uses Neon's `-pooler` endpoint with `?sslmode=require&pgbouncer=true&connection_limit=5`.
  - **Production Shopify App Isolation (`shopify.app.production.toml`):** Must be linked via `shopify app config link --config production` to a **separate** Production Partner App (`client_id`) rather than reusing the Dev app's `client_id`, preventing `shopify app dev` from overwriting production `application_url` with temporary tunnels.
  - **Docs Source of Truth:** Copied all planning markdown docs into `D:\EventFlow\event-flow\docs\` plus `docs/DEPLOYMENT_NOTES.md` so documentation travels inside Git (root copies in `D:\EventFlow\` kept pending owner confirmation to remove).
- **2026-12-15 (Pre-Launch Round Batches 1–2):**
  - Stored `startTime` as canonical `"HH:MM"` `String?` (formatted via `formatStartTime` to `"7:00 PM"`) rather than an absolute `DateTime`, avoiding UTC/DST drift when merchants enter local times in `Asia/Kolkata` and storefront customers pick event time alongside `Event Date`.
  - WhatsApp helper (`app/lib/whatsapp.ts`) strictly uses stored phone numbers with `+91` prepended only when a 10-digit number lacks a country code; no messages are sent automatically and no extra PII is collected.
  - Setup checklist logic (`app/models/shop-setup.server.ts`) reads persisted `Shop` flags plus live `Booking` / `Event` counts so Theme Editor & product-tag steps stay manual (preserving `read_orders,read_products` scopes) while order-received and booking-reviewed steps auto-tick.
- **2026-12-15 (Pre-Launch Round Batches 3–4):**
  - Made `Task.dueDate` nullable (`20261215093110_phase9_batch3_default_tasks`) so default tasks generated close to an event date or without a date never receive misleading past/overdue due dates (`null` sorts after dated pending tasks in `sortTasksPendingFirst`).
  - CSV exports (`app/lib/download-csv.ts`) download via `window.fetch` inside the embedded Shopify iframe so `@shopify/app-bridge-react` injects the session `Authorization: Bearer` token automatically (avoiding raw `<a href>` iframe cookie auth drops). Note Fetch `Response.text()` strips the UTF-8 BOM per WHATWG spec, so tests verify `[0xef, 0xbb, 0xbf]` directly from `arrayBuffer()`.
  - `app/routes/app.events.export.ts` and `app/routes/app.expenses.export.ts` cap exports at `CSV_EXPORT_ROW_LIMIT = 2000` rows with `X-EventFlow-Export-Truncated` header to stay safely within Vercel serverless execution limits.
- **2026-12-15 (Pre-Launch Round Batches 5 & 6a):**
  - Built `/app/calendar` (`app/lib/calendar.ts`) without external calendar dependencies, switching between a 7-column grid on desktop and `.ef-cal-mobile` agenda cards below `768px` (`390px` safe).
  - Public routes `/privacy`, `/terms`, and `/support` intentionally bypass Shopify auth so App Store reviewers and merchants can load them directly on the Vercel app URL without logging in; personal contact info stays out of source code via `SUPPORT_EMAIL` and `LEGAL_ENTITY_NAME`.
- **2026-12-15 (Phase 8 Money Logic & `?profit=1` Gate):**
  - **Budget Rule on Create vs Edit (`parseUpdateEventWithSavedBudget`):** Event creation enforces `estimatedBudget >= 500`, while editing allows keeping a saved `0.00` budget (for converted bookings) and enforces `>= 500` only if the user changes the saved value to something different and below `500`.
  - **Profit Visibility Gate (`?profit=1`):** Profit metrics (`profitSoFar`, `projectedProfit`, margin %, negative-profit alerts, Events list Profit column, Dashboard `Actual Profit` / `Projected Profit` / `Events at Risk`) are never computed or serialized by loaders unless `url.searchParams.get("profit") === "1"`. Public metrics (`Revenue`, `Tax`, `Net revenue`, `Effective budget`, `Committed vendor cost`, `Paid so far`, `Pending vendor payments`, `Received`, `Balance due`) always load normally.
  - **Customer Payments & Auto-Recording (`EventPayment`):** `convertBookingToEvent` runs inside `db.$transaction` and creates a single `EventPayment` (`booking.bookingAmount`) only when `booking.shopifyOrder?.financialStatus` normalizes to `"PAID"` and `existingPaymentCount === 0`, preventing duplicates on retry.
  - **Existing Test Adjustments for Intentional Finance Changes:** Updated `tests/batch2.test.ts` (to cover the unchanged-`0` budget edit rule) and `tests/phase6.test.ts` (`computes all 9 Dashboard metrics accurately...` updated from `totalExpenses`/`estimatedProfit` to `getDashboardData` `stats.revenue`, `stats.totalExpensesPaid`, `profitStats.actualProfit`, `profitStats.projectedProfit`). Current suite: `14` Vitest files / `59` tests passing.
- **2026-12-08 (Prisma Version):** Keeping Prisma at `6.16.3` (matching `@shopify/shopify-app-session-storage-prisma` `11.0.0`); do not upgrade Prisma major version.
- **2026-12-08 (.env Placeholder):** Created `D:\EventFlow\event-flow\.env` with a `REPLACE_WITH_EVENTFLOW_DB_PASSWORD` placeholder in `DATABASE_URL` so the owner enters their local DB password directly in `.env` without sharing it in chat.
- **2026-12-08 (Phase 2 PostgreSQL & Prisma Notes):**
  - `prisma/schema.prisma` migrated to PostgreSQL (`20261208090046_init`); note `onDelete: Restrict` on `EventVendor.vendor` raises PostgreSQL error `23001` (`PrismaClientUnknownRequestError`) rather than Prisma `P2003`, so backend delete handlers will both pre-check assignment counts and catch `23001`/`P2003`.
  - `Booking.eventDate` is nullable (`DateTime?`) and `Booking.hasMissingDetails` (`Boolean @default(false)`) flags storefront/tagged orders arriving with malformed/missing fields so orders are never silently dropped.
  - Vitest `tests/globalSetup.ts` enforces that `TEST_DATABASE_URL` ends with `_test` before running `prisma migrate deploy` and clearing tables.
  - Run tests: `npm.cmd test` inside `D:\EventFlow\event-flow`. Run dev server: `shopify.cmd app dev --path D:\EventFlow\event-flow --store eventflow-dev-store.myshopify.com`.

---

## 6. Design System (Refined Indigo Family)

EventFlow uses one cohesive Indigo family theme across every Admin page, public legal/support route, and storefront booking form — zero per-module rainbow tints.

### Core Tokens (`app/styles/eventflow.css`)
- **Deep Indigo Header Band (`PageHeaderBand.tsx`):**
  - Light mode gradient: `linear-gradient(135deg, #1e1b4b 0%, #312e81 100%)` (`border-radius: 16px`), crisp `#ffffff` title (`23px` semibold), `rgba(255, 255, 255, 0.72)` subtitle, white primary action button + translucent secondary action buttons.
  - Dark mode gradient: `linear-gradient(135deg, #252162 0%, #4338ca 100%)`.
- **Page & Card Surfaces (Light / Dark):**
  - `--ef-page-bg`: `#f3f4fa` / `#0f1222`
  - `--ef-surface`: `#ffffff` / `#171b30`
  - `--ef-surface-subdued`: `#f1f2fe` / `#1e2440` (table header row tint)
  - `--ef-surface-hover`: `#f7f8ff` / `#22294a` (table row hover tint)
  - `--ef-border`: `#e6e8f2` / `#272d4d` (`1px` subtle border, `border-radius: 14px`, `--ef-shadow-sm: 0 2px 8px rgba(49, 46, 129, 0.06)`)
  - `--ef-indigo-deep`: `#312e81` / `#e0e7ff` (KPI & money values with `tabular-nums`)
  - `--ef-text` / `--ef-text-subdued`: `#181a2a` & `#5b5e7a` / `#f1f5f9` & `#a5acc9`
- **Primary Indigo Accent:**
  - `--ef-accent`: `#4f46e5` (hover `#4338ca`) light / `#818cf8` (hover `#a5b4fc`) dark
  - `--ef-accent-soft` (`#eef0fe` / `rgba(129, 140, 248, 0.16)`) & `--ef-accent-border` (`#c7cbf9`): active underline tabs (`.ef-tab-btn--active`), filter chips, calendar chips, section left bar (`.ef-section-bar`), and 3px KPI card top accents.
- **Semantic Colours (Small Elements Only — Badges, Amounts, Dots, Alerts):**
  - `--ef-success` (`#047857` / `#34d399`): paid, completed, confirmed, free, positive profit
  - `--ef-warning` (`#b45309` / `#fbbf24`): pending, booked, medium priority, warnings
  - `--ef-critical` (`#b91c1c` / `#f87171`): negative profit, overdue, high priority, errors
  - `--ef-info` (`#4f46e5` / `#a5b4fc`): in-progress indicators
  - `--ef-neutral` (`#52566e` / `#a5acc9`): cancelled status, neutral categories & metadata

### Rules
1. **Shared `PageHeaderBand` on every app page:** All Admin routes open with `<PageHeaderBand>` carrying title, subtitle/meta/badges, and actions inside the band; Dashboard integrates the Needs Attention strip below a subtle divider; detail pages show status badges and key event/booking info right in the band.
2. **KPI Cards (`SummaryCard.tsx`) & Section Titles:** White surface, `3px` indigo top border, muted label, deep indigo `tabular-nums` metric, gentle hover lift; section headers inside cards use a `3px` indigo left bar (`.ef-section-bar`).
3. **Tables, Filter Tabs & Calendar:** Non-sticky light-indigo table headers (`#f1f2fe`), light-indigo row hover (`#f7f8ff`), underline + light-indigo active status tabs, solid indigo calendar Today marker, and light-indigo calendar event chips with semantic dots.
4. **Storefront & Public Pages:** `extensions/eventflow-booking/assets/eventflow-booking.css` and `/privacy`, `/terms`, `/support` use matching indigo family light surfaces (`#4f46e5`, `#e6e8f2`, `14px` radius; no dark band on storefront).

### Files Updated in Design System Indigo Round
- Shared styles & components: `app/styles/eventflow.css`, `app/components/PageHeaderBand.tsx`, `app/components/DesignPrimitives.tsx`
- Embedded routes: `app/routes/app._index.tsx`, `app/routes/app.bookings._index.tsx`, `app/routes/app.bookings.$id.tsx`, `app/routes/app.events._index.tsx`, `app/routes/app.events.$id._index.tsx`, `app/routes/app.events.new.tsx`, `app/routes/app.events.$id.edit.tsx`, `app/routes/app.calendar.tsx`, `app/routes/app.vendors.tsx`, `app/routes/app.tasks.tsx`, `app/routes/app.expenses.tsx`, `app/routes/app.settings.tsx`
- Storefront & documentation: `extensions/eventflow-booking/assets/eventflow-booking.css`, `docs/DEVELOPMENT_NOTES.md`

---

## 7. Phase 11 Billing & Plans Notes (`BILLING_TEST_MODE`)

- **Shopify Billing API vs Managed Pricing:** EventFlow uses the GraphQL Billing API (`appSubscriptionCreate`) because our requirements include a programmatic **30% Founding Merchant discount for the first 50 stores (12 months)** alongside `Free / Growth / Pro`, `14`-day trials, and Monthly/Yearly switching (`APPLY_IMMEDIATELY`) with zero extra Shopify scopes (`read_orders,read_products`). If Partner Dashboard Managed Pricing is later required for App Store review without custom discounts, the cached `Shop` state, limits, and feature gates remain reusable.
- **Test Charges Safety:** `isBillingTestMode()` defaults to `true` whenever `BILLING_TEST_MODE` is unset or anything other than `"false"`. Never set `BILLING_TEST_MODE=false` until live App Store billing is approved.
- **Webhook Config Note:** Added `app_subscriptions/update` to `shopify.app.toml` and `shopify.app.production.toml`; remember to run `shopify app deploy` later when deploying app config updates to Shopify.
- **Server-Side Plan Enforcement (`Batch 3`):** Model limit checks (`assertActiveEventLimitTx`, `assertVendorLimitTx`) lock `Shop` rows (`FOR UPDATE`) inside Prisma transactions so concurrent creates/conversions/reopens cannot bypass plan caps (Free: `2` active events, `10` vendors). Downgraded stores retain full read/edit access to existing events and vendors; only new creations beyond cap and reopening closed events are blocked (`403` with `/app/plans` upgrade link), and Shopify order webhooks/sync never enforce plan caps.
- **Locked-Feature UI (`Batch 4`):** Locked cards/buttons (`app/components/PlanLock.tsx`) only appear for already-implemented gated features; unbuilt features (`customTemplates`) stay hidden everywhere except the `"Coming soon"` row on `/app/plans`. On Vendors, `Status` and `Booked Dates` columns are hidden on Free rather than showing misleading availability badges.
- **Storefront Badge (`Batch 5`):** Using an `AppInstallation` app-data metafield (`ownerId: currentAppInstallation.id`, `namespace: "eventflow"`, `key: "hide_badge"`) avoids adding `write_metafields` or any new Shopify scope while keeping the value tamper-proof in Shopify Admin and readable in Liquid via `app.metafields.eventflow.hide_badge.value`. Default when unset is to show `"Powered by EventFlow"`.

## 8. Owner Change Requests Round (2026-12-17)
1. **Header Band Contrast:** Replaced `<DateDisplay>` (`<s-text>`) and `<s-icon>` inside `PageHeaderBand` with plain `<time>` + inline `currentColor` `<HeaderBandIcon>` SVGs because Polaris web component Shadow DOM ignored external white CSS tokens; Booking detail band was compacted to title + stepper only, with `Booking ID`, `Created`, and `Source` surfaced in `Booking Summary`.
2. **Expenses Carousel UX:** Split `<ExpensesCarousel>` with `.ef-carousel-track` (`display: block; flex: 1 1 0%; min-width: 0`) + `.ef-carousel-track-inner` (`width: max-content`), synced arrows via `scroll`, `scrollend`, `ResizeObserver` on scroller + content, `rAF`, and `document.fonts.ready`, kept both buttons always mounted (`.ef-carousel-edge-btn--hidden`), cleared opposite filters on card/toggle clicks, and auto-scrolled to `#recorded-expenses` after card navigation.

## 9. Storefront Booking Form Popup Mode (2026-12-19)
- **Default Popup (`display_mode = "popup"`):** `extensions/eventflow-booking/blocks/booking-form.liquid` now defaults to rendering only the opener button (+ optional `opener_helper`) on product pages while placing the 3-step form inside a native `<dialog>` (`aria-modal="true"`, `aria-labelledby`), keeping `"inline"` available for merchants who prefer an inline card. Existing blocks without `display_mode` default to `"popup"`.
- **Live Variant & Price Sync:** Embedded Liquid `product.variants` JSON (`[data-ef-variants]`) with `money | strip_html` so `eventflow-booking.js` updates both `[data-ef-package-title]` and `[data-ef-price]` cleanly on variant `change`, `MutationObserver` updates, and dialog open with zero extra network calls.
- **Extra Openers & Fallback Safety:** Any element with `[data-eventflow-open]` or URL hash/link `#eventflow-book` opens the popup (or scrolls/focuses in inline mode). `<noscript>` and `script[onerror]` `.ef-fallback-on-error` surface a store contact link (`mailto:` or `/pages/contact`) if JS fails or is disabled.
- **Light/Dark Contrast & Dawn Typography:** `.ef-booking-card` pairs explicit `--ef-sf-card-bg` and `--ef-sf-text` (with `@media (prefers-color-scheme: dark)` overrides) instead of inheriting light foreground text onto a white card, and uses `clamp(15px, 1rem, 17px)` + `em` sizing (and `16px` mobile inputs) so `62.5%` root themes like Dawn never shrink the form.
- **Unit Testing Storefront Helpers:** `extensions/eventflow-booking/assets/eventflow-booking.js` exposes pure helpers (`shouldOpenFromHash`, `formatPackageTitle`, `findVariantInfo`, `validateBookingFields`, `buildBookingProperties`, `buildCartRedirectUrl`) when `module.exports` is provided, tested in `tests/booking-popup.test.ts` via `node:vm` alongside schema/accessibility assertions on `booking-form.liquid`.
3. **Dashboard & Scope-Safe Greeting:** Extended `Activity & Breakdown` with real-data `Next 30 days`, clickable `Booking pipeline` (adding `/app/bookings?status=CONVERTED`), clickable `Task health`, `Expenses by Category`, and `Top vendors by events`; removed `read_users`-gated owner name / store name and subtitle from Dashboard header (`read_orders,read_products` scopes unchanged).
4. **Compact Vendor Cards & Plans Pricing:** Gated per-vendor `balance`/`isFullyPaid` cleanly in loaders (Free hides both, Growth shows `isFullyPaid`, Pro exposes `balance`) while keeping `Add expense` prefill everywhere; updated Growth to `$49/$490` and Pro to `$99/$990` (`30%` founding discount preserved) with grouped comparison headings.
5. **Verification & Action Guard:** Left `app.plans.tsx` billing action, `shopify.app.toml` scopes, and `prisma/schema.prisma` untouched; verified `typecheck`, `eslint`, `react-router build`, `vitest` (`24` files, `107` tests), and secret scan clean locally with no push/deploy.

## 9. Billing Policy & Plans UX Round (2026-12-18)
1. **Storefront Badge (`Part A`):** `hideBadge` is Pro-only and opt-in via `Shop.hideStorefrontBadge` (`@default(false)`), syncing `eventflow.hide_badge` as `hasPlanFeature(planKey, "hideBadge") && hideStorefrontBadge` and reverting to `"false"` on downgrade while keeping the saved toggle.
2. **Billing History Retention (`Part B`):** `ShopBillingHistory` is keyed by `@unique shopDomain` with no FK to `Shop`/`Session` and zero customer data; it survives uninstall (`app/uninstalled`) and is deleted only in `handleShopRedact` (`shop/redact`).
3. **Trial & Founding Cap (`Part B`):** `getSubscriptionOfferTerms` and `recordFirstPaidActivationTx` grant the 14-day trial and 30% discount (`durationLimitInIntervals: 1`, 50-shop cap serialized via `pg_advisory_xact_lock`) only on confirmed first `ACTIVE` activation (never on abandoned checkout), ignoring `isTest=true` rows when `BILLING_TEST_MODE=false`.
4. **Plans Layout & Guard (`Part C`):** Replaced the two usage boxes on `/app/plans` with one slim usage strip (`6px` bars + over-limit note) and derived comparison groups automatically via `getPlanComparisonGroups()`, leaving `app.plans.tsx` `action` and `shopify.app.toml` scopes untouched.
5. **Verification:** Applied migrations `part_a_hide_storefront_badge` and `part_b_shop_billing_history` to `eventflow` & `eventflow_test`; verified `typecheck`, `lint`, `react-router build`, and `vitest` (`24` files, `110` tests passing).

