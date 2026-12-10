import { afterEach, describe, expect, it, vi } from "vitest";
import { getprospect } from "../../../packages/core/src/integrations/getprospect";
import { giftUp } from "../../../packages/core/src/integrations/gift-up";
import { gigasheet } from "../../../packages/core/src/integrations/gigasheet";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C17", () => {
  it("creates a GetProspect list using v2 API key auth", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(new Response('{"success":true,"data":{}}'));
    vi.stubGlobal("fetch", f);
    await getprospect
      .getAction("create_list")!
      .run({ auth, propsValue: { name: "Leads", type: "people" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.getprospect.com/v2/lists",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-api-key": "test-key" }),
        body: JSON.stringify({ name: "Leads", type: "people" }),
      }),
    );
  });
  it("renames a Gift Up group using JSON patch and rejects unsafe IDs", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", f);
    await expect(
      giftUp
        .getAction("rename_group")!
        .run({ auth, propsValue: { group_id: "..", name: "New" } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    const group_id = "123e4567-e89b-12d3-a456-426614174000";
    await giftUp
      .getAction("rename_group")!
      .run({ auth, propsValue: { group_id, name: "New" } } as never);
    expect(f).toHaveBeenCalledWith(
      `https://api.giftup.app/groups/${group_id}`,
      expect.objectContaining({
        method: "PATCH",
        headers: expect.objectContaining({
          "Content-Type": "application/json-patch+json",
        }),
        body: JSON.stringify([{ op: "replace", path: "/name", value: "New" }]),
      }),
    );
  });
  it("queues a Gigasheet export while suppressing extra response secrets", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"handle":"abc_123","presignedUrl":"https://example.test/secret"}',
        ),
      );
    vi.stubGlobal("fetch", f);
    await expect(
      gigasheet.getAction("create_export")!.run({
        auth,
        propsValue: { handle: "abc_123", filter_model: { _cnf_: [] } },
      } as never),
    ).resolves.toEqual({ handle: "abc_123" });
    expect(f).toHaveBeenCalledWith(
      "https://api.gigasheet.com/dataset/abc_123/export",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-GIGASHEET-TOKEN": "test-key" }),
        body: JSON.stringify({ gridState: { filterModel: { _cnf_: [] } }, skipNotification: true }),
      }),
    );
    f.mockClear();
    await expect(
      gigasheet
        .getAction("create_export")!
        .run({ auth, propsValue: { handle: "..", filter_model: {} } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});
it("posts the requested GetProspect search filters without enrichment", async () => {
  const f = vi
    .fn()
    .mockResolvedValue(new Response('{"success":true,"data":[]}'));
  vi.stubGlobal("fetch", f);
  const filters = { person_job_title: { include: ["Engineer"] } };
  await getprospect
    .getAction("search_people")!
    .run({ auth, propsValue: { filters } } as never);
  expect(f).toHaveBeenCalledWith(
    "https://api.getprospect.com/v2/people/search",
    expect.objectContaining({
      body: JSON.stringify({ filters, per_page: 25 }),
    }),
  );
});
it("returns only the Gigasheet processing status", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"Status":"processed","presignedUrl":"https://example.test/secret"}',
        ),
      ),
  );
  await expect(
    gigasheet
      .getAction("get_dataset_status")!
      .run({ auth, propsValue: { handle: "abc_123" } } as never),
  ).resolves.toEqual({ status: "processed" });
});
