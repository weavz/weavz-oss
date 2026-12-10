import type { RuntimeConfig } from '@weavz/core/providers'

const DEFAULT_PRODUCT_ADMIN_EMAIL = 'ahmad@agentec.io'

function normalizeEmail(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase()
  return normalized || null
}

export function getProductAdminEmails(config: RuntimeConfig): string[] {
  const configured = (config.productAdminEmails ?? [])
    .map(email => normalizeEmail(email))
    .filter((email): email is string => Boolean(email))

  return configured.length > 0 ? Array.from(new Set(configured)) : [DEFAULT_PRODUCT_ADMIN_EMAIL]
}

export function isProductAdminEmail(email: string | null | undefined, config: RuntimeConfig): boolean {
  const normalized = normalizeEmail(email)
  if (!normalized) return false
  return getProductAdminEmails(config).includes(normalized)
}
