export type AuthFailure = { code?: string; status?: number; message?: string }
export type AuthRecovery = { kind: 'verify-email' | 'credentials' | 'unavailable' | 'unknown'; title: string; description: string }

/** Classify only stable provider codes and status ranges; never include the server message. */
export function authRecovery(error: AuthFailure): AuthRecovery {
  if (error.code === 'EMAIL_NOT_VERIFIED') return { kind: 'verify-email', title: 'Verify your email', description: 'Check your inbox for a verification link.' }
  if (error.code === 'INVALID_EMAIL_OR_PASSWORD') return { kind: 'credentials', title: 'Sign-in failed', description: 'Check your email and password and try again, or use your original sign-in method.' }
  if (error.status === 0 || (typeof error.status === 'number' && error.status >= 500)) return { kind: 'unavailable', title: 'Sign-in is unavailable', description: 'Check your connection and try again in a moment. Your entries are still here.' }
  return { kind: 'unknown', title: 'Sign-in did not complete', description: 'Try again or use another available sign-in method. Your entries are still here.' }
}
