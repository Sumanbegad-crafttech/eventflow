/**
 * Normalizes a customer phone number into digits suitable for https://wa.me/<digits>.
 * - Strips formatting spaces, dashes, brackets, dots.
 * - Preserves explicit country codes when prefixed with "+" (8 to 15 digits total).
 * - When no "+" country code is present, strips a leading trunk "0" and defaults
 *   to India (+91) for standard 10-digit mobile numbers.
 * - Returns null if the number is missing or invalid (< 8 or > 15 digits).
 */
export function normalizePhoneForWhatsApp(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const hasPlusPrefix = trimmed.startsWith("+");
  const digitsOnly = trimmed.replace(/\D/g, "");
  if (!digitsOnly) return null;

  let normalized = digitsOnly;
  if (!hasPlusPrefix) {
    const withoutTrunkZero = digitsOnly.replace(/^0+/, "");
    if (withoutTrunkZero.length === 10) {
      normalized = `91${withoutTrunkZero}`;
    } else {
      normalized = withoutTrunkZero;
    }
  }

  if (normalized.length < 8 || normalized.length > 15 || normalized.startsWith("0")) {
    return null;
  }

  return normalized;
}

export function buildWhatsAppUrl(params: {
  phone: string | null | undefined;
  customerName: string;
  eventName: string;
  eventDateFormatted?: string | null;
}): string | null {
  const digits = normalizePhoneForWhatsApp(params.phone);
  if (!digits) return null;

  const safeName = params.customerName.trim() || "there";
  const safeEvent = params.eventName.trim() || "your event";
  const datePart =
    params.eventDateFormatted &&
    params.eventDateFormatted !== "Not set" &&
    params.eventDateFormatted !== "Invalid date"
      ? ` on ${params.eventDateFormatted}`
      : "";

  const text = `Hi ${safeName}! Following up regarding ${safeEvent}${datePart}. Please let us know if you need anything.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
