import { HTTPException } from 'hono/http-exception'
import { isCoreAuthHttpException } from '@weavz/core/auth'

/** Preserve status across the separately resolved, trusted API/core Hono classes. */
export function isApiHttpException(error: unknown): error is HTTPException {
  return error instanceof HTTPException || isCoreAuthHttpException(error)
}
