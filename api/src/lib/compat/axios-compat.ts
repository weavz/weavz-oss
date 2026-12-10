/**
 * CF Workers-compatible drop-in replacement for the `axios` package.
 *
 * Axios default adapter order is ['xhr', 'http', 'fetch']. On CF Workers with
 * nodejs_compat, the Node.js `http` module partially resolves (imports succeed)
 * but doesn't work for actual HTTP requests — causing hangs. This wrapper
 * forces the 'fetch' adapter which uses native CF Workers fetch().
 *
 * The alias "axios" → this file intercepts ALL require('axios') / import 'axios'
 * calls, including from @activepieces/pieces-common httpClient. The import from
 * 'axios/lib/axios.js' (sub-path) is NOT caught by the alias, avoiding recursion.
 */

// @ts-expect-error — importing from sub-path to avoid circular alias
import axios from 'axios/unsafe/axios.js'

// Force fetch adapter globally — affects all instances created via axios.create()
axios.defaults.adapter = 'fetch'

// Re-export everything exactly as the real axios module does
const {
  Axios,
  AxiosError,
  CanceledError,
  isCancel,
  CancelToken,
  VERSION,
  all,
  Cancel,
  isAxiosError,
  spread,
  toFormData,
  AxiosHeaders,
  HttpStatusCode,
  formToJSON,
  getAdapter,
  mergeConfig,
} = axios

export {
  axios as default,
  Axios,
  AxiosError,
  CanceledError,
  isCancel,
  CancelToken,
  VERSION,
  all,
  Cancel,
  isAxiosError,
  spread,
  toFormData,
  AxiosHeaders,
  HttpStatusCode,
  formToJSON,
  getAdapter,
  mergeConfig,
}
