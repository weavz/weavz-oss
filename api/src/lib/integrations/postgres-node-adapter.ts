import { createHash } from 'node:crypto'
import postgres from 'postgres'
import { postgres as activePiecesPostgres } from '@activepieces/piece-postgres'

type Store = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

type TriggerContext = {
  auth: unknown
  propsValue: Record<string, unknown>
  store: Store
}

type PostgresAuthProps = {
  host?: unknown
  port?: unknown
  user?: unknown
  password?: unknown
  database?: unknown
  enable_ssl?: unknown
  reject_unauthorized?: unknown
  certificate?: unknown
}

type PostgresRecord = {
  id: string
  data: Record<string, unknown>
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} is required`)
  }
  return value
}

function quotePostgresIdentifier(value: unknown, label: string): string {
  const identifier = requiredString(value, label)
  if (identifier.length > 63) throw new Error(`${label} must be 63 characters or fewer`)
  return `"${identifier.replace(/"/g, '""')}"`
}

function postgresOrderDirection(value: unknown): 'ASC' | 'DESC' {
  const direction = requiredString(value, 'propsValue.order_direction').toUpperCase()
  if (direction !== 'ASC' && direction !== 'DESC') {
    throw new Error('propsValue.order_direction must be ASC or DESC')
  }
  return direction
}

export function postgresOrderValueForId(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') {
    const timestamp = Date.parse(value)
    if (!Number.isNaN(timestamp) && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      return new Date(timestamp).toISOString()
    }
    return value
  }
  return String(value)
}

export function postgresRowId(row: Record<string, unknown>, orderBy: string): string {
  const orderValue = postgresOrderValueForId(row[orderBy])
  const rowHash = createHash('md5').update(JSON.stringify(row)).digest('hex')
  return `${orderValue}|${rowHash}`
}

function postgresAuthProps(context: TriggerContext): PostgresAuthProps {
  const auth = context.auth as Record<string, unknown> | null | undefined
  const props = auth?.props && typeof auth.props === 'object'
    ? auth.props
    : auth
  if (!props || typeof props !== 'object') throw new Error('postgres/new-row requires CUSTOM_AUTH props')
  return props as PostgresAuthProps
}

export function constructPostgresNewRowQuery(
  propsValue: Record<string, unknown>,
  lastItem: unknown,
): { text: string; values: unknown[]; orderBy: string } {
  const table = propsValue.table as Record<string, unknown> | undefined
  if (!table || typeof table !== 'object') throw new Error('propsValue.table is required')

  const tableRef = `${quotePostgresIdentifier(table.table_schema, 'propsValue.table.table_schema')}.${quotePostgresIdentifier(table.table_name, 'propsValue.table.table_name')}`
  const orderBy = requiredString(propsValue.order_by, 'propsValue.order_by')
  const orderColumn = quotePostgresIdentifier(orderBy, 'propsValue.order_by')
  const direction = postgresOrderDirection(propsValue.order_direction)
  const lastOrderKey = lastItem ? String(lastItem).split('|')[0] : null

  if (!lastOrderKey) {
    return {
      text: `SELECT * FROM ${tableRef} ORDER BY ${orderColumn} ${direction} LIMIT 5`,
      values: [],
      orderBy,
    }
  }

  const comparator = direction === 'ASC' ? '<=' : '>='
  return {
    text: `SELECT * FROM ${tableRef} WHERE ${orderColumn} ${comparator} $1 ORDER BY ${orderColumn} ${direction}`,
    values: [lastOrderKey],
    orderBy,
  }
}

async function fetchPostgresRows(context: TriggerContext, lastItem: unknown): Promise<PostgresRecord[]> {
  const props = postgresAuthProps(context)
  const propsValue = context.propsValue || {}
  const enableSsl = props.enable_ssl === true
  const sql = postgres({
    host: String(props.host || ''),
    port: Number(props.port || 5432),
    username: String(props.user || ''),
    password: String(props.password || ''),
    database: String(props.database || ''),
    ssl: enableSsl
      ? {
          rejectUnauthorized: Boolean(props.reject_unauthorized),
          ca: typeof props.certificate === 'string' && props.certificate.length > 0 ? props.certificate : undefined,
        }
      : false,
    max: 1,
    idle_timeout: 1,
    connect_timeout: Math.max(1, Math.ceil(Number(propsValue.connection_timeout_ms || 30000) / 1000)),
  })

  try {
    const query = constructPostgresNewRowQuery(propsValue, lastItem)
    const rows = await sql.unsafe(query.text, query.values as any[]) as Array<Record<string, unknown>>
    return rows.map(row => ({
      id: postgresRowId(row, query.orderBy),
      data: row,
    }))
  } finally {
    await sql.end({ timeout: 5 }).catch(() => undefined)
  }
}

function withPostgresDedupeKey(record: PostgresRecord): Record<string, unknown> {
  return {
    ...record.data,
    _dedupe_key: `postgres:${record.id}`,
  }
}

function patchedNewRowTrigger(trigger: any) {
  return {
    ...trigger,
    async onEnable(context: TriggerContext) {
      const records = await fetchPostgresRows(context, null)
      if (records[0]?.id) await context.store.put('lastItem', records[0].id)
      else await context.store.delete('lastItem')
    },
    async onDisable() {},
    async run(context: TriggerContext) {
      const lastItem = await context.store.get('lastItem')
      const records = await fetchPostgresRows(context, lastItem)
      const lastItemIndex = records.findIndex(record => record.id === lastItem)
      const newRecords = !lastItem || lastItemIndex === -1 ? records : records.slice(0, lastItemIndex)
      if (records[0]?.id) await context.store.put('lastItem', records[0].id)
      return newRecords.map(withPostgresDedupeKey)
    },
    async test(context: TriggerContext) {
      const records = await fetchPostgresRows(context, null)
      return records.slice(0, 5).map(withPostgresDedupeKey)
    },
  }
}

export const postgresNodeAdapter = {
  ...activePiecesPostgres,
  metadata: () => activePiecesPostgres.metadata(),
  getAction: (actionName: string) => activePiecesPostgres.getAction(actionName),
  getTrigger(triggerName: string) {
    const trigger = activePiecesPostgres.getTrigger(triggerName)
    if (!trigger || triggerName !== 'new-row') return trigger
    return patchedNewRowTrigger(trigger)
  },
}
