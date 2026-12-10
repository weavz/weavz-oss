import { createFileRoute } from '@tanstack/react-router'
import { PersonalHome } from '@/components/personal-home'
import { ProductGettingStarted } from '@/components/product-getting-started'
import { useDashboardExperience } from '@/lib/dashboard-experience'
export const Route = createFileRoute('/_dashboard/overview')({ component: OverviewPage })
function OverviewPage() { const { mode } = useDashboardExperience(); return mode === 'my-ai' ? <PersonalHome /> : <ProductGettingStarted /> }
