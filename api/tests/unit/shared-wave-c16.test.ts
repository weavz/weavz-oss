import { formsite } from "../../../packages/core/src/integrations/formsite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { foursquare } from "../../../packages/core/src/integrations/foursquare";
import { fraudlabsPro } from "../../../packages/core/src/integrations/fraudlabs-pro";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C16", () => {
  it("uses current Foursquare API version and rejects unsafe paths", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"results":[]}'));
    vi.stubGlobal("fetch", f);
    await foursquare
      .getAction("search_places")!
      .run({ auth, propsValue: { query: "coffee", near: "Berlin" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://places-api.foursquare.com/places/search?query=coffee&near=Berlin&limit=10",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test-key",
          "X-Places-Api-Version": "2025-06-17",
        }),
      }),
    );
    f.mockClear();
    await expect(
      foursquare
        .getAction("get_place")!
        .run({ auth, propsValue: { place_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
  it("sends a screening request and excludes provider-echoed secrets", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"fraudlabspro_id":"tx-1","fraudlabspro_status":"REVIEW","key":"test-key"}',
        ),
      );
    vi.stubGlobal("fetch", f);
    await expect(
      fraudlabsPro.getAction("screen_order")!.run({
        auth,
        propsValue: { ip: "192.0.2.1", email: "a@example.test" },
      } as never),
    ).resolves.toEqual({
      fraudlabspro_id: "tx-1",
      fraudlabspro_status: "REVIEW",
    });
    expect(f).toHaveBeenCalledWith(
      "https://api.fraudlabspro.com/v2/order/screen",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          ip: "192.0.2.1",
          email: "a@example.test",
          format: "json",
          key: "test-key",
        }),
      }),
    );
  });
  it("does not interpret an error body as a successful transaction", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"error":"invalid key"}')),
    );
    await expect(
      fraudlabsPro
        .getAction("screen_order")!
        .run({ auth, propsValue: { ip: "192.0.2.1" } } as never),
    ).rejects.toThrow("did not return a transaction ID");
  });
});

it("restricts Formsite server and paths before sending credentials", async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"results":[]}'));
  vi.stubGlobal("fetch", f);
  await expect(
    formsite
      .getAction("list_forms")!
      .run({
        auth,
        propsValue: { server: "evil.example", user_directory: "account" },
      } as never),
  ).rejects.toThrow();
  expect(f).not.toHaveBeenCalled();
  await formsite
    .getAction("get_form_results")!
    .run({
      auth,
      propsValue: {
        server: "fs18",
        user_directory: "account",
        form_directory: "form1",
        page: 2,
      },
    } as never);
  expect(f).toHaveBeenCalledWith(
    "https://fs18.formsite.com/api/v2/account/forms/form1/results?page=2&limit=100",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "bearer test-key" }),
    }),
  );
});
