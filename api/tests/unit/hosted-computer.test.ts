import { describe, expect, it } from 'vitest'
import {
  initialHostedAuthority, takeHostedControl, assertHostedAuthority,
  pauseHostedControl, returnHostedControl, renewHostedControl, revokeHostedControl,
  validateHostedComputerOp,
} from '@weavz/computer-core'
import { registerEmbeddedIntegrations, getIntegrationAction, getIntegrationMetadata } from '@weavz/core/integrations'
import { computerControl } from '../../../packages/core/src/integrations/computer-control'
import { applyActionInputDefaults } from '../../src/lib/actions/defaults'
import { redactError, redactSensitiveTokens } from '../../src/lib/security/redact'

describe('hosted computer single-controller generations', () => {
  it('preserves an omitted duration across the real metadata/action defaults used by customer and MCP execution', async () => {
    registerEmbeddedIntegrations({ 'computer-control': computerControl })
    const action = await getIntegrationAction('computer-control', 'start_session')
    const metadata = await getIntegrationMetadata('computer-control')
    expect(action).toBeTruthy(); expect(metadata?.actions.start_session).toBeTruthy()
    // The customer handler applies metadata defaults; shared execute.ts applies action defaults
    // again for both REST and MCP. Only the admission manager may choose an adaptive default.
    const omitted = applyActionInputDefaults(action!, applyActionInputDefaults(metadata!.actions.start_session, {}))
    const explicit = applyActionInputDefaults(action!, applyActionInputDefaults(metadata!.actions.start_session, { durationSeconds: 600 }))
    expect(omitted).not.toHaveProperty('durationSeconds')
    expect(explicit.durationSeconds).toBe(600)
  })
  it('redacts both hosted capabilities in URLs, standalone values, error messages and stacks', () => {
    const control = 'hcc_privatecontrol', watch = 'hcw_privatewatch'
    const text = `failed https://platform.example/viewer#token=${control} and ${watch}`
    const redacted = redactSensitiveTokens(text)
    expect(redacted).toContain('[redacted]'); expect(redacted).not.toContain(control); expect(redacted).not.toContain(watch)
    const error = new Error(text); error.stack = `Error ${control}\n  at ${watch}`
    const safe = redactError(error) as Error
    expect(safe.message).not.toContain(control); expect(safe.stack).not.toContain(watch)
  })
  it('allows only one human controller and rejects every old generation after takeover or return', () => {
    const agent = initialHostedAuthority()
    const human = takeHostedControl(agent, 'client-a', 100_000, 1000)
    expect(() => assertHostedAuthority(human, { kind: 'agent', epoch: agent.epoch }, 1001)).toThrow('Control changed')
    expect(() => takeHostedControl(human, 'client-b', 100_000, 1001)).toThrow('Another client')
    expect(() => assertHostedAuthority(human, { kind: 'human', controllerId: 'client-b', epoch: human.epoch }, 1001)).toThrow('does not hold')
    const renewed = renewHostedControl(human, { kind: 'human', controllerId: 'client-a', epoch: human.epoch }, 20_000, 2000)
    expect(renewed.controller?.expiresAt).toBe(20_000)
    expect(renewed.epoch).toBe(human.epoch)
    const returned = returnHostedControl(renewed, { kind: 'human', controllerId: 'client-a', epoch: renewed.epoch }, 2001)
    expect(() => assertHostedAuthority(returned, { kind: 'human', controllerId: 'client-a', epoch: human.epoch }, 2002)).toThrow('Control changed')
    assertHostedAuthority(returned, { kind: 'agent', epoch: returned.epoch }, 2002)
  })
  it('keeps a disconnected/expired human session paused until explicit takeover and return', () => {
    const human = takeHostedControl(initialHostedAuthority(), 'client-a', 100_000, 1000)
    const paused = pauseHostedControl(human)
    expect(paused.controller).toBeUndefined()
    expect(() => assertHostedAuthority(paused, { kind: 'agent', epoch: paused.epoch }, 2000)).toThrow('wait for explicit return')
    expect(() => returnHostedControl(paused, { kind: 'human', controllerId: 'client-a', epoch: paused.epoch }, 2000)).toThrow('does not hold')
    const reclaimed = takeHostedControl(paused, 'client-b', 100_000, 2000)
    expect(returnHostedControl(reclaimed, { kind: 'human', controllerId: 'client-b', epoch: reclaimed.epoch }, 2001).handoffState).toBe('agent')
    expect(() => takeHostedControl(revokeHostedControl(reclaimed), 'client-c', 100_000, 2002)).toThrow('stopped')
  })
  it('validates mutators, shell durations and persistence paths with bounded input', () => {
    expect(() => validateHostedComputerOp('click', { x: 1280, y: 0 })).toThrow('Coordinates')
    expect(() => validateHostedComputerOp('press_key', { key: 'Return;curl evil' })).toThrow('key')
    expect(() => validateHostedComputerOp('shell_exec', { command: 'pwd', timeoutSeconds: 31 })).toThrow('Timeout')
    expect(() => validateHostedComputerOp('file_write', { path: 'a/../secret', content: 'x' })).toThrow('relative')
    expect(() => validateHostedComputerOp('file_write', { path: 'report.txt', content: 'é'.repeat(600_000) })).toThrow('1 MiB')
    expect(() => validateHostedComputerOp('file_write', { path: 'report.txt', content: 'ok' })).not.toThrow()
  })
})
