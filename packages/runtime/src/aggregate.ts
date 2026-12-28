import type { Condition, DataAdapter, EntityDocument, FieldValue, Measure, Query, RecordValues, ResolvedViewer, SeriesBucket, SeriesSortBy, SeriesSortDir } from "@yadad/core";
import { conditionParams, isIsoDate, SERIES_LIMIT_DEFAULT, SERIES_LIMIT_MAX } from "@yadad/core";
import { MATCHES_NOTHING, resolveRelativeDates } from "./condition.js";
import type { DateContext } from "./condition.js";
import { walkWithNext } from "./memory-adapter.js";
import { numberUnit } from "./units.js";

/** Records fetched per `find` call; the protocol's per-request cap. */
export const AGGREGATE_PAGE_SIZE = 500;
/** Most records one aggregate reads. Past this the result is `partial`. */
export const AGGREGATE_MAX_RECORDS = 5000;

/** A measure's value: a number, a date string (min/max of a date field), or undefined when there is nothing to show. */
export type MeasureValue = number | string | undefined;

export interface AggregateResult {
  /** undefined for min, max and avg over no values. count, sum and countDistinct over nothing are 0. */
  readonly value: MeasureValue;
  /** True when the table holds more records than were read, so the value covers only the first `read`. */
  readonly partial: boolean;
  /** Records the value was computed from. */
  readonly read: number;
  /** Records that matched the filter; equal to `read` when the result is partial and the server does not count. */
  readonly total: number;
  /** The unit of the value (RFC 0013 item 8), when `entity` was given and the unit is known for certain. */
  readonly unit?: string;
  /** Set when the records read are in different units. There is then no `value`: it would mean nothing. */
  readonly mixedUnits?: readonly string[];
}

const isNumber = (v: FieldValue | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Folds records into a measure one at a time, so nothing but the running state is kept. */
interface Accumulator {
  add(values: RecordValues): void;
  result(): MeasureValue;
}

function accumulator(measure: Measure): Accumulator {
  if (measure.op === "count") {
    let n = 0;
    return { add: () => void n++, result: () => n };
  }
  if (measure.op === "countDistinct") {
    const seen = new Set<string>();
    const field = measure.field;
    return {
      add(values) {
        const v = values[field];
        if (v === null || v === undefined || v === "") return;
        seen.add(`${typeof v}:${String(v)}`); // 1 and "1" are different values
      },
      result: () => seen.size,
    };
  }
  if (measure.op === "min" || measure.op === "max") {
    const field = measure.field;
    const pick = measure.op === "min" ? (a: number | string, b: number | string) => (b < a ? b : a) : (a: number | string, b: number | string) => (b > a ? b : a);
    let best: number | string | undefined;
    return {
      add(values) {
        const v = values[field];
        const usable = isNumber(v) ? v : typeof v === "string" && v !== "" ? v : undefined;
        if (usable === undefined || (best !== undefined && typeof best !== typeof usable)) return;
        best = best === undefined ? usable : pick(best, usable);
      },
      result: () => best,
    };
  }
  // sum and avg, over one field or the product of two
  const term = "product" in measure ? productOf(measure.product) : fieldOf(measure.field);
  let total = 0;
  let n = 0;
  return {
    add(values) {
      const x = term(values);
      if (x === undefined) return;
      total += x;
      n++;
    },
    result: () => (measure.op === "sum" ? total : n === 0 ? undefined : total / n),
  };
}

const fieldOf = (field: string) => (values: RecordValues): number | undefined => {
  const v = values[field];
  return isNumber(v) ? v : undefined;
};

/** A record counts only when both operands have a value. */
const productOf = ([a, b]: readonly [string, string]) => (values: RecordValues): number | undefined => {
  const x = values[a];
  const y = values[b];
  return isNumber(x) && isNumber(y) ? x * y : undefined;
};

const RECORD_OPS: readonly Measure["op"][] = ["sum", "avg", "min", "max"];

/** What units a measure's records were in. `undefined` in the set stands for a record whose unit is not known. */
interface UnitTally {
  add(values: RecordValues): void;
  readonly seen: Set<string | undefined>;
}

/**
 * The units a `sum`, `avg`, `min` or `max` depends on: its field, or both fields of a product. Only a record
 * that feeds the figure counts, so one without a number settles nothing.
 */
function unitTallies(measure: Measure, entity: EntityDocument | undefined, viewer: ResolvedViewer | undefined): UnitTally[] {
  if (entity === undefined || !RECORD_OPS.includes(measure.op) || !("field" in measure || "product" in measure)) return [];
  const operands = "product" in measure ? measure.product : [measure.field];
  return operands.flatMap((id) => {
    const field = entity.fields.find((f) => f.id === id);
    if (field?.type !== "number" || field.unitFrom?.field === undefined) return [];
    const seen = new Set<string | undefined>();
    return [{ seen, add: (values: RecordValues) => void (operands.every((o) => isNumber(values[o])) && seen.add(numberUnit(entity, field, values, viewer))) }];
  });
}

const distinct = (units: Iterable<string | undefined>): string[] => [...new Set(units)].filter((u): u is string => u !== undefined).sort();

/** The units a figure's records disagree on, or undefined when no two known ones differ. */
function mixed(tallies: readonly UnitTally[]): string[] | undefined {
  for (const { seen } of tallies) {
    const known = distinct(seen);
    if (known.length > 1) return known;
  }
  return undefined;
}

/**
 * The unit of a figure that has a value. A product has none. A field's plain `unit` and a fact's hold for
 * every record; a unit read from records holds only when all were read and all agree.
 */
function figureUnit(measure: Measure, entity: EntityDocument | undefined, viewer: ResolvedViewer | undefined, tallies: readonly UnitTally[], partial: boolean): string | undefined {
  if (entity === undefined || !RECORD_OPS.includes(measure.op) || !("field" in measure)) return undefined;
  const field = entity.fields.find((f) => f.id === measure.field);
  if (field?.type !== "number") return undefined;
  if (field.unitFrom?.field === undefined) return numberUnit(entity, field, undefined, viewer);
  const seen = tallies[0]!.seen;
  return !partial && seen.size === 1 ? [...seen][0] : undefined;
}

/** The one definition of measure semantics: skips empty values, 0 for count/sum/countDistinct over nothing, undefined for min/max/avg. Pure. */
export function computeMeasure(records: readonly RecordValues[], measure: Measure): MeasureValue {
  const acc = accumulator(measure);
  for (const values of records) acc.add(values);
  return acc.result();
}

/**
 * Feeds every matching record to `add`, up to `maxRecords`. A server that counts is paged by
 * offset until its total; one that does not (RFC 0007) by following `next`. `total` is
 * undefined while nobody knows it: more records were pending when the cap was reached.
 */
async function readRecords(
  adapter: DataAdapter,
  entityId: string,
  base: Omit<Query, "page">,
  limits: { readonly maxRecords: number; readonly pageSize: number },
  add: (values: RecordValues) => void,
): Promise<{ readonly read: number; readonly total: number | undefined }> {
  let read = 0;
  let cursor: string | undefined;
  let total: number | undefined;
  while (read < limits.maxRecords) {
    const limit = Math.min(limits.pageSize, limits.maxRecords - read);
    const page = await adapter.find(entityId, { ...base, page: cursor === undefined ? { offset: read, limit } : { cursor, limit } });
    for (const record of page.items) add(record.values);
    read += page.items.length;
    total = page.total;
    cursor = page.next ?? undefined;
    if (page.items.length === 0) return { read, total: total ?? read };
    if (total !== undefined ? read >= total : cursor === undefined) return { read, total: total ?? read };
    if (total !== undefined) cursor = undefined; // a total keeps offset paging
  }
  return { read, total };
}

/**
 * The filter a figure is computed over. One that still reads a `{ param }` is refused (the promise rejects):
 * a count over "nothing" would show a confident 0, which is a wrong number rather than a missing one.
 */
function fixedFilter(filter: Condition | undefined, now: Date | undefined, context: DateContext): Condition | undefined {
  if (filter === undefined) return undefined;
  if (conditionParams(filter).length > 0) throw new Error("This figure reads a param that was not resolved, so it was not computed.");
  const fixed = resolveRelativeDates(filter, now, context);
  if (fixed === MATCHES_NOTHING) throw new Error('This figure reads { "startOf" } without the entity that says which field is a date, so it was not computed.');
  return fixed;
}

export interface AggregateOptions {
  /** The filter to apply: usually the table view's fixed filter and the widget's, joined with `and`. Relative dates are resolved here. */
  readonly filter?: Condition;
  /** Overrides the 5000-record ceiling. */
  readonly maxRecords?: number;
  /** Overrides the 500-record page size. */
  readonly pageSize?: number;
  /** The clock for relative dates. */
  readonly now?: Date;
  /** The entity the filter reads, needed when it says `{ startOf }`: which fields hold days and which instants. */
  readonly entity?: EntityDocument;
  /** The viewer's zone for `{ startOf }` (default the environment's). */
  readonly timeZone?: string;
  /** The viewer, for a unit that comes from a fact. */
  readonly viewer?: ResolvedViewer;
}

/**
 * Computes a measure over an entity's records through `adapter.find`: `count`
 * is one request that reads only `total`; every other op pages through the
 * matching records (500 per request) and stops at 5000, reporting `partial`
 * when the table holds more. Relative dates in the filter become fixed ones
 * before the adapter sees them.
 */
export async function aggregate(adapter: DataAdapter, entityId: string, measure: Measure, options: AggregateOptions = {}): Promise<AggregateResult> {
  const filter = fixedFilter(options.filter, options.now, { entity: options.entity, timeZone: options.timeZone });
  const base = filter ? { filter } : {};
  if (measure.op === "count") {
    // `limit: 0` is the count request: one read, the total is the answer.
    const first = await adapter.find(entityId, { ...base, page: { offset: 0, limit: 0 } });
    if (first.total !== undefined) return { value: first.total, partial: false, read: first.total, total: first.total };
    // A server that does not count has no total to ask (RFC 0007): walk the
    // pages up to the same cap the other measures use and report what was read.
    const maxRecords = options.maxRecords ?? AGGREGATE_MAX_RECORDS;
    const pageSize = options.pageSize ?? AGGREGATE_PAGE_SIZE;
    const walked = await walkWithNext(adapter, entityId, base, { maxRecords, pageSize });
    return { value: walked.items.length, partial: walked.hasMore, read: walked.items.length, total: walked.items.length };
  }
  const maxRecords = options.maxRecords ?? AGGREGATE_MAX_RECORDS;
  const pageSize = options.pageSize ?? AGGREGATE_PAGE_SIZE;
  const acc = accumulator(measure);
  const tallies = unitTallies(measure, options.entity, options.viewer);
  const { read, total } = await readRecords(adapter, entityId, base, { maxRecords, pageSize }, (values) => {
    acc.add(values);
    for (const tally of tallies) tally.add(values);
  });
  // More records than were read, but nobody knows how many: `total` then repeats `read`.
  const partial = total === undefined || total > read;
  const counts = { partial, read, total: total ?? read };
  const mixedUnits = mixed(tallies);
  if (mixedUnits) return { value: undefined, ...counts, mixedUnits };
  const value = acc.result();
  const unit = value === undefined ? undefined : figureUnit(measure, options.entity, options.viewer, tallies, partial);
  return { value, ...counts, ...(unit === undefined ? {} : { unit }) };
}

/** How a series groups records: one field, its type read from the entity, dates optionally bucketed. */
export interface SeriesSpec {
  readonly groupBy: { readonly field: string; readonly type: "select" | "boolean" | "reference" | "text" | "date"; readonly bucket?: SeriesBucket };
  readonly measure: Measure;
  readonly sort?: { readonly by: SeriesSortBy; readonly dir: SeriesSortDir };
  /** Groups kept; defaults to SERIES_LIMIT_DEFAULT (50). Values above SERIES_LIMIT_MAX (200) are clamped. */
  readonly limit?: number;
}

/** One group of a series: its key and the measure's value over the records that carry it. */
export interface SeriesGroup {
  /** The group's exact field value, or the bucket's date/period (RFC 0001 slice 2, decision 3). */
  readonly key: string;
  /** undefined for a gap bucket of min, max or avg and for a group of mixed units; a number otherwise (gap count/sum/countDistinct are 0). */
  readonly value: number | undefined;
  /** This group's unit (RFC 0013 item 8), when it is known for certain. */
  readonly unit?: string;
  /** Set when this group's records are in different units; it then has no value. */
  readonly mixedUnits?: readonly string[];
}

export interface SeriesResult {
  readonly groups: readonly SeriesGroup[];
  /** Records with no group value: in no group, and counted by no measure (decision 4). */
  readonly skipped: number;
  /** Set when the table holds more records than were read; the groups then cover only `read` of `total`. */
  readonly partial?: { readonly read: number; readonly total: number };
  /** The one unit of every group, when it is known for certain. */
  readonly unit?: string;
  /** Set when the records read are in different units: the groups can not be compared. */
  readonly mixedUnits?: readonly string[];
}

export type AggregateSeriesOptions = AggregateOptions;

/** A group value is empty when it is missing, null or blank — the same emptiness every measure uses. */
const groupKey = (values: RecordValues, field: string): string | undefined => {
  const v = values[field];
  if (v === null || v === undefined) return undefined;
  const s = typeof v === "string" ? v : v === true ? "true" : v === false ? "false" : String(v);
  return s === "" ? undefined : s;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Monday of the ISO week containing `date` (calendar arithmetic; dates are calendar dates, so no time zones). */
export function isoWeekMonday(date: Date): string {
  const dow = (date.getUTCDay() + 6) % 7; // 0 = Monday
  const monday = new Date(date);
  monday.setUTCDate(monday.getUTCDate() - dow);
  return `${monday.getUTCFullYear()}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
}

/** The bucket key a date value falls into: day = itself, week = its ISO Monday, month = `YYYY-MM`. A malformed date joins no group. */
function bucketKey(value: string, bucket: SeriesBucket): string | undefined {
  if (!isIsoDate(value)) return undefined;
  if (bucket === "month") return value.slice(0, 7);
  if (bucket === "week") return isoWeekMonday(new Date(`${value}T00:00:00Z`));
  return value;
}

const monthAdd = (ym: string, n: number): string => {
  const total = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + n;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${pad2((total % 12) + 1)}`;
};

const dayAdd = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

/**
 * Every bucket key from the first to the last, stepping the calendar (RFC 0001 slice 2, decision 5).
 * Counted back from the last, so a range past the cap loses its oldest buckets, not its newest.
 */
function bucketRange(from: string, to: string, bucket: SeriesBucket): string[] {
  if (bucket === "month") {
    const keys: string[] = [];
    for (let cur = to; cur >= from && keys.length < SERIES_LIMIT_MAX; cur = monthAdd(cur, -1)) keys.push(cur);
    return keys.reverse();
  }
  const step = bucket === "week" ? 7 : 1;
  const keys: string[] = [];
  for (let cur = to; cur >= from && keys.length < SERIES_LIMIT_MAX; cur = dayAdd(cur, -step)) keys.push(cur);
  return keys.reverse();
}

const compareGroup = (dir: SeriesSortDir) => (a: SeriesGroup, b: SeriesGroup): number => {
  const by = a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  return dir === "asc" ? by : -by;
};

/**
 * Groups an entity's records and folds `measure` per group. Paging, the 500/5000
 * ceiling and `partial` are the same as `aggregate`'s; each record feeds exactly
 * one group's accumulator, so memory stays groups-plus-ceiling no matter the data.
 * Records with no group value join no group and increment `skipped` (decision 4).
 * A date series sorted by group gets every bucket between the first and last
 * filled in: 0 for count/sum/countDistinct, undefined for min/max/avg (decision 5);
 * `limit` then keeps the newest N. The result holds no formatting, no labels and
 * no chart — the renderer and `widgets.series` own those.
 */
export async function aggregateSeries(adapter: DataAdapter, entityId: string, spec: SeriesSpec, options: AggregateSeriesOptions = {}): Promise<SeriesResult> {
  const filter = fixedFilter(options.filter, options.now, { entity: options.entity, timeZone: options.timeZone });
  const base = filter ? { filter } : {};
  const maxRecords = options.maxRecords ?? AGGREGATE_MAX_RECORDS;
  const pageSize = options.pageSize ?? AGGREGATE_PAGE_SIZE;
  const accumulators = new Map<string, Accumulator>();
  const groupTallies = new Map<string, readonly UnitTally[]>();
  const allTallies = unitTallies(spec.measure, options.entity, options.viewer);
  const accFor = (key: string): Accumulator => {
    let acc = accumulators.get(key);
    if (!acc) {
      acc = accumulator(spec.measure);
      accumulators.set(key, acc);
    }
    return acc;
  };

  let skipped = 0;
  const addRecord = (values: RecordValues): void => {
    const raw = groupKey(values, spec.groupBy.field);
    // A malformed date buckets into nothing.
    const key = raw !== undefined && spec.groupBy.type === "date" ? bucketKey(raw, spec.groupBy.bucket ?? "day") : raw;
    if (key === undefined) {
      skipped += 1;
      return;
    }
    accFor(key).add(values);
    let tallies = groupTallies.get(key);
    if (!tallies) groupTallies.set(key, (tallies = unitTallies(spec.measure, options.entity, options.viewer)));
    for (const tally of [...tallies, ...allTallies]) tally.add(values);
  };
  const counted = await readRecords(adapter, entityId, base, { maxRecords, pageSize }, addRecord);
  const read = counted.read;
  const total = counted.total ?? read + 1; // unknown: at least one more exists past the ceiling
  const partial = total > read ? { read, total } : undefined;

  const mixedUnits = mixed(allTallies);
  // Numbers in different units can not be ranked, so groups are then in their own order.
  const unranked = mixedUnits !== undefined && spec.sort?.by === "value";
  const by = unranked ? "group" : (spec.sort?.by ?? "group");
  const dir = unranked ? "asc" : (spec.sort?.dir ?? "asc");
  const groups: SeriesGroup[] = [...accumulators.entries()].map(([key, acc]) => ({ key, value: acc.result() as number | undefined }));

  const bucket = spec.groupBy.bucket ?? "day";
  const gapFill = spec.groupBy.type === "date" && by === "group"; // decision 5: a date series sorted by group; `day` counts as a bucket
  if (gapFill) {
    const sorted = [...groups].sort(compareGroup("asc"));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (first && last) {
      // A gap carries 0 for count/sum/countDistinct and no value for min/max/avg (decision 5).
      const gapValue: number | undefined = spec.measure.op === "min" || spec.measure.op === "max" || spec.measure.op === "avg" ? undefined : 0;
      const filled: SeriesGroup[] = [];
      for (const key of bucketRange(first.key, last.key, bucket)) {
        const existing = accumulators.get(key);
        filled.push(existing ? { key, value: existing.result() as number | undefined } : { key, value: gapValue });
      }
      groups.length = 0;
      groups.push(...filled);
    }
  }

  if (by === "value") {
    groups.sort((a, b) => {
      const av = a.value ?? -Infinity;
      const bv = b.value ?? -Infinity;
      return dir === "asc" ? av - bv || (a.key < b.key ? -1 : 1) : bv - av || (a.key < b.key ? -1 : 1);
    });
  } else {
    groups.sort(compareGroup(dir));
  }

  const limit = Math.min(spec.limit ?? SERIES_LIMIT_DEFAULT, SERIES_LIMIT_MAX);
  // A date series is chronological, so a cap keeps the *newest* buckets (decision 5);
  // every other cap keeps the first N of the sort the reader asked for.
  const newestLast = spec.groupBy.type === "date" && by === "group" && dir === "asc";
  const kept = newestLast ? groups.slice(-limit) : groups.slice(0, limit);
  const unit = figureUnit(spec.measure, options.entity, options.viewer, allTallies, partial !== undefined);
  const labelled = kept.map((group): SeriesGroup => {
    const tallies = groupTallies.get(group.key);
    // A gap has no records: it takes the unit every other group agrees on.
    if (!tallies) return unit === undefined || group.value === undefined ? group : { ...group, unit };
    const two = mixed(tallies);
    if (two) return { key: group.key, value: undefined, mixedUnits: two };
    const own = group.value === undefined ? undefined : figureUnit(spec.measure, options.entity, options.viewer, tallies, partial !== undefined);
    return own === undefined ? group : { ...group, unit: own };
  });
  return { groups: labelled, skipped, ...(partial ? { partial } : {}), ...(unit === undefined ? {} : { unit }), ...(mixedUnits ? { mixedUnits } : {}) };
}
