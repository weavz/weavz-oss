import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";

function id(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new Error("Invalid Felt identifier.");
  return value;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
) {
  const response = await fetch(`https://felt.com/api/v2${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new Error(`Felt request failed (${response.status}).`);
  if (response.status === 204) return { success: true };
  return response.json();
}
const mapId = Property.ShortText({ displayName: "Map ID", required: true });
const createMap = createAction({
  name: "create_map",
  displayName: "Create Map",
  description: "Create a private map in the connected workspace.",
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: "Title", required: true }),
  },
  async run(c) {
    return request(c.auth, "/maps", "POST", {
      title: c.propsValue.title,
      public_access: "private",
    });
  },
});
const getMap = createAction({
  name: "get_map",
  displayName: "Get Map",
  description: "Get map details and layers.",
  requireAuth: true,
  props: { map_id: mapId },
  async run(c) {
    return request(c.auth, `/maps/${id(c.propsValue.map_id)}`);
  },
});
const deleteMap = createAction({
  name: "delete_map",
  displayName: "Delete Map",
  description:
    "Permanently delete a map and all its layers, elements, and comments.",
  requireAuth: true,
  props: { map_id: mapId },
  async run(c) {
    return request(c.auth, `/maps/${id(c.propsValue.map_id)}`, "DELETE");
  },
});
const listProjects = createAction({
  name: "list_projects",
  displayName: "List Projects",
  description: "List projects in the connected workspace.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/projects");
  },
});
const moveMap = createAction({
  name: "move_map",
  displayName: "Move Map to Project",
  description: "Move a map into the selected project.",
  requireAuth: true,
  props: {
    map_id: mapId,
    project_id: Property.ShortText({
      displayName: "Project ID",
      required: true,
    }),
  },
  async run(c) {
    return request(c.auth, `/maps/${id(c.propsValue.map_id)}/move`, "POST", {
      project_id: id(c.propsValue.project_id),
    });
  },
});
export const felt = createPiece({
  displayName: "Felt",
  description: "Manage maps and projects in Felt.",
  logoUrl: "https://weavz.io/integrations/felt.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: "Workspace API Token",
    required: true,
  }),
  actions: [createMap, getMap, deleteMap, listProjects, moveMap],
  triggers: [],
});
