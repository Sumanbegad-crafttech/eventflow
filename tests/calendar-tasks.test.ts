import { PrismaClient } from "@prisma/client";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCalendarHref, normalizeCalendarTaskStatus, normalizeCalendarView } from "../app/lib/calendar";
import { getCalendarPageData } from "../app/models/calendar.server";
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
    useRouteError: () => null,
  };
});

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

describe("Calendar Tasks View & Both View", () => {
  let shopAId = "";
  let shopBId = "";
  let activeEventId = "";
  let cancelledEventId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "cal-tasks-a.myshopify.com",
          name: "Calendar Tasks A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "free",
          subscriptionStatus: "FREE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "cal-tasks-b.myshopify.com",
          name: "Calendar Tasks B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "free",
          subscriptionStatus: "FREE",
        },
      }),
    ]);
    shopAId = shopA.id;
    shopBId = shopB.id;
    mockState.shop = shopA;

    const [custA, custB] = await Promise.all([
      prisma.customer.create({ data: { shopId: shopAId, fullName: "Aarav" } }),
      prisma.customer.create({ data: { shopId: shopBId, fullName: "Blake" } }),
    ]);

    const activeEvent = await prisma.event.create({
      data: {
        shopId: shopAId,
        customerId: custA.id,
        name: "Aarav Sangeet",
        eventType: "Wedding",
        eventDate: new Date("2026-12-20T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 150,
        sellingAmount: "85000.00",
        taxAmount: "0.00",
        estimatedBudget: "40000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    activeEventId = activeEvent.id;

    const cancelledEvent = await prisma.event.create({
      data: {
        shopId: shopAId,
        customerId: custA.id,
        name: "Cancelled Gala",
        eventType: "Corporate",
        eventDate: new Date("2026-12-18T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 80,
        sellingAmount: "50000.00",
        taxAmount: "0.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
        status: "CANCELLED",
      },
    });
    cancelledEventId = cancelledEvent.id;

    const otherShopEvent = await prisma.event.create({
      data: {
        shopId: shopBId,
        customerId: custB.id,
        name: "Shop B Party",
        eventType: "Birthday",
        eventDate: new Date("2026-12-15T00:00:00.000Z"),
        eventLocation: "NYC",
        guestCount: 40,
        sellingAmount: "12000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        currencyCode: "USD",
        status: "CONFIRMED",
      },
    });

    await prisma.task.createMany({
      data: [
        // 2026-12-15 pending task (overdue at 2026-12-16 IST, not overdue at 2026-12-15 EST)
        {
          shopId: shopAId,
          eventId: activeEventId,
          title: "Confirm DJ playlist",
          dueDate: new Date("2026-12-15T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        // 2026-12-19 pending task (future)
        {
          shopId: shopAId,
          eventId: activeEventId,
          title: "Final floral check",
          dueDate: new Date("2026-12-19T00:00:00.000Z"),
          priority: "MEDIUM",
          status: "IN_PROGRESS",
        },
        // 2026-12-14 completed task
        {
          shopId: shopAId,
          eventId: activeEventId,
          title: "Book venue advance",
          dueDate: new Date("2026-12-14T00:00:00.000Z"),
          priority: "LOW",
          status: "COMPLETED",
        },
        // No due date task (must be excluded from grid, counted in noDueDateTasksCount)
        {
          shopId: shopAId,
          eventId: activeEventId,
          title: "Unscheduled briefing",
          dueDate: null,
          priority: "MEDIUM",
          status: "TODO",
        },
        // Adjacent month task (2027-01-05) -> excluded from December query
        {
          shopId: shopAId,
          eventId: activeEventId,
          title: "January follow-up",
          dueDate: new Date("2027-01-05T00:00:00.000Z"),
          priority: "LOW",
          status: "TODO",
        },
        // Cancelled event task -> excluded unless includeCancelled=1
        {
          shopId: shopAId,
          eventId: cancelledEventId,
          title: "Cancelled event task",
          dueDate: new Date("2026-12-17T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        // Shop B task -> shop isolated
        {
          shopId: shopBId,
          eventId: otherShopEvent.id,
          title: "Shop B secret task",
          dueDate: new Date("2026-12-15T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
      ],
    });
  });

  it("defaults to events view on Free plan, preserves view/taskStatus in URL helpers, and excludes all money fields", async () => {
    expect(normalizeCalendarView(undefined)).toBe("events");
    expect(normalizeCalendarView("invalid")).toBe("events");
    expect(normalizeCalendarTaskStatus(undefined)).toBe("open");
    expect(
      buildCalendarHref({
        monthKey: "2026-11",
        view: "tasks",
        taskStatus: "overdue",
        includeCancelled: true,
      }),
    ).toBe("/app/calendar?month=2026-11&view=tasks&taskStatus=overdue&includeCancelled=1");

    const defaultRes = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2026-12"),
      params: {},
      context: {},
    } as never);
    expect(defaultRes.locked).toBe(false);
    expect(defaultRes.view).toBe("events");
    expect(defaultRes.events).toHaveLength(1);
    expect(defaultRes.tasks).toHaveLength(0);

    const tasksRes = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2026-12&view=tasks"),
      params: {},
      context: {},
    } as never);
    expect(tasksRes.view).toBe("tasks");
    expect(tasksRes.taskStatus).toBe("open");
    expect(tasksRes.events).toHaveLength(0);
    expect(tasksRes.tasks.map((t) => t.title)).toEqual([
      "Confirm DJ playlist",
      "Final floral check",
    ]);
    expect(tasksRes.noDueDateTasksCount).toBe(1);

    const serialized = JSON.stringify(tasksRes);
    expect(serialized).not.toContain("85000.00");
    expect(serialized).not.toContain("sellingAmount");
    expect(serialized).not.toContain("estimatedBudget");
    expect(serialized).not.toContain("profit");
    expect(serialized).not.toContain("margin");
    expect(serialized).not.toContain("Shop B secret task");
    expect(serialized).not.toContain("January follow-up");
    expect(serialized).not.toContain("Cancelled event task");
    expect(serialized).not.toContain("Unscheduled briefing");
  });

  it("detects overdue tasks accurately by shop timezone rollover and filters statuses + cancelled events", async () => {
    // 2026-12-15T20:00:00Z = 2026-12-16 01:30 in Asia/Kolkata (so 2026-12-15 task is OVERDUE)
    // but still 2026-12-15 15:00 in America/New_York (NOT overdue)
    const rolloverUtc = new Date("2026-12-15T20:00:00.000Z");

    const istOpen = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "Asia/Kolkata",
      monthParam: "2026-12",
      viewParam: "tasks",
      taskStatusParam: "open",
      db: prisma,
      now: rolloverUtc,
    });
    expect(istOpen.tasks).toHaveLength(2);
    expect(istOpen.tasks[0]).toMatchObject({
      title: "Confirm DJ playlist",
      ymd: "2026-12-15",
      isOverdue: true,
      visualState: "overdue",
    });
    expect(istOpen.tasks[1]).toMatchObject({
      title: "Final floral check",
      ymd: "2026-12-19",
      isOverdue: false,
      visualState: "pending",
    });

    // Same instant in America/New_York: 2026-12-15 is TODAY -> not overdue!
    const nyOverdueOnly = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "America/New_York",
      monthParam: "2026-12",
      viewParam: "tasks",
      taskStatusParam: "overdue",
      db: prisma,
      now: rolloverUtc,
    });
    expect(nyOverdueOnly.tasks).toHaveLength(0);

    // IST overdue filter returns only the Dec 15 task
    const istOverdueOnly = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "Asia/Kolkata",
      monthParam: "2026-12",
      viewParam: "tasks",
      taskStatusParam: "overdue",
      db: prisma,
      now: rolloverUtc,
    });
    expect(istOverdueOnly.tasks.map((t) => t.title)).toEqual(["Confirm DJ playlist"]);

    // IST pending filter excludes Dec 15 overdue task and returns Dec 19 task
    const istPendingOnly = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "Asia/Kolkata",
      monthParam: "2026-12",
      viewParam: "tasks",
      taskStatusParam: "pending",
      db: prisma,
      now: rolloverUtc,
    });
    expect(istPendingOnly.tasks.map((t) => t.title)).toEqual(["Final floral check"]);

    // Completed filter returns Dec 14 completed task
    const completedOnly = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "Asia/Kolkata",
      monthParam: "2026-12",
      viewParam: "tasks",
      taskStatusParam: "completed",
      db: prisma,
      now: rolloverUtc,
    });
    expect(completedOnly.tasks).toHaveLength(1);
    expect(completedOnly.tasks[0]).toMatchObject({
      title: "Book venue advance",
      visualState: "completed",
    });

    // All filter + includeCancelled=true includes completed + cancelled event's task
    const allWithCancelled = await getCalendarPageData({
      shopId: shopAId,
      ianaTimezone: "Asia/Kolkata",
      monthParam: "2026-12",
      viewParam: "both",
      taskStatusParam: "all",
      includeCancelled: true,
      db: prisma,
      now: rolloverUtc,
    });
    expect(allWithCancelled.events).toHaveLength(2);
    expect(allWithCancelled.tasks.map((t) => t.title)).toEqual([
      "Confirm DJ playlist",
      "Cancelled event task",
      "Final floral check",
      "Book venue advance",
    ]);
  });

  it("renders both view with distinct event dot and task square markers, no-due-date note, and preserved nav URLs", async () => {
    const bothRes = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2026-12&view=both&taskStatus=all"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(bothRes));

    const html = renderToString(
      React.createElement(MemoryRouter, null, React.createElement(CalendarPage)),
    );
    expect(html).toContain("Aarav Sangeet");
    expect(html).toContain("Confirm DJ playlist");
    expect(html).toContain("1 task has no due date");
    expect(html).toContain("ef-cal-event-dot");
    expect(html).toContain("ef-cal-task-marker");
    expect(html).toContain(`/app/events/${activeEventId}`);
    expect(html).toContain("month=2026-11&amp;view=both&amp;taskStatus=all");
    expect(html).toContain("month=2027-01&amp;view=both&amp;taskStatus=all");
  });
});
