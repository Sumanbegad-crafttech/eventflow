import type { HeadersFunction, LinksFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useNavigation, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import type {} from "@shopify/app-bridge-react";

import eventflowStylesUrl from "../styles/eventflow.css?url";
import { requireAuthenticatedShop } from "../models/shop.server";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: eventflowStylesUrl },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);

  // eslint-disable-next-line no-undef
  return {
    apiKey: process.env.SHOPIFY_API_KEY || "",
    shopName: shop.name,
  };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const isNavigating = navigation.state === "loading";

  return (
    <AppProvider apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app" {...({ rel: "home" } as Record<string, string>)}>
          Home
        </s-link>
        <s-link href="/app">Dashboard</s-link>
        <s-link href="/app/bookings">Bookings</s-link>
        <s-link href="/app/events">Events</s-link>
        <s-link href="/app/calendar">Calendar</s-link>
        <s-link href="/app/vendors">Vendors</s-link>
        <s-link href="/app/tasks">Tasks</s-link>
        <s-link href="/app/expenses">Expenses</s-link>
        <s-link href="/app/settings">Settings</s-link>
        <s-link href="/app/plans">Plans</s-link>
      </s-app-nav>
      <div className="ef-shell">
        {isNavigating ? (
          <div style={{ padding: "8px 16px 0" }} aria-busy="true" aria-live="polite">
            <div className="ef-skeleton" style={{ width: "100%", height: "4px" }} />
          </div>
        ) : null}
        <Outlet />
        <footer className="ef-app-footer ef-no-print">
          <span>EventFlow · Minimal scopes (read_orders, read_products)</span>
          <div className="ef-app-footer-links">
            <a href="/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
            <a href="/terms" target="_blank" rel="noopener noreferrer">
              Terms of Service
            </a>
            <a href="/support" target="_blank" rel="noopener noreferrer">
              Support
            </a>
          </div>
        </footer>
      </div>
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
