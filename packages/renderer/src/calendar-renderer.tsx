import { AdapterError, CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT, RecordValidationError, conditionFields, isReservedIdField, optionLabel, optionValue } from "@yadad/core";
import type { FormView, RecordActionItem, CalendarEntry, CalendarMode, CalendarView, DataAdapter, DataRecord, DocumentError, EntityDocument, ParamValues, Field, PageNotice, ReferenceField, Registry, ResolvedViewer, TableView } from "@yadad/core";
import { formatNumberValue, numberUnit, applyParams, bindFilter, bindingValues, calendarAnchor, calendarChosen, calendarToday, canEditField, canMoveColumn, UNANSWERED_WRITE_HINT, colorSlot, dayLabel, groupByDay, loadCalendarRange, moveDay, periodLength, periodTitle, editFormOffered, resolveRelativeDates, rowActionVisible, shiftAnchor, visibleDays, visibleRange, viewEditable, weekdayLabels } from "@yadad/runtime";
import type { CalendarLoad, DateRange, ReadyParams } from "@yadad/runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";
import { useClock, useRollover } from "./relative.js";
import type { DocumentSet } from "./document-set.js";
import { renderDisplay } from "./fields.js";
import type { FieldFormatting } from "./fields.js";
import type { FormRendererProps } from "./form-renderer.js";
import { plainText, useReferences } from "./references.js";
import { DrillHeadingView, headingChip } from "./drill-heading.js";
import type { DrillHeading } from "./drill-heading.js";
import { fieldBindings, opensThroughHost, useHostRowAction } from "./row-open.js";
import type { OpenTarget } from "./row-open.js";
import { checkViewSetup } from "./setup.js";
import { recordActionSetupErrors, useRecordActions } from "./record-actions.js";
import { applyWrite, useRecordWrites } from "./record-writes.js";
import { TableRenderer } from "./table-renderer.js";
import { EDIT_ACTION_ID, EditFormPanel, resolveEditForm } from "./edit-form-panel.js";
import { useViewerSetup } from "./viewer.js";
import { useUnits, withUnitText } from "./units.js";
import { useContentStable } from "./use-stable.js";
import { ParamsGate, useParamScope } from "./params.js";

export interface CalendarRendererProps {
  readonly entity: EntityDocument;
  readonly view: CalendarView;
  readonly registry: Registry<ReactNode>;
  /** Host-provided adapters, looked up by the view's `dataSource` key. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /** The documents of the entities that the entity's reference fields point at, by id (for labels). */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  /** Change this to reload the visible range, e.g. after a form saves a record. */
  readonly reloadKey?: unknown;
  /** The other documents in the set. Needed when the view has a `rowAction`. */
  readonly documents?: DocumentSet;
  /**
   * Called when a row action with `{ field, param }` bindings is pressed (RFC 0013 item 2): show `target.view`
   * with `target.params`. Without it such rows are plain (one console warning). `to` bindings never call it.
   */
  readonly onOpen?: (target: OpenTarget) => void;
  /** The clock for "today" and relative dates in the view's filter. Defaults to the current time. */
  readonly now?: Date;
  /**
   * Who is viewing (RFC 0006), from `resolveViewer`. Moving and opening are
   * offered only where this viewer may use them. Without it, a renderer with
   * `documents` uses the viewer document's defaults; a view that reads a viewer
   * fact and cannot find the document shows an error.
   */
  readonly viewer?: ResolvedViewer;
  /**
   * The values of the view's `params` (RFC 0013 item 1), by id. The view reads the ids it declares and ignores
   * the rest. While a required one is missing it shows "<label>: nothing chosen yet." and sends no query.
   */
  readonly params?: ParamValues;
  /**
   * The mode the calendar opens on. Only the first render reads it: after
   * that the viewer's choice (the mode switcher) wins. A mode that is not one
   * of the view's `modes` falls back to the first of them.
   */
  readonly initialMode?: CalendarMode;
  /** The day ("YYYY-MM-DD") whose month or week the calendar opens on; defaults to today. Read on the first render only. An invalid date falls back to today. */
  readonly initialAnchor?: string;
  /** The viewer's locale and zone for datetime fields (RFC 0007); absent, the environment's. */
  readonly formatting?: FieldFormatting;
  /** Opt-in drafts for the edit form (`editForm`) and for tables opened from here: unsaved input survives leaving it. */
  readonly drafts?: FormRendererProps["drafts"];
  /**
   * Called once after each **successful user-initiated write** made inside this
   * renderer: a move, a record action. Never on load or reload. A dashboard
   * passes it to every widget in a cell so the others (counts, stats) can
   * refresh — a reload does not call it, so passing a bump down cannot loop.
   */
  readonly onChanged?: () => void;
  /**
   * Called when the viewer presses any day — empty ones too — and the view declares `chosen`
   * (RFC 0013 item 19): the host writes the day ("YYYY-MM-DD") into the param `chosen` names and
   * passes it back; the mark follows the param. Without it, or without `chosen`, days are not
   * pressable. A press on an entry is not a press on the day.
   */
  readonly onChosen?: (day: string) => void;
}

const DEFAULT_MODES: readonly CalendarMode[] = ["month", "week"];
// RFC 0004 amendment: card 61c — the <n>day labels (and the mode switcher that
// offers them) are the renderer card's job. For now a document that lists one
// renders like `week` (the runtime gives it `days` and `weekdays` either way),
// which is the smallest change that preserves today's behaviour.
const MODE_LABELS: Record<CalendarMode, string> = { month: "Month", week: "Week", "1day": "1 day", "2day": "2 days", "3day": "3 days", "4day": "4 days", "5day": "5 days", "6day": "6 days" };
const UNTITLED = "(untitled)";

type Loaded = { readonly status: "loaded"; readonly read: unknown; readonly records: readonly DataRecord[]; readonly total: number; readonly truncated: boolean; readonly notice?: PageNotice };
/** The state of one range load; `key` names the range it is for, so a stale one is never shown on another range. */
type RangeState = ({ readonly status: "failed"; readonly failure: Failure } | Loaded) & { readonly key: string; readonly for: ReadyParams };

/** An open entry: the target table, with the clicked record's bindings applied, replacing the calendar. */
interface Opened {
  readonly view: TableView;
  readonly heading: DrillHeading;
}

/**
 * Renders a calendar view: the records of one entity on the days of a month
 * or week, placed by one date field. It loads the visible range through the
 * runtime, builds entries with the fields' Display components and hands days,
 * entries and callbacks to the registry's `layout.Calendar`. There is no drag
 * code here: the component calls `onMove`, and so does its "Move to day…"
 * action. A move is optimistic; any failure puts the entry back, shows the
 * adapter's message and reloads the range (RFC 0004).
 *
 * With a `rowAction`, activating an entry replaces the calendar, in the same
 * container, with the target table filtered by that record and a Back button.
 * The calendar stays mounted (hidden), so Back returns to the same period.
 */
export function CalendarRenderer({ params, ...props }: CalendarRendererProps): ReactNode {
  const { resolved, pass, derived } = useParamScope(props.view, params, props.now);
  return <ParamsGate resolved={resolved} derived={derived}>{(ready) => <CalendarLevels {...props} ready={ready} {...(pass ? { params: pass } : {})} />}</ParamsGate>;
}

/** The calendar and the table opened from it. */
function CalendarLevels({ ready, params, entity: entityProp, view: viewProp, registry, dataSources: dataSourcesProp, entities: entitiesProp, reloadKey, documents: documentsProp, now, viewer: viewerProp, initialMode, initialAnchor, formatting, drafts, onChanged, onOpen, onChosen }: CalendarRendererProps & { readonly ready: ReadyParams }): ReactNode {
  const entity = useContentStable(entityProp);
  const view = useContentStable(viewProp);
  const dataSources = useContentStable(dataSourcesProp);
  const entities = useContentStable(entitiesProp);
  const documents = useContentStable(documentsProp);
  const { viewer, error: viewerError } = useViewerSetup(viewerProp, view, documents);
  const [opened, setOpened] = useState<Opened | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement>(null);
  const afterRender = useRef<(() => void) | undefined>(undefined);
  const { Button, ErrorSummary } = registry.layout;
  const refEntities = entities ?? documents?.entities;

  useEffect(() => {
    const run = afterRender.current;
    afterRender.current = undefined;
    run?.();
  }, [opened]);

  const action = view.rowAction;
  // A `to` action opens a table in place; a `param` action (RFC 0013 item 2) is handed to the host.
  const hostRow = useHostRowAction(view.id, entity, action, documents, viewer, onOpen);
  const inPlace = action !== undefined && !opensThroughHost(action);
  const target = action && inPlace ? documents?.views.get(action.open) : undefined;
  const targetEntity = target && target.kind === "table" ? documents?.entities.get(target.entity) : undefined;
  const actionErrors: DocumentError[] = [];
  if (action && inPlace) {
    const fail = (message: string, hint: string) => actionErrors.push({ path: "/rowAction/open", code: "invalid-value", message, hint });
    if (!documents) fail(`View "${view.id}" has a row action, but no documents were passed to look up "${action.open}".`, "Pass the document set as the documents prop.");
    else if (!target || target.kind !== "table") fail(`Row action opens "${action.open}", which is not a table view in the document set.`, "Point rowAction.open at a table view, or load that view.");
    else if (!targetEntity) fail(`View "${target.id}" is for entity "${target.entity}", which is not loaded.`, "Load that entity document.");
  }

  const edit = resolveEditForm(view, entity, documents, dataSources);
  actionErrors.push(...edit.errors);

  const open = (record: DataRecord): void => {
    if (!action || !target || target.kind !== "table" || !targetEntity) return;
    const bind = fieldBindings(action);
    const text = (field: string): string => {
      const value = bindingValues(record, entity)[field];
      const source = entity.fields.find((f) => f.id === field);
      if (source?.type === "number" && typeof value === "number") return withUnitText(source.format === undefined ? String(value) : formatNumberValue(value, source.format, formatting?.locale), source, numberUnit(entity, source, record.values, viewer)); // RFC 0013 items 7 and 8
      return value === undefined || value === null || value === "" ? "" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
    };
    const locked = bind.map((b) => b.to);
    // The bound fields are fixed by the clicked entry, so their quick filters are not offered (as in a table drill-down).
    const quickFilters = target.quickFilters?.filter((q) => !locked.includes(q.field));
    const { quickFilters: _dropped, filter: _filter, ...rest } = target;
    const filter = bindFilter(bindingValues(record, entity), bind, target.filter);
    const chips = bind.map((b) => headingChip(entity.fields.find((f) => f.id === b.field), targetEntity.fields.find((f) => f.id === b.to)?.label ?? b.to, bindingValues(record, entity)[b.field] ?? null, text(b.field) || "(empty)"));
    afterRender.current = () => containerRef.current?.querySelector<HTMLElement>("[data-yadad-drill-heading]")?.focus();
    setOpened({
      view: { ...rest, ...(filter ? { filter } : {}), ...(quickFilters && quickFilters.length > 0 ? { quickFilters } : {}) },
      heading: { title: target.title ?? target.id, chips },
    });
  };

  const back = (): void => {
    afterRender.current = () => containerRef.current?.querySelector<HTMLElement>("[data-yadad-calendar-view]")?.focus();
    setOpened(undefined);
  };

  actionErrors.push(...hostRow.errors);
  // What a press on an entry does, if anything, and which records offer it.
  const rows =
    hostRow.target !== undefined
      ? { onOpen: (record: DataRecord) => hostRow.open(record, ready), opens: (record: DataRecord) => hostRow.target?.(record, ready) !== undefined }
      : action && inPlace && actionErrors.length === 0 && rowActionVisible(action, viewer)
        ? { onOpen: open }
        : {};

  if (viewerError) return <ErrorSummary errors={[viewerError]} />;

  return (
    <div ref={containerRef} data-yadad-drill={view.id}>
      <div data-yadad-drill-level={0} {...(opened ? { hidden: true } : {})}>
        <CalendarBody
          ready={ready}
          params={params}
          entity={entity}
          view={view}
          registry={registry}
          dataSources={dataSources}
          {...(refEntities ? { entities: refEntities } : {})}
          reloadKey={reloadKey}
          {...(now ? { now } : {})}
          extraErrors={actionErrors}
          {...(edit.editForm ? { editForm: edit.editForm } : {})}
          {...(documents ? { documents } : {})}
          viewer={viewer}
          {...(initialMode ? { initialMode } : {})}
          {...(initialAnchor !== undefined ? { initialAnchor } : {})}
          {...(formatting ? { formatting } : {})}
          {...(drafts !== undefined ? { drafts } : {})}
          {...rows}
          {...(onChanged ? { onChanged } : {})}
          {...(onChosen ? { onChosen } : {})}
        />
      </div>
      {opened && targetEntity && documents && (
        <div data-yadad-drill-level={1}>
          <div data-yadad-drill-header="">
            <Button label="Back" type="button" variant="secondary" disabled={false} onPress={back} />
            <h2 tabIndex={-1} data-yadad-drill-heading="">
              <DrillHeadingView heading={opened.heading} adapter={dataSources.get(view.dataSource)} entities={refEntities ?? documents.entities} reloadKey={reloadKey} />
            </h2>
          </div>
          <TableRenderer {...(onOpen ? { onOpen } : {})} entity={targetEntity} view={opened.view} {...(params ? { params } : {})} registry={registry} dataSources={dataSources} entities={refEntities ?? documents.entities} documents={documents} reloadKey={reloadKey} viewer={viewer} {...(formatting ? { formatting } : {})} {...(now ? { now } : {})} {...(drafts !== undefined ? { drafts } : {})} {...(onChanged ? { onChanged } : {})} />
        </div>
      )}
    </div>
  );
}

interface CalendarBodyProps {
  readonly ready: ReadyParams;
  /** What the edit form is given. */
  readonly params: ParamValues | undefined;
  readonly entity: EntityDocument;
  readonly view: CalendarView;
  readonly registry: Registry<ReactNode>;
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  readonly reloadKey?: unknown;
  readonly now?: Date;
  readonly extraErrors: readonly DocumentError[];
  /** Card 107: the resolved `editForm`; entries get an Edit control that opens their record in it. */
  readonly editForm?: FormView;
  readonly documents?: DocumentSet;
  readonly viewer: ResolvedViewer;
  readonly onOpen?: (record: DataRecord) => void;
  /** Set when only some records can be opened (a `param` row action on a row with nothing to pass). */
  readonly opens?: (record: DataRecord) => boolean;
  readonly initialMode?: CalendarMode;
  readonly initialAnchor?: string;
  readonly formatting?: FieldFormatting;
  /** Opt-in drafts for the edit form (`editForm`) and for tables opened from here: unsaved input survives leaving it. */
  readonly drafts?: FormRendererProps["drafts"];
  readonly onChanged?: () => void;
  /** RFC 0013 item 19: the host's press channel, passed to the component only when the view declares `chosen`. */
  readonly onChosen?: (day: string) => void;
}

const rangeKey = (range: DateRange): string => `${range.first}/${range.last}`;

const noAnswer = (error: unknown): boolean => error instanceof AdapterError && error.code === "network";

/** What is announced when a change did not come back: only an answer may say it failed. */
const changeFailed = (verb: "update" | "move", title: string, error: unknown): string =>
  noAnswer(error) ? `No answer about ${title}. ${failureMessage(error)} ${UNANSWERED_WRITE_HINT}` : `Could not ${verb} ${title}: ${failureMessage(error)}`;

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A failed update as the core error list: a 400's issues as they are, anything else one message. */
function moveErrors(error: unknown): DocumentError[] {
  if (error instanceof RecordValidationError) return [...error.issues];
  if (noAnswer(error)) return [{ path: "", code: "network", message: failureMessage(error), hint: UNANSWERED_WRITE_HINT }];
  const code = error instanceof AdapterError ? (error.code === "validation" ? "invalid-value" : error.code) : "invalid-value";
  return [{ path: "", code, message: failureMessage(error), hint: "The entry is back on its day. Try again." }];
}

function CalendarBody({ ready, params, entity, view, registry, dataSources, entities, reloadKey, now, extraErrors, editForm, documents, viewer, onOpen, opens, initialMode, initialAnchor, formatting, drafts, onChanged, onChosen }: CalendarBodyProps): ReactNode {
  // RFC 0013 item 8: which unit each number is in.
  const units = useUnits(entity, viewer);
  const clock = (): Date => now ?? new Date();
  const modes = view.modes ?? DEFAULT_MODES;
  const weekStartsOn = view.weekStartsOn ?? 1;
  const [mode, setMode] = useState<CalendarMode>(() => (initialMode && modes.includes(initialMode) ? initialMode : (modes[0] ?? "month")));
  // RFC 0013 item 1: the day a param names. The calendar opens on it and moves there when it changes;
  // Previous and Next stay the viewer's.
  const paramDay = calendarAnchor(view, ready);
  // RFC 0013 item 19: the chosen day — the day the param `chosen` names holds. The mark follows the param.
  const chosenDay = calendarChosen(view, ready);
  const [anchor, setAnchor] = useState(() => {
    const today = paramDay ?? calendarToday(clock());
    if (initialAnchor === undefined) return today;
    try {
      visibleRange(initialAnchor, "month", 1);
      return initialAnchor;
    } catch {
      return today;
    }
  });
  const [seenDay, setSeenDay] = useState(paramDay);
  if (paramDay !== seenDay) {
    setSeenDay(paramDay);
    if (paramDay !== undefined) setAnchor(paramDay);
  }
  // The filter as it is sent: params become values first.
  const queried = useMemo((): CalendarView => {
    const filter = applyParams(view.filter, ready);
    if (filter === view.filter) return view;
    const { filter: _filter, ...rest } = view;
    return filter === undefined ? rest : { ...rest, filter };
  }, [view, ready]);
  // RFC 0013 item 9: read again when midnight or a shown page changes what a relative value means.
  // RFC 0013 item 19: the calendar always follows the clock, so the today mark moves at midnight even
  // with no relative date in the document. The epoch only changes when a relative value's meaning does,
  // so a calendar with no relative date reads nothing again at midnight.
  const zone = formatting?.timeZone;
  const tick = useClock(true, zone, now);
  const epoch = useRollover(() => JSON.stringify(resolveRelativeDates(queried.filter, now, { entity, timeZone: zone }) ?? null), queried, tick);
  const [state, setState] = useState<RangeState | undefined>(undefined);
  const [reloads, setReloads] = useState(0);
  /** Card 107: the record open in the edit form, and the focus hold that returns the viewer to its place. */
  const [editing, setEditing] = useState<{ readonly record: DataRecord; readonly endHold: (saved?: DataRecord) => void } | undefined>(undefined);
  /** Records whose move is in flight, with the day they were moved to. */
  const [pending, setPending] = useState<ReadonlyMap<string, string>>(new Map());
  /** Records whose completion toggle is in flight, with the value being written (RFC 0008 item 3). */
  const [toggling, setToggling] = useState<ReadonlyMap<string, boolean>>(new Map());
  const inFlight = useRef(new Set<string>());
  const [errors, setErrors] = useState<readonly DocumentError[]>([]);
  const [announcement, setAnnouncement] = useState<{ readonly seq: number; readonly text: string } | undefined>(undefined);

  const adapter = dataSources.get(view.dataSource);
  const editable = viewEditable(view, viewer);
  const range = useMemo(() => visibleRange(anchor, mode, weekStartsOn), [anchor, mode, weekStartsOn]);
  const key = rangeKey(range);

  // Every write through this data source puts its answer on screen at once; the re-read follows (card 110o).
  const writes = useRecordWrites(adapter, (write) => {
    if (write.entity !== entity.id) return;
    setState((s) => (s?.status === "loaded" ? { ...s, records: applyWrite(s.records, write) } : s));
  });
  // One load per range. A response for a range that is no longer current is discarded.
  useEffect(() => {
    if (!adapter) return;
    let current = true;
    const since = writes.mark(); // writes answered while this read is out are put into what it brings
    loadCalendarRange(adapter, queried, range, { entity, now: clock(), ...(zone !== undefined ? { timeZone: zone } : {}) }).then(
      (load: CalendarLoad) => current && setState({ status: "loaded", key, for: ready, read: load, records: writes.apply(entity.id, since, load.records), total: load.total, truncated: load.truncated, ...(load.notice !== undefined ? { notice: load.notice } : {}) }),
      (error: unknown) => current && setState({ status: "failed", key, for: ready, failure: failureOf(error) }),
    );
    return () => {
      current = false;
    };
    // `clock` reads `now`, which is a stable input in practice; the range key stands for `range`.
  }, [adapter, entity, queried, ready, key, zone, epoch, reloadKey, reloads, units.key]);

  // Only a load for the range on screen counts; anything else is "still loading" and shows no entries.
  const here = state && state.key === key && state.for === ready ? state : undefined;
  const loadedRecords = here?.status === "loaded" ? here.records : undefined;
  const records = useMemo(
    () =>
      (loadedRecords ?? []).map((r) => {
        const day = pending.get(r.id);
        const done = view.doneField === undefined ? undefined : toggling.get(r.id);
        if (day === undefined && done === undefined) return r;
        const values = { ...r.values };
        if (day !== undefined) values[view.dateField] = day;
        if (done !== undefined && view.doneField !== undefined) values[view.doneField] = done;
        return { ...r, values };
      }),
    [loadedRecords, pending, toggling, view.dateField, view.doneField],
  );

  const titleField = view.titleField ?? entity.fields.find((f) => f.type === "text")?.id;
  const detailFields = (view.detailFields ?? []).flatMap((id) => entity.fields.filter((f) => f.id === id));
  const colorField = view.colorField === undefined ? undefined : entity.fields.find((f) => f.id === view.colorField);
  const referenceFields = [...detailFields, ...(colorField ? [colorField] : [])].filter((f): f is ReferenceField => f.type === "reference");
  const wants = records.flatMap((r) =>
    referenceFields.flatMap((field) => {
      const value = r.values[field.id];
      return typeof value === "string" && value !== "" ? [{ field, id: value }] : [];
    }),
  );
  const references = useReferences(adapter, entities, [], wants, reloadKey);

  const refs = [
    { field: view.dateField, path: ["dateField"] },
    ...(view.titleField ? [{ field: view.titleField, path: ["titleField"] }] : []),
    ...(view.colorField ? [{ field: view.colorField, path: ["colorField"] }] : []),
    ...(view.doneField ? [{ field: view.doneField, path: ["doneField"] }] : []),
    ...(view.detailFields ?? []).map((field, i) => ({ field, path: ["detailFields", i] })),
    // A via sort key (card 116) names the reference field it sorts through; the field it sorts on the
    // referenced record is checked by the validator, not against this entity.
    ...(view.sort ?? []).map((s, i) => (s.via === undefined ? { field: s.field, path: ["sort", i, "field"] } : { field: s.via, path: ["sort", i, "via"] })),
    // the reserved "id" is a legal filter target even when the entity declares no "id" field
    ...(view.filter ? conditionFields(view.filter).filter((field) => !isReservedIdField(entity, field)).map((field) => ({ field, path: ["filter"] })) : []),
  ];
  const setupErrors: DocumentError[] = [...checkViewSetup(entity, view, adapter, refs), ...extraErrors, ...recordActionSetupErrors(entity, view, adapter, registry)];
  const dateDef = entity.fields.find((f) => f.id === view.dateField);
  if (dateDef && dateDef.type !== "date") {
    setupErrors.push({ path: "/dateField", code: "invalid-value", message: `Field "${dateDef.id}" is a ${dateDef.type} field, not a date field.`, hint: "Use a date field as dateField." });
  }
  const { Calendar, ErrorSummary } = registry.layout;
  if (!Calendar) {
    setupErrors.push({
      path: "/layout/Calendar",
      code: "required",
      message: `This registry has no layout.Calendar component, so the calendar view ${view.id} cannot be shown.`,
      hint: "Add a layout.Calendar component to the registry.",
    });
  }
  const announce = (text: string): void => setAnnouncement((a) => ({ seq: (a?.seq ?? 0) + 1, text }));
  const recordActions = useRecordActions({ entity, view, viewer, registry, adapter, reload: () => setReloads((n) => n + 1), ...(entities ? { entities } : {}), ...(formatting ? { formatting } : {}), announce, ...(onChanged ? { onChanged } : {}), now, data: here?.status === "loaded" ? here.read : undefined, shownFields: [...(titleField === undefined ? [] : [titleField]), view.dateField, ...(view.doneField === undefined ? [] : [view.doneField]), ...detailFields.map((f) => f.id)] });
  if (setupErrors.length > 0 || !Calendar) return <ErrorSummary errors={setupErrors} />;

  const navigate = (next: () => void): void => {
    setErrors([]);
    next();
  };

  const recordTitle = (record: DataRecord): string => {
    const field = titleField === undefined ? undefined : entity.fields.find((f) => f.id === titleField);
    const value = field ? record.values[field.id] : undefined;
    return typeof value === "string" && value.trim() !== "" ? value : UNTITLED;
  };

  /** Back or a save: give the viewer's place back (the hold made when Edit was pressed), reload, and tell neighbours about a save. */
  const closeEdit = (saved?: DataRecord): void => {
    editing?.endHold(saved);
    setEditing(undefined);
    setReloads((n) => n + 1);
    if (saved) onChanged?.();
  };
  /** The Edit control of a entry: an item in its record actions, which the component draws like any other. */
  const editItems = (record: DataRecord): readonly RecordActionItem[] =>
    editForm !== undefined && editFormOffered(view, record, viewer, formatting?.timeZone)
      ? [{ id: EDIT_ACTION_ID, label: `Edit ${recordTitle(record)}`, tone: "neutral", pending: writes.busy(entity.id, record.id), onPress: () => setEditing({ record, endHold: recordActions.holdFocus(record) }) }]
      : [];

  const plain = (field: Field, record: DataRecord): string => withUnitText(plainText(field, record.values[field.id], references, formatting?.locale), field, units.stored(field, record));

  const byDay = groupByDay(records, view.dateField);
  const today = calendarToday(clock());
  const colorOptions = colorField?.type === "select" ? colorField.options.values.map(optionValue) : []; // RFC 0008: card 47a
  const colorOf = (record: DataRecord): { slot: number; label: string; color?: string } | undefined => {
    if (!colorField || (colorField.type !== "select" && colorField.type !== "reference")) return undefined;
    const value = record.values[colorField.id];
    const label = plainText(colorField, value, references, formatting?.locale);
    // RFC 0008 item 8: a reference colour field with `colorFrom` paints the target's own colour;
    // the stable hash stays the fallback when colorFrom is absent or the record did not load.
    if (colorField.type === "reference" && typeof value === "string" && colorField.colorFrom !== undefined) {
      const resolved = references.display(colorField, value).color;
      if (resolved !== undefined) {
        const slot = colorSlot(value, "reference");
        return slot === undefined ? undefined : { slot, label, color: resolved };
      }
    }
    const slot = colorSlot(value, colorField.type, { options: colorOptions });
    return slot === undefined ? undefined : { slot, label };
  };

  const doneDef = view.doneField === undefined ? undefined : entity.fields.find((f) => f.id === view.doneField && f.type === "boolean");
  const toggleDone = (record: DataRecord): void => {
    if (!doneDef || !adapter || !editable || inFlight.current.has(record.id) || writes.busy(entity.id, record.id)) return;
    const title = recordTitle(record);
    const next = record.values[doneDef.id] !== true;
    if (!canEditField(record, doneDef.id)) return; // the server withheld this field (can.fields)
    inFlight.current.add(record.id);
    const endHold = recordActions.holdFocus(record); // the checkbox is disabled while the save runs: give focus back after
    setErrors([]);
    setToggling((t) => new Map(t).set(record.id, next));
    const flight = writes.start(entity.id, record);
    const settle = (saved?: DataRecord, reloads = true): void => {
      endHold(saved, reloads);
      inFlight.current.delete(record.id);
      setToggling((t) => {
        const m = new Map(t);
        m.delete(record.id);
        return m;
      });
    };
    adapter
      .update(view.entity, record.id, { [doneDef.id]: next }, { entityRevision: entity.revision, baseVersion: record.version })
      .then(
        (saved) => {
          flight.answered(saved);
          settle(saved, false);
          announce(`${title} marked ${next ? "done" : "not done"}`);
          onChanged?.();
        },
        (error: unknown) => {
          flight.failed();
          settle();
          setErrors(moveErrors(error));
          announce(changeFailed("update", title, error));
          setReloads((n) => n + 1);
        },
      );
  };

  /** RFC 0013 item 2: the open control's fixed wording, and the records that get none. */
  const openProps = (record: DataRecord, title: string): { openLabel?: string; openable?: false } => {
    if (!onOpen) return {};
    if (opens && !opens(record)) return { openable: false };
    return view.rowAction?.label === undefined ? {} : { openLabel: `${view.rowAction.label} — ${title}` };
  };

  const entry = (record: DataRecord): CalendarEntry<ReactNode> => {
    const title = recordTitle(record);
    const color = colorOf(record);
    const isPending = pending.has(record.id);
    const details = detailFields.filter((f) => record.values[f.id] !== undefined && record.values[f.id] !== null && record.values[f.id] !== "");
    return {
      id: record.id,
      ...openProps(record, title),
      content: (
        <>
          <span data-yadad-calendar-title="" data-yadad-record={record.id} data-yadad-record-view={recordActions.viewKey}>{title}</span>
          {details.map((field) => (
            // RFC 0008 item 7: detail lines are labelled by default ("Assignee: Dana").
            <small key={field.id} data-yadad-calendar-detail={field.id}>
              <span data-yadad-calendar-detail-label="">{`${field.label}: `}</span>
              {renderDisplay(registry, units.field(field, record), record.values[field.id], references, formatting)}
            </small>
          ))}
        </>
      ),
      label: [title, ...details.map((f) => `${f.label}: ${plain(f, record)}`), ...(color ? [color.label] : [])].join(", "),
      ...(color ? { color } : {}),
      movable: editable && canMoveColumn(record, view.dateField) && !isPending, // RFC 0008 item 9: can.fields narrows the drag
      pending: isPending,
      ...(doneDef === undefined
        ? {}
        : { done: { checked: record.values[doneDef.id] === true, disabled: !editable || !canEditField(record, doneDef.id) || toggling.has(record.id) || writes.busy(entity.id, record.id), toggle: () => toggleDone(record) } }),
      actions: [...editItems(record), ...recordActions.items(record, String(record.values[view.dateField] ?? ""))],
    };
  };

  // RFC 0008 item 7: the renderer resolves maxEntriesPerDay (default 3) into the day's overflow
  // policy; the entries stay all there — slicing and the "+N more" disclosure are the component's.
  const maxEntries = view.maxEntriesPerDay ?? CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT;
  const days = visibleDays(anchor, mode, weekStartsOn, today).map((day) => {
    const entries = (byDay.get(day.date) ?? []).map(entry);
    const hidden = Math.max(0, entries.length - maxEntries);
    return {
      ...day,
      label: dayLabel(day.date),
      // RFC 0013 item 19: the chosen day, when the param `chosen` names holds it.
      ...(chosenDay !== undefined && day.date === chosenDay ? { isChosen: true } : {}),
      entries,
      ...(hidden > 0 ? { overflow: { shown: maxEntries, hidden } } : {}),
    };
  });

  // The legend lists what is on screen: select values in option order, references by label.
  const legend = (() => {
    if (!colorField) return [];
    const shown = days.flatMap((d) => d.entries).flatMap((e) => (e.color ? [e.color] : []));
    const unique = [...new Map(shown.map((c) => [c.label, c])).values()];
    if (colorField.type === "select") {
      const labels = colorField.options.values.map(optionLabel);
      return unique.sort((a, b) => labels.indexOf(a.label) - labels.indexOf(b.label));
    }
    return unique.sort((a, b) => a.label.localeCompare(b.label));
  })();

  const move = (recordId: string, day: string): void => {
    const record = loadedRecords?.find((r) => r.id === recordId);
    if (!record || !adapter || !editable || !canMoveColumn(record, view.dateField) || inFlight.current.has(recordId)) return;
    const title = recordTitle(record);
    let plan;
    try {
      plan = moveDay(view, entity, record, day);
    } catch (error) {
      announce(`Could not move ${title}: ${failureMessage(error)}`);
      return;
    }
    if (plan.kind === "none") return;
    if (writes.busy(entity.id, recordId)) {
      announce(`Could not move ${title}: it is still being saved. Try again.`);
      return;
    }
    if (plan.kind === "blocked") {
      announce(`Could not move ${title}: ${plan.message}`);
      return;
    }
    inFlight.current.add(recordId);
    setErrors([]);
    setPending((p) => new Map(p).set(recordId, day));
    const endHold = recordActions.holdFocus(record, {
      moved: true, // a deliberate move: focus follows the entry to its new day
      // Card 58b item 7: a day at `maxEntriesPerDay` hides the moved entry behind "+N more", so no control of
      // it survives the reload and focus would drop to body. The overflow button of the target day is the
      // useful landing spot (it reveals the entry); the day cell itself is the fallback. The component marks
      // both (`data-part="day"` / `data-part="overflow"`); a registry whose calendar marks neither is left alone.
      landing: () => {
        const cell = viewRef.current?.querySelector<HTMLElement>(`[data-part="day"][data-date="${day}"]`);
        if (cell === null || cell === undefined) return null;
        return cell.querySelector<HTMLElement>('[data-part="overflow"]') ?? (cell.tabIndex >= 0 ? cell : null);
      },
    }); // a deliberate move: focus follows the entry to its new day
    const flight = writes.start(entity.id, record);
    const settle = (saved?: DataRecord, reloads = true): void => {
      endHold(saved, reloads);
      inFlight.current.delete(recordId);
      setPending((p) => {
        const next = new Map(p);
        next.delete(recordId);
        return next;
      });
    };
    adapter.update(plan.entity, plan.id, plan.patch, plan.meta).then(
      (saved) => {
        flight.answered(saved);
        settle(saved, false);
        announce(`Moved ${title} to ${dayLabel(day)}`);
        onChanged?.(); // neighbours (a dashboard's counts and stats) refresh too
      },
      (error: unknown) => {
        flight.failed();
        settle();
        setErrors(moveErrors(error));
        announce(changeFailed("move", title, error));
        setReloads((n) => n + 1); // show the server's state
      },
    );
  };

  const offersWeek = modes.includes("week") && mode !== "week";
  // RFC 0013 item 19: a list `notice` on the first page is drawn beside the over-cap message,
  // as a table draws one. Either, both, or neither.
  const notice = (() => {
    if (here?.status !== "loaded") return undefined;
    const server =
      here.notice !== undefined ? (
        <p role="status" data-yadad-page-notice="" data-tone={here.notice.tone}>
          {here.notice.text}
        </p>
      ) : undefined;
    const overCap = here.truncated ? (
      <p data-yadad-calendar-notice="">
        Showing the first {NUMBER.format(here.records.length)} of {NUMBER.format(here.total)} entries in this range. {offersWeek ? "Switch to a week or narrow the filter." : "Narrow the filter."}
      </p>
    ) : undefined;
    if (server === undefined) return overCap;
    if (overCap === undefined) return server;
    return (
      <>
        {server}
        {overCap}
      </>
    );
  })();

  // Opens on today: once, when the first range has loaded, bring today's cell into
  // view (on a phone the row is often below the fold). The component owns the
  // scroll container, so the renderer asks the browser to scroll the cell's own
  // ancestors, and never again: navigation and the viewer's scrolling are left alone.
  const viewRef = useRef<HTMLDivElement>(null);
  const scrolledToToday = useRef(false);
  const firstLoaded = here?.status === "loaded";
  useEffect(() => {
    if (!firstLoaded || scrolledToToday.current) return;
    scrolledToToday.current = true;
    const todayCell = viewRef.current?.querySelector<HTMLElement>('[aria-current="date"], [data-today="true"]');
    if (typeof todayCell?.scrollIntoView === "function") todayCell.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [firstLoaded]);

  return (
    <>
      {editing && editForm && (
        <EditFormPanel
          entity={entity}
          form={editForm}
          record={editing.record}
          name={recordTitle(editing.record)}
          registry={registry}
          dataSources={dataSources}
          entities={entities}
          documents={documents}
          viewer={viewer}
          formatting={formatting}
          drafts={drafts}
          params={params}
          onClose={closeEdit}
        />
      )}
    <div ref={viewRef} data-yadad-calendar-view={view.id} tabIndex={-1} {...(editing ? { hidden: true } : {})}>
      {here?.status === "failed" && (
        <div data-yadad-calendar-load-error="">
          <LoadFailure registry={registry} failure={here.failure} always onRetry={() => setReloads((n) => n + 1)} />
        </div>
      )}
      {errors.length > 0 && <ErrorSummary errors={[...errors]} />}
      {/* One label per grid column, in column order (RFC 0004 amendment): the first column is the first day's weekday — for month/week that is weekStartsOn (unchanged output), for a rolling period it is the anchor's own weekday (a Thursday-anchored 3day reads Thu, Fri, Sat). */}
      <Calendar
        label={view.title ?? entity.id}
        title={periodTitle(anchor, mode, weekStartsOn)}
        mode={mode}
        modes={modes.map((m) => ({ mode: m, label: MODE_LABELS[m] }))}
        weekdays={weekdayLabels(days[0]?.weekday ?? weekStartsOn, undefined, mode === "month" ? 7 : periodLength(mode))}
        days={days}
        {...(view.listStart ? { listStart: view.listStart } : {})}
        {...(view.phoneLayout !== undefined ? { phoneLayout: view.phoneLayout } : {})}
        {...(chosenDay !== undefined ? { chosenDay } : {})}
        legend={legend.map(({ slot, label, color }) => (color === undefined ? { slot, label } : { slot, label, color }))}
        loading={here === undefined}
        {...(notice ? { notice } : {})}
        {...(announcement ? { announcement } : {})}
        onModeChange={(next) => navigate(() => setMode(next))}
        onPrevious={() => navigate(() => setAnchor((a) => shiftAnchor(a, mode, -1)))}
        onNext={() => navigate(() => setAnchor((a) => shiftAnchor(a, mode, 1)))}
        onToday={() => navigate(() => setAnchor(calendarToday(clock())))}
        {...(view.chosen !== undefined && onChosen !== undefined ? { onDayChosen: onChosen } : {})}
        {...(onOpen
          ? {
              onOpenEntry: (id: string) => {
                const record = loadedRecords?.find((r) => r.id === id);
                if (record) onOpen(record);
              },
            }
          : {})}
        {...(editable ? { onMove: move } : {})}
      />
      {recordActions.failures !== undefined && <ErrorSummary errors={recordActions.failures} />}
      {recordActions.dialog}
    </div>
    </>
  );
}

const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
