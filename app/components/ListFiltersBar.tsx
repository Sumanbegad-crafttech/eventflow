import type { ReactNode } from "react";
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Form, useSubmit } from "react-router";
import {
  isValidIsoDateOrEmpty,
  resolveSelectOptionValue,
  serializeFormEntries,
  shouldAutoSubmitDateChange,
  shouldAutoSubmitSelectChange,
  type ActiveFilterChip,
  type StatusTabItem,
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

interface SortControlConfig {
  name?: string;
  label?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
}

interface ListFiltersBarProps {
  action?: string;
  searchName?: string;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchValue?: string;
  clearHref: string;
  hasActiveFilters?: boolean;
  tabs?: StatusTabItem[];
  activeTabId?: string;
  hiddenParams?: Record<string, string>;
  extraFilterCount?: number;
  chips?: ActiveFilterChip[];
  onClearChip?: (clearKeys: string[]) => void;
  showApplyInPanel?: boolean;
  sortControl?: SortControlConfig;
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
  tabs,
  activeTabId,
  hiddenParams,
  extraFilterCount = 0,
  chips = [],
  onClearChip,
  showApplyInPanel = false,
  sortControl,
  children,
}: ListFiltersBarProps) {
  const panelId = useId();
  const sortSelectId = useId();
  const [query, setQuery] = useState(searchValue);
  const [sortValue, setSortValue] = useState(sortControl?.value ?? "");
  const [panelOpen, setPanelOpen] = useState(extraFilterCount > 0);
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
    setSortValue(sortControl?.value ?? "");
  }, [sortControl?.value]);

  useEffect(() => {
    if (extraFilterCount > 0) {
      setPanelOpen(true);
    }
  }, [extraFilterCount]);

  const syncFormDomRef = useRef<
    (overrides?: Record<string, string>) => HTMLFormElement | null
  >(() => null);

  syncFormDomRef.current = (overrides?: Record<string, string>) => {
    const form = formRef.current;
    if (!form) return null;

    const hiddenSearch = form.querySelector<HTMLInputElement>(
      `input[name="${searchName}"]`,
    );
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, searchName)) {
      const nextSearch = overrides[searchName];
      setQuery(nextSearch);
      if (hiddenSearch) {
        hiddenSearch.value = nextSearch;
      }
      if (searchRef.current) {
        searchRef.current.value = nextSearch;
      }
    } else if (searchRef.current) {
      const latestQuery = readInputDomValue(searchRef.current);
      setQuery(latestQuery);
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

  const handleSelectTab = (tab: StatusTabItem) => {
    dispatchSubmitRef.current(tab.params);
  };

  const handleRemoveChip = (chip: ActiveFilterChip) => {
    onClearChip?.(chip.clearKeys);
    const overrides: Record<string, string> = {};
    for (const key of chip.clearKeys) {
      overrides[key] = "";
    }
    dispatchSubmitRef.current(overrides);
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
          {hiddenParams
            ? Object.entries(hiddenParams).map(([name, val]) => (
                <input key={name} type="hidden" name={name} value={val} />
              ))
            : null}

          <s-stack direction="block" gap="small-200">
            {tabs && tabs.length > 0 ? (
              <div className="ef-status-tabs" role="tablist" aria-label="Status filter tabs">
                {tabs.map((tab) => {
                  const isActive = tab.id === activeTabId;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`ef-tab-btn ${isActive ? "ef-tab-btn--active" : ""}`}
                      onClick={() => handleSelectTab(tab)}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="ef-toolbar-row">
              <div className="ef-toolbar-search">
                <s-search-field
                  ref={searchRef as never}
                  label={searchLabel}
                  labelAccessibilityVisibility="exclusive"
                  placeholder={searchPlaceholder}
                  autocomplete="off"
                  value={query}
                  onInput={(e) => setQuery(e.currentTarget.value ?? "")}
                  onChange={(e) => setQuery(e.currentTarget.value ?? "")}
                />
              </div>

              {sortControl || children ? (
                <div className="ef-toolbar-actions">
                  {sortControl ? (
                    <label className="ef-sort-control" htmlFor={sortSelectId}>
                      <span className="ef-sort-label">{sortControl.label ?? "Sort"}</span>
                      <select
                        id={sortSelectId}
                        name={sortControl.name ?? "sort"}
                        className="ef-sort-select"
                        aria-label={sortControl.label ?? "Sort"}
                        value={sortValue}
                        onChange={(e) => {
                          const nextVal = e.currentTarget.value;
                          setSortValue(nextVal);
                          dispatchSubmitRef.current({
                            [sortControl.name ?? "sort"]: nextVal,
                          });
                        }}
                      >
                        {sortControl.options.map((opt) => (
                          <option key={opt.value || "__default"} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {children ? (
                    <button
                      type="button"
                      className="ef-filter-toggle-btn"
                      aria-expanded={panelOpen}
                      aria-controls={panelId}
                      onClick={() => setPanelOpen((prev) => !prev)}
                    >
                      <s-icon type="filter" size="small" />
                      <span>Filters</span>
                      {extraFilterCount > 0 ? (
                        <span className="ef-filter-count-badge">{extraFilterCount}</span>
                      ) : null}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {children ? (
              <div id={panelId} className="ef-filters-panel" hidden={!panelOpen}>
                <s-stack direction="block" gap="small-200">
                  <div className="ef-filters-panel-grid">{children}</div>
                  {showApplyInPanel ? (
                    <s-stack direction="inline" justifyContent="end" gap="small-200">
                      <s-button type="submit" variant="secondary">
                        Apply Filters
                      </s-button>
                    </s-stack>
                  ) : null}
                </s-stack>
              </div>
            ) : null}

            {chips.length > 0 || hasActiveFilters ? (
              <div className="ef-chips-row" aria-label="Active filters">
                {chips.map((chip) => (
                  <span key={chip.key} className="ef-filter-chip">
                    <span className="ef-filter-chip-label">{chip.label}:</span>
                    <span className="ef-filter-chip-value">{chip.valueLabel}</span>
                    <button
                      type="button"
                      className="ef-filter-chip-remove"
                      aria-label={`Remove ${chip.label} filter`}
                      onClick={() => handleRemoveChip(chip)}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {hasActiveFilters ? (
                  <s-button href={clearHref} variant="tertiary">
                    Clear all
                  </s-button>
                ) : null}
              </div>
            ) : null}
          </s-stack>
        </Form>
      </div>
    </ListFiltersContext.Provider>
  );
}
