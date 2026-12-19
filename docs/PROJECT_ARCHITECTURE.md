# EventFlow — Project Architecture

## 1. High-Level Overview

EventFlow is a **Public Embedded Shopify App** built with Shopify's official **React Router** app framework. It connects a merchant's Shopify storefront checkout flow with an embedded back-office event operations dashboard inside Shopify Admin.

Two interfaces:
1. **Merchant Dashboard (Embedded in Shopify Admin):** React + TypeScript + Shopify Polaris + App Bridge. Six modules: Dashboard, Bookings, Events, Vendors, Tasks, Expenses.
2. **Customer Booking Interface (Shopify Storefront):** Shopify **Theme App Extension** app block (`blocks/booking-form.liquid`) on event-package product pages. Collects booking details and attaches them as Shopify Cart Line Item Properties via Cart AJAX API (`cart/add.js`).

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React `18.3.1`, TypeScript `5.9.3`, Shopify Polaris Web Components (`@shopify/polaris-types` `2.0.0`, e.g. `<s-app-nav>`, `<s-page>`, `<s-section>`), Shopify App Bridge (`@shopify/app-bridge-react` `4.2.4`) |
| Backend / Framework | Node.js `v26.14.0`, React Router `7.18.2`, `@shopify/shopify-app-react-router` `4.0.0`, TypeScript, Zod |
| Database & ORM | PostgreSQL `19.0`, Prisma `6.16.3` / `@prisma/client` `6.19.3` (keep `6.x` major version; `@shopify/shopify-app-session-storage-prisma` `11.0.0`) |
| Money Arithmetic | `Prisma.Decimal` / `decimal.js` (never binary floats) |
| Shopify Integrations | Admin GraphQL API (`ApiVersion.July26` / `shopify.app.toml` `2027-01`), OAuth/token exchange, Webhooks (`shopify.app.toml`), Theme App Extension |
| Testing & Tooling | Vitest `5.1.2`, ESLint `8.57.1`, Prettier `3.6.2`, Vite `6.3.6`, Shopify CLI `5.2.2`, Git `2.56.1`, GitHub |

---

## 3. Directory Structure

```text
D:\EventFlow\
├── PROJECT_PROGRESS.md
├── PROJECT_ARCHITECTURE.md
├── DEVELOPMENT_NOTES.md
├── MASTER_PROMPT.md
└── event-flow\                          # Created by Shopify CLI (`shopify app init --name EventFlow`) in Phase 1
    ├── app\
    │   ├── routes\                      # React Router routes (loaders, actions, webhooks)
    │   ├── components\                  # Reusable Polaris Web Components
    │   ├── models\                      # Shop-scoped Prisma data-access layer (shop, shop-sync, dashboard, list-queries, vendor, event, task, expense, booking)
    │   ├── services\                    # orders.server.ts, compliance.server.ts (shared idempotent pipeline)
    │   ├── lib\                         # finance.server.ts, format.ts, validation.server.ts, event-form-validation.ts, booking-properties.ts
    │   ├── shopify.server.ts            # Shopify auth, GraphQL, webhook config
    │   └── db.server.ts                 # Prisma client singleton
    ├── extensions\
    │   └── eventflow-booking\           # Theme App Extension (blocks/booking-form.liquid + assets/eventflow-booking.{css,js})
    ├── prisma\
    │   ├── schema.prisma                # PostgreSQL schema (url + directUrl for Neon pooled/direct)
    │   └── migrations\                  # Prisma migrations
    ├── docs\                            # Copied project architecture, progress, notes, backlog & deployment runbook
    ├── react-router.config.ts           # Conditional Vercel preset (vercelPreset() on Vercel, standard Node locally/Docker)
    ├── vercel.json                      # Vercel iad1 region + prisma generate/migrate deploy buildCommand
    ├── shopify.app.toml                 # Dev app config, scopes (read_orders, read_products), webhooks
    ├── shopify.app.production.toml      # Production Shopify app config template for Vercel deployment
    ├── .env                             # Local secrets & DATABASE_URL / DIRECT_URL (gitignored)
    ├── .env.example                     # Commented placeholder env variable names only
    └── README.md                        # Setup, migration, run, and test instructions
```

---

## 4. Database Schema Design (PostgreSQL + Prisma)

All business models include `shopId` (FK to `Shop.id`) with indexes on `shopId` and composite indexes (`(shopId, status)`, `(shopId, eventDate)`, `(shopId, dueDate)`, `(shopId, createdAt)`). Money fields use `Decimal @db.Decimal(12, 2)` paired with `currencyCode`.

### Models (10 Core + 1 Infrastructure)
1. **Shop**: `id`, `shopDomain` (unique), `name`, `currencyCode` (nullable until synced from Admin GraphQL), `ianaTimezone` (nullable until synced), `metadataSyncedAt` (nullable; retried automatically on load if null or >24h old), `installedAt`, `uninstalledAt` (nullable), timestamps.
2. **Session**: Exact shape required by `@shopify/shopify-app-session-storage-prisma` (no FK to `Shop`).
3. **Customer**: `id`, `shopId`, `shopifyCustomerId` (nullable), `fullName`, `email`, `phone`, `notes` (nullable), timestamps. Deduplicated by `(shopId, email)` when email exists.
4. **ShopifyOrder**: `id`, `shopId`, `shopifyOrderId` (GID), `orderName`, `financialStatus`, `fulfillmentStatus`, `cancelledAt` (nullable), `totalPrice` (`Decimal`), `currencyCode`, `processedAt`, timestamps. Unique `(shopId, shopifyOrderId)`. Read-only mirror of Shopify state.
5. **Booking**: `id`, `shopId`, `customerId`, `shopifyOrderDbId` (nullable FK to `ShopifyOrder`), `shopifyLineItemId`, `customerName`, `customerEmail`, `customerPhone`, `eventType`, `eventDate`, `eventLocation`, `guestCount`, `packageProductId`, `packageVariantId`, `packageTitle`, `bookingAmount` (`Decimal`, line item's discounted total), `currencyCode`, `additionalRequirements`, `hasMissingDetails` (`Boolean`, flags fallback/incomplete orders for review), `status` (`PENDING | CONFIRMED | CANCELLED`), timestamps. Unique `(shopId, shopifyOrderDbId, shopifyLineItemId)`. One `ShopifyOrder` → many `Booking`s.
6. **Event**: `id`, `shopId`, `customerId`, `bookingId` (nullable, unique — max 1 event per booking), `name`, `eventType`, `eventDate`, `eventLocation`, `guestCount`, `packageTitle` (nullable), `sellingAmount` (`Decimal`), `estimatedBudget` (`Decimal`), `currencyCode`, `status` (`NEW | CONFIRMED | IN_PROGRESS | COMPLETED | CANCELLED`), `notes` (nullable), timestamps. Deleting an `Event` cascades `Task`, `Expense`, `EventVendor`, and leaves any linked `Booking` intact (`bookingId` freed so it can convert again if needed).
7. **Vendor**: `id`, `shopId`, `vendorName`, `businessName`, `contactNumber`, `email`, `serviceCategory` (`VendorCategory` enum), `charges` (`Decimal`), `currencyCode`, `notes`, timestamps. Deleting a `Vendor` that still has `EventVendor` assignments is blocked (`onDelete: Restrict`, PostgreSQL `23001`) with a clear message instructing the merchant to unassign the vendor first.
8. **EventVendor**: `id`, `shopId`, `eventId`, `vendorId`, `agreedCharge` (`Decimal`, nullable), `notes`, timestamps. Unique `(eventId, vendorId)`. Cascade-delete on `Event` delete.
9. **Task**: `id`, `shopId`, `eventId` (required FK), `title`, `description`, `dueDate`, `priority` (`LOW | MEDIUM | HIGH`), `status` (`TODO | IN_PROGRESS | COMPLETED`), `completedAt` (nullable), timestamps.
10. **Expense**: `id`, `shopId`, `eventId` (required FK), `title`, `category` (`DECORATION | CATERING | PHOTOGRAPHY | TRANSPORTATION | VENUE | OTHER`), `amount` (`Decimal`), `currencyCode`, `expenseDate`, `description`, timestamps.
11. **ProcessedWebhook** (infrastructure): `id`, `shopDomain`, `webhookId` (unique, from `X-Shopify-Webhook-Id`), `shopifyEventId` (nullable), `topic`, `processedAt`, `status`, `notes` (nullable — stores compiled `customers/data_request` export summary).

---

## 5. Route Map

- `app._index` — Dashboard (real DB aggregates & recent/upcoming lists)
- `app.bookings` — Bookings list (search, filters, pagination, Sync Shopify orders)
- `app.bookings.$id` — Booking detail, Confirm, Cancel, Convert to Event
- `app.events` — Events list (search, status/view/type/date filters, fixed event-date ascending order, pagination)
- `app.events.new` — Create manual Event (select or inline-create Customer)
- `app.events.$id._index` — Event Detail page (info + status, customer, contact-visible vendor picker & availability checks, assigned vendors, tasks, expenses, financial summary)
- `app.events.$id.edit` — Edit Event (validates `>= 500` budget and checks vendor date conflicts on date move)
- `app.vendors` — Vendors list + create/edit/delete + `Free`/`Booked` availability status and booked dates list
- `app.tasks` — Tasks list + Overdue section/tab + create/edit/delete
- `app.expenses` — Expenses list + filters + filtered/per-event totals
- `webhooks.app.uninstalled`, `webhooks.app.scopes_update`, `webhooks.orders.create`, `webhooks.orders.updated`, `webhooks.customers.data_request`, `webhooks.customers.redact`, `webhooks.shop.redact`
- `healthz` (`GET /healthz`, `GET /healthz?check=db`) — Unauthenticated platform health check returning HTTP `200` (`no-store`)

---

## 6. Finance Formulas (`app/lib/finance.server.ts`)

- **Total Revenue (per Event):** `Event.sellingAmount`
- **Actual Expenses (per Event):** `SUM(Expense.amount)` (computed dynamically, never stored as an editable field)
- **Estimated Profit:** `Event.sellingAmount - Event.estimatedBudget` (labeled **Estimated Profit**)
- **Actual Profit:** `Event.sellingAmount - Actual Expenses` (labeled **Actual Profit**)
- **Rules:** Excluded cancelled events from dashboard profit totals; never sum `ShopifyOrder.totalPrice` with `Event.sellingAmount`; format via `Intl.NumberFormat` using the shop's `currencyCode`.

---

## 7. Line Item Property Contract (Storefront → Webhook)

Storefront Theme App Extension (`blocks/booking-form.liquid`) submits to `window.Shopify.routes.root + 'cart/add.js'` with:
- Customer-visible properties (appear in Cart & Checkout):
  - `Event Type`
  - `Event Date` (ISO `YYYY-MM-DD`)
  - `Event Location`
  - `Guests` (positive integer)
- Hidden underscore-prefixed properties (hidden from storefront checkout summary, delivered in order webhook `line_items[].properties`):
  - `_eventflow`: `"1"` (eligibility marker)
  - `_ef_version`: `"1"`
  - `_ef_name`: Full Name
  - `_ef_email`: Email
  - `_ef_phone`: Phone Number
  - `_ef_requirements`: Additional Requirements

*(Optional fallback: products tagged `eventflow-package` ordered without the form also create a `PENDING` booking flagged for missing details.)*

---

## 8. Security & Compliance Model

- **Admin Auth:** Every admin loader/action starts with `await authenticate.admin(request)` via `requireAuthenticatedShop(request)` in `app/models/shop.server.ts`. `shopId` is resolved from `session.shop` on the server; browser-supplied shop IDs are never trusted.
- **Scopes:** `read_orders,read_products` only (updated in `shopify.app.toml`; template demo `product-price-change` event subscription, `webhooks.products.update.tsx`, and demo metafield/metaobject definitions removed).
- **Webhook Verification & Idempotency:** `authenticate.webhook(request)` verifies HMAC (`401` on failure); `ProcessedWebhook.webhookId` + `Booking(shopId, shopifyOrderDbId, shopifyLineItemId)` inside `prisma.$transaction` guarantee idempotency across webhooks and manual sync.
- **Order Isolation:** Cancelling an EventFlow booking never cancels, refunds, or mutates a Shopify order.
- **Compliance Webhooks:** `customers/data_request`, `customers/redact`, `shop/redact` implemented and idempotent.

---

## 9. Design System & UI Architecture (Phase 7)

EventFlow uses Polaris Web Components (`@shopify/polaris-types` `2.0.0`) and App Bridge as its native Shopify Admin base, layered with scoped CSS tokens and custom presentation components without external font/CDN/chart dependencies:

- **Shared Stylesheet (`app/styles/eventflow.css`, linked in `app/routes/app.tsx`):**
  - Palette: Deep Indigo accent (`--ef-accent: #4338ca`), Warm Amber secondary highlight (`--ef-warm: #b45309`), and semantic light/dark CSS variables with `@media (prefers-color-scheme: dark)` and Polaris `--p-*` fallbacks.
  - Layout & Motion: `.ef-shell`, `.ef-hero`, `.ef-kpi-card`, `.ef-attention-strip`, `.ef-two-col`, `.ef-sticky-card`, `.ef-quote-box`, `.ef-stepper`, `.ef-list-card`, `.ef-list-card--overdue`, `.ef-table-wrap`, `.ef-filter-card` (collapsible on mobile), `.ef-sticky-form-actions`, `40px+` mobile tap targets, and `@media (prefers-reduced-motion: reduce)` guards.
- **Semantic Badges (`app/components/StatusBadge.tsx`):** Every status, priority, category, and availability badge pairs colour with a Polaris `icon` and text label (Bookings: Pending amber, Confirmed green, Cancelled red/grey; Events: New blue, Confirmed green, In Progress info/blue, Completed success/green, Cancelled red/grey; Tasks Overdue red, High/Medium/Low priorities; Vendors Free green / Booked amber).
- **Reusable Primitives & Charts:**
  - `app/components/DesignPrimitives.tsx` (`InitialsAvatar`, `DateBlockBadge`, `ProgressBar`, `SectionHeader`, `AttentionChip`, `SkeletonCard`)
  - `app/components/MiniCharts.tsx` (inline SVG/CSS `MonthlyBarChart`, `CategoryBreakdownChart`, `StatusBreakdownChart` with empty states)
  - `app/components/SummaryCard.tsx`, `EmptyStateCard.tsx` (inline SVG calendar illustration), `MoneyDisplay.tsx` (`tabular-nums` + `positive`/`negative`/`strong` emphasis), `ListFiltersBar.tsx` (mobile-collapsible filters + auto-submit sync), `PaginatedTable.tsx`, `FormErrorBanner.tsx`, `ConfirmModal.tsx`
- **Deterministic Display Helpers (`app/lib/display-helpers.ts`):** `getGreeting`, `getInitials`, `getAvatarTone`, `getDateBadgeParts`, `getDaysUntilLabel`, and `getRelativeDueLabel` computed in server loaders using `shop.ianaTimezone` to prevent SSR hydration drift.
- **Storefront Extension (`extensions/eventflow-booking/`):** Default **Button with popup** (`display_mode: "popup"`, fallback `"inline"`) renders a theme-inherited opener button (`opener_label`, `opener_style`, `opener_width`, optional `opener_helper`) on the product page and opens the 3-step booking form inside a native `<dialog>` modal (centered on desktop, full-screen sheet `<= 640px`/`390px`, scrollable body, close `×`, ESC/backdrop close, body scroll lock, focus trap + focus return, `aria-modal`/`aria-labelledby`), plus `[data-eventflow-open]` and `#eventflow-book` extra openers, live Liquid-JSON variant/price bar sync, `<noscript>`/script-error store contact fallback, and zero changes to `_eventflow` / `_ef_*` line item properties.

### Phase 7B Style Guide (Tokens, Topic Colour Map & Consistency Rules)

#### Core, Surface, Semantic & Layout Tokens (`app/styles/eventflow.css`)

| Category | Token Name | Light Mode Value | Dark Mode Value | Usage |
|---|---|---|---|---|
| **Primary Accent** | `--ef-accent` / `--ef-accent-hover` | `#4338ca` / `#3730a3` | `#818cf8` / `#a5b4fc` | Primary indigo brand accent, active filter chips, focus rings |
| **Primary Tints** | `--ef-accent-soft` / `--ef-accent-header` / `--ef-accent-border` | `rgba(67,56,202, 0.07 / 0.12 / 0.24)` | `rgba(129,140,248, 0.14 / 0.22 / 0.34)` | Filter chip pills, soft accent fills & outlines |
| **Warm Secondary** | `--ef-warm` / `-soft` / `-header` / `-border` | `#c2410c` (`0.08 / 0.14 / 0.24`) | `#fb923c` (`0.14 / 0.22 / 0.34`) | Sparingly for warm highlights |
| **Page & Surface** | `--ef-page-bg` | `#f4f5fb` | `#0f1222` | Full `.ef-shell` tinted backdrop behind cards |
| **Card Surface** | `--ef-surface` | `var(--p-color-bg-surface, #ffffff)` | `var(--p-color-bg-surface, #1a1f36)` | Opaque base layered under `linear-gradient(var(--ef-topic-tint), ...)` |
| **Subdued / Hover** | `--ef-surface-subdued` / `--ef-surface-hover` | `#eef1fa` / `#e8ecf8` | `#14182b` / `#252b48` | Inset blocks, table/row hover fallbacks |
| **Text & Border** | `--ef-text` / `--ef-text-subdued` / `--ef-border` | `#1e293b` / `#475569` / `#dce1f0` | `#f8fafc` / `#cbd5e1` / `#2e3556` | WCAG AA foreground & neutral dividers |
| **Semantic Status** | `--ef-success` / `--ef-warning` / `--ef-info` / `--ef-critical` / `--ef-neutral` | `#047857` / `#b45309` / `#1d4ed8` / `#b91c1c` / `#475569` | `#34d399` / `#fbbf24` / `#60a5fa` / `#f87171` / `#94a3b8` | Status badges, banners, overdue alerts, priority pills (each with `-soft` & `-border` tokens) |
| **Radius & Shadow** | `--ef-radius-sm`/`md`/`lg`/`pill`, `--ef-shadow-sm`/`md`, `--ef-transition` | `6px`/`10px`/`14px`/`9999px`, indigo-tinted subtle shadows, `180ms` | Darker shadows (`0.4`/`0.5`), same radii & easing | Consistent card geometry & restrained motion |

#### Topic Colour Map

Every KPI card, section header (`SectionHeader topic=...`), `.ef-hero`, `.ef-filter-card`, `.ef-table-wrap`, detail card, and list card uses the same colour family per topic so merchants learn colour meaning at a glance:

| Topic | Colour Family | CSS Class Modifiers | Light / Dark Accent | Light / Dark Tint & Header |
|---|---|---|---|---|
| **Bookings** | Indigo | `.ef-card--bookings`, `.ef-topic--bookings` | `#4338ca` / `#818cf8` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Events** | Violet | `.ef-card--events`, `.ef-topic--events` | `#6d28d9` / `#a78bfa` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Vendors** | Teal | `.ef-card--vendors`, `.ef-topic--vendors` | `#0f766e` / `#2dd4bf` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Tasks** | Amber | `.ef-card--tasks`, `.ef-topic--tasks` | `#b45309` / `#fbbf24` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Expenses** | Rose | `.ef-card--expenses`, `.ef-topic--expenses` | `#be123c` / `#fb7185` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Profit / Positive** | Emerald Green | `.ef-card--profit`, `.ef-card--positive`, `.ef-topic--profit` | `#047857` / `#34d399` | `5.5%` / `12%` card tint, `11%` / `20%` header |
| **Overdue / Negative** | Red (Critical) | `.ef-card--negative`, `.ef-topic--critical`, `.ef-list-card--overdue` | `#b91c1c` / `#f87171` | `--ef-critical-soft` (`8%` / `14%`), `14%` header |
| **Customer / Info** | Blue | `.ef-card--customer`, `.ef-topic--customer` | `#1d4ed8` / `#60a5fa` | `5%` / `12%` card tint, `10%` / `20%` header |
| **Neutral / Revenue Ref** | Slate Neutral | `.ef-card--neutral`, `.ef-topic--neutral` | `#475569` / `#94a3b8` | `--ef-neutral-soft` (`8%` / `14%`) |

#### Style Guide Rules

1. **Page Structure & Header Consistency:** Every Admin route wraps content inside `<s-stack direction="block" gap="base">` with a uniform top `.ef-hero.ef-card--{topic}` banner (`SectionHeader` with icon chip, title, and subtitle) and uniform `.ef-card.ef-card--{topic}` sections (`18px 20px` padding, `--ef-radius-lg` `14px`, soft border, `3px` top accent bar).
2. **Tables & Summary Rows:** Every data table uses `.ef-table-wrap.ef-topic--{topic}` for tinted header cells (`--ef-topic-header`), subtle zebra/hover rows, and `.ef-table-summary-row` (placed directly under `</s-table>` for footer totals such as **Filtered Total** on Expenses).
3. **Never Colour Alone:** Statuses (`Pending` amber, `Confirmed` green, `Cancelled` red/grey, `In Progress` blue, `Completed` teal/green, `Overdue` red, `Free` green, `Booked` amber) and Priorities (`High` red, `Medium` amber, `Low` grey) always render both an icon and visible text label.
4. **Accessibility & Motion:** Maintain WCAG AA contrast across light and dark modes, visible `2px` `--ef-accent` `:focus-visible` outlines, `>= 40px` mobile tap targets at `390px`, and zero animations when `prefers-reduced-motion: reduce` is set.
5. **Storefront Theme Isolation:** `extensions/eventflow-booking/assets/eventflow-booking.css` scopes every selector with `.ef-`, computes `--ef-sf-tint` (`6%` / `12%` dark) and `--ef-sf-tint-border` (`22%` / `34%` dark) dynamically via `color-mix(in srgb, var(--ef-sf-accent) ..., transparent)` driven by merchant `accent_color` (`--ef-accent-custom`), inherits theme typography on launcher buttons/helpers, and pairs explicit light/dark `--ef-sf-card-bg` + `--ef-sf-text` inside `.ef-booking-card` so modal and inline forms remain high-contrast on both light and dark Shopify themes.

---

## Finance Definitions & Profit Visibility Architecture (`app/lib/finance.server.ts`)

All financial math uses `decimal.js` (`Decimal`) and excludes `CANCELLED` events from store totals:

- **Revenue (Net):** `event.sellingAmount − event.taxAmount` (`taxAmount` defaults to `0.00`). Extracted from Shopify order `tax_lines` (or proportional order tax fallback) on booking creation and carried into converted events.
- **Committed Vendor Cost:** Sum of `agreedCharge ?? vendor.charges` across assigned `EventVendor` rows.
- **Paid So Far:** Sum of recorded `Expense.amount` values for the event.
- **Pending Vendor Payments:** Sum of `max(0, agreedCharge - sum(linkedExpenses))` per assigned vendor (`Expense.eventVendorId`, set `null` on vendor removal while preserving expenses).
- **Effective Budget:** `event.estimatedBudget` when `> 0` (`"Budget: manual"`), otherwise `committedVendorCost` (`"Budget: from vendors"`).
- **Profit So Far / Final Profit (`?profit=1` only):** `Revenue − Paid so far` (labelled `"Final profit"` when `status === "COMPLETED"`, otherwise `"Profit so far (provisional)"`).
- **Projected Profit (`?profit=1` only):** `Revenue − max(Effective budget, Paid so far + Pending vendor payments)`.
- **Margin % (`?profit=1` only):** `(profit / Revenue) × 100` when `Revenue > 0`. Events with negative profit, `< 10%` margin, or `Paid so far > Effective budget` appear under **Events at Risk** when `?profit=1` is active.
- **Customer Payments & Balance Due (Public — always visible):** `Received = sum(EventPayment.amount)`, `Balance due = event.sellingAmount (gross) − Received`. Profit formulas do not depend on `EventPayment`. Converting a confirmed booking with a `PAID` `ShopifyOrder` auto-creates one `EventPayment` equal to `bookingAmount` inside the conversion transaction (with duplicate guard).
- **Profit Visibility Gate (`shouldRevealProfit`):** Dashboard (`app._index.tsx`), Events list (`app.events._index.tsx`), and Event Detail (`app.events.$id._index.tsx`) loaders omit all profit, margin, and `Events at Risk` fields unless `?profit=1` is present in the request URL; UI renders `"Calculate profit"` links (`?profit=1`) when omitted.

---

## Pre-Launch Event Enhancements & Merchant Onboarding (Batches 1–2)

- **Start Time (`Booking.startTime`, `Event.startTime`):** Optional 24-hour `"HH:MM"` string validated via `normalizeStartTime` / `optionalStartTimeField` and formatted to 12-hour wall-clock labels (`"7:00 PM"`) via `formatStartTime` so event start times never shift across timezones. Captured optionally on storefront (`_ef_start_time`) and Admin create/edit forms, carried on booking conversion.
- **Event Notes (`updateEventNotes`):** Event Detail Overview supports direct inline saving (`intent: "updateNotes"`) with Zod `2000`-character validation and `shopId` scoping.
- **WhatsApp Quick Link (`app/lib/whatsapp.ts`):** Pure client-safe `normalizePhoneForWhatsApp` + `buildWhatsAppUrl` generating `https://wa.me/<digits>?text=...` links on Booking Detail and Event Detail using stored customer phone numbers (`+91` default applied only to 10-digit numbers without an explicit `+` country code; hidden when invalid).
- **Dashboard Setup Checklist (`app/models/shop-setup.server.ts`):** Stores `setupDismissed`, `setupThemeBlockDone`, `setupProductTaggedDone`, and `setupTestOrderDone` per `Shop`, while auto-detecting real `Booking` / `Event` rows so test-order and booking-review steps tick automatically.
- **Default Tasks & Settings (`app/models/default-tasks.server.ts`, `app/routes/app.settings.tsx`):** `createEvent` and `convertBookingToEvent` auto-create 8–9 standard tasks inside the same database transaction when `Shop.autoCreateDefaultTasks` is `true` (default ON), computing UTC due dates relative to `eventDate` (`null` if missing or already passed relative to shop today; `Task.dueDate` nullable). Skips if any task already exists on the event (`existingCount > 0`) to prevent duplicates on retry.
- **Printable Event Summary (`app/routes/app.events.$id.print.tsx`):** Shop-scoped read-only run-sheet excluding all money, budget, payment, and profit fields, styled with `@media print` rules in `app/styles/eventflow.css`.
- **CSV Export (`app/lib/csv.ts`, `app/routes/app.events.export.ts`, `app/routes/app.expenses.export.ts`):** Authenticated, shop-scoped downloads triggered with App Bridge `fetch` (`app/lib/download-csv.ts`) honoring active list filters (`buildEventsListQuery` / `buildExpensesListWhere`), capped at `CSV_EXPORT_ROW_LIMIT = 2000`, prefixed with UTF-8 BOM (`\uFEFF`), and formula-hardened (`'` before cells starting with `=`, `+`, `-`, `@`, `\t`, `\r`). Events CSV omits all profit/margin fields.
- **Month Calendar View (`app/lib/calendar.ts`, `app/routes/app.calendar.tsx`):** Zero-dependency 7-column desktop grid + 390px mobile agenda view using `getShopTodayStartUtc` for shop-timezone "Today" highlighting, showing non-cancelled events by default with zero profit or money fields.
- **Public Legal & Support Pages (`app/lib/legal.server.ts`, `app/components/PublicPageLayout.tsx`, `app/routes/privacy.tsx`, `terms.tsx`, `support.tsx`):** Unauthenticated public routes reading `SUPPORT_EMAIL` and `LEGAL_ENTITY_NAME` from environment variables (with draft placeholders when unset) and linked from both the embedded app footer (`app/routes/app.tsx`) and landing page (`app/routes/_index/route.tsx`).

---

## Billing & Plan Limits Architecture (`Phase 11`, Batches 1–6)

- **Single Plan Source (`app/lib/plans.ts`):** Defines `free` (`$0`, `2` active events, `10` vendors; includes `calendar`, `printableSummary`, `whatsapp`), `growth` (`$49/mo` or `$490/yr`, `14`-day trial, `15` active events, unlimited vendors; adds `vendorAvailability`, `defaultTasks`, `hideBadge`), and `pro` (`$99/mo` or `$990/yr`, `14`-day trial, unlimited events/vendors; adds `advancedMoney`, `customerPayments`, `csvExport`, and `COMING_SOON` `customTemplates`), plus `FOUNDING_DISCOUNT` (`30%` off first 12 months for first `50` merchants). `getPlanFeatureFlags` and `getShopPlanKey` provide consistent feature resolution.
- **Shop Subscription Cache & Sync (`app/models/billing.server.ts`):** Reads `currentAppInstallation.activeSubscriptions` from Shopify Admin GraphQL (`requireAuthenticatedShop` refreshes every `15m` when stale; `?billing_updated=1` forces refresh) and caches `subscriptionId`, `subscriptionPlanKey`, `subscriptionStatus`, `subscriptionInterval`, `subscriptionTrialEndsAt`, `subscriptionCheckedAt`, and `foundingDiscountApplied` on `Shop`. Any non-`ACTIVE` status (`FROZEN`, `DECLINED`, `CANCELLED`, `EXPIRED`, `PENDING`) resolves immediately to `"free"` via `resolveEffectivePlanKey`.
- **Subscription Lifecycle (`app/routes/app.plans.tsx` & `app/routes/webhooks.app_subscriptions.update.tsx`):** Uses `appSubscriptionCreate` (`test: isBillingTestMode()` defaulting `true`, `trialDays: 14`, `replacementBehavior: APPLY_IMMEDIATELY`, optional Founding 30% discount) returning a Shopify `confirmationUrl` opened at `_top`, `appSubscriptionCancel` for Downgrade-to-Free, and an HMAC-verified, `ProcessedWebhook`-idempotent `app_subscriptions/update` webhook. Active events count excludes `COMPLETED` and `CANCELLED` events per shop (`getShopActiveUsage`, `getDashboardData` usage meter + 80% threshold nudge).
- **Server-Side Limits & Feature Gates (`Batch 3`):** `assertActiveEventLimitTx` and `assertVendorLimitTx` lock the `Shop` row (`FOR UPDATE`) inside transactions to enforce `activeEvents` (`createEvent`, `convertBookingToEvent`, and reopening `COMPLETED`/`CANCELLED` events via `updateEvent`/`updateEventStatus`) and `vendors` (`createVendor`), returning HTTP `403` with `/app/plans` links from actions while leaving webhooks/order sync and edits on existing/downgraded data unblocked. All 8 implemented feature flags (`advancedMoney`, `customerPayments`, `calendar`, `printableSummary`, `csvExport`, `vendorAvailability`, `defaultTasks`, `whatsapp`) are enforced directly in route loaders/actions and models alongside the `?profit=1` gate.
- **Locked-Feature UI (`Batch 4`):** `app/components/PlanLock.tsx` (`LockedFeatureCard`, `LockedInlineCue`, `LimitReachedBanner`) renders consistent `"Available on Growth/Pro"` cues and `/app/plans` links across Admin pages for locked implemented features and reached capacity limits, without exposing `customTemplates` outside the Plans comparison table (`Coming soon`).
- **Storefront Badge (`Batch 5`):** `syncStorefrontBadgeMetafield` writes the scope-free `AppInstallation` app-data metafield (`eventflow.hide_badge` boolean) during subscription sync, cancellation, and `app_subscriptions/update` webhooks. `extensions/eventflow-booking/blocks/booking-form.liquid` reads `app.metafields.eventflow.hide_badge.value` and displays `"Powered by EventFlow"` on Free stores while hiding it on Growth/Pro (`read_orders,read_products` scopes unchanged).
