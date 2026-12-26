import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSelectOptionValue } from "../app/lib/filter-controls";
import { HeaderBandIcon, PageHeaderBand } from "../app/components/DesignPrimitives";
import { resolveTestDatabaseUrl } from "./globalSetup";

const mockState = vi.hoisted(() => ({
  shop: null as null | {
    id: string;
    shopDomain: string;
    name: string;
    currencyCode: string | null;
    ianaTimezone: string | null;
    metadataSyncedAt: Date | null;
    subscriptionPlanKey: string;
    subscriptionStatus: string;
  },
  db: null as unknown as PrismaClient,
  loaderData: null as unknown,
  routeError: null as unknown,
  routeParams: {} as Record<string, string>,
}));

vi.mock("../app/db.server", () => ({
  get default() {
    return mockState.db;
  },
}));

vi.mock("../app/models/shop.server", () => ({
  requireAuthenticatedShop: async () => ({
    shop: mockState.shop,
    admin: {},
    redirect: (to: string) => new Response(null, { status: 302, headers: { Location: to } }),
  }),
}));

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useLoaderData: () => mockState.loaderData,
    useFetcher: () => ({
      state: "idle",
      data: undefined,
      formData: undefined,
      submit: vi.fn(),
    }),
    useNavigate: () => vi.fn(),
    useRouteError: () => mockState.routeError,
    useParams: () => mockState.routeParams,
  };
});

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({
    toast: { show: vi.fn() },
  }),
}));

import PrintPage, {
  ErrorBoundary as PrintErrorBoundary,
  loader as printLoader,
} from "../app/routes/app.events.$id.print";
import EventDetailPage, {
  ErrorBoundary as DetailErrorBoundary,
  action as eventDetailAction,
  loader as eventDetailLoader,
} from "../app/routes/app.events.$id._index";
import { action as expensesAction, loader as expensesLoader } from "../app/routes/app.expenses";
import CalendarPage, { loader as calendarLoader } from "../app/routes/app.calendar";

const prisma = new PrismaClient({
  datasources: { db: { url: resolveTestDatabaseUrl() } },
});
mockState.db = prisma;

async function cleanDatabase() {
  await prisma.$transaction([
    prisma.eventPayment.deleteMany(),
    prisma.expense.deleteMany(),
    prisma.task.deleteMany(),
    prisma.eventVendor.deleteMany(),
    prisma.event.deleteMany(),
    prisma.booking.deleteMany(),
    prisma.shopifyOrder.deleteMany(),
    prisma.vendor.deleteMany(),
    prisma.customer.deleteMany(),
    prisma.processedWebhook.deleteMany(),
    prisma.session.deleteMany(),
    prisma.shop.deleteMany(),
  ]);
}

function wrapRouter(el: React.ReactElement) {
  return React.createElement(MemoryRouter, null, el);
}

describe("Phase 11 Bug Fix Regressions (Free plan loaders, actions, links, ErrorBoundary)", () => {
  let shopId = "";
  let richEventId = "";
  let minimalEventId = "";
  let eventVendorId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "reg-free.myshopify.com",
        name: "Regression Free Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });
    shopId = shop.id;
    mockState.shop = shop;

    const custRich = await prisma.customer.create({
      data: {
        shopId,
        fullName: "Rich Customer",
        email: "rich@example.com",
        phone: "9876543210",
      },
    });
    const custMin = await prisma.customer.create({
      data: {
        shopId,
        fullName: "Minimal Customer",
        email: null,
        phone: null,
      },
    });

    const vendor = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Floral Raj",
        businessName: "Raj Florals",
        contactNumber: "9123456789",
        email: "raj@florals.test",
        serviceCategory: "FLORIST",
        charges: "12000.00",
        currencyCode: "INR",
      },
    });

    const richEvent = await prisma.event.create({
      data: {
        shopId,
        customerId: custRich.id,
        name: "Rich Wedding",
        eventType: "Wedding",
        eventDate: new Date("2026-12-20T00:00:00.000Z"),
        startTime: "19:30",
        eventLocation: "Jaipur Palace",
        guestCount: 250,
        packageTitle: "Royal",
        sellingAmount: "100000.00",
        taxAmount: "18000.00",
        estimatedBudget: "50000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
        notes: "VIP floral stage setup",
      },
    });
    richEventId = richEvent.id;

    const ev = await prisma.eventVendor.create({
      data: {
        shopId,
        eventId: richEvent.id,
        vendorId: vendor.id,
        agreedCharge: "15000.00",
        currencyCode: "INR",
        notes: "Stage + mandap",
      },
    });
    eventVendorId = ev.id;

    await prisma.expense.create({
      data: {
        shopId,
        eventId: richEvent.id,
        eventVendorId: ev.id,
        title: "Mandap advance",
        category: "DECORATION",
        amount: "5000.00",
        currencyCode: "INR",
        expenseDate: new Date("2026-12-10T00:00:00.000Z"),
        description: "First installment",
      },
    });

    await prisma.eventPayment.create({
      data: {
        shopId,
        eventId: richEvent.id,
        amount: "25000.00",
        receivedDate: new Date("2026-12-05T00:00:00.000Z"),
        note: "Advance",
      },
    });

    await prisma.task.createMany({
      data: [
        {
          shopId,
          eventId: richEvent.id,
          title: "No due date task",
          description: null,
          dueDate: null,
          priority: "MEDIUM",
          status: "TODO",
        },
        {
          shopId,
          eventId: richEvent.id,
          title: "Completed task",
          description: "Done",
          dueDate: new Date("2026-12-15T00:00:00.000Z"),
          priority: "HIGH",
          status: "COMPLETED",
        },
      ],
    });

    const minEvent = await prisma.event.create({
      data: {
        shopId,
        customerId: custMin.id,
        name: "Minimal Birthday",
        eventType: "Birthday",
        eventDate: new Date("2026-12-25T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Home",
        guestCount: 20,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        currencyCode: "INR",
        status: "NEW",
        notes: null,
      },
    });
    minimalEventId = minEvent.id;
  });

  it("loads and renders print and detail routes on Free plan for rich and minimal events without throwing", async () => {
    for (const [id, expectedName] of [
      [richEventId, "Rich Wedding"],
      [minimalEventId, "Minimal Birthday"],
    ] as const) {
      const printRaw = await printLoader({
        request: new Request(`https://app.example/app/events/${id}/print`),
        params: { id },
        context: {},
      } as never);
      expect(printRaw.locked).toBe(false);
      const printData = JSON.parse(JSON.stringify(printRaw));
      expect(printData.event.name).toBe(expectedName);
      mockState.loaderData = printData;
      const printHtml = renderToString(wrapRouter(React.createElement(PrintPage)));
      expect(printHtml).toContain(expectedName);

      for (const suffix of ["", "?profit=1"]) {
        const detailRaw = await eventDetailLoader({
          request: new Request(`https://app.example/app/events/${id}${suffix}`),
          params: { id },
          context: {},
        } as never);
        const detailData = JSON.parse(JSON.stringify(detailRaw));
        expect(detailData.event.name).toBe(expectedName);
        expect(detailData.event.financials.pendingVendorPayments).toBeNull();
        expect(detailData.event.paymentSummary).not.toBeNull();
        if (suffix === "?profit=1") {
          expect(detailData.event.profitFinancials.projectedProfit).toBeNull();
        } else {
          expect(detailData.event.profitFinancials).toBeNull();
        }
        mockState.loaderData = detailData;
        const detailHtml = renderToString(wrapRouter(React.createElement(EventDetailPage)));
        expect(detailHtml).toContain(expectedName);
        expect(detailHtml).toContain("Add Expense");
      }
    }
  });

  it("renders Calendar event links and PageHeaderBand internal links via React Router Link", async () => {
    const calRaw = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2026-12"),
      params: {},
      context: {},
    } as never);
    expect(calRaw.locked).toBe(false);
    expect(calRaw.events).toHaveLength(2);
    mockState.loaderData = JSON.parse(JSON.stringify(calRaw));

    const calHtml = renderToString(wrapRouter(React.createElement(CalendarPage)));
    expect(calHtml).toContain(`/app/events/${richEventId}`);
    expect(calHtml).toContain(`/app/events/${minimalEventId}`);

    const bandHtml = renderToString(
      wrapRouter(
        React.createElement(PageHeaderBand, {
          title: "Rich Wedding",
          secondaryActions: [
            { label: "Print summary", href: `/app/events/${richEventId}/print` },
          ],
        }),
      ),
    );
    expect(bandHtml).toContain(`/app/events/${richEventId}/print`);
    expect(bandHtml).not.toContain('target="_blank"');
  });

  it("saves expenses and tasks on Free plan and returns visible errors for invalid or gated actions", async () => {
    // 1) Event detail createExpense without vendor
    const fd1 = new FormData();
    fd1.set("intent", "createExpense");
    fd1.set("eventVendorId", "");
    fd1.set("title", "Sound system");
    fd1.set("category", "OTHER");
    fd1.set("amount", "3500.00");
    fd1.set("expenseDate", "2026-12-16");
    fd1.set("description", "Audio setup");
    const res1 = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${richEventId}`, {
        method: "POST",
        body: fd1,
      }),
      params: { id: richEventId },
      context: {},
    } as never)) as Response;
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({ ok: true, intent: "createExpense" });

    // 2) Event detail createExpense linked to vendor
    const fd2 = new FormData();
    fd2.set("intent", "createExpense");
    fd2.set("eventVendorId", eventVendorId);
    fd2.set("title", "Floral balance");
    fd2.set("category", "DECORATION");
    fd2.set("amount", "4000.00");
    fd2.set("expenseDate", "2026-12-16");
    fd2.set("description", "");
    const res2 = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${richEventId}`, {
        method: "POST",
        body: fd2,
      }),
      params: { id: richEventId },
      context: {},
    } as never)) as Response;
    expect(res2.status).toBe(200);
    expect(await res2.json()).toMatchObject({ ok: true, intent: "createExpense" });

    // 3) /app/expenses create on Free plan + todayYmd in loader
    const expLoaderRes = await expensesLoader({
      request: new Request("https://app.example/app/expenses"),
      params: {},
      context: {},
    } as never);
    expect(expLoaderRes.todayYmd).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const fd3 = new FormData();
    fd3.set("intent", "create");
    fd3.set("eventId", minimalEventId);
    fd3.set("title", "Birthday Cake");
    fd3.set("category", "CATERING");
    fd3.set("amount", "1500.00");
    fd3.set("expenseDate", "2026-12-16");
    fd3.set("description", "");
    const res3 = (await expensesAction({
      request: new Request("https://app.example/app/expenses", {
        method: "POST",
        body: fd3,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(res3.status).toBe(200);
    expect(await res3.json()).toMatchObject({ ok: true, intent: "create" });

    // Verify all 3 new expenses persisted in PostgreSQL
    expect(await prisma.expense.count({ where: { shopId } })).toBe(4);

    // 4) Allowed Free action: createTask
    const taskFd = new FormData();
    taskFd.set("intent", "createTask");
    taskFd.set("title", "Confirm caterer");
    taskFd.set("dueDate", "");
    taskFd.set("priority", "HIGH");
    taskFd.set("status", "TODO");
    const taskRes = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${richEventId}`, {
        method: "POST",
        body: taskFd,
      }),
      params: { id: richEventId },
      context: {},
    } as never)) as Response;
    expect(taskRes.status).toBe(200);
    expect(await taskRes.json()).toMatchObject({ ok: true, intent: "createTask" });

    // 5) Invalid expense input returns visible 400 error message + fieldErrors
    const badFd = new FormData();
    badFd.set("intent", "createExpense");
    badFd.set("title", "");
    badFd.set("category", "OTHER");
    badFd.set("amount", "");
    badFd.set("expenseDate", "2026-12-16");
    const badRes = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${richEventId}`, {
        method: "POST",
        body: badFd,
      }),
      params: { id: richEventId },
      context: {},
    } as never)) as Response;
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as {
      ok: boolean;
      formError?: string;
      fieldErrors?: Record<string, string>;
    };
    expect(badJson.ok).toBe(false);
    expect(badJson.formError).toBeTruthy();
    expect(badJson.fieldErrors?.title).toBeTruthy();
    expect(badJson.fieldErrors?.amount).toBeTruthy();

    // 6) Customer payment creation now succeeds on Free plan (available on all plans)
    const payFd = new FormData();
    payFd.set("intent", "createPayment");
    payFd.set("amount", "5000.00");
    payFd.set("receivedDate", "2026-12-16");
    const payRes = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${richEventId}`, {
        method: "POST",
        body: payFd,
      }),
      params: { id: richEventId },
      context: {},
    } as never)) as Response;
    expect(payRes.status).toBe(200);
    expect(await payRes.json()).toMatchObject({
      ok: true,
      intent: "createPayment",
      toast: "Customer payment recorded.",
    });

    // 7) Linked vendor empty option label normalization
    expect(
      resolveSelectOptionValue("None (general event expense)", [
        { value: "", label: "None (general event expense)" },
        { value: eventVendorId, label: "Floral Raj — Raj Florals" },
      ]),
    ).toBe("");
  });

  it("renders readable ErrorBoundary messages on detail and print routes", () => {
    mockState.routeParams = { id: richEventId };
    mockState.routeError = new Error("Database connection timed out");

    const detailErrHtml = renderToString(
      wrapRouter(React.createElement(DetailErrorBoundary)),
    );
    expect(detailErrHtml).toContain("Something went wrong");
    expect(detailErrHtml).toContain("Database connection timed out");
    expect(detailErrHtml).toContain("/app/events");

    const printErrHtml = renderToString(
      wrapRouter(React.createElement(PrintErrorBoundary)),
    );
    expect(printErrHtml).toContain("Something went wrong");
    expect(printErrHtml).toContain("Database connection timed out");
    expect(printErrHtml).toContain(`/app/events/${richEventId}`);
  });

  it("renders light SVG icons and never uses dark-text Polaris primitives inside PageHeaderBand", () => {
    const html = renderToString(
      wrapRouter(
        React.createElement(PageHeaderBand, {
          eyebrow: "Wedding",
          title: "Sharma Wedding",
          subtitle: "Package A",
          meta: React.createElement(
            "span",
            { className: "ef-header-band-meta-item" },
            React.createElement(HeaderBandIcon, { name: "calendar" }),
            React.createElement("time", null, "Dec 12, 2026"),
          ),
          secondaryActions: [{ label: "Back", href: "/app/events", icon: "arrow-left" }],
          primaryAction: { label: "Edit Event", href: "/app/events/1/edit", icon: "edit" },
        }),
      ),
    );
    expect(html).toContain("ef-band-icon");
    expect(html).toContain("<time>Dec 12, 2026</time>");
    expect(html).not.toContain("<s-text");
    expect(html).not.toContain("<s-icon");

    // Audit all routes rendering PageHeaderBand: none should embed DateDisplay, s-text, s-paragraph, s-icon, or ef-muted inside it
    const routesDir = path.resolve(process.cwd(), "app", "routes");
    const extractHeaderBandBlocks = (src: string): string[] => {
      const blocks: string[] = [];
      let idx = 0;
      while ((idx = src.indexOf("<PageHeaderBand", idx)) !== -1) {
        let braceDepth = 0;
        let inTag = true;
        let end = src.length;
        for (let i = idx + "<PageHeaderBand".length; i < src.length; i += 1) {
          const ch = src[i];
          if (ch === "{") braceDepth += 1;
          else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
          else if (inTag && braceDepth === 0 && src.startsWith("/>", i)) {
            end = i + 2;
            break;
          } else if (inTag && braceDepth === 0 && ch === ">") {
            inTag = false;
            const closeIdx = src.indexOf("</PageHeaderBand>", i + 1);
            end = closeIdx === -1 ? src.length : closeIdx + "</PageHeaderBand>".length;
            break;
          }
        }
        blocks.push(src.slice(idx, end));
        idx = end;
      }
      return blocks;
    };

    let inspectedBlocks = 0;
    for (const file of fs.readdirSync(routesDir).filter((f) => f.endsWith(".tsx"))) {
      const src = fs.readFileSync(path.join(routesDir, file), "utf8");
      for (const block of extractHeaderBandBlocks(src)) {
        inspectedBlocks += 1;
        expect(block, `${file} PageHeaderBand block`).not.toContain("<DateDisplay");
        expect(block, `${file} PageHeaderBand block`).not.toContain("<s-text");
        expect(block, `${file} PageHeaderBand block`).not.toContain("<s-paragraph");
        expect(block, `${file} PageHeaderBand block`).not.toContain("<s-icon");
        expect(block, `${file} PageHeaderBand block`).not.toContain("ef-muted");
      }
    }
    expect(inspectedBlocks).toBeGreaterThanOrEqual(13);
  });
});
