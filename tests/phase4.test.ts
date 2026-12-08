import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  calculateDashboardEstimatedProfit,
  calculateEventFinancials,
} from "../app/lib/finance.server";
import {
  createEventSchema,
  expenseFormSchema,
  parseFormWithSchema,
  vendorFormSchema,
} from "../app/lib/validation.server";
import {
  convertBookingToEvent,
  createDevTestBooking,
  transitionBookingStatus,
} from "../app/models/booking.server";
import {
  assignVendorToEvent,
  createEvent,
  deleteEvent,
  removeVendorFromEvent,
  updateEvent,
} from "../app/models/event.server";
import { createExpense, deleteExpense, updateExpense } from "../app/models/expense.server";
import { createTask, deleteTask, updateTask, updateTaskStatus } from "../app/models/task.server";
import { createVendor, deleteVendor, updateVendor } from "../app/models/vendor.server";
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

describe("Phase 4 Finance, Validation, Transitions & Shop Isolation", () => {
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

  it("computes Decimal-safe profits, handles zero/negative profit, and excludes cancelled events", () => {
    const fin = calculateEventFinancials({
      sellingAmount: "100.30",
      estimatedBudget: "40.10",
      expenseAmounts: ["0.10", "0.20", "100.00"],
      agreedVendorCharges: ["25.00", "35.00"],
    });
    expect(fin.actualExpenses).toBe("100.30");
    expect(fin.estimatedProfit).toBe("60.20");
    expect(fin.actualProfit).toBe("0.00");
    expect(fin.agreedVendorCharges).toBe("60.00");

    const lossFin = calculateEventFinancials({
      sellingAmount: "500.00",
      estimatedBudget: "300.00",
      expenseAmounts: ["650.55"],
      agreedVendorCharges: [],
    });
    expect(lossFin.actualProfit).toBe("-150.55");

    const dashboardProfit = calculateDashboardEstimatedProfit([
      { status: "CONFIRMED", sellingAmount: "1000.50", estimatedBudget: "400.20" },
      { status: "COMPLETED", sellingAmount: "200.00", estimatedBudget: "50.00" },
      { status: "CANCELLED", sellingAmount: "9999.00", estimatedBudget: "100.00" },
    ]);
    expect(dashboardProfit).toBe("750.30");
  });

  it("validates form schemas and rejects invalid amounts, decimals, dates, and missing fields", () => {
    const badExpense = new FormData();
    badExpense.set("eventId", "evt_1");
    badExpense.set("title", "Flowers");
    badExpense.set("category", "DECORATION");
    badExpense.set("amount", "0.00");
    badExpense.set("expenseDate", "2027-02-30");
    const expenseRes = parseFormWithSchema(badExpense, expenseFormSchema);
    expect(expenseRes.ok).toBe(false);
    if (!expenseRes.ok) {
      expect(expenseRes.fieldErrors.amount).toMatch(/greater than 0/i);
      expect(expenseRes.fieldErrors.expenseDate).toMatch(/valid calendar date/i);
    }

    const badDecimals = new FormData();
    badDecimals.set("eventId", "evt_1");
    badDecimals.set("title", "Catering");
    badDecimals.set("category", "CATERING");
    badDecimals.set("amount", "12.345");
    badDecimals.set("expenseDate", "2027-02-15");
    expect(parseFormWithSchema(badDecimals, expenseFormSchema).ok).toBe(false);

    const badVendor = new FormData();
    badVendor.set("vendorName", "Alex");
    badVendor.set("businessName", "Alex Studio");
    badVendor.set("contactNumber", "9999999999");
    badVendor.set("email", "not-an-email");
    badVendor.set("serviceCategory", "PHOTOGRAPHER");
    badVendor.set("charges", "100.00");
    expect(parseFormWithSchema(badVendor, vendorFormSchema).ok).toBe(false);

    const missingCustomerEvent = new FormData();
    missingCustomerEvent.set("name", "Gala");
    missingCustomerEvent.set("eventType", "Corporate");
    missingCustomerEvent.set("eventDate", "2027-05-01");
    missingCustomerEvent.set("eventLocation", "Hall A");
    missingCustomerEvent.set("guestCount", "0");
    missingCustomerEvent.set("sellingAmount", "500.00");
    missingCustomerEvent.set("estimatedBudget", "200.00");
    const evRes = parseFormWithSchema(missingCustomerEvent, createEventSchema);
    expect(evRes.ok).toBe(false);
    if (!evRes.ok) {
      expect(evRes.fieldErrors.customerName).toBeDefined();
      expect(evRes.fieldErrors.guestCount).toBeDefined();
    }
  });

  it("enforces booking state transitions, single conversion, and dev-helper production guard", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "booking-flow.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Priya Nair", email: "priya@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyLineItemId: "gid://shopify/LineItem/777",
        customerName: "Priya Nair",
        customerEmail: "priya@example.com",
        customerPhone: "+91 90000 00001",
        eventType: "Wedding",
        eventDate: new Date("2027-06-15T00:00:00.000Z"),
        eventLocation: "Bengaluru Palace",
        guestCount: 250,
        packageTitle: "Diamond Wedding",
        bookingAmount: new Prisma.Decimal("150000.00"),
        currencyCode: "INR",
        status: "PENDING",
      },
    });

    // Cannot convert before confirming
    const earlyConvert = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(earlyConvert).toMatchObject({ ok: false, code: "NOT_CONFIRMED" });

    // Confirm succeeds
    expect(await transitionBookingStatus(shop.id, booking.id, "CONFIRMED", prisma)).toEqual({
      ok: true,
      status: "CONFIRMED",
    });
    // Cannot revert CONFIRMED -> PENDING
    expect(await transitionBookingStatus(shop.id, booking.id, "PENDING", prisma)).toMatchObject({
      ok: false,
      code: "INVALID_TRANSITION",
    });

    // Convert succeeds once
    const convertRes = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(convertRes.ok).toBe(true);
    if (convertRes.ok) {
      const createdEvent = await prisma.event.findUnique({ where: { id: convertRes.eventId } });
      expect(createdEvent?.sellingAmount.toFixed(2)).toBe("150000.00");
      expect(createdEvent?.currencyCode).toBe("INR");
    }

    // Second conversion rejected
    expect(await convertBookingToEvent(shop.id, booking.id, undefined, prisma)).toMatchObject({
      ok: false,
      code: "ALREADY_CONVERTED",
    });

    // Cancel flow
    const b2 = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyLineItemId: "gid://shopify/LineItem/778",
        customerName: "Priya Nair",
        customerEmail: "priya@example.com",
        customerPhone: "+91 90000 00001",
        eventType: "Birthday",
        eventDate: new Date("2027-07-01T00:00:00.000Z"),
        eventLocation: "Indiranagar",
        guestCount: 30,
        packageTitle: "Kids Party",
        bookingAmount: new Prisma.Decimal("25000.00"),
        currencyCode: "INR",
        status: "PENDING",
      },
    });
    expect(await transitionBookingStatus(shop.id, b2.id, "CANCELLED", prisma)).toEqual({
      ok: true,
      status: "CANCELLED",
    });
    expect(await transitionBookingStatus(shop.id, b2.id, "CONFIRMED", prisma)).toMatchObject({
      ok: false,
      code: "INVALID_TRANSITION",
    });

    // Dev test booking helper must reject outside NODE_ENV === "development" (Vitest runs as "test")
    await expect(createDevTestBooking(shop.id, "INR", prisma)).rejects.toBeInstanceOf(Response);
  });

  it("strictly isolates all CRUD operations across shops", async () => {
    const shopA = await prisma.shop.create({
      data: { shopDomain: "shop-a.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });
    const shopB = await prisma.shop.create({
      data: { shopDomain: "shop-b.myshopify.com", currencyCode: "USD", ianaTimezone: "UTC" },
    });

    const vendorA = await createVendor(
      shopA.id,
      "INR",
      {
        vendorName: "Kiran",
        businessName: "Kiran Decor",
        contactNumber: "9876543210",
        email: "kiran@example.com",
        serviceCategory: "DECORATOR",
        charges: "15000.00",
        notes: null,
      },
      prisma,
    );

    const eventA = await createEvent(
      shopA.id,
      "INR",
      {
        name: "Shop A Gala",
        customerId: null,
        customerName: "Meera",
        customerEmail: "meera@example.com",
        customerPhone: null,
        eventType: "Corporate",
        eventDate: new Date("2027-08-10T00:00:00.000Z"),
        eventLocation: "Pune",
        guestCount: 100,
        packageTitle: null,
        sellingAmount: "50000.00",
        estimatedBudget: "20000.00",
        status: "NEW",
        notes: null,
      },
      prisma,
    );

    // Shop B cannot update/delete Shop A's vendor or assign Shop A's vendor
    expect(
      await updateVendor(
        shopB.id,
        vendorA.id,
        {
          vendorName: "Hacked",
          businessName: "Hacked",
          contactNumber: "000",
          email: null,
          serviceCategory: "OTHER",
          charges: "1.00",
          notes: null,
        },
        prisma,
      ),
    ).toBeNull();
    expect(await deleteVendor(shopB.id, vendorA.id, prisma)).toEqual({ status: "not_found" });
    expect(
      await assignVendorToEvent(
        shopB.id,
        "USD",
        eventA.id,
        { vendorId: vendorA.id, agreedCharge: "10.00", notes: null },
        prisma,
      ),
    ).toEqual({ status: "not_found" });

    // Shop A assigns vendorA -> deleteVendor blocked until removed
    expect(
      await assignVendorToEvent(
        shopA.id,
        "INR",
        eventA.id,
        { vendorId: vendorA.id, agreedCharge: "14000.00", notes: "Stage" },
        prisma,
      ),
    ).toEqual({ status: "assigned" });
    expect(await deleteVendor(shopA.id, vendorA.id, prisma)).toEqual({
      status: "assigned",
      assignmentCount: 1,
    });

    const evRow = await prisma.eventVendor.findFirstOrThrow({ where: { eventId: eventA.id } });
    expect(await removeVendorFromEvent(shopB.id, eventA.id, evRow.id, prisma)).toBe(false);
    expect(await removeVendorFromEvent(shopA.id, eventA.id, evRow.id, prisma)).toBe(true);
    expect(await deleteVendor(shopA.id, vendorA.id, prisma)).toEqual({ status: "deleted" });

    // Task & Expense isolation
    expect(
      await createTask(
        shopB.id,
        {
          eventId: eventA.id,
          title: "Cross-shop task",
          description: null,
          dueDate: new Date("2027-08-01T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
        prisma,
      ),
    ).toBeNull();
    const taskA = await createTask(
      shopA.id,
      {
        eventId: eventA.id,
        title: "Book AV",
        description: null,
        dueDate: new Date("2027-08-01T00:00:00.000Z"),
        priority: "HIGH",
        status: "TODO",
      },
      prisma,
    );
    expect(taskA).not.toBeNull();
    expect(await updateTaskStatus(shopB.id, taskA!.id, "COMPLETED", prisma)).toBe(false);
    expect(await deleteTask(shopB.id, taskA!.id, prisma)).toBe(false);
    expect(
      await updateTask(
        shopA.id,
        taskA!.id,
        {
          eventId: eventA.id,
          title: "Book AV Updated",
          description: "Mic + Projector",
          dueDate: new Date("2027-08-02T00:00:00.000Z"),
          priority: "MEDIUM",
          status: "IN_PROGRESS",
        },
        prisma,
      ),
    ).not.toBeNull();

    expect(
      await createExpense(
        shopB.id,
        "USD",
        {
          eventId: eventA.id,
          title: "Cross-shop expense",
          category: "VENUE",
          amount: "50.00",
          expenseDate: new Date("2027-08-01T00:00:00.000Z"),
          description: null,
        },
        prisma,
      ),
    ).toBeNull();
    const expenseA = await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        title: "Hall Deposit",
        category: "VENUE",
        amount: "10000.00",
        expenseDate: new Date("2027-08-01T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    expect(expenseA).not.toBeNull();
    expect(
      await updateExpense(
        shopB.id,
        expenseA!.id,
        {
          eventId: eventA.id,
          title: "Hacked",
          category: "OTHER",
          amount: "1.00",
          expenseDate: new Date("2027-08-01T00:00:00.000Z"),
          description: null,
        },
        prisma,
      ),
    ).toBeNull();
    expect(await deleteExpense(shopB.id, expenseA!.id, prisma)).toBe(false);

    // Event update/delete isolation
    expect(
      await updateEvent(
        shopB.id,
        eventA.id,
        {
          name: "Hacked",
          eventType: "Other",
          eventDate: new Date("2027-08-10T00:00:00.000Z"),
          eventLocation: "X",
          guestCount: 1,
          packageTitle: null,
          sellingAmount: "1.00",
          estimatedBudget: "0.00",
          status: "NEW",
          notes: null,
        },
        prisma,
      ),
    ).toBeNull();
    expect(await deleteEvent(shopB.id, eventA.id, prisma)).toBe(false);
    expect(await deleteEvent(shopA.id, eventA.id, prisma)).toBe(true);
  });
});
