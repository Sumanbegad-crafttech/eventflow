import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Form, useSubmit } from "react-router";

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
  const formRef = useRef<HTMLFormElement | null>(null);
  const searchRef = useRef<(HTMLElement & { value?: string }) | null>(null);
  const submit = useSubmit();
  const submitRef = useRef(submit);
  submitRef.current = submit;

  useEffect(() => {
    setQuery(searchValue);
  }, [searchValue]);

  const syncQueryRef = useRef<() => HTMLFormElement | null>(() => null);
  syncQueryRef.current = () => {
    const el = searchRef.current;
    const form = formRef.current;
    if (!el || !form) return null;
    const innerInput = el.querySelector("input");
    const latestQuery = innerInput?.value ?? el.value ?? "";
    setQuery(latestQuery);
    const hidden = form.querySelector<HTMLInputElement>(`input[name="${searchName}"]`);
    if (hidden) {
      hidden.value = latestQuery;
    }
    return form;
  };

  useEffect(() => {
    const el = searchRef.current;
    if (!el) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      event.preventDefault();

      const form = syncQueryRef.current();
      if (!form) return;
      submitRef.current(form);
    };

    el.addEventListener("keydown", handleKeyDown);
    return () => {
      el.removeEventListener("keydown", handleKeyDown);
    };
  }, [searchName]);

  return (
    <Form
      ref={formRef}
      method="get"
      action={action}
      onSubmit={() => {
        syncQueryRef.current();
      }}
    >
      <input type="hidden" name={searchName} value={query} />
      <s-stack direction="inline" gap="base" alignItems="end">
        <s-search-field
          ref={searchRef as never}
          label={searchLabel}
          placeholder={searchPlaceholder}
          autocomplete="off"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value ?? "")}
          onChange={(e) => setQuery(e.currentTarget.value ?? "")}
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
