export interface PublicAuthProviders {
  email: true
  github: boolean
  google: boolean
  microsoft: boolean
  apple: boolean
}

export interface AuthProviderConfig {
  githubClientId?: string | null
  githubClientSecret?: string | null
  googleClientId?: string | null
  googleClientSecret?: string | null
  microsoftClientId?: string | null
  microsoftClientSecret?: string | null
  appleClientId?: string | null
  appleClientSecret?: string | null
}

/** Return only the public enabled/disabled state for dashboard sign-in choices. */
export function getPublicAuthProviders(config: AuthProviderConfig): PublicAuthProviders {
  return {
    email: true,
    github: Boolean(config.githubClientId && config.githubClientSecret),
    google: Boolean(config.googleClientId && config.googleClientSecret),
    microsoft: Boolean(config.microsoftClientId && config.microsoftClientSecret),
    apple: Boolean(config.appleClientId && config.appleClientSecret),
  }
}
