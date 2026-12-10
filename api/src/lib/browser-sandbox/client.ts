import type { RuntimeConfig } from '@weavz/core/providers'
import { createBrowserSandboxClient, type BrowserSandboxClient } from '@weavz/core/browser-sandbox'

export type { BrowserSandboxClient, ConfigureParams } from '@weavz/core/browser-sandbox'

export type BrowserSandboxFlavor = 'default' | 'stealth'

/** Build the browser-sandbox Worker client from the runtime config (null if not configured). */
export function getBrowserSandboxClient(config: RuntimeConfig, flavor: BrowserSandboxFlavor = 'default'): BrowserSandboxClient | null {
  if (flavor === 'stealth') {
    return createBrowserSandboxClient({
      workerUrl: config.browserStealthSandboxWorkerUrl,
      secret: config.browserStealthSandboxWorkerSecret,
      workerBinding: config.browserStealthSandboxWorkerBinding,
    })
  }
  return createBrowserSandboxClient({
    workerUrl: config.browserSandboxWorkerUrl,
    secret: config.browserSandboxWorkerSecret,
    workerBinding: config.browserSandboxWorkerBinding,
  })
}
