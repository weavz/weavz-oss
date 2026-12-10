import { describe, it, expect, beforeEach } from 'vitest'
import {
  createMockRuntime,
  createTestApp,
  VALID_ORG,
} from '../helpers'

const AUTH_HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

describe('Property Options Endpoint', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  // ── Validation ─────────────────────────────────────────────────────

  it('rejects request without auth', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionName: 'send_request', propertyName: 'method' }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects empty body', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects request without actionName or triggerName', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ propertyName: 'method' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  // ── Not found cases ────────────────────────────────────────────────

  it('returns 404 for unknown integration action', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'nonexistent_action',
        propertyName: 'url',
      }),
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })

  it('returns 404 for unknown property', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'send_request',
        propertyName: 'nonexistent_property',
      }),
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })

  // ── Wrong property type ────────────────────────────────────────────

  it('returns 400 NOT_DROPDOWN for non-dropdown property', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'send_request',
        propertyName: 'url',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_DROPDOWN')
    expect(json.error).toContain('SHORT_TEXT')
  })

  // ── Unknown integration ─────────────────────────────────────────────────

  it('returns 404 for nonexistent integration', async () => {
    const res = await testApp.request('/api/v1/integrations/nonexistent-integration/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'some_action',
        propertyName: 'some_prop',
      }),
    })
    expect(res.status).toBe(404)
  })

  // ── Trigger support ────────────────────────────────────────────────

  it('returns 404 for unknown trigger', async () => {
    const res = await testApp.request('/api/v1/integrations/slack/properties/options', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        triggerName: 'nonexistent_trigger',
        propertyName: 'channel',
      }),
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })
})

describe('Property Resolve Endpoint', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createTestApp(createMockRuntime())
  })

  // ── Validation ─────────────────────────────────────────────────────

  it('rejects request without auth', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionName: 'send_request', propertyName: 'body' }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects empty body', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  it('rejects request without actionName or triggerName', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({ propertyName: 'body' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('VALIDATION_ERROR')
  })

  // ── Not found cases ────────────────────────────────────────────────

  it('returns 404 for unknown action', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'nonexistent_action',
        propertyName: 'body',
      }),
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })

  it('returns 404 for unknown property', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'send_request',
        propertyName: 'nonexistent_property',
      }),
    })
    expect(res.status).toBe(404)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_FOUND')
  })

  // ── Wrong property type ────────────────────────────────────────────

  it('returns 400 NOT_DYNAMIC for non-dynamic property', async () => {
    const res = await testApp.request('/api/v1/integrations/http/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'send_request',
        propertyName: 'url',
      }),
    })
    expect(res.status).toBe(400)
    const json = await res.json() as any
    expect(json.code).toBe('NOT_DYNAMIC')
    expect(json.error).toContain('SHORT_TEXT')
  })

  // ── Unknown integration ─────────────────────────────────────────────────

  it('returns 404 for nonexistent integration', async () => {
    const res = await testApp.request('/api/v1/integrations/nonexistent-integration/properties/resolve', {
      method: 'POST',
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        actionName: 'some_action',
        propertyName: 'some_prop',
      }),
    })
    expect(res.status).toBe(404)
  })
})
