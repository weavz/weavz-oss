import { createFileRoute } from '@tanstack/react-router'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { ProjectSetupBoundary } from '@/lib/project-context'
import { PersonalApps } from '@/components/personal-apps'
import { ProductAppsPage } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/apps')({ component: AppsPage })
function AppsPage() {
  const { mode } = useDashboardExperience()
  return mode === 'platform' ? <ProductAppsPage /> : <ProjectSetupBoundary><PersonalApps onboarding={new URLSearchParams(window.location.search).get('onboarding') === 'personal'} /></ProjectSetupBoundary>
}
