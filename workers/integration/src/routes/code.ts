import { Hono } from 'hono'
import { getIntegrationAction, getIntegrationTrigger } from '@weavz/core/integrations'

const app = new Hono()

/**
 * Verify action exists (lazy loads integration to validate)
 * The Execution Worker will lazy-load and execute the action itself
 * This endpoint is used for validation/metadata purposes only
 */
app.get('/internal/integrations/:name/actions/:action', async (c) => {
  const name = c.req.param('name')
  const actionName = c.req.param('action')

  try {
    const actionDef = await getIntegrationAction(name, actionName)
    if (!actionDef) {
      return c.json({ error: 'Action not found' }, 404)
    }

    // Return metadata only - Execution Worker loads the actual piece
    return c.json({
      exists: true,
      props: actionDef.props,
      requireAuth: actionDef.requireAuth,
    })
  } catch (error) {
    console.error(`[IntegrationWorker] Failed to get action ${name}.${actionName}:`, error)
    return c.json({ error: 'Failed to get action' }, 500)
  }
})

/**
 * Verify trigger exists (lazy loads integration to validate)
 * The Execution Worker will lazy-load and execute the trigger itself
 * This endpoint is used for validation/metadata purposes only
 */
app.get('/internal/integrations/:name/triggers/:trigger', async (c) => {
  const name = c.req.param('name')
  const triggerName = c.req.param('trigger')

  try {
    const triggerDef = await getIntegrationTrigger(name, triggerName)
    if (!triggerDef) {
      return c.json({ error: 'Trigger not found' }, 404)
    }

    // Return metadata only - Execution Worker loads the actual piece
    return c.json({
      exists: true,
      props: triggerDef.props,
      type: triggerDef.type,
      requireAuth: triggerDef.requireAuth,
    })
  } catch (error) {
    console.error(`[IntegrationWorker] Failed to get trigger ${name}.${triggerName}:`, error)
    return c.json({ error: 'Failed to get trigger' }, 500)
  }
})

export default app
