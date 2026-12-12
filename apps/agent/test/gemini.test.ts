import { describe, expect, it } from "vitest";
import { QuotaExhausted, RequestRejected } from "../src/errors.js";
import { Gemini, type GeminiOptions } from "../src/gemini.js";

function fake(status: number, body: string, options: Partial<GeminiOptions> = {}) {
  const sent: string[] = [];
  const fetchFn = (async (_url, init) => {
    sent.push(init?.body as string);
    return new Response(body, { status });
  }) as typeof fetch;
  const gemini = new Gemini({
    apiKey: "secret-key",
    model: "m",
    attempts: 2,
    retryMs: 1,
    fetchFn,
    ...options,
  });
  return { gemini, sent };
}

describe("Gemini", () => {
  it("returns the reply as received, including fields it does not know", async () => {
    const content = { role: "model", parts: [{ text: "hi", thoughtSignature: "abc" }] };
    const { gemini } = fake(
      200,
      JSON.stringify({ candidates: [{ content }], usageMetadata: { totalTokenCount: 7 } }),
    );
    expect(await gemini.generate("", [], [])).toEqual({ content, tokens: 7 });
  });

  it("can require a particular tool", async () => {
    const { gemini, sent } = fake(400, "no");
    await gemini.generate("", [], [], "submit_report").catch(() => undefined);
    expect(sent[0]).toContain('"allowedFunctionNames":["submit_report"]');
  });

  it("retries when rate limited and keeps the key out of errors", async () => {
    const { gemini, sent } = fake(429, "quota");
    const error = await gemini.generate("", [], []).catch((e: Error) => e.message);
    expect(sent).toHaveLength(2);
    expect(error).toContain("429");
    expect(error).not.toContain("secret-key");
  });

  it("retries a reply it cannot read", async () => {
    const { gemini, sent } = fake(200, "<html>");
    await expect(gemini.generate("", [], [])).rejects.toThrow("could not be read");
    expect(sent).toHaveLength(2);
  });

  it("refuses a tool call without a name", async () => {
    const content = { parts: [{ functionCall: { args: {} } }] };
    const { gemini } = fake(200, JSON.stringify({ candidates: [{ content }] }));
    await expect(gemini.generate("", [], [])).rejects.toThrow("could not be read");
  });

  it("does not retry a rejected request", async () => {
    const { gemini, sent } = fake(403, "bad key");
    await expect(gemini.generate("", [], [])).rejects.toThrow(RequestRejected);
    expect(sent).toHaveLength(1);
  });

  it("does not retry when the daily quota is gone", async () => {
    const { gemini, sent } = fake(429, "GenerateRequestsPerDayPerProject");
    await expect(gemini.generate("", [], [])).rejects.toThrow(QuotaExhausted);
    expect(sent).toHaveLength(1);
  });

  it("does not send a request once the budget refuses", async () => {
    const { gemini, sent } = fake(200, "{}", {
      beforeRequest: async () => {
        throw new Error("budget used up");
      },
    });
    await expect(gemini.generate("", [], [])).rejects.toThrow("budget");
    expect(sent).toHaveLength(0);
  });
});
