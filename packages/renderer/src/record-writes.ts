import type { DataAdapter, DataRecord, FieldValue, RecordValues } from "@yadad/core";
import { useEffect, useRef, useState } from "react";
import { replaceSavedRecord } from "./saved-record.js";

/**
 * A write that went through: `from` is the record whose version it was sent under, `to` the record the
 * adapter answered with, or null when it answered none (the write removed the record).
 */
export interface RecordWrite {
  readonly entity: string;
  readonly from: DataRecord;
  readonly to: DataRecord | null;
}

/**
 * What has been written through one data source since the page loaded, shared by every view that reads
 * from it. A view's records come from reads that may be older than its own last write; the write's answer
 * is newer than what it was written against, so it takes that record's place (card 110o).
 *
 * Versions are opaque, so nothing here orders them. An answer only ever replaces **the version it was
 * written against**: whatever else a read brought (a later change by someone else) stays.
 */
export interface RecordWrites {
  /** Call when a read starts; pass the result to `apply` with it, so writes answered meanwhile are put into what was read. */
  readonly mark: () => number;
  /** `records` with the writes of `entity` answered after `since` in them. The same array when there is nothing to change. */
  readonly apply: (entity: string, since: number, records: readonly DataRecord[]) => readonly DataRecord[];
  /** A write to this record has not been answered yet: a second one would go under a version it is about to replace. */
  readonly busy: (entity: string, id: string) => boolean;
  /** A write starts. Call `answered` or `failed` exactly once. */
  readonly start: (entity: string, record: DataRecord) => { readonly answered: (to: DataRecord | null | undefined) => void; readonly failed: () => void };
  /** Hear of every answered write (`write`), and of every change to what is busy (no argument). */
  readonly subscribe: (listener: (write?: RecordWrite) => void) => () => void;
}

/** A read that is still out while this many writes are answered is left as it is. */
const KEPT_WRITES = 200;

export function applyWrite(records: readonly DataRecord[], write: RecordWrite): readonly DataRecord[] {
  const { from, to } = write;
  if (to === null) return records.some((r) => r.id === from.id) ? records.filter((r) => r.id !== from.id) : records;
  return records.some((r) => r.id === from.id && r.version === from.version) ? replaceSavedRecord(records, from.id, to) : records;
}

function createRecordWrites(): RecordWrites {
  let count = 0;
  const log: { readonly at: number; readonly write: RecordWrite }[] = [];
  const inFlight = new Map<string, number>();
  const listeners = new Set<(write?: RecordWrite) => void>();
  const tell = (write?: RecordWrite): void => {
    for (const listener of [...listeners]) listener(write);
  };
  const keyOf = (entity: string, id: string): string => JSON.stringify([entity, id]);
  return {
    mark: () => count,
    apply: (entity, since, records) => log.reduce((out, { at, write }) => (at > since && write.entity === entity ? applyWrite(out, write) : out), records),
    busy: (entity, id) => inFlight.has(keyOf(entity, id)),
    start: (entity, record) => {
      const key = keyOf(entity, record.id);
      inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
      tell();
      const end = (): void => {
        const left = (inFlight.get(key) ?? 1) - 1;
        if (left > 0) inFlight.set(key, left);
        else inFlight.delete(key);
      };
      return {
        answered: (to) => {
          end();
          const write: RecordWrite = { entity, from: record, to: to ?? null };
          log.push({ at: (count += 1), write });
          if (log.length > KEPT_WRITES) log.shift();
          tell(write);
        },
        failed: () => {
          end();
          tell();
        },
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const stores = new WeakMap<DataAdapter, RecordWrites>();
const NO_WRITES = createRecordWrites();

/** The writes of one data source; views that share the adapter share them. */
export function recordWritesOf(adapter: DataAdapter | undefined): RecordWrites {
  if (adapter === undefined) return NO_WRITES;
  let found = stores.get(adapter);
  if (found === undefined) stores.set(adapter, (found = createRecordWrites()));
  return found;
}

/**
 * The view's side of `recordWritesOf`: `onWrite` gets every write answered through this data source
 * (this view's or a neighbour's), and the view renders again when what is busy changes.
 */
export function useRecordWrites(adapter: DataAdapter | undefined, onWrite?: (write: RecordWrite) => void): RecordWrites {
  const writes = recordWritesOf(adapter);
  const latest = useRef(onWrite);
  latest.current = onWrite;
  const [, setSeen] = useState(0);
  useEffect(
    () =>
      writes.subscribe((write) => {
        if (write !== undefined) latest.current?.(write);
        setSeen((n) => n + 1);
      }),
    [writes],
  );
  return writes;
}

const same = (a: FieldValue | undefined, b: FieldValue | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The record that something held open (an inline edit, a dialog, a form) should be written against after
 * `write`. `overwrites` names the fields its own save would replace, with what is typed for each.
 *
 * It takes the write's answer only when it held the version that write was sent under, and no field it is
 * about to replace came back different from what it held: that value has not been shown to the person
 * (their own action may have set it, or the server answered with someone else's later change). Keeping the
 * old record then makes the save a conflict, which shows it.
 */
export function rebaseHeld(entity: string, held: DataRecord, write: RecordWrite, overwrites: RecordValues): DataRecord {
  const { from, to } = write;
  if (write.entity !== entity || to === null || held.id !== from.id || to.id !== held.id || held.version !== from.version) return held;
  const unseen = Object.keys(overwrites).some((id) => !same(held.values[id], to.values[id]) && !same(overwrites[id], to.values[id]));
  return unseen ? held : to;
}
