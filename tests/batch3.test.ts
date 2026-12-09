import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDashboardData } from "../app/models/dashboard.server";
import {
  buildBookingsOrderBy,
  buildEventsListQuery,
  buildExpensesOrderBy,
  buildTasksWhere,
  buildVendorsOrderBy,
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

describe("Fixed Default Ordering, Upcoming Filter & Open Tasks Filter", () => {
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

  it("orders Events by eventDate ascending (nearest upcoming first) and filters upcoming=1 accurately", async () => {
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

    const upcomingQuery = buildEventsListQuery({
      shopId: shop.id,
      ianaTimezone: shop.ianaTimezone,
      upcoming: "1",
      now,
    });
    expect(upcomingQuery.upcoming).toBe(true);

    const upcomingRows = await prisma.event.findMany({
      where: upcomingQuery.where,
      orderBy: upcomingQuery.orderBy,
      select: { name: true },
    });
    expect(upcomingRows.map((r) => r.name)).toEqual([
      "Upcoming Sooner",
      "Upcoming Later",
    ]);

    const allEventsQuery = buildEventsListQuery({
      shopId: shop.id,
      ianaTimezone: shop.ianaTimezone,
      now,
    });
    const allRows = await prisma.event.findMany({
      where: allEventsQuery.where,
      orderBy: allEventsQuery.orderBy,
      select: { name: true },
    });
    expect(allRows.map((r) => r.name)).toEqual([
      "Past Event",
      "Upcoming Sooner",
      "Completed Future Event",
      "Cancelled Future Event",
      "Upcoming Later",
    ]);
  });

  it("orders Bookings by eventDate ascending with nulls last and Vendors alphabetically A to Z", async () => {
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

    const orderedBookings = await prisma.booking.findMany({
      where: { shopId: shop.id },
      orderBy: buildBookingsOrderBy(),
      select: { customerName: true },
    });
    expect(orderedBookings.map((b) => b.customerName)).toEqual([
      "Sooner Booking",
      "Later Booking",
      "Missing Date Booking",
    ]);

    await prisma.vendor.createMany({
      data: [
        {
          shopId: shop.id,
          vendorName: "Zebra Florals",
          businessName: "Zebra",
          contactNumber: "9000000003",
          serviceCategory: "FLORIST",
          charges: new Prisma.Decimal("5000"),
          currencyCode: "INR",
        },
        {
          shopId: shop.id,
          vendorName: "Alpha Decor",
          businessName: "Alpha",
          contactNumber: "9000000001",
          serviceCategory: "DECORATOR",
          charges: new Prisma.Decimal("5000"),
          currencyCode: "INR",
        },
        {
          shopId: shop.id,
          vendorName: "Meera Studio",
          businessName: "Meera",
          contactNumber: "9000000002",
          serviceCategory: "PHOTOGRAPHER",
          charges: new Prisma.Decimal("5000"),
          currencyCode: "INR",
        },
      ],
    });

    const orderedVendors = await prisma.vendor.findMany({
      where: { shopId: shop.id },
      orderBy: buildVendorsOrderBy(),
      select: { vendorName: true },
    });
    expect(orderedVendors.map((v) => v.vendorName)).toEqual([
      "Alpha Decor",
      "Meera Studio",
      "Zebra Florals",
    ]);
  });

  it("orders Expenses newest first, filters OPEN tasks, and orders Dashboard Recent newest & Upcoming nearest first", async () => {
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

    const eventOlderCreatedFutureLater = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Rao Later Reception",
        eventType: "Reception",
        eventDate: new Date("2026-12-30T12:00:00.000Z"),
        eventLocation: "Hyderabad",
        guestCount: 150,
        sellingAmount: new Prisma.Decimal("120000"),
        estimatedBudget: new Prisma.Decimal("50000"),
        currencyCode: "INR",
        status: "CONFIRMED",
        createdAt: new Date("2026-12-09T01:00:00.000Z"),
      },
    });
    const eventNewerCreatedFutureSooner = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Rao Sooner Haldi",
        eventType: "Haldi",
        eventDate: new Date("2026-12-15T12:00:00.000Z"),
        eventLocation: "Hyderabad",
        guestCount: 80,
        sellingAmount: new Prisma.Decimal("60000"),
        estimatedBudget: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "NEW",
        createdAt: new Date("2026-12-09T05:00:00.000Z"),
      },
    });

    await prisma.booking.createMany({
      data: [
        {
          shopId: shop.id,
          customerId: customer.id,
          shopifyLineItemId: "li-dash-1",
          customerName: "First Created Booking",
          customerEmail: "first@example.com",
          customerPhone: "9876543210",
          eventType: "Wedding",
          eventDate: new Date("2026-12-30T12:00:00.000Z"),
          eventLocation: "Hyderabad",
          packageTitle: "Silver",
          bookingAmount: new Prisma.Decimal("25000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-09T01:00:00.000Z"),
        },
        {
          shopId: shop.id,
          customerId: customer.id,
          shopifyLineItemId: "li-dash-2",
          customerName: "Newest Created Booking",
          customerEmail: "newest@example.com",
          customerPhone: "9876543211",
          eventType: "Haldi",
          eventDate: new Date("2026-12-15T12:00:00.000Z"),
          eventLocation: "Hyderabad",
          packageTitle: "Gold",
          bookingAmount: new Prisma.Decimal("35000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-09T06:00:00.000Z"),
        },
      ],
    });

    await prisma.expense.createMany({
      data: [
        {
          shopId: shop.id,
          eventId: eventOlderCreatedFutureLater.id,
          title: "Older Expense",
          category: "VENUE",
          amount: new Prisma.Decimal("5000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-01T12:00:00.000Z"),
        },
        {
          shopId: shop.id,
          eventId: eventOlderCreatedFutureLater.id,
          title: "Newest Expense",
          category: "DECORATION",
          amount: new Prisma.Decimal("8000"),
          currencyCode: "INR",
          expenseDate: new Date("2026-12-08T12:00:00.000Z"),
        },
      ],
    });

    const newestFirst = await prisma.expense.findMany({
      where: { shopId: shop.id },
      orderBy: buildExpensesOrderBy(),
      select: { title: true },
    });
    expect(newestFirst.map((e) => e.title)).toEqual(["Newest Expense", "Older Expense"]);

    await prisma.task.createMany({
      data: [
        {
          shopId: shop.id,
          eventId: eventNewerCreatedFutureSooner.id,
          title: "To Do Task",
          dueDate: new Date("2026-12-10T12:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        {
          shopId: shop.id,
          eventId: eventOlderCreatedFutureLater.id,
          title: "Active Task",
          dueDate: new Date("2026-12-11T12:00:00.000Z"),
          priority: "MEDIUM",
          status: "IN_PROGRESS",
        },
        {
          shopId: shop.id,
          eventId: eventOlderCreatedFutureLater.id,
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

    const dashboard = await getDashboardData(
      shop.id,
      shop.ianaTimezone,
      prisma,
      new Date("2026-12-09T10:00:00.000Z"),
    );
    expect(dashboard.recentBookings.map((b) => b.customerName)).toEqual([
      "Newest Created Booking",
      "First Created Booking",
    ]);
    expect(dashboard.recentEvents.map((e) => e.name)).toEqual([
      "Rao Sooner Haldi",
      "Rao Later Reception",
    ]);
    expect(dashboard.upcomingEvents.map((e) => e.name)).toEqual([
      "Rao Sooner Haldi",
      "Rao Later Reception",
    ]);
    expect(dashboard.recentExpenses.map((e) => e.title)).toEqual([
      "Newest Expense",
      "Older Expense",
    ]);
  });
});
