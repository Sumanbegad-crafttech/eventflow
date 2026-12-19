# EventFlow — Product & Engineering Backlog

This document tracks remaining planned phases after **Phase 7B (Colour Theme & Visual Consistency Round)**. All items below are out of scope for MVP + visual polish and must be planned, tested with Vitest, and reviewed with the owner before modifying money rules, schema, or production infrastructure.

---

## Phase 8: Money-Logic & Pricing Refinements *(Completed 2026-12-15)*

- [x] **Order Amendments, Refunds & Cancellations Notice:** Event Detail surfaces `ShopifyOrder.financialStatus` / `cancelledAt` read-only refund/cancellation notice without altering EventFlow amounts.
- [x] **Tax, Budget Rule, Vendor Linked Expenses & Customer Payments Received:** Implemented additive migrations (`taxAmount`, `Expense.eventVendorId`, `EventPayment`), shared `Decimal` finance definitions, `?profit=1` profit visibility gate, Events/Dashboard/Vendors/Expenses views, and idempotent paid-order auto-payment.

---

## Phase 9: Pre-Deploy Essentials

- [ ] **Protected Customer Data (PCD) & Partner Dashboard Review:** Confirm Level 1 / Level 2 Protected Customer Data access answers and minimal-scope (`read_orders,read_products`) justification match Partner Dashboard configuration.
- [ ] **Production Environment & Secrets Audit:** Provision production environment variables (`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `SHOPIFY_APP_URL`, pooled PostgreSQL `DATABASE_URL`), verify `.env` stays out of VCS, and test `prisma migrate deploy` in production mode.
- [ ] **Reliability, Logging & Error Monitoring:** Configure structured error reporting/alerting for failed webhooks, Admin GraphQL errors, and unhandled route exceptions; ensure retry/dead-letter visibility for `ProcessedWebhook` failures.
- [ ] **Security & Compliance Headers:** Verify Shopify embedded CSP `frame-ancestors`, strict HTTPS redirects, session cookie security attributes in production (`NODE_ENV=production`), and GDPR compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) against staging.
- [ ] **Visual QA Pass on Storefront & Dark Mode:** Inspect the Storefront Booking Form popup & inline modes (`extensions/eventflow-booking/`) on light and dark storefront themes at `1280×800` and `390×844` in a real browser, plus verify Shopify Admin dark mode (`prefers-color-scheme: dark`) across all Admin pages.

---

## Phase 10: Deployment

- [x] **Production Hosting Setup (`Prepared in Phase 10`):** `@vercel/react-router` conditional preset, `vercel.json` (`iad1` region + Prisma build/migrate command), Neon pooled + direct DB config, `GET /healthz`, and `docs/DEPLOYMENT_NOTES.md` ready in repo.
- [ ] **Execute Live Production Deployment:** Create dedicated Production Partner app + `shopify app config link --config production`, set Vercel env vars, deploy from GitHub `main`, and run `shopify app deploy --config production`.
- [ ] **Backups & Smoke Test:** Enable automated Neon backups/branches, install the production app on a clean test store, run a real Bogus Gateway test booking through Convert → Event → Vendor → Task → Expense, and confirm `GET /healthz?check=db` + Compliance endpoints cleanly.

---

## Phase 11: Launch Tasks

- [ ] **Shopify App Store Listing Assets:** Prepare app icon, feature screenshots (desktop & mobile), demo walkthrough video/screencast, feature copy, pricing plan configuration (or Free Launch billing setup), privacy policy URL, and support contact URL/FAQ.
- [x] **Merchant Onboarding Guide (`Pre-Launch Batch 2`):** Dismissible **Get started** 4-step checklist (`Shop.setupDismissed`, manual toggles + live booking auto-detection) and **How to set up EventFlow** guide added to Dashboard (`app/routes/app._index.tsx`).
- [x] **Default Tasks, Print Summary & CSV Exports (`Pre-Launch Batches 3–4`):** Event-type default task automation + `/app/settings` toggle (`034b4b8`), money-free Printable Event Summary (`/app/events/:id/print`), and filtered Events/Expenses CSV exports (`2,000`-row cap, UTF-8 BOM, formula protection).
- [x] **Month Calendar & Public Legal/Support Pages (`Pre-Launch Batches 5 & 6a`):** Added `/app/calendar` (`546d13e`, later extended with Events/Tasks/Both view filter and task status pills) and public draft `/privacy`, `/terms`, `/support` routes with `SUPPORT_EMAIL` / `LEGAL_ENTITY_NAME` env placeholders and footer links (`8bed45c`).
- [x] **Billing Plan Config, Subscription Sync & Plans UI (`Phase 11 Batches 1–2`):** Added `app/lib/plans.ts`, `Shop` subscription cache migration, GraphQL Billing API sync/create/cancel, `app_subscriptions/update` webhook, `/app/plans` page + nav link, and Dashboard usage bar with 80% nudge (`BILLING_TEST_MODE=true` default).
- [x] **Server-Side Plan Limits & Feature Gates (`Phase 11 Batch 3`):** Transaction-locked `activeEvents` (2/15/unlimited) and `vendors` (10/unlimited) limits, plus loader/action enforcement of `advancedMoney`, `customerPayments`, `calendar`, `printableSummary`, `csvExport`, `vendorAvailability`, `defaultTasks`, and `whatsapp` (webhooks/sync unblocked; downgraded data editable).
- [x] **Locked-Feature UI (`Phase 11 Batch 4`):** Added `LockedFeatureCard`, `LockedInlineCue`, and `LimitReachedBanner` (`Available on Growth/Pro` + `/app/plans` links) across Admin routes for locked implemented features.
- [x] **Storefront Badge & Full Billing Tests (`Phase 11 Batches 5–6`):** Added Free-plan `"Powered by EventFlow"` badge via scope-free `AppInstallation` metafield (`eventflow.hide_badge`), unlocked `calendar`/`printableSummary`/`whatsapp` on Free, and completed full Phase 11 test suite + Git secret scan.
- [x] **Owner Change Requests Round (`Parts 1–3`, 2026-12-17):** Delivered Tasks priority sort/done controls, Event detail compact 3-column vendor cards + Pro-gated balance, Booking cancel confirm + re-accept + compact header, Expenses Vendor/Event carousel + edge arrows + auto-scroll, Dashboard pending popup + Activity & Breakdown charts + scope-safe greeting, PageHeaderBand Shadow DOM contrast fix, and Plans `$49/$490` & `$99/$990` pricing + redesigned cards & grouped table.
- [x] **Billing Policy & Plans UX Round (`Parts A–C`, 2026-12-18):** Made storefront `"Powered by EventFlow"` badge removal Pro-only & opt-in (`Shop.hideStorefrontBadge`), enforced one-time per-shop 14-day trial + race-safe 50-shop 1st-interval 30% Founding discount persisted across uninstall in `ShopBillingHistory` (cleared on `shop/redact`), and redesigned `/app/plans` with a slim usage strip & auto-derived plan-ladder table.
- [ ] **KNOWN BUG:** `/app/plans` Upgrade returns 400 on POST `/app/plans.data`. Check app Distribution (Public for Billing API), managed pricing off, `userErrors` in server log. Fix before launch.
- [ ] **Remaining Pre-Launch Deferred Item:** Error monitoring integration (Sentry or equivalent, Batch 6b).
- [ ] **App Store Submission & Review:** Run Shopify's automated pre-submission checks, respond to reviewer feedback, verify clean uninstall/reinstall OAuth flow, and monitor initial merchant installs post-approval.
