import { setTimeout as sleep } from "node:timers/promises";
import type { Content, Model, ModelReply, ToolDeclaration } from "./model.js";

export interface GeminiOptions {
  apiKey: string;
  model: string;
  attempts?: number;
  retryMs?: number;
  fetchFn?: typeof fetch;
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
  ): Promise<ModelReply> {
    const { apiKey, model, attempts = 3, retryMs = 20_000, fetchFn = fetch } = this.options;
    const { minIntervalMs = 0, beforeRequest } = this.options;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    for (let attempt = 1; ; attempt++) {
      const wait = this.lastRequest + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      await beforeRequest?.();
      this.lastRequest = Date.now();

      const response = await fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: history,
          tools: [{ functionDeclarations: tools }],
        }),
        signal: AbortSignal.timeout(90_000),
      });

      if (response.ok) {
        const body = (await response.json()) as {
          candidates?: { content?: Content; finishReason?: string }[];
          usageMetadata?: { totalTokenCount?: number };
        };
        const candidate = body.candidates?.[0];
        if (!candidate?.content?.parts?.length) {
          throw new Error(`Gemini returned no content (${candidate?.finishReason ?? "unknown"})`);
        }
        return { content: candidate.content, tokens: body.usageMetadata?.totalTokenCount ?? 0 };
      }

      const retryable = response.status === 429 || response.status >= 500;
      const detail = await response.text();
      // Retrying cannot help once the day's quota is gone.
      const dailyQuota = response.status === 429 && detail.includes("PerDay");
      if (!retryable || dailyQuota || attempt >= attempts) {
        throw new Error(`Gemini request failed with ${response.status}: ${detail.slice(0, 500)}`);
      }
      await sleep(retryMs * attempt);
    }
  }
}
