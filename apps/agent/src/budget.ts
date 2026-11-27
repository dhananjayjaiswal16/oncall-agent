import { readFile, writeFile } from "node:fs/promises";

/** The free tier counts requests per day, resetting at midnight Pacific time. */
export function quotaDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

/** Deliberately well below the free limits, so that testing cannot use up a day's quota. */
export function defaultLimits(model: string): { perDay: number; minIntervalMs: number } {
  return model.includes("flash-lite")
    ? { perDay: 100, minIntervalMs: 5000 } // free tier: 500 a day, 15 a minute
    : { perDay: 10, minIntervalMs: 13_000 }; // free tier: 20 a day, 5 a minute
}

/** Counts requests in a local file, so the cap holds across runs. */
export class DailyBudget {
  constructor(
    private readonly file: string,
    private readonly model: string,
    readonly perDay: number,
    private readonly today: () => string = quotaDay,
  ) {}

  async remaining(): Promise<number> {
    const { models } = await this.read();
    return Math.max(0, this.perDay - (models[this.model] ?? 0));
  }

  private async read(): Promise<{ day: string; models: Record<string, number> }> {
    const day = this.today();
    let used: { day?: string; models?: Record<string, number> } = {};
    try {
      used = JSON.parse(await readFile(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return { day, models: used.day === day ? (used.models ?? {}) : {} };
  }

  /** Records one request, or throws without recording when the cap is reached. */
  async take(): Promise<number> {
    const { day, models } = await this.read();
    const count = models[this.model] ?? 0;
    if (count >= this.perDay) {
      throw new Error(`daily budget of ${this.perDay} requests for ${this.model} is used up`);
    }
    models[this.model] = count + 1;
    await writeFile(this.file, JSON.stringify({ day, models }));
    return count + 1;
  }
}
