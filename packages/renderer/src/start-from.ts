// RFC 0013 item 3, `startFrom`: a new record copies fields from the first record of a table view. What is
// copied is a starting value, never typed input: it is shown under what the person typed, and a late answer
// changes only fields the person has not changed and is not in.

import type { DataAdapter, DataRecord, DocumentError, EntityDocument, FieldValue, FormView, ParamValues, RecordValues, ResolvedViewer, TableView } from "@yadad/core";
import { applyParams, copiedValues, evaluateCondition, resolveParams, resolveRelativeDates } from "@yadad/runtime";
import { useEffect, useRef, useState } from "react";
import type { DocumentSet } from "./document-set.js";
import type { Units } from "./units.js";
import { recordWritesOf } from "./record-writes.js";

export interface StartFromOptions {
  readonly entity: EntityDocument;
  readonly view: FormView;
  readonly documents: DocumentSet | undefined;
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /** The host's params with the form's own resolved values over them: values pass to the table view by id. */
  readonly params: ParamValues | undefined;
  readonly viewer: ResolvedViewer;
  readonly timeZone: string | undefined;
  readonly now: Date | undefined;
  readonly reloadKey: unknown;
  /** False for a form that edits a record: it copies nothing and reads nothing. */
  readonly creating: boolean;
  readonly units: Units;
  /** How many rows the form holds (1 unless it is a batch composer). */
  readonly rows: number;
  /** The id of the control that shows a field of a row, to tell whether the person is in it. */
  readonly inputId: (row: number, field: string) => string;
  /** Whether the person's own input holds this field of a row. */
  readonly typed: (row: number, field: string) => boolean;
}

/** What a save needs to remember from the moment it was sent. */
export interface SentSave {
  readonly key: string;
  /** Fields the person changes while the write is out. */
  readonly during: Set<string>;
}

export interface StartFrom {
  readonly errors: readonly DocumentError[];
  /** The copied values a row shows. */
  values(row: number): RecordValues;
  /** The unit a copied number was in where it was copied from. */
  unit(row: number, field: string): string | undefined;
  /** The person changed a field. From now on no answer changes what it shows. */
  touch(row: number, field: string): void;
  /** Every field is untouched again (input was discarded, or the form is about something else now). */
  reset(): void;
  removeRow(row: number): void;
  /** A copied value turned out to be unusable (a record that is not there). */
  forget(field: string): void;
  send(): SentSave;
  /** The next record starts from the one just saved. */
  saved(record: DataRecord, sent: SentSave): void;
}

interface Seed {
  /** Which question `values` answers. */
  readonly key: string;
  readonly values: RecordValues;
  readonly units: ReadonlyMap<string, string | undefined>;
  /** The units of the rows' kept fields. */
  readonly keptUnits: ReadonlyMap<string, string | undefined>;
  /** Rows' fields that show something else than `values`: what they showed when the person had them. */
  readonly kept: ReadonlyMap<string, FieldValue | undefined>;
}

const NOTHING: ReadonlyMap<string, FieldValue | undefined> = new Map();
const slot = (row: number, field: string): string => `${row}:${field}`;
const shownIn = (seed: Seed, row: number, field: string): FieldValue | undefined => (seed.kept.has(slot(row, field)) ? seed.kept.get(slot(row, field)) : seed.values[field]);
const unitIn = (seed: Seed, row: number, field: string): string | undefined => (seed.kept.has(slot(row, field)) ? seed.keptUnits.get(slot(row, field)) : seed.units.get(field));
const keep = (seed: Seed, slots: Iterable<string>): Pick<Seed, "kept" | "keptUnits"> => {
  const all = [...slots].map((s) => {
    const at = s.indexOf(":");
    return { s, row: Number(s.slice(0, at)), field: s.slice(at + 1) };
  });
  return { kept: new Map(all.map((a) => [a.s, shownIn(seed, a.row, a.field)])), keptUnits: new Map(all.map((a) => [a.s, unitIn(seed, a.row, a.field)])) };
};

export function useStartFrom({ entity, view, documents, dataSources, params, viewer, timeZone, now, reloadKey, creating, units, rows, inputId, typed }: StartFromOptions): StartFrom {
  const from = creating ? view.startFrom : undefined;
  const found = from === undefined ? undefined : documents?.views.get(from.view);
  const table: TableView | undefined = found?.kind === "table" && found.entity === entity.id ? found : undefined;
  const adapter = table === undefined ? undefined : dataSources.get(table.dataSource);
  const errors: DocumentError[] = [];
  if (from !== undefined && table === undefined) {
    errors.push({ path: "/startFrom/view", code: "invalid-value", message: `Form "${view.id}" starts from "${from.view}", which is not a table view of "${entity.id}" in the document set.`, hint: "Pass the form the documents it names, in its `documents` prop." });
  } else if (table !== undefined && adapter === undefined) {
    errors.push({ path: "/startFrom/view", code: "invalid-value", message: `The data source "${table.dataSource}" of view "${table.id}" is not provided.`, hint: "Pass an adapter for it in `dataSources`." });
  }

  // A table-only relative param default is worked out once: midnight must not empty a form.
  const [openedAt] = useState(() => now ?? new Date());
  const resolved = table === undefined ? undefined : resolveParams(table, params, openedAt);
  const filter = table !== undefined && resolved?.status === "ready" ? applyParams(table.filter, resolved) : undefined;
  // Relative dates are left as written here, so the key moves only with the params and the documents.
  const key = table !== undefined && resolved?.status === "ready" && adapter !== undefined ? JSON.stringify([table.id, filter ?? null, table.sort ?? null, ...(units.key === "" ? [] : [units.key])]) : "";

  const touched = useRef(new Set<string>());
  const during = useRef<Set<string> | null>(null);
  /** Counted up when a save makes the reads still out stale. */
  const generation = useRef(0);
  const [again, setAgain] = useState(0);
  const [held, setSeed] = useState<Seed>({ key, values: {}, units: new Map(), kept: NOTHING, keptUnits: new Map() });
  /** The unit of each number of a record that is copied from. */
  const unitsOf = (values: RecordValues): ReadonlyMap<string, string | undefined> => new Map(entity.fields.map((f) => [f.id, units.of(f, values)]));

  const inField = (): string | undefined => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    if (active === null || active === document.body) return undefined;
    for (let row = 0; row < rows; row++) {
      for (const field of from?.fields ?? []) {
        const id = inputId(row, field);
        if (document.getElementById(id)?.contains(active) === true || active.id.startsWith(`${id}-`)) return slot(row, field);
      }
    }
    return undefined;
  };

  let seed = held;
  if (held.key !== key) {
    // Another question: the values of the old one are not shown under it, except where the person is.
    for (const s of [...touched.current]) {
      const at = s.indexOf(":");
      if (!typed(Number(s.slice(0, at)), s.slice(at + 1))) touched.current.delete(s);
    }
    const here = inField();
    seed = { key, values: {}, units: new Map(), ...keep(held, here === undefined ? [] : [here]) };
    setSeed(seed);
  }

  const read = useRef({ filter, sort: table?.sort });
  read.current = { filter, sort: table?.sort };
  const latest = useRef({ key, inField });
  latest.current = { key, inField };

  useEffect(() => {
    if (key === "" || adapter === undefined) return;
    let current = true;
    const mine = generation.current;
    const writes = recordWritesOf(adapter);
    const since = writes.mark();
    const { filter: applied, sort } = read.current;
    const fixed = applied === undefined ? undefined : resolveRelativeDates(applied, now ?? new Date(), { entity, timeZone });
    adapter.find(entity.id, { page: { offset: 0, limit: 1 }, ...(sort !== undefined ? { sort } : {}), ...(fixed !== undefined ? { filter: fixed } : {}) }).then(
      (result) => {
        if (!current || mine !== generation.current) return;
        const first = writes.apply(entity.id, since, result.items)[0];
        const values = first === undefined ? {} : copiedValues(entity, view, first.values, viewer);
        const here = latest.current.inField();
        const copiedUnits = first === undefined ? new Map<string, string | undefined>() : unitsOf(first.values);
        setSeed((s) => (s.key === key ? { key, values, units: copiedUnits, ...keep(s, here === undefined ? touched.current : [...touched.current, here]) } : s));
      },
      // A failed read copies nothing and blocks nothing; what is already shown stays.
      () => undefined,
    );
    return () => {
      current = false;
    };
    // `key` stands for the filter and the sort.
  }, [adapter, entity.id, key, reloadKey, again]);

  return {
    errors,
    values: (row) => {
      if (from === undefined) return {};
      const out: Record<string, FieldValue> = {};
      for (const field of from.fields) {
        const value = shownIn(seed, row, field);
        if (value !== undefined) out[field] = value;
      }
      return out;
    },
    unit: (row, field) => unitIn(seed, row, field),
    touch: (row, field) => {
      touched.current.add(slot(row, field));
      during.current?.add(slot(row, field));
    },
    reset: () => {
      touched.current.clear();
      setSeed((s) => (s.kept.size === 0 ? s : { ...s, kept: NOTHING, keptUnits: new Map() }));
    },
    removeRow: (row) => {
      const move = (s: string): string | undefined => {
        const at = s.indexOf(":");
        const n = Number(s.slice(0, at));
        return n === row ? undefined : slot(n > row ? n - 1 : n, s.slice(at + 1));
      };
      touched.current = new Set([...touched.current].flatMap((s) => move(s) ?? []));
      const moved = <T,>(entries: ReadonlyMap<string, T>): ReadonlyMap<string, T> => new Map([...entries].flatMap(([k, v]) => (move(k) === undefined ? [] : [[move(k)!, v] as const])));
      setSeed((s) => ({ ...s, kept: moved(s.kept), keptUnits: moved(s.keptUnits) }));
    },
    forget: (field) => setSeed((s) => (field in s.values ? { ...s, values: Object.fromEntries(Object.entries(s.values).filter(([f]) => f !== field)) } : s)),
    send: () => {
      during.current = new Set();
      return { key, during: during.current };
    },
    saved: (record, sent) => {
      during.current = null;
      if (from === undefined) return;
      // What was typed before the save has been sent: those fields are untouched again.
      touched.current = new Set(sent.during);
      // The form asks something else by now: that read brings its own answer.
      if (sent.key !== latest.current.key) {
        setSeed((s) => ({ ...s, kept: new Map([...s.kept].filter(([at]) => sent.during.has(at))) }));
        return;
      }
      const at = now ?? new Date();
      const applied = read.current.filter;
      const fixed = applied === undefined ? undefined : resolveRelativeDates(applied, at, { entity, timeZone });
      // The saved record is what the view would be asked for, so it is what the next one starts from: no second
      // read, and another person's save in between does not take its place.
      if (fixed === undefined || evaluateCondition(fixed, record.values, at, viewer, timeZone)) {
        generation.current += 1;
        const values = copiedValues(entity, view, record.values, viewer);
        const copiedUnits = unitsOf(record.values);
        setSeed((s) => ({ key: s.key, values, units: copiedUnits, ...keep(s, sent.during) }));
      } else {
        // Saved under something else than the view is filtered to (another choice in a picker): ask again.
        setSeed((s) => ({ ...s, ...keep(s, sent.during) }));
        setAgain((n) => n + 1);
      }
    },
  };
}
