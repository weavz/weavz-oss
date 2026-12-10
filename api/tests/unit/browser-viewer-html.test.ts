import { describe, expect, it } from 'vitest'
import { VIEWER_HTML } from '../../../workers/browser-sandbox/src/viewer-html'

describe('browser viewer shell', () => {
  it('renders Weavz branding, official footer links, and human handoff controls', () => {
    expect(VIEWER_HTML).toContain('https://weavz.io/weavz-mark-tight.svg')
    expect(VIEWER_HTML).toContain('Browser live view')
    expect(VIEWER_HTML).toContain('Give back control')
    expect(VIEWER_HTML).toContain('Once you give back control, you will have to ask the agent again.')
    expect(VIEWER_HTML).toContain('https://weavz.io/features')
    expect(VIEWER_HTML).toContain('https://weavz.io/docs')
    expect(VIEWER_HTML).toContain('https://weavz.io/privacy')
    expect(VIEWER_HTML).toContain('&copy; 2026 Weavz')
    expect(VIEWER_HTML).toContain('/viewer/release-control')
    expect(VIEWER_HTML).toContain('fetch(releaseUrl')
  })
})
