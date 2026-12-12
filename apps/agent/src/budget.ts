import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { QuotaExhausted } from "./errors.js";

const usageSchema = z.object({
  day: z.string().optional(),
  models: z.record(z.string(), z.number()).optional(),
});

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

/** Counts requests in a local file, so the cap holds across runs and parallel processes. */
export class DailyBudget {
  constructor(
    private readonly file: string,
    private readonly model: string,
    readonly perDay: number,
    private readonly today: () => string = quotaDay,
  ) {}

  async take(): Promise<number> {
    return this.locked(async () => {
      const { day, models } = await this.read();
      const count = models[this.model] ?? 0;
      if (count >= this.perDay) {
        throw new QuotaExhausted(
          `daily budget of ${this.perDay} requests for ${this.model} is used up`,
        );
      }
      models[this.model] = count + 1;
      await this.write({ day, models });
      return count + 1;
    });
  }

  async verify(): Promise<void> {
    await this.locked(async () => {
      await this.write(await this.read());
    });
  }

  async remaining(): Promise<number> {
    const { models } = await this.read();
    return Math.max(0, this.perDay - (models[this.model] ?? 0));
  }

  private async write(usage: { day: string; models: Record<string, number> }): Promise<void> {
    // Rename is atomic, so an interrupted run cannot leave half a file behind.
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(usage));
    await rename(temporary, this.file);
  }

  private async locked<T>(work: () => Promise<T>): Promise<T> {
    const lock = `${this.file}.lock`;
    await mkdir(dirname(this.file), { recursive: true });
    for (let attempt = 0; ; attempt++) {
      try {
        await mkdir(lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (attempt > 500)
          throw new Error(`${lock} is stuck; delete it and try again`, { cause: error });
        // A lock this old was left by a process that died.
        const age = await stat(lock).then(
          (s) => Date.now() - s.mtimeMs,
          () => 0,
        );
        if (age > 10_000) await rm(lock, { recursive: true, force: true });
        await sleep(20);
      }
    }
    try {
      return await work();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }

  private async read(): Promise<{ day: string; models: Record<string, number> }> {
    const day = this.today();
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return { day, models: {} };
    }
    let used: z.infer<typeof usageSchema>;
    try {
      used = usageSchema.parse(JSON.parse(text));
    } catch (cause) {
      // Starting from zero here could overrun the quota, so a person has to decide.
      throw new Error(`${this.file} is damaged. Check today's usage, then delete it.`, { cause });
    }
    return { day, models: used.day === day ? (used.models ?? {}) : {} };
  }
}
