import { cloudflareRestEmailProvider, resendEmailProvider } from '../email'
import type { Runtime, RuntimeConfig } from '../types'
import { createDb } from '../../db/client'
import { createNodeQueueProvider } from './queue'
import { createNodeCacheProvider } from './cache'
import { createNodeStorageProvider } from './storage'
import { createNodeSchedulerProvider } from './scheduler'
import Redis from 'ioredis'

export interface NodeRuntimeConfig {
  databaseUrl: string
  redisUrl: string
  encryptionKey: string
  publicUrl: string
  betterAuthSecret: string
  betterAuthUrl: string
  dashboardUrl?: string
  serviceKey?: string
  serviceKeys?: string[]
  // S3-compatible storage
  storageEndpoint: string
  storageAccessKeyId: string
  storageSecretAccessKey: string
  storageBucketName: string
  storageRegion?: string
  storageAccountId?: string
  // OAuth providers
  githubClientId?: string
  githubClientSecret?: string
  githubMarketplaceWebhookSecret?: string
  googleClientId?: string
  googleClientSecret?: string
  microsoftClientId?: string
  microsoftClientSecret?: string
  appleClientId?: string
  appleClientSecret?: string
  cloudflareEmailAccountId?: string
  cloudflareEmailApiToken?: string
  emailFrom?: string
  productEmailsEnabledAt?: string
  productEmailFrom?: string
  productEmailReplyTo?: string
  productAdminEmails?: string[]
  reminderResendApiKey?: string
  reminderEmailsEnabledAt?: string
  reminderEmailFrom?: string
  reminderEmailRecipientAllowlist?: string[]
  reminderEmailPostalAddress?: string
  // Signing secrets
  signingSecrets?: Record<string, string>
  // Platform OAuth apps (seeded for all orgs)
  pieceOAuthApps?: Record<string, { clientId: string; clientSecret: string }>
  // Sandbox worker (for Advanced Code piece)
  sandboxWorkerUrl?: string
  sandboxWorkerSecret?: string
  sandboxCallbackUrl?: string
  // MCP Code Mode sandbox worker. Falls back to sandboxWorker* when unset.
  mcpSandboxWorkerUrl?: string
  mcpSandboxWorkerSecret?: string
  mcpCodeSandboxPoolSize?: number
  // Browser sandbox worker
  browserSandboxWorkerUrl?: string
  browserSandboxWorkerSecret?: string
  browserStealthSandboxWorkerUrl?: string
  browserStealthSandboxWorkerSecret?: string
  localBrowserExtensionInstallUrl?: string
  // Computer control worker
  computerControlWorkerUrl?: string
  computerControlWorkerSecret?: string
  // Stripe billing
  stripeSecretKey?: string
  stripeWebhookSecret?: string
  stripePriceIdPro?: string
  stripePriceIdProAnnual?: string
  stripePriceIdTeam?: string
  stripePriceIdTeamAnnual?: string
  stripePriceIdScale?: string
  stripePriceIdScaleAnnual?: string
  stripePriceIdConnectionOverage?: string
  stripePriceIdMcpServerOverage?: string
  stripePriceIdMemberOverage?: string
  stripePriceIdSandboxHours?: string
  billingCountPlayground?: boolean
  voiceTranscriptionProvider?: string
  voiceTranscriptionApiKey?: string
  voiceTranscriptionBaseUrl?: string
  voiceTranscriptionModel?: string
  otelEnabled?: boolean
  otelExporterOtlpEndpoint?: string
  otelExporterOtlpHeaders?: string
  otelServiceName?: string
  otelServiceVersion?: string
  otelEnvironment?: string
  otelSampleRate?: number
  otelSlowRequestMs?: number
  logLevel?: string
}

export function createNodeRuntime(nodeConfig: NodeRuntimeConfig): {
  runtime: Runtime
  redis: Redis
  close: () => Promise<void>
} {
  const redis = new Redis(nodeConfig.redisUrl, {
    maxRetriesPerRequest: null, // required by BullMQ
  })

  const db = createDb(nodeConfig.databaseUrl)

  const config: RuntimeConfig = {
    encryptionKey: nodeConfig.encryptionKey,
    publicUrl: nodeConfig.publicUrl,
    betterAuthSecret: nodeConfig.betterAuthSecret,
    betterAuthUrl: nodeConfig.betterAuthUrl,
    dashboardUrl: nodeConfig.dashboardUrl,
    serviceKey: nodeConfig.serviceKey,
    serviceKeys: nodeConfig.serviceKeys,
    storageEndpoint: nodeConfig.storageEndpoint,
    storageAccountId: nodeConfig.storageAccountId,
    storageAccessKeyId: nodeConfig.storageAccessKeyId,
    storageSecretAccessKey: nodeConfig.storageSecretAccessKey,
    storageBucketName: nodeConfig.storageBucketName,
    storageRegion: nodeConfig.storageRegion,
    githubClientId: nodeConfig.githubClientId,
    githubClientSecret: nodeConfig.githubClientSecret,
    githubMarketplaceWebhookSecret: nodeConfig.githubMarketplaceWebhookSecret,
    googleClientId: nodeConfig.googleClientId,
    googleClientSecret: nodeConfig.googleClientSecret,
    microsoftClientId: nodeConfig.microsoftClientId,
    microsoftClientSecret: nodeConfig.microsoftClientSecret,
    appleClientId: nodeConfig.appleClientId,
    appleClientSecret: nodeConfig.appleClientSecret,
    emailProvider: nodeConfig.cloudflareEmailAccountId && nodeConfig.cloudflareEmailApiToken ? cloudflareRestEmailProvider(nodeConfig.cloudflareEmailAccountId, nodeConfig.cloudflareEmailApiToken) : undefined,
    emailFrom: nodeConfig.emailFrom,
    productEmailsEnabledAt: nodeConfig.productEmailsEnabledAt,
    productEmailFrom: nodeConfig.productEmailFrom,
    productEmailReplyTo: nodeConfig.productEmailReplyTo,
    productAdminEmails: nodeConfig.productAdminEmails,
    reminderEmailProvider: nodeConfig.reminderResendApiKey ? resendEmailProvider(nodeConfig.reminderResendApiKey) : undefined,
    reminderEmailsEnabledAt: nodeConfig.reminderEmailsEnabledAt,
    reminderEmailFrom: nodeConfig.reminderEmailFrom,
    reminderEmailPostalAddress: nodeConfig.reminderEmailPostalAddress,
    reminderEmailRecipientAllowlist: nodeConfig.reminderEmailRecipientAllowlist?.map(value => value.trim().toLowerCase()).filter(Boolean),
    signingSecrets: nodeConfig.signingSecrets,
    pieceOAuthApps: nodeConfig.pieceOAuthApps,
    sandboxWorkerUrl: nodeConfig.sandboxWorkerUrl,
    sandboxWorkerSecret: nodeConfig.sandboxWorkerSecret,
    sandboxCallbackUrl: nodeConfig.sandboxCallbackUrl,
    mcpSandboxWorkerUrl: nodeConfig.mcpSandboxWorkerUrl,
    mcpSandboxWorkerSecret: nodeConfig.mcpSandboxWorkerSecret,
    mcpCodeSandboxPoolSize: nodeConfig.mcpCodeSandboxPoolSize,
    browserSandboxWorkerUrl: nodeConfig.browserSandboxWorkerUrl,
    browserSandboxWorkerSecret: nodeConfig.browserSandboxWorkerSecret,
    browserStealthSandboxWorkerUrl: nodeConfig.browserStealthSandboxWorkerUrl,
    browserStealthSandboxWorkerSecret: nodeConfig.browserStealthSandboxWorkerSecret,
    localBrowserExtensionInstallUrl: nodeConfig.localBrowserExtensionInstallUrl,
    computerControlWorkerUrl: nodeConfig.computerControlWorkerUrl,
    computerControlWorkerSecret: nodeConfig.computerControlWorkerSecret,
    stripeSecretKey: nodeConfig.stripeSecretKey,
    stripeWebhookSecret: nodeConfig.stripeWebhookSecret,
    stripePriceIdPro: nodeConfig.stripePriceIdPro,
    stripePriceIdProAnnual: nodeConfig.stripePriceIdProAnnual,
    stripePriceIdTeam: nodeConfig.stripePriceIdTeam,
    stripePriceIdTeamAnnual: nodeConfig.stripePriceIdTeamAnnual,
    stripePriceIdScale: nodeConfig.stripePriceIdScale,
    stripePriceIdScaleAnnual: nodeConfig.stripePriceIdScaleAnnual,
    stripePriceIdConnectionOverage: nodeConfig.stripePriceIdConnectionOverage,
    stripePriceIdMcpServerOverage: nodeConfig.stripePriceIdMcpServerOverage,
    stripePriceIdMemberOverage: nodeConfig.stripePriceIdMemberOverage,
    stripePriceIdSandboxHours: nodeConfig.stripePriceIdSandboxHours,
    billingCountPlayground: nodeConfig.billingCountPlayground,
    voiceTranscriptionProvider: nodeConfig.voiceTranscriptionProvider,
    voiceTranscriptionApiKey: nodeConfig.voiceTranscriptionApiKey,
    voiceTranscriptionBaseUrl: nodeConfig.voiceTranscriptionBaseUrl,
    voiceTranscriptionModel: nodeConfig.voiceTranscriptionModel,
    otelEnabled: nodeConfig.otelEnabled,
    otelExporterOtlpEndpoint: nodeConfig.otelExporterOtlpEndpoint,
    otelExporterOtlpHeaders: nodeConfig.otelExporterOtlpHeaders,
    otelServiceName: nodeConfig.otelServiceName,
    otelServiceVersion: nodeConfig.otelServiceVersion,
    otelEnvironment: nodeConfig.otelEnvironment,
    otelSampleRate: nodeConfig.otelSampleRate,
    otelSlowRequestMs: nodeConfig.otelSlowRequestMs,
    logLevel: nodeConfig.logLevel,
  }

  const queueProvider = createNodeQueueProvider(redis)

  const runtime: Runtime = {
    queue: queueProvider,
    cache: createNodeCacheProvider(redis),
    storage: createNodeStorageProvider({
      endpoint: nodeConfig.storageEndpoint,
      region: nodeConfig.storageRegion,
      accessKeyId: nodeConfig.storageAccessKeyId,
      secretAccessKey: nodeConfig.storageSecretAccessKey,
      bucketName: nodeConfig.storageBucketName,
    }),
    scheduler: createNodeSchedulerProvider(redis),
    db,
    config,
  }

  return {
    runtime,
    redis,
    close: () => queueProvider.close(),
  }
}
