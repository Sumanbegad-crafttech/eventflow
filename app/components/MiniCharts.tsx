import { formatMoney } from "../lib/format";
import { EmptyStateCard } from "./EmptyStateCard";

export interface MonthlyDatum {
  key: string;
  label: string;
  count: number;
}

export interface CategoryDatum {
  key: string;
  label: string;
  amount: number;
  tone: "accent" | "warm" | "success" | "info" | "warning" | "neutral";
}

export interface StatusDatum {
  key: string;
  label: string;
  count: number;
  colorVar: string;
}

export function MonthlyBarChart({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: MonthlyDatum[];
}) {
  const maxVal = Math.max(...data.map((d) => d.count), 0);
  const total = data.reduce((acc, d) => acc + d.count, 0);

  return (
    <div className="ef-chart-card ef-card--bookings">
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" justifyContent="space-between" alignItems="baseline">
          <s-heading>{title}</s-heading>
          <span className="ef-kpi-sub ef-tabular">{total} total</span>
        </s-stack>
        {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}

        {total === 0 ? (
          <EmptyStateCard
            heading="No monthly data yet"
            subheading="Bookings from the past 6 months will appear here."
            tone="info"
          />
        ) : (
          <svg
            viewBox="0 0 320 150"
            width="100%"
            height="150"
            role="img"
            aria-label={`${title}: ${data.map((d) => `${d.label} ${d.count}`).join(", ")}`}
          >
            {data.map((item, idx) => {
              const barWidth = 30;
              const gap = 22;
              const x = 14 + idx * (barWidth + gap);
              const chartBottom = 118;
              const maxBarHeight = 86;
              const barHeight =
                maxVal > 0 ? Math.max(item.count > 0 ? 8 : 2, Math.round((item.count / maxVal) * maxBarHeight)) : 2;
              const y = chartBottom - barHeight;

              return (
                <g key={item.key}>
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx="5"
                    fill={item.count > 0 ? "var(--ef-accent)" : "var(--ef-border)"}
                  />
                  <text
                    x={x + barWidth / 2}
                    y={y - 6}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="600"
                    fill="var(--ef-text)"
                  >
                    {item.count}
                  </text>
                  <text
                    x={x + barWidth / 2}
                    y="138"
                    textAnchor="middle"
                    fontSize="10.5"
                    fill="var(--ef-text-subdued)"
                  >
                    {item.label}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </s-stack>
    </div>
  );
}

export function CategoryBreakdownChart({
  title,
  subtitle,
  data,
  currencyCode,
  topic = "expenses",
}: {
  title: string;
  subtitle?: string;
  data: CategoryDatum[];
  currencyCode: string | null | undefined;
  topic?: "bookings" | "events" | "vendors" | "tasks" | "expenses" | "profit" | "customer" | "neutral";
}) {
  const total = data.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className={`ef-chart-card ef-card--${topic}`}>
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" justifyContent="space-between" alignItems="baseline">
          <s-heading>{title}</s-heading>
          <span className="ef-kpi-sub ef-tabular">{formatMoney(total, currencyCode)}</span>
        </s-stack>
        {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}

        {total <= 0 || data.length === 0 ? (
          <EmptyStateCard
            heading="No expenses recorded"
            subheading="Recorded event expenses will break down by category here."
            tone="warning"
          />
        ) : (
          <div className="ef-chart-bars">
            {data.map((item) => {
              const pct = Math.max(4, Math.round((item.amount / total) * 100));
              const fillColor =
                item.tone === "warm"
                  ? "var(--ef-warm)"
                  : item.tone === "success"
                    ? "var(--ef-success)"
                    : item.tone === "info"
                      ? "var(--ef-info)"
                      : item.tone === "warning"
                        ? "var(--ef-warning)"
                        : item.tone === "neutral"
                          ? "var(--ef-neutral)"
                          : "var(--ef-accent)";
              return (
                <div key={item.key}>
                  <div className="ef-progress-header">
                    <span>{item.label}</span>
                    <span className="ef-tabular">
                      {formatMoney(item.amount, currencyCode)} ({pct}%)
                    </span>
                  </div>
                  <div className="ef-progress-track">
                    <div
                      className="ef-progress-fill"
                      style={{ width: `${pct}%`, background: fillColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </s-stack>
    </div>
  );
}

export function StatusBreakdownChart({
  title,
  subtitle,
  data,
}: {
  title: string;
  subtitle?: string;
  data: StatusDatum[];
}) {
  const total = data.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="ef-chart-card ef-card--events">
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" justifyContent="space-between" alignItems="baseline">
          <s-heading>{title}</s-heading>
          <span className="ef-kpi-sub ef-tabular">{total} event(s)</span>
        </s-stack>
        {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}

        {total === 0 ? (
          <EmptyStateCard
            heading="No events yet"
            subheading="Create or convert a booking to track event statuses here."
            tone="accent"
          />
        ) : (
          <s-stack direction="block" gap="base">
            <div
              className="ef-progress-track"
              style={{ height: "14px", display: "flex", gap: "2px", background: "transparent" }}
              role="img"
              aria-label={`${title}: ${data.map((d) => `${d.label} ${d.count}`).join(", ")}`}
            >
              {data
                .filter((d) => d.count > 0)
                .map((d) => (
                  <div
                    key={d.key}
                    style={{
                      width: `${Math.max(6, (d.count / total) * 100)}%`,
                      height: "100%",
                      background: d.colorVar,
                      borderRadius: "4px",
                    }}
                    title={`${d.label}: ${d.count}`}
                  />
                ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
              {data.map((d) => (
                <span
                  key={d.key}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "0.8125rem",
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: "10px",
                      height: "10px",
                      borderRadius: "50%",
                      background: d.colorVar,
                      display: "inline-block",
                    }}
                  />
                  <span>{d.label}:</span>
                  <strong className="ef-tabular">{d.count}</strong>
                </span>
              ))}
            </div>
          </s-stack>
        )}
      </s-stack>
    </div>
  );
}
