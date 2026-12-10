import { toast } from 'sonner'
import { ApiError } from '@/lib/api'
import { formatApiErrorMessage } from '@/lib/api-error-messages'

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return formatApiErrorMessage(error.code, error.rawMessage, fallback)
  }

  return fallback
}

export function toastApiError(error: unknown, fallback: string) {
  toast.error(getApiErrorMessage(error, fallback))
}
