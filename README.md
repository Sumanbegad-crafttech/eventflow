# EventFlow

EventFlow is a public embedded Shopify application built with **React Router v7**, **TypeScript**, **Polaris Web Components (`@shopify/polaris-types`)**, **App Bridge React**, **PostgreSQL**, and **Prisma**.

It helps Shopify merchants sell event packages on their storefront, capture customer booking details at checkout, convert confirmed bookings into managed events, assign vendors, track event tasks, and monitor event expenses and estimated profit in their store's native currency and timezone.

---

## Core Modules

1. **Dashboard (`/app`)**: Real-time summary across 9 KPI cards (Total Bookings, Pending Bookings, Total Events, Upcoming Events, Completed Events, Pending Tasks, Total Vendors, Total Expenses, Estimated Profit) plus recent bookings, upcoming events, pending tasks with overdue badges, and recent expenses.
2. **Bookings (`/app/bookings`, `/app/bookings/:id`)**: View bookings synced from Shopify orders, inspect missing-detail badges, transition statuses (`Pending` → `Confirmed` / `Cancelled`) without mutating Shopify orders, convert `Confirmed` bookings into `Event` records transactionally, and run **Sync Shopify orders** (`read_orders`).
3. **Events (`/app/events`, `/app/events/new`, `/app/events/:id`, `/app/events/:id/edit`)**: Full CRUD, status management, event vendor assignments with agreed charges, event-scoped tasks and expenses, and Decimal-safe Profit Summary (`Selling Amount`, `Estimated Budget`, `Vendor Commitments`, `Recorded Expenses`, `Estimated Profit`).
4. **Vendors (`/app/vendors`)**: Manage reusable service vendors (`PHOTOGRAPHER`, `DECORATOR`, `CATERER`, `DJ`, `FLORIST`, `MAKEUP_ARTIST`, `TRANSPORTATION`, `OTHER`). Prevents deleting a vendor while still assigned to events.
5. **Tasks (`/app/tasks`)**: Create/edit/complete tasks linked to events, filter by status/priority/event, and automatically flag overdue tasks using the shop's IANA timezone (`shop.ianaTimezone`).
6. **Expenses (`/app/expenses`)**: Track categorized expenses linked to events with shop-currency formatting.
17. **Storefront Theme App Extension (`extensions/eventflow-booking`)**: App Block (`EventFlow Booking Form`) that defaults to **Button with popup** (or **Inline form**), opens the 3-step booking form in an accessible `<dialog>` modal (also triggerable via `[data-eventflow-open]` or `#eventflow-book`), and collects `Event Type`, `Event Date`, `Event Location`, `Guests`, contact details (`_ef_name`, `_ef_email`, `_ef_phone`), start time (`_ef_start_time`), and notes (`_ef_requirements`) as cart line item properties without hiding visible checkout fields in cart.

---

## Prerequisites

- **Node.js**: `^20.19 || ^22.12 || >=24.0`
- **PostgreSQL**: Local or hosted PostgreSQL instance (tested on PostgreSQL 19)
- **Shopify CLI**: Logged into your Shopify Partner organization (`shopify auth login`)

---

## Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and populate your PostgreSQL URLs:
   ```env
   DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/eventflow?schema=public"
   TEST_DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/eventflow_test?schema=public"
   ```
   > **Note:** Shopify CLI automatically injects `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, and `SCOPES` when running `shopify app dev`. Never commit `.env`.

3. **Create databases & run Prisma migrations**:
   Ensure both `eventflow` and `eventflow_test` databases exist in PostgreSQL, then run:
   ```bash
   npx prisma migrate deploy
   npx prisma generate
   ```

4. **Start local Shopify development server**:
   ```bash
   shopify app dev
   ```
   Press `P` to open the preview URL and install/preview EventFlow inside your Shopify Partner development store.

---

## Storefront & Partner Dashboard Setup

- **API Scopes**: Configured in `shopify.app.toml` as `read_orders,read_products` (strict least privilege; no `read_customers`).
- **Protected Customer Data (PCD)**: Enable Protected Customer Data access and required order/contact fields in Shopify Partner Dashboard under **App Setup → Protected customer data access** for `orders/create` and `orders/updated` webhooks in live stores.
- **Theme App Extension**: In **Online Store → Themes → Customize**, add the **Event Booking Form** app block from `EventFlow` onto your event package product template, and optionally tag booking products with `eventflow-package` as a fallback signal.

---

## Webhook & Compliance Endpoints

Configured in `shopify.app.toml` (`api_version = "2027-01"`):

- `app/uninstalled` → `/webhooks/app/uninstalled` (anonymizes/deactivates shop session state)
- `app/scopes_update` → `/webhooks/app/scopes_update`
- `orders/create` → `/webhooks/orders/create` (idempotent `ProcessedWebhook` + `Booking` creation)
- `orders/updated` → `/webhooks/orders/updated` (syncs `ShopifyOrder` mirror & line items safely)
- `customers/data_request` → `/webhooks/customers/data_request`
- `customers/redact` → `/webhooks/customers/redact` (anonymizes customer/booking PII while retaining aggregate financial amounts)
- `shop/redact` → `/webhooks/shop/redact` (cascades deletion of shop, sessions, customers, bookings, events, vendors, tasks, expenses)

---

## Scripts & Verification

```bash
# Run automated Vitest suite (uses TEST_DATABASE_URL ending in _test)
npm test

# TypeScript + React Router route typecheck
npm run typecheck

# ESLint check
npm run lint

# Production Vite build (client + SSR)
npm run build
```
