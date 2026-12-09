import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDashboardData } from "../app/models/dashboard.server";
import { updateEvent } from "../app/models/event.server";
import { parseFormWithSchema, updateEventSchema } from "../app/lib/validation.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});

async function cleanDatabase() {
  await prisma.$transaction([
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

describe("Batch 1 Bug Fixes: Event Edit Route & Dashboard Recent/Upcoming Events", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("keeps Event Detail as an index route (app.events.$id._index.tsx) so /edit is not shadowed", () => {
    const routesDir = path.resolve(process.cwd(), "app", "routes");
    expect(fs.existsSync(path.join(routesDir, "app.events.$id._index.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(routesDir, "app.events.$id.edit.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(routesDir, "app.events.$id.tsx"))).toBe(false);
  });

  it("validates and persists Event Edit updates in PostgreSQL with shop isolation", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "edit-a.myshopify.com",
        name: "Edit Store A",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const shopB = await prisma.shop.create({
      data: {
        shopDomain: "edit-b.myshopify.com",
        name: "Edit Store B",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shopA.id, fullName: "Lavishaa Jain", email: "lav@example.com" },
    });
    const event = await prisma.event.create({
      data: {
        shopId: shopA.id,
        customerId: customer.id,
        name: "Original Event",
        eventType: "Wedding",
        eventDate: new Date("2026-12-17T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 50,
        packageTitle: "Silver",
        sellingAmount: "50000.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
        status: "NEW",
        notes: "Initial notes",
      },
    });

    const fd = new FormData();
    fd.set("name", "Updated Gala Night");
    fd.set("eventType", "Reception");
    fd.set("eventDate", "2027-01-25");
    fd.set("eventLocation", "Udaipur");
    fd.set("guestCount", "120");
    fd.set("packageTitle", "Gold");
    fd.set("sellingAmount", "85000.00");
    fd.set("estimatedBudget", "35000.00");
    fd.set("status", "IN_PROGRESS");
    fd.set("notes", "Edited after client call");

    const parsed = parseFormWithSchema(fd, updateEventSchema);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Cross-shop edit must fail safely
    const wrongShopResult = await updateEvent(shopB.id, event.id, parsed.data, prisma);
    expect(wrongShopResult).toEqual({ status: "not_found" });

    // Valid shop edit persists all fields
    const updateResult = await updateEvent(shopA.id, event.id, parsed.data, prisma);
    expect(updateResult.status).toBe("updated");
    if (updateResult.status !== "updated") return;
    const updated = updateResult.event;
    expect(updated.name).toBe("Updated Gala Night");
    expect(updated.eventType).toBe("Reception");
    expect(updated.eventDate.toISOString().slice(0, 10)).toBe("2027-01-25");
    expect(updated.eventLocation).toBe("Udaipur");
    expect(updated.guestCount).toBe(120);
    expect(updated.packageTitle).toBe("Gold");
    expect(updated.sellingAmount.toFixed(2)).toBe("85000.00");
    expect(updated.estimatedBudget.toFixed(2)).toBe("35000.00");
    expect(updated.status).toBe("IN_PROGRESS");
    expect(updated.notes).toBe("Edited after client call");
  });

  it("shows manual events under Recent Events and filters/sorts Upcoming Events accurately by shop timezone", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "dash-recent.myshopify.com",
        name: "Dashboard Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Riva Shah", email: "riva@example.com" },
    });

    // Reference instant: 2026-12-09 10:00:00 IST -> todayStart = 2026-12-09T00:00:00.000Z
    const now = new Date("2026-12-09T04:30:00.000Z");

    const yesterdayEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Past Event",
        eventType: "Party",
        eventDate: new Date("2026-12-08T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 40,
        sellingAmount: "15000.00",
        estimatedBudget: "5000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
        createdAt: new Date("2026-12-09T01:00:00.000Z"),
      },
    });

    const cancelledFutureEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Cancelled Future Event",
        eventType: "Wedding",
        eventDate: new Date("2026-12-20T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 100,
        sellingAmount: "90000.00",
        estimatedBudget: "40000.00",
        currencyCode: "INR",
        status: "CANCELLED",
        createdAt: new Date("2026-12-09T02:00:00.000Z"),
      },
    });

    const completedTodayEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Completed Today Event",
        eventType: "Corporate",
        eventDate: new Date("2026-12-09T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 60,
        sellingAmount: "30000.00",
        estimatedBudget: "10000.00",
        currencyCode: "INR",
        status: "COMPLETED",
        createdAt: new Date("2026-12-09T03:00:00.000Z"),
      },
    });

    const laterUpcomingEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Later Upcoming Event",
        eventType: "Wedding",
        eventDate: new Date("2026-12-25T00:00:00.000Z"),
        eventLocation: "Udaipur",
        guestCount: 200,
        sellingAmount: "100000.00",
        estimatedBudget: "40000.00",
        currencyCode: "INR",
        status: "NEW",
        createdAt: new Date("2026-12-09T04:00:00.000Z"),
      },
    });

    const todayUpcomingEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Today Manual Event",
        eventType: "Birthday",
        eventDate: new Date("2026-12-09T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 30,
        sellingAmount: "25000.00",
        estimatedBudget: "8000.00",
        currencyCode: "INR",
        status: "IN_PROGRESS",
        createdAt: new Date("2026-12-09T05:00:00.000Z"),
      },
    });

    const dashboard = await getDashboardData(shop.id, shop.ianaTimezone, prisma, now);

    // Recent Events: latest created events (any status, including manual ones)
    expect(dashboard.recentEvents.map((e) => e.id)).toEqual([
      todayUpcomingEvent.id,
      laterUpcomingEvent.id,
      completedTodayEvent.id,
      cancelledFutureEvent.id,
      yesterdayEvent.id,
    ]);
    expect(dashboard.recentEvents[0].source).toBe("Manual");

    // Upcoming Events: non-cancelled, non-completed, eventDate >= todayStart, sorted ascending by eventDate
    expect(dashboard.upcomingEvents.map((e) => e.id)).toEqual([
      todayUpcomingEvent.id,
      laterUpcomingEvent.id,
    ]);
    expect(dashboard.stats.upcomingEventsCount).toBe(2);
    expect(dashboard.stats.totalEvents).toBe(5);
    expect(dashboard.stats.completedEventsCount).toBe(1);
  });
});
