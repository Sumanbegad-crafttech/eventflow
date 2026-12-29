/**
 * Structured, non-PII access log for protected customer/booking data reads.
 * Never pass emails, phone numbers, names, tokens, or request bodies here.
 */
export function logPersonalDataAccess(params: {
  route: string;
  shopId: string;
  recordCount: number;
}): void {
  console.info(
    JSON.stringify({
      event: "personal_data_access",
      route: params.route,
      shopId: params.shopId,
      recordCount: params.recordCount,
      at: new Date().toISOString(),
    }),
  );
}
