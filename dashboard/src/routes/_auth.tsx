import { createFileRoute, Outlet } from '@tanstack/react-router'
import { ArrowLeft, BookOpen, FileText } from 'lucide-react'
import { LogoFull } from '@/components/logo'

export const Route = createFileRoute('/_auth')({
  component: AuthLayout,
})

const MARKETING_HOME_URL = 'https://weavz.io'
const MARKETING_RETURN_PARAM = 'marketingReturnTo'

function isWeavzMarketingUrl(url: URL) {
  const hostname = url.hostname.toLowerCase()
  const productionHost = hostname === 'weavz.io' || hostname === 'www.weavz.io'
  const localMarketingHost =
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') &&
    (!url.port || url.port === '3002')

  return (url.protocol === 'https:' && productionHost) || (url.protocol === 'http:' && localMarketingHost)
}

function getBackToWeavzUrl() {
  if (typeof window === 'undefined') return MARKETING_HOME_URL

  const candidates = [
    new URLSearchParams(window.location.search).get(MARKETING_RETURN_PARAM),
    document.referrer,
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const url = new URL(candidate, MARKETING_HOME_URL)
      if (isWeavzMarketingUrl(url)) return url.toString()
    } catch {
      // Ignore malformed or non-URL values.
    }
  }

  return MARKETING_HOME_URL
}

function AuthLayout() {
  const backToWeavzUrl = getBackToWeavzUrl()

  return (
    <div className="relative flex min-h-svh overflow-hidden bg-background text-foreground">
      <a
        href={backToWeavzUrl}
        className="absolute left-4 top-4 z-20 inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-background/75 px-3.5 text-[13px] font-medium text-muted-foreground shadow-sm backdrop-blur transition-colors hover:border-primary/35 hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <ArrowLeft className="size-4" />
        Back to Weavz
      </a>

      <div className="relative hidden overflow-hidden border-r border-border bg-background dark:bg-[#0B0A08] lg:flex lg:w-[46%] xl:w-[43%]">
        <div
          className="absolute inset-0 opacity-[0.22] dark:opacity-[0.13]"
          style={{
            backgroundImage: `
              linear-gradient(90deg, color-mix(in oklch, var(--foreground) 10%, transparent) 1px, transparent 1px),
              linear-gradient(180deg, color-mix(in oklch, var(--foreground) 8%, transparent) 1px, transparent 1px)
            `,
            backgroundSize: '36px 36px',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `
              radial-gradient(circle at 18% 16%, color-mix(in oklch, var(--primary) 26%, transparent), transparent 34%),
              radial-gradient(circle at 92% 12%, color-mix(in oklch, var(--primary) 8%, transparent), transparent 38%),
              linear-gradient(135deg, color-mix(in oklch, var(--primary) 10%, var(--background)), var(--background) 70%)
            `,
          }}
        />
        <div className="absolute inset-0 hidden dark:block bg-[radial-gradient(circle_at_17%_18%,rgba(208,128,79,0.22),transparent_34%),linear-gradient(140deg,rgba(208,128,79,0.12),transparent_40%),linear-gradient(90deg,#0B0A08,#100C09_78%,#0B0A08)]" />
        <div
          className="absolute inset-0 opacity-[0.018] dark:opacity-[0.025]"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
          }}
        />

        <div className="relative z-10 flex min-h-svh w-full flex-col justify-between px-10 pb-8 pt-20 xl:px-14">
          <div>
            <a
              href={backToWeavzUrl}
              className="inline-flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAAC7A]/60"
              aria-label="Go to Weavz landing page"
            >
              <img
                src="/weavz-mark.svg"
                alt=""
                className="size-11 drop-shadow-[0_0_24px_rgba(208,128,79,0.28)]"
              />
              <span className="text-[21px] font-semibold tracking-normal text-foreground">Weavz</span>
            </a>

            <div className="mt-20 max-w-[440px]">
              <p className="text-[12px] font-semibold uppercase tracking-normal text-primary/80">
                Governed app access
              </p>
              <h1 className="mt-4 text-[38px] font-semibold leading-[1.08] tracking-normal text-foreground xl:text-[44px]">
                Connect apps, credentials, tools, and audit for your agents.
              </h1>
            </div>
          </div>

          <div className="flex items-center justify-between gap-6 text-[12px] font-medium text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <a href="https://weavz.io/docs" className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
                <BookOpen className="size-3.5" />
                Docs
              </a>
              <a href="https://weavz.io/terms" className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
                <FileText className="size-3.5" />
                Terms
              </a>
              <a href="https://weavz.io/privacy" className="transition-colors hover:text-foreground">
                Privacy
              </a>
            </div>
            <span className="shrink-0 text-muted-foreground/80">&copy; {new Date().getFullYear()} Weavz</span>
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col bg-card dark:bg-[#100C09]">
        <div
          className="pointer-events-none absolute inset-y-0 right-0 hidden w-[54%] opacity-[0.18] lg:block"
          style={{
            backgroundImage: 'linear-gradient(90deg, transparent, color-mix(in oklch, var(--primary) 8%, transparent)), linear-gradient(180deg, color-mix(in oklch, var(--foreground) 4%, transparent) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 36px 36px',
          }}
        />
        <div className="relative flex flex-1 items-center justify-center px-5 pb-10 pt-24 lg:pt-10">
          <div className="w-full max-w-[380px]">
            <div className="mb-10 flex justify-center lg:hidden">
              <a
                href={backToWeavzUrl}
                className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAAC7A]/60"
                aria-label="Go to Weavz landing page"
              >
                <LogoFull size="lg" />
              </a>
            </div>
            <Outlet />
          </div>
        </div>

        <div className="relative pb-5 text-center lg:hidden">
          <div className="flex justify-center gap-4 text-[11.5px] font-medium text-muted-foreground">
            <a href="https://weavz.io/docs" className="transition-colors hover:text-foreground">Docs</a>
            <a href="https://weavz.io/terms" className="transition-colors hover:text-foreground">Terms</a>
            <a href="https://weavz.io/privacy" className="transition-colors hover:text-foreground">Privacy</a>
          </div>
        </div>
      </div>
    </div>
  )
}
