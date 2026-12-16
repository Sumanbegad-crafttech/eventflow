export async function downloadProtectedCsv(
  url: string,
  fallbackFilename: string,
): Promise<{ ok: true; truncated: boolean; limit: string | null } | { ok: false; error: string }> {
  try {
    const response = await fetch(url, { method: "GET" });
    if (!response.ok) {
      const contentType = response.headers.get("Content-Type") ?? "";
      if (contentType.includes("application/json")) {
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) {
            return { ok: false, error: payload.error };
          }
        } catch {
          // Fall back to status message
        }
      }
      return { ok: false, error: `Export failed (${response.status}). Please try again.` };
    }

    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match?.[1] || fallbackFilename;
    const truncated = response.headers.get("X-EventFlow-Export-Truncated") === "true";
    const limit = response.headers.get("X-EventFlow-Export-Limit");

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);

    return { ok: true, truncated, limit };
  } catch {
    return { ok: false, error: "Could not download CSV export." };
  }
}
