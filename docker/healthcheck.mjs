const url = new URL('/health', 'http://127.0.0.1:' + (process.env.PORT || '3000'))
try {
  const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
  const data = await response.json()
  if (!response.ok || data.status !== 'healthy') process.exitCode = 1
} catch {
  process.exitCode = 1
}
