import { Prisma, PrismaClient } from "@prisma/client";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeVendorExpensePrefillAmount,
  mergeDashboardTasks,
} from "../app/lib/display-helpers";
import { normalizeTaskSort, sortTasks } from "../app/models/list-queries.server";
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
    Form: ({ children, ...props }: React.ComponentProps<"form">) =>
      React.createElement("form", props, children),
    useLoaderData: () => mockState.loaderData,
    useFetcher: () => ({
      state: "idle",
      data: undefined,
      formData: undefined,
      submit: vi.fn(),
    }),
    useSubmit: () => vi.fn(),
    useNavigate: () => vi.fn(),
    useParams: () => mockState.routeParams,
  };
});

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({
    toast: { show: vi.fn() },
  }),
}));

import TasksPage, { action as tasksAction, loader as tasksLoader } from "../app/routes/app.tasks";
import DashboardPage, { loader as dashboardLoader } from "../app/routes/app._index";
import EventDetailPage, { loader as eventDetailLoader } from "../app/routes/app.events.$id._index";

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

function wrapRouter(node: React.ReactElement) {
  return React.createElement(MemoryRouter, null, node);
}

describe("Owner Change Requests — Part 1 (Items 1-4)", () => {
  let shopId = "";
  let otherShopId = "";
  let eventId = "";
  let taskIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "part1-owner.myshopify.com",
        name: "Part 1 Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        metadataSyncedAt: new Date("2026-12-10T00:00:00.000Z"),
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
      },
    });
    const otherShop = await prisma.shop.create({
      data: {
        shopDomain: "part1-other.myshopify.com",
        name: "Other Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    shopId = shop.id;
    otherShopId = otherShop.id;
    mockState.shop = {
      id: shop.id,
      shopDomain: shop.shopDomain,
      name: shop.name,
      currencyCode: shop.currencyCode,
      ianaTimezone: shop.ianaTimezone,
      metadataSyncedAt: shop.metadataSyncedAt,
      subscriptionPlanKey: shop.subscriptionPlanKey,
      subscriptionStatus: shop.subscriptionStatus,
    };

    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Asha Mehta", phone: "9876543210" },
    });
    const event = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Mehta Gala",
        eventType: "Wedding",
        eventDate: new Date("2026-12-28T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 150,
        sellingAmount: new Prisma.Decimal("120000"),
        estimatedBudget: new Prisma.Decimal("50000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    eventId = event.id;

    const t1 = await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Low Earlier Due",
        dueDate: new Date("2026-12-18T00:00:00.000Z"),
        priority: "LOW",
        status: "TODO",
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    });
    const t2 = await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "High Later Due",
        dueDate: new Date("2026-12-22T00:00:00.000Z"),
        priority: "HIGH",
        status: "IN_PROGRESS",
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
      },
    });
    const t3 = await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Medium Middle Due",
        dueDate: new Date("2026-12-20T00:00:00.000Z"),
        priority: "MEDIUM",
        status: "TODO",
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
      },
    });
    const t4 = await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Completed High Early",
        dueDate: new Date("2026-12-05T00:00:00.000Z"),
        priority: "HIGH",
        status: "COMPLETED",
        createdAt: new Date("2026-12-04T10:00:00.000Z"),
      },
    });
    taskIds = [t1.id, t2.id, t3.id, t4.id];
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("Item 1: defaults Tasks sort to priority (High>Medium>Low, then due date, completed last) and supports due_date and recent", async () => {
    expect(normalizeTaskSort(null)).toBe("priority");
    expect(normalizeTaskSort("")).toBe("priority");
    expect(normalizeTaskSort("priority")).toBe("priority");
    expect(normalizeTaskSort("due_date")).toBe("due_date");
    expect(normalizeTaskSort("recent")).toBe("recent");
    expect(normalizeTaskSort("bogus")).toBe("priority");

    const raw = await prisma.task.findMany({ where: { shopId } });

    expect(sortTasks(raw, "due_date").map((t) => t.title)).toEqual([
      "Low Earlier Due",
      "Medium Middle Due",
      "High Later Due",
      "Completed High Early",
    ]);

    expect(sortTasks(raw, "priority").map((t) => t.title)).toEqual([
      "High Later Due",
      "Medium Middle Due",
      "Low Earlier Due",
      "Completed High Early",
    ]);

    expect(sortTasks(raw, "recent").map((t) => t.title)).toEqual([
      "Completed High Early",
      "High Later Due",
      "Medium Middle Due",
      "Low Earlier Due",
    ]);

    // Default /app/tasks (no ?sort=) uses Priority sort
    const defaultLoaderRes = await tasksLoader({
      request: new Request("https://app.example/app/tasks"),
      params: {},
      context: {},
    } as never);
    expect(defaultLoaderRes.filters.sort).toBe("priority");
    expect(defaultLoaderRes.tasks.map((t) => t.title)).toEqual([
      "High Later Due",
      "Medium Middle Due",
      "Low Earlier Due",
      "Completed High Early",
    ]);

    mockState.loaderData = JSON.parse(JSON.stringify(defaultLoaderRes));
    const html = renderToString(wrapRouter(React.createElement(TasksPage)));
    expect(html).toContain("Priority (default)");
    expect(html).toContain("Due date");
    expect(html).toContain("Recently added");
  });

  it("Item 2 & 3: enforces completed lock in Tasks one-click toggle, supports explicit Mark as not done, and keeps Dashboard checkbox undoable", async () => {
    // 1) Tasks list one-click mark done succeeds (shop-scoped)
    const doneFd = new FormData();
    doneFd.set("intent", "updateStatus");
    doneFd.set("taskId", taskIds[0]);
    doneFd.set("status", "COMPLETED");
    const doneRes = await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: doneFd }),
      params: {},
      context: {},
    } as never);
    expect(doneRes.status).toBe(200);
    const doneJson = await doneRes.json();
    expect(doneJson.ok).toBe(true);

    const updated = await prisma.task.findUnique({ where: { id: taskIds[0] } });
    expect(updated?.status).toBe("COMPLETED");
    expect(updated?.completedAt).not.toBeNull();

    // 2) Tasks list one-click toggle CANNOT un-complete a completed task (server returns 409)
    const lockedUndoFd = new FormData();
    lockedUndoFd.set("intent", "updateStatus");
    lockedUndoFd.set("taskId", taskIds[0]);
    lockedUndoFd.set("status", "TODO");
    const lockedUndoRes = await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: lockedUndoFd }),
      params: {},
      context: {},
    } as never);
    expect(lockedUndoRes.status).toBe(409);
    const stillCompleted = await prisma.task.findUnique({ where: { id: taskIds[0] } });
    expect(stillCompleted?.status).toBe("COMPLETED");

    // 3) Rendered Tasks page locks completed rows (checked disabled + lock icon), omits "Completed" row badge, keeps aligned table columns
    const listRaw = await tasksLoader({
      request: new Request("https://app.example/app/tasks"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(listRaw));
    const listHtml = renderToString(wrapRouter(React.createElement(TasksPage)));
    expect(listHtml).toContain("ef-tasks-table");
    expect(listHtml).toContain("ef-task-done-control--locked");
    expect(listHtml).toContain('type="lock"');
    expect(listHtml).not.toContain('tone="success" icon="check-circle-filled">Completed</s-badge>');

    // 4) Dashboard checkbox source keeps undo behaviour via existing endpoint
    const dashUndoFd = new FormData();
    dashUndoFd.set("intent", "updateStatus");
    dashUndoFd.set("taskId", taskIds[0]);
    dashUndoFd.set("status", "TODO");
    dashUndoFd.set("source", "dashboard");
    const dashUndoRes = await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: dashUndoFd }),
      params: {},
      context: {},
    } as never);
    expect(dashUndoRes.status).toBe(200);
    const revertedDash = await prisma.task.findUnique({ where: { id: taskIds[0] } });
    expect(revertedDash?.status).toBe("TODO");
    expect(revertedDash?.completedAt).toBeNull();

    // 5) Re-complete then undo via explicit "reopenTask" ("Mark as not done") action
    const reDoneFd = new FormData();
    reDoneFd.set("intent", "updateStatus");
    reDoneFd.set("taskId", taskIds[0]);
    reDoneFd.set("status", "COMPLETED");
    await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: reDoneFd }),
      params: {},
      context: {},
    } as never);
    const reopenFd = new FormData();
    reopenFd.set("intent", "reopenTask");
    reopenFd.set("taskId", taskIds[0]);
    const reopenRes = await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: reopenFd }),
      params: {},
      context: {},
    } as never);
    expect(reopenRes.status).toBe(200);
    const revertedReopen = await prisma.task.findUnique({ where: { id: taskIds[0] } });
    expect(revertedReopen?.status).toBe("TODO");
    expect(revertedReopen?.completedAt).toBeNull();

    // Cross-shop isolation check
    const otherCustomer = await prisma.customer.create({
      data: { shopId: otherShopId, fullName: "Other Customer" },
    });
    const otherEvent = await prisma.event.create({
      data: {
        shopId: otherShopId,
        customerId: otherCustomer.id,
        name: "Other Event",
        eventType: "Party",
        eventDate: new Date("2026-12-29T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 20,
        sellingAmount: new Prisma.Decimal("10000"),
        estimatedBudget: new Prisma.Decimal("5000"),
        currencyCode: "INR",
      },
    });
    const otherTask = await prisma.task.create({
      data: {
        shopId: otherShopId,
        eventId: otherEvent.id,
        title: "Foreign Task",
      },
    });
    const crossFd = new FormData();
    crossFd.set("intent", "updateStatus");
    crossFd.set("taskId", otherTask.id);
    crossFd.set("status", "COMPLETED");
    const crossRes = await tasksAction({
      request: new Request("https://app.example/app/tasks", { method: "POST", body: crossFd }),
      params: {},
      context: {},
    } as never);
    expect(crossRes.status).toBe(404);

    // Dashboard renders Mark done checkbox in Pending Tasks
    const dashData = await dashboardLoader({
      request: new Request("https://app.example/app"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(dashData));
    const dashHtml = renderToString(wrapRouter(React.createElement(DashboardPage)));
    expect(dashHtml).toContain("Mark done");
    expect(dashHtml).toContain("Low Earlier Due");

    // Dashboard merge helper keeps ticked task at bottom until reload, and allows undo
    const tA = { id: "a", status: "TODO", dueDate: "2026-12-18T00:00:00.000Z" };
    const tB = { id: "b", status: "TODO", dueDate: "2026-12-20T00:00:00.000Z" };
    const afterTickRevalidated = mergeDashboardTasks([tB], {
      a: { task: tA, status: "COMPLETED" },
    });
    expect(afterTickRevalidated.map((t) => ({ id: t.id, status: t.status }))).toEqual([
      { id: "b", status: "TODO" },
      { id: "a", status: "COMPLETED" },
    ]);
    const afterUndo = mergeDashboardTasks([tB], {
      a: { task: tA, status: "TODO" },
    });
    expect(afterUndo.map((t) => ({ id: t.id, status: t.status }))).toEqual([
      { id: "a", status: "TODO" },
      { id: "b", status: "TODO" },
    ]);
    const afterReload = mergeDashboardTasks([tB], {});
    expect(afterReload.map((t) => t.id)).toEqual(["b"]);
  });

  it("Item 3 & 4 (Part A & B): renders compact vendor cards, gates per-vendor balance to Pro in loaders, keeps Fully paid & prefill on Free/Growth/Pro", async () => {
    expect(computeVendorExpensePrefillAmount("10000.00", "0.00", null)).toBe("10000.00");
    expect(computeVendorExpensePrefillAmount("10000.00", "4000.00", null)).toBe("6000.00");
    expect(computeVendorExpensePrefillAmount("10000.00", "10000.00", null)).toBe("");
    expect(computeVendorExpensePrefillAmount("10000.00", "4000.00", "6000.00")).toBe("6000.00");
    expect(computeVendorExpensePrefillAmount("10000.00", "10000.00", "0.00")).toBe("");

    const vendor = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Ravi Decor",
        businessName: "Ravi Decorators",
        contactNumber: "9999999999",
        serviceCategory: "DECORATOR",
        charges: new Prisma.Decimal("10000"),
        currencyCode: "INR",
      },
    });
    const evVendor = await prisma.eventVendor.create({
      data: {
        shopId,
        eventId,
        vendorId: vendor.id,
        agreedCharge: new Prisma.Decimal("10000"),
        currencyCode: "INR",
      },
    });
    // Vendor assigned without agreedCharge -> uses vendor.charges (5000)
    const vendorNoAgreed = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Sunil Sound",
        businessName: "Sunil Audio",
        contactNumber: "8888888888",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("5000"),
        currencyCode: "INR",
      },
    });
    const evVendorNoAgreed = await prisma.eventVendor.create({
      data: {
        shopId,
        eventId,
        vendorId: vendorNoAgreed.id,
        agreedCharge: null,
        currencyCode: "INR",
      },
    });

    // Partial payment on Ravi Decor (4000 / 10000), full payment on Sunil Sound (5000 / 5000)
    await prisma.expense.createMany({
      data: [
        {
          shopId,
          eventId,
          eventVendorId: evVendor.id,
          title: "Ravi Decor - Decorator advance",
          category: "DECORATION",
          amount: new Prisma.Decimal("4000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-10T00:00:00.000Z"),
        },
        {
          shopId,
          eventId,
          eventVendorId: evVendorNoAgreed.id,
          title: "Sunil Sound - DJ full",
          category: "OTHER",
          amount: new Prisma.Decimal("5000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-10T00:00:00.000Z"),
        },
      ],
    });

    // Pro view: loader includes per-vendor pendingAmount & aggregated pendingVendorPayments, compact card shows Balance ₹6,000.00 to pay & Fully paid
    mockState.routeParams = { id: eventId };
    const proRaw = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventId}`),
      params: { id: eventId },
      context: {},
    } as never);
    expect(proRaw.event.financials.pendingVendorPayments).toBe("6000.00");
    expect(proRaw.event.financials.vendorBreakdowns[0].pendingAmount).toBe("6000.00");
    expect(proRaw.event.assignedVendors[0]).toMatchObject({
      vendorName: "Ravi Decor",
      pendingAmount: "6000.00",
      isFullyPaid: false,
    });
    expect(proRaw.event.assignedVendors[1]).toMatchObject({
      vendorName: "Sunil Sound",
      agreedCharge: "5000.00",
      pendingAmount: "0.00",
      isFullyPaid: true,
    });
    mockState.loaderData = JSON.parse(JSON.stringify(proRaw));
    const proHtml = renderToString(wrapRouter(React.createElement(EventDetailPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(proHtml).toContain("ef-vendor-compact-grid");
    expect(proHtml).toContain("Balance ₹6,000.00 to pay");
    expect(proHtml).toContain("Fully paid");
    expect(proHtml).toContain("Details");
    expect(proHtml).not.toContain("ef-vendor-calc");

    // Growth view: loader contains NO per-vendor balance/pendingAmount, still shows Fully paid & Balance · Available on Pro
    mockState.shop = {
      ...mockState.shop!,
      subscriptionPlanKey: "growth",
      subscriptionStatus: "ACTIVE",
    };
    const growthRaw = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventId}`),
      params: { id: eventId },
      context: {},
    } as never);
    expect(growthRaw.event.financials.pendingVendorPayments).toBeNull();
    expect(growthRaw.event.financials.vendorBreakdowns.every((vb) => vb.pendingAmount === null)).toBe(true);
    expect(growthRaw.event.assignedVendors[0]).toMatchObject({
      vendorName: "Ravi Decor",
      pendingAmount: null,
      isFullyPaid: false,
    });
    expect(growthRaw.event.assignedVendors[1]).toMatchObject({
      vendorName: "Sunil Sound",
      agreedCharge: "5000.00",
      pendingAmount: null,
      isFullyPaid: true,
    });
    mockState.loaderData = JSON.parse(JSON.stringify(growthRaw));
    const growthHtml = renderToString(wrapRouter(React.createElement(EventDetailPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(growthHtml).toContain("Balance · Available on Pro");
    expect(growthHtml).toContain("Fully paid");
    expect(growthHtml).not.toContain("Balance ₹6,000.00 to pay");

    // Free view: loader contains NO isFullyPaid and NO per-vendor balance/pendingAmount; compact card hides Fully paid and Balance lock cue; prefill works
    mockState.shop = {
      ...mockState.shop!,
      subscriptionPlanKey: "free",
      subscriptionStatus: "FREE",
    };
    const freeRaw = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventId}`),
      params: { id: eventId },
      context: {},
    } as never);
    expect(freeRaw.event.financials.pendingVendorPayments).toBeNull();
    expect(freeRaw.event.financials.vendorBreakdowns.every((vb) => vb.pendingAmount === null)).toBe(true);
    expect(freeRaw.event.financials.vendorBreakdowns.every((vb) => !("isFullyPaid" in vb))).toBe(true);
    expect("isFullyPaid" in freeRaw.event.assignedVendors[0]).toBe(false);
    expect("isFullyPaid" in freeRaw.event.assignedVendors[1]).toBe(false);
    expect(freeRaw.event.assignedVendors[0]).toMatchObject({
      vendorName: "Ravi Decor",
      pendingAmount: null,
    });
    expect(freeRaw.event.assignedVendors[1]).toMatchObject({
      vendorName: "Sunil Sound",
      agreedCharge: "5000.00",
      pendingAmount: null,
    });
    // Prefill works on Free when unpaid or partially paid using loader values
    expect(
      computeVendorExpensePrefillAmount(
        freeRaw.event.assignedVendors[0].agreedCharge,
        freeRaw.event.assignedVendors[0].paidSoFar,
        freeRaw.event.assignedVendors[0].pendingAmount,
      ),
    ).toBe("6000.00");
    mockState.loaderData = JSON.parse(JSON.stringify(freeRaw));
    const freeHtml = renderToString(wrapRouter(React.createElement(EventDetailPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(freeHtml).toContain("Ravi Decor");
    expect(freeHtml).toContain("Sunil Sound");
    expect(freeHtml).toContain("Details");
    expect(freeHtml).not.toContain("Balance · Available on Pro");
    expect(freeHtml).not.toContain("Fully paid");
    expect(freeHtml).not.toContain("Balance ₹6,000.00 to pay");
  });
});
