/**
 * Billing system configuration constants
 * Centralized values for timeouts, limits, and tuning parameters
 */

// ============================================================================
// CACHE TTLs
// ============================================================================

/** Plan cache TTL (5 minutes) */
export const PLAN_CACHE_TTL_SECONDS = 300

/** Usage cache TTL (1 minute) */
export const USAGE_CACHE_TTL_SECONDS = 60

// ============================================================================
// SESSION/AUTH TIMEOUTS
// ============================================================================

/** User session expiration (7 days) */
export const SESSION_EXPIRES_DAYS = 7

/** Invitation expiration (7 days) */
export const INVITATION_EXPIRES_DAYS = 7

/** Cookie cache max age (5 minutes) */
export const COOKIE_CACHE_MAX_AGE_SECONDS = 300

// ============================================================================
// ADD-ON PURCHASE LIMITS
// ============================================================================

/** Maximum quantity per add-on purchase */
export const MAX_ADDON_QUANTITY = 10

/** Quantity threshold for high spend warning */
export const ADDON_HIGH_SPEND_WARNING_QUANTITY = 5

/** Cost threshold for high spend warning ($500) */
export const ADDON_HIGH_SPEND_WARNING_COST_CENTS = 50000

// ============================================================================
// STRIPE TAX
// ============================================================================

/** Stripe tax code for B2B SaaS delivered over the internet. */
export const STRIPE_SAAS_BUSINESS_TAX_CODE = 'txcd_10103001'

/** Weavz USD plan and add-on prices are quoted before tax. */
export const STRIPE_TAX_BEHAVIOR = 'exclusive'

// ============================================================================
// SANDBOX TIMEOUTS (seconds)
// ============================================================================

/** Billing does not impose a per-run sandbox timeout. */
export const SANDBOX_TIMEOUT_FREE = Infinity

/** Billing does not impose a per-run sandbox timeout. */
export const SANDBOX_TIMEOUT_PRO = Infinity

/** Billing does not impose a per-run sandbox timeout. */
export const SANDBOX_TIMEOUT_TEAM = Infinity

/** Billing does not impose a per-run sandbox timeout. */
export const SANDBOX_TIMEOUT_SCALE = Infinity

/** Billing does not impose a per-run sandbox timeout. */
export const SANDBOX_TIMEOUT_ENTERPRISE = Infinity

// ============================================================================
// WEBHOOK SETTINGS
// ============================================================================

/** Webhook event retention period (30 days) */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30

/** Maximum webhook delivery retry attempts */
export const WEBHOOK_MAX_RETRY_ATTEMPTS = 3

/** Webhook delivery retry delays (seconds) - [1min, 5min, 15min] */
export const WEBHOOK_RETRY_DELAYS = [60, 300, 900]

/** Webhook delivery timeout (30 seconds) */
export const WEBHOOK_DELIVERY_TIMEOUT_MS = 30000
