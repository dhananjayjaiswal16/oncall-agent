import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { DailyBudget } from "../src/budget.js";
import { wholeNumber } from "../src/env.js";
import { newUsageFile } from "./support/fakes.js";

describe("DailyBudget", () => {
  it("stops at the daily budget and starts again the next day", async () => {
    let day = "2027-01-01";
    const budget = new DailyBudget(await newUsageFile(), "m", 2, () => day);
    await budget.take();
    await budget.take();
    await expect(budget.take()).rejects.toThrow("used up");
    day = "2027-01-02";
    expect(await budget.take()).toBe(1);
  });

  it("reports what is left without using any", async () => {
    const budget = new DailyBudget(await newUsageFile(), "m", 3, () => "d");
    await budget.take();
    expect(await budget.remaining()).toBe(2);
    expect(await budget.remaining()).toBe(2);
  });

  it("counts every request when many run at once", async () => {
    const budget = new DailyBudget(await newUsageFile(), "m", 100, () => "d");
    await Promise.all(Array.from({ length: 10 }, () => budget.take()));
    expect(await budget.remaining()).toBe(90);
  });

  it("refuses to guess when its file is damaged", async () => {
    const file = await newUsageFile();
    await writeFile(file, "");
    await expect(new DailyBudget(file, "m", 5).take()).rejects.toThrow("damaged");
  });
});

describe("wholeNumber", () => {
  it("uses the fallback when unset, honours zero and rejects a typo", () => {
    expect(wholeNumber({}, "CAP", 100)).toBe(100);
    expect(wholeNumber({ CAP: "0" }, "CAP", 100)).toBe(0);
    expect(() => wholeNumber({ CAP: "1O" }, "CAP", 100)).toThrow("CAP must be a whole number");
  });
});
