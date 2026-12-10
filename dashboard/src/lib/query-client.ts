import { QueryClient } from '@tanstack/react-query'
import { clearDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
})

export function clearDashboardClientState() {
  clearDashboardRouteCache()
  queryClient.clear()
}
