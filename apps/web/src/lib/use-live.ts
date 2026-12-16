"use client";

import { useEffect, useState } from "react";

const RETRY_MS = 3000;

/** The latest snapshot of a server-sent event stream, reconnecting for as long as it is shown. */
export function useLive<T>(url: string, initial: T | null) {
  const [data, setData] = useState(initial);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;

    const open = () => {
      source = new EventSource(url);
      source.onopen = () => setOffline(false);
      source.addEventListener("snapshot", (event: MessageEvent<string>) =>
        setData(JSON.parse(event.data) as T),
      );
      source.onerror = () => {
        setOffline(true);
        // The browser retries a dropped connection itself, but gives up after an error reply.
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(open, RETRY_MS);
      };
    };

    open();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  }, [url]);

  return { data, offline };
}
