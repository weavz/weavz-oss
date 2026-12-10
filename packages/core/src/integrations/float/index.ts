import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
import { secretTextValue } from "../auth-helpers";
function id(v: string) {
  if (!/^[1-9][0-9]{0,15}$/.test(v))
    throw new Error("ID must be a positive integer.");
  return v;
}
async function request(
  auth: unknown,
  path: string,
  method = "GET",
  body?: object,
) {
  const r = await fetch(`https://api.float.com/v3${path}`, {
    method,
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${secretTextValue(auth)}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw new Error(`Float request failed (${r.status}).`);
  const t = await r.text();
  return t ? JSON.parse(t) : { success: true };
}
const projectId = Property.ShortText({
  displayName: "Project ID",
  required: true,
});
const listPeople = createAction({
  name: "list_people",
  displayName: "List People",
  description: "List the first page of people.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/people");
  },
});
const listProjects = createAction({
  name: "list_projects",
  displayName: "List Projects",
  description: "List the first page of projects.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/projects");
  },
});
const getProject = createAction({
  name: "get_project",
  displayName: "Get Project",
  description: "Get a project by ID.",
  requireAuth: true,
  props: { project_id: projectId },
  async run(c) {
    return request(c.auth, `/projects/${id(c.propsValue.project_id)}`);
  },
});
const createProject = createAction({
  name: "create_project",
  displayName: "Create Project",
  description:
    "Create a project; the account owner becomes its project owner by default.",
  requireAuth: true,
  props: { name: Property.ShortText({ displayName: "Name", required: true }) },
  async run(c) {
    return request(c.auth, "/projects", "POST", { name: c.propsValue.name });
  },
});
const updateProject = createAction({
  name: "rename_project",
  displayName: "Rename Project",
  description: "Update the project name.",
  requireAuth: true,
  props: {
    project_id: projectId,
    name: Property.ShortText({ displayName: "Name", required: true }),
  },
  async run(c) {
    return request(
      c.auth,
      `/projects/${id(c.propsValue.project_id)}`,
      "PATCH",
      { name: c.propsValue.name },
    );
  },
});
const listAllocations = createAction({
  name: "list_allocations",
  displayName: "List Allocations",
  description: "List the first page of allocations.",
  requireAuth: true,
  props: {},
  async run(c) {
    return request(c.auth, "/tasks");
  },
});
const createAllocation = createAction({
  name: "create_allocation",
  displayName: "Create Allocation",
  description:
    "Allocate a person to project work for the given date range and hours per day.",
  requireAuth: true,
  props: {
    project_id: projectId,
    people_id: Property.ShortText({ displayName: "Person ID", required: true }),
    start_date: Property.ShortText({
      displayName: "Start Date (YYYY-MM-DD)",
      required: true,
    }),
    end_date: Property.ShortText({
      displayName: "End Date (YYYY-MM-DD)",
      required: true,
    }),
    hours: Property.Number({ displayName: "Hours Per Day", required: true }),
  },
  async run(c) {
    const p = c.propsValue;
    const a = Number(id(p.people_id));
    const b = Number(id(p.project_id));
    if (
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(b) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.start_date) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.end_date) ||
      !Number.isFinite(p.hours) ||
      p.hours <= 0 ||
      p.hours > 24
    )
      throw new Error("Provide valid identifiers, dates and hours.");
    return request(c.auth, "/tasks", "POST", {
      project_id: b,
      people_id: a,
      start_date: p.start_date,
      end_date: p.end_date,
      hours: p.hours,
    });
  },
});
export const float = createPiece({
  displayName: "Float",
  description: "Manage projects and resource allocations.",
  logoUrl: "https://weavz.io/integrations/float.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({ displayName: "API Token", required: true }),
  actions: [
    listPeople,
    listProjects,
    getProject,
    createProject,
    updateProject,
    listAllocations,
    createAllocation,
  ],
  triggers: [],
});
