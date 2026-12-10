import http from 'node:http'
import { describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createServer } from '../../../packages/browser-runtime/src/server'
import type { FrameHandler } from '../../../packages/browser-runtime/src/chromium'
import type { RuntimeConfig } from '../../../packages/browser-runtime/src/config'

describe('browser runtime viewer authority', () => {
  it('blocks watch-only live-view input even while the human has control', async () => {
    let mouseDownCalls = 0
    const frameHandlers = new Set<FrameHandler>()
    const controller = {
      browserCdpWsUrl: 'ws://127.0.0.1:1/devtools/browser/test',
      onFrame(handler: FrameHandler) {
        frameHandlers.add(handler)
        return () => frameHandlers.delete(handler)
      },
      mouseMove: async () => {},
      mouseDown: async () => { mouseDownCalls += 1 },
      mouseUp: async () => {},
      click: async () => {},
      scroll: async () => {},
      typeText: async () => {},
      key: async () => {},
      navigate: async () => {},
      storageState: async () => ({}),
      restoreStorageState: async () => {},
      setEgressAllowList: async () => {},
      executeOp: async () => ({ ok: true }),
    }
    const server = createServer(controller as any, {
      port: 0,
      browserEngine: 'chromium',
      headless: true,
      width: 1280,
      height: 720,
      userDataDir: '/tmp/weavz-runtime-test',
      cdpPort: 9222,
    } as RuntimeConfig)

    const port = await listen(server)
    const baseUrl = `http://127.0.0.1:${port}`

    try {
      const authority = await fetch(`${baseUrl}/authority`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ authority: 'user' }),
      })
      expect(authority.status).toBe(200)

      const ws = new WebSocket(`ws://127.0.0.1:${port}/stream?watchOnly=1`)
      try {
        await onceOpen(ws)
        const deniedPromise = nextJsonMessage(ws, (msg) => msg.type === 'input_denied')
        ws.send(JSON.stringify({ type: 'mouse_down', x: 32, y: 48 }))
        const denied = await deniedPromise

        expect(denied).toMatchObject({ authority: 'user', watchOnly: true })
        expect(mouseDownCalls).toBe(0)
      } finally {
        ws.close()
      }
    } finally {
      await closeServer(server)
    }
  })
})

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      const address = server.address()
      if (!address || typeof address === 'string') reject(new Error('test server did not bind to a TCP port'))
      else resolve(address.port)
    })
  })
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  })
}

function onceOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
}

function nextJsonMessage(
  ws: WebSocket,
  predicate: (message: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup()
      reject(new Error('timed out waiting for websocket message'))
    }, 2_000)
    const onMessage = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>
      if (!predicate(parsed)) return
      cleanup()
      resolve(parsed)
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const cleanup = () => {
      clearTimeout(timeout)
      ws.off('message', onMessage)
      ws.off('error', onError)
    }
    ws.on('message', onMessage)
    ws.once('error', onError)
  })
}
