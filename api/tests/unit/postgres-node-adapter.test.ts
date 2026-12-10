import { describe, expect, it } from 'vitest'
import {
  constructPostgresNewRowQuery,
  postgresOrderValueForId,
  postgresRowId,
} from '../../src/lib/integrations/postgres-node-adapter'

describe('postgres node adapter', () => {
  it('keeps numeric order values numeric for LAST_ITEM ids', () => {
    expect(postgresOrderValueForId(1)).toBe('1')
    expect(postgresRowId({ id: 1, value: 'baseline' }, 'id')).toMatch(/^1\|[0-9a-f]{32}$/)
  })

  it('normalizes timestamp-like order values to ISO strings', () => {
    expect(postgresOrderValueForId('2026-05-12 11:30:00Z')).toBe('2026-05-12T11:30:00.000Z')
    expect(postgresOrderValueForId('plain text')).toBe('plain text')
  })

  it('builds parameterized follow-up polling queries', () => {
    const query = constructPostgresNewRowQuery({
      table: { table_schema: 'public', table_name: 'native_trigger' },
      order_by: 'id',
      order_direction: 'DESC',
    }, '1|abc')

    expect(query).toEqual({
      text: 'SELECT * FROM "public"."native_trigger" WHERE "id" >= $1 ORDER BY "id" DESC',
      values: ['1'],
      orderBy: 'id',
    })
  })
})
