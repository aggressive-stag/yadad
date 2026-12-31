// RFC 0013 item 1: resolving params. A view declares the values it needs; the host passes one `ParamValues`
// object; this module turns the two into typed values, or into the list of what is missing, BEFORE any query.
// A `{ param }` never reaches an adapter, a server or `evaluateCondition` as if it were a value, and a param
// that cannot be resolved never widens a query: the filter that reads it matches nothing instead.

import {
  PARAM_REFERENCE_MAX,
  PARAM_TEXT_MAX,
  isIsoDate,
  isIsoDatetime,
  isParamRef,
  isRelativeDate,
  isRelativeInstant,
} from "@yadad/core";
import type { CalendarView, Condition, ParamDeclaration, ParamValue, ParamValues, QuickFilter, QuickFilterDefault } from "@yadad/core";
import { MATCHES_NOTHING, dateFromToday, instantFromNow, resolveRelativeDates } from "./condition.js";
import type { DateContext } from "./condition.js";

/** Anything that may declare params: all five view kinds. */
export interface ParamsHolder {
  readonly params?: readonly ParamDeclaration[] | undefined;
}

/** Every param has a value (given, or its default), or is an optional one left unset. Queries may run. */
export interface ReadyParams {
  readonly status: "ready";
  /** The params that have a value, by id. Never holds an unset optional param. */
  readonly values: ReadonlyMap<string, ParamValue>;
  /** Optional params with no value: the comparisons that read them are dropped. */
  readonly unset: ReadonlySet<string>;
}

/** At least one required param has no value. No query may run: show `message` instead. */
export interface MissingParams {
  readonly status: "missing";
  /** The required params with no usable value, in declaration order. */
  readonly missing: readonly ParamDeclaration[];
  /**
   * Ids whose given value had the wrong type, or was too long, or was not a real date (a mangled link). Each
   * is also in `missing`, even when the param has a default or is optional: falling back would show other data
   * than the link asked for. A renderer logs these once with a console warning.
   */
  readonly rejected: readonly string[];
  /** "Exercise: nothing chosen yet." (the labels, joined, then the words). */
  readonly message: string;
}

export type ResolvedParams = ReadyParams | MissingParams;

const NO_VALUES: ReadonlyMap<string, ParamValue> = new Map();
const NONE_UNSET: ReadonlySet<string> = new Set();
/** What a view with no `params` resolves to. One shared object: documents that use no params pay nothing. */
export const NO_PARAMS: ReadyParams = Object.freeze({ status: "ready", values: NO_VALUES, unset: NONE_UNSET });

/** True when `value` is a usable value for `param`: the right type, within the limits, a real date or instant. */
export function paramValueFits(param: ParamDeclaration, value: unknown): value is ParamValue {
  switch (param.type) {
    case "text":
      return typeof value === "string" && value.length <= PARAM_TEXT_MAX;
    case "reference":
      return typeof value === "string" && value.length <= PARAM_REFERENCE_MAX;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "date":
      return typeof value === "string" && isIsoDate(value);
    case "datetime":
      return typeof value === "string" && isIsoDatetime(value);
  }
}

/** The value a param's `default` stands for, working a relative date or instant out from `now`. */
function defaultOf(param: ParamDeclaration, now: Date | undefined): ParamValue | undefined {
  const def = param.default;
  if (def === undefined) return undefined;
  if (isRelativeDate(def)) return dateFromToday(def.daysFromToday, now);
  if (isRelativeInstant(def)) return instantFromNow(def.hoursFromNow, now);
  return def;
}

/**
 * Settles each param the view declares against the object the host passed (RFC 0013 item 1):
 *
 * - A given value of the right type is used. An empty text, `undefined` or a missing key is "not given".
 * - Not given: the `default` (relative ones worked out from `now`), else unset when `optional`, else missing.
 * - A given value of the wrong type (a string where a number belongs, `NaN`, an impossible date, text over
 *   the limit) is **missing**, and listed in `rejected`, whatever the param's other states.
 *
 * Ids the view does not declare are ignored, and only own properties of `given` are read, so `__proto__` or
 * `constructor` in the object can never stand in for a value. A view with no `params` returns the shared
 * `NO_PARAMS` without looking at `given`.
 */
export function resolveParams(view: ParamsHolder, given: ParamValues | undefined, now?: Date): ResolvedParams {
  const params = view.params;
  if (params === undefined || params.length === 0) return NO_PARAMS;
  const values = new Map<string, ParamValue>();
  const unset = new Set<string>();
  const missing: ParamDeclaration[] = [];
  const rejected: string[] = [];
  for (const param of params) {
    const raw: unknown = given !== undefined && Object.hasOwn(given, param.id) ? given[param.id] : undefined;
    if (raw === undefined || raw === "") {
      const fallback = defaultOf(param, now);
      if (fallback !== undefined) values.set(param.id, fallback);
      else if (param.optional === true) unset.add(param.id);
      else missing.push(param);
    } else if (paramValueFits(param, raw)) {
      values.set(param.id, raw);
    } else {
      rejected.push(param.id);
      missing.push(param);
    }
  }
  if (missing.length === 0) return { status: "ready", values, unset };
  return { status: "missing", missing, rejected, message: `${missing.map((p) => p.label).join(", ")}: nothing chosen yet.` };
}

/** Marks a comparison dropped for an unset optional param. */
const DROP = Symbol("drop");

/** Thrown inside `applyTo` for a param nothing can resolve: the whole condition then matches nothing, because dropping just that leaf could widen it (under a `not`, say). */
class Unresolvable extends Error {}

function applyTo(condition: Condition, params: ReadyParams, droppable: boolean): Condition | typeof DROP {
  switch (condition.op) {
    case "and": {
      let changed = false;
      const kept: Condition[] = [];
      for (const child of condition.conditions) {
        const next = applyTo(child, params, droppable);
        if (next !== child) changed = true;
        if (next !== DROP) kept.push(next);
      }
      if (!changed) return condition;
      // An `and` whose every comparison was dropped says nothing; one that never had any is "true" and stays.
      return kept.length === 0 && condition.conditions.length > 0 ? DROP : { op: "and", conditions: kept };
    }
    case "or": {
      const conditions = condition.conditions.map((c) => applyTo(c, params, false) as Condition);
      return conditions.some((c, i) => c !== condition.conditions[i]) ? { op: "or", conditions } : condition;
    }
    case "not": {
      const inner = applyTo(condition.condition, params, false) as Condition;
      return inner === condition.condition ? condition : { op: "not", condition: inner };
    }
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "contains": {
      const ref = condition.value;
      if (!isParamRef(ref)) return condition;
      const value = params.values.get(ref.param);
      if (value === undefined) {
        // Unset and optional: dropping is only legal where the validator allowed it. Anywhere else, and for an id
        // nobody resolved, the answer is "matches nothing": never a wider query than the document asked for.
        if (droppable && params.unset.has(ref.param)) return DROP;
        throw new Unresolvable(ref.param);
      }
      if (condition.op === "contains") {
        if (typeof value !== "string") throw new Unresolvable(ref.param);
        return { op: "contains", field: condition.field, value };
      }
      return { op: condition.op, field: condition.field, value };
    }
    default:
      return condition;
  }
}

/**
 * Replaces every `{ param }` in a condition with the param's value, before the condition goes anywhere
 * (RFC 0013 item 1). An unset optional param drops its comparison, legal only at the top or directly inside
 * `and` conditions from the top; the result is `undefined` when nothing is left. Anything unresolvable (an id
 * the view never declared, an unset param where dropping is not legal) turns the **whole condition** into one
 * that matches nothing, never into a wider one. Conditions without a param come back as the same object.
 * `params` must be `ready`: with a `missing` resolution no query may run at all.
 */
export function applyParams(condition: Condition, params: ReadyParams): Condition | undefined;
export function applyParams(condition: Condition | undefined, params: ReadyParams): Condition | undefined;
export function applyParams(condition: Condition | undefined, params: ReadyParams): Condition | undefined {
  if (condition === undefined) return undefined;
  try {
    const result = applyTo(condition, params, true);
    return result === DROP ? undefined : result;
  } catch (error) {
    if (error instanceof Unresolvable) return MATCHES_NOTHING;
    throw error;
  }
}

/**
 * The filter to send: params applied, then relative dates, instants and period starts made fixed. The one call every query
 * path makes before it asks an adapter. Pass `NO_PARAMS` (or leave `params` out) for a view without params.
 */
export function resolveFilter(condition: Condition | undefined, params: ReadyParams = NO_PARAMS, now?: Date, context?: DateContext): Condition | undefined {
  return resolveRelativeDates(params === NO_PARAMS ? condition : applyParams(condition, params), now, context);
}

/**
 * A table's quick filters with each `{ param }` in a default replaced by its value, so the control starts
 * where the link says (RFC 0013 item 1). The viewer can still change or clear it. An unset param, or a range
 * end that reads one, leaves that part of the default out; a default left empty is removed. Filters that read
 * no param come back as the same objects.
 */
export function applyParamsToQuickFilters(filters: readonly QuickFilter[] | undefined, params: ReadyParams): readonly QuickFilter[] | undefined {
  if (filters === undefined || params === NO_PARAMS) return filters;
  return filters.map((filter) => {
    const def = filter.default;
    if (def === undefined) return filter;
    const next = resolveDefault(def, params);
    if (next === def) return filter;
    const { default: _dropped, ...rest } = filter;
    return next === undefined ? rest : { ...rest, default: next };
  });
}

function resolveDefault(def: QuickFilterDefault, params: ReadyParams): QuickFilterDefault | undefined {
  if (isParamRef(def)) {
    const value = params.values.get(def.param);
    return typeof value === "number" ? undefined : value; // a number belongs in a range's "from" or "to"; the validator refuses it here
  }
  if (typeof def !== "object" || Array.isArray(def)) return def;
  const range = def as { readonly from?: unknown; readonly to?: unknown };
  if (!isParamRef(range.from) && !isParamRef(range.to)) return def;
  const out: { from?: string | number; to?: string | number } = {};
  for (const end of ["from", "to"] as const) {
    const bound = range[end];
    const value = isParamRef(bound) ? params.values.get(bound.param) : bound;
    if (typeof value === "string" || typeof value === "number") out[end] = value;
  }
  return out.from === undefined && out.to === undefined ? undefined : out;
}

/** The day a calendar's `anchor` names, as "YYYY-MM-DD", or undefined when it has none or the param is unset (the calendar opens on today). */
export function calendarAnchor(view: Pick<CalendarView, "anchor">, params: ReadyParams): string | undefined {
  if (view.anchor === undefined) return undefined;
  const value = params.values.get(view.anchor.param);
  return typeof value === "string" && isIsoDate(value) ? value : undefined;
}

/**
 * RFC 0013 item 19: the chosen day, the day the `date` param `chosen` names holds.
 * Undefined when the view declares no `chosen`, the param is unset, or it holds
 * something that is not a real "YYYY-MM-DD" day. The renderer marks that day and
 * passes it to the component; a press reports a day back through `onChosen`.
 */
export function calendarChosen(view: Pick<CalendarView, "chosen">, params: ReadyParams): string | undefined {
  if (view.chosen === undefined) return undefined;
  const value = params.values.get(view.chosen.param);
  return typeof value === "string" && isIsoDate(value) ? value : undefined;
}
