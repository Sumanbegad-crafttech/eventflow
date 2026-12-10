import type { ReactNode } from "react";
import { Children, createContext, isValidElement, useContext, useEffect, useRef, useState } from "react";
import { Form, useSubmit } from "react-router";
import {
  isValidIsoDateOrEmpty,
  resolveSelectOptionValue,
  serializeFormEntries,
  shouldAutoSubmitDateChange,
  shouldAutoSubmitSelectChange,
} from "../lib/filter-controls";

interface ListFiltersContextValue {
  onSelectChange: (
    name: string,
    nextValue: string,
    committedValue: string,
    setter: (value: string) => void,
  ) => void;
  onDateChange: (
    name: string,
    nextValue: string,
    committedValue: string,
    setter: (value: string) => void,
  ) => void;
}

const ListFiltersContext = createContext<ListFiltersContextValue | null>(null);

export function useListFiltersBar(): ListFiltersContextValue {
  const ctx = useContext(ListFiltersContext);
  if (!ctx) {
    throw new Error("useListFiltersBar must be used inside <ListFiltersBar>");
  }
  return ctx;
}

export function FilterSelectField({
  name,
  label,
  value,
  committedValue,
  onValueChange,
  children,
}: {
  name: string;
  label: string;
  value: string;
  committedValue: string;
  onValueChange: (val: string) => void;
  children: ReactNode;
}) {
  const { onSelectChange } = useListFiltersBar();
  const selectRef = useRef<(HTMLElement & { value?: string }) | null>(null);

  useEffect(() => {
    const el = selectRef.current;
    if (el && el.value !== value) {
      el.value = value;
    }
  }, [value]);

  const optionEntries = Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ value?: string; children?: ReactNode }>(child)) return [];
    const optVal = child.props.value !== undefined ? String(child.props.value) : null;
    const rawChildren = child.props.children;
    const optLabel =
      typeof rawChildren === "string" || typeof rawChildren === "number"
        ? String(rawChildren)
        : Array.isArray(rawChildren)
          ? rawChildren
              .map((part) => (typeof part === "string" || typeof part === "number" ? String(part) : ""))
              .join("")
          : "";
    return [{ value: optVal, label: optLabel }];
  });

  return (
    <>
      <input type="hidden" name={name} value={value} />
      <s-select
        ref={selectRef as never}
        id={`ef-filter-${name}`}
        label={label}
        value={value}
        onChange={(e) => {
          const raw = e.currentTarget.value ?? "";
          const normalized = resolveSelectOptionValue(raw, optionEntries);
          onSelectChange(name, normalized, committedValue, onValueChange);
        }}
      >
        {children}
      </s-select>
    </>
  );
}

export function FilterDateField({
  name,
  label,
  value,
  committedValue,
  onValueChange,
}: {
  name: string;
  label: string;
  value: string;
  committedValue: string;
  onValueChange: (val: string) => void;
}) {
  const { onDateChange } = useListFiltersBar();
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <s-date-field
        id={`ef-filter-${name}`}
        label={label}
        value={value}
        onInput={(e) => onValueChange(e.currentTarget.value ?? "")}
        onChange={(e) =>
          onDateChange(name, e.currentTarget.value ?? "", committedValue, onValueChange)
        }
      />
    </>
  );
}

export function FilterTextField({
  name,
  label,
  placeholder,
  value,
  onValueChange,
}: {
  name: string;
  label: string;
  placeholder?: string;
  value: string;
  onValueChange: (val: string) => void;
}) {
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <s-text-field
        id={`ef-filter-${name}`}
        label={label}
        autocomplete="off"
        placeholder={placeholder}
        value={value}
        onInput={(e) => onValueChange(e.currentTarget.value ?? "")}
        onChange={(e) => onValueChange(e.currentTarget.value ?? "")}
      />
    </>
  );
}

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

function readInputDomValue(el: Element): string {
  const withValue = el as Element & { value?: string };
  const inner = el.querySelector<HTMLInputElement>("input");
  if (inner) return inner.value ?? "";
  return withValue.value ?? "";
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
  const [mobileOpen, setMobileOpen] = useState(hasActiveFilters);
  const formRef = useRef<HTMLFormElement | null>(null);
  const searchRef = useRef<(HTMLElement & { value?: string }) | null>(null);
  const lastDispatchedRef = useRef<{ qs: string; at: number }>({ qs: "", at: 0 });
  const submit = useSubmit();
  const submitRef = useRef(submit);
  submitRef.current = submit;

  useEffect(() => {
    setQuery(searchValue);
  }, [searchValue]);

  useEffect(() => {
    if (hasActiveFilters) {
      setMobileOpen(true);
    }
  }, [hasActiveFilters]);

  const syncFormDomRef = useRef<
    (overrides?: Record<string, string>) => HTMLFormElement | null
  >(() => null);

  syncFormDomRef.current = (overrides?: Record<string, string>) => {
    const form = formRef.current;
    if (!form) return null;

    const searchEl = searchRef.current;
    if (searchEl) {
      const latestQuery = readInputDomValue(searchEl);
      setQuery(latestQuery);
      const hiddenSearch = form.querySelector<HTMLInputElement>(
        `input[name="${searchName}"]`,
      );
      if (hiddenSearch) {
        hiddenSearch.value = latestQuery;
      }
    }

    const hiddenInputs = form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name]');
    hiddenInputs.forEach((hidden) => {
      const fieldName = hidden.name;
      if (!fieldName || fieldName === searchName) return;

      if (overrides && Object.prototype.hasOwnProperty.call(overrides, fieldName)) {
        hidden.value = overrides[fieldName];
        return;
      }

      const control = form.querySelector(`#ef-filter-${fieldName}`);
      if (!control || control.tagName === "S-SELECT") return;

      const domVal = readInputDomValue(control);
      if (control.tagName === "S-DATE-FIELD" && !isValidIsoDateOrEmpty(domVal)) {
        return;
      }
      hidden.value = domVal;
    });

    return form;
  };

  const dispatchSubmitRef = useRef<(overrides?: Record<string, string>) => void>(() => {});
  dispatchSubmitRef.current = (overrides?: Record<string, string>) => {
    const form = syncFormDomRef.current(overrides);
    if (!form) return;

    const fd = new FormData(form);
    const entries: Array<[string, string]> = [];
    fd.forEach((val, key) => {
      entries.push([key, String(val)]);
    });
    const qs = serializeFormEntries(entries);
    const now = Date.now();
    if (qs === lastDispatchedRef.current.qs && now - lastDispatchedRef.current.at < 1000) {
      return;
    }
    lastDispatchedRef.current = { qs, at: now };
    submitRef.current(form);
  };

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;

      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("button, s-button, a, s-link, select, s-select")) {
        return;
      }

      const dateField = target.closest("s-date-field");
      if (dateField) {
        event.preventDefault();
        const domVal = readInputDomValue(dateField);
        if (!isValidIsoDateOrEmpty(domVal)) {
          return;
        }
        dispatchSubmitRef.current();
        return;
      }

      const textOrSearch = target.closest("s-search-field, s-text-field");
      if (textOrSearch) {
        event.preventDefault();
        dispatchSubmitRef.current();
      }
    };

    form.addEventListener("keydown", handleKeyDown);
    return () => {
      form.removeEventListener("keydown", handleKeyDown);
    };
  }, [searchName]);

  const contextValue: ListFiltersContextValue = {
    onSelectChange: (name, nextValue, committedValue, setter) => {
      setter(nextValue);
      if (!shouldAutoSubmitSelectChange(nextValue, committedValue)) {
        return;
      }
      dispatchSubmitRef.current({ [name]: nextValue });
    },
    onDateChange: (name, nextValue, committedValue, setter) => {
      setter(nextValue);
      if (!shouldAutoSubmitDateChange(nextValue, committedValue)) {
        return;
      }
      dispatchSubmitRef.current({ [name]: nextValue.trim() });
    },
  };

  return (
    <ListFiltersContext.Provider value={contextValue}>
      <div className="ef-filter-card">
        <Form
          ref={formRef}
          method="get"
          action={action}
          onSubmit={() => {
            syncFormDomRef.current();
          }}
        >
          <input type="hidden" name={searchName} value={query} />
          <s-stack direction="block" gap="small-200">
            <div className="ef-filter-mobile-bar">
              <s-text color="subdued">Search &amp; Filters</s-text>
              {children ? (
                <s-button
                  type="button"
                  variant="secondary"
                  icon="filter"
                  onClick={() => setMobileOpen((prev) => !prev)}
                >
                  {mobileOpen ? "Hide Filters" : "Filters"}
                </s-button>
              ) : null}
            </div>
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
              <div
                className={
                  mobileOpen
                    ? "ef-filter-fields"
                    : "ef-filter-fields ef-filter-fields--collapsed"
                }
              >
                {children}
              </div>
              <s-button type="submit" variant="secondary">
                Apply Filters
              </s-button>
              {hasActiveFilters ? (
                <s-button href={clearHref} variant="tertiary">
                  Clear
                </s-button>
              ) : null}
            </s-stack>
          </s-stack>
        </Form>
      </div>
    </ListFiltersContext.Provider>
  );
}
