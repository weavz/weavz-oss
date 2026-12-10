import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, CheckCircle2, ChevronsUpDown, CircleHelp, Loader2, UserRound, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import { api, type Connection, type EndUser } from '@/lib/api'
import { cn } from '@/lib/utils'

interface EndUserExternalIdSelectorProps {
  workspaceId: string
  value: string
  onChange: (value: string) => void
  onUserSelect?: (user: EndUser) => void
  label?: string
  description?: string
  disabled?: boolean
  connectionStatus?: {
    integrationName: string
    workspaceId: string
    authMethodKey?: string | null
    complete?: boolean
    connections: Connection[]
  }
}

function endUserLabel(user: EndUser): string {
  return user.displayName || user.email || user.externalId
}

function hasActiveUserConnection(user: EndUser, status?: EndUserExternalIdSelectorProps['connectionStatus']) {
  if (!status) return false
  return status.connections.some(connection =>
    connection.integrationName === status.integrationName &&
    connection.status === 'ACTIVE' &&
    connection.workspaceId === status.workspaceId &&
    (!status.authMethodKey || connection.authMethodKey === status.authMethodKey) &&
    (connection.endUserId === user.externalId || connection.endUserId === user.id)
  )
}

export function EndUserExternalIdSelector({
  workspaceId,
  value,
  onChange,
  onUserSelect,
  label = 'End user',
  description,
  disabled = false,
  connectionStatus,
}: EndUserExternalIdSelectorProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(Boolean(workspaceId))
  const [endUsers, setEndUsers] = useState<EndUser[]>([])
  const [selectedUser, setSelectedUser] = useState<EndUser | null>(null)
  const [search, setSearch] = useState('')
  const [total, setTotal] = useState<number | null>(null)
  const [workspaceTotal, setWorkspaceTotal] = useState<number | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const selectorId = useId()
  const selectorRef = useRef<HTMLButtonElement>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const returnFocusAfterRetry = useRef(false)

  useEffect(() => {
    returnFocusAfterRetry.current = false
    setOpen(false); setSearch(''); setEndUsers([]); setSelectedUser(null)
    setTotal(null); setWorkspaceTotal(null); setLoadError(false)
  }, [workspaceId])

  useEffect(() => {
    if (!workspaceId) {
      setEndUsers([])
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    setLoadError(false)
    setEndUsers([])
    const query = search.trim()
    const timer = window.setTimeout(() => {
      void api.endUsers.list(workspaceId, { search: query || undefined, limit: 50 })
        .then(data => {
          if (cancelled) return
          setEndUsers(data.endUsers)
          setTotal(data.total)
          if (!query) setWorkspaceTotal(data.total)
        })
        .catch(() => { if (!cancelled) { setEndUsers([]); setTotal(null); setLoadError(true) } })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, query ? 250 : 0)

    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [workspaceId, search, retry])

  useEffect(() => {
    if (!loading && returnFocusAfterRetry.current) {
      returnFocusAfterRetry.current = false
      if (loadError) retryRef.current?.focus()
      else if (workspaceTotal === 0) wrapperRef.current?.focus()
      else selectorRef.current?.focus()
    }
  }, [loading, loadError, workspaceTotal])

  const visibleUsers = useMemo(() => endUsers.filter(user => user.workspaceId === workspaceId), [endUsers, workspaceId])
  const selected = useMemo(
    () => visibleUsers.find(user => user.externalId === value) || (selectedUser?.workspaceId === workspaceId && selectedUser.externalId === value ? selectedUser : undefined),
    [visibleUsers, selectedUser, value, workspaceId],
  )
  const buttonText = selected
    ? endUserLabel(selected)
    : value || (loading ? 'Loading end users...' : 'Select end user')
  const isDisabled = disabled || !workspaceId || (!open && workspaceTotal === null) || (!open && workspaceTotal === 0)

  return (
    <div ref={wrapperRef} tabIndex={-1} className="space-y-1.5">
      <Label htmlFor={selectorId} className="text-xs text-muted-foreground">{label}</Label>
      <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setSearch('') }}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            id={selectorId}
            ref={selectorRef}
            variant="outline"
            role="combobox"
            disabled={isDisabled}
            className="h-8 w-full justify-between text-xs"
          >
            <span className="min-w-0 truncate">{buttonText}</span>
            {loading ? (
              <Loader2 className="ml-2 size-3.5 shrink-0 animate-spin opacity-60" />
            ) : (
              <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[320px] p-0" align="start">
          <Command shouldFilter={false}>
            <div ref={searchContainerRef}><CommandInput aria-label="Search end users" placeholder="Search end users..." value={search} onValueChange={setSearch} maxLength={200} /></div>
            <CommandList>
              {loading ? <p role="status" className="px-3 py-4 text-sm text-muted-foreground">Searching end users…</p> : loadError ? <p role="alert" className="px-3 py-4 text-sm text-destructive">End users could not load.</p> : <CommandEmpty>No end users found.</CommandEmpty>}
              <CommandGroup>
                {visibleUsers.map(user => {
                  const connected = hasActiveUserConnection(user, connectionStatus)
                  return (
                    <CommandItem
                      key={user.id}
                      value={`${endUserLabel(user)} ${user.email || ''} ${user.externalId}`}
                      onSelect={() => {
                        setSelectedUser(user)
                        onUserSelect?.(user)
                        onChange(user.externalId)
                        setOpen(false)
                        setSearch('')
                      }}
                    >
                      <UserRound className="mr-2 size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{endUserLabel(user)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{user.externalId}</span>
                      </span>
                      {connectionStatus && (
                        <Badge variant="outline" className="ml-2 shrink-0 gap-1 text-[10px] font-normal">
                          {connected ? (
                            <CheckCircle2 className="size-3 text-emerald-500" />
                          ) : connectionStatus.complete === false ? (
                            <CircleHelp className="size-3 text-muted-foreground" />
                          ) : (
                            <XCircle className="size-3 text-muted-foreground" />
                          )}
                          {connected ? 'Account found' : connectionStatus.complete === false ? 'Status unknown' : 'No active account found'}
                        </Badge>
                      )}
                      <Check className={cn('ml-2 size-3.5', value === user.externalId ? 'opacity-100' : 'opacity-0')} />
                    </CommandItem>
                  )
                })}
              </CommandGroup>
              {!loading && !loadError && total !== null && total > visibleUsers.length && <p className="px-3 py-2 text-xs text-muted-foreground">Showing {visibleUsers.length} of {total}. Search to narrow the results.</p>}
            </CommandList>
          </Command>
          {loadError && <div className="border-t px-3 py-2"><button type="button" className="rounded text-sm text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { searchContainerRef.current?.querySelector('input')?.focus(); setRetry(value => value + 1) }}>Try again</button></div>}
        </PopoverContent>
      </Popover>
      {loadError && !open && <div role="alert" className="flex flex-wrap items-center gap-2 text-[11px] text-destructive"><span>Could not load end users.</span><button ref={retryRef} type="button" className="rounded underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { returnFocusAfterRetry.current = true; setRetry(value => value + 1) }}>Try again</button></div>}
      {!loadError && workspaceTotal === 0 && !loading ? (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Add an end user to this workspace before testing per-user resolution.
        </p>
      ) : description ? (
        <p className="text-[11px] leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
  )
}
