import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  awsCredentialsAuth,
  awsJsonRequest,
  clampInt,
  compact,
  getAwsAuth,
  hasValue,
} from '../aws-common'

const SERVICE = 'textract'

type TextractDocumentProps = {
  documentBytesBase64?: string
  s3Bucket?: string
  s3Name?: string
  s3Version?: string
}

type TextractAsyncProps = {
  s3Bucket: string
  s3Name: string
  s3Version?: string
  clientRequestToken?: string
  jobTag?: string
  snsTopicArn?: string
  snsRoleArn?: string
}

function asStringArray(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const values = Array.isArray(value) ? value : String(value).split(/[\n,]/)
  return values.map(item => String(item).trim()).filter(Boolean)
}

function textractDocument(props: TextractDocumentProps): JsonObject {
  const hasBytes = hasValue(props.documentBytesBase64)
  const hasS3 = hasValue(props.s3Bucket) || hasValue(props.s3Name)
  if (hasBytes && hasS3) throw new Error('Provide either document bytes or an S3 object, not both.')
  if (hasBytes) return { Bytes: String(props.documentBytesBase64).trim() }
  if (!props.s3Bucket || !props.s3Name) throw new Error('S3 bucket and object name are required when document bytes are not provided.')
  return {
    S3Object: compact({
      Bucket: props.s3Bucket,
      Name: props.s3Name,
      Version: props.s3Version,
    }),
  }
}

function documentLocation(props: TextractAsyncProps): JsonObject {
  if (!props.s3Bucket || !props.s3Name) throw new Error('S3 bucket and object name are required for asynchronous Textract jobs.')
  return {
    S3Object: compact({
      Bucket: props.s3Bucket,
      Name: props.s3Name,
      Version: props.s3Version,
    }),
  }
}

function notificationChannel(props: TextractAsyncProps): JsonObject | undefined {
  if (!props.snsTopicArn && !props.snsRoleArn) return undefined
  if (!props.snsTopicArn || !props.snsRoleArn) throw new Error('SNS Topic ARN and SNS Role ARN must be provided together.')
  return {
    SNSTopicArn: props.snsTopicArn,
    RoleArn: props.snsRoleArn,
  }
}

function queriesConfig(queryTexts: unknown): JsonObject | undefined {
  const queries = asStringArray(queryTexts)
  if (queries.length === 0) return undefined
  return { Queries: queries.map(text => ({ Text: text })) }
}

function featureTypes(value: unknown, fallback: string[]): string[] {
  const values = asStringArray(value).map(item => item.toUpperCase())
  return values.length > 0 ? values : fallback
}

function withQueryFeature(types: string[], queries?: JsonObject): string[] {
  if (queries && !types.includes('QUERIES')) return [...types, 'QUERIES']
  return types
}

async function textract<T>(auth: AwsAuth, target: string, body: JsonObject): Promise<T> {
  return awsJsonRequest<T>(getAwsAuth(auth), {
    service: SERVICE,
    target: `Textract.${target}`,
    body,
  })
}

const documentInputProps = {
  documentBytesBase64: Property.LongText({
    displayName: 'Document Bytes Base64',
    description: 'Base64-encoded document bytes. Leave empty when using an S3 object.',
    required: false,
  }),
  s3Bucket: Property.ShortText({
    displayName: 'S3 Bucket',
    description: 'Bucket containing the document. Required when bytes are not provided.',
    required: false,
  }),
  s3Name: Property.ShortText({
    displayName: 'S3 Object Key',
    description: 'Object key for the document. Required when bytes are not provided.',
    required: false,
  }),
  s3Version: Property.ShortText({
    displayName: 'S3 Object Version',
    required: false,
  }),
}

const asyncDocumentProps = {
  s3Bucket: Property.ShortText({
    displayName: 'S3 Bucket',
    description: 'Bucket containing the document.',
    required: true,
  }),
  s3Name: Property.ShortText({
    displayName: 'S3 Object Key',
    description: 'Object key for the document.',
    required: true,
  }),
  s3Version: Property.ShortText({
    displayName: 'S3 Object Version',
    required: false,
  }),
  clientRequestToken: Property.ShortText({
    displayName: 'Client Request Token',
    description: 'Optional idempotency token.',
    required: false,
  }),
  jobTag: Property.ShortText({
    displayName: 'Job Tag',
    description: 'Optional tag returned with job completion notifications.',
    required: false,
  }),
  snsTopicArn: Property.ShortText({
    displayName: 'SNS Topic ARN',
    description: 'Optional completion notification topic ARN. Provide SNS Role ARN too.',
    required: false,
  }),
  snsRoleArn: Property.ShortText({
    displayName: 'SNS Role ARN',
    description: 'IAM role ARN that Textract can assume to publish completion notifications.',
    required: false,
  }),
}

const detectDocumentTextAction = createAction({
  name: 'detect_document_text',
  displayName: 'Detect Document Text',
  description: 'Synchronously detect printed and handwritten text in a document.',
  requireAuth: true,
  props: documentInputProps,
  async run(context) {
    const props = context.propsValue as unknown as TextractDocumentProps
    return textract(context.auth as AwsAuth, 'DetectDocumentText', {
      Document: textractDocument(props),
    })
  },
})

const analyzeDocumentAction = createAction({
  name: 'analyze_document',
  displayName: 'Analyze Document',
  description: 'Synchronously extract forms, tables, layout, signatures, or query answers from a document.',
  requireAuth: true,
  props: {
    ...documentInputProps,
    featureTypes: Property.Array({
      displayName: 'Feature Types',
      description: 'Feature types such as TABLES, FORMS, LAYOUT, SIGNATURES, or QUERIES.',
      required: true,
      defaultValue: ['TABLES', 'FORMS'],
    }),
    queryTexts: Property.Array({
      displayName: 'Query Texts',
      description: 'Optional natural-language questions. QUERIES is added automatically when provided.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as TextractDocumentProps & {
      featureTypes?: string[]
      queryTexts?: string[]
    }
    const queries = queriesConfig(props.queryTexts)
    return textract(context.auth as AwsAuth, 'AnalyzeDocument', compact({
      Document: textractDocument(props),
      FeatureTypes: withQueryFeature(featureTypes(props.featureTypes, ['TABLES', 'FORMS']), queries),
      QueriesConfig: queries,
    }))
  },
})

const startDocumentTextDetectionAction = createAction({
  name: 'start_document_text_detection',
  displayName: 'Start Text Detection Job',
  description: 'Start an asynchronous text detection job for a document stored in S3.',
  requireAuth: true,
  props: asyncDocumentProps,
  async run(context) {
    const props = context.propsValue as unknown as TextractAsyncProps
    return textract(context.auth as AwsAuth, 'StartDocumentTextDetection', compact({
      DocumentLocation: documentLocation(props),
      ClientRequestToken: props.clientRequestToken,
      JobTag: props.jobTag,
      NotificationChannel: notificationChannel(props),
    }))
  },
})

const getDocumentTextDetectionAction = createAction({
  name: 'get_document_text_detection',
  displayName: 'Get Text Detection Job',
  description: 'Get paginated results for an asynchronous text detection job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 1000 blocks per call.', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; nextToken?: string; maxResults?: number }
    return textract(context.auth as AwsAuth, 'GetDocumentTextDetection', compact({
      JobId: props.jobId,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 1000, 1, 1000),
    }))
  },
})

const startDocumentAnalysisAction = createAction({
  name: 'start_document_analysis',
  displayName: 'Start Document Analysis Job',
  description: 'Start an asynchronous forms, tables, layout, signatures, or query analysis job for a document stored in S3.',
  requireAuth: true,
  props: {
    ...asyncDocumentProps,
    featureTypes: Property.Array({
      displayName: 'Feature Types',
      description: 'Feature types such as TABLES, FORMS, LAYOUT, SIGNATURES, or QUERIES.',
      required: true,
      defaultValue: ['TABLES', 'FORMS'],
    }),
    queryTexts: Property.Array({
      displayName: 'Query Texts',
      description: 'Optional natural-language questions. QUERIES is added automatically when provided.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as TextractAsyncProps & {
      featureTypes?: string[]
      queryTexts?: string[]
    }
    const queries = queriesConfig(props.queryTexts)
    return textract(context.auth as AwsAuth, 'StartDocumentAnalysis', compact({
      DocumentLocation: documentLocation(props),
      FeatureTypes: withQueryFeature(featureTypes(props.featureTypes, ['TABLES', 'FORMS']), queries),
      QueriesConfig: queries,
      ClientRequestToken: props.clientRequestToken,
      JobTag: props.jobTag,
      NotificationChannel: notificationChannel(props),
    }))
  },
})

const getDocumentAnalysisAction = createAction({
  name: 'get_document_analysis',
  displayName: 'Get Document Analysis Job',
  description: 'Get paginated results for an asynchronous document analysis job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 1000 blocks per call.', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string; nextToken?: string; maxResults?: number }
    return textract(context.auth as AwsAuth, 'GetDocumentAnalysis', compact({
      JobId: props.jobId,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 1000, 1, 1000),
    }))
  },
})

export const awsTextract = createPiece({
  displayName: 'AWS Textract',
  description: 'Amazon Textract OCR and document analysis for text, forms, tables, layout, signatures, and query answers.',
  logoUrl: 'https://aws.amazon.com/textract/',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: awsCredentialsAuth('AWS credentials with Textract permissions such as textract:DetectDocumentText, textract:AnalyzeDocument, textract:StartDocumentTextDetection, and textract:GetDocumentTextDetection.'),
  actions: [
    detectDocumentTextAction,
    analyzeDocumentAction,
    startDocumentTextDetectionAction,
    getDocumentTextDetectionAction,
    startDocumentAnalysisAction,
    getDocumentAnalysisAction,
  ],
  triggers: [],
})
