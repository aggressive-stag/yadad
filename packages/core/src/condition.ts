// Conditions are JSON, never strings (ARCHITECTURE.md §6): a small AST that
// core validates and runtime evaluates against a record's values.

/** A value a condition compares against. Dates compare as "YYYY-MM-DD" strings. */
export type Scalar = string | number | boolean;

/**
 * A date relative to the viewer's local date: 0 is today, -7 a week ago, 1
 * tomorrow. The runtime turns it into a "YYYY-MM-DD" Scalar before a
 * condition is evaluated or sent to a DataAdapter, so adapters and servers
 * never see this shape. Only valid on `date` fields.
 */
export interface RelativeDate {
  readonly daysFromToday: number;
}

/**
 * An instant relative to now: 0 is now, -24 a day ago, 2 in two hours. The
 * runtime turns it into a stored "...Z" instant at query time, so adapters and
 * servers never see this shape. Only valid on `datetime` fields.
 */
export interface RelativeInstant {
  readonly hoursFromNow: number;
}

/**
 * A value chosen while the app runs (RFC 0013 item 1): `{ "param": "<id>" }` names a param the view declares.
 * The runtime replaces it with the param's value before any query, exactly as it does relative dates, so no
 * adapter, server or `evaluateCondition` ever sees one. Only legal in a filter (a view's `filter`, a named
 * filter, a widget's `filter`), a quick filter's `default` and a calendar's `anchor`.
 */
export interface ParamRef {
  readonly param: string;
}

/** What eq/neq/gt/gte/lt/lte compare a field with: a fixed value, a relative date (date fields only), a relative instant (datetime fields only) or a param (a filter only). */
export type ComparisonValue = Scalar | RelativeDate | RelativeInstant | ParamRef;

/** Relative dates may reach at most this many days from today (about 100 years). */
export const MAX_RELATIVE_DAYS = 36500;

/** Relative instants may reach at most this many hours from now (about 100 years). */
export const MAX_RELATIVE_HOURS = 876000;

/** The comparison ops that accept a relative date or a relative instant. */
export const RELATIVE_DATE_OPS = ["eq", "neq", "gt", "gte", "lt", "lte"] as const;

export type Condition =
  /** Compare a field with a value. Ordering ops only match values of the same type. */
  | { readonly op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte"; readonly field: string; readonly value: ComparisonValue }
  /** The field equals one of the values. */
  | { readonly op: "in"; readonly field: string; readonly values: readonly Scalar[] }
  /** Case-insensitive substring match on a text value. */
  | { readonly op: "contains"; readonly field: string; readonly value: string | ParamRef }
  /** No value (missing, null or blank text), or any value. */
  | { readonly op: "empty" | "notEmpty"; readonly field: string }
  /** All (and) or any (or) of the conditions. An empty "and" is true; an empty "or" is false. */
  | { readonly op: "and" | "or"; readonly conditions: readonly Condition[] }
  | { readonly op: "not"; readonly condition: Condition }
  /** The viewer's value for this fact is one of these (RFC 0006). Reads the viewer, not the record. */
  | { readonly op: "viewerIn"; readonly fact: string; readonly values: readonly (string | boolean)[] }
  /**
   * A record field compared with the viewer's value of a declared fact
   * (RFC 0009 item 1) — `values[field] === viewer[fact]`. A RECORD condition:
   * legal in a filter, illegal among viewer-only conditions. The fact must be
   * declared on the context's viewer document; a reference field compares
   * against fact values that are record ids.
   */
  | { readonly op: "fieldEqFact"; readonly field: string; readonly fact: string };

/** The subset of conditions for places that have no record: `viewerIn`, `and`, `or`, `not`. */
export type ViewerCondition =
  | Extract<Condition, { readonly op: "viewerIn" }>
  | { readonly op: "and" | "or"; readonly conditions: readonly ViewerCondition[] }
  | { readonly op: "not"; readonly condition: ViewerCondition };

export type ConditionOp = Condition["op"];

/** True for a `{ daysFromToday }` value. Shape only; the validator checks the number. */
export function isRelativeDate(value: unknown): value is RelativeDate {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "daysFromToday" in value;
}

/** True for a `{ hoursFromNow }` value. Shape only; the validator checks the number. */
export function isRelativeInstant(value: unknown): value is RelativeInstant {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "hoursFromNow" in value;
}

/** True for a `{ param }` value. Shape only; the validator checks the id. */
export function isParamRef(value: unknown): value is ParamRef {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "param" in value;
}

/** The ops whose `value` may be a `{ param }`. */
export const PARAM_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains"] as const;

/**
 * Every param id a condition reads, in order, repeats kept. A leaf that is not a comparison reads none.
 */
export function conditionParams(condition: Condition | undefined): string[] {
  if (!condition) return [];
  switch (condition.op) {
    case "and":
    case "or":
      return condition.conditions.flatMap(conditionParams);
    case "not":
      return conditionParams(condition.condition);
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "contains":
      return isParamRef(condition.value) ? [condition.value.param] : [];
    default:
      return [];
  }
}

export const CONDITION_OPS: readonly ConditionOp[] = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "contains", "empty", "notEmpty", "and", "or", "not", "viewerIn", "fieldEqFact"];

/** Every record field id a condition refers to, for checking them against the entity. A `viewerIn` leaf names no field. */
export function conditionFields(condition: Condition): string[] {
  switch (condition.op) {
    case "and":
    case "or":
      return condition.conditions.flatMap(conditionFields);
    case "not":
      return conditionFields(condition.condition);
    case "viewerIn":
      return [];
    default:
      return [condition.field];
  }
}

/** Every viewer fact id a condition reads (one per `viewerIn` leaf, in order, repeats kept). */
export function conditionViewerFacts(condition: Condition): string[] {
  switch (condition.op) {
    case "and":
    case "or":
      return condition.conditions.flatMap(conditionViewerFacts);
    case "not":
      return conditionViewerFacts(condition.condition);
    case "viewerIn":
    case "fieldEqFact": // RFC 0009: reads one fact AND one field
      return [condition.fact];
    default:
      return [];
  }
}
