import { describe, expect, it } from 'vitest'
import { constructMysqlFindRowsQuery, mysqlIdentifier } from '../../src/lib/integrations/mysql-node-adapter'

describe('mysql node adapter', () => {
  it('escapes MySQL identifiers', () => {
    expect(mysqlIdentifier('orders', 'table')).toBe('`orders`')
    expect(mysqlIdentifier('odd`name', 'column')).toBe('`odd``name`')
  })

  it('builds parameterized find_rows queries', () => {
    expect(constructMysqlFindRowsQuery({
      table: 'native_rows',
      condition: 'value = ?',
      args: ['row-1'],
      columns: ['id', 'value', 'number_value'],
    })).toEqual({
      text: 'SELECT `id`,`value`,`number_value` FROM `native_rows` WHERE value = ?;',
      values: ['row-1'],
    })
  })

  it('supports wildcard column selection explicitly', () => {
    expect(constructMysqlFindRowsQuery({
      table: 'native_rows',
      condition: 'id > ?',
      args: [0],
      columns: ['*'],
    })).toEqual({
      text: 'SELECT * FROM `native_rows` WHERE id > ?;',
      values: [0],
    })
  })
})
