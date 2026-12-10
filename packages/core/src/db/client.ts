import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js'

export function createDb(connectionString: string) {
  const sql = postgres(connectionString, {
    max: 5,
    prepare: false,
  })
  return drizzle(sql, { schema }) satisfies Database
}

// The query-builder API is shared by both runtimes; raw execute() results are
// driver-specific (Postgres.js rows or node-postgres QueryResult).
export type Database = PgDatabase<PostgresJsQueryResultHKT | NodePgQueryResultHKT, typeof schema>
