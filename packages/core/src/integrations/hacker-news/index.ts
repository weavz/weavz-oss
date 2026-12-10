import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@activepieces/pieces-framework";
import { PieceCategory } from "@activepieces/shared";
async function request(path: string) {
  const r = await fetch(`https://hacker-news.firebaseio.com/v0/${path}.json`, {
    redirect: "manual",
    headers: { Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`Hacker News request failed (${r.status}).`);
  return r.json();
}
const stories = createAction({
  name: "list_story_ids",
  displayName: "List Story IDs",
  description:
    "List up to 30 current top, new, best, ask, show, or job story IDs.",
  requireAuth: false,
  props: {
    type: Property.StaticDropdown({
      displayName: "Story Type",
      required: true,
      options: {
        options: ["top", "new", "best", "ask", "show", "job"].map((v) => ({
          label: v,
          value: v,
        })),
      },
    }),
  },
  async run(c) {
    const t = c.propsValue.type;
    if (!["top", "new", "best", "ask", "show", "job"].includes(t))
      throw new Error("Invalid story type.");
    const data = await request(`${t}stories`);
    if (!Array.isArray(data))
      throw new Error("Unexpected Hacker News response.");
    return data.slice(0, 30);
  },
});
const item = createAction({
  name: "get_item",
  displayName: "Get Item",
  description: "Retrieve an item, story or comment by numeric ID.",
  requireAuth: false,
  props: {
    item_id: Property.ShortText({ displayName: "Item ID", required: true }),
  },
  async run(c) {
    const id = c.propsValue.item_id;
    if (!/^[1-9][0-9]{0,15}$/.test(id)) throw new Error("Invalid item ID.");
    return request(`item/${id}`);
  },
});
const user = createAction({
  name: "get_user",
  displayName: "Get User",
  description: "Retrieve a public Hacker News user profile.",
  requireAuth: false,
  props: {
    username: Property.ShortText({ displayName: "Username", required: true }),
  },
  async run(c) {
    const v = c.propsValue.username;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new Error("Invalid username.");
    return request(`user/${v}`);
  },
});
export const hackerNews = createPiece({
  displayName: "Hacker News",
  description: "Read stories and public user profiles.",
  logoUrl: "https://weavz.io/integrations/hacker-news.svg",
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.None(),
  actions: [stories, item, user],
  triggers: [],
});
