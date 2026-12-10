import { afterEach, describe, expect, it, vi } from "vitest";
import { globalping } from "../../../packages/core/src/integrations/globalping";
import { googleAddressValidation } from "../../../packages/core/src/integrations/google-address-validation";
import { googleMaps } from "../../../packages/core/src/integrations/google-maps";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C18", () => {
  it("creates a bounded Globalping measurement", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(new Response('{"id":"abc"}', { status: 202 }));
    vi.stubGlobal("fetch", f);
    await globalping
      .getAction("create_ping")!
      .run({ auth, propsValue: { target: "example.com" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.globalping.io/v1/measurements",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
        body: JSON.stringify({
          type: "ping",
          target: "example.com",
          limit: 5,
          locations: [],
        }),
      }),
    );
  });
  it("validates address using header key and JSON body", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"result":{}}'));
    vi.stubGlobal("fetch", f);
    await googleAddressValidation.getAction("validate_address")!.run({
      auth,
      propsValue: { address: "123 Main St", region_code: "us" },
    } as never);
    expect(f).toHaveBeenCalledWith(
      "https://addressvalidation.googleapis.com/v1:validateAddress",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Goog-Api-Key": "test-key" }),
        body: JSON.stringify({
          address: { addressLines: ["123 Main St"], regionCode: "US" },
        }),
      }),
    );
  });
  it("encodes Google Maps addresses and rejects unsafe path segments", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"results":[]}'));
    vi.stubGlobal("fetch", f);
    await expect(
      googleMaps
        .getAction("geocode_address")!
        .run({ auth, propsValue: { address: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await googleMaps
      .getAction("geocode_address")!
      .run({ auth, propsValue: { address: "7/1 Main St" } } as never);
    expect(f).toHaveBeenCalledWith(
      "https://geocode.googleapis.com/v4/geocode/address/7%2F1%20Main%20St",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Goog-Api-Key": "test-key" }),
      }),
    );
  });
});
it("uses Goody sandbox host and rejects an unrecognized environment", async () => {
  const { goody } =
    await import("../../../packages/core/src/integrations/goody");
  const f = vi.fn().mockResolvedValue(new Response('{"products":[]}'));
  vi.stubGlobal("fetch", f);
  await expect(
    goody
      .getAction("list_products")!
      .run({ auth, propsValue: { environment: "bad" } } as never),
  ).rejects.toThrow();
  expect(f).not.toHaveBeenCalled();
  await goody
    .getAction("list_products")!
    .run({
      auth,
      propsValue: { environment: "sandbox", country: "gb" },
    } as never);
  expect(f).toHaveBeenCalledWith(
    "https://api.sandbox.ongoody.com/v1/products?page=1&per_page=20&country_code=GB",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
    }),
  );
});
