import { describe, expect, it } from "vitest";
import { Docker, demultiplex, DockerOff } from "../src/connected/docker.js";
import { groupEntries, joinContinuations, toEntry } from "../src/connected/log-lines.js";
import { uploadedLogs } from "../src/connected/log-source.js";
import { mask } from "../src/connected/mask.js";
import { createAppTools } from "../src/connected/tools.js";
import { investigate } from "../src/investigate.js";
import { appProfile } from "../src/profile.js";
import { call, REPORT, scriptedModel } from "./support/fakes.js";

const files = uploadedLogs([
  {
    name: "api.log",
    content: [
      "2027-01-02T10:00:00Z INFO request 1 served",
      "2027-01-02T10:00:01Z INFO request 2 served",
      "2027-01-02T10:00:02Z ERROR could not reach payments: password=hunter2 refused",
      "    at charge (payments.js:10)",
      '{"level":"error","msg":"card declined","order":41}',
      '{"level":30,"msg":"ready"}',
    ].join("\n"),
  },
]);

describe("logs of any application", () => {
  it("keeps a stack trace with the line it belongs to", () => {
    expect(joinContinuations(["boom", "    at a (b.js:1)", "", "next"])).toEqual([
      "boom ⏎ at a (b.js:1)",
      "next",
    ]);
  });

  it("finds problems in JSON and in plain text", () => {
    const problems = [
      '{"level":50,"msg":"x"}',
      '{"severity":"WARNING","message":"x"}',
      "ERROR x",
      "java.lang.NullPointerException",
    ];
    for (const line of problems) expect(toEntry(line).isProblem, line).toBe(true);
    for (const line of ['{"level":30,"msg":"error count 0"}', "INFO served"]) {
      expect(toEntry(line).isProblem, line).toBe(false);
    }
  });

  it("groups repeats that differ only in times and numbers, problems first", () => {
    const entries = ["10:00 served 1", "10:01 served 2", "ERROR boom"].map(toEntry);
    const repeated = [
      "2027-01-02T10:00:00Z served request 1",
      "2027-01-02T10:00:09Z served request 22",
    ].map(toEntry);
    expect(groupEntries(repeated, 5)).toMatchObject([{ count: 2 }]);
    expect(groupEntries(entries, 5)[0]!.latest).toBe("ERROR boom");
  });

  it.each([
    ["Authorization: Bearer abcdefgh12345678", "abcdefgh12345678"],
    ['{"apiKey":"s3cretvalue"}', "s3cretvalue"],
    ["postgres://app:hunter2@db:5432/shop", "hunter2"],
    ["key AIzaSyA1234567890abcdefghijklmnopqrstu", "AIzaSy"],
    ["sent to someone@example.com", "someone@"],
  ])("masks the secret in %s", (line, secret) => {
    expect(mask(line)).not.toContain(secret);
  });

  it("searches an uploaded file, with secrets hidden", async () => {
    const { tools, services } = await createAppTools({ logs: files });
    expect(services).toEqual(["api.log"]);
    const search = tools.find((tool) => tool.name === "search_logs")!;
    const found = JSON.stringify(
      await search.run({ service: "api.log", errorsAndWarningsOnly: true }),
    );
    expect(found).toContain("could not reach payments");
    expect(found).toContain("card declined");
    expect(found).not.toContain("hunter2");
    expect(found).not.toContain("served");
    await expect(search.run({ service: "../etc" })).rejects.toThrow("unknown service");
  });

  it("has nothing to offer without logs or metrics", async () => {
    await expect(createAppTools({ logs: uploadedLogs([]) })).rejects.toThrow("no logs or metrics");
  });
});

describe("investigating a connected application", () => {
  it("tells the model about the application and accepts only its services", async () => {
    const { tools, services } = await createAppTools({ logs: files });
    const submit = (service: string) =>
      call("submit_report", { ...REPORT, service, evidence: [{ call: "c1", finding: "f" }] });
    const { model, histories } = scriptedModel([
      [call("search_logs", { service: "api.log" })],
      [submit("orders")],
      [submit("api.log")],
    ]);
    const { report } = await investigate(model, tools, "checkout fails", {
      profile: appProfile("A shop", services),
    });
    expect(report.service).toBe("api.log");
    expect(histories[0]![0]!.parts[0]!.text).toBe("Reported problem: checkout fails");
  });
});

describe("Docker", () => {
  const frame = (stream: number, text: string) => {
    const header = Buffer.alloc(8);
    header[0] = stream;
    header.writeUInt32BE(Buffer.byteLength(text), 4);
    return Buffer.concat([header, Buffer.from(text)]);
  };

  it("reads output with and without a terminal", () => {
    expect(demultiplex(Buffer.concat([frame(1, "out\n"), frame(2, "err\n")]))).toBe("out\nerr\n");
    expect(demultiplex(Buffer.from("plain text\n"))).toBe("plain text\n");
  });

  it("says how to switch it on when the proxy is not there", async () => {
    const missing = (async () => {
      throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    }) as typeof fetch;
    await expect(new Docker("http://docker-proxy", missing).containers()).rejects.toThrow(
      DockerOff,
    );
  });
});
