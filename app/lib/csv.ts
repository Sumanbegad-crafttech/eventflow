export const CSV_EXPORT_ROW_LIMIT = 2000;

const FORMULA_INJECTION_PREFIX = /^[\s\t\r]*[=+\-@]/;
const DIRECT_FORMULA_START = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) {
    return "";
  }
  const raw = String(value);
  const safe =
    DIRECT_FORMULA_START.test(raw) || FORMULA_INJECTION_PREFIX.test(raw)
      ? `'${raw}`
      : raw;

  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): string {
  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

export function createCsvDownloadResponse(params: {
  filename: string;
  csvContent: string;
  totalMatched: number;
  limit?: number;
}): Response {
  const limit = params.limit ?? CSV_EXPORT_ROW_LIMIT;
  const truncated = params.totalMatched > limit;
  return new Response(params.csvContent, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${params.filename}"`,
      "Cache-Control": "no-store",
      "X-EventFlow-Export-Limit": String(limit),
      "X-EventFlow-Export-Truncated": truncated ? "true" : "false",
    },
  });
}
