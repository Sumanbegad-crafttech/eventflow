import { Link } from "react-router";
import { formatMoney } from "../lib/format";
import { EmptyStateCard } from "./EmptyStateCard";

export interface MonthlyDatum {
  key: string;
  label: string;
  count: number;
  tooltip?: string;
  isCurrent?: boolean;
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
  href?: string;
  emphasize?: boolean;
}

export interface RankedDatum {
  key: string;
  label: string;
  sublabel?: string;
  count: number;
  href?: string;
}

export function MonthlyBarChart({
  title,
  subtitle,
  data,
  unitLabel = "total",
  emptyHeading = "No monthly data yet",
  emptySubheading = "Bookings from the past 6 months will appear here.",
  onOpenDetails,
  detailsLabel = "View history",
  detailsAriaLabel,
}: {
  title: string;
  subtitle?: string;
  data: MonthlyDatum[];
  unitLabel?: string;
  emptyHeading?: string;
  emptySubheading?: string;
  onOpenDetails?: () => void;
  detailsLabel?: string;
  detailsAriaLabel?: string;
}) {
  const maxVal = Math.max(...data.map((d) => d.count), 0);
  const total = data.reduce((acc, d) => acc + d.count, 0);
  const hasCurrentHighlight = data.some((d) => d.isCurrent);
  const barWidth = 30;
  const gap = data.length <= 4 ? 32 : 26;
  const chartWidth = Math.max(240, 28 + data.length * barWidth + Math.max(0, data.length - 1) * gap);

  const chartContent =
    total === 0 ? (
      <EmptyStateCard
        heading={emptyHeading}
        subheading={emptySubheading}
        tone="info"
      />
    ) : (
      <svg
        viewBox={`0 0 ${chartWidth} 162`}
        width="100%"
        height="162"
        role="img"
        aria-label={`${title}: ${data.map((d) => d.tooltip ?? `${d.label} ${d.count}`).join(", ")}`}
      >
        {data.map((item, idx) => {
          const x = 14 + idx * (barWidth + gap);
          const chartBottom = 118;
          const maxBarHeight = 86;
          const barHeight =
            item.count > 0 && maxVal > 0
              ? Math.max(8, Math.round((item.count / maxVal) * maxBarHeight))
              : 2;
          const y = chartBottom - barHeight;
          const barFill =
            item.count === 0
              ? "var(--ef-border-strong)"
              : item.isCurrent || !hasCurrentHighlight
                ? "var(--ef-accent)"
                : "var(--ef-accent-border)";
          const labelParts = item.label.split(" ");

          return (
            <g key={item.key}>
              <title>{item.tooltip ?? `${item.label}: ${item.count}`}</title>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={item.count > 0 ? "5" : "1"}
                fill={barFill}
              />
              <text
                x={x + barWidth / 2}
                y={item.count > 0 ? y - 6 : chartBottom - 8}
                textAnchor="middle"
                fontSize="11"
                fontWeight={item.isCurrent ? "700" : "600"}
                fill={item.isCurrent ? "var(--ef-indigo-deep)" : "var(--ef-text)"}
              >
                {item.count}
              </text>
              <text
                x={x + barWidth / 2}
                y="136"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={item.isCurrent ? "700" : "500"}
                fill={item.isCurrent ? "var(--ef-indigo-deep)" : "var(--ef-text-subdued)"}
              >
                {labelParts.length >= 2 ? (
                  <>
                    <tspan x={x + barWidth / 2} dy="0">
                      {labelParts[0]}
                    </tspan>
                    <tspan x={x + barWidth / 2} dy="12" fontSize="9.5">
                      {labelParts.slice(1).join(" ")}
                    </tspan>
                  </>
                ) : (
                  item.label
                )}
              </text>
            </g>
          );
        })}
      </svg>
    );

  return (
    <div className="ef-chart-card">
      <div className="ef-chart-card-head">
        <div className="ef-chart-title-row">
          <h3 className="ef-section-title">{title}</h3>
          <div className="ef-chart-title-meta">
            <span className="ef-kpi-sub ef-tabular">
              {total} {unitLabel}
            </span>
            {onOpenDetails ? (
              <button
                type="button"
                className="ef-chart-action-link"
                onClick={onOpenDetails}
              >
                {detailsLabel}
              </button>
            ) : null}
          </div>
        </div>
        {subtitle ? <p className="ef-section-subtitle">{subtitle}</p> : null}
      </div>

      <div className="ef-chart-card-body">
        {onOpenDetails ? (
          <button
            type="button"
            className="ef-chart-card-trigger"
            onClick={onOpenDetails}
            aria-label={detailsAriaLabel ?? `${title} — ${detailsLabel}`}
          >
            {chartContent}
          </button>
        ) : (
          chartContent
        )}
      </div>
    </div>
  );
}

export function CategoryBreakdownChart({
  title,
  subtitle,
  data,
  currencyCode,
}: {
  title: string;
  subtitle?: string;
  data: CategoryDatum[];
  currencyCode: string | null | undefined;
}) {
  const total = data.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className="ef-chart-card">
      <div className="ef-chart-card-head">
        <div className="ef-chart-title-row">
          <h3 className="ef-section-title">{title}</h3>
          <span className="ef-kpi-sub ef-tabular">{formatMoney(total, currencyCode)}</span>
        </div>
        {subtitle ? <p className="ef-section-subtitle">{subtitle}</p> : null}
      </div>

      <div className="ef-chart-card-body">
        {total <= 0 || data.length === 0 ? (
          <EmptyStateCard
            heading="No expenses recorded"
            subheading="Recorded event expenses will break down by category here."
            tone="accent"
          />
        ) : (
          <div className="ef-chart-bars">
            {data.map((item) => {
              const pct = Math.max(4, Math.round((item.amount / total) * 100));
              const fillColor =
                item.tone === "neutral" ? "var(--ef-neutral)" : "var(--ef-accent)";
              return (
                <div key={item.key}>
                  <div className="ef-progress-header ef-chart-progress-header">
                    <span>{item.label}</span>
                    <span className="ef-tabular ef-chart-row-count">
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
      </div>
    </div>
  );
}

export function StatusBreakdownChart({
  title,
  subtitle,
  data,
  unitLabel = "event(s)",
  emptyHeading = "No events yet",
  emptySubheading = "Create or convert a booking to track event statuses here.",
}: {
  title: string;
  subtitle?: string;
  data: StatusDatum[];
  unitLabel?: string;
  emptyHeading?: string;
  emptySubheading?: string;
}) {
  const total = data.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="ef-chart-card">
      <div className="ef-chart-card-head">
        <div className="ef-chart-title-row">
          <h3 className="ef-section-title">{title}</h3>
          <span className="ef-kpi-sub ef-tabular">
            {total} {unitLabel}
          </span>
        </div>
        {subtitle ? <p className="ef-section-subtitle">{subtitle}</p> : null}
      </div>

      <div className="ef-chart-card-body">
        {total === 0 ? (
          <EmptyStateCard
            heading={emptyHeading}
            subheading={emptySubheading}
            tone="accent"
          />
        ) : (
          <div className="ef-chart-status-body">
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
                      flex: `${d.count} 1 0%`,
                      minWidth: "4px",
                      height: "100%",
                      background: d.colorVar,
                      borderRadius: "4px",
                    }}
                    title={`${d.label}: ${d.count}`}
                  />
                ))}
            </div>
            <div className="ef-chart-stat-pills">
              {data.map((d) => {
                const pillBody = (
                  <>
                    <span
                      aria-hidden="true"
                      style={{
                        width: "10px",
                        height: "10px",
                        borderRadius: "50%",
                        background: d.colorVar,
                        display: "inline-block",
                        flexShrink: 0,
                      }}
                    />
                    <span>{d.label}:</span>
                    <strong className="ef-tabular">{d.count}</strong>
                  </>
                );
                const emphasisClass = d.emphasize ? " ef-chart-stat-link--critical" : "";
                return d.href ? (
                  <Link key={d.key} to={d.href} className={`ef-chart-stat-link${emphasisClass}`}>
                    {pillBody}
                  </Link>
                ) : (
                  <span key={d.key} className={`ef-chart-stat-pill${emphasisClass}`}>
                    {pillBody}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function RankedBarChart({
  title,
  subtitle,
  data,
  unitSingular = "event",
  unitPlural = "events",
  emptyHeading = "No vendor assignments yet",
  emptySubheading = "Assign vendors to events to see your most active partners here.",
}: {
  title: string;
  subtitle?: string;
  data: RankedDatum[];
  unitSingular?: string;
  unitPlural?: string;
  emptyHeading?: string;
  emptySubheading?: string;
}) {
  const maxVal = Math.max(...data.map((d) => d.count), 0);

  return (
    <div className="ef-chart-card">
      <div className="ef-chart-card-head">
        <div className="ef-chart-title-row">
          <h3 className="ef-section-title">{title}</h3>
          <span className="ef-kpi-sub ef-tabular">Top {data.length}</span>
        </div>
        {subtitle ? <p className="ef-section-subtitle">{subtitle}</p> : null}
      </div>

      <div className="ef-chart-card-body">
        {data.length === 0 ? (
          <EmptyStateCard
            heading={emptyHeading}
            subheading={emptySubheading}
            tone="accent"
          />
        ) : (
          <div className="ef-chart-bars">
            {data.map((item) => {
              const pct = maxVal > 0 ? Math.max(8, Math.round((item.count / maxVal) * 100)) : 8;
              const labelNode = (
                <span className="ef-chart-vendor-label">
                  {item.label}
                  {item.sublabel ? (
                    <span className="ef-muted"> · {item.sublabel}</span>
                  ) : null}
                </span>
              );
              return (
                <div key={item.key}>
                  <div className="ef-progress-header ef-chart-progress-header">
                    {item.href ? (
                      <Link to={item.href} className="ef-inline-link ef-chart-vendor-link">
                        {labelNode}
                      </Link>
                    ) : (
                      labelNode
                    )}
                    <span className="ef-tabular ef-chart-row-count">
                      {item.count} {item.count === 1 ? unitSingular : unitPlural}
                    </span>
                  </div>
                  <div className="ef-progress-track">
                    <div
                      className="ef-progress-fill ef-progress-fill--accent"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
