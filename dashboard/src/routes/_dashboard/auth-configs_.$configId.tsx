import { createFileRoute } from '@tanstack/react-router'
import { AuthConfigurationDetailPage } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/auth-configs_/$configId')({ component: ConfigurationPage })
function ConfigurationPage() { const { configId } = Route.useParams(); return <AuthConfigurationDetailPage key={configId} configId={configId} /> }
