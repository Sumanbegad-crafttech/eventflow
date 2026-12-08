import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

describe("Phase 2 PostgreSQL Schema, CRUD & Constraints", () => {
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

  it("performs Create, Read, Update, Delete on all 11 models and preserves Decimal precision", async () => {
    // 1. Session CRUD
    const session = await prisma.session.create({
      data: {
        id: "offline_crud-shop.myshopify.com",
        shop: "crud-shop.myshopify.com",
        state: "state_123",
        isOnline: false,
        scope: "read_orders",
        accessToken: "shpat_test_token",
      },
    });
    expect((await prisma.session.findUnique({ where: { id: session.id } }))?.shop).toBe(
      "crud-shop.myshopify.com",
    );
    const updatedSession = await prisma.session.update({
      where: { id: session.id },
      data: { scope: "read_orders,read_products" },
    });
    expect(updatedSession.scope).toBe("read_orders,read_products");

    // 2. Shop CRUD
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "crud-shop.myshopify.com",
        name: "Test Events Studio",
        currencyCode: "USD",
        ianaTimezone: "America/New_York",
      },
    });
    expect((await prisma.shop.findUnique({ where: { id: shop.id } }))?.name).toBe(
      "Test Events Studio",
    );
    const updatedShop = await prisma.shop.update({
      where: { id: shop.id },
      data: { name: "Updated Events Studio", currencyCode: "CAD" },
    });
    expect(updatedShop.currencyCode).toBe("CAD");

    // 3. Customer CRUD
    const customer = await prisma.customer.create({
      data: {
        shopId: shop.id,
        fullName: "Aarav Sharma",
        email: "aarav@example.com",
        phone: "+1-555-0100",
      },
    });
    expect((await prisma.customer.findUnique({ where: { id: customer.id } }))?.fullName).toBe(
      "Aarav Sharma",
    );
    const updatedCustomer = await prisma.customer.update({
      where: { id: customer.id },
      data: { notes: "VIP repeat client" },
    });
    expect(updatedCustomer.notes).toBe("VIP repeat client");

    // 4. ShopifyOrder CRUD
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId: shop.id,
        shopifyOrderId: "gid://shopify/Order/1001",
        orderName: "#1001",
        financialStatus: "PENDING",
        fulfillmentStatus: "UNFULFILLED",
        totalPrice: new Prisma.Decimal("1500.30"),
        currencyCode: "USD",
      },
    });
    expect((await prisma.shopifyOrder.findUnique({ where: { id: order.id } }))?.orderName).toBe(
      "#1001",
    );
    const updatedOrder = await prisma.shopifyOrder.update({
      where: { id: order.id },
      data: { financialStatus: "PAID" },
    });
    expect(updatedOrder.financialStatus).toBe("PAID");

    // 5. Booking CRUD (two eligible line items in one ShopifyOrder)
    const booking1 = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/1",
        customerName: "Aarav Sharma",
        customerEmail: "aarav@example.com",
        customerPhone: "+1-555-0100",
        eventType: "Wedding",
        eventDate: new Date("2027-02-14T00:00:00.000Z"),
        eventLocation: "Grand Ballroom",
        guestCount: 150,
        packageProductId: "gid://shopify/Product/10",
        packageVariantId: "gid://shopify/ProductVariant/20",
        packageTitle: "Gold Wedding Package",
        bookingAmount: new Prisma.Decimal("1000.10"),
        currencyCode: "USD",
        additionalRequirements: "Floral stage",
        status: "PENDING",
      },
    });
    const booking2 = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/2",
        customerName: "Aarav Sharma",
        customerEmail: "aarav@example.com",
        customerPhone: "+1-555-0100",
        eventType: "Reception",
        eventDate: new Date("2027-02-15T00:00:00.000Z"),
        eventLocation: "Garden Lawn",
        guestCount: 100,
        packageTitle: "Reception Lighting",
        bookingAmount: new Prisma.Decimal("500.20"),
        currencyCode: "USD",
        status: "PENDING",
      },
    });
    expect((await prisma.booking.findUnique({ where: { id: booking1.id } }))?.packageTitle).toBe(
      "Gold Wedding Package",
    );
    const updatedBooking1 = await prisma.booking.update({
      where: { id: booking1.id },
      data: { status: "CONFIRMED" },
    });
    expect(updatedBooking1.status).toBe("CONFIRMED");
    await prisma.booking.delete({ where: { id: booking2.id } });
    expect(await prisma.booking.findUnique({ where: { id: booking2.id } })).toBeNull();

    // 6. Event CRUD
    const event = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        bookingId: booking1.id,
        name: "Sharma Wedding",
        eventType: booking1.eventType,
        eventDate: booking1.eventDate!,
        eventLocation: booking1.eventLocation,
        guestCount: booking1.guestCount,
        packageTitle: booking1.packageTitle,
        sellingAmount: booking1.bookingAmount,
        estimatedBudget: new Prisma.Decimal("600.00"),
        currencyCode: "USD",
        status: "CONFIRMED",
      },
    });
    expect((await prisma.event.findUnique({ where: { id: event.id } }))?.name).toBe(
      "Sharma Wedding",
    );
    const updatedEvent = await prisma.event.update({
      where: { id: event.id },
      data: { status: "IN_PROGRESS", estimatedBudget: new Prisma.Decimal("650.00") },
    });
    expect(updatedEvent.status).toBe("IN_PROGRESS");

    // 7. Vendor CRUD
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "Maya Lin",
        businessName: "Maya Photography",
        contactNumber: "+1-555-0199",
        email: "maya@example.com",
        serviceCategory: "PHOTOGRAPHER",
        charges: new Prisma.Decimal("300.00"),
        currencyCode: "USD",
      },
    });
    expect((await prisma.vendor.findUnique({ where: { id: vendor.id } }))?.vendorName).toBe(
      "Maya Lin",
    );
    const updatedVendor = await prisma.vendor.update({
      where: { id: vendor.id },
      data: { charges: new Prisma.Decimal("325.00") },
    });
    expect(updatedVendor.charges.toFixed(2)).toBe("325.00");

    // 8. EventVendor CRUD
    const eventVendor = await prisma.eventVendor.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        vendorId: vendor.id,
        agreedCharge: new Prisma.Decimal("275.50"),
        currencyCode: "USD",
        notes: "Full day coverage",
      },
    });
    expect(
      (await prisma.eventVendor.findUnique({ where: { id: eventVendor.id } }))?.agreedCharge?.toFixed(2),
    ).toBe("275.50");
    const updatedEventVendor = await prisma.eventVendor.update({
      where: { id: eventVendor.id },
      data: { agreedCharge: new Prisma.Decimal("290.00") },
    });
    expect(updatedEventVendor.agreedCharge?.toFixed(2)).toBe("290.00");

    // 9. Task CRUD
    const task = await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Confirm stage layout",
        dueDate: new Date("2027-02-01T00:00:00.000Z"),
        priority: "HIGH",
        status: "TODO",
      },
    });
    expect((await prisma.task.findUnique({ where: { id: task.id } }))?.title).toBe(
      "Confirm stage layout",
    );
    const updatedTask = await prisma.task.update({
      where: { id: task.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    expect(updatedTask.status).toBe("COMPLETED");

    // 10. Expense CRUD + Decimal precision check (0.10 + 0.20 = 0.30)
    const exp1 = await prisma.expense.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Ribbon samples",
        category: "DECORATION",
        amount: new Prisma.Decimal("0.10"),
        currencyCode: "USD",
        expenseDate: new Date("2027-01-10T00:00:00.000Z"),
      },
    });
    const exp2 = await prisma.expense.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Pin lights",
        category: "DECORATION",
        amount: new Prisma.Decimal("0.20"),
        currencyCode: "USD",
        expenseDate: new Date("2027-01-11T00:00:00.000Z"),
      },
    });
    expect((await prisma.expense.findUnique({ where: { id: exp1.id } }))?.title).toBe(
      "Ribbon samples",
    );
    const expenseSum = await prisma.expense.aggregate({
      where: { shopId: shop.id, eventId: event.id },
      _sum: { amount: true },
    });
    expect(expenseSum._sum.amount?.toFixed(2)).toBe("0.30");
    const updatedExp2 = await prisma.expense.update({
      where: { id: exp2.id },
      data: { amount: new Prisma.Decimal("0.25") },
    });
    expect(updatedExp2.amount.toFixed(2)).toBe("0.25");

    // 11. ProcessedWebhook CRUD
    const webhook = await prisma.processedWebhook.create({
      data: {
        shopDomain: shop.shopDomain,
        webhookId: "wh_abc_123",
        shopifyEventId: "evt_abc_123",
        topic: "orders/create",
      },
    });
    expect((await prisma.processedWebhook.findUnique({ where: { id: webhook.id } }))?.topic).toBe(
      "orders/create",
    );
    const updatedWebhook = await prisma.processedWebhook.update({
      where: { id: webhook.id },
      data: { status: "VERIFIED" },
    });
    expect(updatedWebhook.status).toBe("VERIFIED");

    // Delete checks for all remaining models in dependency order
    await prisma.expense.delete({ where: { id: exp1.id } });
    await prisma.expense.delete({ where: { id: exp2.id } });
    await prisma.task.delete({ where: { id: task.id } });
    await prisma.eventVendor.delete({ where: { id: eventVendor.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.vendor.delete({ where: { id: vendor.id } });
    await prisma.booking.delete({ where: { id: booking1.id } });
    await prisma.shopifyOrder.delete({ where: { id: order.id } });
    await prisma.customer.delete({ where: { id: customer.id } });
    await prisma.processedWebhook.delete({ where: { id: webhook.id } });
    await prisma.session.delete({ where: { id: session.id } });
    await prisma.shop.delete({ where: { id: shop.id } });

    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.processedWebhook.count()).toBe(0);
  });

  it("enforces uniqueness constraints across Shop, Customer, ShopifyOrder, Booking, Event, EventVendor, and ProcessedWebhook", async () => {
    const shopA = await prisma.shop.create({
      data: { shopDomain: "dup-a.myshopify.com", currencyCode: "USD", ianaTimezone: "UTC" },
    });
    const shopB = await prisma.shop.create({
      data: { shopDomain: "dup-b.myshopify.com", currencyCode: "USD", ianaTimezone: "UTC" },
    });

    // Duplicate Shop.shopDomain rejected
    await expect(
      prisma.shop.create({ data: { shopDomain: "dup-a.myshopify.com" } }),
    ).rejects.toMatchObject({ code: "P2002" });

    // Customer (shopId, email) unique within a shop, allowed across shops, multiple NULLs allowed
    const customer = await prisma.customer.create({
      data: { shopId: shopA.id, fullName: "Test User", email: "dup@example.com" },
    });
    await expect(
      prisma.customer.create({
        data: { shopId: shopA.id, fullName: "Same Shop Same Email", email: "dup@example.com" },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await prisma.customer.create({
      data: { shopId: shopB.id, fullName: "Other Shop Same Email", email: "dup@example.com" },
    });
    await prisma.customer.create({ data: { shopId: shopA.id, fullName: "No Email 1", email: null } });
    await prisma.customer.create({ data: { shopId: shopA.id, fullName: "No Email 2", email: null } });

    // ShopifyOrder (shopId, shopifyOrderId) unique
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId: shopA.id,
        shopifyOrderId: "gid://shopify/Order/2001",
        orderName: "#2001",
        financialStatus: "PAID",
        fulfillmentStatus: "UNFULFILLED",
        totalPrice: new Prisma.Decimal("500.00"),
        currencyCode: "USD",
      },
    });
    await expect(
      prisma.shopifyOrder.create({
        data: {
          shopId: shopA.id,
          shopifyOrderId: "gid://shopify/Order/2001",
          orderName: "#2001",
          financialStatus: "PAID",
          fulfillmentStatus: "UNFULFILLED",
          totalPrice: new Prisma.Decimal("500.00"),
          currencyCode: "USD",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    // Booking (shopId, shopifyOrderDbId, shopifyLineItemId) unique
    const booking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: customer.id,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/99",
        customerName: "Test User",
        customerEmail: "dup@example.com",
        customerPhone: "1234567890",
        eventType: "Birthday",
        eventDate: new Date("2027-03-01T00:00:00.000Z"),
        eventLocation: "City Hall",
        guestCount: 40,
        packageTitle: "Birthday Basic",
        bookingAmount: new Prisma.Decimal("500.00"),
        currencyCode: "USD",
      },
    });
    await expect(
      prisma.booking.create({
        data: {
          shopId: shopA.id,
          customerId: customer.id,
          shopifyOrderDbId: order.id,
          shopifyLineItemId: "gid://shopify/LineItem/99",
          customerName: "Test User",
          customerEmail: "dup@example.com",
          customerPhone: "1234567890",
          eventType: "Birthday",
          eventDate: new Date("2027-03-01T00:00:00.000Z"),
          eventLocation: "City Hall",
          guestCount: 40,
          packageTitle: "Birthday Basic",
          bookingAmount: new Prisma.Decimal("500.00"),
          currencyCode: "USD",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    // Event.bookingId unique (1 booking -> at most 1 event)
    const event = await prisma.event.create({
      data: {
        shopId: shopA.id,
        customerId: customer.id,
        bookingId: booking.id,
        name: "Birthday Party",
        eventType: "Birthday",
        eventDate: new Date("2027-03-01T00:00:00.000Z"),
        eventLocation: "City Hall",
        guestCount: 40,
        sellingAmount: new Prisma.Decimal("500.00"),
        estimatedBudget: new Prisma.Decimal("200.00"),
        currencyCode: "USD",
      },
    });
    await expect(
      prisma.event.create({
        data: {
          shopId: shopA.id,
          customerId: customer.id,
          bookingId: booking.id,
          name: "Duplicate Conversion",
          eventType: "Birthday",
          eventDate: new Date("2027-03-01T00:00:00.000Z"),
          eventLocation: "City Hall",
          guestCount: 40,
          sellingAmount: new Prisma.Decimal("500.00"),
          estimatedBudget: new Prisma.Decimal("200.00"),
          currencyCode: "USD",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    // EventVendor (eventId, vendorId) unique
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shopA.id,
        vendorName: "DJ Max",
        businessName: "Max Audio",
        contactNumber: "9998887777",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("150.00"),
        currencyCode: "USD",
      },
    });
    await prisma.eventVendor.create({
      data: {
        shopId: shopA.id,
        eventId: event.id,
        vendorId: vendor.id,
        currencyCode: "USD",
      },
    });
    await expect(
      prisma.eventVendor.create({
        data: {
          shopId: shopA.id,
          eventId: event.id,
          vendorId: vendor.id,
          currencyCode: "USD",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    // ProcessedWebhook.webhookId unique
    await prisma.processedWebhook.create({
      data: {
        shopDomain: shopA.shopDomain,
        webhookId: "wh_unique_1",
        topic: "orders/create",
      },
    });
    await expect(
      prisma.processedWebhook.create({
        data: {
          shopDomain: shopA.shopDomain,
          webhookId: "wh_unique_1",
          topic: "orders/create",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("blocks deleting assigned Vendor (Restrict), cascades Event children, and preserves linked Booking", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "cascade.myshopify.com", currencyCode: "USD", ianaTimezone: "UTC" },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Cascade Tester", email: "cascade@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyLineItemId: "gid://shopify/LineItem/55",
        customerName: "Cascade Tester",
        customerEmail: "cascade@example.com",
        customerPhone: "555-1212",
        eventType: "Corporate",
        eventDate: new Date("2027-04-10T00:00:00.000Z"),
        eventLocation: "Tech Hub",
        guestCount: 80,
        packageTitle: "Corporate Day",
        bookingAmount: new Prisma.Decimal("2000.00"),
        currencyCode: "USD",
        status: "CONFIRMED",
      },
    });
    const event = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        bookingId: booking.id,
        name: "Tech Summit",
        eventType: "Corporate",
        eventDate: new Date("2027-04-10T00:00:00.000Z"),
        eventLocation: "Tech Hub",
        guestCount: 80,
        sellingAmount: new Prisma.Decimal("2000.00"),
        estimatedBudget: new Prisma.Decimal("1000.00"),
        currencyCode: "USD",
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        shopId: shop.id,
        vendorName: "Chef Joy",
        businessName: "Joy Catering",
        contactNumber: "555-3434",
        serviceCategory: "CATERER",
        charges: new Prisma.Decimal("800.00"),
        currencyCode: "USD",
      },
    });
    await prisma.eventVendor.create({
      data: { shopId: shop.id, eventId: event.id, vendorId: vendor.id, currencyCode: "USD" },
    });
    await prisma.task.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Finalize menu",
        dueDate: new Date("2027-04-01T00:00:00.000Z"),
      },
    });
    await prisma.expense.create({
      data: {
        shopId: shop.id,
        eventId: event.id,
        title: "Venue deposit",
        category: "VENUE",
        amount: new Prisma.Decimal("400.00"),
        currencyCode: "USD",
        expenseDate: new Date("2027-03-01T00:00:00.000Z"),
      },
    });

    // Deleting assigned Vendor is blocked by PostgreSQL RESTRICT (23001)
    await expect(prisma.vendor.delete({ where: { id: vendor.id } })).rejects.toThrow(
      /violates RESTRICT setting of foreign key constraint/i,
    );

    // Deleting Event cascades Task, Expense, EventVendor, but preserves Booking
    await prisma.event.delete({ where: { id: event.id } });

    expect(await prisma.eventVendor.count({ where: { eventId: event.id } })).toBe(0);
    expect(await prisma.task.count({ where: { eventId: event.id } })).toBe(0);
    expect(await prisma.expense.count({ where: { eventId: event.id } })).toBe(0);

    const remainingBooking = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(remainingBooking).not.toBeNull();
    expect(remainingBooking?.status).toBe("CONFIRMED");

    // Re-converting the booking into a new Event succeeds after old Event deletion
    const reconvertedEvent = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        bookingId: booking.id,
        name: "Tech Summit Re-created",
        eventType: booking.eventType,
        eventDate: booking.eventDate!,
        eventLocation: booking.eventLocation,
        guestCount: booking.guestCount,
        sellingAmount: booking.bookingAmount,
        estimatedBudget: new Prisma.Decimal("900.00"),
        currencyCode: "USD",
      },
    });
    expect(reconvertedEvent.bookingId).toBe(booking.id);

    await prisma.event.delete({ where: { id: reconvertedEvent.id } });

    // Now Vendor has no assignments, so it can be deleted
    await prisma.vendor.delete({ where: { id: vendor.id } });
    expect(await prisma.vendor.count({ where: { id: vendor.id } })).toBe(0);
  });
});
