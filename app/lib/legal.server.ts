export interface PublicLegalConfig {
  supportEmail: string;
  supportEmailIsPlaceholder: boolean;
  legalEntityName: string;
  legalEntityIsPlaceholder: boolean;
}

export function getPublicLegalConfig(): PublicLegalConfig {
  const rawEmail = process.env.SUPPORT_EMAIL?.trim() ?? "";
  const rawEntity = process.env.LEGAL_ENTITY_NAME?.trim() ?? "";

  return {
    supportEmail: rawEmail || "[SUPPORT_EMAIL — set SUPPORT_EMAIL env var]",
    supportEmailIsPlaceholder: rawEmail.length === 0,
    legalEntityName: rawEntity || "[INSERT LEGAL ENTITY / BUSINESS NAME — set LEGAL_ENTITY_NAME env var]",
    legalEntityIsPlaceholder: rawEntity.length === 0,
  };
}
