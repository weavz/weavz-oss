import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from './schema'
import type { Database } from './client'

/** Create inside the request: Hyperdrive owns the persistent origin pool. */
export function createCfDb(connectionString: string) {
  // Drizzle's Postgres.js adapter uses unsafe(), which disables prepared
  // statements. That protocol path is unsupported by Hyperdrive's transaction
  // pool. Use its supported node-postgres adapter in Workers instead.
  // https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm/
  // Let the adapter construct its own Pool so transaction checkout uses the
  // exact same Pool constructor, even in minified bundles or duplicate installs.
  return drizzle({ connection: { connectionString, max: 5 }, schema }) satisfies Database
}
