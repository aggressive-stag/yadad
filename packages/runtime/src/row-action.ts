import { isEmptyValue } from "./empty.js";
import { paramValueFits } from "./params.js";
import type { ParamsHolder, ReadyParams } from "./params.js";
import type { Condition, DataRecord, EntityDocument, ParamValue, ParamValues, RecordValues, RowBinding, RowParamBinding } from "@yadad/core";

/**
 * The values a row action's bindings read for one record: its values, plus the
 * record's own id under the reserved key `id` (RFC 0008 item 1) unless the
 * entity declares a field of that name, which then wins.
 */
export function bindingValues(record: DataRecord, entity: EntityDocument): RecordValues {
  return entity.fields.some((f) => f.id === "id") ? record.values : { ...record.values, id: record.id };
}

/**
 * The filter a row action's target view shows for one clicked row: the
 * target's own `filter` AND one `eq(to, row[field])` per binding (an empty row
 * value becomes `empty(to)`). Pure: neither the row, the bindings nor the
 * target's filter is modified, and the target document is never touched.
 * Returns undefined when there is nothing to filter by (no bindings and no
 * own filter).
 */
export function bindFilter(row: RecordValues, bindings: readonly RowBinding[], targetFilter?: Condition): Condition | undefined {
  const bound: Condition[] = bindings.map((b): Condition => {
    const value = row[b.field];
    if (isEmptyValue(value) || value === undefined || value === null) return { op: "empty", field: b.to };
    // RFC 0008 item 15 (card 47k): a tags row value is a list, so it binds with `in` — the target matches when it holds ANY of the row's tags.
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return { op: "eq", field: b.to, value };
    return { op: "in", field: b.to, values: value };
  });
  const all = targetFilter ? [targetFilter, ...bound] : bound;
  if (all.length === 0) return undefined;
  const [only] = all;
  return all.length === 1 && only ? only : { op: "and", conditions: all };
}

/** What one row's press gives a `param` row action's target (RFC 0013 item 2). */
export type RowOpen =
  /** `params` holds every param the target requires and nothing it does not declare. */
  | { readonly status: "open"; readonly params: ParamValues }
  /** A param the target requires has no value for this row (the bound field is empty): offer no control. */
  | { readonly status: "empty"; readonly param: string }
  /** The row holds a value the param can not take: offer no control, and never hand the value over. */
  | { readonly status: "rejected"; readonly param: string };

/**
 * The params a `{ field, param }` row action hands its target for one record. A bound param takes the row's
 * value; any other param the two views share by id takes the value the source view resolved (`source`, its
 * defaults included). `row` is `bindingValues(record, entity)`.
 *
 * A value of the wrong type is never passed, and never replaced by the target's default: that would show
 * other data than the row said.
 */
export function rowOpenParams(bind: readonly RowParamBinding[], row: RecordValues, target: ParamsHolder, source: ReadyParams): RowOpen {
  const params: [string, ParamValue][] = [];
  for (const param of target.params ?? []) {
    const binding = bind.find((b) => b.param === param.id);
    const value = binding ? (Object.hasOwn(row, binding.field) ? row[binding.field] : undefined) : source.values.get(param.id);
    if (value === undefined || (binding && isEmptyValue(value))) {
      if (param.optional !== true && param.default === undefined) return { status: "empty", param: param.id };
    } else if (paramValueFits(param, value)) {
      params.push([param.id, value]);
    } else {
      return { status: "rejected", param: param.id };
    }
  }
  return { status: "open", params: Object.fromEntries(params) };
}
