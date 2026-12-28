// RFC 0013 item 17: how far a form item's stepper buttons move. A param that only says this never holds the
// form back: a value that cannot be used means the buttons move by `step`.

import { isParamRef, sectionItems, stepIncrement } from "@yadad/core";
import type { EntityDocument, FormView, ParamValues } from "@yadad/core";
import { useEffect, useRef } from "react";
import type { DocumentSet } from "./document-set.js";

/**
 * The view without the params that only an `increment` reads, so that the usual rules (a value of the wrong
 * type counts as missing, and shows "nothing chosen yet") never apply to them.
 */
export function withoutIncrementParams(view: FormView, documents: DocumentSet | undefined): FormView {
  const moves = new Set(view.sections.flatMap(sectionItems).flatMap((i) => (isParamRef(i.increment) ? [i.increment.param] : [])));
  if (moves.size === 0 || view.params === undefined) return view;
  const from = view.startFrom === undefined ? undefined : documents?.views.get(view.startFrom.view);
  for (const entry of view.initial ?? []) if (isParamRef(entry.value)) moves.delete(entry.value.param);
  if (view.record !== undefined) moves.delete(view.record.param);
  if (from?.kind === "table") for (const p of from.params ?? []) moves.delete(p.id);
  return { ...view, params: view.params.filter((p) => !moves.has(p.id)) };
}

/** The increment of each field that has a usable one. A value that is given and cannot be used is warned about once. */
export function useIncrements(view: FormView, entity: EntityDocument, params: ParamValues | undefined): ReadonlyMap<string, number> {
  const increments = new Map<string, number>();
  const ignored: { readonly key: string; readonly text: string }[] = [];
  for (const item of view.sections.flatMap(sectionItems)) {
    const field = entity.fields.find((f) => f.id === item.field);
    if (item.increment === undefined || field?.type !== "number") continue;
    let value: unknown = item.increment;
    if (isParamRef(item.increment)) {
      const id = item.increment.param;
      // A host may pass `null` for a record that has no increment of its own.
      const given: unknown = params !== undefined && Object.hasOwn(params, id) ? params[id] : undefined;
      value = given === undefined || given === null || given === "" ? view.params?.find((p) => p.id === id)?.default : given;
      if (value === undefined) continue;
    }
    const usable = typeof value === "number" ? stepIncrement(value, field.step) : undefined;
    if (usable !== undefined) {
      increments.set(field.id, usable);
      continue;
    }
    const said = typeof value === "string" ? JSON.stringify(value.slice(0, 40)) : String(value);
    const needs = field.step === undefined ? "a number above 0" : `a number above 0 that is a whole number of steps of ${field.step}`;
    ignored.push({ key: `${field.id}:${said}`, text: `yadad: form "${view.id}" ignores the increment ${said} for field "${field.id}": it needs ${needs}. Its buttons move by the step.` });
  }

  const warned = useRef(new Set<string>());
  useEffect(() => {
    for (const { key, text } of ignored) {
      if (warned.current.has(key)) continue;
      warned.current.add(key);
      console.warn(text);
    }
  });
  return increments;
}
