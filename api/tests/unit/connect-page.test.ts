import { describe, expect, it } from 'vitest'
import { renderConnectPage } from '../../src/lib/connect/page'

describe('hosted connect page', () => {
  it('does not require an authorization URL for OAuth2 client-credentials flows', () => {
    const html = renderConnectPage('https://api.weavz.test')

    expect(html).toContain("var isClientCredentialsOAuth = integ.oauthGrantType === 'client_credentials';")
    expect(html).toContain('if (isOAuth && !hasProps && !isClientCredentialsOAuth)')
    expect(html).toContain('body.props = integ.props ? collectProps(integ.props) : {};')
    expect(html).toContain('if (isOAuth && !r.data.connection)')
  })
})
