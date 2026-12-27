// RFC 0013 item 1: the renderer half of params. A view resolves the host's `params` object before anything else
// happens; a required param with no value shows one message and runs no query.

import type { ParamValues } from "@yadad/core";
import { NO_PARAMS, resolveParams } from "@yadad/runtime";
import { isRelativeDate, isRelativeInstant } from "@yadad/core";
import type { ParamsHolder, ReadyParams, ResolvedParams } from "@yadad/runtime";
import { Activity, createContext, useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { followsClock, useClock } from "./relative.js";
import { useContentStable } from "./use-stable.js";

/**
 * The params whose value, as passed down here, is a relative default ("today") a view worked out, not one
 * the host gave. It moves by itself at midnight, which must not change a form under the person typing.
 */
const FollowsClock = createContext<ReadonlySet<string>>(new Set());

export interface ParamScope {
  /** Ids (RFC 0013 item 3) whose value is a relative default, here or in a view around this one. */
  readonly derived: ReadonlySet<string>;
  readonly resolved: ResolvedParams;
  /**
   * What the views this one embeds or opens are given: the host's object with this view's resolved values over
   * it, because values pass by id (a default declared here reaches the inner view).
   */
  readonly pass: ParamValues | undefined;
}

const readyKey = (ready: ReadyParams): string => JSON.stringify([[...ready.values], [...ready.unset]]);

/**
 * Resolves `view`'s params. A ready result stays the **same object** while its values are the same, whatever the
 * host rebuilt, so effects and memos may depend on it. A relative default ("today") is worked out when the view
 * opens, when a given value or `now` changes, at midnight and when the page is shown again, never on an
 * unrelated render.
 */
export function useParamScope(view: ParamsHolder & { readonly id: string }, params: ParamValues | undefined, now?: Date): ParamScope {
  const declared = view.params;
  const given = useContentStable(params);
  // Only the declared ids: a host may keep one object for the whole page.
  const raw = useContentStable((declared ?? []).map((p) => (given !== undefined && Object.hasOwn(given, p.id) ? given[p.id] : undefined)));
  const nowMs = now?.getTime();
  // A relative default ("today") is worked out again at midnight and when the page is shown again (item 9).
  const tick = useClock(followsClock(declared), undefined, now);
  const fresh = useMemo(() => resolveParams(view, given, nowMs === undefined ? undefined : new Date(nowMs)), [declared, raw, nowMs, tick]);
  const last = useRef<{ readonly key: string; readonly ready: ReadyParams } | undefined>(undefined);
  let resolved = fresh;
  if (fresh.status === "ready" && fresh !== NO_PARAMS) {
    const key = readyKey(fresh);
    if (last.current?.key !== key) last.current = { key, ready: fresh };
    resolved = last.current.ready;
  }
  const pass = useContentStable(resolved.status === "ready" && resolved !== NO_PARAMS ? { ...given, ...Object.fromEntries(resolved.values) } : given);
  const outer = useContext(FollowsClock);
  const own = (declared ?? []).filter((p) => (given?.[p.id] === undefined || given[p.id] === "") && (isRelativeDate(p.default) || isRelativeInstant(p.default))).map((p) => p.id);
  const derived = useContentStable<ReadonlySet<string>>(new Set([...outer, ...own]));

  const warned = useRef(new Set<string>());
  useEffect(() => {
    if (resolved.status !== "missing") return;
    for (const id of resolved.rejected) {
      if (warned.current.has(id)) continue;
      warned.current.add(id);
      console.warn(`yadad: view "${view.id}" was given a value it cannot use for param "${id}" (wrong type, too long, or not a real date), so it shows nothing until it gets one it can.`);
    }
  }, [resolved, view.id]);

  return { resolved, pass, derived };
}

/** The "nothing chosen yet" state: the message the runtime worded from the params' labels. */
export function ParamsMissingNote({ message }: { readonly message: string }): ReactNode {
  return (
    <p role="status" data-yadad-params-missing="">
      {message}
    </p>
  );
}

/**
 * Draws a view once every required param has a value. A view that was never ready is not mounted at all, so it
 * cannot read anything. One that goes back to missing stays mounted but hidden: its effects are stopped (no
 * query runs, and an answer still on its way is dropped), and what the person typed into it is still there when
 * the value comes back. A view with no params is drawn as it always was.
 */
export function ParamsGate({ resolved, derived, children }: { readonly resolved: ResolvedParams; readonly derived: ReadonlySet<string>; readonly children: (ready: ReadyParams) => ReactNode }): ReactNode {
  const last = useRef<ReadyParams | undefined>(undefined);
  if (resolved.status === "ready") last.current = resolved;
  if (resolved === NO_PARAMS) return children(resolved);
  return (
    <FollowsClock.Provider value={derived}>
      {resolved.status === "missing" && <ParamsMissingNote message={resolved.message} />}
      {last.current !== undefined && <Activity mode={resolved.status === "ready" ? "visible" : "hidden"}>{children(last.current)}</Activity>}
    </FollowsClock.Provider>
  );
}
