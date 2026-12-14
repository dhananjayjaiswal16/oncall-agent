import { describe, expect, it } from "vitest";
import { AlertIntake } from "../src/incidents/alert-intake.js";
import { Attempts } from "../src/incidents/attempts.js";
import { IncidentQueries } from "../src/incidents/incident-queries.js";
import { age, again, alert, resolved } from "./support/alerts.js";
import { testDatabase } from "./support/database.js";

const db = testDatabase();
const intake = new AlertIntake(db);
const attempts = new Attempts(db);
const queries = new IncidentQueries(db);
const first = async () => (await queries.get(1))!;

describe("AlertIntake", () => {
  it("opens one incident however often an alert repeats", async () => {
    expect(await intake.ingest([alert("a")])).toEqual([1]);
    expect(await intake.ingest([alert("a")])).toEqual([]);
    expect((await first()).alerts).toHaveLength(1);
  });

  it("joins related alerts into the active incident", async () => {
    await intake.ingest([alert("a")]);
    expect(await intake.ingest([alert("b")])).toEqual([]);
    expect((await first()).alerts).toHaveLength(2);
  });

  it("opens a new incident once the old one is resolved or old", async () => {
    await intake.ingest([alert("a")]);
    await intake.ingest([resolved("a")]);
    expect(await intake.ingest([alert("b")])).toEqual([2]);
    await age(db, 20);
    expect(await intake.ingest([alert("c")])).toEqual([3]);
  });

  it("does not reopen on a late firing notification, or open on an unknown resolved one", async () => {
    await intake.ingest([alert("a")]);
    await intake.ingest([resolved("a")]);
    await intake.ingest([alert("a")]);
    await intake.ingest([resolved("never-seen")]);
    expect(await queries.list()).toHaveLength(1);
    expect((await first()).resolvedAt).not.toBeNull();
  });

  it("reopens an incident that was dismissed unread", async () => {
    await intake.ingest([alert("a")]);
    await intake.ingest([resolved("a")]);
    await attempts.claim(1, 3);
    expect(await intake.ingest([again("a")])).toEqual([1]);
    expect((await first()).status).toBe("open");
  });

  it("gives a reopened incident all its tries again", async () => {
    await intake.ingest([alert("a")]);
    for (let i = 0; i < 3; i++) await attempts.claim(1, 3);
    await age(db, 45);
    await attempts.claim(1, 3);
    await intake.ingest([resolved("a")]);
    await intake.ingest([again("a")]);
    expect(await attempts.claim(1, 3)).toMatchObject({ attempt: 4, tries: 1 });
  });

  it("closes the old copy when an alert restarts without having resolved", async () => {
    await intake.ingest([alert("a")]);
    await age(db, 40);
    expect(await intake.ingest([again("a")])).toEqual([]);
    await intake.ingest([
      { ...again("a"), status: "resolved", endsAt: "2027-01-01T11:05:00.000Z" },
    ]);
    expect((await first()).resolvedAt).not.toBeNull();
    await intake.ingest([alert("a")]);
    expect(await queries.list()).toHaveLength(1);
  });
});
