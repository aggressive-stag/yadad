import { takesRowPositions } from "@yadad/core";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, NumberField, RecordActionItem, RecordValues, ReferenceField, Registry, SubRecordSection } from "@yadad/core";
import { adapterFailure, canEditField, planRowMove, sameFieldValue, sortRecords, submitEdit, submitForm, submitMove } from "@yadad/runtime";
import type { MoveDirection, MoveResult } from "@yadad/runtime";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { DocumentSet } from "./document-set.js";
import { renderInput } from "./fields.js";
import type { CommonInputProps } from "./fields.js";
import { useReferences } from "./references.js";
import { applyWrite, rebaseHeld, useRecordWrites } from "./record-writes.js";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";

/**
 * A declared sub-record section (RFC 0009 item 3): the form hosts an inline
 * checklist whose rows are **ordinary records of the child entity**. Each row
 * carries its own id, version and `can`; every write goes through the same
 * adapter verbs the table's inline editor uses — `create` for an added row,
 * `update` for a typed title, `delete` for a removed row, all under
 * `baseVersion`. Nothing here is a field value, and the checklist never opens
 * a dialog: the row being typed stays on screen and keeps focus, the way the
 * table keeps focus after an action, and after an add the cursor returns to the
 * emptied add box (RFC 0013 item 12).
 *
 * With `movable` (RFC 0013 item 6) each row also has Move up and Move down. A
 * move is one batch of updates, and the list is read again after it, saved or not.
 */
export interface SubRecordSectionProps {
  readonly entity: EntityDocument;
  /** The declared section: names the child entity, the back-reference and the row's fields. */
  readonly sub: SubRecordSection;
  readonly registry: Registry<ReactNode>;
  readonly adapter: DataAdapter;
  /** The documents of reference targets, by id — the same map the form is given. */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  readonly documents?: DocumentSet;
  /** Change to reload the rows (the host's own reload signal, added to the renderer's own). */
  readonly reloadKey?: unknown;
  /** The record the rows hang off; a new, unsaved parent has none, and the section waits. */
  readonly parent?: DataRecord;
  /** The parent is gone (RFC 0013 item 4): nothing is written, and what was typed stays to be copied. */
  readonly closed?: boolean;
  /** Told whether the section holds typed input or a write that is still out. */
  readonly onHeld?: (held: boolean) => void;
}

/** The most rows a checklist loads, the records protocol's own per-request cap. */
const CHECKLIST_LIMIT = 500;

/** The move whose answer, and then whose re-read, is awaited. */
interface Moving {
  readonly rowId: string;
  readonly direction: MoveDirection;
  /** The reload that ends it: none until the move is answered. */
  after: number;
}

/** What is said when a move did not go through. */
function moveRefused(result: Extract<MoveResult, { ok: false }>): string {
  if (result.unsupported === true) return "This server cannot reorder the list, so the move was not saved.";
  if (result.errors.some((e) => e.code === "conflict" || e.code === "not-found")) return "This list was changed elsewhere, so nothing was moved.";
  const messages = result.errors.map((e) => e.message).join(" ");
  // No answer is not a refusal: the server may have saved it.
  if (result.errors.some((e) => e.code === "network")) return `${messages} The move may not have been saved. Check the list before you move it again.`;
  return `${messages} The move was not saved.`.trim();
}

/** The row being edited: its id, the values typed so far, and the errors of the last try. */
interface EditingRow {
  /** The row as it was when the edit started (or was last moved on): the save goes under its version. */
  readonly record: DataRecord;
  readonly values: RecordValues;
  readonly errors: readonly DocumentError[];
  /** The save was refused because the row changed: offer to load it. */
  readonly conflict?: boolean | undefined;
}

export function SubRecordChecklist({ entity, sub, registry, adapter, entities, documents, reloadKey, parent, closed = false, onHeld }: SubRecordSectionProps): ReactNode {
  const uid = useId();
  const refEntities = entities ?? documents?.entities;
  const { Table, Button, ErrorSummary } = registry.layout;
  const [rows, setRows] = useState<readonly DataRecord[]>([]);
  /** More rows exist than were loaded. */
  const [more, setMore] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const [draft, setDraft] = useState<RecordValues>({});
  const [draftErrors, setDraftErrors] = useState<readonly DocumentError[]>([]);
  const [editing, setEditing] = useState<EditingRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState<{ readonly seq: number; readonly text: string } | undefined>(undefined);
  // The row whose input takes focus when it next renders: a row that starts
  // editing takes focus like the table does.
  const focusRow = useRef<string | undefined>(undefined);
  // Set after an add: the add box takes focus once it is enabled again.
  const refocusAdd = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  /** A move is out: no second one starts until the list has been read again. */
  const [moving, setMoving] = useState(false);
  const move = useRef<Moving | undefined>(undefined);
  /** The move that just ended: focus goes back to its button. */
  const movedFocus = useRef<Moving | undefined>(undefined);

  const holds = busy || Object.keys(draft).length > 0 || (editing !== null && Object.keys(editing.values).length > 0);
  useEffect(() => onHeld?.(holds), [holds]);

  const child = refEntities?.get(sub.entity);
  const viaField = child?.fields.find((f): f is ReferenceField => f.type === "reference" && f.id === sub.via);
  const titleField = child?.fields.find((f) => f.id === sub.titleField && f.type === "text");
  const doneField = child?.fields.find((f) => f.id === sub.doneField && f.type === "boolean");
  const orderField = sub.orderField === undefined ? undefined : child?.fields.find((f): f is NumberField => f.id === sub.orderField && f.type === "number");

  const movable = sub.movable === true && orderField !== undefined && takesRowPositions(orderField);
  const byOrder = useCallback((items: readonly DataRecord[]): readonly DataRecord[] => (orderField === undefined ? items : sortRecords(items, [{ field: orderField.id, dir: "asc" }])), [orderField]);

  const references = useReferences(adapter, refEntities, viaField ? [viaField] : [], []);
  const announce = useCallback((text: string): void => setAnnouncement((a) => ({ seq: (a?.seq ?? 0) + 1, text })), []);

  // Every write through this data source puts its answer on screen at once, and moves an open row edit on to
  // the version it answered (card 110o), never past a typed title that came back different.
  const writes = useRecordWrites(adapter, (write) => {
    if (write.entity !== child?.id) return;
    setRows((r) => {
      const next = applyWrite(r, write);
      return movable && next !== r ? byOrder(next) : next;
    });
    setEditing((e) => {
      if (e === null) return e;
      const record = rebaseHeld(write.entity, e.record, write, e.values);
      return record === e.record ? e : { ...e, record };
    });
  });

  // One load per parent: the rows are the child records whose `via` names it,
  // in `orderField` order — the same filter the server scopes by.
  useEffect(() => {
    if (!child || !viaField || !parent) {
      setStatus("loaded");
      setRows([]);
      return;
    }
    let live = true;
    const endMove = (): void => {
      if (move.current === undefined || reloads < move.current.after) return;
      movedFocus.current = move.current;
      move.current = undefined;
      setMoving(false);
    };
    const since = writes.mark(); // writes answered while this read is out are put into what it brings
    setStatus("loading");
    void adapter
      .find(child.id, {
        filter: { op: "eq", field: viaField.id, value: parent.id },
        // Sorted by the server, so a list past the limit keeps its first rows and not just any.
        ...(orderField === undefined ? {} : { sort: [{ field: orderField.id, dir: "asc" as const }] }),
        page: { offset: 0, limit: CHECKLIST_LIMIT },
      })
      .then((page) => {
        if (!live) return;
        const items = writes.apply(child.id, since, page.items);
        setRows(byOrder(items));
        setMore(page.total !== undefined ? page.total > page.items.length : (page.next ?? null) !== null);
        setStatus("loaded");
        endMove();
      })
      .catch((error: unknown) => {
        if (!live) return;
        setFailure(failureOf(error));
        setStatus("failed");
        endMove();
      });
    return () => {
      live = false;
    };
  }, [adapter, child, viaField, parent, orderField, reloadKey, reloads]);

  // A row that entered editing gets its input focused once,
  // the same rule the table follows for the field it starts editing.
  // Only the commit that shows the row in edit mode may consume the request: React
  // flushes the previous commit's pending effect just before it renders the
  // click's update, and that stale run must leave the request for the next one.
  useEffect(() => {
    const rowId = focusRow.current;
    if (rowId === undefined || editing?.record.id !== rowId) return;
    focusRow.current = undefined;
    document.getElementById(`${uid}-${rowId}-${sub.titleField}`)?.focus();
  });

  // The add box is disabled while the write is in flight, which drops focus in a browser; give it back afterwards.
  useEffect(() => {
    if (!refocusAdd.current || busy) return;
    refocusAdd.current = false;
    document.getElementById(`${uid}-new-${sub.titleField}`)?.focus();
  });

  // The move buttons are disabled while a move is out, which drops focus in a browser, and a row that moved is
  // taken out of the page and put back. Afterwards focus returns to the pressed button, or to the other one when
  // the row reached an end, unless the viewer has gone elsewhere meanwhile.
  useEffect(() => {
    const ended = movedFocus.current;
    if (ended === undefined || moving) return;
    movedFocus.current = undefined;
    const group = [...(root.current?.querySelectorAll("[data-yadad-move]") ?? [])].find((g) => g.getAttribute("data-yadad-move") === ended.rowId);
    const active = document.activeElement;
    if (group === undefined || (active !== null && active !== document.body && !group.contains(active))) return;
    const [up, down] = group.querySelectorAll("button");
    const order = ended.direction === "up" ? [up, down] : [down, up];
    order.find((b) => b !== undefined && !b.disabled)?.focus();
  });

  const refuse = useCallback((errors: readonly DocumentError[]): void => {
    announce(errors.map((e) => (e.code === "conflict" || e.code === "network" ? `${e.message} ${e.hint ?? ""}`.trim() : e.message)).join(" ") || "The write was refused.");
    // The row on screen is out of date: load what the server has, so the next try can succeed.
    if (errors.some((e) => e.code === "forbidden" || e.code === "conflict" || e.code === "not-found")) setReloads((n) => n + 1);
  }, [announce]);

  const titleOf = (row: DataRecord): string => {
    const value = row.values[sub.titleField];
    return typeof value === "string" && value !== "" ? value : "(untitled)";
  };

  /**
   * The position of a new row on a movable list: the highest one plus one. None while the whole list is not
   * on screen, or while some row has none: an empty position sorts after every number, so the new row would
   * land above it.
   */
  function nextPosition(): RecordValues {
    if (!movable || more || status === "failed" || (status === "loading" && rows.length === 0)) return {};
    const positions = rows.map((r) => r.values[orderField.id]).filter((v): v is number => typeof v === "number");
    if (positions.length < rows.length && orderField.required !== true) return {};
    return { [orderField.id]: Math.floor(Math.max(0, ...positions)) + 1 };
  }

  /** The move of `row`, when there is a place to go and the viewer may write every row it takes. */
  function moveOf(row: DataRecord, direction: MoveDirection) {
    if (orderField === undefined) return undefined;
    const planned = planRowMove(rows, orderField.id, row.id, direction);
    return planned?.updates.every((u) => canEditField(u.record, orderField.id)) === true ? planned : undefined;
  }

  async function moveRow(row: DataRecord, direction: MoveDirection): Promise<void> {
    const planned = moveOf(row, direction);
    if (!child || planned === undefined || busy || move.current !== undefined) return;
    const title = titleOf(row);
    if (planned.updates.some((u) => writes.busy(child.id, u.record.id))) {
      announce(`Could not move ${title}: a row is still being saved. Try again.`);
      return;
    }
    const current: Moving = { rowId: row.id, direction, after: Number.POSITIVE_INFINITY };
    move.current = current;
    setMoving(true);
    setBusy(true);
    const flights = planned.updates.map((u) => ({ id: u.record.id, flight: writes.start(child.id, u.record) }));
    const result = await submitMove(child, planned, adapter);
    setBusy(false);
    if (result.ok) {
      for (const { id, flight } of flights) flight.answered(result.records.find((r) => r.id === id));
      announce(`Moved ${title} to position ${planned.position} of ${rows.length}.`);
    } else {
      for (const { flight } of flights) flight.failed();
      announce(moveRefused(result));
    }
    // Read again either way: what the server has, with anything others did meanwhile.
    setReloads((n) => {
      current.after = n + 1;
      return n + 1;
    });
  }

  async function addRow(): Promise<void> {
    if (!child || !viaField || !parent || busy || closed) return;
    setBusy(true);
    const values: RecordValues = { ...draft, [viaField.id]: parent.id, ...nextPosition() };
    const result = await submitForm(child, values, adapter);
    setBusy(false);
    if (result.ok) {
      // RFC 0013 item 12 (it replaces "an added row lands focused", RFC 0009
      // item 3): the row is not opened, and the cursor returns to the emptied
      // add box so the next step is typed without the mouse.
      refocusAdd.current = true;
      setRows((r) => (r.some((x) => x.id === result.record.id) ? r : [...r, result.record]));
      setDraft({});
      setDraftErrors([]);
      announce(`Added ${titleOf(result.record)}.`);
    } else {
      setDraftErrors(result.errors);
      refuse(result.errors);
    }
  }

  async function saveRow(row: DataRecord): Promise<void> {
    if (!child || busy || closed || editing === null || editing.record.id !== row.id || writes.busy(child.id, row.id)) return;
    setBusy(true);
    // Against the record the edit holds, not the row as read since: a newer title has not been shown.
    const flight = writes.start(child.id, editing.record);
    const result = await submitEdit(child, editing.record, editing.values, adapter);
    setBusy(false);
    if (result.ok) {
      flight.answered(result.record);
      setEditing(null);
      announce(`Saved ${titleOf(result.record)}.`);
    } else {
      flight.failed();
      setEditing({ ...editing, errors: result.errors, conflict: result.errors.some((e) => e.code === "conflict") });
      refuse(result.errors);
    }
  }

  /** After a refused save: continue the row's edit from the server's record. What was typed stays. */
  async function loadLatest(): Promise<void> {
    if (!child || busy || editing === null) return;
    const held = editing.record;
    setBusy(true);
    let latest: DataRecord | null;
    try {
      latest = await adapter.findOne(child.id, held.id);
    } catch (error) {
      // A read: nothing was written, so it does not get a write's "may have been saved".
      refuse(failureOf(error).network ? [{ path: "", code: "invalid-value", message: failureOf(error).message, hint: "Try again." }] : adapterFailure(error));
      return;
    } finally {
      setBusy(false);
    }
    if (latest === null) {
      setEditing(null);
      announce("This row no longer exists.");
      setReloads((n) => n + 1);
      return;
    }
    const record = latest;
    const changed = held.values[sub.titleField] !== record.values[sub.titleField];
    setEditing((e) => (e === null ? e : { record, values: e.values, errors: [] }));
    setRows((r) => r.map((x) => (x.id === record.id ? record : x)));
    announce(`Loaded the latest version. What you typed is kept.${changed ? ` ${titleField?.label ?? "Title"} is now: ${titleOf(record)}. Saving replaces it with what you typed.` : ""}`);
    focusRow.current = record.id;
  }

  async function toggleDone(row: DataRecord): Promise<void> {
    if (!child || !doneField || busy || closed || writes.busy(child.id, row.id)) return;
    setBusy(true);
    const flight = writes.start(child.id, row);
    const result = await submitEdit(child, row, { [doneField.id]: row.values[doneField.id] !== true }, adapter);
    setBusy(false);
    if (result.ok) {
      flight.answered(result.record);
      announce(`${titleOf(result.record)}: ${result.record.values[doneField.id] === true ? "done" : "not done"}.`);
    } else {
      flight.failed();
      refuse(result.errors);
    }
  }

  async function removeRow(row: DataRecord): Promise<void> {
    if (!child || busy || writes.busy(child.id, row.id)) return;
    setBusy(true);
    const flight = writes.start(child.id, row);
    try {
      await adapter.delete(child.id, row.id, { entityRevision: child.revision, baseVersion: row.version });
      flight.answered(null);
      announce(`Removed ${titleOf(row)}.`);
    } catch (error) {
      flight.failed();
      refuse(adapterFailure(error));
    } finally {
      setBusy(false);
    }
  }

  if (!child) {
    return <ErrorSummary errors={[{ path: "/subRecords/entity", code: "invalid-value", message: `Sub-record entity "${sub.entity}" was not given to this form.`, hint: "Pass the child entity in `entities` (or the set in `documents`)." }]} />;
  }
  const problems = setupProblems(child, sub, entity);
  if (problems.length > 0) return <ErrorSummary errors={problems} />;
  if (!parent) return <p data-yadad-sub-records={sub.entity}>Save the {entity.id} first, then add its rows.</p>;

  const cells = (row: DataRecord): readonly ReactNode[] => {
    const inEdit = editing !== null && editing.record.id === row.id;
    const editable = !closed && canEditField(row, sub.titleField);
    const inputId = `${uid}-${row.id}-${sub.titleField}`;
    const errorId = `${inputId}-errors`;
    const titleErrors = inEdit && titleField ? editing.errors.filter((e) => e.path === `/${sub.titleField}`) : [];
    // The row's inputs are labelled by the column headers, the table's own pattern.
    const common: CommonInputProps = { inputId, invalid: titleErrors.length > 0, labelledBy: `${uid}-col-title`, ...(titleErrors.length > 0 ? { describedBy: errorId } : {}) };
    const title = titleField === undefined ? null : inEdit && titleField
      ? renderInput(registry, titleField, sub.titleField in editing.values ? editing.values[sub.titleField] : editing.record.values[sub.titleField], common, (v) => {
          // Put back to what the row held, the title is not typed input any more.
          const values: RecordValues = sameFieldValue(titleField, v, editing.record.values[sub.titleField]) ? {} : { [sub.titleField]: v ?? null };
          setEditing({ ...editing, values, errors: [] });
        }, references)
      : editable
        ? <button type="button" data-yadad-sub-record-edit={row.id} onClick={() => { focusRow.current = row.id; setEditing({ record: row, values: {}, errors: [] }); }}>{titleOf(row)}</button>
        : <span>{titleOf(row)}</span>;
    const done = doneField === undefined ? null : renderInput(registry, doneField, row.values[doneField.id], { inputId: `${uid}-${row.id}-${doneField.id}`, invalid: false, labelledBy: `${uid}-col-done` }, () => void toggleDone(row), references);
    const problem = titleErrors.length > 0 ? <span key="err" role="alert" id={errorId}>{titleErrors.map((e) => e.message).join(" ")}</span> : null;
    if (!canMove) return [done, title, ...(problem === null ? [] : [problem])];
    // The moves have a column of their own, so a title's error stays with its title.
    return [done, <>{title}{problem}</>, moveButtons(row)];
  };

  // A list cut off at the limit has no move controls: the rows not loaded have positions too.
  const canMove = movable && !more;

  const moveButtons = (row: DataRecord): ReactNode => {
    if (orderField === undefined || !canEditField(row, orderField.id)) return null;
    return (
      // The group names the row, so twenty "Move up" buttons are not twenty alike.
      <span role="group" aria-label={`Move ${titleOf(row)}`} data-yadad-move={row.id} style={{ display: "flex", flexWrap: "wrap", gap: "var(--yadad-toolbar-gap, 0.5rem)" }}>
        {(["up", "down"] as const).map((direction) => (
          <Button key={direction} label={direction === "up" ? "Move up" : "Move down"} type="button" variant="secondary" disabled={busy || closed || moving || moveOf(row, direction) === undefined} onPress={() => void moveRow(row, direction)} />
        ))}
      </span>
    );
  };

  const actionsFor = (row: DataRecord): readonly RecordActionItem[] | undefined => {
    const inEdit = editing !== null && editing.record.id === row.id;
    if (closed) return undefined;
    if (inEdit) {
      return [
        { id: "save", label: "Save", tone: "neutral", pending: busy, onPress: () => void saveRow(row) },
        ...(editing.conflict === true ? [{ id: "latest", label: "Load the latest version", tone: "neutral" as const, pending: busy, onPress: () => void loadLatest() }] : []),
        { id: "cancel", label: "Cancel", tone: "neutral", pending: false, onPress: () => setEditing(null) },
      ];
    }
    return canEditField(row, sub.titleField)
      ? [{ id: "remove", label: "Remove", tone: "danger", pending: busy, onPress: () => void removeRow(row) }]
      : undefined;
  };

  const draftValue = draft[sub.titleField];
  return (
    <div ref={root} data-yadad-sub-records={sub.entity}>
      {/* A movable list keeps its live region from the start: one that appears with its text is often not read out. */}
      {(announcement !== undefined || movable) && <p role="status" data-yadad-sub-records-status="">{announcement?.text}</p>}
      {status === "failed" && (failure?.network === true
        ? <LoadFailure registry={registry} failure={failure} onRetry={() => setReloads((n) => n + 1)} />
        : <ErrorSummary errors={[{ path: "", code: "type", message: failure?.message ?? "The rows could not be loaded.", hint: "Retry." }]} />)}
      {draftErrors.length > 0 && <ErrorSummary errors={draftErrors} />}
      <Table
        caption={`${child.id} rows`}
        columns={[
          { id: doneField?.id ?? "done", headerId: `${uid}-col-done`, label: doneField?.label ?? "Done", sortable: false },
          { id: sub.titleField, headerId: `${uid}-col-title`, label: titleField?.label ?? "Title", sortable: false },
          ...(canMove ? [{ id: "_move", headerId: `${uid}-col-move`, label: "Move", sortable: false }] : []),
        ]}
        rows={rows.map((row) => {
          const actions = actionsFor(row);
          return { id: row.id, cells: cells(row), ...(actions !== undefined ? { actions } : {}) };
        })}
        onSort={() => undefined}
        empty={<span>No rows yet.</span>}
        {...(rows.some((r) => actionsFor(r) !== undefined) ? { actionsLabel: "Actions" } : {})}
      />
      {more && <p data-yadad-sub-records-more="">Showing the first {rows.length} rows.</p>}
      <div data-yadad-sub-record-add="">
        {titleField !== undefined && (
          <input
            id={`${uid}-new-${sub.titleField}`}
            data-testid={`sub-record-input-${sub.entity}`}
            type="text"
            value={typeof draftValue === "string" ? draftValue : ""}
            disabled={busy}
            readOnly={closed}
            placeholder={titleField.label}
            aria-label={titleField.label}
            onChange={(e) => setDraft(e.target.value === "" ? Object.fromEntries(Object.entries(draft).filter(([k]) => k !== sub.titleField)) : { ...draft, [sub.titleField]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addRow();
              }
            }}
          />
        )}
        <Button label={sub.addLabel ?? `Add ${child.id}`} type="button" variant="secondary" disabled={busy || closed} onPress={() => void addRow()} />
      </div>
    </div>
  );
}

/** The render-blocking problems with a declared section's field names (the set validator checks the rest). */
function setupProblems(child: EntityDocument, sub: SubRecordSection, parentEntity: EntityDocument): DocumentError[] {
  const errors: DocumentError[] = [];
  const via = child.fields.find((f) => f.id === sub.via);
  if (!via || via.type !== "reference") errors.push({ path: "/subRecords/via", code: "invalid-value", message: `Field "${sub.via}" on "${child.id}" is not a reference field.`, hint: "Name the reference that points back at the form's entity." });
  else if (via.entity !== parentEntity.id) errors.push({ path: "/subRecords/via", code: "invalid-value", message: `Reference "${sub.via}" on "${child.id}" points at "${via.entity}", not at "${parentEntity.id}".`, hint: "The back-reference is what scopes the rows." });
  const title = child.fields.find((f) => f.id === sub.titleField);
  if (!title || title.type !== "text") errors.push({ path: "/subRecords/titleField", code: "invalid-value", message: `Field "${sub.titleField}" on "${child.id}" is not a text field.`, hint: "The row's input edits a text field." });
  const done = child.fields.find((f) => f.id === sub.doneField);
  if (!done || done.type !== "boolean") errors.push({ path: "/subRecords/doneField", code: "invalid-value", message: `Field "${sub.doneField}" on "${child.id}" is not a boolean field.`, hint: "The row's checkbox needs a boolean field." });
  return errors;
}
