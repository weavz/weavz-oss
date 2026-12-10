import { z } from 'zod'
import {
  approvalAccessModes,
  approvalDecisionValues,
  approvalEndUserModes,
  approvalPolicyDecisions,
  approvalRequestStatuses,
  approvalRiskModes,
  approvalSources,
  approvalTimeoutDecisions,
} from './types'

const uuidSchema = z.string().uuid()
const stringArraySchema = z.array(z.string().min(1)).default([])

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(part => Number(part))
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return a === 10
    || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || a === 0
}

function isUnsafeWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase()
    return url.protocol !== 'https:'
      || hostname === 'localhost'
      || hostname.endsWith('.localhost')
      || isPrivateIpv4(hostname)
      || hostname === '[::1]'
  } catch {
    return true
  }
}

export const approvalSourceSchema = z.enum(approvalSources)
export const approvalRequestStatusSchema = z.enum(approvalRequestStatuses)
export const approvalDecisionSchema = z.enum(approvalDecisionValues)
export const approvalPolicyDecisionSchema = z.enum(approvalPolicyDecisions)
export const approvalRiskModeSchema = z.enum(approvalRiskModes)
export const approvalEndUserModeSchema = z.enum(approvalEndUserModes)
export const approvalTimeoutDecisionSchema = z.enum(approvalTimeoutDecisions)
export const approvalAccessModeSchema = z.enum(approvalAccessModes)

export const approvalApproverSpecSchema = z.object({
  type: z.enum(['org_role', 'dashboard_user', 'end_user', 'webhook']),
  roles: z.array(z.enum(['owner', 'admin', 'member'])).optional(),
  userIds: z.array(z.string().min(1)).optional(),
  webhookUrl: z.string().url().optional(),
}).superRefine((value, ctx) => {
  if (value.type === 'org_role' && !value.roles?.length) {
    ctx.addIssue({ code: 'custom', message: 'org_role approvers require at least one role', path: ['roles'] })
  }
  if (value.type === 'dashboard_user' && !value.userIds?.length) {
    ctx.addIssue({ code: 'custom', message: 'dashboard_user approvers require at least one user ID', path: ['userIds'] })
  }
  if (value.type === 'webhook' && !value.webhookUrl) {
    ctx.addIssue({ code: 'custom', message: 'webhook approvers require webhookUrl', path: ['webhookUrl'] })
  }
  if (value.type === 'webhook' && value.webhookUrl && isUnsafeWebhookUrl(value.webhookUrl)) {
    ctx.addIssue({ code: 'custom', message: 'webhookUrl must be a public HTTPS URL', path: ['webhookUrl'] })
  }
})

export const approvalPolicyRulesSchema = z.object({
  actionCategories: stringArraySchema.optional(),
  amountThresholds: z.array(z.object({
    path: z.string().min(1),
    gte: z.number().optional(),
    gt: z.number().optional(),
  }).refine((value) => value.gte !== undefined || value.gt !== undefined, {
    message: 'amount threshold requires gt or gte',
  })).optional(),
  recipientAllowlist: stringArraySchema.optional(),
  recipientDenylist: stringArraySchema.optional(),
  domainAllowlist: stringArraySchema.optional(),
  domainDenylist: stringArraySchema.optional(),
  storagePathPrefixes: stringArraySchema.optional(),
}).passthrough().default({})

export const approvalPolicyCreateSchema = z.object({
  workspaceId: uuidSchema.optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(0).max(10000).default(100),
  sources: z.array(approvalSourceSchema).min(1).default(['rest', 'sdk', 'mcp_tools', 'mcp_code']),
  mcpServerIds: stringArraySchema,
  workspaceIntegrationIds: stringArraySchema,
  integrationAliases: stringArraySchema,
  integrationNames: stringArraySchema,
  actionNames: stringArraySchema,
  connectionStrategies: z.array(z.enum(['fixed', 'per_user', 'per_user_with_fallback'])).default([]),
  endUserMode: approvalEndUserModeSchema.default('any'),
  decision: approvalPolicyDecisionSchema.default('require_approval'),
  riskMode: approvalRiskModeSchema.default('rules'),
  rules: approvalPolicyRulesSchema,
  approvers: z.array(approvalApproverSpecSchema).default([]),
  timeoutSeconds: z.number().int().min(60).max(60 * 60 * 24 * 30).default(3600),
  defaultOnTimeout: approvalTimeoutDecisionSchema.default('reject'),
  reuseWindowSeconds: z.number().int().min(0).max(60 * 60 * 24 * 7).optional(),
  approvalAccessMode: approvalAccessModeSchema.default('dashboard_and_hosted_link'),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

// Zod's partial() retains inner defaults. A PATCH must contain only supplied
// fields; otherwise an enabled-only update would erase saved rules and scopes.
const approvalPolicyUpdateShape = Object.fromEntries(
  Object.entries(approvalPolicyCreateSchema.shape).map(([key, schema]) => [
    key, (schema instanceof z.ZodDefault ? schema.removeDefault() : schema).optional(),
  ]),
) as unknown as { [K in keyof typeof approvalPolicyCreateSchema.shape]: z.ZodOptional<z.ZodType<z.output<typeof approvalPolicyCreateSchema.shape[K]>>> }

export const approvalPolicyUpdateSchema = z.object(approvalPolicyUpdateShape).extend({
  workspaceId: uuidSchema.nullable().optional(),
})

export const approvalDecisionInputSchema = z.object({
  reason: z.string().max(2000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export const approvalRequestQuerySchema = z.object({
  workspaceId: uuidSchema.optional(),
  status: z.union([approvalRequestStatusSchema, z.literal('history')]).optional(),
  source: approvalSourceSchema.optional(),
  integrationName: z.string().optional(),
  actionName: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
})

export type ApprovalPolicyCreateInput = z.infer<typeof approvalPolicyCreateSchema>
export type ApprovalPolicyUpdateInput = z.infer<typeof approvalPolicyUpdateSchema>
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionInputSchema>
export type ApprovalRequestQuery = z.infer<typeof approvalRequestQuerySchema>
