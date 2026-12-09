import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  buildBookingsOrderBy,
  buildEventsListQuery,
  buildExpensesOrderBy,
  buildTasksWhere,
} from "../app/models/list-queries.server";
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

describe("Batch 3: Upcoming Filter, Date Sorting Defaults & Open Tasks Filter", () => {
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

  it("filters upcoming events accurately and supports ascending/descending date sort", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "batch3-events.myshopify.com",
        name: "Batch 3 Events",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Meera Nair" },
    });

    const now = new Date("2026-12-09T10:00:00.000Z"); // 15:30 IST on Dec 9, 2026
    await prisma.event.createMany({
      data: [
        {
          shopId: shop.id,
          customerId: customer.id,
          name: "Past Event",
          eventType: "Wedding",
          eventDate: new Date("2026-12-08T12:00:00.000Z"),
          eventLocation: "Pune",
          guestCount: 50,
          sellingAmount: new Prisma.Decimal("50000"),
          estimatedBudget: new Prisma.Decimal("20000"),
          currencyCode: "INR",
          status: "CONFIRMED",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          name: "Completed Future Event",
          eventType: "Corporate",
          eventDate: new Date("2026-12-15T12:00:00.000Z"),
          eventLocation: "Mumbai",
          guestCount: 50,
          sellingAmount: new Prisma.Decimal("50000"),
          estimatedBudget: new Prisma.Decimal("20000"),
          currencyCode: "INR",
          status: "COMPLETED",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          name: "Cancelled Future Event",
          eventType: "Birthday",
          eventDate: new Date("2026-12-16T12:00:00.000Z"),
          eventLocation: "Delhi",
          guestCount: 50,
          sellingAmount: new Prisma.Decimal("50000"),
          estimatedBudget: new Prisma.Decimal("20000"),
          currencyCode: "INR",
          status: "CANCELLED",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          name: "Upcoming Later",
          eventType: "Wedding",
          eventDate: new Date("2026-12-25T12:00:00.000Z"),
          eventLocation: "Jaipur",
          guestCount: 100,
          sellingAmount: new Prisma.Decimal("80000"),
          estimatedBudget: new Prisma.Decimal("30000"),
          currencyCode: "INR",
          status: "NEW",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          name: "Upcoming Sooner",
          eventType: "Birthday",
          eventDate: new Date("2026-12-11T12:00:00.000Z"),
          eventLocation: "Udaipur",
          guestCount: 60,
          sellingAmount: new Prisma.Decimal("40000"),
          estimatedBudget: new Prisma.Decimal("15000"),
          currencyCode: "INR",
          status: "IN_PROGRESS",
        },
      ],
    });

    const upcomingAsc = buildEventsListQuery({
      shopId: shop.id,
      ianaTimezone: shop.ianaTimezone,
      upcoming: "1",
      now,
    });
    expect(upcomingAsc.sort).toBe("asc");
    expect(upcomingAsc.upcoming).toBe(true);

    const upcomingRows = await prisma.event.findMany({
      where: upcomingAsc.where,
      orderBy: upcomingAsc.orderBy,
      select: { name: true },
    });
    expect(upcomingRows.map((r) => r.name)).toEqual([
      "Upcoming Sooner",
      "Upcoming Later",
    ]);

    const allDesc = buildEventsListQuery({
      shopId: shop.id,
      ianaTimezone: shop.ianaTimezone,
      sort: "desc",
      now,
    });
    expect(allDesc.sort).toBe("desc");

    const allDescRows = await prisma.event.findMany({
      where: allDesc.where,
      orderBy: allDesc.orderBy,
      select: { name: true },
    });
    expect(allDescRows.map((r) => r.name)).toEqual([
      "Upcoming Later",
      "Cancelled Future Event",
      "Completed Future Event",
      "Upcoming Sooner",
      "Past Event",
    ]);
  });

  it("sorts bookings by eventDate with nulls last and supports asc/desc toggle", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "batch3-bookings.myshopify.com",
        name: "Batch 3 Bookings",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Arjun Dev" },
    });

    await prisma.booking.createMany({
      data: [
        {
          shopId: shop.id,
          customerId: customer.id,
          shopifyLineItemId: "li-batch3-1",
          customerName: "Missing Date Booking",
          customerEmail: "missing@example.com",
          customerPhone: "9876543210",
          eventType: "Event",
          eventDate: null,
          eventLocation: "TBD",
          packageTitle: "Basic",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "PENDING",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          shopifyLineItemId: "li-batch3-2",
          customerName: "Later Booking",
          customerEmail: "later@example.com",
          customerPhone: "9876543211",
          eventType: "Wedding",
          eventDate: new Date("2027-02-15T12:00:00.000Z"),
          eventLocation: "Goa",
          packageTitle: "Royal",
          bookingAmount: new Prisma.Decimal("75000"),
          currencyCode: "INR",
          status: "CONFIRMED",
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          shopifyLineItemId: "li-batch3-3",
          customerName: "Sooner Booking",
          customerEmail: "sooner@example.com",
          customerPhone: "9876543212",
          eventType: "Birthday",
          eventDate: new Date("2026-12-20T12:00:00.000Z"),
          eventLocation: "Delhi",
          packageTitle: "Gold",
          bookingAmount: new Prisma.Decimal("45000"),
          currencyCode: "INR",
          status: "PENDING",
        },
      ],
    });

    const defaultSort = buildBookingsOrderBy(undefined);
    expect(defaultSort.sort).toBe("asc");
    const ascBookings = await prisma.booking.findMany({
      where: { shopId: shop.id },
      orderBy: defaultSort.orderBy,
      select: { customerName: true },
    });
    expect(ascBookings.map((b) => b.customerName)).toEqual([
      "Sooner Booking",
      "Later Booking",
      "Missing Date Booking",
    ]);

    const descSort = buildBookingsOrderBy("desc");
    expect(descSort.sort).toBe("desc");
    const descBookings = await prisma.booking.findMany({
      where: { shopId: shop.id },
      orderBy: descSort.orderBy,
      select: { customerName: true },
    });
    expect(descBookings.map((b) => b.customerName)).toEqual([
      "Later Booking",
      "Sooner Booking",
      "Missing Date Booking",
    ]);
  });

  it("sorts expenses newest first by default, supports asc toggle, and filters OPEN tasks", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "batch3-exp-tasks.myshopify.com",
        name: "Batch 3 Exp Tasks",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Kavita Rao" },
    });
    const event = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Rao Reception",
        eventType: "Reception",
        eventDate: new Date("2026-12-30T12:00:00.000Z"),
        eventLocation: "Hyderabad",
        guestCount: 150,
        sellingAmount: new Prisma.Decimal("120000"),
        estimatedBudget: new Prisma.Decimal("50000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await prisma.expense.createMany({
      data: [
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Older Expense",
          category: "VENUE",
          amount: new Prisma.Decimal("5000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-01T12:00:00.000Z"),
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Newest Expense",
          category: "DECORATION",
          amount: new Prisma.Decimal("8000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-08T12:00:00.000Z"),
        },
      ],
    });

    const expDefault = buildExpensesOrderBy(undefined);
    expect(expDefault.sort).toBe("desc");
    const newestFirst = await prisma.expense.findMany({
      where: { shopId: shop.id },
      orderBy: expDefault.orderBy,
      select: { title: true },
    });
    expect(newestFirst.map((e) => e.title)).toEqual(["Newest Expense", "Older Expense"]);

    const expAsc = buildExpensesOrderBy("asc");
    const oldestFirst = await prisma.expense.findMany({
      where: { shopId: shop.id },
      orderBy: expAsc.orderBy,
      select: { title: true },
    });
    expect(oldestFirst.map((e) => e.title)).toEqual(["Older Expense", "Newest Expense"]);

    await prisma.task.createMany({
      data: [
        {
          shopId: shop.id,
          eventId: event.id,
          title: "To Do Task",
          dueDate: new Date("2026-12-10T12:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Active Task",
          dueDate: new Date("2026-12-11T12:00:00.000Z"),
          priority: "MEDIUM",
          status: "IN_PROGRESS",
        },
        {
          shopId: shop.id,
          eventId: event.id,
          title: "Done Task",
          dueDate: new Date("2026-12-09T12:00:00.000Z"),
          priority: "LOW",
          status: "COMPLETED",
        },
      ],
    });

    const openWhere = buildTasksWhere({ shopId: shop.id, status: "OPEN" });
    const openRows = await prisma.task.findMany({
      where: openWhere,
      orderBy: { dueDate: "asc" },
      select: { title: true, status: true },
    });
    expect(openRows).toEqual([
      { title: "To Do Task", status: "TODO" },
      { title: "Active Task", status: "IN_PROGRESS" },
    ]);
  });
});
