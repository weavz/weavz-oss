import { afterEach, describe, expect, it, vi } from "vitest";
import { helpdesk } from "../../../packages/core/src/integrations/helpdesk";
import { heyreach } from "../../../packages/core/src/integrations/heyreach";
import { heyy } from "../../../packages/core/src/integrations/heyy";
const secret = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared wave C20", () => {
  it("uses stored HelpDesk Basic credentials and validates ticket ids", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", f);
    const auth = {
      type: "CUSTOM_AUTH",
      props: { accountId: "account", token: "test-key" },
    };
    await expect(
      helpdesk
        .getAction("get_ticket")!
        .run({ auth, propsValue: { ticket_id: ".." } } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    const ticket_id = "123e4567-e89b-12d3-a456-426614174000";
    await helpdesk
      .getAction("update_ticket_status")!
      .run({ auth, propsValue: { ticket_id, status: "solved" } } as never);
    expect(f).toHaveBeenCalledWith(
      `https://api.helpdesk.com/v1/tickets/${ticket_id}`,
      expect.objectContaining({
        method: "PATCH",
        headers: expect.objectContaining({
          Authorization: "Basic YWNjb3VudDp0ZXN0LWtleQ==",
        }),
        body: '{"status":"solved"}',
      }),
    );
  });
  it("creates an empty HeyReach list with header key", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":123}'));
    vi.stubGlobal("fetch", f);
    await heyreach
      .getAction("create_list")!
      .run({
        auth: secret,
        propsValue: { name: "Leads", type: "USER_LIST" },
      } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.heyreach.io/api/public/list/CreateEmptyList",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-API-KEY": "test-key" }),
        body: '{"name":"Leads","type":"USER_LIST"}',
      }),
    );
  });
  it("creates a Heyy contact with documented camel-case fields", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", f);
    await heyy
      .getAction("create_contact")!
      .run({
        auth: secret,
        propsValue: { first_name: "Ada", phone: "+15551234567" },
      } as never);
    expect(f).toHaveBeenCalledWith(
      "https://api.heyy.io/v2/contacts",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
        body: '{"firstName":"Ada","phoneNumber":"+15551234567"}',
      }),
    );
  });
});
