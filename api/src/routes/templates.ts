import { Hono } from 'hono'
import { requireOrgScope } from '@weavz/core/auth'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { requireSessionManager } from '../lib/approvals/management'
import { applySetupTemplate, SetupTemplateApplyError } from '../lib/templates/apply'
import { getSetupTemplate, listSetupTemplates } from '../lib/templates/definitions'
import type { SetupTemplate } from '../lib/templates/definitions'
import { applySetupTemplateSchema } from '../schemas/templates'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requireDashboardSession, requireOrg, requiredParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

async function withTemplateLogos(template: SetupTemplate) {
  const integrations = await Promise.all(template.integrations.map(async (integration) => {
    const metadata = await getIntegrationMetadata(integration.integrationName)
    return { ...integration, logoUrl: metadata?.logoUrl || null }
  }))
  return { ...template, integrations }
}

route.get('/api/v1/setup/templates', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const templates = await Promise.all(listSetupTemplates().map(withTemplateLogos))
  return c.json({ templates, total: templates.length })
})

route.post('/api/v1/setup/templates/:templateId/apply', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')

  const templateId = requiredParam(c, 'templateId')
  const template = getSetupTemplate(templateId)
  if (!template) return errorResponse(c, 404, 'Template not found', 'TEMPLATE_NOT_FOUND')
  const responseTemplate = await withTemplateLogos(template)

  const body = await c.req.json()
  const parsed = applySetupTemplateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  if (parsed.data.createApprovalPolicies) {
    const managementError = requireSessionManager(c)
    if (managementError) return managementError
  }

  try {
    const result = await applySetupTemplate({
      orgId: c.get('orgId'),
      userId: c.get('userId'),
      runtime: c.get('runtime'),
      template,
      ...parsed.data,
    })
    return c.json({ ...result, template: responseTemplate }, 201)
  } catch (error) {
    if (error instanceof SetupTemplateApplyError) {
      return errorResponse(c, error.status, error.message, error.code, error.details)
    }
    throw error
  }
})

export default route
