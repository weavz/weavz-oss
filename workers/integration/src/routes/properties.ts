import { Hono } from 'hono'
import type { Env } from '../types'
import { getIntegrationAction, getIntegrationTrigger } from '@weavz/core/integrations'

const app = new Hono<{ Bindings: Env }>()

/**
 * Resolve dropdown options for a property
 * This loads the integration and calls the property's options() function
 */
app.post('/api/v1/integrations/:name/properties/options', async (c) => {
  try {
    const integrationName = c.req.param('name')
    const body = await c.req.json()
    const { actionName, triggerName, propertyName, auth, input } = body

    // Load the action or trigger
    let props: any
    if (actionName) {
      const actionDef = await getIntegrationAction(integrationName, actionName)
      if (!actionDef) {
        return c.json({ error: 'Action not found' }, 404)
      }
      props = actionDef.props
    } else if (triggerName) {
      const triggerDef = await getIntegrationTrigger(integrationName, triggerName)
      if (!triggerDef) {
        return c.json({ error: 'Trigger not found' }, 404)
      }
      props = triggerDef.props
    } else {
      return c.json({ error: 'Either actionName or triggerName required' }, 400)
    }

    // Find the property
    const property = props[propertyName]
    if (!property) {
      return c.json({ error: `Property '${propertyName}' not found` }, 404)
    }

    // Check if property has options function
    if (typeof property.options !== 'function') {
      return c.json({ error: `Property '${propertyName}' is not a dropdown` }, 400)
    }

    // Call the options function
    const context = {
      auth: auth || {},
      propsValue: input || {},
      server: {
        publicUrl: c.env.PUBLIC_URL || 'http://localhost:3000',
      },
    }

    const options = await property.options(context)

    return c.json({ options })
  } catch (error) {
    console.error('[IntegrationWorker] Property options resolution failed:', error)
    return c.json(
      {
        error: 'Failed to resolve property options',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500
    )
  }
})

/**
 * Resolve dynamic property schemas
 * This is used for properties that change their schema based on other inputs
 */
app.post('/api/v1/integrations/:name/properties/resolve', async (c) => {
  try {
    const integrationName = c.req.param('name')
    const body = await c.req.json()
    const { actionName, triggerName, propertyName, auth, input } = body

    // Load the action or trigger
    let props: any
    if (actionName) {
      const actionDef = await getIntegrationAction(integrationName, actionName)
      if (!actionDef) {
        return c.json({ error: 'Action not found' }, 404)
      }
      props = actionDef.props
    } else if (triggerName) {
      const triggerDef = await getIntegrationTrigger(integrationName, triggerName)
      if (!triggerDef) {
        return c.json({ error: 'Trigger not found' }, 404)
      }
      props = triggerDef.props
    } else {
      return c.json({ error: 'Either actionName or triggerName required' }, 400)
    }

    // Find the property
    const property = props[propertyName]
    if (!property) {
      return c.json({ error: `Property '${propertyName}' not found` }, 404)
    }

    // For now, return the property schema as-is
    // In the future, this could call a resolve() function if the property is dynamic
    return c.json({ property })
  } catch (error) {
    console.error('[IntegrationWorker] Property resolution failed:', error)
    return c.json(
      {
        error: 'Failed to resolve property',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500
    )
  }
})

export default app
