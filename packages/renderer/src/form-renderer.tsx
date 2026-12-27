import { conditionFields, jsonPointer, sectionItems } from "@yadad/core";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, Field, FieldValue, FormItem, FormSection, FormView, ParamValues, ReferenceField, Registry, ResolvedViewer } from "@yadad/core";
import { applyFormRules, emptyFormState, evaluateFormRules, formEditPatch, restoreDraft, setFieldValue, submitBatchCreate, submitEdit, submitForm } from "@yadad/runtime";
import type { DraftStore, FormState, RestoredDraft } from "@yadad/runtime";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { DocumentSet } from "./document-set.js";
import { checkViewSetup } from "./setup.js";
import { rebaseHeld, useRecordWrites } from "./record-writes.js";
import { renderDisplay, renderInput } from "./fields.js";
import type { CommonInputProps, FieldFormatting } from "./fields.js";
import { useReferences } from "./references.js";
import { SubRecordChecklist } from "./sub-records.js";
import { useViewerSetup } from "./viewer.js";
import { useContentStable } from "./use-stable.js";
import { ParamsGate, useParamScope } from "./params.js";
import { followsClock, useClock } from "./relative.js";

/** The most rows the batch composer holds; `initialRows` is clamped to it and "+ another" stops there. */
export const BATCH_ROW_CAP = 50;

export interface FormRendererProps {
  readonly entity: EntityDocument;
  readonly view: FormView;
  readonly registry: Registry<ReactNode>;
  /** Host-provided adapters, looked up by the view's `dataSource` key. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /**
   * The documents of the target entities of the entity's reference fields,
   * by id (the entity itself is not needed here). The picker's options are
   * loaded from the form's own data source.
   */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  readonly onSaved?: (record: DataRecord) => void;
  /**
   * The values of the view's `params` (RFC 0013 item 1), by id. The view reads the ids it declares and ignores
   * the rest, so one object can serve a whole page. While a required one is missing the view shows
   * "<label>: nothing chosen yet." and sends no query.
   * What was typed stays when a value changes or goes missing.
   */
  readonly params?: ParamValues;
  /**
   * How many empty rows a batch composer (`repeat: "batch"`) starts with.
   * Default 1, clamped to 1..`BATCH_ROW_CAP`; read once, and ignored when the
   * view is not a batch composer.
   */
  readonly initialRows?: number;
  /**
   * Opt-in drafts: unsaved input is kept in the store (debounced, default
   * 400 ms) and restored on the next load, until it is saved or discarded.
   */
  readonly drafts?: { readonly store: DraftStore; readonly debounceMs?: number };
  /**
   * Who is viewing (RFC 0006), from `resolveViewer`. Fields hidden for this
   * viewer are not shown, validated or saved. Needed when the form reads a
   * viewer fact; a form that reads none works without it.
   */
  readonly viewer?: ResolvedViewer;
  /**
   * The document set, used only to find the viewer document: without a
   * `viewer`, the form uses that document's defaults. A form that reads a
   * viewer fact and has neither shows an error.
   */
  readonly documents?: DocumentSet;
  /** The viewer's locale and zone for datetime fields (RFC 0007); absent, the environment's. */
  readonly formatting?: FieldFormatting;
  /**
   * The record the sub-record sections hang off (RFC 0009 item 3): the rows are
   * the child records whose `via` names it. A create form has no parent until
   * the record exists, and its sections say so.
   */
  readonly parent?: DataRecord;
  /** Change this to reload the sub-record rows, alongside the renderer's own reloads. */
  readonly reloadKey?: unknown;
  /**
   * An existing record to edit (card 99). The form shows its values, and a save
   * updates it through `submitEdit`: only the fields the viewer changed are sent,
   * with the record's `version` as `baseVersion`, so a change made elsewhere shows
   * a conflict message in the form instead of overwriting it. Fields the form does
   * not show are never sent. After a save the form carries on from the saved
   * record; give it a different `record` (another id or version) to load that one
   * instead. A batch composer (`repeat: "batch"`) cannot edit and reports an error.
   * Drafts, when enabled, are kept per record.
   */
  readonly record?: DataRecord;
}

/**
 * An error on a field of the record being edited that this form does not render
 * (card 105): the viewer cannot change it here, so the summary says so and where
 * to fix it. The save stays blocked (the client or the server refused it); nothing
 * invalid is written.
 */
function offFormError(entity: EntityDocument, error: DocumentError): DocumentError {
  const field = entity.fields.find((f) => error.path === jsonPointer([f.id]));
  if (!field) return error;
  const quoted = `"${field.label}" `;
  const rule = error.message.startsWith(quoted) ? error.message.slice(quoted.length) : error.message;
  return { ...error, message: `${quoted}is not on this form. Its stored value breaks a rule: ${rule.replace(/\.$/, "")}.`, hint: `Fix it where ${field.label} can be edited.` };
}

function clampRows(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 1;
  return Math.min(BATCH_ROW_CAP, Math.max(1, Math.floor(n)));
}

/**
 * Renders a form view for its entity. Every visible piece (sections, fields,
 * the Save button) comes from the injected registry; saving goes through
 * runtime and the data adapter.
 */
export function FormRenderer({ params, ...props }: FormRendererProps): ReactNode {
  const { resolved } = useParamScope(props.view, params);
  return <ParamsGate resolved={resolved}>{() => <FormBody {...props} />}</ParamsGate>;
}

function FormBody({ entity: entityProp, view: viewProp, registry, dataSources: dataSourcesProp, entities: entitiesProp, onSaved, drafts, viewer: viewerProp, documents: documentsProp, formatting, parent, reloadKey, initialRows, record: recordProp }: FormRendererProps): ReactNode {
  const entity = useContentStable(entityProp);
  const view = useContentStable(viewProp);
  const dataSources = useContentStable(dataSourcesProp);
  const entities = useContentStable(entitiesProp);
  const documents = useContentStable(documentsProp);
  const record = useContentStable(recordProp);
  const formId = useId();
  const { viewer, error: viewerError } = useViewerSetup(viewerProp, view, documents);
  // RFC 0013 item 9: a rule that follows the day is looked at again at midnight and when the page is shown.
  useClock(followsClock(view), formatting?.timeZone, undefined);
  const store = drafts?.store;
  const [initial] = useState(() => {
    const draft = store?.load(view.id, record?.id);
    return draft ? restoreDraft(entity, draft, record?.version) : null;
  });
  // The record being edited, as of the last load or save: its version is the next save's baseVersion.
  const [base, setBase] = useState(record);
  const [seenRecord, setSeenRecord] = useState(record);
  const [restored, setRestored] = useState<RestoredDraft | null>(initial);
  const [state, setState] = useState<FormState>(initial ? { values: initial.values, errors: initial.invalidFields } : emptyFormState);
  const [saving, setSaving] = useState(false);
  // After "Load the latest version": which typed fields the other change touched too, to say so beside the form.
  const [loadedLatest, setLoadedLatest] = useState<{ readonly clashes: readonly { readonly field: Field; readonly label: string; readonly theirs: FieldValue | undefined }[] } | null>(null);
  // Only input typed in this session is written back, so restoring alone never touches the stored draft.
  const typed = useRef(false);
  // When the person last typed. A draft carries this time, never the time an effect happened to rerun.
  const typedAt = useRef(0);
  if (record !== seenRecord) {
    // The host handed over another record (or a newer version of this one): start from it.
    setSeenRecord(record);
    setBase(record);
    typed.current = false; // nothing typed into this record yet, so its stored draft is not ours to clear
    const draft = record?.id === seenRecord?.id ? undefined : store?.load(view.id, record?.id);
    const next = draft ? restoreDraft(entity, draft, record?.version) : null;
    setRestored(next);
    setLoadedLatest(null);
    setState(next ? { values: next.values, errors: next.invalidFields } : emptyFormState);
  }
  // What the form shows: the record's values under what the viewer changed (a create form has no record).
  const current = base ? { ...base.values, ...state.values } : state.values;

  // The batch composer (RFC 0009 item 4): `repeat: "batch"` renders the field
  // set once per queued row and the submit writes all rows through one atomic
  // `batch create`. Drafts do not apply — the DraftStore bag holds one
  // record's values, and a composer is quick-add, not an edit in progress.
  const isBatch = view.repeat === "batch";
  const [rows, setRows] = useState<readonly FormState[]>(() =>
    Array.from({ length: isBatch ? clampRows(initialRows) : 1 }, () => emptyFormState),
  );
  const [batchNotice, setBatchNotice] = useState<{ readonly seq: number; readonly text: string } | undefined>(undefined);
  const [batchErrors, setBatchErrors] = useState<readonly DocumentError[]>([]);

  const debounceMs = drafts?.debounceMs ?? 400;
  // The draft write that is waiting out the debounce. It carries the key it was made for, so
  // flushing it later (after the form was handed another record) still writes under the old key.
  const pendingWrite = useRef<(() => void) | null>(null);
  const flushPending = useCallback((): void => {
    const write = pendingWrite.current;
    pendingWrite.current = null;
    write?.();
  }, []);
  useEffect(() => {
    if (!store || !typed.current || isBatch) return;
    const savedAt = typedAt.current; // when the person typed: a sign-out after this moment drops the write
    const recordId = base?.id;
    const recordVersion = base?.version;
    const write = (): void => {
      // Store what the form would save, so hidden clearWhenHidden values are not kept.
      const values = base ? state.values : applyFormRules(entity, view, state.values, viewer, formatting?.timeZone).values;
      if (Object.keys(values).length === 0) store.clear(view.id, recordId);
      else store.save(view.id, recordId, { values, entityRevision: entity.revision, savedAt, ...(recordVersion !== undefined ? { recordVersion } : {}) });
    };
    pendingWrite.current = write;
    const timer = setTimeout(flushPending, debounceMs);
    return () => clearTimeout(timer);
  }, [store, debounceMs, entity, view, state.values, viewer, isBatch, base, flushPending]);
  // Input typed in the last `debounceMs` must not be lost when the form is handed another record
  // (the cleanup runs when `seenRecord` changes), unmounts, or the page is hidden or closed.
  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === "hidden") flushPending();
    };
    window.addEventListener("pagehide", flushPending);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flushPending);
      document.removeEventListener("visibilitychange", onHide);
      flushPending();
    };
  }, [seenRecord, flushPending]);

  const adapter = dataSources.get(view.dataSource);
  // A write to the record being edited, made elsewhere on this data source, moves the form on to the version it
  // answered (card 110o), never past a typed field that came back different.
  const writes = useRecordWrites(adapter, (write) => setBase((b) => (b === undefined ? b : rebaseHeld(entity.id, b, write, state.values))));
  const refEntities = entities ?? documents?.entities;
  const shownRefs = view.sections.flatMap((s) => sectionItems(s).flatMap((i) => entity.fields.filter((f): f is ReferenceField => f.type === "reference" && f.id === i.field)));
  // The other side's values of clashing reference fields need their labels too.
  const clashWants = (loadedLatest?.clashes ?? []).flatMap((c) => (c.field.type === "reference" && typeof c.theirs === "string" && c.theirs !== "" ? [{ field: c.field, id: c.theirs }] : []));
  const wants = [...clashWants, ...(isBatch ? rows.map((r) => r.values) : [current]).flatMap((values) =>
    shownRefs.flatMap((field) => {
      const value = values[field.id];
      return typeof value === "string" && value !== "" ? [{ field, id: value }] : [];
    }),
  )];
  const references = useReferences(adapter, entities, shownRefs, wants);
  const refs = view.sections.flatMap((section, i) =>
    sectionItems(section).flatMap((item, j) => {
      const path = ["sections", i, "items", j];
      return [
        { field: item.field, path: [...path, "field"] },
        ...(item.visibleWhen ? conditionFields(item.visibleWhen).map((field) => ({ field, path: [...path, "visibleWhen"] })) : []),
        ...(item.requiredWhen ? conditionFields(item.requiredWhen).map((field) => ({ field, path: [...path, "requiredWhen"] })) : []),
      ];
    }),
  );
  const batchEdit: DocumentError[] = isBatch && base ? [{ path: "/repeat", code: "invalid-value", message: `Form "${view.id}" is a batch composer, which only creates records, but it was given a record to edit.`, hint: "Edit a record in a form without \"repeat\"." }] : [];
  const setupErrors = [...checkViewSetup(entity, view, adapter, refs), ...batchEdit, ...(viewerError ? [viewerError] : [])];
  const { FieldFrame, Section, Button, ErrorSummary } = registry.layout;
  if (setupErrors.length > 0) return <ErrorSummary errors={setupErrors} />;

  const rules = evaluateFormRules(view, current, viewer, formatting?.timeZone);
  // Errors for fields not on screen (hidden or not in this view) go in the summary.
  const shown = new Set(view.sections.flatMap((s) => sectionItems(s).map((i) => i.field)).filter((id) => !rules.hidden.has(id)));
  const formErrors = state.errors
    .filter((e) => !entity.fields.some((f) => shown.has(f.id) && e.path === jsonPointer([f.id])))
    .map((e) => (base ? offFormError(entity, e) : e));

  async function save(): Promise<void> {
    if (!adapter || saving) return;
    setSaving(true);
    let result;
    if (base) {
      const edit = formEditPatch(entity, view, base, state.values, viewer, formatting?.timeZone);
      const flight = writes.start(entity.id, base);
      result = await submitEdit(edit.entity, base, edit.patch, adapter);
      // Other views of this data source take the saved record at once (card 110o).
      if (result.ok) flight.answered(result.record);
      else flight.failed();
    } else {
      const effective = applyFormRules(entity, view, state.values, viewer, formatting?.timeZone);
      result = await submitForm(effective.entity, effective.values, adapter);
    }
    setSaving(false);
    if (result.ok) {
      typed.current = false;
      pendingWrite.current = null;
      store?.clear(view.id, base?.id);
      setRestored(null);
      setState(emptyFormState);
      if (base) setBase(result.record);
      setLoadedLatest(null);
      onSaved?.(result.record);
    } else {
      setState((s) => ({ ...s, errors: result.errors }));
    }
  }

  /**
   * After a conflict (RFC 0013 fix 2): read the newer record and make it the form's base, so the next save
   * goes under its version. What was typed stays exactly as typed. Nothing is written here; a field both
   * sides changed is named, with the other value, so the person sees what a save would replace.
   */
  async function loadLatest(): Promise<void> {
    if (!adapter || !base || saving) return;
    setSaving(true);
    let latest: DataRecord | null;
    try {
      latest = await adapter.findOne(entity.id, base.id);
    } catch (error) {
      setSaving(false);
      setState((s) => ({ ...s, errors: [{ path: "", code: "invalid-value", message: error instanceof Error ? error.message : "Could not load the latest version.", hint: "Try again." }] }));
      return;
    }
    setSaving(false);
    if (latest === null) {
      setState((s) => ({ ...s, errors: [{ path: "", code: "not-found", message: "This record no longer exists.", hint: "It may have been deleted. What you typed is still here." }] }));
      return;
    }
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const clashes = Object.keys(state.values)
      .filter((id) => !same(base.values[id], latest.values[id]) && !same(state.values[id], latest.values[id]))
      .flatMap((id) => {
        const field = entity.fields.find((f) => f.id === id);
        return field ? [{ field, label: field.label, theirs: latest.values[id] }] : [];
      });
    setBase(latest);
    setState((s) => ({ values: s.values, errors: [] }));
    setLoadedLatest({ clashes });
  }

  /** One atomic flush of the composer (RFC 0009 item 4): N validated rows, one `batch create`. */
  async function saveBatch(): Promise<void> {
    if (!adapter || saving) return;
    setSaving(true);
    const effective = rows.map((row) => applyFormRules(entity, view, row.values, viewer).values);
    const result = await submitBatchCreate(entity, effective, adapter);
    setSaving(false);
    if (result.ok) {
      const count = result.records.length;
      setRows([emptyFormState]);
      setBatchErrors([]);
      setBatchNotice((n) => ({ seq: (n?.seq ?? 0) + 1, text: `Added ${count} ${count === 1 ? entity.id : `${entity.id}s`}.` }));
      for (const record of result.records) onSaved?.(record);
    } else {
      setBatchErrors(result.errors);
    }
  }

  const discard = (): void => {
    typed.current = false;
    pendingWrite.current = null;
    store?.clear(view.id, base?.id);
    setRestored(null);
    setState(emptyFormState);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isBatch) void saveBatch();
    else void save();
  };

  const addRow = (): void => setRows((rs) => (rs.length >= BATCH_ROW_CAP ? rs : [...rs, emptyFormState]));

  /** One field of one row: the row supplies values, errors and the write-back. */
  const renderItem = (item: FormItem, rowIndex: number): ReactNode => {
    const rowValues = isBatch ? rows[rowIndex]?.values ?? {} : current;
    const rowRules = isBatch ? evaluateFormRules(view, rowValues, viewer, formatting?.timeZone) : rules;
    const field = entity.fields.find((f) => f.id === item.field);
    if (!field || rowRules.hidden.has(field.id)) return null; // unknown fields are reported by checkViewSetup
    const inputId = isBatch ? `${formId}-row${rowIndex}-${field.id}` : `${formId}-${field.id}`;
    const errorId = `${inputId}-errors`;
    const rowErrorPrefix = isBatch ? `/rows/${rowIndex}` : "";
    const errors = (isBatch ? batchErrors : state.errors)
      .filter((e) => e.path.startsWith(rowErrorPrefix))
      .map((e) => ({ ...e, path: e.path.slice(rowErrorPrefix.length) }))
      .filter((e) => e.path === jsonPointer([field.id]));
    const common: CommonInputProps = {
      inputId,
      invalid: errors.length > 0,
      ...(errors.length > 0 ? { describedBy: errorId } : {}),
    };
    const onChange = (value: FieldValue | undefined) => {
      typed.current = true;
      typedAt.current = Date.now();
      if (isBatch) {
        setRows((rs) => rs.map((r, i) => (i === rowIndex ? setFieldValue(r, field.id, value) : r)));
        setBatchErrors((es) => es.filter((e) => !e.path.startsWith(`${rowErrorPrefix}${jsonPointer([field.id])}`)));
      } else {
        // Editing a record, an empty input is a change to empty (null), not "untouched".
        setState((s) => setFieldValue(s, field.id, base && value === undefined ? null : value));
      }
    };
    return (
      <FieldFrame key={field.id} inputId={inputId} errorId={errorId} label={item.label ?? field.label} required={field.required === true || rowRules.required.has(field.id)} errors={errors}>
        {renderInput(registry, field, rowValues[field.id], common, onChange, references, formatting)}
      </FieldFrame>
    );
  };

  const renderSection = (section: FormSection, rowIndex: number, rowKey: string): ReactNode =>
    section.subRecords !== undefined && isBatch && rowIndex > 0 ? null // the checklist is one control, not one per queued row
      : section.subRecords !== undefined && adapter !== undefined ? (
      <SubRecordChecklist
        key={`${rowKey}:${section.id}`}
        entity={entity}
        sub={section.subRecords}
        registry={registry}
        adapter={adapter}
        {...(refEntities !== undefined ? { entities: refEntities } : {})}
        {...(documents !== undefined ? { documents } : {})}
        {...(reloadKey !== undefined ? { reloadKey } : {})}
        {...(parent ?? base ? { parent: (parent ?? base) as DataRecord } : {})}
      />
    ) : (
      <Section key={`${rowKey}:${section.id}`} id={isBatch ? `${rowKey}:${section.id}` : section.id} {...(section.title !== undefined ? { title: section.title } : {})}>
        {sectionItems(section).map((item) => renderItem(item, rowIndex))}
      </Section>
    );

  // What the other side's value looks like, drawn by the field's own Display. A reference whose label
  // cannot be found (yet, or at all) names only the field, never a raw record id.
  const theirValue = (c: { readonly field: Field; readonly label: string; readonly theirs: FieldValue | undefined }): ReactNode => {
    const empty = c.theirs === undefined || c.theirs === null || c.theirs === "" || (Array.isArray(c.theirs) && c.theirs.length === 0);
    if (empty) return `${c.label} (now empty)`;
    if (c.field.type === "reference" && typeof c.theirs === "string" && references.display(c.field, c.theirs).status !== "found") return c.label;
    return <>{c.label} (now {renderDisplay(registry, c.field, c.theirs, references, formatting)})</>;
  };

  const formLevelBatchErrors = batchErrors.filter((e) => !/^\/rows\/\d+\//.test(e.path));

  return (
    <form onSubmit={onSubmit} noValidate data-yadad-form={view.id} data-yadad-repeat={isBatch ? "batch" : undefined}>
      {restored && (
        <div role="status">
          <Section id={`${view.id}-draft`} title={`Restored unsaved changes from ${new Date(restored.savedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`}>
            <>
              {restored.revisionChanged && <p>This form has changed since then. Check the restored values before saving.</p>}
              {restored.recordChanged && <p>The record changed elsewhere since then. Saving may report a conflict.</p>}
              {restored.droppedFields.length > 0 && <p>Some values belong to fields this form no longer has and were left out.</p>}
              <Button label="Discard" type="button" variant="secondary" disabled={saving} onPress={discard} />
            </>
          </Section>
        </div>
      )}
      {batchNotice !== undefined && <p role="status" data-yadad-batch-status={view.id}>{batchNotice.text}</p>}
      {rows.map((row, i) => (
        <div key={i} data-yadad-batch-row={isBatch ? i : undefined}>
          {view.sections.map((section) => renderSection(section, i, String(i)))}
          {isBatch && i > 0 && (
            <Button label="Remove row" type="button" variant="secondary" disabled={saving} onPress={() => { setRows((rs) => rs.filter((_, j) => j !== i)); setBatchErrors([]); }} />
          )}
        </div>
      ))}
      {isBatch && (
        <div data-yadad-batch-controls={view.id}>
          <Button label="+ another" type="button" variant="secondary" disabled={saving || rows.length >= BATCH_ROW_CAP} onPress={addRow} />
          <span data-yadad-batch-count={view.id} role="status">{rows.length} {rows.length === 1 ? "row" : "rows"}</span>
        </div>
      )}
      {loadedLatest !== null && (
        <div role="status" data-yadad-form-loaded-latest={view.id}>
          <p>Loaded the latest version. What you typed is kept.</p>
          {loadedLatest.clashes.length > 0 && (
            <p>
              Also changed by someone else:{" "}
              {loadedLatest.clashes.map((c, i) => (
                <span key={c.field.id}>
                  {i > 0 && ", "}
                  {theirValue(c)}
                </span>
              ))}
              . Saving replaces {loadedLatest.clashes.length === 1 ? "it" : "them"} with what you typed.
            </p>
          )}
        </div>
      )}
      {formErrors.length > 0 && <ErrorSummary errors={formErrors} />}
      {base && state.errors.some((e) => e.code === "conflict") && (
        <Button label="Load the latest version" type="button" variant="secondary" disabled={saving} onPress={() => void loadLatest()} />
      )}
      {formLevelBatchErrors.length > 0 && <ErrorSummary errors={formLevelBatchErrors} />}
      <Button label={isBatch ? "Add" : "Save"} type="submit" variant="primary" disabled={saving} />
    </form>
  );
}
