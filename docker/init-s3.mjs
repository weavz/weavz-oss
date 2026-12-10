import { S3Client, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3'
import { setTimeout as sleep } from 'node:timers/promises'

const {
  STORAGE_ENDPOINT: endpoint,
  STORAGE_REGION: region = 'us-east-1',
  STORAGE_ACCESS_KEY_ID: accessKeyId,
  STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
  STORAGE_BUCKET_NAME: bucket,
} = process.env
if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
  throw new Error('Object storage endpoint, credentials, and bucket are required')
}
const client = new S3Client({
  endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true, maxAttempts: 1,
})

for (let attempt = 0; attempt < 45; attempt += 1) {
  try {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(4000) })
    } catch (error) {
      if (error?.$metadata?.httpStatusCode !== 404) throw error
      await client.send(new CreateBucketCommand({
        Bucket: bucket,
        ...(region === 'us-east-1' ? {} : { CreateBucketConfiguration: { LocationConstraint: region } }),
      }), { abortSignal: AbortSignal.timeout(4000) })
    }
    console.log('Private object store bucket ready')
    break
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 403) {
      throw new Error('Object store rejected bucket access. Check endpoint credentials and permissions.')
    }
    if (attempt === 44) throw new Error('Object storage setup failed: ' + (error?.name || 'unknown error'))
    await sleep(1000)
  }
}

