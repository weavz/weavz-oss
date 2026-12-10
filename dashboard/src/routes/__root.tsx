import { createRootRoute, Outlet, Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { Toaster } from '@/components/ui/sonner'
import { ThemeProvider, useTheme } from '@/lib/theme'
import { Button } from '@/components/ui/button'

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFound,
  errorComponent: ErrorFallback,
})

function RootLayout() {
  return (
    <ThemeProvider>
      <Outlet />
      <ThemedToaster />
    </ThemeProvider>
  )
}

function ThemedToaster() {
  const { resolved } = useTheme()
  return <Toaster richColors position="bottom-right" theme={resolved} />
}

function NotFound() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-6xl font-bold tracking-tight">404</h1>
      <p className="text-lg text-muted-foreground">The page you're looking for doesn't exist.</p>
      <Link to="/overview">
        <Button>Back to Dashboard</Button>
      </Link>
    </div>
  )
}

function ErrorFallback({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="text-muted-foreground max-w-md">
        {error instanceof Error ? error.message : 'An unexpected error occurred.'}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => {
            reset()
            router.invalidate()
          }}
        >
          Try Again
        </Button>
        <Link to="/overview">
          <Button>Back to Dashboard</Button>
        </Link>
      </div>
    </div>
  )
}
