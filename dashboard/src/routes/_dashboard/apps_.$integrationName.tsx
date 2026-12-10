import { createFileRoute } from '@tanstack/react-router'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { ProjectSetupBoundary } from '@/lib/project-context'
import { PersonalApps } from '@/components/personal-apps'
import { ProductAppDetail } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/apps_/$integrationName')({ component: AppPage })
function AppPage() { const { mode } = useDashboardExperience(); const { integrationName } = Route.useParams(); return mode === 'platform' ? <ProductAppDetail key={integrationName} integrationName={integrationName} /> : <ProjectSetupBoundary><PersonalApps key={integrationName} integrationName={integrationName} /></ProjectSetupBoundary> }
