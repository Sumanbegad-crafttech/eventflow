import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assignVendorToEvent,
  updateEvent,
  updateEventStatus,
} from "../app/models/event.server";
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

async function seedShopAndCustomer(shopDomain: string, fullName: string) {
  const shop = await prisma.shop.create({
    data: {
      shopDomain,
      name: shopDomain,
      currencyCode: "INR",
      ianaTimezone: "Asia/Kolkata",
      subscriptionPlanKey: "growth",
      subscriptionStatus: "ACTIVE",
    },
  });
  const customer = await prisma.customer.create({
    data: { shopId: shop.id, fullName },
  });
  return { shop, customer };
}

describe("Batch 4: Vendor Availability, Double-Booking Prevention & Date-Edit Conflicts", () => {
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

  it("allows assigning a free vendor and allows the same vendor on a different date", async () => {
    const { shop, customer } = await seedShopAndCustomer("b4-free.myshopify.com", "Asha Sharma");
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "Ravi Studio",
        businessName: "Ravi Films",
        contactNumber: "9876543210",
        serviceCategory: "PHOTOGRAPHER",
        charges: new Prisma.Decimal("25000"),
        currencyCode: "INR",
      },
    });
    const eventDay1 = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Sangeet Night",
        eventType: "Wedding",
        eventDate: new Date("2027-03-10T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 120,
        sellingAmount: new Prisma.Decimal("100000"),
        estimatedBudget: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const eventDay2 = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Reception Evening",
        eventType: "Reception",
        eventDate: new Date("2027-03-11T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 200,
        sellingAmount: new Prisma.Decimal("150000"),
        estimatedBudget: new Prisma.Decimal("60000"),
        currencyCode: "INR",
        status: "NEW",
      },
    });

    const first = await assignVendorToEvent(
      shop.id,
      "INR",
      eventDay1.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(first).toEqual({ status: "assigned" });

    const second = await assignVendorToEvent(
      shop.id,
      "INR",
      eventDay2.id,
      { vendorId: vendor.id, agreedCharge: "30000.00", notes: "Full day" },
      prisma,
    );
    expect(second).toEqual({ status: "assigned" });
  });

  it("blocks same-date conflicts (including Completed events and concurrent two-click races)", async () => {
    const { shop, customer } = await seedShopAndCustomer("b4-conflict.myshopify.com", "Karan Verma");
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "Neha Decor",
        businessName: "Floral Co",
        contactNumber: "9111222333",
        serviceCategory: "DECORATOR",
        charges: new Prisma.Decimal("40000"),
        currencyCode: "INR",
      },
    });

    const completedEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Morning Haldi",
        eventType: "Haldi",
        eventDate: new Date("2027-04-05T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 60,
        sellingAmount: new Prisma.Decimal("80000"),
        estimatedBudget: new Prisma.Decimal("30000"),
        currencyCode: "INR",
        status: "COMPLETED",
      },
    });
    const competingEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Evening Cocktail",
        eventType: "Party",
        eventDate: new Date("2027-04-05T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 100,
        sellingAmount: new Prisma.Decimal("90000"),
        estimatedBudget: new Prisma.Decimal("35000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await assignVendorToEvent(
      shop.id,
      "INR",
      completedEvent.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );

    const blocked = await assignVendorToEvent(
      shop.id,
      "INR",
      competingEvent.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(blocked).toMatchObject({
      status: "date_conflict",
      vendorName: "Neha Decor",
      conflictEventName: "Morning Haldi",
    });

    // Concurrency test ("two quick clicks"): two simultaneous assigns on a fresh date
    const raceA = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Race Event A",
        eventType: "Wedding",
        eventDate: new Date("2027-05-12T00:00:00.000Z"),
        eventLocation: "Udaipur",
        guestCount: 80,
        sellingAmount: new Prisma.Decimal("70000"),
        estimatedBudget: new Prisma.Decimal("25000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const raceB = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Race Event B",
        eventType: "Wedding",
        eventDate: new Date("2027-05-12T00:00:00.000Z"),
        eventLocation: "Jodhpur",
        guestCount: 80,
        sellingAmount: new Prisma.Decimal("70000"),
        estimatedBudget: new Prisma.Decimal("25000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    const [resA, resB] = await Promise.all([
      assignVendorToEvent(
        shop.id,
        "INR",
        raceA.id,
        { vendorId: vendor.id, agreedCharge: null, notes: null },
        prisma,
      ),
      assignVendorToEvent(
        shop.id,
        "INR",
        raceB.id,
        { vendorId: vendor.id, agreedCharge: null, notes: null },
        prisma,
      ),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual(["assigned", "date_conflict"]);
  });

  it("frees the vendor date when an event is Cancelled", async () => {
    const { shop, customer } = await seedShopAndCustomer("b4-cancel.myshopify.com", "Priya Roy");
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "DJ Beats",
        businessName: "Soundwave",
        contactNumber: "9000011111",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("15000"),
        currencyCode: "INR",
      },
    });

    const cancelledEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Original Party",
        eventType: "Birthday",
        eventDate: new Date("2027-06-18T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 40,
        sellingAmount: new Prisma.Decimal("50000"),
        estimatedBudget: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const newEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Replacement Gala",
        eventType: "Corporate",
        eventDate: new Date("2027-06-18T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 90,
        sellingAmount: new Prisma.Decimal("90000"),
        estimatedBudget: new Prisma.Decimal("30000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await assignVendorToEvent(
      shop.id,
      "INR",
      cancelledEvent.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );

    const statusUpdate = await updateEventStatus(shop.id, cancelledEvent.id, "CANCELLED", prisma);
    expect(statusUpdate).toEqual({ status: "updated" });

    const assignedAfterCancel = await assignVendorToEvent(
      shop.id,
      "INR",
      newEvent.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(assignedAfterCancel).toEqual({ status: "assigned" });
  });

  it("blocks editing an event's date to a date where an assigned vendor is already booked", async () => {
    const { shop, customer } = await seedShopAndCustomer("b4-editdate.myshopify.com", "Ritu Jain");
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "Royal Caterers",
        businessName: "Royal Food",
        contactNumber: "9222333444",
        serviceCategory: "CATERER",
        charges: new Prisma.Decimal("60000"),
        currencyCode: "INR",
      },
    });

    const event1 = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Jain Engagement",
        eventType: "Engagement",
        eventDate: new Date("2027-07-01T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 100,
        sellingAmount: new Prisma.Decimal("120000"),
        estimatedBudget: new Prisma.Decimal("50000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const event2 = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Jain Wedding",
        eventType: "Wedding",
        eventDate: new Date("2027-07-03T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 250,
        sellingAmount: new Prisma.Decimal("250000"),
        estimatedBudget: new Prisma.Decimal("100000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await assignVendorToEvent(
      shop.id,
      "INR",
      event1.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );
    await assignVendorToEvent(
      shop.id,
      "INR",
      event2.id,
      { vendorId: vendor.id, agreedCharge: null, notes: null },
      prisma,
    );

    const conflictResult = await updateEvent(
      shop.id,
      event2.id,
      {
        name: "Jain Wedding",
        eventType: "Wedding",
        eventDate: new Date("2027-07-01T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 250,
        packageTitle: null,
        sellingAmount: "250000.00",
        estimatedBudget: "100000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );

    expect(conflictResult.status).toBe("vendor_date_conflict");
    if (conflictResult.status === "vendor_date_conflict") {
      expect(conflictResult.conflicts[0]).toMatchObject({
        vendorName: "Royal Caterers",
        conflictEventName: "Jain Engagement",
      });
    }

    const persisted = await prisma.event.findUniqueOrThrow({ where: { id: event2.id } });
    expect(persisted.eventDate.toISOString().slice(0, 10)).toBe("2027-07-03");
  });

  it("enforces strict shop isolation for vendor availability and assignments", async () => {
    const shopA = await seedShopAndCustomer("b4-shop-a.myshopify.com", "Owner A");
    const shopB = await seedShopAndCustomer("b4-shop-b.myshopify.com", "Owner B");

    const vendorA = await prisma.vendor.create({
      data: {
        shopId: shopA.shop.id,
        vendorName: "Flora A",
        businessName: "Flora A Studio",
        contactNumber: "9333444555",
        serviceCategory: "FLORIST",
        charges: new Prisma.Decimal("12000"),
        currencyCode: "INR",
      },
    });
    const vendorB = await prisma.vendor.create({
      data: {
        shopId: shopB.shop.id,
        vendorName: "Flora B",
        businessName: "Flora B Studio",
        contactNumber: "9666777888",
        serviceCategory: "FLORIST",
        charges: new Prisma.Decimal("12000"),
        currencyCode: "INR",
      },
    });

    const eventA = await prisma.event.create({
      data: {
        shopId: shopA.shop.id,
        customerId: shopA.customer.id,
        name: "Shop A Event",
        eventType: "Wedding",
        eventDate: new Date("2027-08-20T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 100,
        sellingAmount: new Prisma.Decimal("100000"),
        estimatedBudget: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const eventB = await prisma.event.create({
      data: {
        shopId: shopB.shop.id,
        customerId: shopB.customer.id,
        name: "Shop B Event",
        eventType: "Wedding",
        eventDate: new Date("2027-08-20T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 100,
        sellingAmount: new Prisma.Decimal("100000"),
        estimatedBudget: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    await assignVendorToEvent(
      shopA.shop.id,
      "INR",
      eventA.id,
      { vendorId: vendorA.id, agreedCharge: null, notes: null },
      prisma,
    );

    // Cross-shop assignment must fail cleanly as not_found
    const crossAssign = await assignVendorToEvent(
      shopB.shop.id,
      "INR",
      eventB.id,
      { vendorId: vendorA.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(crossAssign).toEqual({ status: "not_found" });

    // Shop B's own vendor on the exact same date assigns cleanly
    const shopBAssign = await assignVendorToEvent(
      shopB.shop.id,
      "INR",
      eventB.id,
      { vendorId: vendorB.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(shopBAssign).toEqual({ status: "assigned" });
  });
});
