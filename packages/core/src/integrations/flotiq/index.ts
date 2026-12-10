import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
const type = Property.ShortText({
  displayName: "Content Type",
  required: true,
});
const objectId = Property.ShortText({
  displayName: "Object ID",
  required: true,
});
const fields = Property.Json({ displayName: "Content Fields", required: true });
function segment(v: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(v))
    throw new Error("Invalid content identifier.");
  return v;
}
function object(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Content fields must be an object.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const r = await fetch(`https://api.flotiq.com/api/v1${path}`, {
    method,
    redirect: "manual",
    headers: {
      "X-AUTH-TOKEN": secretTextValue(auth),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Flotiq request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const listTypes = createAction({
  name: "list_content_types",
  displayName: "List Content Types",
  description: "List content type definitions available to the connected key.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/internal/contenttype");
  },
});
const list = createAction({
  name: "list_content",
  displayName: "List Content",
  description: "List the first page of content objects for a type.",
  requireAuth: true,
  props: { content_type: type },
  async run(c) {
    return request(c.auth, `/content/${segment(c.propsValue.content_type)}`);
  },
});
const get = createAction({
  name: "get_content",
  displayName: "Get Content",
  description: "Get one content object.",
  requireAuth: true,
  props: { content_type: type, object_id: objectId },
  async run(c) {
    return request(
      c.auth,
      `/content/${segment(c.propsValue.content_type)}/${segment(c.propsValue.object_id)}`,
    );
  },
});
const create = createAction({
  name: "create_content",
  displayName: "Create Content",
  description: "Create an object using fields defined in the content type.",
  requireAuth: true,
  props: { content_type: type, fields },
  async run(c) {
    return request(
      c.auth,
      `/content/${segment(c.propsValue.content_type)}`,
      "POST",
      object(c.propsValue.fields),
    );
  },
});
const update = createAction({
  name: "update_content",
  displayName: "Update Content",
  description: "Update the supplied fields of a content object.",
  requireAuth: true,
  props: { content_type: type, object_id: objectId, fields },
  async run(c) {
    return request(
      c.auth,
      `/content/${segment(c.propsValue.content_type)}/${segment(c.propsValue.object_id)}`,
      "PATCH",
      object(c.propsValue.fields),
    );
  },
});
const del = createAction({
  name: "delete_content",
  displayName: "Delete Content",
  description: "Delete a content object.",
  requireAuth: true,
  props: { content_type: type, object_id: objectId },
  async run(c) {
    return request(
      c.auth,
      `/content/${segment(c.propsValue.content_type)}/${segment(c.propsValue.object_id)}`,
      "DELETE",
    );
  },
});
export const flotiq = createPiece({
  displayName: "Flotiq",
  description: "Manage content objects.",
  logoUrl: "https://weavz.io/integrations/flotiq.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "API Key", required: true }),
  actions: [listTypes, list, get, create, update, del],
  triggers: [],
});
