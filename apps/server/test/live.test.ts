import { firstValueFrom, Observable, Subject, take, toArray } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangeFeed, type Change, type Listen } from "../src/live/change-feed.js";
import { eventStream } from "../src/live/event-stream.js";
import { SharedStreams } from "../src/live/shared-streams.js";
import { snapshots } from "../src/live/snapshots.js";

afterEach(() => vi.useRealTimers());

describe("the change feed", () => {
  it("resubscribes after losing the database, and says to re-read everything", async () => {
    vi.useFakeTimers();
    let connections = 0;
    let drop!: (error: Error) => void;
    let notify!: (payload: string) => void;
    const listen: Listen = async (onPayload, onLost) => {
      connections++;
      if (connections === 2) throw new Error("still down");
      notify = onPayload;
      drop = onLost;
      return { close: async () => {} };
    };
    const errors: string[] = [];
    const feed = new ChangeFeed(listen, (error) => errors.push(error.message), 100);
    const seen: Change[] = [];
    feed.changes.subscribe((change) => seen.push(change));

    await feed.start();
    notify("4");
    drop(new Error("lost"));
    await vi.advanceTimersByTimeAsync(200);

    expect(seen).toEqual(["all", 4, "all"]);
    expect(errors).toEqual(["lost", "still down"]);
    await feed.close();
    drop(new Error("late"));
    await vi.advanceTimersByTimeAsync(200);
    expect(connections).toBe(3);
  });
});

describe("snapshots", () => {
  const settle = () => vi.advanceTimersByTimeAsync(150);

  function watch(read: () => Promise<string>) {
    vi.useFakeTimers();
    const changes = new Subject<Change>();
    const errors: Error[] = [];
    const seen: string[] = [];
    snapshots({
      changes,
      concerns: (change) => change === 1,
      read,
      onError: (error) => errors.push(error),
    }).subscribe((value) => seen.push(value));
    return { changes, errors, seen };
  }

  it("reads once for a burst of changes, and sends only what is new", async () => {
    const values = ["a", "a", "b"];
    const read = vi.fn(async () => values.shift()!);
    const { changes, seen } = watch(read);

    await settle();
    changes.next(2);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);

    [1, 1, 1].forEach((id) => changes.next(id));
    await settle();
    changes.next(1);
    await settle();

    expect(read).toHaveBeenCalledTimes(3);
    expect(seen).toEqual(["a", "b"]);
  });

  it("tries a failed read again without waiting for another change", async () => {
    let reads = 0;
    const { errors, seen } = watch(async () => {
      if (++reads < 3) throw new Error("down");
      return "a";
    });

    await vi.advanceTimersByTimeAsync(5000);

    expect(seen).toEqual(["a"]);
    expect(errors).toHaveLength(2);
  });

  it("queues no more than one read behind a slow one", async () => {
    let finish!: (value: string) => void;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const { changes, seen } = watch(read);
    await settle();

    for (let i = 0; i < 5; i++) {
      changes.next(1);
      await settle();
    }
    finish("a");
    await settle();
    finish("b");
    await settle();

    expect(read).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(["a", "b"]);
  });
});

describe("shared streams", () => {
  it("runs one source for all viewers, and stops it when the last one leaves", () => {
    let running = 0;
    let started = 0;
    const source = new Observable<number>((subscriber) => {
      running++;
      subscriber.next(++started);
      return () => running--;
    });
    const streams = new SharedStreams<number>();
    const seen: number[] = [];
    const join = () => streams.get("one", () => source).subscribe((value) => seen.push(value));

    const first = join();
    const second = join();
    expect([running, seen]).toEqual([1, [1, 1]]);

    first.unsubscribe();
    second.unsubscribe();
    expect(running).toBe(0);

    join().unsubscribe();
    expect(seen).toEqual([1, 1, 2]);
  });
});

describe("the event stream", () => {
  it("sends heartbeats while open, and ends with the snapshots", async () => {
    vi.useFakeTimers();
    const source = new Subject<string>();
    const all = firstValueFrom(eventStream(source).pipe(take(10), toArray()));
    source.next("a");
    await vi.advanceTimersByTimeAsync(15_000);
    source.complete();

    expect(await all).toEqual([
      { type: "snapshot", data: "a" },
      { type: "ping", data: "" },
    ]);
  });
});
