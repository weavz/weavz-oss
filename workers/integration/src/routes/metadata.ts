import { Hono } from 'hono'
import { getIntegrationMetadata, listIntegrations, listIntegrationsSummary, getIntegrationAuthConfig, getRegisteredIntegrations } from '@weavz/core/integrations'

const app = new Hono()

/**
 * List all integrations (metadata only, no code loading)
 * Used by API Gateway to serve GET /api/v1/integrations
 */
app.get('/internal/integrations', async (c) => {
  try {
    const name = c.req.query('name')

    // Single integration lookup via ?name=X
    if (name) {
      const metadata = await getIntegrationMetadata(name)
      if (!metadata) return c.json({ error: 'Integration not found' }, 404)
      return c.json({ integration: metadata })
    }

    // Summary mode: lightweight metadata without action/trigger schemas
    if (c.req.query('summary') === 'true') {
      const summaries = await listIntegrationsSummary()
      return c.json({
        integrations: summaries,
        total: summaries.length,
        registered: getRegisteredIntegrations(),
      })
    }

    // Full list
    const integrations = await listIntegrations()
    return c.json({
      integrations,
      total: integrations.length,
      registered: getRegisteredIntegrations(),
    })
  } catch (error) {
    console.error('[IntegrationWorker] Failed to list integrations:', error)
    return c.json({ error: 'Failed to list integrations' }, 500)
  }
})

/**
 * Get single integration metadata
 * Used for integration details, dashboard UI, etc.
 */
app.get('/internal/integrations/:name/metadata', async (c) => {
  const name = c.req.param('name')

  try {
    const metadata = await getIntegrationMetadata(name)
    if (!metadata) {
      return c.json({ error: 'Integration not found' }, 404)
    }
    return c.json({ integration: metadata })
  } catch (error) {
    console.error(`[IntegrationWorker] Failed to get metadata for ${name}:`, error)
    return c.json({ error: 'Failed to get integration metadata' }, 500)
  }
})

/**
 * Get integration auth configuration
 * Used for OAuth flow, connection creation, etc.
 */
app.get('/internal/integrations/:name/auth', async (c) => {
  const name = c.req.param('name')

  try {
    const authConfig = await getIntegrationAuthConfig(name)
    if (!authConfig) {
      return c.json({ error: 'Integration auth config not found' }, 404)
    }
    return c.json({ auth: authConfig })
  } catch (error) {
    console.error(`[IntegrationWorker] Failed to get auth config for ${name}:`, error)
    return c.json({ error: 'Failed to get auth config' }, 500)
  }
})

export default app
