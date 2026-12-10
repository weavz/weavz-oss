import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const readJson = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8'))
const sdk = readJson('package.json').devDependencies['@cloudflare/sandbox']

describe('effective sandbox deployment versions', () => {
  it('pins the shared build dependency to an exact SDK version', () => {
    expect(sdk).toMatch(/^\d+\.\d+\.\d+$/)
  })

  for (const worker of ['sandbox', 'mcp-sandbox']) {
    it(`${worker} builds against the same SDK and base image`, () => {
      expect(readJson(`workers/${worker}/package.json`).dependencies['@cloudflare/sandbox']).toBe(sdk)
      expect(readFileSync(resolve(root, `workers/${worker}/Dockerfile`), 'utf8').split('\n')[0])
        .toBe(`FROM docker.io/cloudflare/sandbox:${sdk}`)
    })

    it(`${worker} actually deploys that image in every environment`, () => {
      const path = resolve(root, `workers/${worker}/wrangler.jsonc`)
      const config = JSON.parse(readFileSync(path, 'utf8'))
      for (const deployment of [config, config.env.dev, config.env.production]) {
        expect(deployment.containers).toHaveLength(1)
        const image = deployment.containers[0].image
        if (image.startsWith('.')) {
          expect(readFileSync(resolve(dirname(path), image), 'utf8').split('\n')[0])
            .toBe(`FROM docker.io/cloudflare/sandbox:${sdk}`)
        } else {
          expect(image).toBe(`docker.io/cloudflare/sandbox:${sdk}`)
        }
      }
    })
  }
})
