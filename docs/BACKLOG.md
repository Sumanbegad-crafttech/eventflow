# EventFlow — Product & Engineering Backlog

This document tracks remaining planned phases after **Phase 7B (Colour Theme & Visual Consistency Round)**. All items below are out of scope for MVP + visual polish and must be planned, tested with Vitest, and reviewed with the owner before modifying money rules, schema, or production infrastructure.

---

## Phase 8: Money-Logic & Pricing Refinements

> *Kept intentionally frozen during Batch 1–5 QA refinements and Phase 7 / 7B.*

- [ ] **Order Amendments, Refunds & Cancellations Sync:** Decide how partial/full Shopify order refunds or order edits (`orders/updated` webhook) should reflect on `ShopifyOrder.totalPrice`, `Booking.bookingAmount`, and linked `Event.sellingAmount` (read-only audit badge vs configurable prompt).
- [ ] **Deposit vs Full Package Payment Tracking:** Distinguish package booking deposit collected at Shopify checkout vs total event selling price (`Event.sellingAmount`) and balance due, without double-counting revenue on Dashboard or Event Financial Summary.
- [ ] **Tax, Discounts & Multi-Line-Item Precision:** Audit discounted order line items, quantity > 1 bookings on one order, and GST / tax-inclusive vs tax-exclusive reporting clarity.
- [ ] **Vendor Charge → Expense Shortcut (Optional Workflow):** Evaluate an explicit merchant-triggered "Record Vendor Payment as Expense" action (keeping automatic profit integrity: never auto-summing `agreedVendorCharges` with `actualExpenses` unless recorded as an `Expense`).
- [ ] **Budget Zero / Converted Booking UX:** Review converted bookings (`estimatedBudget = 0.00` initially vs `>= 500` requirement when editing) and decide whether to add an optional estimated budget prompt during Convert to Event.
- [ ] **Regression Tests (`vitest`):** Add `Prisma.Decimal` integration tests covering every new money formula and edge case.

---

## Phase 9: Pre-Deploy Essentials

- [ ] **Protected Customer Data (PCD) & Partner Dashboard Review:** Confirm Level 1 / Level 2 Protected Customer Data access answers and minimal-scope (`read_orders,read_products`) justification match Partner Dashboard configuration.
- [ ] **Production Environment & Secrets Audit:** Provision production environment variables (`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `SHOPIFY_APP_URL`, pooled PostgreSQL `DATABASE_URL`), verify `.env` stays out of VCS, and test `prisma migrate deploy` in production mode.
- [ ] **Reliability, Logging & Error Monitoring:** Configure structured error reporting/alerting for failed webhooks, Admin GraphQL errors, and unhandled route exceptions; ensure retry/dead-letter visibility for `ProcessedWebhook` failures.
- [ ] **Security & Compliance Headers:** Verify Shopify embedded CSP `frame-ancestors`, strict HTTPS redirects, session cookie security attributes in production (`NODE_ENV=production`), and GDPR compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) against staging.
- [ ] **Visual QA Pass on Storefront & Dark Mode:** Inspect the committed Storefront Booking Form (`9bb472d`) on light and dark storefront themes at `1280×800` and `390×844` in a real browser, plus verify Shopify Admin dark mode (`prefers-color-scheme: dark`) across all Admin pages.

---

## Phase 10: Deployment

- [x] **Production Hosting Setup (`Prepared in Phase 10`):** `@vercel/react-router` conditional preset, `vercel.json` (`iad1` region + Prisma build/migrate command), Neon pooled + direct DB config, `GET /healthz`, and `docs/DEPLOYMENT_NOTES.md` ready in repo.
- [ ] **Execute Live Production Deployment:** Create dedicated Production Partner app + `shopify app config link --config production`, set Vercel env vars, deploy from GitHub `main`, and run `shopify app deploy --config production`.
- [ ] **Backups & Smoke Test:** Enable automated Neon backups/branches, install the production app on a clean test store, run a real Bogus Gateway test booking through Convert → Event → Vendor → Task → Expense, and confirm `GET /healthz?check=db` + Compliance endpoints cleanly.

---

## Phase 11: Launch Tasks

- [ ] **Shopify App Store Listing Assets:** Prepare app icon, feature screenshots (desktop & mobile), demo walkthrough video/screencast, feature copy, pricing plan configuration (or Free Launch billing setup), privacy policy URL, and support contact URL/FAQ.
- [ ] **Merchant Onboarding Guide:** Add an in-app quick-start link or merchant guide explaining how to tag booking products (`eventflow-package`) and add the **EventFlow Booking Form** block in the Theme Editor.
- [ ] **App Store Submission & Review:** Run Shopify's automated pre-submission checks, respond to reviewer feedback, verify clean uninstall/reinstall OAuth flow, and monitor initial merchant installs post-approval.
