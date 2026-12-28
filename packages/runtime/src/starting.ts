// RFC 0013 item 3: what a new record starts with, and what counts as typed by a person. A starting value is
// not typed input: a form keeps only what the person changed, and shows that over the starting values.

import { isIsoDatetime, isParamRef, isPeriodStart, isRelativeDate, isRelativeInstant, sectionItems } from "@yadad/core";
import type { Condition, EntityDocument, Field, FieldValue, FormView, InitialValue, ParamValues, RecordAction, RecordValues, ResolvedViewer } from "@yadad/core";
import { dateFromToday, instantFromNow } from "./condition.js";
import { instantToLocal } from "./datetime.js";
import { setFieldValue } from "./form.js";
import type { FormState } from "./form.js";
import { resolveParams } from "./params.js";
import type { ReadyParams } from "./params.js";
import { periodStart } from "./periods.js";
import { validateRecord } from "./record.js";

/** What `startingValues` needs besides the documents and the params. */
export interface StartingContext {
  /** The moment relative values are counted from (default: the current time). A form keeps it while it is being filled in. */
  readonly now?: Date | undefined;
  /** The viewer's zone, for `{ startOf }` (default the environment's). */
  readonly timeZone?: string | undefined;
  readonly viewer?: ResolvedViewer | undefined;
}

/** What a condition says whatever the record holds: true, false, or undefined when the record decides. */
function forViewer(condition: Condition, viewer: ResolvedViewer | undefined): boolean | undefined {
  switch (condition.op) {
    case "viewerIn": {
      const entry = viewer?.facts.find((f) => f.fact === condition.fact);
      return entry !== undefined && condition.values.includes(entry.value);
    }
    case "and":
    case "or": {
      const decides = condition.op === "or";
      const results = condition.conditions.map((c) => forViewer(c, viewer));
      if (results.includes(decides)) return decides;
      return results.includes(undefined) ? undefined : !decides;
    }
    case "not": {
      const inner = forViewer(condition.condition, viewer);
      return inner === undefined ? undefined : !inner;
    }
    default:
      return undefined;
  }
}

/**
 * The values a new record of this form starts with (RFC 0013 item 3), by field id: constants as they are,
 * relative dates, instants and period starts made fixed, `{ param }` replaced by the param's value. A field
 * with nothing to start with (an unset optional param) is left out, and so is one whose item this viewer can
 * never see, whatever the record holds: a value they may not write is not sent for them.
 */
export function startingValues(entity: EntityDocument, view: FormView, params: ReadyParams, context: StartingContext = {}): RecordValues {
  if (view.initial === undefined) return {};
  const now = context.now ?? new Date();
  const items = new Map(view.sections.flatMap(sectionItems).map((i) => [i.field, i]));
  const out: Record<string, FieldValue> = {};
  for (const { field: id, value } of view.initial) {
    const field = entity.fields.find((f) => f.id === id);
    const shownWhen = items.get(id)?.visibleWhen;
    if (field === undefined || field.readOnly === true || (shownWhen !== undefined && forViewer(shownWhen, context.viewer) === false)) continue;
    if (isParamRef(value)) {
      const given = params.values.get(value.param);
      if (given !== undefined) out[id] = given;
    } else {
      const fixed = fixedValue(field, value, now, context.timeZone);
      if (fixed !== undefined) out[id] = fixed;
    }
  }
  return out;
}

/** A relative value made fixed, a constant as it is. */
function fixedValue(field: Field, value: Exclude<InitialValue, { readonly param: string }>, now: Date, timeZone: string | undefined): FieldValue | undefined {
  if (isRelativeDate(value)) return dateFromToday(value.daysFromToday, now);
  if (isRelativeInstant(value)) return instantFromNow(value.hoursFromNow, now);
  if (isPeriodStart(value)) return field.type === "date" || field.type === "datetime" ? periodStart(value, field.type, now, timeZone) : undefined;
  return value;
}

/**
 * What a new record copies from `source` under `startFrom` (RFC 0013 item 3), by field id: the values of
 * `startFrom.fields` that the field would take today. Left out: a read-only field, one the form does not show
 * or this viewer can never see, an empty value and one that breaks the field's type, options or limits.
 * `source` is the values of the record read, or of the record just saved.
 */
export function copiedValues(entity: EntityDocument, view: FormView, source: RecordValues, viewer?: ResolvedViewer): RecordValues {
  const items = new Map(view.sections.flatMap(sectionItems).map((i) => [i.field, i]));
  const out: Record<string, FieldValue> = {};
  for (const id of view.startFrom?.fields ?? []) {
    const field = entity.fields.find((f) => f.id === id);
    const item = items.get(id);
    if (field === undefined || item === undefined || field.readOnly === true) continue;
    if (item.visibleWhen !== undefined && forViewer(item.visibleWhen, viewer) === false) continue;
    const value = Object.hasOwn(source, id) ? source[id] : undefined;
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    if (validateRecord({ ...entity, fields: [field] }, { [id]: value }).length > 0) continue;
    out[id] = value;
  }
  return out;
}

/**
 * What an action dialog's inputs hold when it opens (RFC 0013 item 3): each input's `default`, relative ones
 * worked out from `context.now`. An input without one is left out.
 */
export function actionInputDefaults(action: RecordAction, context: StartingContext = {}): RecordValues {
  const now = context.now ?? new Date();
  const out: Record<string, FieldValue> = {};
  for (const field of action.input ?? []) {
    const value = field.default === undefined ? undefined : fixedValue(field, field.default, now, context.timeZone);
    if (value !== undefined) out[field.id] = value;
  }
  return out;
}

/**
 * The record id a create form's draft is kept under (`DraftStore`), or undefined for the usual "new" one.
 * A param that starts a field the person may not see (not on the form, or on it with a `visibleWhen`) is part
 * of what the form is about, so its value is part of the id: input typed under one value is never shown, or
 * saved, under another. `starting` is `startingValues`'s result. `followsClock` names params whose value is a
 * relative default the host did not give: they move by themselves and do not make it another form.
 */
export function startingDraftId(view: FormView, starting: RecordValues, followsClock?: ReadonlySet<string>): string | undefined {
  const always = new Set(view.sections.flatMap(sectionItems).filter((i) => i.visibleWhen === undefined).map((i) => i.field));
  const about = (view.initial ?? [])
    .filter((e) => isParamRef(e.value) && !followsClock?.has(e.value.param) && !always.has(e.field) && starting[e.field] !== undefined)
    .map((e) => [e.field, starting[e.field]] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return about.length === 0 ? undefined : `new:${JSON.stringify(about)}`;
}

/**
 * The draft id a form opens with under these params, for a host that fills a `DraftStore` itself (a
 * state preview): `store.save(view.id, formDraftId(entity, view, params, context), draft)`. Undefined for
 * the usual "new" one, also while a required param is missing. For a form whose `record` param is set it is the record's id.
 */
export function formDraftId(entity: EntityDocument, view: FormView, params: ParamValues | undefined, context: StartingContext = {}): string | undefined {
  const resolved = resolveParams(view, params, context.now);
  if (resolved.status !== "ready") return undefined;
  const record = view.record === undefined ? undefined : resolved.values.get(view.record.param);
  // A form that edits the record its param names keeps the draft under that record (RFC 0013 item 4).
  return record === undefined ? startingDraftId(view, startingValues(entity, view, resolved, context)) : String(record);
}

/**
 * Two values a person could not tell apart in the field's control: all empty ones are one (null, no value,
 * empty text, an empty list, and for a checkbox false), lists are compared item by item, line endings are
 * not looked at, and instants are compared to the minute, as the picker shows them.
 */
export function sameFieldValue(field: Field, a: FieldValue | undefined, b: FieldValue | undefined, timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone): boolean {
  const empty = (v: FieldValue | undefined): boolean =>
    v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0) || (field.type === "boolean" && v === false);
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  if (typeof a === "string" && typeof b === "string") {
    if (field.type === "datetime" && isIsoDatetime(a) && isIsoDatetime(b)) return instantToLocal(a, timeZone) === instantToLocal(b, timeZone);
    return a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");
  }
  return a === b;
}

/**
 * Takes what the person put in a control over a value the field already had (`was`: the loaded record's, or
 * the starting value). Put back to that, the field stops counting as typed; emptied, it is a change to null.
 */
export function setTypedValue(state: FormState, field: Field, value: FieldValue | undefined, was: FieldValue | undefined, timeZone?: string): FormState {
  return setFieldValue(state, field.id, sameFieldValue(field, value, was, timeZone) ? undefined : value === undefined ? null : value);
}

/** `typed` without the entries that equal what `was` holds: what a draft may hold that nobody changed. */
export function withoutUnchanged(entity: EntityDocument, typed: RecordValues, was: RecordValues, timeZone?: string): RecordValues {
  return Object.fromEntries(
    Object.entries(typed).filter(([id, value]) => {
      const field = entity.fields.find((f) => f.id === id);
      return field === undefined || !sameFieldValue(field, value, was[id], timeZone);
    }),
  );
}
