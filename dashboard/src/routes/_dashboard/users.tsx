import { createFileRoute } from '@tanstack/react-router'
import { CustomerUsersPage } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/users')({ component: CustomerUsersPage })
