/**
 * The 14-category taxonomy for Weavz integrations.
 *
 * Single source of truth — used by the codegen script, integration loader,
 * API responses, and dashboard.
 */
export type WeavzIntegrationCategory =
  | 'AI'
  | 'ANALYTICS'
  | 'COMMERCE'
  | 'COMMUNICATION'
  | 'CONTENT_AND_FILES'
  | 'CUSTOMER_SUPPORT'
  | 'DEVELOPER_TOOLS'
  | 'FINANCE'
  | 'FORMS_AND_SURVEYS'
  | 'HR_AND_RECRUITING'
  | 'MARKETING'
  | 'PROJECT_MANAGEMENT'
  | 'PRODUCTIVITY'
  | 'SALES_AND_CRM'

/**
 * All valid integration category values as an array (for runtime validation).
 */
export const INTEGRATION_CATEGORIES: WeavzIntegrationCategory[] = [
  'AI',
  'ANALYTICS',
  'COMMERCE',
  'COMMUNICATION',
  'CONTENT_AND_FILES',
  'CUSTOMER_SUPPORT',
  'DEVELOPER_TOOLS',
  'FINANCE',
  'FORMS_AND_SURVEYS',
  'HR_AND_RECRUITING',
  'MARKETING',
  'PROJECT_MANAGEMENT',
  'PRODUCTIVITY',
  'SALES_AND_CRM',
]
