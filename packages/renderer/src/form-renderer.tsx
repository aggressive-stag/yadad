import { conditionFields, isParamRef, jsonPointer, sectionItems } from "@yadad/core";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, Field, FieldValue, FormItem, FormSection, FormView, ParamValue, ParamValues, RecordValues, ReferenceField, Registry, ResolvedViewer } from "@yadad/core";
import { applyFormRules, canEditField, canUpdate, draftBasis, draftWas, emptyFormState, evaluateFormRules, formEditPatch, restoreDraft, sameFieldValue, setFieldValue, setTypedValue, startingDraftId, startingValues, submitBatchCreate, submitEdit, submitForm, unseenChanges, withoutUnchanged, fieldWithUnit, viewerUnitKey } from "@yadad/runtime";
import type { DraftStore, FormState, ReadyParams, RestoredDraft, SubmitResult } from "@yadad/runtime";
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { DocumentSet } from "./document-set.js";
import { checkViewSetup } from "./setup.js";
import { rebaseHeld, useRecordWrites } from "./record-writes.js";
import { renderDisplay, renderInput } from "./fields.js";
import { isFormattedNumber, numberTextErrors } from "./number-entry.js";
import type { CommonInputProps, FieldFormatting } from "./fields.js";
import { useReferences } from "./references.js";
import { SubRecordChecklist } from "./sub-records.js";
import { UnseenNote } from "./unseen-note.js";
import { useViewerSetup } from "./viewer.js";
import { heldUnits, relabelledNumbers, stampTyped, useUnits, withTypedUnit, withUnits } from "./units.js";
import type { HeldUnit } from "./units.js";
import { sameContent, useContentStable } from "./use-stable.js";
import { useIncrements, withoutIncrementParams } from "./increment.js";
import { ParamsGate, useParamScope } from "./params.js";
import { followsClock, useClock } from "./relative.js";
import { useStartFrom } from "./start-from.js";
import { RecordForms } from "./record-form.js";
import type { LoadedRecord } from "./record-form.js";

/** A second press on Save this soon after the first, with nothing changed between, is the same press. */
const DOUBLE_PRESS_MS = 500;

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
   * Card 121: the host offers a Cancel of its own. When this is passed the form
   * draws a Cancel button beside Save: pressing it clears the draft this form is
   * about (only the values this form owns, so a second form of the same view on
   * the page keeps what was typed there), empties the form, and calls this. A
   * batch composer's queued rows are emptied too. Cancel never saves, and a form
   * with no changes still reports. What Cancel does to a *saved* record: nothing
   * — it discards unsaved input only; the record stays as it is.
   */
  readonly onCancel?: () => void;
  /**
   * The values of the view's `params` (RFC 0013 item 1), by id. The view reads the ids it declares and ignores
   * the rest, so one object can serve a whole page. While a required one is missing the view shows
   * "<label>: nothing chosen yet." and sends no query.
   * What was typed stays when a value changes or goes missing. When a value that starts a field the person
   * may not see (`initial`) changes, what was typed is set aside under the old value and returns with it.
   */
  readonly params?: ParamValues;
  /**
   * The moment the relative values of `initial` are counted from, read when the form opens and after each
   * save. Default: the current time then.
   */
  readonly now?: Date;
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
   * The document set, used to find the viewer document (without a `viewer`,
   * the form uses that document's defaults; a form that reads a viewer fact
   * and has neither shows an error) and the table view a `startFrom` names.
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
  /** Change this to reload the sub-record rows and what `startFrom` copies, alongside the renderer's own reloads. */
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
  // RFC 0013 item 4: the record a param names is read and edited. A `record` the host gives wins.
  const named = props.record === undefined ? props.view.record?.param : undefined;
  const given = named === undefined ? undefined : params?.[named];
  const view = useGatingView(props.view, props.record !== undefined, given !== undefined && given !== "", props.documents);
  const increments = useIncrements(props.view, props.entity, params);
  const { resolved, derived, pass } = useParamScope(view, params);
  return (
    <ParamsGate resolved={resolved} derived={derived}>
      {(ready) => {
        const body = { ...props, ready, derived, pass, increments };
        return named === undefined ? <FormBody {...body} /> : <NamedRecordForm {...body} named={named} />;
      }}
    </ParamsGate>
  );
}

type BodyProps = Omit<FormRendererProps, "params"> & { readonly ready: ReadyParams; readonly derived: ReadonlySet<string>; readonly pass: ParamValues | undefined; readonly increments: ReadonlyMap<string, number>; readonly loaded?: LoadedRecord };

/** A form whose view names its record with a param: one `FormBody` per record, each with its own input. */
function NamedRecordForm({ named, ...props }: BodyProps & { readonly named: string }): ReactNode {
  const { view, entity, ready, pass } = props;
  const param = view.params?.find((p) => p.id === named);
  const adapter = props.dataSources.get(view.dataSource);
  // RFC 0013 item 8: another unit of the viewer means other numbers, so the record is read again.
  const { viewer } = useViewerSetup(props.viewer, view, props.documents);
  const unitKey = viewerUnitKey(entity, viewer);
  // Without these there is nothing to read, and an empty form here would create a record.
  if (param === undefined) {
    const { ErrorSummary } = props.registry.layout;
    return <ErrorSummary errors={[{ path: "/record/param", code: "unknown-reference", message: `Form "${view.id}" edits the record param "${named}" names, but declares no such param.`, hint: "Declare it in \"params\"." }]} />;
  }
  if (adapter === undefined || view.entity !== entity.id) return <FormBody {...props} />;
  const value = ready.values.get(named);
  // The create form of the same view is about no record.
  const without = <T,>(entries: Iterable<readonly [string, T]>): [string, T][] => [...entries].filter(([id]) => id !== named) as [string, T][];
  const creating: ReadyParams = { status: "ready", values: new Map(without(ready.values)), unset: ready.unset };
  return (
    <RecordForms
      entity={entity}
      viewId={view.id}
      registry={props.registry}
      adapter={adapter}
      recordId={value === undefined ? undefined : String(value)}
      label={param.label}
      drafts={props.drafts?.store}
      reloadKey={unitKey === "" ? props.reloadKey : `${unitKey}${String(props.reloadKey)}`}
      renderForm={(record, loaded) =>
        record === undefined ? (
          <FormBody {...props} ready={creating} pass={pass === undefined ? undefined : Object.fromEntries(without(Object.entries(pass)))} loaded={loaded} />
        ) : (
          <FormBody {...props} record={record} loaded={loaded} />
        )
      }
    />
  );
}

/**
 * Starting values are for new records, so editing one waits for no param that only they read. Nor, with a
 * record from the host, for the param that would have named one (`record`).
 */
function useGatingView(full: FormView, handed: boolean, named: boolean, documents: DocumentSet | undefined): FormView {
  return useMemo(() => {
    // RFC 0013 item 17: a param that only sizes a button press is read apart.
    const view = withoutIncrementParams(full, documents);
    const from = view.startFrom === undefined ? undefined : documents?.views.get(view.startFrom.view);
    const editing = handed || named;
    const read = new Set([...(handed && view.record !== undefined ? [view.record.param] : []), ...(view.initial ?? []).flatMap((e) => (isParamRef(e.value) ? [e.value.param] : [])), ...(from?.kind === "table" ? (from.params ?? []).map((p) => p.id) : [])]);
    if (!editing || read.size === 0 || view.params === undefined) return view;
    return { ...view, params: view.params.map((p) => (read.has(p.id) && p.default === undefined ? { ...p, optional: true } : p)) };
  }, [full, handed, named, documents]);
}

/** What typed values were typed over (`was`, by field; a field missing from it is not known), and the version a restored draft was typed on. */
interface Over {
  readonly was: RecordValues;
  readonly version?: string;
}

const NOTHING_OVER: Over = { was: {} };

type Restored = RestoredDraft & { readonly over: Over };

/** A field with what the record holds in it, to name beside what was typed. */
interface Theirs {
  readonly field: Field;
  readonly label: string;
  readonly theirs: FieldValue | undefined;
}

function shownTheirs(entity: EntityDocument, typed: RecordValues, record: DataRecord | undefined): readonly Theirs[] {
  return entity.fields.filter((f) => f.id in typed).map((field) => ({ field, label: field.label, theirs: record?.values[field.id] }));
}

/** Every field of a record the person has now been shown. */
function allValues(entity: EntityDocument, record: DataRecord): RecordValues {
  return Object.fromEntries(entity.fields.map((f) => [f.id, record.values[f.id] ?? null]));
}

/** What a create form holds for one set of values it is about: kept while another one is being filled in. */
interface SetAside {
  state: FormState;
  rows: readonly FormState[];
  restored: RestoredDraft | null;
  /** The draft store holds it too, and is then the one to believe: another form may have saved or cleared it. */
  inStore: boolean;
}

/** The labels of the params that decide where typed input is set aside, for the note that says so. */
function aboutLabels(view: FormView): string {
  const always = new Set(view.sections.flatMap(sectionItems).filter((i) => i.visibleWhen === undefined).map((i) => i.field));
  const ids = new Set((view.initial ?? []).flatMap((e) => (isParamRef(e.value) && !always.has(e.field) ? [e.value.param] : [])));
  return (view.params ?? []).filter((p) => ids.has(p.id)).map((p) => p.label).join(", ");
}

function FormBody({ entity: entityProp, view: viewProp, registry, dataSources: dataSourcesProp, entities: entitiesProp, onSaved, onCancel, drafts, viewer: viewerProp, documents: documentsProp, formatting, parent, reloadKey, initialRows, record: recordProp, now, ready, derived, pass, increments, loaded }: BodyProps): ReactNode {
  const entity = useContentStable(entityProp);
  const view = useContentStable(viewProp);
  const dataSources = useContentStable(dataSourcesProp);
  const entities = useContentStable(entitiesProp);
  const documents = useContentStable(documentsProp);
  const record = useContentStable(recordProp);
  const formId = useId();
  const { viewer, error: viewerError } = useViewerSetup(viewerProp, view, documents);
  // RFC 0013 item 8: which unit each number is in.
  const units = useUnits(entity, viewer);
  // A save that was refused because a typed number's unit is no longer the one it was typed under.
  const [unitRefused, setUnitRefused] = useState(false);
  // RFC 0013 item 9: a rule that follows the day is looked at again at midnight and when the page is shown.
  useClock(followsClock(view), formatting?.timeZone, undefined);
  const store = drafts?.store;
  const zone = formatting?.timeZone;
  // RFC 0013 item 3: what a new record starts with. Relative values are counted from when the form opened or
  // last saved, and a relative param default is held from then too: midnight changes nothing under the person.
  const [openedAt, setOpenedAt] = useState(() => now ?? new Date());
  const held = useRef(new Map<string, ParamValue>());
  const paramValues = new Map(ready.values);
  for (const [id, value] of ready.values) {
    if (!derived.has(id)) held.current.delete(id);
    else {
      if (!held.current.has(id)) held.current.set(id, value);
      paramValues.set(id, held.current.get(id)!);
    }
  }
  const fromInitial = useContentStable<RecordValues>(
    recordProp === undefined ? startingValues(entity, view, { status: "ready", values: paramValues, unset: ready.unset }, { now: openedAt, timeZone: zone, viewer }) : {},
  );
  const draftId = startingDraftId(view, fromInitial, derived);

  // The stored draft values this form wrote or restored, by draft id: it clears no draft but its own, so a
  // second form of the same view on the page can not lose what was typed here.
  const owned = useRef(new Map<string, ReadonlyMap<string, string>>());
  const own = (id: string | undefined, values: RecordValues): void => void owned.current.set(id ?? "", new Map(Object.entries(values).map(([f, v]) => [f, JSON.stringify(v)])));
  // A record this form read itself may have a second form on the page (RFC 0013 item 4). Each then keeps
  // its own fields in the one draft, and takes out only what it put there.
  const shares = loaded !== undefined && recordProp !== undefined;
  /** The stored values that are not this form's own. */
  const others = (id: string | undefined, stored: RecordValues): RecordValues => {
    const mine = owned.current.get(id ?? "");
    return Object.fromEntries(Object.entries(stored).filter(([f, v]) => mine?.get(f) !== JSON.stringify(v)));
  };
  const clearDraft = (id: string | undefined): void => {
    const stored = store?.load(view.id, id);
    if (!stored) return;
    const left = others(id, stored.values);
    if (Object.keys(left).length === 0) store?.clear(view.id, id);
    else if (shares) store?.save(view.id, id, { ...stored, values: left });
  };
  /** The stored draft fitted to what the form is on now, without values nobody changed. */
  const restore = (id: string | undefined, rec: DataRecord | undefined): Restored | null => {
    const draft = store?.load(view.id, id);
    if (!draft) return null;
    const next = restoreDraft(entity, draft, rec?.version);
    if (!next) return null;
    let values = next.values;
    if (rec === undefined) {
      // A value typed into a field that has since left the form must not take a hidden starting value's place.
      const onForm = new Set(view.sections.flatMap(sectionItems).map((i) => i.field));
      const replaced = new Set((view.initial ?? []).map((e) => e.field).filter((f) => !onForm.has(f)));
      values = Object.fromEntries(Object.entries(values).filter(([f]) => !replaced.has(f)));
    } else {
      // What the record already holds replaces nothing: put back, or set to the same by someone else.
      values = withoutUnchanged(entity, values, rec.values, zone);
    }
    const over: Over = rec === undefined ? NOTHING_OVER : { was: draftWas(draft, values, rec), ...(draft.recordVersion !== undefined ? { version: draft.recordVersion } : {}) };
    if (Object.keys(values).length !== Object.keys(next.values).length) {
      if (Object.keys(values).length === 0) {
        store?.clear(view.id, id);
        return null;
      }
      store?.save(view.id, id, { ...draft, values, ...(draft.was !== undefined ? { was: Object.fromEntries(Object.entries(draft.was).filter(([f]) => f in values)) } : {}) });
    }
    own(id, store?.load(view.id, id)?.values ?? {});
    return { ...next, values, over, invalidFields: next.invalidFields.filter((e) => e.path.slice(1) in values) };
  };
  const fromDraft = (draft: RestoredDraft | null): FormState => (draft ? { values: draft.values, errors: numberTextErrors(entity.fields, draft.values, draft.invalidFields, formatting?.locale), ...(draft.units === undefined ? {} : { units: draft.units }) } : emptyFormState);

  const [initial] = useState(() => restore(recordProp === undefined ? draftId : record?.id, record));
  // The record being edited, as of the last load or save: its version is the next save's baseVersion.
  const [base, setBase] = useState(record);
  const [seenRecord, setSeenRecord] = useState(record);
  const [restored, setRestored] = useState<RestoredDraft | null>(initial);
  const [state, setState] = useState<FormState>(() => fromDraft(initial));
  // What the typed values were typed over: a value the person has not seen is not replaced (card 110u).
  const [over, setOver] = useState<Over>(initial?.over ?? NOTHING_OVER);
  const [saving, setSaving] = useState(false);
  /** A later read brought a change to a field the person has typed in: the form keeps the version it held. */
  const [stale, setStale] = useState(false);
  // Nothing typed is left to protect: the form takes what was read.
  if (stale && seenRecord !== undefined && Object.keys(state.values).length === 0) {
    setBase(seenRecord);
    setStale(false);
  }

  // After "Load the latest version": which typed fields the other change touched too, to say so beside the form.
  const [loadedLatest, setLoadedLatest] = useState<{ readonly clashes: readonly (Theirs & { readonly unsure: boolean })[] } | null>(null);
  // Only input typed in this session is written back, so restoring alone never touches the stored draft.
  const typed = useRef(false);
  // When the person last typed. A draft carries this time, never the time an effect happened to rerun.
  const typedAt = useRef(0);

  // The batch composer (RFC 0009 item 4): `repeat: "batch"` renders the field
  // set once per queued row and the submit writes all rows through one atomic
  // `batch create`. Drafts do not apply — the DraftStore bag holds one
  // record's values, and a composer is quick-add, not an edit in progress.
  const isBatch = view.repeat === "batch";
  const emptyRows = (): readonly FormState[] => Array.from({ length: isBatch ? clampRows(initialRows) : 1 }, () => emptyFormState);
  const [rows, setRows] = useState<readonly FormState[]>(emptyRows);
  const [batchNotice, setBatchNotice] = useState<{ readonly seq: number; readonly text: string } | undefined>(undefined);
  const [batchErrors, setBatchErrors] = useState<readonly DocumentError[]>([]);

  // What a create form is about (RFC 0013 item 3): another value of a param that starts a field the person
  // may not see makes it another form. What was typed is set aside and returns with the old value.
  const [aboutId, setAboutId] = useState(draftId);
  const movedOn = useRef(false);
  const stash = useRef(new Map<string, SetAside>());

  if (record !== seenRecord && shares && record !== undefined && base !== undefined && record.id === base.id) {
    // The record was read again (RFC 0013 item 4). What was typed stays.
    setSeenRecord(record);
    // Read again because the viewer's unit changed: the same version with other numbers is nobody's change.
    const converted = (id: string): boolean => record.version === base.version && !units.current(base) && entity.fields.some((f) => f.id === id && f.type === "number" && f.unitFrom?.fact !== undefined);
    const unseen = Object.keys(state.values).some((id) => !converted(id) && !sameContent(base.values[id], record.values[id]) && !sameContent(state.values[id], record.values[id]));
    if (unseen) {
      // Not shown to the person yet, so a save must not replace it: keep the version, take what may be written.
      const { can: _can, ...rest } = base;
      setBase({ ...rest, ...(record.can === undefined ? {} : { can: record.can }) });
    } else {
      setBase(record);
      setState((s) => ({ ...s, values: withoutUnchanged(entity, s.values, record.values, zone) }));
    }
    setStale(unseen);
  } else if (record !== seenRecord) {
    // The host handed over another record (or a newer version of this one): start from it.
    setSeenRecord(record);
    setBase(record);
    setAboutId(draftId);
    typed.current = false; // nothing typed into this record yet, so its stored draft is not ours to clear
    const next = record !== undefined && record.id === seenRecord?.id ? null : restore(record ? record.id : draftId, record);
    setRestored(next);
    setLoadedLatest(null);
    setState(fromDraft(next));
    setOver(next?.over ?? NOTHING_OVER);
  } else if (record === undefined && draftId !== aboutId) {
    const from = aboutId ?? "";
    const typedHere = isBatch ? rows.some((r) => Object.keys(r.values).length > 0) : Object.keys(state.values).length > 0;
    if (typedHere) stash.current.set(from, { state, rows, restored, inStore: false });
    else stash.current.delete(from);
    const kept = stash.current.get(draftId ?? "");
    stash.current.delete(draftId ?? "");
    const stored = isBatch ? null : restore(draftId, undefined);
    const useKept = kept !== undefined && (!kept.inStore || sameContent(stored?.values, kept.state.values));
    setState(useKept ? kept.state : fromDraft(stored));
    setRestored(useKept ? kept.restored : stored);
    setRows(useKept ? kept.rows : emptyRows());
    setBatchErrors([]);
    typed.current = false;
    movedOn.current = true;
    setAboutId(draftId);
  }
  // What `startFrom` copies sits under the values of `initial`, which win for a field both name.
  const inputIdOf = (row: number, field: string): string => (isBatch ? `${formId}-row${row}-${field}` : `${formId}-${field}`);
  const copy = useStartFrom({
    entity,
    view,
    documents,
    dataSources,
    params: useContentStable<ParamValues | undefined>(view.startFrom === undefined ? undefined : { ...pass, ...Object.fromEntries(paramValues) }),
    viewer,
    timeZone: zone,
    now,
    reloadKey,
    creating: recordProp === undefined,
    units,
    rows: rows.length,
    inputId: inputIdOf,
    typed: (row, field) => field in ((isBatch ? rows[row]?.values : state.values) ?? {}),
  });
  const onForm = new Set(view.sections.flatMap(sectionItems).map((i) => i.field));
  /** True when this form's new record has no unit field the person can see or set, and nothing fills it. */
  const unitUnknown = (field: Field, values: RecordValues): boolean => {
    const source = field.type === "number" ? field.unitFrom?.field : undefined;
    if (source === undefined) return false;
    const value = values[source];
    if (value !== undefined && value !== null && value !== "") return false;
    return !onForm.has(source) || evaluateFormRules(view, values, viewer, formatting?.timeZone).hidden.has(source);
  };
  const startingFor = (row: number): RecordValues => {
    if (view.startFrom === undefined) return fromInitial;
    const copied = copy.values(row);
    const all = { ...copied, ...fromInitial, ...(isBatch ? rows[row]?.values : state.values) };
    // A number is copied only into the unit it was in (RFC 0013 item 8).
    const foreign = entity.fields.filter((f) => f.type === "number" && f.unitFrom !== undefined && f.id in copied && (unitUnknown(f, all) || units.of(f, all) !== copy.unit(row, f.id))).map((f) => f.id);
    return { ...(foreign.length === 0 ? copied : Object.fromEntries(Object.entries(copied).filter(([f]) => !foreign.includes(f)))), ...fromInitial };
  };
  const starting = useContentStable(startingFor(0));
  // What the server withholds (`can`) is shown and not editable, and nothing typed for it is sent.
  const locked = (field: string): boolean => base !== undefined && !canEditField(base, field);
  const sendable: RecordValues = Object.fromEntries(Object.entries(state.values).filter(([f]) => !locked(f)));
  // What the form shows: the record's or the starting values under what the person changed.
  const current = base ? { ...base.values, ...sendable } : { ...starting, ...state.values };

  /** The unit a number is shown in among `values`, of which the person typed `typedValues`. */
  const unitNow = (field: Field, values: RecordValues, typedValues: RecordValues): string | undefined => {
    if (field.type !== "number") return undefined;
    if (base === undefined) return unitUnknown(field, values) ? undefined : units.of(field, values);
    const loadedValue = !(field.id in typedValues) && base.values[field.id] !== undefined && base.values[field.id] !== null;
    // A stored number that arrived under another unit of the viewer keeps no label until it arrives again.
    return loadedValue && field.unitFrom?.fact !== undefined && !units.current(base) ? undefined : units.of(field, values);
  };
  /** The typed numbers of a row that may not be saved as they are. */
  const heldIn = (row: number): HeldUnit[] => {
    const typedState = isBatch ? rows[row] : state;
    if (typedState === undefined) return [];
    const values = isBatch ? { ...startingFor(row), ...typedState.values } : current;
    const hidden = evaluateFormRules(view, values, viewer, formatting?.timeZone).hidden;
    return heldUnits(entity.fields, typedState.values, typedState.units, (f) => unitNow(f, values, typedState.values), formatting?.locale).filter((h) => !hidden.has(h.field.id) && !locked(h.field.id));
  };
  // The key this form's draft is kept under, and, after an await, what the form is on by then.
  const subject = base ? base.id : aboutId;
  const latest = useRef({ subject, state });
  latest.current = { subject, state };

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
    const recordId = subject;
    const write = (): void => {
      // Store what the form would save, so hidden clearWhenHidden values are not kept.
      let values = state.values;
      if (!base) {
        const effective = applyFormRules(entity, view, { ...starting, ...values }, viewer, zone).values;
        values = Object.fromEntries(Object.entries(values).filter(([f]) => f in effective));
      }
      if (Object.keys(values).length === 0) clearDraft(recordId);
      else {
        const stored = shares ? store.load(view.id, recordId) : null;
        const kept = shares ? others(recordId, stored?.values ?? {}) : {};
        const merged = { ...kept, ...values };
        const typedIn = Object.fromEntries(Object.entries({ ...(stored?.units ?? {}), ...state.units }).filter(([f]) => f in values || f in kept));
        const was = base && { ...(stored ? draftWas(stored, kept, base) : {}), ...Object.fromEntries(Object.entries(over.was).filter(([f]) => f in values)) };
        store.save(view.id, recordId, { values: merged, entityRevision: entity.revision, savedAt, ...(base && was ? draftBasis(entity, merged, was, base, [over.version, stored?.recordVersion], zone) : {}), ...(Object.keys(typedIn).length > 0 ? { units: typedIn } : {}) });
        own(recordId, values);
      }
    };
    pendingWrite.current = write;
    const timer = setTimeout(flushPending, debounceMs);
    return () => clearTimeout(timer);
  }, [store, debounceMs, entity, view, state.values, state.units, starting, viewer, isBatch, base, over, subject, flushPending]);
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
  }, [seenRecord, aboutId, flushPending]);
  // After the flush above: what the store took needs no second copy to be believed.
  useEffect(() => {
    if (!store || isBatch) return;
    for (const [id, entry] of stash.current) entry.inStore ||= sameContent(store.load(view.id, id || undefined)?.values, entry.state.values);
  }, [aboutId]);

  // With `startFrom` the next save is one press away, so focus goes back to what was pressed: a browser drops
  // it when the button is disabled for the write.
  const pressedOn = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const target = pressedOn.current;
    if (saving || target === null) return;
    pressedOn.current = null;
    if (target.isConnected && (document.activeElement === null || document.activeElement === document.body)) target.focus();
  }, [saving]);

  // Sub-record sections that hold typed input, by section id.
  const [subHeld, setSubHeld] = useState<ReadonlySet<string>>(new Set());
  const holds = saving || subHeld.size > 0 || Object.keys(state.values).length > 0 || rows.some((r) => Object.keys(r.values).length > 0);
  useEffect(() => loaded?.onHeld(holds), [holds]);

  const adapter = dataSources.get(view.dataSource);
  // A write to the record being edited, made elsewhere on this data source, moves the form on to the version it
  // answered (card 110o), never past a typed field that came back different.
  const writes = useRecordWrites(adapter, (write) => setBase((b) => (b === undefined ? b : rebaseHeld(entity.id, b, write, state.values))));
  const refEntities = entities ?? documents?.entities;
  const shownRefs = view.sections.flatMap((s) => sectionItems(s).flatMap((i) => entity.fields.filter((f): f is ReferenceField => f.type === "reference" && f.id === i.field)));
  // The other side's values of clashing reference fields need their labels too.
  // The record as last read, for naming what someone else's change left in a field not loaded yet.
  const theirRecord = seenRecord !== undefined && seenRecord.id === base?.id ? seenRecord : base;
  const clashWants = [...(loadedLatest?.clashes ?? []), ...(base === undefined ? [] : shownTheirs(entity, state.values, theirRecord))].flatMap((c) => (c.field.type === "reference" && typeof c.theirs === "string" && c.theirs !== "" ? [{ field: c.field, id: c.theirs }] : []));
  const wants = [...clashWants, ...(isBatch ? rows.map((r, i) => ({ ...startingFor(i), ...r.values })) : [current]).flatMap((values) =>
    shownRefs.flatMap((field) => {
      const value = values[field.id];
      return typeof value === "string" && value !== "" ? [{ field, id: value }] : [];
    }),
  )];
  const references = useReferences(adapter, entities, shownRefs, wants);
  // A copied reference to a record that is not there (or not for this viewer) is not copied after all.
  const goneRefs = view.startFrom === undefined ? [] : shownRefs.filter((f) => typeof starting[f.id] === "string" && references.display(f, starting[f.id] as string).status === "missing").map((f) => f.id);
  const goneKey = goneRefs.join();
  useEffect(() => {
    for (const id of goneRefs) copy.forget(id);
  }, [goneKey]);
  useEffect(() => {
    if (!movedOn.current) return;
    movedOn.current = false;
    copy.reset();
  }, [aboutId]);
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
  refs.push(...(view.initial ?? []).map((e, i) => ({ field: e.field, path: ["initial", i, "field"] })));
  const batchEdit: DocumentError[] = isBatch && base ? [{ path: "/repeat", code: "invalid-value", message: `Form "${view.id}" is a batch composer, which only creates records, but it was given a record to edit.`, hint: "Edit a record in a form without \"repeat\"." }] : [];
  const setupErrors = [...copy.errors, ...checkViewSetup(entity, view, adapter, refs), ...batchEdit, ...(viewerError ? [viewerError] : [])];
  const { FieldFrame, Section, Button, ErrorSummary } = registry.layout;
  if (setupErrors.length > 0) return <ErrorSummary errors={setupErrors} />;

  const rules = evaluateFormRules(view, current, viewer, formatting?.timeZone);
  const gone = loaded?.gone;
  const itemFields = view.sections.flatMap((s) => sectionItems(s).map((i) => i.field));
  const canSave = gone === undefined && (base === undefined || (canUpdate(base) && (itemFields.length === 0 || itemFields.some((f) => !locked(f)))));
  // Typed values whose save would replace something not shown yet (a restored draft, card 110u): only those
  // the save would send count.
  const sends = base && canSave ? formEditPatch(entity, view, base, sendable, viewer, zone).patch : {};
  const unseen = base ? shownTheirs(entity, Object.fromEntries(unseenChanges(entity, sendable, over.was, base.values, zone).filter((f) => f in sends).map((f) => [f, sendable[f]!])), theirRecord) : [];
  // Errors for fields not on screen (hidden or not in this view) go in the summary.
  const shown = new Set(view.sections.flatMap((s) => sectionItems(s).map((i) => i.field)).filter((id) => !rules.hidden.has(id)));
  /** An error on a field the person can not see, about a value the form itself started it with: say whose it is. */
  const startError = (error: DocumentError): DocumentError => {
    const field = entity.fields.find((f) => error.path === jsonPointer([f.id]));
    if (!field || !(field.id in starting)) return error;
    const quoted = `"${field.label}" `;
    const rule = error.message.startsWith(quoted) ? error.message.slice(quoted.length) : error.message;
    return { ...error, message: `${quoted}was set when this form opened and is not on it: ${rule.replace(/\.$/, "")}.`, hint: "Nothing was saved. Check what this page was opened with." };
  };
  const formErrors = state.errors
    .filter((e) => !entity.fields.some((f) => shown.has(f.id) && e.path === jsonPointer([f.id])))
    .map((e) => (base ? offFormError(entity, e) : startError(e)));

  /** What a new record is made of: the starting values under what was typed, the view's rules applied, no empties. */
  const created = (typedValues: RecordValues, row = 0): { readonly entity: EntityDocument; readonly values: RecordValues } => {
    const started = startingFor(row);
    const all = { ...started, ...typedValues };
    const effective = applyFormRules(entity, view, all, viewer, zone);
    // A copied value in a field the rules hide was never seen, so it is not sent.
    const unseen = view.startFrom === undefined ? undefined : evaluateFormRules(view, all, viewer, zone).hidden;
    return { entity: effective.entity, values: Object.fromEntries(Object.entries(effective.values).filter(([f, v]) => v !== null && !(unseen?.has(f) && !(f in typedValues) && !(f in fromInitial)))) };
  };
  /** After a save the next record starts from the starting values again, as they are now. */
  const startOver = (): void => {
    held.current.clear();
    setOpenedAt(now ?? new Date());
  };
  const notSaved = (errors: readonly DocumentError[]): DocumentError => ({
    path: "",
    code: errors[0]?.code ?? "invalid-value",
    message: `What you added before was not saved: ${errors.map((e) => e.message).join(" ")}`,
    hint: "What you typed is kept, and comes back with the values it was typed under.",
  });

  async function save(): Promise<void> {
    if (!adapter || saving) return;
    setSaving(true);
    const sentFor = subject;
    const sent = sendable;
    const sentSave = copy.send();
    let result: SubmitResult;
    if (base) {
      const edit = formEditPatch(entity, view, base, sent, viewer, formatting?.timeZone);
      const flight = writes.start(entity.id, base);
      result = await submitEdit(edit.entity, base, Object.fromEntries(Object.entries(edit.patch).filter(([f]) => !locked(f))), adapter);
      // Other views of this data source take the saved record at once (card 110o).
      if (result.ok) flight.answered(result.record);
      else flight.failed();
    } else {
      const effective = created(state.values);
      result = await submitForm(effective.entity, effective.values, adapter);
    }
    setSaving(false);
    if (!result.ok) result = { ok: false, errors: numberTextErrors(entity.fields, sent, result.errors, formatting?.locale) };
    if (!base && latest.current.subject !== sentFor) {
      // The form moved on to other values while the write was out: what it says belongs to the old ones.
      const entry = stash.current.get(sentFor ?? "");
      if (result.ok) {
        stash.current.delete(sentFor ?? "");
        clearDraft(sentFor);
        onSaved?.(result.record);
      } else {
        if (entry) {
          entry.state = { ...entry.state, errors: result.errors };
          entry.inStore = false;
        }
        const note = notSaved(result.errors);
        setState((s) => ({ ...s, errors: [note] }));
      }
      return;
    }
    if (result.ok) {
      // What was typed while the write was out is not in it, and stays.
      const left = Object.fromEntries(Object.entries(latest.current.state.values).filter(([f, v]) => !(f in sent && sameContent(sent[f], v))));
      if (Object.keys(left).length === 0) {
        typed.current = false;
        pendingWrite.current = null;
        clearDraft(sentFor);
        // Also while the form is hidden, when its effects are stopped.
        loaded?.onHeld(false);
      }
      setStale(false);
      setRestored(null);
      setState((s) => ({ values: left, errors: [], ...(s.units === undefined ? {} : { units: s.units }) }));
      if (base) {
        setBase(result.record);
        setOver({ was: allValues(entity, result.record) });
      } else {
        startOver();
        copy.saved(result.record, sentSave);
      }
      setLoadedLatest(null);
      onSaved?.(result.record);
    } else {
      setState((s) => ({ ...s, errors: result.errors }));
      loaded?.onNotSaved(result.errors);
      // It may be gone, or closed to this viewer, since it was read.
      if (result.errors.some((e) => e.code === "not-found" || e.code === "forbidden")) loaded?.recheck();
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
      loaded?.recheck();
      return;
    }
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    // Changed since the person saw it: by this read, or (a restored draft) since it was typed over.
    const before = unseenChanges(entity, state.values, over.was, latest.values, zone);
    const clashes = shownTheirs(entity, state.values, latest)
      .filter(({ field: { id } }) => !same(state.values[id], latest.values[id]) && (!same(base.values[id], latest.values[id]) || before.includes(id)))
      .map((c) => ({ ...c, unsure: !(c.field.id in over.was) && same(base.values[c.field.id], latest.values[c.field.id]) }));
    setOver({ was: allValues(entity, latest) });
    setBase(latest);
    setState((s) => ({ ...s, errors: [] }));
    setStale(false);
    setLoadedLatest({ clashes });
  }

  /** One atomic flush of the composer (RFC 0009 item 4): N validated rows, one `batch create`. */
  async function saveBatch(): Promise<void> {
    if (!adapter || saving) return;
    setSaving(true);
    const sentFor = subject;
    const sentSave = copy.send();
    const effective = rows.map((row, i) => created(row.values, i).values);
    const result = await submitBatchCreate(entity, effective, adapter);
    setSaving(false);
    const moved = latest.current.subject !== sentFor;
    if (moved) {
      const entry = stash.current.get(sentFor ?? "");
      if (result.ok) {
        stash.current.delete(sentFor ?? "");
        for (const record of result.records) onSaved?.(record);
      } else {
        if (entry) entry.inStore = false;
        setBatchErrors([notSaved(result.errors)]);
      }
    } else if (result.ok) {
      const count = result.records.length;
      setRows([emptyFormState]);
      startOver();
      // The new row is one nobody has touched; the last row saved is the last record.
      sentSave.during.clear();
      const last = result.records.at(-1);
      if (last) copy.saved(last, sentSave);
      setBatchErrors([]);
      setBatchNotice((n) => ({ seq: (n?.seq ?? 0) + 1, text: `Added ${count} ${count === 1 ? entity.id : `${entity.id}s`}.` }));
      for (const record of result.records) onSaved?.(record);
    } else {
      setBatchErrors(result.errors.map((error) => {
        const row = /^\/rows\/(\d+)\//.exec(error.path);
        return row ? numberTextErrors(entity.fields, rows[Number(row[1])]?.values ?? {}, [error], formatting?.locale, ["rows", row[1]!])[0]! : error;
      }));
    }
  }

  const discard = (): void => {
    typed.current = false;
    pendingWrite.current = null;
    clearDraft(subject);
    setRestored(null);
    setStale(false);
    setState(emptyFormState);
    setOver(NOTHING_OVER);
    copy.reset();
  };

  // Card 121: Cancel is the host's way out. It discards exactly what Discard
  // discards — this form's own draft and typed values, the composer's queued
  // rows — and then tells the host, which decides what "out" means (leave the
  // page, close the panel). It never saves, changed or not.
  const cancel = (): void => {
    discard();
    if (isBatch) {
      setRows(emptyRows());
      setBatchErrors([]);
      setBatchNotice(undefined);
    }
    onCancel?.();
  };

  // With `startFrom` the next form is filled in already, so a double press would save the same record twice.
  const pressedAt = useRef<number | null>(null);
  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving || !canSave) return;
    if (unseen.length > 0) {
      setState((s) => ({ ...s, errors: [{ path: "", code: "conflict", message: "Nothing was saved.", hint: "Load the latest version first, then save." }] }));
      return;
    }
    const at = Date.now();
    if (view.startFrom !== undefined && !base && pressedAt.current !== null && at - pressedAt.current < DOUBLE_PRESS_MS) return;
    pressedAt.current = at;
    const held = rows.some((_, i) => heldIn(i).length > 0);
    setUnitRefused(held);
    if (held) return;
    const active = document.activeElement;
    if (view.startFrom !== undefined && active instanceof HTMLElement && event.currentTarget.contains(active)) pressedOn.current = active;
    if (isBatch) void saveBatch();
    else void save();
  };

  const addRow = (): void => setRows((rs) => (rs.length >= BATCH_ROW_CAP ? rs : [...rs, emptyFormState]));

  /** One field of one row: the row supplies values, errors and the write-back. */
  const renderItem = (item: FormItem, rowIndex: number): ReactNode => {
    const rowStarting = startingFor(rowIndex);
    const rowValues = isBatch ? { ...rowStarting, ...rows[rowIndex]?.values } : current;
    const rowRules = isBatch ? evaluateFormRules(view, rowValues, viewer, formatting?.timeZone) : rules;
    const field = entity.fields.find((f) => f.id === item.field);
    if (!field || rowRules.hidden.has(field.id)) return null; // unknown fields are reported by checkViewSetup
    const inputId = inputIdOf(rowIndex, field.id);
    if (base !== undefined && locked(field.id)) {
      return (
        <FieldFrame key={field.id} inputId={inputId} errorId={`${inputId}-errors`} label={item.label ?? field.label} required={field.required === true || rowRules.required.has(field.id)} errors={[]}>
          <output id={inputId}>{renderDisplay(registry, units.field(field, base), base.values[field.id], references, formatting)}</output>
        </FieldFrame>
      );
    }
    const errorId = `${inputId}-errors`;
    const rowErrorPrefix = isBatch ? `/rows/${rowIndex}` : "";
    const errors = (isBatch ? batchErrors : state.errors)
      .filter((e) => e.path.startsWith(rowErrorPrefix))
      .map((e) => ({ ...e, path: e.path.slice(rowErrorPrefix.length) }))
      .filter((e) => e.path === jsonPointer([field.id]));
    const held = heldIn(rowIndex).find((h) => h.field.id === field.id);
    if (held !== undefined) errors.push(held.error);
    const typedValues = (isBatch ? rows[rowIndex]?.values : sendable) ?? {};
    const common: CommonInputProps = {
      inputId,
      invalid: errors.length > 0,
      ...(errors.length > 0 ? { describedBy: errorId } : {}),
    };
    const onChange = (value: FieldValue | undefined) => {
      typed.current = true;
      typedAt.current = Date.now();
      pressedAt.current = null;
      // A field not typed in yet, or typed to what the record holds, is typed over what is in front of the person.
      if (base && (!(field.id in state.values) || sameFieldValue(field, state.values[field.id], base.values[field.id], zone))) {
        setOver((o) => ({ ...o, was: { ...o.was, [field.id]: base.values[field.id] ?? null } }));
      }
      copy.touch(rowIndex, field.id);
      // Over a loaded or a starting value, putting it back is typing nothing.
      const set = (s: FormState): FormState =>
        base ? setTypedValue(s, field, value, base.values[field.id], zone) : field.id in rowStarting ? setTypedValue(s, field, value, rowStarting[field.id], zone) : setFieldValue(s, field.id, value);
      const put = (s: FormState): FormState => stampTyped(entity.fields, set(s), field.id, value, rowValues, unitNow);
      if (isBatch) {
        setRows((rs) => rs.map((r, i) => (i === rowIndex ? put(r) : r)));
        setBatchErrors((es) => es.filter((e) => !e.path.startsWith(`${rowErrorPrefix}${jsonPointer([field.id])}`)));
      } else {
        setState(put);
      }
    };
    const frame = (input: ReactNode, problem?: DocumentError): ReactNode => (
      <FieldFrame key={field.id} inputId={inputId} errorId={errorId} label={item.label ?? field.label} required={field.required === true || rowRules.required.has(field.id)} errors={errors.length === 0 && problem ? [problem] : errors}>
        {input}
      </FieldFrame>
    );
    const shownField = field.type === "number" && field.unitFrom !== undefined ? fieldWithUnit(field, unitNow(field, rowValues, typedValues)) : field;
    const input = renderInput(registry, shownField, rowValues[field.id], common, onChange, references, formatting, undefined, { errorId, frame }, increments.get(field.id));
    const keep = () => {
      typed.current = true;
      typedAt.current = Date.now();
      setUnitRefused(false);
      const stamp = (s: FormState): FormState => withUnits(s, withTypedUnit(s.units, field.id, held?.now));
      if (isBatch) setRows((rs) => rs.map((r, i) => (i === rowIndex ? stamp(r) : r)));
      else setState(stamp);
    };
    // A formatted number frames itself, to say what it could not read.
    const framed = isFormattedNumber(field) ? input : frame(input);
    return (
      <Fragment key={field.id}>
        {framed}
        {held === undefined ? null : <Button label={held.keep} type="button" variant="secondary" disabled={saving} onPress={keep} />}
      </Fragment>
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
        {...((loaded ? base : parent ?? base) ? { parent: (loaded ? base : parent ?? base) as DataRecord } : {})}
        closed={gone !== undefined}
        onHeld={(held) => setSubHeld((s) => (s.has(section.id) === held ? s : new Set(held ? [...s, section.id] : [...s].filter((id) => id !== section.id))))}
      />
    ) : (
      <Section key={`${rowKey}:${section.id}`} id={isBatch ? `${rowKey}:${section.id}` : section.id} {...(section.title !== undefined ? { title: section.title } : {})}>
        {sectionItems(section).map((item) => renderItem(item, rowIndex))}
      </Section>
    );

  // What the other side's value looks like, drawn by the field's own Display. A reference whose label
  // cannot be found (yet, or at all) names only the field, never a raw record id.
  const theirValue = (c: Theirs): ReactNode => {
    const empty = c.theirs === undefined || c.theirs === null || c.theirs === "" || (Array.isArray(c.theirs) && c.theirs.length === 0);
    if (empty) return `${c.label} (now empty)`;
    if (c.field.type === "reference" && typeof c.theirs === "string" && references.display(c.field, c.theirs).status !== "found") return c.label;
    return <>{c.label} (now {renderDisplay(registry, base === undefined ? c.field : units.field(c.field, base), c.theirs, references, formatting)})</>;
  };

  // A row's error on a field that row does not show has nowhere else to go.
  // A clashing field that was put back since is no longer replaced by a save.
  const clashes = (loadedLatest?.clashes ?? []).filter((c) => c.field.id in state.values);
  const listed = (list: readonly Theirs[]): ReactNode =>
    list.map((c, i) => (
      <span key={c.field.id}>
        {i > 0 && ", "}
        {theirValue(c)}
      </span>
    ));
  const sureClashes = clashes.filter((c) => !c.unsure);
  const unsureClashes = clashes.filter((c) => c.unsure);

  const formLevelBatchErrors = batchErrors.flatMap((e) => {
    const row = /^\/rows\/(\d+)(\/.*)$/.exec(e.path);
    if (!row) return [e];
    const path = row[2]!;
    if (entity.fields.some((f) => shown.has(f.id) && path === jsonPointer([f.id]))) return [];
    const said = startError({ ...e, path });
    return [{ ...said, path: e.path, message: `Row ${Number(row[1]) + 1}: ${said.message}` }];
  });

  // Typed into fields that may no longer be written: kept, said, and not sent.
  const unsendable = itemFields.flatMap((id) => {
    const field = entity.fields.find((f) => f.id === id);
    return field !== undefined && locked(id) && id in state.values ? [{ field, label: field.label, value: state.values[id] }] : [];
  });

  // A unit picked here also relabels the stored numbers beside it, which nobody retyped: said, never silent.
  const relabelled = base === undefined ? [] : relabelledNumbers(entity, units, base, sendable, formatting?.locale);
  const holding = unitRefused && rows.some((_, i) => heldIn(i).length > 0);

  return (
    <form onSubmit={onSubmit} noValidate data-yadad-form={view.id} data-yadad-repeat={isBatch ? "batch" : undefined}>
      {gone !== undefined && (
        <>
          <p role="status" data-yadad-form-gone={view.id}>{gone} What you typed is still here, but it cannot be saved.</p>
          <Button label="Discard changes" type="button" variant="secondary" disabled={saving} onPress={() => { discard(); loaded?.onHeld(false); }} />
        </>
      )}
      {gone === undefined && unsendable.length > 0 && (
        <div role="status" data-yadad-form-locked={view.id}>
          <p>
            You may not change this now, so it will not be saved:{" "}
            {unsendable.map((u, i) => (
              <span key={u.field.id}>
                {i > 0 && ", "}
                {u.label} ({renderDisplay(registry, units.typedField(u.field, { ...base?.values, ...state.values }), u.value, references, formatting)})
              </span>
            ))}
          </p>
          <Button label="Discard changes" type="button" variant="secondary" disabled={saving} onPress={discard} />
        </div>
      )}
      {gone === undefined && stale && <p role="status" data-yadad-form-stale={view.id}>Someone else changed this while you were typing. What you typed is kept.</p>}
      {record === undefined && stash.current.size > 0 && (
        <p role="status" data-yadad-form-set-aside={view.id}>What you typed before is kept, and comes back with its {aboutLabels(view)}.</p>
      )}
      {restored && (isBatch || Object.keys(state.values).length > 0) && (
        <div role="status">
          <Section id={`${view.id}-draft`} title={`Restored unsaved changes from ${new Date(restored.savedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`}>
            <>
              {restored.revisionChanged && <p>This form has changed since then. Check the restored values before saving.</p>}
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
            <Button label="Remove row" type="button" variant="secondary" disabled={saving} onPress={() => { setRows((rs) => rs.filter((_, j) => j !== i)); copy.removeRow(i); setBatchErrors([]); }} />
          )}
        </div>
      ))}
      {isBatch && (
        <div data-yadad-batch-controls={view.id}>
          <Button label="+ another" type="button" variant="secondary" disabled={saving || rows.length >= BATCH_ROW_CAP} onPress={addRow} />
          <span data-yadad-batch-count={view.id} role="status">{rows.length} {rows.length === 1 ? "row" : "rows"}</span>
        </div>
      )}
      {gone === undefined && unseen.length > 0 && (
        <UnseenNote id={view.id} of="form" sure={unseen.filter((c) => c.field.id in over.was)} unsure={unseen.filter((c) => !(c.field.id in over.was))} show={listed} />
      )}
      {loadedLatest !== null && (
        <div role="status" data-yadad-form-loaded-latest={view.id}>
          <p>Loaded the latest version. What you typed is kept.</p>
          {sureClashes.length > 0 && (
            <p>
              Also changed by someone else: {listed(sureClashes)}. Saving replaces {sureClashes.length === 1 ? "it" : "them"} with what you typed.
            </p>
          )}
          {unsureClashes.length > 0 && (
            <p>
              May also have been changed by someone else: {listed(unsureClashes)}. Saving replaces {unsureClashes.length === 1 ? "it" : "them"} with what you typed.
            </p>
          )}
        </div>
      )}
      {relabelled.length > 0 && (
        <div role="status" data-yadad-form-units={view.id}>
          {relabelled.map((r) => (
            <p key={r.id}>{r.text}</p>
          ))}
        </div>
      )}
      {holding && <p role="alert">Nothing was saved. Check the numbers whose unit changed.</p>}
      {gone === undefined && formErrors.length > 0 && <ErrorSummary errors={formErrors} />}
      {base && gone === undefined && (stale || unseen.length > 0 || state.errors.some((e) => e.code === "conflict")) && (
        <Button label="Load the latest version" type="button" variant="secondary" disabled={saving} onPress={() => void loadLatest()} />
      )}
      {formLevelBatchErrors.length > 0 && <ErrorSummary errors={formLevelBatchErrors} />}
      {canSave && <Button label={isBatch ? "Add" : "Save"} type="submit" variant="primary" disabled={saving} />}
      {onCancel !== undefined && <Button label="Cancel" type="button" variant="secondary" disabled={saving} onPress={cancel} />}
    </form>
  );
}
