import { createFileRoute } from '@tanstack/react-router'
import { PersonalHome } from '@/components/personal-home'
export const Route = createFileRoute('/_dashboard/ai-clients')({ component: AiClientsPage })
function AiClientsPage() { return <PersonalHome clientsOnly /> }
