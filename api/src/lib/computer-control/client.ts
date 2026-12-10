import type { RuntimeConfig } from '@weavz/core/providers'
import { createComputerControlClient, type ComputerControlClient } from '@weavz/core/computer-control'

export type { ComputerControlClient, ConfigureComputerSessionParams } from '@weavz/core/computer-control'

export function getComputerControlClient(config: RuntimeConfig): ComputerControlClient | null {
  return createComputerControlClient({
    workerUrl: config.computerControlWorkerUrl,
    secret: config.computerControlWorkerSecret,
    workerBinding: config.computerControlWorkerBinding,
  })
}
