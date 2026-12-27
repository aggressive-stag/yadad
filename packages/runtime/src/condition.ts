import { isEmptyValue } from "./empty.js";
import { conditionParams, isIsoDatetime, isParamRef, isPeriodStart, isRelativeDate, isRelativeInstant, sectionItems } from "@yadad/core";
import type { ComparisonValue, Condition, EntityDocument, FieldValue, FormView, RecordValues, ResolvedViewer, Scalar, ViewerCondition } from "@yadad/core";
import { periodStart } from "./periods.js";


/** Orders two values of the same type; undefined when they cannot be compared or the first is empty. */
function order(a: FieldValue | undefined, b: Scalar): number | undefined {
  if (isEmptyValue(a)) return undefined; // an empty value (including blank text) is above and below nothing
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  return undefined;
}

/** The local calendar date of `now` as "YYYY-MM-DD". */
export function localIsoDate(now: Date): string {
  const pad = (n: number, width: number): string => String(n).padStart(width, "0");
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

/** The local date `days` from `now` (negative: before), as "YYYY-MM-DD". Calendar days, so daylight saving never shifts it. */
export function dateFromToday(days: number, now: Date = new Date()): string {
  return localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

/** The stored UTC instant ("...Z", three fractional digits) `hours` from `now` (negative: before). */
export function instantFromNow(hours: number, now: Date = new Date()): string {
  return new Date(now.getTime() + hours * 3600e3).toISOString();
}

/** Thrown inside this module when a `{ param }` is met where a value must be: the public functions turn it into "matches nothing". */
class UnresolvedParam extends Error {}

/**
 * The condition that matches no record (an empty `or`). What a filter becomes when it still holds a `{ param }`
 * nothing resolved: never a wider query than the document asked for (RFC 0013 item 1).
 */
export const MATCHES_NOTHING: Condition = Object.freeze({ op: "or", conditions: Object.freeze([]) as readonly Condition[] });

let warned = false;
function warnUnresolved(): void {
  if (warned) return;
  warned = true;
  (globalThis as { console?: { warn?: (m: string) => void } }).console?.warn?.("A filter reads a param that was never resolved (this renderer does not read params yet, or the host skipped resolveParams). It matches nothing.");
}

/**
 * What resolving a `{ startOf }` needs: the entity, which says whether the compared field holds days or
 * instants, and the viewer's zone (default the environment's).
 */
export interface DateContext {
  readonly entity?: EntityDocument | undefined;
  readonly timeZone?: string | undefined;
}

/** Thrown for a `{ startOf }` on a field nobody can say is a date or a datetime: like an unresolved param, it matches nothing. */
class UnresolvedPeriod extends Error {}

let warnedPeriod = false;
function warnUnresolvedPeriod(): void {
  if (warnedPeriod) return;
  warnedPeriod = true;
  (globalThis as { console?: { warn?: (m: string) => void } }).console?.warn?.('A filter reads { "startOf" } but was not given the entity with that date or datetime field. It matches nothing.');
}

export function resolveComparisonValue(value: ComparisonValue, now: Date | undefined, type?: "date" | "datetime", timeZone?: string): Scalar {
  if (isPeriodStart(value)) {
    if (type === undefined) throw new UnresolvedPeriod();
    return periodStart(value, type, now, timeZone);
  }
  if (isParamRef(value)) throw new UnresolvedParam(`Param "${value.param}" was never resolved.`);
  if (isRelativeInstant(value)) return instantFromNow(value.hoursFromNow, now);
  return isRelativeDate(value) ? dateFromToday(value.daysFromToday, now) : value;
}

/**
 * Replaces every relative date ({ daysFromToday }) in a condition with the
 * "YYYY-MM-DD" it means on the client's local date, and every relative instant
 * ({ hoursFromNow }) with the stored "...Z" instant (`now`, default the current
 * time). Run it before a filter goes to a DataAdapter, so servers and the
 * records protocol only ever see fixed values. Conditions without a relative
 * date come back as the same object.
 */
export function resolveRelativeDates(condition: Condition, now?: Date, context?: DateContext): Condition;
export function resolveRelativeDates(condition: Condition | undefined, now?: Date, context?: DateContext): Condition | undefined;
export function resolveRelativeDates(condition: Condition | undefined, now?: Date, context?: DateContext): Condition | undefined {
  try {
    // One clock for the whole condition: two leaves can not fall on different sides of midnight.
    return resolveRelative(condition, now ?? new Date(), context);
  } catch (error) {
    if (error instanceof UnresolvedPeriod) {
      warnUnresolvedPeriod();
      return MATCHES_NOTHING;
    }
    // An unresolved param anywhere makes the WHOLE filter match nothing: dropping just the leaf could widen it (under a `not`, or an `or`).
    if (!(error instanceof UnresolvedParam)) throw error;
    warnUnresolved();
    return MATCHES_NOTHING;
  }
}

function resolveRelative(condition: Condition | undefined, now: Date, context: DateContext | undefined): Condition | undefined {
  if (!condition) return condition;
  switch (condition.op) {
    case "and":
    case "or": {
      const conditions = condition.conditions.map((c) => resolveRelative(c, now, context) as Condition);
      return conditions.some((c, i) => c !== condition.conditions[i]) ? { op: condition.op, conditions } : condition;
    }
    case "not": {
      const inner = resolveRelative(condition.condition, now, context) as Condition;
      return inner === condition.condition ? condition : { op: "not", condition: inner };
    }
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (isParamRef(condition.value)) throw new UnresolvedParam(`Param "${condition.value.param}" was never resolved.`);
      if (isPeriodStart(condition.value)) {
        const type = context?.entity?.fields.find((f) => f.id === condition.field)?.type;
        const value = resolveComparisonValue(condition.value, now, type === "date" || type === "datetime" ? type : undefined, context?.timeZone);
        return { op: condition.op, field: condition.field, value };
      }
      return isRelativeDate(condition.value) || isRelativeInstant(condition.value) ? { op: condition.op, field: condition.field, value: resolveComparisonValue(condition.value, now) } : condition;
    case "contains":
      if (isParamRef(condition.value)) throw new UnresolvedParam(`Param "${condition.value.param}" was never resolved.`);
      return condition;
    default:
      return condition;
  }
}

/**
 * Evaluates a condition against a record's values. Comparisons across types
 * are false. Relative dates resolve against `now` (default the current time).
 * A `viewerIn` leaf reads `viewer`; with no viewer, or a fact the viewer does
 * not have, it is false (RFC 0006). A `{ startOf }` resolves in `timeZone`
 * (default the environment's), to a day or an instant as the record's own value is.
 */
export function evaluateCondition(condition: Condition, values: RecordValues, now?: Date, viewer?: ResolvedViewer, timeZone?: string): boolean {
  // A condition that still reads a param never matches: not even an `or` whose other branch holds.
  if (readsParam(condition)) return false;
  try {
    return evaluate(condition, values, now ?? new Date(), viewer, timeZone);
  } catch (error) {
    // A `{ param }` nobody resolved never matches, whatever wraps it (a `not` included).
    if (error instanceof UnresolvedParam) return false;
    throw error;
  }
}

const readsParamCache = new WeakMap<object, boolean>();

/** True when a condition holds a `{ param }` anywhere. Cached per condition object, so the walk is paid once, not per record. */
function readsParam(condition: Condition): boolean {
  let found = readsParamCache.get(condition);
  if (found === undefined) {
    found = conditionParams(condition).length > 0;
    readsParamCache.set(condition, found);
  }
  return found;
}

/** A comparison's value as a fixed one, for a record: a period is a day or an instant as the record's value is. */
function fixedFor(value: ComparisonValue, actual: FieldValue | undefined, now: Date, timeZone: string | undefined): Scalar {
  return resolveComparisonValue(value, now, typeof actual === "string" && isIsoDatetime(actual) ? "datetime" : "date", timeZone);
}

function evaluate(condition: Condition, values: RecordValues, now: Date, viewer: ResolvedViewer | undefined, timeZone: string | undefined): boolean {
  switch (condition.op) {
    case "and":
      return condition.conditions.every((c) => evaluate(c, values, now, viewer, timeZone));
    case "or":
      return condition.conditions.some((c) => evaluate(c, values, now, viewer, timeZone));
    case "not":
      return !evaluate(condition.condition, values, now, viewer, timeZone);
    case "empty":
      return isEmptyValue(values[condition.field]);
    case "notEmpty":
      return !isEmptyValue(values[condition.field]);
    case "in": {
      const v = values[condition.field];
      // RFC 0008 item 15: a tags record matches when ANY element is listed.
      if (Array.isArray(v)) return v.some((tag) => condition.values.includes(tag));
      return condition.values.some((x) => x === v);
    }
    case "contains": {
      if (isParamRef(condition.value)) throw new UnresolvedParam(`Param "${condition.value.param}" was never resolved.`);
      const v = values[condition.field];
      // RFC 0008 item 15: on a tags field `contains` is element membership, not substring.
      if (Array.isArray(v)) return v.includes(condition.value);
      return typeof v === "string" && v.toLowerCase().includes(condition.value.toLowerCase());
    }
    case "viewerIn":
      return viewerIn(condition, viewer);
    case "fieldEqFact": {
      // RFC 0009 item 1 (card 47d): true when the record's field equals the viewer's
      // value of the fact. A missing viewer or an undeclared fact is false — exactly
      // viewerIn's rule, mirrored: unknown facts are a validator concern (47b), and
      // at runtime an absent fact behaves like a viewer who never set one.
      const entry = viewer?.facts.find((f) => f.fact === condition.fact);
      return entry !== undefined && values[condition.field] === resolveComparisonValue(entry.value, now);
    }
    case "eq":
      return values[condition.field] === fixedFor(condition.value, values[condition.field], now, timeZone);
    case "neq":
      return values[condition.field] !== fixedFor(condition.value, values[condition.field], now, timeZone);
    default: {
      const o = order(values[condition.field], fixedFor(condition.value, values[condition.field], now, timeZone));
      if (o === undefined) return false;
      return condition.op === "gt" ? o > 0 : condition.op === "gte" ? o >= 0 : condition.op === "lt" ? o < 0 : o <= 0;
    }
  }
}

/** A `viewerIn` leaf: true when the viewer's value for the fact is listed; false without a viewer or a fact. */
function viewerIn(leaf: { readonly fact: string; readonly values: readonly (string | boolean)[] }, viewer: ResolvedViewer | undefined): boolean {
  const entry = viewer?.facts.find((f) => f.fact === leaf.fact);
  return entry !== undefined && leaf.values.includes(entry.value);
}

/** Evaluates a condition that has no record leaves (RFC 0006): `viewerIn`, `and`, `or`, `not`. */
export function evaluateViewerCondition(condition: ViewerCondition, viewer: ResolvedViewer): boolean {
  switch (condition.op) {
    case "and":
      return condition.conditions.every((c) => evaluateViewerCondition(c, viewer));
    case "or":
      return condition.conditions.some((c) => evaluateViewerCondition(c, viewer));
    case "not":
      return !evaluateViewerCondition(condition.condition, viewer);
    case "viewerIn":
      return viewerIn(condition, viewer);
  }
}

export interface FormRules {
  /** Fields whose visibleWhen is false. */
  readonly hidden: ReadonlySet<string>;
  /** Visible fields whose requiredWhen is true. */
  readonly required: ReadonlySet<string>;
}

/** Which form items are hidden or conditionally required for the current values. */
export function evaluateFormRules(view: FormView, values: RecordValues, viewer?: ResolvedViewer, timeZone?: string): FormRules {
  const hidden = new Set<string>();
  const required = new Set<string>();
  for (const item of view.sections.flatMap(sectionItems)) { // RFC 0008/9: card 47b
    if (item.visibleWhen && !evaluateCondition(item.visibleWhen, values, undefined, viewer, timeZone)) hidden.add(item.field);
    else if (item.requiredWhen && evaluateCondition(item.requiredWhen, values, undefined, viewer, timeZone)) required.add(item.field);
  }
  return { hidden, required };
}

/**
 * What a form actually saves: values of hidden clearWhenHidden fields are
 * dropped, and conditionally required fields become required. Views only
 * tighten the entity's rules, never loosen them.
 */
export function applyFormRules(entity: EntityDocument, view: FormView, values: RecordValues, viewer?: ResolvedViewer, timeZone?: string): { entity: EntityDocument; values: RecordValues } {
  const { hidden, required } = evaluateFormRules(view, values, viewer, timeZone);
  const cleared = new Set(view.sections.flatMap(sectionItems).filter((i) => i.clearWhenHidden === true && hidden.has(i.field)).map((i) => i.field)); // RFC 0008/9: card 47b
  return {
    entity: { ...entity, fields: entity.fields.map((f) => (required.has(f.id) ? { ...f, required: true } : f)) },
    values: Object.fromEntries(Object.entries(values).filter(([k]) => !cleared.has(k))),
  };
}
