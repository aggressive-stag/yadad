// RFC 0013 item 9, rollover: values that follow the clock ({ daysFromToday }, { hoursFromNow }, { startOf })
// are resolved again at the viewer's next midnight and when a hidden page is shown again, and a view reads
// again only if one of them came out differently.

import { dayIn, nextDayStart } from "@yadad/runtime";
import { useEffect, useRef, useState } from "react";

// The runtime-free DOM surface this needs, so the file says what it touches.
declare const document: {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
};

const RELATIVE = /"(?:startOf|daysFromToday|hoursFromNow)":/;
const reads = new WeakMap<object, boolean>();

/** Whether any of these documents or conditions holds a value that follows the clock. */
export function followsClock(...parts: readonly (object | undefined)[]): boolean {
  return parts.some((part) => {
    if (part === undefined) return false;
    let found = reads.get(part);
    if (found === undefined) {
      found = RELATIVE.test(JSON.stringify(part));
      reads.set(part, found);
    }
    return found;
  });
}

/** The longest one wait: a sleeping device may hold a timer back, so the day is looked at at least this often. */
const LONGEST_WAIT_MS = 3_600_000;

/**
 * A number that changes when the day changes (in the viewer's zone or the environment's, which plain relative
 * dates use) and when a hidden page is shown again. Stays 0 while `enabled` is false, and when the host
 * gives its own clock (`now`): then the host says when time has passed.
 */
export function useClock(enabled: boolean, timeZone: string | undefined, now: Date | undefined): number {
  const [tick, setTick] = useState(0);
  const last = useRef<string | undefined>(undefined);
  const running = enabled && now === undefined;
  useEffect(() => {
    if (!running) return;
    const day = (): string => `${dayIn(new Date(), timeZone)} ${dayIn(new Date())}`;
    const look = (always: boolean): void => {
      const today = day();
      const changed = last.current !== undefined && last.current !== today;
      last.current = today;
      if (always || changed) setTick((t) => t + 1);
    };
    // A view that was hidden, its effects stopped, may come back on another day.
    look(false);
    let timer: ReturnType<typeof setTimeout>;
    const wait = (): void => {
      const at = new Date();
      const next = Math.min(nextDayStart(at, timeZone).getTime(), nextDayStart(at).getTime());
      timer = setTimeout(() => {
        look(false);
        wait();
      }, Math.min(Math.max(next - at.getTime(), 100), LONGEST_WAIT_MS));
    };
    wait();
    const shown = (): void => {
      if (document.visibilityState === "visible") look(true);
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [running, timeZone]);
  return tick;
}

/**
 * Counts the clock ticks that changed what `resolve` gives for the same `source`. Put it in a load's
 * dependencies: the view then reads again only when a value changed.
 */
export function useRollover(resolve: () => string, source: unknown, tick: number): number {
  const [state, setState] = useState(() => ({ tick, source, value: resolve(), count: 0 }));
  if (state.tick !== tick || state.source !== source) {
    const value = resolve();
    setState({ tick, source, value, count: state.source === source && state.value !== value ? state.count + 1 : state.count });
  }
  return state.count;
}
