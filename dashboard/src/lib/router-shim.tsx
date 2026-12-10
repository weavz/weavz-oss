import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
} from 'react'

type Params = Record<string, string>

type RouteOptions = {
  component?: ComponentType
  notFoundComponent?: ComponentType
  errorComponent?: ComponentType<ErrorComponentProps>
}

type RouteUpdate = {
  id?: string
  path?: string
  getParentRoute?: () => RouteObject
}

type RouteChildren = Record<string, RouteObject>

type RouteObject = {
  id?: string
  path?: string
  options: RouteOptions
  children: RouteChildren
  update: (update: RouteUpdate) => RouteObject
  _addFileChildren: (children: RouteChildren) => RouteObject
  _addFileTypes: <T>() => RouteObject
  useParams: () => Params
}

type Router = {
  routeTree: RouteObject
  navigate: (options: NavigateOptions) => void
  invalidate: () => void
}

type SearchValue = string | number | boolean | null | undefined
type SearchInput = string | URLSearchParams | Record<string, SearchValue>

type NavigateOptions = {
  to: string
  params?: Params
  search?: SearchInput
  replace?: boolean
}

export type ErrorComponentProps = {
  error: unknown
  reset: () => void
}

export interface Register {}
export interface FileRoutesByPath {}

const RouterContext = createContext<Router | null>(null)
const OutletContext = createContext<ReactNode>(null)
const ParamsContext = createContext<Params>({})
const LocationContext = createContext({ pathname: '/', search: '' })

export function createRootRoute(options: RouteOptions): RouteObject {
  return createRoute(options)
}

export function createFileRoute(_path: string) {
  return (options: RouteOptions): RouteObject => createRoute(options)
}

export function createRouter({ routeTree }: { routeTree: RouteObject; defaultPreload?: string }): Router {
  return {
    routeTree,
    navigate: () => undefined,
    invalidate: () => undefined,
  }
}

export function RouterProvider({ router }: { router: Router }) {
  const [location, setLocation] = useState(() => ({
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  }))

  const navigate = useCallback((options: NavigateOptions) => {
    const href = resolveTo(options.to, options.params, options.search)
    if (href === `${window.location.pathname}${window.location.search}`) return
    if (options.replace) {
      window.history.replaceState(null, '', href)
    } else {
      window.history.pushState(null, '', href)
    }
    setLocation({
      pathname: window.location.pathname || '/',
      search: window.location.search || '',
    })
  }, [])

  useEffect(() => {
    const onPopState = () => setLocation({
      pathname: window.location.pathname || '/',
      search: window.location.search || '',
    })
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const liveRouter = useMemo<Router>(() => ({
    routeTree: router.routeTree,
    navigate,
    invalidate: () => setLocation({
      pathname: window.location.pathname || '/',
      search: window.location.search || '',
    }),
  }), [navigate, router.routeTree])

  const match = useMemo(() => matchRoute(router.routeTree, location.pathname), [location.pathname, router.routeTree])
  const RootNotFound = router.routeTree.options.notFoundComponent

  return (
    <RouterContext.Provider value={liveRouter}>
      <LocationContext.Provider value={location}>
        <ParamsContext.Provider value={match.params}>
          {match.branch.length > 0
            ? renderBranch(match.branch, 0)
            : RootNotFound
              ? <RootNotFound />
              : null}
        </ParamsContext.Provider>
      </LocationContext.Provider>
    </RouterContext.Provider>
  )
}

export function Link({
  to,
  params,
  search,
  children,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; params?: Params; search?: SearchInput }) {
  const router = useRouter()
  const href = resolveTo(to, params, search)

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      props.target
    ) {
      return
    }
    event.preventDefault()
    router.navigate({ to, params, search })
  }

  return (
    <a {...props} href={href} onClick={handleClick}>
      {children}
    </a>
  )
}

export function Navigate({ to, params, search, replace = true }: NavigateOptions) {
  const router = useRouter()
  useEffect(() => {
    router.navigate({ to, params, search, replace })
  }, [params, replace, router, search, to])
  return null
}

export function Outlet() {
  return <>{useContext(OutletContext)}</>
}

export function useNavigate() {
  const router = useRouter()
  return router.navigate
}

export function useRouter() {
  const router = useContext(RouterContext)
  if (!router) throw new Error('Router is not mounted')
  return router
}

export function useLocation() {
  return useContext(LocationContext)
}

export function useParams(_options?: { from?: string }) {
  return useContext(ParamsContext)
}

function createRoute(options: RouteOptions): RouteObject {
  const route: RouteObject = {
    options,
    children: {},
    update(update: RouteUpdate) {
      route.id = update.id ?? route.id
      route.path = update.path ?? route.path
      return route
    },
    _addFileChildren(children: RouteChildren) {
      route.children = children
      return route
    },
    _addFileTypes<T>() {
      return route
    },
    useParams() {
      return useParams()
    },
  }
  return route
}

function renderBranch(branch: RouteObject[], index: number): ReactNode {
  const route = branch[index]
  if (!route) return null
  const Component = route.options.component ?? Outlet
  const child = renderBranch(branch, index + 1)
  return (
    <RouteErrorBoundary key={route.id ?? index} ErrorComponent={route.options.errorComponent}>
      <OutletContext.Provider value={child}>
        <Component />
      </OutletContext.Provider>
    </RouteErrorBoundary>
  )
}

class RouteErrorBoundary extends React.Component<
  { ErrorComponent?: ComponentType<ErrorComponentProps>; children: ReactNode },
  { error: unknown }
> {
  state = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  render() {
    if (this.state.error) {
      const ErrorComponent = this.props.ErrorComponent
      if (!ErrorComponent) return null
      return (
        <ErrorComponent
          error={this.state.error}
          reset={() => this.setState({ error: null })}
        />
      )
    }
    return this.props.children
  }
}

function matchRoute(routeTree: RouteObject, pathname: string): { branch: RouteObject[]; params: Params } {
  const result = matchChildren(routeTree, pathname)
  if (!result) return { branch: [], params: {} }
  return { branch: [routeTree, ...result.branch], params: result.params }
}

function matchChildren(route: RouteObject, pathname: string): { branch: RouteObject[]; params: Params } | null {
  for (const child of Object.values(route.children)) {
    if (!child.path) {
      const nested = matchChildren(child, pathname)
      if (nested) return { branch: [child, ...nested.branch], params: nested.params }
      continue
    }

    const params = matchPath(child.path, pathname)
    if (params) return { branch: [child], params }
  }

  return null
}

function matchPath(pattern: string, pathname: string): Params | null {
  const patternParts = trimSlashes(pattern).split('/').filter(Boolean)
  const pathParts = trimSlashes(pathname).split('/').filter(Boolean)
  if (pattern === '/' && pathname === '/') return {}
  if (patternParts.length !== pathParts.length) return null

  const params: Params = {}
  for (let i = 0; i < patternParts.length; i++) {
    const patternPart = patternParts[i]
    const pathPart = pathParts[i]
    if (patternPart.startsWith('$')) {
      params[patternPart.slice(1)] = decodeURIComponent(pathPart)
      continue
    }
    if (patternPart !== pathPart) return null
  }
  return params
}

function resolveTo(to: string, params?: Params, search?: SearchInput) {
  let href = to
  for (const [key, value] of Object.entries(params ?? {})) {
    href = href.replace(`$${key}`, encodeURIComponent(value))
  }
  const searchString = normalizeSearch(search)
  if (searchString) {
    href += href.includes('?') ? `&${searchString}` : `?${searchString}`
  }
  return href
}

function normalizeSearch(search?: SearchInput) {
  if (!search) return ''
  if (typeof search === 'string') return search.replace(/^\?/, '')
  if (search instanceof URLSearchParams) return search.toString()
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  return params.toString()
}

function trimSlashes(value: string) {
  return value.replace(/^\/+|\/+$/g, '')
}
