import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  resolve: {
    alias: {
      '@api': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: process.env.WEAVZ_INCLUDE_MULTI_WORKER === '1'
      ? []
      : ['tests/integration/multi-worker.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    setupFiles: ['./tests/setup.ts'],
    sequence: {
      concurrent: false,
    },
    fileParallelism: false,
    benchmark: {
      include: ['tests/benchmarks/**/*.bench.ts'],
    },
  },
})
