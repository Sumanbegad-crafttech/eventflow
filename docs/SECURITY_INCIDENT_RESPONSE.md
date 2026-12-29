# Security Incident Response Policy — EventFlow

**Operator:** CraftTech Global  
**Effective Date:** 29 December 2026  
**Scope:** EventFlow Shopify app (Vercel hosting, Neon PostgreSQL database, Shopify API & webhooks)  
**Security Contact:** The configured `SUPPORT_EMAIL` listed on `/support` and `/privacy`.

---

## 1. Purpose
This policy defines how EventFlow detects, assesses, contains, investigates, and communicates security incidents, including any suspected or confirmed unauthorized access to merchant or customer personal data.

## 2. Detection & Monitoring
- Vercel runtime logs monitor server errors, webhook failures, and non-PII personal data access events (`event: "personal_data_access"` with `route`, `shopId`, and timestamp — never emails, phones, or names).
- Shopify webhook HMAC verification rejects tampered or unauthorized webhook requests.
- `ProcessedWebhook` records track compliance and order webhook delivery.
- Database access is scoped strictly by `shopId` on all merchant queries.

## 3. Incident Severity
- **Critical / High:** Confirmed unauthorized access, exposure, or accidental deletion of production merchant/customer personal data, or leaked API/DB credentials.
- **Medium:** Repeated unauthorized request spikes, failed webhook authentication anomalies, or suspicious access patterns without confirmed exposure.
- **Low:** Isolated bugs, transient downtime, or misconfigurations with no personal data impact.

## 4. Response Procedure
1. **Triage (Immediate):** Confirm the alert from Vercel logs, Neon logs, GitHub, or merchant reports and classify severity.
2. **Contain:** Revoke and rotate compromised credentials (`SHOPIFY_API_SECRET`, `DATABASE_URL`, `DIRECT_URL`, or tokens), disable affected endpoints if required, and block unauthorized access.
3. **Investigate:** Review Vercel runtime logs, Neon PostgreSQL audit/query logs, and `ProcessedWebhook` entries to determine root cause, timeframe, and affected `shopId`(s).
4. **Remediate:** Patch the vulnerability, add regression tests, verify with `typecheck` and tests, and redeploy cleanly to Vercel.
5. **Notify:** For confirmed personal data breaches, notify affected merchants and Shopify Partner Support without undue delay and within **72 hours** of confirmation, including scope, data involved, and remediation steps.
6. **Post-Incident Review:** Document root cause, timeline, and preventive actions, and update this policy or monitoring controls as needed.

## 5. Review Cadence
This policy is reviewed at least once per year and after any High/Critical security incident.
