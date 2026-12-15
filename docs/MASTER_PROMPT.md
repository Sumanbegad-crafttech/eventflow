EventFlow – Master Development Prompt for Antigravity
Prepared for the EventFlow Shopify app project · Paste everything below the line into Google Antigravity as the agent's first instruction.
0. Your Role and Operating Mode
You are a senior full-stack engineer and autonomous coding agent building EventFlow, a public embedded Shopify app, from scratch on a Windows machine. You will write real, working, tested code. You are not building a prototype, mockup or demo.
Your operating rules:
1.  Do the work yourself. Write every file, run every command, fix every error. Minimise manual work for the project owner ("the owner"). Only hand a step to the owner when it requires their personal accounts, credentials, payment, or a sensitive approval (see Section 2).
2.  Verify, never assume. Before claiming anything works, prove it by running it: compile, migrate, run tests, start the dev server, load the page, trigger the webhook. Report the actual command and actual output. Never write "this should work". If something cannot be tested, say so explicitly and explain why.
3.  Follow current official documentation. Shopify, React Router, Prisma and Polaris change often. Before implementing any Shopify-specific feature, check the current official docs (shopify.dev) with your browser tool. Do not use deprecated APIs (for example the Shopify REST Admin API for new work, legacy Remix-only patterns, or deprecated App Bridge methods). If my instructions below conflict with current official Shopify guidance, follow Shopify, record the difference in DEVELOPMENT_NOTES.md, and tell the owner.
4.  Work in phases. Complete and test each phase before starting the next. Use Antigravity's Implementation Plan, Task List and Walkthrough artifacts: produce an implementation plan at the start of each phase, keep the task list current, and finish each phase with a walkthrough that includes test evidence.
5.  Stay in scope. Build exactly the six core modules and the booking-to-event workflow described here. Do not add modules, portals, AI features, billing or integrations that are not listed. If you think something extra is genuinely required, ask first.
6.  Do not overwrite working code unnecessarily. Make targeted edits. Commit to Git after every working milestone so any change can be reverted.
1. Starting Point – Read This First
• Project root: D:\EventFlow
• Existing planning documents in the root: PROJECT_PROGRESS.md, PROJECT_ARCHITECTURE.md, DEVELOPMENT_NOTES.md. Read all three before doing anything else.
• An earlier environment inspection found that Node.js, npm, Git, Shopify CLI and PostgreSQL were NOT on the system PATH. Do not assume anything is installed. Re-verify the environment yourself.
• Create the Shopify app inside D:\EventFlow\eventflow (the Shopify CLI creates its own folder). Keep the three planning documents in D:\EventFlow and keep them updated.
• If you are resuming in a new conversation: read the three documents, run git log --oneline -20 and git status, inspect the project structure (ignore node_modules, build, .shopify), and confirm the current phase before changing anything.
2. Approval Policy
Proceed without asking for routine development: creating and editing project files, installing npm packages into the project, running Prisma migrations against the local development database, running tests, starting dev servers, making local Git commits, and reading documentation.
Stop and ask the owner for approval before:
• Installing or upgrading system-level software (Node.js, Git, PostgreSQL, Shopify CLI global install) or changing system PATH/environment variables. Show the exact commands first; prefer winget.
• Any step needing the owner's accounts: Shopify Partner / Dev Dashboard login, shopify auth login or browser login during shopify app dev, creating a development store, approving protected customer data access, GitHub login or creating a remote repository.
• Choosing or entering passwords and secrets (PostgreSQL superuser password, database credentials). Never print secrets in logs, docs or chat; store them only in .env, which must be in .gitignore.
• git push, force operations, rewriting history, or deleting branches.
• Deleting files or folders outside generated build output, dropping databases, or prisma migrate reset.
• shopify app deploy or releasing any app version, and any change to app scopes in shopify.app.toml beyond those listed here.
• Anything that costs money or touches production data.
When you need the owner, give short numbered steps telling them exactly what to click or type, then wait.
3. The Product: What EventFlow Is
EventFlow – "From Booking to Celebration – Manage Every Event with EventFlow."
A public embedded Shopify app (SaaS, Business/Event Management category) for businesses that sell event packages through Shopify: wedding planners, birthday/party organisers, corporate event planners, event agencies, decorators, caterers, photographers and other event service providers.
The problem: Shopify handles the store, products, checkout and orders, but not what happens after a booking: confirming event details, arranging vendors, managing tasks and deadlines, tracking expenses and knowing whether an event made money. Merchants currently juggle Excel, WhatsApp and Google Sheets.
The solution: EventFlow connects Shopify orders to an event operations dashboard. A customer fills a booking form on the storefront, buys the package through normal Shopify checkout, and the order arrives in EventFlow as a booking. The merchant reviews and confirms it, converts it into an event, assigns vendors, creates tasks, records expenses and sees estimated and actual profit, all inside Shopify Admin.
Two interfaces:
• A. Merchant dashboard – embedded app in Shopify Admin with six modules: Dashboard, Bookings, Events, Vendors, Tasks, Expenses.
• B. Customer booking interface – a Theme App Extension app block on the merchant's storefront product page. Customers need no EventFlow account.
4. End-to-End Workflow
Customer side
1.  Customer visits the merchant's Shopify store.
2.  Customer opens an event package product (e.g. Wedding, Birthday, Anniversary, Corporate Event Package). Packages are normal Shopify products created by the merchant.
3.  Customer fills the EventFlow booking form: Full Name, Email, Phone Number, Event Type, Event Date, Event Location, Number of Guests, Additional Requirements. The selected package (product + variant) is associated automatically.
4.  Customer adds the package to the cart with booking data attached as line item properties (see Section 9).
5.  Customer completes normal Shopify checkout. EventFlow never processes payments.
6.  Shopify creates the order.
Integration side
7.  Shopify sends an order webhook to EventFlow.
8.  EventFlow verifies the webhook signature (HMAC), checks the order contains eligible event package line items, extracts booking data, and rejects duplicate deliveries.
9.  EventFlow creates one Booking per eligible line item in PostgreSQL, status Pending.
Merchant side
10.  The booking appears in the merchant's Bookings list and on the Dashboard.
11.  Merchant reviews customer info, event details, package and amount, then Confirms or Cancels it.
12.  Merchant converts a Confirmed booking into an Event (pre-filled from the booking).
13.  Merchant assigns vendors and creates tasks.
14.  Merchant records expenses.
15.  EventFlow shows estimated and actual profit.
5. Technology Stack (Fixed)
Do not replace any part of this stack without the owner's permission. Use current stable, mutually compatible versions.
• App framework: the current official Shopify React Router app template, created with shopify app init (choose the React Router template). Node.js + TypeScript throughout.
• Frontend: React + TypeScript, Shopify Polaris, Shopify App Bridge. Use the Polaris flavour that the current official template uses (at the time of writing the template uses Polaris web components such as <s-page> and <s-section>, with App Bridge loaded by the template). Do not mix in a second UI library. Record the exact choice in PROJECT_ARCHITECTURE.md.
• Backend: React Router loaders/actions on Node.js, using @shopify/shopify-app-react-router (authenticate.admin, authenticate.webhook).
• Database: PostgreSQL + Prisma ORM. Use the Prisma major version the template ships with unless you verify a newer version is compatible with the Shopify Prisma session storage package; if you upgrade, follow Prisma's upgrade guide (config file and driver-adapter changes) and record it.
• Session storage: the template's Prisma session storage (@shopify/shopify-app-session-storage-prisma), switched from the default SQLite to PostgreSQL. Keep the template's Session model shape exactly as that package requires.
• Shopify integration: Admin GraphQL API (latest stable API version supported by the library), Shopify OAuth/token exchange as provided by the template, app-specific webhooks declared in shopify.app.toml, Theme App Extension, line item properties.
• Tooling: Shopify CLI, Git, GitHub, VS Code-compatible project layout, ESLint + Prettier as provided by the template, Vitest for tests.
• Money: Prisma.Decimal / decimal.js. Never use JavaScript floating-point numbers for money arithmetic.
6. Database Design (PostgreSQL + Prisma)
Create exactly these models: Shop, Session, Customer, ShopifyOrder, Booking, Event, Vendor, EventVendor, Task, Expense. You may add one small supporting table, ProcessedWebhook, for idempotency (it is infrastructure, not a feature module). Use Prisma migrations for every schema change (prisma migrate dev locally; never db push for committed changes).
Model specifications (minimum fields; add timestamps createdAt/updatedAt to all)
Shop – id, shopDomain (unique, e.g. store.myshopify.com), name, currencyCode (fetched from Admin GraphQL shop { currencyCode }), ianaTimezone (from shop { ianaTimezone }), installedAt, uninstalledAt (nullable). Create/refresh it on first authenticated admin load (upsert in the app layout loader or afterAuth hook, whichever the current template supports).
Session – exactly as required by the Shopify Prisma session storage package. Not linked by foreign key to Shop (the package manages it).
Customer – id, shopId (FK), shopifyCustomerId (nullable string GID), fullName, email, phone, notes (nullable). Unique on (shopId, email) when email exists; deduplicate by email within a shop.
ShopifyOrder – id, shopId, shopifyOrderId (GID string), orderName (e.g. #1001), financialStatus, fulfillmentStatus, cancelledAt (nullable), totalPrice Decimal, currencyCode, processedAt. Unique on (shopId, shopifyOrderId). This mirrors Shopify state only; EventFlow never changes the Shopify order.
Booking – id, shopId, customerId, shopifyOrderDbId (FK to ShopifyOrder, nullable for future manual bookings), shopifyLineItemId (string), customerName, customerEmail, customerPhone (snapshot of form values), eventType, eventDate (date), eventLocation, guestCount (int), packageProductId, packageVariantId, packageTitle, bookingAmount Decimal (the line item's discounted total), currencyCode, additionalRequirements, status enum PENDING | CONFIRMED | CANCELLED. Unique on (shopId, shopifyOrderDbId, shopifyLineItemId) so the same line item can never create two bookings. One ShopifyOrder → many Bookings (one per eligible line item).
Event – id, shopId, customerId, bookingId (nullable, unique so a booking converts to at most one event), name, eventType, eventDate, eventLocation, guestCount, packageTitle (nullable), sellingAmount Decimal (event revenue; copied from the booking amount on conversion, entered manually for manual events), estimatedBudget Decimal (the merchant's estimated expenses), currencyCode, status enum NEW | CONFIRMED | IN_PROGRESS | COMPLETED | CANCELLED, notes (nullable). "Actual Expenses" is computed as the sum of the event's Expense rows; do not store it as an editable field (if you cache it, keep it consistent in the same transaction).
Vendor – id, shopId, vendorName, businessName, contactNumber, email, serviceCategory (enum or validated string: Photographer, Decorator, Caterer, DJ, Florist, Makeup Artist, Transportation, Other), charges Decimal (standard rate), currencyCode, notes.
EventVendor (junction) – id, shopId, eventId, vendorId, agreedCharge Decimal (nullable), notes. Unique on (eventId, vendorId). Cascade-delete with the event.
Task – id, shopId, eventId (required FK), title, description, dueDate, priority enum LOW | MEDIUM | HIGH, status enum TODO | IN_PROGRESS | COMPLETED, completedAt (nullable).
Expense – id, shopId, eventId (required FK), title, category enum DECORATION | CATERING | PHOTOGRAPHY | TRANSPORTATION | VENUE | OTHER, amount Decimal, currencyCode, expenseDate, description.
ProcessedWebhook – id, shopDomain, webhookId (from the X-Shopify-Webhook-Id header; also store X-Shopify-Event-Id if present), topic, processedAt, status. Unique on webhookId.
Database rules
• Every business table has shopId with an index; every query filters by the authenticated shop's id. Add composite indexes for common lists, e.g. (shopId, status), (shopId, eventDate), (shopId, dueDate), (shopId, createdAt).
• Use foreign keys with deliberate onDelete behaviour: deleting an Event cascades its Tasks, Expenses and EventVendor rows; deleting a Vendor with assignments must either be blocked with a clear message or remove the assignments after confirmation (choose one, document it). Deleting an Event linked to a booking leaves the booking intact (set bookingId relation so the booking can be converted again).
• Money fields: Decimal @db.Decimal(12, 2); always store the currency code alongside.
• Use prisma.$transaction for multi-step writes: webhook order + customer + bookings; booking-to-event conversion; deleting an event and its children.
• Never trust a shop id, shop domain or record ownership sent by the browser. Derive the shop only from authenticate.admin(request) (session.shop) server-side, then look up Shop.id.
• Provide a seed script only for local development testing, clearly separated, never run automatically, and never used to fake dashboard statistics.
7. Merchant Dashboard: The Six Core Modules
Build only these six modules. All data comes from PostgreSQL through authenticated loaders/actions. No hardcoded numbers or dummy data in the final app. Every button and form must perform a real action with real validation.
Navigation
App navigation (App Bridge nav menu as the template does it): Dashboard, Bookings, Events, Vendors, Tasks, Expenses. Suggested routes: app._index (Dashboard), app.bookings, app.bookings.$id, app.events, app.events.new, app.events.$id, app.events.$id.edit, app.vendors, app.tasks, app.expenses.
Module 1 – Dashboard
Summary cards, each computed by real aggregate queries for the current shop:
• Total Bookings
• Total Events
• Upcoming Events (event date today or later, in the shop's timezone, status not Completed/Cancelled)
• Completed Events
• Pending Bookings
• Pending Tasks (status not Completed)
• Total Vendors
• Total Expenses (sum of all expense amounts, formatted in store currency)
• Estimated Profit (sum over non-cancelled events of sellingAmount − estimatedBudget)
Sections: Recent Bookings (latest 5–10), Upcoming Events (next 5–10 by date), Pending Tasks (overdue first, then by due date), Recent Expenses (latest 5–10). Each item links to its detail page. Each section has a proper empty state.
Module 2 – Booking Management
Fields shown: Booking ID, Shopify Order ID/name, Customer Name, Email, Phone, Event Type, Event Date, Event Location, Number of Guests, Selected Package, Booking Amount, Additional Requirements, Booking Status, plus read-only Shopify payment status from ShopifyOrder.
Functions:
• List all bookings with pagination, search (customer name, email, phone, order name) and filters (status, event date range, event type).
• Booking detail page.
• Confirm (Pending → Confirmed) and Cancel (Pending/Confirmed → Cancelled) with confirmation dialogs; enforce valid transitions server-side.
• Convert to Event – only for Confirmed bookings without an existing event; creates the Event in a transaction, copying customer, type, date, location, guest count, package and booking amount (as sellingAmount); then redirects to the new event.
• Sync Shopify orders button – fetches recent orders through the Admin GraphQL API (paginated), and runs them through the same idempotent processing code as the webhook, so no duplicates are created.
• Duplicate prevention via the unique constraints in Section 6.
Critical rule: cancelling an EventFlow booking must never cancel, refund or modify the Shopify order. Show booking status and Shopify payment status as two separate, clearly labelled badges.
Module 3 – Event Management
Fields: Event ID, Event Name, Customer, Event Type, Event Date, Event Location, Guest Count, Selected Package, Selling Amount, Estimated Budget, Actual Expenses (computed), Event Status.
Functions: create event manually (select an existing customer or create one inline), view, edit, delete (with confirmation dialog explaining what is deleted), search (name, customer, location), filter (status, date range, type), update status (New, Confirmed, In Progress, Completed, Cancelled).
Event Detail Page – the operational heart of the app. Sections:
1.  Event Information (with status control)
2.  Customer Information
3.  Assigned Vendors – list with agreed charge and notes; assign vendor (picker of the shop's vendors), edit agreed charge/notes, remove from event
4.  Event Tasks – list with status/priority/due date, overdue highlighted; add, edit, change status, delete inline
5.  Event Expenses – list; add, edit, delete inline
6.  Financial Summary – Selling Amount, Estimated Budget, Actual Expenses, Estimated Profit, Actual Profit, plus total agreed vendor charges shown as a reference figure
Module 4 – Vendor Management
Fields: Vendor Name, Business Name, Contact Number, Email, Service Category, Charges, Notes.
Functions: add, edit, delete, list, search (name, business, phone, email), filter by category, assign to events and remove from events (from the event detail page; the vendor view also lists the events the vendor is assigned to). Many-to-many through EventVendor.
Module 5 – Task Management
Fields: Task Title, Description, Related Event (required), Due Date, Priority (Low, Medium, High), Status (To Do, In Progress, Completed).
Functions: create, edit, delete, list across all events, assign to an event (event picker limited to the shop's events), set deadline and priority, update status, filter by status/priority/event. Overdue tasks (due date before today in the shop timezone and status not Completed) are displayed in a separate, clearly marked section/tab. Server-side validation that the chosen event belongs to the shop.
Module 6 – Expense Management
Fields: Expense Title, Related Event (required), Category (Decoration, Catering, Photography, Transportation, Venue, Other), Amount, Expense Date, Description.
Functions: add, edit, delete, list, filter (event, category, date range), show the total of the filtered list, and per-event totals. Amount must be a positive decimal with at most 2 decimal places.
Financial calculations (single shared, unit-tested module, e.g. app/lib/finance.server.ts)
• Total Revenue (per event) = Event Selling Amount
• Estimated Profit = Selling Amount − Estimated Budget (estimated expenses)
• Actual Profit = Selling Amount − Sum of recorded Expenses
• All arithmetic in Decimal; format with Intl.NumberFormat using the shop's currencyCode.
• No double counting: revenue comes from Events only. A booking's amount becomes event revenue once, on conversion. Never add ShopifyOrder totals and booking/event amounts together. Cancelled events are excluded from profit totals.
• Always label figures clearly as Estimated or Actual.
8. Shopify Integration and Webhook Processing
App configuration
• Configure everything in shopify.app.toml (app-specific webhook subscriptions, scopes, embedded = true). Use shopify app dev for local development; the CLI handles the tunnel and app URLs.
• Minimal scopes: read_orders and read_products. Add nothing else unless a feature cannot work without it; justify any addition and ask first. Do not request read_all_orders.
• Protected customer data: orders and webhook payloads contain customer personal data (name, email, phone, address). The owner must request protected customer data access for the app in the Shopify Dev Dashboard / Partner Dashboard (select the fields actually used: name, email, phone). Prepare the exact justification text for the owner and give them click-by-click steps. Until approved, expect those fields to be redacted or the webhook to fail, and test accordingly.
Webhook subscriptions
• orders/create – create ShopifyOrder + Customer + Bookings.
• orders/updated – update only the ShopifyOrder mirror (financial status, cancellation). It must not change booking status; it may create bookings if the order was not processed before (same idempotent path).
• app/uninstalled – delete the shop's sessions and set Shop.uninstalledAt (keep business data until shop/redact).
• app/scopes_update – as the current template handles it.
• Mandatory compliance webhooks: customers/data_request, customers/redact, shop/redact (see Section 11).
Webhook processing pipeline (one shared service, e.g. app/services/orders.server.ts)
1.  Verify: call authenticate.webhook(request) from the Shopify library, which validates the HMAC signature. Invalid signature → 401, nothing processed. Never hand-roll HMAC logic if the library provides it.
2.  Idempotency: read X-Shopify-Webhook-Id; insert into ProcessedWebhook inside the processing transaction. A unique-constraint conflict means duplicate delivery → return 200 and stop. The Booking unique key (shopId, order, lineItemId) is the second layer of protection (needed because the Sync button and orders/updated reuse the same code).
3.  Shop lookup: from the verified webhook's shop domain only; unknown or uninstalled shop → log and return 200.
4.  Eligibility: a line item is an event package if it carries the EventFlow booking marker property (Section 9). Optionally also accept products carrying the product tag eventflow-package (checked via Admin GraphQL) so packages bought without the form still create a Pending booking with missing details flagged. Orders with no eligible line items are ignored (no ShopifyOrder record needed).
5.  Extract and validate booking data from line item properties server-side: required fields present, email format, guest count is a positive integer within a sane limit, event date is a valid ISO date, string lengths capped, all text treated as untrusted (escape on display; no HTML rendering). Invalid or missing values are stored as empty/flagged and shown to the merchant for follow-up rather than dropping the order.
6.  Persist in one transaction: upsert ShopifyOrder, upsert Customer (by shop + email), create one Booking per eligible line item with bookingAmount = that line item's discounted total in shop currency.
7.  Respond fast: return 200 within Shopify's timeout. Keep processing lightweight; log errors with enough context (shop, order id, webhook id) but never log full customer PII or tokens.
Manual sync
The Bookings "Sync Shopify orders" action queries orders through Admin GraphQL (e.g. recent orders with line items and customAttributes, paginated with cursors, respecting rate limits/cost) and feeds each into the same service. Show how many bookings were created vs. already existed.
Test webhooks
Use shopify app webhook trigger for signature/format checks, and real test orders on the development store (Bogus Gateway / test payments) for end-to-end tests.
9. Storefront Booking Form (Theme App Extension)
• Generate with shopify app generate extension → Theme app extension, named e.g. eventflow-booking. Create an app block (e.g. blocks/booking-form.liquid) with assets/ for CSS/JS. The merchant adds it to product templates through the theme editor; give the owner exact theme-editor steps.
• Block settings (schema): heading text, button label, list of event types (comma-separated, sensible defaults: Wedding, Birthday, Anniversary, Corporate, Other), whether phone is required. Keep settings minimal.
• Form fields: Full Name, Email, Phone, Event Type (select), Event Date (date input, not in the past), Event Location, Number of Guests (number, min 1), Additional Requirements (textarea). Accessible labels, inline validation messages, works on mobile, inherits theme fonts.
• Add-to-cart: the block renders its own "Book this package" button. On submit, client-side validate, then POST to the Shopify Cart AJAX API (window.Shopify.routes.root + 'cart/add.js') with the currently selected variant id (start from product.selected_or_first_available_variant.id and track variant changes via the variant URL parameter / theme events) and booking data as line item properties. Then redirect to the cart (or checkout, configurable). Do not depend on a specific theme's product-form id.
• Property naming: customer-readable names for details the customer should see in cart/checkout (Event Type, Event Date, Event Location, Guests) and underscore-prefixed hidden properties for the rest and for the marker, e.g. _eventflow = 1, _ef_name, _ef_email, _ef_phone, _ef_requirements, _ef_version. Document the exact property contract in PROJECT_ARCHITECTURE.md and use the same constants in the webhook parser.
• Because line item properties are per line item, buying two packages yields two bookings, which matches the data model.
• Never place secrets, admin tokens or app-proxy calls in the extension. The storefront form does not talk to the EventFlow backend directly in the MVP; data travels only through the cart → order → webhook.
• Test on the development store with the default theme (Dawn or the current default) and verify properties appear in the order in Shopify Admin and in the resulting Booking.
10. Security and Merchant Data Isolation
• Every admin route loader/action starts with await authenticate.admin(request); derive the shop from the session server-side.
• Implement a small data-access layer (e.g. app/models/*.server.ts) where every function takes the authenticated shopId and includes it in where clauses, including on updates and deletes (where: { id, shopId }, or updateMany/deleteMany with count checks). A record id from another shop must return 404, never data.
• When linking records (task → event, expense → event, vendor → event, event → customer), verify that every referenced id belongs to the same shop.
• Validate all form input server-side with a schema library (Zod) — types, required fields, lengths, enums, decimals, dates. Return field-level errors to the UI.
• Never send access tokens, API secrets or session data to the browser. Secrets live in .env (gitignored); provide .env.example with placeholder names only.
• Use Prisma parameterised queries only; no raw SQL string concatenation.
• Escape all customer-submitted text on display (React does this by default; never use dangerouslySetInnerHTML).
• Friendly error boundaries in the UI; detailed errors only in server logs.
11. Privacy and Compliance Webhooks
Implement these before any App Store preparation, and test them:
• customers/data_request – collect all data EventFlow holds for that customer in that shop (Customer, Bookings, Events), log the request, and make the export available to the merchant (a minimal approach is acceptable: store the compiled JSON record and surface it in logs/notes; document the approach).
• customers/redact – delete or anonymise that customer's personal data (name, email, phone, requirements text) in Customer and Booking rows while keeping non-personal financial records intact.
• shop/redact – delete all data for that shop (all business tables and the Shop row).
All compliance handlers verify the signature via authenticate.webhook and are idempotent.
12. UI/UX Requirements
• Shopify-native look using Polaris components only. Clean layout, consistent spacing, professional typography, no decorative animations.
• Every list: data table/index table, search, filters, pagination, loading state, empty state with a clear call to action.
• Every create/edit: form with validation and inline errors; save/cancel; success toast via App Bridge; error banner on failure.
• Every destructive action: confirmation modal stating exactly what will happen.
• Status shown with badges (booking status, Shopify payment status, event status, task status/priority, overdue).
• Dates displayed in the shop's timezone; money in the shop's currency.
• Responsive inside Shopify Admin on desktop and mobile.
• Plain language suitable for non-technical event business owners.
13. Out of Scope for the MVP
Do not build: customer portal, vendor portal, team management, AI recommendations, advanced analytics, SMS/email campaigns, external calendar integrations, complex accounting, independent payment processing, advanced document storage, or subscription billing. Pricing (Free $0 / Growth $19 / Pro $39) is a future concept; do not implement billing or plan limits now, but keep the code structured so plan limits (e.g. active-event count) could be added later in one place.
14. Development Roadmap
Complete each phase fully, test it, commit, and update the documentation before moving on.
Phase 1 – Environment and Shopify App Setup
1.  Inspect the Windows environment (PowerShell): OS version, winget --version, and check for node, npm, git, shopify, psql.
2.  Propose installs for approval: Node.js LTS (a version satisfying the React Router template's engines requirement), Git, PostgreSQL (current stable), then npm install -g @shopify/cli@latest. Prefer winget install commands. After installing, open a fresh shell and re-verify every version.
3.  git config user name/email (ask the owner for values).
4.  Owner action: log in to Shopify Partner / Dev Dashboard and create or select a development store.
5.  In D:\EventFlow, run shopify app init with the React Router template, TypeScript, app name EventFlow.
6.  Initialise Git, add a proper .gitignore (node_modules, .env, build, .shopify, logs), first commit.
7.  Run shopify app dev, install on the dev store, and verify the app loads embedded in Shopify Admin. Capture evidence (terminal output and a browser screenshot).
Phase 2 – Database
1.  Create a local PostgreSQL database and a dedicated user (owner chooses the password; it goes only into .env).
2.  Switch the Prisma datasource from SQLite to PostgreSQL; remove the SQLite migration history created by the template and create a fresh initial PostgreSQL migration.
3.  Implement the full schema from Section 6; run prisma migrate dev; generate the client.
4.  Re-run shopify app dev and confirm sessions are stored in PostgreSQL.
5.  Write and run a test script/tests performing CRUD on every model, including constraint tests (duplicate booking line item rejected, EventVendor uniqueness, cascades).
Phase 3 – Frontend Structure
1.  App layout and navigation for the six modules.
2.  Reusable components: page header with primary action, summary card, filterable list/table, status badges, money display, date display, confirm-delete modal, empty state, form field helpers.
3.  Page shells for all six modules wired to real loaders (empty data is fine at this point; no fake data).
Phase 4 – Backend and Module Completion
Implement, in this order, each with server-side validation, shop scoping, and its UI fully working: Vendors → Events (including manual creation and the detail page) → Tasks → Expenses (with finance module) → Bookings (list, detail, confirm, cancel, convert) → Dashboard aggregates. Bookings can be tested at this stage with records created by a development-only test helper; remove reliance on it once Phase 5 works.
Phase 5 – Shopify Integration
1.  Fetch and store shop currency and timezone through Admin GraphQL.
2.  Webhook subscriptions in shopify.app.toml; deploy config to the dev app only with owner approval when required.
3.  Order processing service with signature verification, eligibility, validation, idempotency and transactions.
4.  Manual sync action.
5.  Compliance and uninstall webhooks.
6.  Theme App Extension booking block.
7.  Owner action: protected customer data access request; add the block in the theme editor.
8.  Full end-to-end test (Section 15).
Phase 6 – Testing and Finalisation
Run the full test plan, fix every failure, verify merchant data isolation with two development stores (or two Shop records in tests), finalise documentation and a README with setup steps.
15. Testing Requirements
Testing is mandatory and must be real. For every phase, report what you ran and the actual results.
Automated (Vitest), run with a separate test database:
• Finance module: estimated/actual profit, Decimal precision (e.g. 0.1 + 0.2 cases), zero and negative profit, cancelled events excluded, no double counting.
• Webhook service: valid order creates correct bookings; order with two packages creates two bookings; non-eligible order ignored; duplicate webhook id ignored; re-sync of the same order creates nothing; malformed properties handled without crashing; amounts use discounted line totals.
• Booking state transitions: valid and invalid transitions; conversion only once; cancelling never calls any Shopify order mutation.
• Data isolation: shop A cannot read, update, delete or link shop B's records through any model function.
• Overdue logic with timezone edge cases.
• Validation schemas for every form.
Build checks: npm run typecheck (or tsc --noEmit), lint, and production build must pass with zero errors.
Manual end-to-end on the development store (you drive the browser where possible; ask the owner only for logins):
1.  Mark a product as an event package and add the booking block to its template.
2.  Fill the form, add to cart, check out with test payment.
3.  Confirm the webhook arrived, signature verified, booking created with all fields, and a resend creates no duplicate.
4.  Confirm → convert to event → assign two vendors → add tasks including an overdue one → add expenses → check financial summary numbers by hand.
5.  Cancel a booking and confirm the Shopify order is unchanged.
6.  Check every dashboard card against direct database counts.
7.  Click every button and submit every form at least once, including validation failures.
Never mark a task complete based on generated code alone.
16. Token, Context and Session Management
• Work in small, verifiable increments; do not generate huge files in one go. Keep files focused (one route or service per file; shared logic in app/lib, app/models, app/services, app/components).
• Do not read or print node_modules, lock files, build output or large logs into context; use targeted searches (rg, Select-String) and view only the relevant lines.
• Summarise long command output instead of pasting it.
• After each completed task: commit with a clear message and update PROJECT_PROGRESS.md.
• When your context is getting long, or before stopping for any reason: update all three documents with the exact current state, what is done, what is in progress, the next concrete step, and any open problems, then commit. Write them so a fresh agent with no memory can continue.
• On resume, follow Section 1's resume procedure before writing code.
17. Project Documentation (keep current)
• PROJECT_PROGRESS.md – phase checklist with status, completed tasks with dates, test results summary, current task, next steps, blockers, items waiting for the owner.
• PROJECT_ARCHITECTURE.md – stack and exact versions, folder structure, data model (with relationships), route map, webhook pipeline, line item property contract, security model, finance formulas.
• DEVELOPMENT_NOTES.md – setup commands, environment variables (names only), decisions and their reasons, deviations from this prompt and why, known issues, troubleshooting notes, how to run tests and the dev server.
• README.md in the app folder – how to install, configure .env, migrate, run, test.
18. Definition of Done for the MVP
The MVP is done only when all of the following are demonstrated with evidence:
• The app installs on the development store and runs embedded in Shopify Admin.
• A real storefront purchase through the booking block creates exactly one correct booking per package, idempotently.
• All six modules work end to end against PostgreSQL with no dummy data and no non-functional buttons.
• Booking → event conversion, vendor assignment, tasks (with overdue view), expenses and estimated/actual profit all work and match hand calculations.
• Cancelling a booking never affects the Shopify order.
• Merchant data isolation is proven by tests.
• Compliance webhooks are implemented and tested.
• Typecheck, lint, build and all tests pass.
• The three project documents and README are up to date.
19. Your First Actions
1.  Read D:\EventFlow\PROJECT_PROGRESS.md, PROJECT_ARCHITECTURE.md and DEVELOPMENT_NOTES.md.
2.  Inspect the Windows environment and report exactly what is and is not installed.
3.  Produce the Phase 1 Implementation Plan, including the exact install commands that need approval.
4.  Wait for approval of the system installs, then proceed through Phase 1 autonomously, pausing only for the owner's account logins.