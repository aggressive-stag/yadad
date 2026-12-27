import type { DataAdapter, DataRecord, DocumentError, EntityDocument, RecordValues } from "@yadad/core";
import { adapterFailure } from "./form.js";
import { canEditField } from "./viewer.js";

export type MoveDirection = "up" | "down";

/** One row moving one place (RFC 0013 item 6): what to write, and where the row lands. */
export interface RowMove {
  /**
   * The rows to write, the moved one first and the row it passes second. `values` holds the order field, or
   * nothing when that row's value already fits and only its version is to be checked.
   */
  readonly updates: readonly { readonly record: DataRecord; readonly values: RecordValues }[];
  /** The moved row's new place, counted from 1. */
  readonly position: number;
}

/**
 * What it takes to move the row `id` one place among `rows`, given in the order shown: the whole list, never
 * one page of it. Rows with distinct positions exchange the two values. With an empty or a repeated value the
 * list is numbered from 1, and only the values that change are written. The moved row and the row it passes
 * are both part of the write, so a change to either is a conflict. Undefined when there is no such row or no
 * place to go. Whether the viewer may write each row (`canEditField` on the order field) is the caller's check.
 */
export function planRowMove(rows: readonly DataRecord[], orderField: string, id: string, direction: MoveDirection): RowMove | undefined {
  const from = rows.findIndex((r) => r.id === id);
  const to = from + (direction === "up" ? -1 : 1);
  const moved = rows[from];
  const passed = rows[to];
  if (moved === undefined || passed === undefined) return undefined;
  const values = rows.map((r) => r.values[orderField]);
  const distinct = values.every((v) => typeof v === "number") && new Set(values).size === values.length;
  const order = rows.slice();
  order[from] = passed;
  order[to] = moved;
  const target = (record: DataRecord): number => {
    const at = order.indexOf(record);
    if (!distinct) return at + 1;
    return (record === moved ? values[to] : record === passed ? values[from] : values[at]) as number;
  };
  const write = (record: DataRecord) => ({ record, values: record.values[orderField] === target(record) ? {} : { [orderField]: target(record) } });
  const pair = [write(moved), write(passed)].filter((u) => u.record === moved || Object.keys(u.values).length > 0 || canEditField(u.record, orderField));
  const others = rows.filter((r) => r !== moved && r !== passed).map(write).filter((u) => Object.keys(u.values).length > 0);
  return { updates: [...pair, ...others], position: to + 1 };
}

/**
 * `unsupported`: the data source answered without the records it was asked to change, as a server that does
 * not know `update` does, so nothing can be taken as saved.
 */
export type MoveResult =
  | { readonly ok: true; readonly records: readonly DataRecord[] }
  | { readonly ok: false; readonly errors: readonly DocumentError[]; readonly unsupported?: true };

/** Writes a move as one `batch` of updates: all of it happens or none of it. Never retried. */
export async function submitMove(entity: EntityDocument, move: RowMove, adapter: DataAdapter): Promise<MoveResult> {
  const update = move.updates.map((u) => ({ id: u.record.id, values: u.values, baseVersion: u.record.version }));
  let records: readonly DataRecord[] | undefined;
  try {
    records = (await adapter.batch(entity.id, { update }, { entityRevision: entity.revision }))?.updated;
  } catch (error) {
    return { ok: false, errors: adapterFailure(error) };
  }
  const answered = new Set(records?.map((r) => r.id));
  if (records === undefined || records.length !== update.length || answered.size !== update.length || !update.every((u) => answered.has(u.id))) {
    return { ok: false, unsupported: true, errors: [{ path: "", code: "invalid-value", message: "This server cannot reorder the list.", hint: "Its batch request has to support update." }] };
  }
  return { ok: true, records };
}
