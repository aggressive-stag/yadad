// RFC 0013 item 4: the form that edits the record a param names. It reads that record, and keeps one form per
// record: what is typed belongs to the record it was typed for, so another value of the param brings another
// form, and a form that holds typed input stays (hidden) until its record is named again.

import { AdapterError } from "@yadad/core";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, Field, FieldValue, Registry } from "@yadad/core";
import { formatNumberValue } from "@yadad/runtime";
import type { DraftStore } from "@yadad/runtime";
import { Activity, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";
import { useRecordWrites } from "./record-writes.js";

/** What the form of one record (or the create form of a view with `record`) is told, and tells back. */
export interface LoadedRecord {
  /** Why nothing can be saved any more: the record was deleted, or is no longer visible. */
  readonly gone: string | undefined;
  /** Whether the form holds input that would be lost with it. */
  readonly onHeld: (held: boolean) => void;
  /** A save was refused: said beside whichever form is on screen if this one is not. */
  readonly onNotSaved: (errors: readonly DocumentError[]) => void;
  /** Read the record again: a write found it gone or closed. */
  readonly recheck: () => void;
}

export interface RecordFormsProps {
  readonly entity: EntityDocument;
  readonly viewId: string;
  readonly registry: Registry<ReactNode>;
  readonly adapter: DataAdapter;
  /** The record the param names now; undefined while an optional param is unset, and the form creates. */
  readonly recordId: string | undefined;
  /** The param's label, for what is said about input kept for another record. */
  readonly label: string;
  readonly drafts: DraftStore | undefined;
  readonly reloadKey: unknown;
  readonly renderForm: (record: DataRecord | undefined, loaded: LoadedRecord) => ReactNode;
}

const CREATING = "";
const NOT_FOUND = "This record no longer exists.";
const NOT_ALLOWED = "You are not allowed to see this record.";

export function RecordForms({ recordId, label, ...props }: RecordFormsProps): ReactNode {
  const current = recordId ?? CREATING;
  const [mounted, setMounted] = useState<readonly string[]>([current]);
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [notSaved, setNotSaved] = useState<ReadonlyMap<string, string>>(new Map());
  const wanted = [...mounted.filter((k) => k !== current && held.has(k)), current];
  // The order does not move a form that is on screen, so React keeps each one where it was.
  const next = [...mounted.filter((k) => wanted.includes(k)), ...(mounted.includes(current) ? [] : [current])];
  if (next.length !== mounted.length || next.some((k, i) => k !== mounted[i])) setMounted(next);
  if (notSaved.has(current)) setNotSaved((m) => new Map([...m].filter(([k]) => k !== current)));

  const onHeld = useCallback((key: string, value: boolean): void => {
    setHeld((s) => (s.has(key) === value ? s : new Set(value ? [...s, key] : [...s].filter((k) => k !== key))));
  }, []);
  const onNotSaved = useCallback((key: string, errors: readonly DocumentError[]): void => {
    setNotSaved((m) => new Map([...m, [key, errors.map((e) => e.message).join(" ")]]));
  }, []);

  const refused = [...notSaved].filter(([k]) => k !== current);
  return (
    <>
      {next.some((k) => k !== current) && (
        <p role="status" data-yadad-form-set-aside={props.viewId}>
          What you typed before is kept, and comes back with the {label} it was typed for.
          {refused.map(([, message]) => ` It was not saved: ${message}`)}
        </p>
      )}
      {next.map((key) => (
        <Activity key={key} mode={key === current ? "visible" : "hidden"}>
          <RecordForm {...props} id={key === CREATING ? undefined : key} holds={held.has(key)} onHeld={(v) => onHeld(key, v)} onNotSaved={(e) => onNotSaved(key, e)} />
        </Activity>
      ))}
    </>
  );
}

interface RecordFormProps extends Omit<RecordFormsProps, "recordId" | "label"> {
  readonly id: string | undefined;
  readonly holds: boolean;
  readonly onHeld: (held: boolean) => void;
  readonly onNotSaved: (errors: readonly DocumentError[]) => void;
}

interface Read {
  /** The last record a read brought: what the form is on, also after a later read failed. */
  readonly record?: DataRecord;
  readonly gone?: string;
  readonly failure?: Failure;
}

function RecordForm({ id, holds, onHeld, onNotSaved, entity, viewId, registry, adapter, drafts, reloadKey, renderForm }: RecordFormProps): ReactNode {
  const [read, setRead] = useState<Read>({});
  const [attempt, setAttempt] = useState(0);
  const recheck = useCallback((): void => setAttempt((n) => n + 1), []);
  // A write that removed this record, from any view of this data source: read it again.
  const writes = useRecordWrites(adapter, (write) => {
    if (write.entity === entity.id && write.from.id === id && write.to === null) recheck();
  });

  useEffect(() => {
    if (id === undefined) return;
    let live = true;
    const since = writes.mark(); // writes answered while this read is out are put into what it brings
    adapter.findOne(entity.id, id).then(
      (found) => {
        if (!live) return;
        const record = found === null ? undefined : writes.apply(entity.id, since, [found])[0];
        setRead((r) => (record === undefined ? { ...r, gone: NOT_FOUND, failure: undefined } : { record }) as Read);
      },
      (error: unknown) => {
        if (!live) return;
        const code = error instanceof AdapterError ? error.code : undefined;
        const gone = code === "forbidden" ? `${NOT_ALLOWED} ${(error as AdapterError).message}` : code === "not-found" ? NOT_FOUND : undefined;
        setRead((r) => ({ ...(r.record === undefined ? {} : { record: r.record }), ...(gone === undefined ? { failure: failureOf(error) } : { gone }) }));
      },
    );
    return () => {
      live = false;
    };
    // A form that is shown again reads again: its effects were stopped while it was hidden.
  }, [adapter, entity.id, id, reloadKey, attempt]);

  const loaded: LoadedRecord = { gone: read.gone, onHeld, onNotSaved, recheck };
  if (id === undefined) return renderForm(undefined, loaded);
  const retry = (): void => {
    setRead((r) => (r.record === undefined ? {} : { record: r.record }));
    recheck();
  };
  const failed = read.failure === undefined ? null : <LoadFailure registry={registry} failure={read.failure} onRetry={retry} always />;
  if (read.record === undefined) {
    if (read.gone !== undefined) return <Gone message={read.gone} entity={entity} viewId={viewId} id={id} drafts={drafts} registry={registry} />;
    return (
      failed ?? (
        <p role="status" aria-busy="true" data-yadad-form-loading={viewId}>
          Loading…
        </p>
      )
    );
  }
  if (read.gone !== undefined && !holds) return <Gone message={read.gone} entity={entity} viewId={viewId} id={id} drafts={drafts} registry={registry} />;
  return (
    <>
      {failed}
      {renderForm(read.record, loaded)}
    </>
  );
}

function plain(field: Field, value: FieldValue): string {
  if (value === null) return "(emptied)";
  if (field.type === "number" && field.format !== undefined && typeof value === "number") return formatNumberValue(value, field.format);
  if (typeof value === "boolean") return value ? "yes" : "no";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/**
 * A record that is not there (or not for this viewer): no form. Input a draft store still holds for it is
 * listed, so it can be copied out before it is discarded.
 */
function Gone({ message, entity, viewId, id, drafts, registry }: { readonly message: string; readonly entity: EntityDocument; readonly viewId: string; readonly id: string; readonly drafts: DraftStore | undefined; readonly registry: Registry<ReactNode> }): ReactNode {
  const [, setCleared] = useState(0);
  const stored = drafts?.load(viewId, id);
  const kept = entity.fields.flatMap((f) => (stored && Object.hasOwn(stored.values, f.id) && f.type !== "reference" ? [{ field: f, value: stored.values[f.id]! }] : []));
  const { Button } = registry.layout;
  return (
    <div data-yadad-form-gone={viewId}>
      <p role="status">{message}</p>
      {kept.length > 0 && (
        <>
          <p>You had unsaved changes to it:</p>
          <ul>
            {kept.map((k) => (
              <li key={k.field.id}>
                {k.field.label}: {plain(k.field, k.value)}
                {stored?.units?.[k.field.id] === undefined ? "" : ` ${stored.units[k.field.id]}`}
              </li>
            ))}
          </ul>
          <Button label="Discard" type="button" variant="secondary" disabled={false} onPress={() => { drafts?.clear(viewId, id); setCleared((n) => n + 1); }} />
        </>
      )}
    </div>
  );
}
