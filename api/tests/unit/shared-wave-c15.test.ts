import { afterEach, describe, expect, it, vi } from "vitest";
import { finlight } from "../../../packages/core/src/integrations/finlight";
import { fixer } from "../../../packages/core/src/integrations/fixer";
import { float } from "../../../packages/core/src/integrations/float";
import { flotiq } from "../../../packages/core/src/integrations/flotiq";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C15", () => {
  it("sends Finlight search in a body with the API key header", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"articles":[]}'));
    vi.stubGlobal("fetch", f);
    await finlight
      .getAction("search_articles")!
      .run({ auth, propsValue: { query: "energy" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.finlight.me/v2/articles",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-API-KEY": "test-key" }),
        body: JSON.stringify({ query: "energy", page: 1, pageSize: 20 }),
      }),
    );
  });
  it("uses Fixer APILayer header and rejects response-level errors", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"success":false}'));
    vi.stubGlobal("fetch", f);
    await expect(
      fixer
        .getAction("get_latest_rates")!
        .run({
          auth,
          propsValue: { base: "usd", symbols: "eur,gbp" },
        } as never),
    ).rejects.toThrow("could not fulfill");
    expect(f).toHaveBeenCalledWith(
      "https://api.apilayer.com/fixer/latest?base=USD&symbols=EUR%2CGBP",
      expect.objectContaining({
        headers: expect.objectContaining({ apikey: "test-key" }),
      }),
    );
  });
  it("creates Float allocations and rejects unsafe ids without sending a request", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", f);
    await expect(
      float
        .getAction("get_project")!
        .run({ auth, propsValue: { project_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await float
      .getAction("create_allocation")!
      .run({
        auth,
        propsValue: {
          project_id: "2",
          people_id: "11",
          start_date: "2026-11-16",
          end_date: "2026-11-17",
          hours: 4,
        },
      } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.float.com/v3/tasks",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          project_id: 2,
          people_id: 11,
          start_date: "2026-11-16",
          end_date: "2026-11-17",
          hours: 4,
        }),
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });
  it("patches Flotiq objects and rejects dot-segment traversal", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", f);
    await expect(
      flotiq
        .getAction("get_content")!
        .run({
          auth,
          propsValue: { content_type: "..", object_id: "x" },
        } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await flotiq
      .getAction("update_content")!
      .run({
        auth,
        propsValue: {
          content_type: "blogposts",
          object_id: "post-1",
          fields: { title: "Changed" },
        },
      } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.flotiq.com/api/v1/content/blogposts/post-1",
      expect.objectContaining({
        method: "PATCH",
        headers: expect.objectContaining({ "X-AUTH-TOKEN": "test-key" }),
        body: '{"title":"Changed"}',
      }),
    );
  });
});
