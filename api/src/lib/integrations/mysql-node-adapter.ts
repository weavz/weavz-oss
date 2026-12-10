import mysql from 'mysql2/promise'
import { mysql as activePiecesMysql } from '@activepieces/piece-mysql'

type MysqlAuthProps = {
  host?: unknown
  port?: unknown
  user?: unknown
  password?: unknown
  database?: unknown
}

type ActionContext = {
  auth: unknown
  propsValue: Record<string, unknown>
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} is required`)
  }
  return value
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function asNumber(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} must be a non-negative number`)
  return number
}

function asStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.trim().length === 0)) {
    throw new Error(`${label} must be an array of strings`)
  }
  return value
}

export function mysqlIdentifier(value: unknown, label: string): string {
  return mysql.escapeId(requiredString(value, label))
}

function mysqlAuthProps(context: ActionContext): MysqlAuthProps {
  const auth = context.auth as Record<string, unknown> | null | undefined
  const props = auth?.props && typeof auth.props === 'object' ? auth.props : auth
  if (!props || typeof props !== 'object') throw new Error('mysql action requires CUSTOM_AUTH props')
  return props as MysqlAuthProps
}

async function connectMysql(context: ActionContext) {
  const props = mysqlAuthProps(context)
  const input = context.propsValue || {}
  return mysql.createConnection({
    host: String(props.host || ''),
    port: asNumber(props.port, 3306, 'auth.props.port'),
    user: String(props.user || ''),
    password: String(props.password || ''),
    database: props.database ? String(props.database) : undefined,
    timezone: input.timezone ? String(input.timezone) : undefined,
  })
}

function valuesObject(value: unknown, label: string): { obj: Record<string, unknown>; fields: string[] } {
  const obj = asObject(value, label)
  const fields = Object.keys(obj)
  if (fields.length === 0) throw new Error(`${label} must include at least one field`)
  return { obj, fields }
}

export function constructMysqlFindRowsQuery(input: Record<string, unknown>): { text: string; values: unknown[] } {
  const columns = input.columns === undefined || input.columns === null
    ? ['*']
    : asStringArray(input.columns, 'propsValue.columns')
  const columnSql = columns.map(column => column === '*' ? '*' : mysqlIdentifier(column, 'propsValue.columns')).join(',')
  return {
    text: `SELECT ${columnSql} FROM ${mysqlIdentifier(input.table, 'propsValue.table')} WHERE ${requiredString(input.condition, 'propsValue.condition')};`,
    values: Array.isArray(input.args) ? input.args : [],
  }
}

function patchedMysqlAction(actionName: string, action: any) {
  return {
    ...action,
    async run(context: ActionContext) {
      const input = context.propsValue || {}
      const connection = await connectMysql(context)
      try {
        if (actionName === 'execute_query') {
          if (typeof input.query !== 'string' || input.query.trim().length === 0) throw new Error('propsValue.query is required')
          if (input.args !== undefined && !Array.isArray(input.args)) throw new Error('propsValue.args must be an array when provided')
          const [results] = await connection.query(input.query, input.args || [])
          return Array.isArray(results) ? { results } : results
        }

        if (actionName === 'get_tables') {
          const [rows] = await connection.query('SHOW TABLES;')
          const tables = Array.isArray(rows)
            ? rows.map(row => (row as Record<string, unknown>)[Object.keys(row as Record<string, unknown>)[0]]).filter(value => typeof value === 'string')
            : []
          return { tables }
        }

        if (actionName === 'find_rows') {
          if (input.args !== undefined && !Array.isArray(input.args)) throw new Error('propsValue.args must be an array when provided')
          const query = constructMysqlFindRowsQuery(input)
          const [results] = await connection.query(query.text, query.values)
          return { results }
        }

        if (actionName === 'insert_row') {
          const { obj, fields } = valuesObject(input.values, 'propsValue.values')
          const columnSql = fields.map(field => mysqlIdentifier(field, 'propsValue.values')).join(',')
          const placeholderSql = fields.map(() => '?').join(',')
          const values = fields.map(field => obj[field])
          const [result] = await connection.query(
            `INSERT INTO ${mysqlIdentifier(input.table, 'propsValue.table')} (${columnSql}) VALUES (${placeholderSql});`,
            values,
          )
          return result
        }

        if (actionName === 'update_row') {
          const { obj, fields } = valuesObject(input.values, 'propsValue.values')
          const setSql = fields.map(field => `${mysqlIdentifier(field, 'propsValue.values')}=?`).join(',')
          const values = [...fields.map(field => obj[field]), input.search_value]
          const [result] = await connection.query(
            `UPDATE ${mysqlIdentifier(input.table, 'propsValue.table')} SET ${setSql} WHERE ${mysqlIdentifier(input.search_column, 'propsValue.search_column')}=?;`,
            values,
          )
          return result
        }

        if (actionName === 'delete_row') {
          const [result] = await connection.query(
            `DELETE FROM ${mysqlIdentifier(input.table, 'propsValue.table')} WHERE ${mysqlIdentifier(input.search_column, 'propsValue.search_column')}=?;`,
            [input.search_value],
          )
          return result
        }

        return action.run(context)
      } finally {
        await connection.end().catch(() => undefined)
      }
    },
  }
}

const PATCHED_ACTIONS = new Set(['execute_query', 'find_rows', 'insert_row', 'update_row', 'delete_row', 'get_tables'])

export const mysqlNodeAdapter = {
  ...activePiecesMysql,
  metadata: () => activePiecesMysql.metadata(),
  getTrigger: (triggerName: string) => activePiecesMysql.getTrigger(triggerName),
  getAction(actionName: string) {
    const action = activePiecesMysql.getAction(actionName)
    if (!action || !PATCHED_ACTIONS.has(actionName)) return action
    return patchedMysqlAction(actionName, action)
  },
}
