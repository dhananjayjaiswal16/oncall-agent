/** Each live view holds a connection open for as long as it likes, so there is only room for so many. */
export function viewerLimit({ total, perClient }: { total: number; perClient: number }) {
  const open = new Map<string, number>();
  let all = 0;

  /** Returns how to give the place back, or null if there is none. */
  return function take(client: string): (() => void) | null {
    const mine = open.get(client) ?? 0;
    if (all >= total || mine >= perClient) return null;
    all++;
    open.set(client, mine + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      all--;
      const left = open.get(client)! - 1;
      if (left) open.set(client, left);
      else open.delete(client);
    };
  };
}
