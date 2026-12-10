import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { FileInfo, FileType, parseList } from 'basic-ftp'

const source = readFileSync(new URL('../../../workers/native-executor/container-server.mjs', import.meta.url), 'utf8')

function nativeFunction(name: string): string {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'))
  if (start < 0) throw new Error(`Native function not found: ${name}`)
  const following = source.slice(start + 1).search(/\n(?:async )?function /)
  return following < 0 ? source.slice(start) : source.slice(start, start + 1 + following)
}

function listFixture(contents: unknown[], protocol = 'ftp') {
  const client = { list: vi.fn(async () => contents), close: vi.fn(), end: vi.fn(async () => {}) }
  // Exercise the shipped handler with the package's real FileInfo getters and
  // parsed listings, replacing only the provider connection and error output.
  const handler = new Function('connectFileTransferClient', 'errorOutput', `
    ${['asObject', 'requiredString', 'fileTransferAuth', 'closeFileTransferClient', 'ftpPermissions', 'executeSftpListFolderContents'].map(nativeFunction).join('\n')}
    return executeSftpListFolderContents
  `)(async () => ({ protocol, client }), (error: Error) => ({ error: error.message }))
  const execute = () => handler({ auth: { type: 'CUSTOM_AUTH', props: {} }, input: { directoryPath: '/inbox' } })
  return { client, execute }
}

describe('native FTP listing compatibility', () => {
  it('maps real FileInfo files, directories and symbolic links to their matching types', async () => {
    const rows = [FileType.File, FileType.Directory, FileType.SymbolicLink].map((type, index) => {
      const item = new FileInfo(`item-${index}`)
      item.type = type
      return item
    })
    const { client, execute } = listFixture(rows)
    const result = await execute()
    expect(result.status).toBe('success')
    expect(result.contents.map((item: { type: string }) => item.type)).toEqual(['-', 'd', 'l'])
    expect(client.list).toHaveBeenCalledWith('/inbox')
    expect(client.close).toHaveBeenCalledOnce()
  })

  it.each([
    ['Unix', '-rw-r--r-- 1 owner group 42 Jan 1 2020 file.txt\r\ndrwxr-xr-x 2 owner group 4096 Jan 1 2020 folder\r\nlrwxrwxrwx 1 owner group 8 Jan 1 2020 shortcut -> file.txt\r\n', ['-', 'd', 'l']],
    ['MLSD', 'type=file;size=5;modify=20261114010000; data.txt\r\ntype=dir;modify=20261114010000; folder\r\n', ['-', 'd']],
    ['DOS', '01-01-20  01:00PM       <DIR>          folder\r\n01-01-20  01:00PM                    5 file.txt\r\n', ['d', '-']],
  ])('retains the types and names from an actual %s listing parser', async (_format, listing, types) => {
    const rows = parseList(listing as string)
    const { execute } = listFixture(rows)
    const result = await execute()
    expect(result.contents.map((item: { type: string }) => item.type)).toEqual(types)
    expect(result.contents.map((item: { name: string }) => item.name)).toEqual(rows.map(item => item.name))
    expect(result.contents.map((item: { size: number }) => item.size)).toEqual(rows.map(item => item.size))
  })

  it('maps actual Unix permission bitmasks without guessing unknown listing dates', async () => {
    const rows = parseList('-rwx--xr-- 1 owner group 42 Jan 1 2020 executable.txt\r\n-rw------- 1 owner group 5 Jan 1 2020 private.txt\r\n')
    const { execute } = listFixture(rows)
    const result = await execute()
    expect(result.contents).toMatchObject([
      { name: 'executable.txt', rights: { user: 'rwx', group: 'x', other: 'r' }, modifyTime: undefined, accessTime: undefined },
      { name: 'private.txt', rights: { user: 'rw', group: '', other: '' }, modifyTime: undefined, accessTime: undefined },
    ])
  })

  it('normalizes actual MLSD modification dates to epoch milliseconds and leaves absent rights empty', async () => {
    const rows = parseList('type=file;size=5;modify=20261114010000; data.txt\r\n')
    expect(rows[0].modifiedAt).toBeInstanceOf(Date)
    const { execute } = listFixture(rows)
    expect((await execute()).contents).toEqual([
      { type: '-', name: 'data.txt', size: 5, modifyTime: Date.parse('2026-11-14T01:00:00Z'), accessTime: Date.parse('2026-11-14T01:00:00Z'), rights: { user: '', group: '', other: '' }, owner: '', group: '' },
    ])
  })

  it('preserves SFTP listing objects and closes the SFTP connection', async () => {
    const rows = [{ type: 'd', name: 'folder', size: 0, rights: { user: 'rwx', group: 'r-x', other: 'r-x' } }]
    const { client, execute } = listFixture(rows, 'sftp')
    expect((await execute()).contents).toBe(rows)
    expect(client.end).toHaveBeenCalledOnce()
    expect(client.close).not.toHaveBeenCalled()
  })
})
