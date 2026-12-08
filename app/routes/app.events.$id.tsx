import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { calculateEventFinancials } from "../lib/finance.server";
import { formatMoney, getShopTodayStartUtc } from "../lib/format";
import {
  EventStatusBadge,
  ExpenseCategoryBadge,
  OverdueBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
  VendorCategoryBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { SummaryCard } from "../components/SummaryCard";
import { EmptyStateCard } from "../components/EmptyStateCard";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const event = await prisma.event.findFirst({
    where: { id: eventId, shopId: shop.id },
    include: {
      customer: true,
      booking: { select: { id: true, status: true } },
      eventVendors: {
        include: { vendor: true },
        orderBy: { createdAt: "asc" },
      },
      tasks: {
        orderBy: { dueDate: "asc" },
      },
      expenses: {
        orderBy: { expenseDate: "desc" },
      },
    },
  });

  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  const todayStart = getShopTodayStartUtc(shop.ianaTimezone);
  const financials = calculateEventFinancials({
    sellingAmount: event.sellingAmount,
    estimatedBudget: event.estimatedBudget,
    expenseAmounts: event.expenses.map((ex) => ex.amount),
    agreedVendorCharges: event.eventVendors.map((ev) => ev.agreedCharge ?? ev.vendor.charges),
  });

  return {
    shop,
    event: {
      id: event.id,
      name: event.name,
      eventType: event.eventType,
      eventDate: event.eventDate.toISOString(),
      eventLocation: event.eventLocation,
      guestCount: event.guestCount,
      packageTitle: event.packageTitle,
      status: event.status,
      notes: event.notes,
      currencyCode: event.currencyCode,
      bookingId: event.booking?.id ?? null,
      customer: {
        id: event.customer.id,
        fullName: event.customer.fullName,
        email: event.customer.email,
        phone: event.customer.phone,
        notes: event.customer.notes,
      },
      assignedVendors: event.eventVendors.map((ev) => ({
        id: ev.id,
        vendorId: ev.vendorId,
        vendorName: ev.vendor.vendorName,
        businessName: ev.vendor.businessName,
        serviceCategory: ev.vendor.serviceCategory,
        agreedCharge: (ev.agreedCharge ?? ev.vendor.charges).toFixed(2),
        currencyCode: ev.currencyCode,
        notes: ev.notes,
      })),
      tasks: event.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.dueDate.toISOString(),
        priority: t.priority,
        status: t.status,
        isOverdue: t.status !== "COMPLETED" && t.dueDate < todayStart,
      })),
      expenses: event.expenses.map((ex) => ({
        id: ex.id,
        title: ex.title,
        category: ex.category,
        amount: ex.amount.toFixed(2),
        currencyCode: ex.currencyCode,
        expenseDate: ex.expenseDate.toISOString(),
      })),
      financials,
    },
  };
};

export default function EventDetailPage() {
  const { shop, event } = useLoaderData<typeof loader>();
  const { financials } = event;

  return (
    <s-page heading={event.name} inlineSize="large">
      <s-button slot="primary-action" variant="primary" href={`/app/events/${event.id}/edit`}>
        Edit Event
      </s-button>
      <s-button slot="secondary-actions" href="/app/events">
        Back to Events
      </s-button>

      <s-section heading="Financial Summary">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
          <SummaryCard
            label="Selling Amount (Revenue)"
            value={formatMoney(financials.sellingAmount, event.currencyCode)}
          />
          <SummaryCard
            label="Estimated Budget"
            value={formatMoney(financials.estimatedBudget, event.currencyCode)}
          />
          <SummaryCard
            label="Actual Expenses"
            value={formatMoney(financials.actualExpenses, event.currencyCode)}
            subtitle="Sum of recorded expenses"
          />
          <SummaryCard
            label="Estimated Profit"
            value={formatMoney(financials.estimatedProfit, event.currencyCode)}
            subtitle="Selling − Estimated Budget"
          />
          <SummaryCard
            label="Actual Profit"
            value={formatMoney(financials.actualProfit, event.currencyCode)}
            subtitle="Selling − Actual Expenses"
          />
          <SummaryCard
            label="Agreed Vendor Charges"
            value={formatMoney(financials.agreedVendorCharges, event.currencyCode)}
            subtitle="Reference total (not auto-expensed)"
          />
        </s-grid>
      </s-section>

      <s-section heading="Event Information">
        <s-stack direction="block" gap="small-200">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-text>Status:</s-text>
            <EventStatusBadge status={event.status} />
          </s-stack>
          <s-paragraph>
            <s-text>Event Type: </s-text>
            {event.eventType}
          </s-paragraph>
          <s-paragraph>
            <s-text>Event Date: </s-text>
            <DateDisplay value={event.eventDate} ianaTimezone={shop.ianaTimezone} />
          </s-paragraph>
          <s-paragraph>
            <s-text>Location: </s-text>
            {event.eventLocation}
          </s-paragraph>
          <s-paragraph>
            <s-text>Guest Count: </s-text>
            {event.guestCount}
          </s-paragraph>
          <s-paragraph>
            <s-text>Package: </s-text>
            {event.packageTitle || "Custom / Manual"}
          </s-paragraph>
          {event.bookingId ? (
            <s-paragraph>
              <s-text>Source Booking: </s-text>
              <s-link href={`/app/bookings/${event.bookingId}`}>View Booking</s-link>
            </s-paragraph>
          ) : null}
          {event.notes ? (
            <s-paragraph>
              <s-text>Notes: </s-text>
              {event.notes}
            </s-paragraph>
          ) : null}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Customer Information">
        <s-stack direction="block" gap="small-100">
          <s-text>{event.customer.fullName}</s-text>
          <s-text color="subdued">{event.customer.email || "No email"}</s-text>
          <s-text color="subdued">{event.customer.phone || "No phone"}</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Assigned Vendors">
        {event.assignedVendors.length === 0 ? (
          <EmptyStateCard
            heading="No vendors assigned"
            subheading="Assign vendors from your vendor directory once Phase 4 actions are enabled."
            actionLabel="View Vendors"
            actionHref="/app/vendors"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Vendor</s-table-header>
              <s-table-header>Business</s-table-header>
              <s-table-header>Category</s-table-header>
              <s-table-header>Agreed Charge</s-table-header>
              <s-table-header>Notes</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {event.assignedVendors.map((v) => (
                <s-table-row key={v.id}>
                  <s-table-cell>{v.vendorName}</s-table-cell>
                  <s-table-cell>{v.businessName}</s-table-cell>
                  <s-table-cell>
                    <VendorCategoryBadge category={v.serviceCategory} />
                  </s-table-cell>
                  <s-table-cell>
                    <MoneyDisplay amount={v.agreedCharge} currencyCode={v.currencyCode} />
                  </s-table-cell>
                  <s-table-cell>{v.notes || "—"}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Event Tasks">
        {event.tasks.length === 0 ? (
          <EmptyStateCard
            heading="No tasks for this event"
            subheading="Track event deadlines and milestones here."
            actionLabel="Go to Tasks"
            actionHref="/app/tasks"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Task</s-table-header>
              <s-table-header>Due Date</s-table-header>
              <s-table-header>Priority</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {event.tasks.map((t) => (
                <s-table-row key={t.id}>
                  <s-table-cell>{t.title}</s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-100" alignItems="center">
                      <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                      {t.isOverdue ? <OverdueBadge /> : null}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <TaskPriorityBadge priority={t.priority} />
                  </s-table-cell>
                  <s-table-cell>
                    <TaskStatusBadge status={t.status} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Event Expenses">
        {event.expenses.length === 0 ? (
          <EmptyStateCard
            heading="No expenses recorded"
            subheading="Record event costs to calculate actual profit."
            actionLabel="Go to Expenses"
            actionHref="/app/expenses"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Expense</s-table-header>
              <s-table-header>Category</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Amount</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {event.expenses.map((ex) => (
                <s-table-row key={ex.id}>
                  <s-table-cell>{ex.title}</s-table-cell>
                  <s-table-cell>
                    <ExpenseCategoryBadge category={ex.category} />
                  </s-table-cell>
                  <s-table-cell>
                    <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                  </s-table-cell>
                  <s-table-cell>
                    <MoneyDisplay amount={ex.amount} currencyCode={ex.currencyCode} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
