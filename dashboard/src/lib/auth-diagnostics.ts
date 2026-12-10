export type AuthClientDiagnostic = 'email_client_error' | 'social_client_error' | 'providers_unavailable'

/** Best effort within this page only: bounded categories, no persistent ID or payload. */
export function createAuthDiagnostics(send: (category: AuthClientDiagnostic) => Promise<boolean>) {
  const pending = new Set<AuthClientDiagnostic>()
  const sent = new Set<AuthClientDiagnostic>()
  let inFlight = false
  async function flush() {
    if (inFlight) return
    inFlight = true
    try {
      for (const category of pending) {
        let delivered = false
        try { delivered = await send(category) } catch { /* Retain for a later online or focus event. */ }
        if (delivered) { pending.delete(category); sent.add(category) }
      }
    } finally { inFlight = false }
  }
  return {
    record(category: AuthClientDiagnostic) {
      if (!sent.has(category)) pending.add(category)
      return flush()
    },
    flush,
  }
}

export async function sendAuthDiagnostic(category: AuthClientDiagnostic): Promise<boolean> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5_000)
  try {
    const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/v1/auth/client-diagnostics`, {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category }), signal: controller.signal,
    })
    return response.ok
  } catch { return false } finally { clearTimeout(timeout) }
}
