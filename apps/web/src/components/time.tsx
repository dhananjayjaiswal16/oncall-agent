"use client";

import { useSyncExternalStore } from "react";
import { utcTime } from "../lib/describe";

const subscribe = () => () => {};
const local = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** In the viewer's time zone, which the server cannot know, so it renders UTC first. */
export function Time({ iso }: { iso: string }) {
  const text = useSyncExternalStore(
    subscribe,
    () => local(iso),
    () => utcTime(iso),
  );
  return <time dateTime={iso}>{text}</time>;
}
