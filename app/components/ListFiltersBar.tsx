import type { ReactNode } from "react";
import { useEffect, useState } from "react";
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
  const [query, setQuery] = useState(searchValue);

  useEffect(() => {
    setQuery(searchValue);
  }, [searchValue]);

  return (
    <Form method="get" action={action}>
      <input type="hidden" name={searchName} value={query} />
      <s-stack direction="inline" gap="base" alignItems="end">
        <s-search-field
          label={searchLabel}
          placeholder={searchPlaceholder}
          autocomplete="off"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value ?? "")}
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
