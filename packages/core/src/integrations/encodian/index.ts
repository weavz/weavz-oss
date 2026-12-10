import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
type ResponseData = {
  HttpStatusCode?: number;
  OperationId?: string;
  OperationStatus?: string;
  Errors?: unknown[];
  FileContent?: string;
};
async function request(
  auth: unknown,
  path: string,
  body?: Record<string, unknown>,
) {
  const r = await fetch(`https://api.apps-encodian.com/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    headers: {
      "X-ApiKey": secretTextValue(auth),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Encodian request failed (${r.status}).`);
  if (!r.body) throw new Error("Encodian returned an empty response.");
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 14_000_000) {
        await reader.cancel();
        throw new Error("Encodian response exceeds the output limit.");
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const data = JSON.parse(new TextDecoder().decode(bytes)) as ResponseData;
  if (
    (data.HttpStatusCode && data.HttpStatusCode >= 400) ||
    (Array.isArray(data.Errors) && data.Errors.length) ||
    /^(failed|failure|error)$/i.test(data.OperationStatus || "")
  )
    throw new Error("Encodian returned an error.");
  return data;
}
async function result(
  data: ResponseData,
  files: {
    write: (input: { fileName: string; data: never }) => Promise<unknown>;
  },
) {
  if (!data.FileContent) {
    if (!data.OperationId)
      throw new Error("Encodian returned no file or operation ID.");
    return {
      pending: true,
      operationId: data.OperationId,
      status: data.OperationStatus,
    };
  }
  if (data.FileContent.length > 13_333_336)
    throw new Error("Encodian output exceeds 10 MB.");
  const raw = atob(data.FileContent);
  if (raw.length > 10_000_000 || !raw.startsWith("%PDF-"))
    throw new Error("Encodian returned an invalid or oversized PDF.");
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  return {
    pending: false,
    file: await files.write({ fileName: "document.pdf", data: bytes as never }),
    sizeBytes: bytes.length,
  };
}
const convert = createAction({
  name: "text_to_pdf",
  displayName: "Convert Text to PDF",
  description:
    "Convert text to a PDF; consumes provider credits. May return a pending operation ID.",
  requireAuth: true,
  props: { text: Property.LongText({ displayName: "Text", required: true }) },
  async run(c) {
    if (c.propsValue.text.length > 1_000_000)
      throw new Error("Text exceeds the input limit.");
    return result(
      await request(c.auth, "Conversion/TextToPDF", {
        FileName: "source.txt",
        outputFilename: "document.pdf",
        textData: c.propsValue.text,
        FinalOperation: true,
      }),
      c.files as never,
    );
  },
});
const status = createAction({
  name: "get_pdf_operation",
  displayName: "Get PDF Operation",
  description: "Get a queued PDF operation and store its result when ready.",
  requireAuth: true,
  props: {
    operation_id: Property.ShortText({
      displayName: "Operation ID",
      required: true,
    }),
  },
  async run(c) {
    const p = c.propsValue.operation_id;
    if (!/^[a-zA-Z0-9_-]+$/.test(p)) throw new Error("Invalid operation ID.");
    return result(
      await request(
        c.auth,
        `General/GetOperationStatus?${new URLSearchParams({ operationId: p })}`,
      ),
      c.files as never,
    );
  },
});
export const encodian = createPiece({
  displayName: "Encodian",
  description: "Convert documents with Encodian Flowr.",
  logoUrl: "https://weavz.io/integrations/encodian.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "Flowr API Key", required: true }),
  actions: [convert, status],
  triggers: [],
});
