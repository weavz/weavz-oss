import { createFileRoute } from '@tanstack/react-router'
import { AuthConfigurationsPage } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/auth-configs')({ component: AuthConfigurationsPage })
