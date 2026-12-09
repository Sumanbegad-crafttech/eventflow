import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

interface PaginatedTableProps {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  onNextPage: () => void;
  onPreviousPage: () => void;
  children: ReactNode;
}

/**
 * Wraps Polaris `<s-table paginate>` and attaches `nextpage` / `previouspage` DOM listeners
 * imperatively so React 18 SSR hydration does not warn on custom-element handler props.
 */
export function PaginatedTable({
  hasNextPage,
  hasPreviousPage,
  onNextPage,
  onPreviousPage,
  children,
}: PaginatedTableProps) {
  const tableRef = useRef<HTMLElement | null>(null);
  const nextRef = useRef(onNextPage);
  const prevRef = useRef(onPreviousPage);

  nextRef.current = onNextPage;
  prevRef.current = onPreviousPage;

  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;

    const handleNext = () => nextRef.current();
    const handlePrev = () => prevRef.current();

    el.addEventListener("nextpage", handleNext);
    el.addEventListener("previouspage", handlePrev);
    return () => {
      el.removeEventListener("nextpage", handleNext);
      el.removeEventListener("previouspage", handlePrev);
    };
  }, []);

  return (
    <s-table
      ref={tableRef as never}
      variant="auto"
      paginate
      hasNextPage={hasNextPage}
      hasPreviousPage={hasPreviousPage}
    >
      {children}
    </s-table>
  );
}
