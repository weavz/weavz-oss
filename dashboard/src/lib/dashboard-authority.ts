import { createContext, useContext } from 'react'
export const DASHBOARD_AUTHORITY_CHANGED_EVENT = 'weavz:organization-authority-changed'
export const DashboardAuthorityContext = createContext<string | null>(null)
export const DashboardIdentityContext = createContext<{ userId: string; orgId: string } | null>(null)
export function useCanManageOrganization() {
  const role = useContext(DashboardAuthorityContext)
  return role?.split(',').some(value => ['owner', 'admin'].includes(value.trim())) ?? false
}
