import { afterEach, describe, expect, it, vi } from "vitest";
import { fairing } from "../../../packages/core/src/integrations/fairing";
import { faraday } from "../../../packages/core/src/integrations/faraday";
import { felt } from "../../../packages/core/src/integrations/felt";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C14", () => {
  it("uses raw Fairing API key authorization", async () => {
    const f = vi.fn().mockResolvedValue(new Response("[]"));
    vi.stubGlobal("fetch", f);
    await fairing
      .getAction("list_responses")!
      .run({ auth, propsValue: {} } as never);
    expect(f).toHaveBeenCalledWith(
      "https://app.fairing.co/api/responses?limit=50",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "test-key" }),
      }),
    );
  });
  it("archives only the specified Faraday dataset and rejects unsafe IDs before fetch", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", f);
    await expect(
      faraday
        .getAction("get_dataset")!
        .run({ auth, propsValue: { dataset_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    await expect(
      faraday
        .getAction("archive_dataset")!
        .run({ auth, propsValue: { dataset_id: uuid } } as never),
    ).resolves.toEqual({ success: true });
    expect(f).toHaveBeenCalledWith(
      `https://api.faraday.ai/v1/datasets/${uuid}/archive`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ cascade_to: [], cascade_to_all: false }),
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });
  it("creates Felt maps private and rejects path traversal", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":"map1"}'));
    vi.stubGlobal("fetch", f);
    await felt
      .getAction("create_map")!
      .run({ auth, propsValue: { title: "Map" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://felt.com/api/v2/maps",
      expect.objectContaining({
        body: JSON.stringify({ title: "Map", public_access: "private" }),
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    f.mockClear();
    await expect(
      felt
        .getAction("delete_map")!
        .run({ auth, propsValue: { map_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});
