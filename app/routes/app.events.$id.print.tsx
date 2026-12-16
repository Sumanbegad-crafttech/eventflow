import { useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useParams, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import { sortTasksPendingFirst } from "../models/list-queries.server";
import { LockedFeatureCard } from "../components/PlanLock";
import {
  isShopifyAuthBounceError,
  RouteErrorState,
} from "../components/RouteErrorState";
import {
  EVENT_STATUS_LABELS,
  formatDate,
  formatStartTime,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  VENDOR_CATEGORY_LABELS,
} from "../lib/format";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  if (!planContext.features.printableSummary) {
    const ownedEvent = await prisma.event.findFirst({
      where: { id: eventId, shopId: shop.id },
      select: { id: true, name: true },
    });
    if (!ownedEvent) {
      throw new Response("Event not found", { status: 404 });
    }
    return {
      locked: true as const,
      planContext,
      shopName: shop.name || shop.shopDomain,
      ianaTimezone: shop.ianaTimezone,
      eventId: ownedEvent.id,
      eventName: ownedEvent.name,
      event: null,
    };
  }

  // Strictly exclude all money, budget, payment, and profit fields from Printable Summary.
  const event = await prisma.event.findFirst({
    where: { id: eventId, shopId: shop.id },
    select: {
      id: true,
      name: true,
      eventType: true,
      eventDate: true,
      startTime: true,
      eventLocation: true,
      guestCount: true,
      packageTitle: true,
      status: true,
      notes: true,
      customer: {
        select: {
          fullName: true,
          email: true,
          phone: true,
        },
      },
      eventVendors: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          notes: true,
          vendor: {
            select: {
              vendorName: true,
              businessName: true,
              serviceCategory: true,
              contactNumber: true,
              email: true,
            },
          },
        },
      },
      tasks: {
        orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          title: true,
          description: true,
          dueDate: true,
          priority: true,
          status: true,
        },
      },
    },
  });

  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  return {
    locked: false as const,
    planContext,
    shopName: shop.name || shop.shopDomain,
    ianaTimezone: shop.ianaTimezone,
    eventId: event.id,
    eventName: event.name,
    event: {
      id: event.id,
      name: event.name,
      eventType: event.eventType,
      eventDateFormatted: formatDate(event.eventDate, shop.ianaTimezone),
      startTimeFormatted: formatStartTime(event.startTime, shop.ianaTimezone),
      eventLocation: event.eventLocation,
      guestCount: event.guestCount,
      packageTitle: event.packageTitle,
      statusLabel: EVENT_STATUS_LABELS[event.status] ?? event.status,
      notes: event.notes ?? "",
      customer: event.customer,
      assignedVendors: event.eventVendors.map((ev) => ({
        id: ev.id,
        vendorName: ev.vendor.vendorName,
        businessName: ev.vendor.businessName,
        categoryLabel:
          VENDOR_CATEGORY_LABELS[ev.vendor.serviceCategory] ?? ev.vendor.serviceCategory,
        contactNumber: ev.vendor.contactNumber,
        email: ev.vendor.email ?? "",
        notes: ev.notes ?? "",
      })),
      tasks: sortTasksPendingFirst(event.tasks).map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description ?? "",
        dueDateFormatted: t.dueDate ? formatDate(t.dueDate, shop.ianaTimezone) : "No due date",
        priorityLabel: TASK_PRIORITY_LABELS[t.priority] ?? t.priority,
        statusLabel: TASK_STATUS_LABELS[t.status] ?? t.status,
        completed: t.status === "COMPLETED",
      })),
    },
  };
};

export default function EventPrintSummaryPage() {
  const { locked, shopName, eventId, eventName, event } =
    useLoaderData<typeof loader>();
  const [printNote, setPrintNote] = useState<string | null>(null);

  if (locked || !event) {
    return (
      <div className="ef-print-page">
        <section className="ef-card" style={{ maxWidth: "640px", margin: "24px auto" }}>
          <s-stack direction="block" gap="base">
            <LockedFeatureCard
              title="Printable event summary"
              description={`Upgrade to Pro to print clean staff and vendor run sheets for ${eventName}.`}
              requiredPlan="Pro"
            />
            <div>
              <s-button variant="secondary" href={`/app/events/${eventId}`}>
                Back to Event
              </s-button>
            </div>
          </s-stack>
        </section>
      </div>
    );
  }

  const handlePrint = () => {
    try {
      window.print();
      setPrintNote(
        "If the browser print dialog did not open inside the Shopify Admin frame, press Ctrl+P (Cmd+P on Mac) or use Open in new tab.",
      );
    } catch {
      setPrintNote(
        "Printing is restricted inside this embedded frame. Use Open in new tab or Ctrl+P.",
      );
    }
  };

  return (
    <div className="ef-print-page">
      <div className="ef-print-toolbar ef-no-print">
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
          <s-button variant="primary" icon="print" onClick={handlePrint}>
            Print Summary
          </s-button>
          <s-button variant="secondary" href={`/app/events/${event.id}`}>
            Back to Event
          </s-button>
          <s-button
            variant="tertiary"
            href={`/app/events/${event.id}/print`}
            target="_blank"
          >
            Open in new tab
          </s-button>
        </div>
        {printNote ? <p className="ef-print-tip">{printNote}</p> : null}
      </div>

      <article className="ef-print-sheet">
        <header className="ef-print-header">
          <div>
            <p className="ef-print-kicker">{shopName} · Event Run Sheet</p>
            <h1 className="ef-print-title">{event.name}</h1>
          </div>
          <div className="ef-print-badges">
            <span className="ef-print-pill">{event.eventType}</span>
            <span className="ef-print-pill">{event.statusLabel}</span>
          </div>
        </header>

        <section className="ef-print-section">
          <h2 className="ef-print-heading">Event Details</h2>
          <dl className="ef-print-meta-grid">
            <div>
              <dt>Date</dt>
              <dd>{event.eventDateFormatted}</dd>
            </div>
            <div>
              <dt>Start Time</dt>
              <dd>{event.startTimeFormatted || "Not set"}</dd>
            </div>
            <div>
              <dt>Venue / Location</dt>
              <dd>{event.eventLocation || "TBD"}</dd>
            </div>
            <div>
              <dt>Guests</dt>
              <dd>{event.guestCount}</dd>
            </div>
            <div>
              <dt>Package</dt>
              <dd>{event.packageTitle || "Custom / Manual"}</dd>
            </div>
          </dl>
        </section>

        <section className="ef-print-section">
          <h2 className="ef-print-heading">Customer Contact</h2>
          <dl className="ef-print-meta-grid">
            <div>
              <dt>Name</dt>
              <dd>{event.customer.fullName}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{event.customer.phone || "Not provided"}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{event.customer.email || "Not provided"}</dd>
            </div>
          </dl>
        </section>

        <section className="ef-print-section">
          <h2 className="ef-print-heading">
            Assigned Vendors ({event.assignedVendors.length})
          </h2>
          {event.assignedVendors.length === 0 ? (
            <p className="ef-print-empty">No vendors assigned yet.</p>
          ) : (
            <table className="ef-print-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Vendor &amp; Business</th>
                  <th>Category</th>
                  <th>Contact</th>
                  <th>Notes / Role</th>
                </tr>
              </thead>
              <tbody>
                {event.assignedVendors.map((v, idx) => (
                  <tr key={v.id}>
                    <td>{idx + 1}</td>
                    <td>
                      <strong>{v.vendorName}</strong>
                      {v.businessName ? <div>{v.businessName}</div> : null}
                    </td>
                    <td>{v.categoryLabel}</td>
                    <td>
                      <div>{v.contactNumber}</div>
                      {v.email ? <div>{v.email}</div> : null}
                    </td>
                    <td>{v.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="ef-print-section">
          <h2 className="ef-print-heading">Tasks Checklist ({event.tasks.length})</h2>
          {event.tasks.length === 0 ? (
            <p className="ef-print-empty">No tasks added for this event.</p>
          ) : (
            <table className="ef-print-table">
              <thead>
                <tr>
                  <th>Done</th>
                  <th>Task</th>
                  <th>Due Date</th>
                  <th>Priority</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {event.tasks.map((t) => (
                  <tr key={t.id}>
                    <td>{t.completed ? "[x]" : "[ ]"}</td>
                    <td>
                      <strong>{t.title}</strong>
                      {t.description ? <div>{t.description}</div> : null}
                    </td>
                    <td>{t.dueDateFormatted}</td>
                    <td>{t.priorityLabel}</td>
                    <td>{t.statusLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="ef-print-section">
          <h2 className="ef-print-heading">Notes</h2>
          <div className="ef-print-notes">
            {event.notes ? event.notes : "No special notes."}
          </div>
        </section>
      </article>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const params = useParams();
  if (isShopifyAuthBounceError(error)) {
    return boundary.error(error);
  }
  const eventId = params.id;
  return (
    <RouteErrorState
      error={error}
      backHref={eventId ? `/app/events/${eventId}` : "/app/events"}
      backLabel={eventId ? "Back to Event" : "Back to Events"}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
