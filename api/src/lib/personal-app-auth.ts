type AuthOption = { key: string; type: string }
type AppAuthMetadata = { authOptions?: readonly AuthOption[]; auth?: { type: string } | null }

/** Follow execution's default auth selection; unknown configured methods are not ready. */
export function personalAppAuthState(metadata: AppAuthMetadata | null | undefined, methodKey: string | null | undefined) {
  if (!metadata) return { known: false, requiresConnection: false }
  const options = metadata.authOptions ?? []
  const selected = methodKey
    ? options.find(option => option.key === methodKey)
    : options.find(option => option.type !== 'NONE') ?? options[0]
  if (methodKey && !selected) return { known: false, requiresConnection: false }
  if (!selected && metadata.auth && metadata.auth.type !== 'NONE') return { known: false, requiresConnection: false }
  return { known: true, requiresConnection: Boolean(selected && selected.type !== 'NONE') }
}
