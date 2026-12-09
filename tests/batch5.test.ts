import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sortTasksPendingFirst } from "../app/models/list-queries.server";
import { getShopTodayStartUtc } from "../app/lib/format";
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

describe("Batch 5: Tasks Ordering (Pending First by Due Date, Completed Last by Date)", () => {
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

  it("places all non-completed tasks first sorted by dueDate, preserves overdue flag, and puts Completed last", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "batch5-tasks.myshopify.com",
        name: "Batch 5 Tasks",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Sonia Patel" },
    });
    const event = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Patel Sangeet",
        eventType: "Sangeet",
        eventDate: new Date("2026-12-28T00:00:00.000Z"),
        eventLocation: "Ahmedabad",
        guestCount: 120,
        sellingAmount: new Prisma.Decimal("100000"),
        estimatedBudget: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await prisma.task.createMany({
      data: [
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Completed Early",
          dueDate: new Date("2026-12-01T00:00:00.000Z"),
          priority: "LOW",
          status: "COMPLETED",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Completed Late",
          dueDate: new Date("2026-12-20T00:00:00.000Z"),
          priority: "LOW",
          status: "COMPLETED",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Upcoming In Progress",
          dueDate: new Date("2026-12-15T00:00:00.000Z"),
          priority: "HIGH",
          status: "IN_PROGRESS",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Overdue To Do",
          dueDate: new Date("2026-12-05T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Future To Do",
          dueDate: new Date("2026-12-18T00:00:00.000Z"),
          priority: "MEDIUM",
          status: "TODO",
        },
      ],
    });

    const dbTasks = await prisma.task.findMany({
      where: { shopId: shop.id },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    });

    const todayStart = getShopTodayStartUtc("Asia/Kolkata", new Date("2026-12-09T10:00:00.000Z"));
    const ascOrdered = sortTasksPendingFirst(dbTasks, "asc").map((t) => ({
      title: t.title,
      status: t.status,
      isOverdue: t.status !== "COMPLETED" && t.dueDate < todayStart,
    }));

    expect(ascOrdered).toEqual([
      { title: "Overdue To Do", status: "TODO", isOverdue: true },
      { title: "Upcoming In Progress", status: "IN_PROGRESS", isOverdue: false },
      { title: "Future To Do", status: "TODO", isOverdue: false },
      { title: "Completed Early", status: "COMPLETED", isOverdue: false },
      { title: "Completed Late", status: "COMPLETED", isOverdue: false },
    ]);

    // Separate Overdue section filter keeps overdue items cleanly
    expect(ascOrdered.filter((t) => t.isOverdue).map((t) => t.title)).toEqual(["Overdue To Do"]);

    // Even when descending due-date toggle is chosen, Completed tasks stay strictly last
    const descOrdered = sortTasksPendingFirst(dbTasks, "desc").map((t) => t.title);
    expect(descOrdered).toEqual([
      "Future To Do",
      "Upcoming In Progress",
      "Overdue To Do",
      "Completed Late",
      "Completed Early",
    ]);
  });
});
