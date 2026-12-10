import { afterEach, describe, expect, it, vi } from "vitest";
import { gtmetrix } from "../../../packages/core/src/integrations/gtmetrix";
import { hackerNews } from "../../../packages/core/src/integrations/hacker-news";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C19", () => {
  it("retrieves public story IDs and restricts them to 30", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify(Array.from({ length: 40 }, (_, i) => i + 1)),
        ),
      );
    vi.stubGlobal("fetch", f);
    const result = await hackerNews
      .getAction("list_story_ids")!
      .run({ propsValue: { type: "top" } } as never);
    expect(result).toHaveLength(30);
    expect(f).toHaveBeenCalledWith(
      "https://hacker-news.firebaseio.com/v0/topstories.json",
      expect.anything(),
    );
  });
  it("starts a billable GTmetrix test with Basic auth and returns safe fields", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"data":{"id":"t1","attributes":{"state":"queued","httpauth_password":"secret"}},"meta":{"credits_used":1}}',
          { status: 202 },
        ),
      );
    vi.stubGlobal("fetch", f);
    await expect(
      gtmetrix
        .getAction("start_test")!
        .run({ auth, propsValue: { url: "https://example.com/" } } as never),
    ).resolves.toEqual({ id: "t1", state: "queued", credits_used: 1 });
    expect(f).toHaveBeenCalledWith(
      "https://gtmetrix.com/api/2.0/tests",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Basic dGVzdC1rZXk6",
          "Content-Type": "application/vnd.api+json",
        }),
        body: JSON.stringify({
          data: { type: "test", attributes: { url: "https://example.com/" } },
        }),
      }),
    );
  });
  it("accepts completed 303 without following it and rejects unsafe input", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"data":{"id":"t1","attributes":{"state":"completed","report":"r1"}}}',
          { status: 303, headers: { Location: "https://evil.example/secret" } },
        ),
      );
    vi.stubGlobal("fetch", f);
    await expect(
      gtmetrix
        .getAction("get_test")!
        .run({ auth, propsValue: { test_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await expect(
      gtmetrix
        .getAction("get_test")!
        .run({ auth, propsValue: { test_id: "t1" } } as never),
    ).resolves.toEqual({ id: "t1", state: "completed", report: "r1" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith(
      "https://gtmetrix.com/api/2.0/tests/t1",
      expect.objectContaining({ redirect: "manual" }),
    );
  });
});
