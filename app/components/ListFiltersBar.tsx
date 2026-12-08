import type { ReactNode } from "react";
import { Form } from "react-router";

interface ListFiltersBarProps {
  action?: string;
  searchName?: string;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchValue?: string;
  clearHref: string;
  hasActiveFilters?: boolean;
  children?: ReactNode;
}

export function ListFiltersBar({
  action,
  searchName = "q",
  searchLabel = "Search",
  searchPlaceholder = "Search...",
  searchValue = "",
  clearHref,
  hasActiveFilters = false,
  children,
}: ListFiltersBarProps) {
  return (
    <Form method="get" action={action}>
      <s-stack direction="inline" gap="base" alignItems="end">
        <s-search-field
          name={searchName}
          label={searchLabel}
          placeholder={searchPlaceholder}
          defaultValue={searchValue}
        />
        {children}
        <s-button type="submit" variant="secondary">
          Apply Filters
        </s-button>
        {hasActiveFilters ? (
          <s-button href={clearHref} variant="tertiary">
            Clear
          </s-button>
        ) : null}
      </s-stack>
    </Form>
  );
}
