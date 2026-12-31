// Rows under headings (RFC 0013 item 5): the sort that keeps groups together, and the groups of a page of rows.
// The headings are read off the rows in the order they came; nothing is re-sorted here.

import type { DataRecord, Field, FieldValue, SortSpec, TableGroupBy } from "@yadad/core";

import { compareFieldValues } from "./memory-adapter.js";

/** A run of rows with one value of the grouping field. */
export interface RowGroupSpan {
  /** Unique among the page's groups, and the same for a value while the rows around it change. */
  readonly id: string;
  /** The first row's value; undefined for no value. */
  readonly value: FieldValue | undefined;
  /** Index into the rows. */
  readonly firstRow: number;
  /** The row before the page is in this group. Only ever the first one. */
  readonly continued: boolean;
}

/**
 * The query's sort on a grouped table: `orderBy`, then `field`, then `sort` (the viewer's or the document's).
 * `field` is sorted by even when it is a reference: its ids say nothing about order, but they keep two records
 * with the same `orderBy` from mixing their rows. A sort key's `via` (card 116) sorts a field of the referenced
 * record, so it never repeats a group key and always stays.
 */
export function groupSort(groupBy: TableGroupBy, sort: readonly SortSpec[]): readonly SortSpec[] {
  const dir = groupBy.dir ?? "asc";
  const orderBy = groupBy.orderBy ?? groupBy.field;
  const keys: SortSpec[] = [{ field: orderBy, dir }, ...(orderBy === groupBy.field ? [] : [{ field: groupBy.field, dir }])];
  return [...keys, ...sort.filter((s) => s.via !== undefined || !keys.some((k) => k.field === s.field))];
}

const isNoValue = (value: FieldValue | undefined): boolean => value === undefined || value === null || value === "";

/**
 * Texts that the engine's sort ties (case, accents, leading zeros) are one group: rows of both can come mixed, so
 * telling them apart would repeat headings. Every other type, a select's options included, compares exactly.
 */
function sameGroup(field: Field, a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  if (isNoValue(a) || isNoValue(b)) return isNoValue(a) && isNoValue(b);
  return field.type === "text" ? compareFieldValues(a, b, "asc") === 0 : a === b;
}

/** The groups of `rows`, in order. `previous` is the row just before them, when the page has one and it is known. */
export function rowGroups(rows: readonly DataRecord[], field: Field, previous?: DataRecord): RowGroupSpan[] {
  const groups: RowGroupSpan[] = [];
  const seen = new Map<string, number>();
  rows.forEach((row, index) => {
    const raw = row.values[field.id];
    const value = isNoValue(raw) ? undefined : raw;
    if (index > 0 && sameGroup(field, rows[index - 1]!.values[field.id], raw)) return;
    const name = JSON.stringify(value ?? null);
    const occurrence = seen.get(name) ?? 0;
    seen.set(name, occurrence + 1);
    const continued = index === 0 && previous !== undefined && sameGroup(field, previous.values[field.id], raw);
    groups.push({ id: `${occurrence}:${name}`, value, firstRow: index, continued });
  });
  return groups;
}
