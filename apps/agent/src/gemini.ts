import { setTimeout as sleep } from "node:timers/promises";
import { QuotaExhausted, RequestRejected } from "./errors.js";
import type { Content, Model, ModelReply, ToolDeclaration } from "./model.js";

export interface GeminiOptions {
  apiKey: string;
  model: string;
  attempts?: number;
  retryMs?: number;
  fetchFn?: typeof fetch;
  /** Another address for the API, used by tests with a fake server. */
  baseUrl?: string;
  /** Pause between requests, to stay under the per-minute limit. */
  minIntervalMs?: number;
  /** Called before every request, including retries. Throws to stop. */
  beforeRequest?: () => Promise<unknown>;
}

export class Gemini implements Model {
  private lastRequest = 0;

  constructor(private readonly options: GeminiOptions) {}

  async generate(
    system: string,
    history: Content[],
    tools: ToolDeclaration[],
    mustCall?: string,
  ): Promise<ModelReply> {
    const { attempts = 3, retryMs = 20_000 } = this.options;
    const request = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: history,
      tools: [{ functionDeclarations: tools }],
      ...(mustCall
        ? {
            toolConfig: {
              functionCallingConfig: { mode: "ANY", allowedFunctionNames: [mustCall] },
            },
          }
        : {}),
    });

    for (let attempt = 1; ; attempt++) {
      const outcome = await this.send(request);
      if ("reply" in outcome) return outcome.reply;
      if (!outcome.retry) throw new RequestRejected(outcome.error);
      if (attempt >= attempts) throw new Error(outcome.error);
      await sleep(retryMs * attempt);
    }
  }

  private async send(
    body: string,
  ): Promise<{ reply: ModelReply } | { error: string; retry: boolean }> {
    const { apiKey, model, fetchFn = fetch, minIntervalMs = 0, beforeRequest } = this.options;
    const { baseUrl = "https://generativelanguage.googleapis.com" } = this.options;

    const wait = this.lastRequest + minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    await beforeRequest?.();
    this.lastRequest = Date.now();

    let status: number;
    let text: string;
    try {
      const response = await fetchFn(`${baseUrl}/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal: AbortSignal.timeout(90_000),
      });
      status = response.status;
      text = await response.text();
    } catch (error) {
      return { error: `Gemini could not be reached: ${String(error)}`, retry: true };
    }

    if (status !== 200) {
      const error = `Gemini request failed with ${status}: ${text.slice(0, 500)}`;
      // Retrying cannot help once the day's quota is gone.
      if (status === 429 && text.includes("PerDay")) throw new QuotaExhausted(error);
      return { error, retry: status === 429 || status >= 500 };
    }

    const parsed = JSON.parse(text) as {
      candidates?: { content?: Content; finishReason?: string }[];
      usageMetadata?: { totalTokenCount?: number };
    };
    const candidate = parsed.candidates?.[0];
    if (!candidate?.content?.parts?.length) {
      return {
        error: `Gemini returned no content (${candidate?.finishReason ?? "unknown"})`,
        retry: true,
      };
    }
    const tokens = parsed.usageMetadata?.totalTokenCount ?? 0;
    return { reply: { content: candidate.content, tokens } };
  }
}
