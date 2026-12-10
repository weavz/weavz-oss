import { createFileRoute } from '@tanstack/react-router'
import { CustomerUserDetailPage } from '@/components/product-project-pages'
export const Route = createFileRoute('/_dashboard/users_/$userId')({ component: UserPage })
function UserPage() { const { userId } = Route.useParams(); return <CustomerUserDetailPage key={userId} userId={userId} /> }
