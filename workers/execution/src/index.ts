// These dependencies compile static schemas, which Workers permits only during startup.
import '@weavz/core/integrations/worker-startup'
import '@weavz/api/worker-startup'

type Handler = typeof import('./handler').default

let handlerPromise: Promise<Handler> | undefined

function loadHandler(): Promise<Handler> {
  // Defer application/schema initialization to the first event. Keep one shared
  // handler per isolate so registration and background initialization stay shared.
  return handlerPromise ??= import('./handler').then(module => module.default)
}

export default {
  async fetch(...args: Parameters<Handler['fetch']>) {
    return (await loadHandler()).fetch(...args)
  },

  async queue(...args: Parameters<Handler['queue']>) {
    return (await loadHandler()).queue(...args)
  },

  async scheduled(...args: Parameters<Handler['scheduled']>) {
    return (await loadHandler()).scheduled(...args)
  },
}
