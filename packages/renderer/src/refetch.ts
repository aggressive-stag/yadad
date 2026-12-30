import { useEffect, useState } from "react";

/**
 * Card 120: the tick a view refetches on. It grows by one each time one of the
 * host's triggers fires — a timer (`refetchInterval`, in milliseconds) and/or
 * the window gaining focus (`refetchOnFocus`). A renderer folds the tick into
 * its load, so the view re-reads its records and notices what changed elsewhere
 * (a record removed by another session, a value edited in another tab) without
 * the host polling and bumping `reloadKey` by hand.
 *
 * It is 0 until the first trigger, so folding it into a load's dependencies
 * costs nothing on mount: the first read is the mount read. A non-positive or
 * non-finite `refetchInterval` and anything other than `true` for
 * `refetchOnFocus` set no trigger, so the tick never moves and the view loads
 * only when its query or the host's own reload signals change.
 */
export function useRefetchTick(refetchInterval: number | undefined, refetchOnFocus: boolean | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (refetchInterval === undefined || !Number.isFinite(refetchInterval) || refetchInterval <= 0) return;
    const id = setInterval(() => setTick((t) => t + 1), refetchInterval);
    return () => clearInterval(id);
  }, [refetchInterval]);
  useEffect(() => {
    if (refetchOnFocus !== true) return;
    const onFocus = (): void => setTick((t) => t + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetchOnFocus]);
  return tick;
}