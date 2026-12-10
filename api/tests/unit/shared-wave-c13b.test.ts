import { afterEach, describe, expect, it, vi } from "vitest";
import { elorus } from "../../../packages/core/src/integrations/elorus";
import { encodian } from "../../../packages/core/src/integrations/encodian";
const auth = { type: "SECRET_TEXT", secret_text: "test-key" };
afterEach(() => vi.unstubAllGlobals());
describe("shared integrations C13b", () => {
  it("creates an Elorus draft invoice in the selected organization", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"id":"i1","draft":true,"total":"10","portal_url":"https://example.test/secret"}',
        ),
      );
    vi.stubGlobal("fetch", f);
    const items = [{ title: "Work", quantity: "1", unit_value: "10" }];
    const output = await elorus
      .getAction("create_draft_invoice")!
      .run({
        auth,
        propsValue: {
          organization_id: "12",
          client_id: "c1",
          date: "2026-11-16",
          items,
        },
      } as never);
    expect(output).toEqual(
      expect.objectContaining({ id: "i1", draft: true, total: "10" }),
    );
    expect(output).not.toHaveProperty("portal_url");
    expect(f).toHaveBeenCalledWith(
      "https://api.elorus.com/v1.2/invoices/",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Token test-key",
          "X-Elorus-Organization": "12",
        }),
        body: JSON.stringify({
          client: "c1",
          date: "2026-11-16",
          items,
          draft: true,
        }),
      }),
    );
  });
  it("creates an Elorus contact with the documented email object", async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":"c1"}'));
    vi.stubGlobal("fetch", f);
    await elorus
      .getAction("create_contact")!
      .run({
        auth,
        propsValue: {
          organization_id: "12",
          first_name: "Ada",
          email: "ada@example.test",
        },
      } as never);
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({
      first_name: "Ada",
      email: [{ email: "ada@example.test", primary: true }],
    });
  });
  it("returns an Encodian operation ID and retrieves resulting PDF with the API key", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          '{"HttpStatusCode":202,"OperationId":"job-1","OperationStatus":"Queued"}',
          { status: 202 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          '{"HttpStatusCode":200,"OperationStatus":"Complete","FileContent":"JVBERi0xLjQ="}',
        ),
      );
    vi.stubGlobal("fetch", f);
    const write = vi.fn().mockResolvedValue("file");
    await expect(
      encodian
        .getAction("text_to_pdf")!
        .run({
          auth,
          propsValue: { text: "Hello" },
          files: { write },
        } as never),
    ).resolves.toEqual({
      pending: true,
      operationId: "job-1",
      status: "Queued",
    });
    await expect(
      encodian
        .getAction("get_pdf_operation")!
        .run({
          auth,
          propsValue: { operation_id: "job-1" },
          files: { write },
        } as never),
    ).resolves.toEqual({ pending: false, file: "file", sizeBytes: 8 });
    expect(f).toHaveBeenLastCalledWith(
      "https://api.apps-encodian.com/api/v1/General/GetOperationStatus?operationId=job-1",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-ApiKey": "test-key" }),
      }),
    );
  });
  it("rejects unsafe IDs and provider error envelopes", async () => {
    const f = vi
      .fn()
      .mockResolvedValue(
        new Response('{"OperationStatus":"Failed","Errors":[]}'),
      );
    vi.stubGlobal("fetch", f);
    await expect(
      elorus
        .getAction("get_invoice")!
        .run({
          auth,
          propsValue: { organization_id: "12", record_id: ".." },
        } as never),
    ).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await expect(
      encodian
        .getAction("text_to_pdf")!
        .run({
          auth,
          propsValue: { text: "x" },
          files: { write: vi.fn() },
        } as never),
    ).rejects.toThrow("Encodian returned an error");
  });
});
