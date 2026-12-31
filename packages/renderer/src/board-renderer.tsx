import { AdapterError, RecordValidationError, conditionFields, isReservedIdField } from "@yadad/core";
import type { FormView, RecordActionItem, BoardCard, BoardColumn, BoardView, DataAdapter, DataRecord, DocumentError, EntityDocument, ParamValues, Field, FieldValue, ReferenceField, ReferenceOption, Registry, ResolvedViewer, TableView } from "@yadad/core";
import { formatNumberValue, numberUnit, BOARD_OTHER_LABEL, bindFilter, bindingValues, boardColumns, boardGroupField, boardRecordColumns, canEditField, canMoveColumn, UNANSWERED_WRITE_HINT, groupByColumn, shownBoardColumns, loadBoardCards, loadBoardTargets, moveCard, editFormOffered, resolveFilter, rowActionVisible, viewEditable } from "@yadad/runtime";
import type { BoardColumnDef, BoardLoad, ReadyParams } from "@yadad/runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";
import { followsClock, useClock, useRollover } from "./relative.js";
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

const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const OTHER_COLUMN_DEF: BoardColumnDef = { id: "other", kind: "other", label: BOARD_OTHER_LABEL, value: null };
const UNTITLED = "(untitled)";

export interface BoardRendererProps {
  readonly entity: EntityDocument;
  readonly view: BoardView;
  readonly registry: Registry<ReactNode>;
  /** Host-provided adapters, looked up by the view's `dataSource` key. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /** The documents of the entities that the entity's reference fields point at, by id (for labels and reference columns). */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  /** Change this to reload the cards and the reference columns, e.g. after a form saves a record. */
  readonly reloadKey?: unknown;
  /** The other documents in the set. Needed when the view has a `rowAction`. */
  readonly documents?: DocumentSet;
  /**
   * Called when a row action with `{ field, param }` bindings is pressed (RFC 0013 item 2): show `target.view`
   * with `target.params`. Without it such rows are plain (one console warning). `to` bindings never call it.
   */
  readonly onOpen?: (target: OpenTarget) => void;
  /**
   * The values of the view's `params` (RFC 0013 item 1), by id. The view reads the ids it declares and ignores
   * the rest. While a required one is missing it shows "<label>: nothing chosen yet." and sends no query.
   */
  readonly params?: ParamValues;
  /** The clock for relative dates in the view's filter. */
  readonly now?: Date;
  /**
   * Host-controlled grouping: the field id in use. When set it wins over the
   * viewer's choice, which is still reported through `onGroupByChange`. An id
   * that is not one of the view's `groupBy` fields falls back to the default.
   */
  readonly groupBy?: string;
  /**
   * The grouping the board opens on. Only the first render reads it: after
   * that the viewer's choice wins. Ignored when `groupBy` is passed. An id
   * that is not one of the view's `groupBy` fields falls back to the default,
   * as `groupBy` does. This is what a state grid passes to open a board in
   * another grouping without taking control of it.
   */
  readonly initialGroupBy?: string;
  /** Called on every viewer choice, controlled or not. */
  readonly onGroupByChange?: (field: string) => void;
  /**
   * Who is viewing (RFC 0006), from `resolveViewer`. Moving and opening are
   * offered only where this viewer may use them. Without it, a renderer with
   * `documents` uses the viewer document's defaults; a view that reads a viewer
   * fact and cannot find the document shows an error.
   */
  readonly viewer?: ResolvedViewer;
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
}

/** `for`: the params the cards were read for. */
type CardState = { readonly for: ReadyParams } & (
  | ({ readonly status: "loaded"; readonly read: unknown; readonly records: readonly DataRecord[]; readonly total: number; readonly truncated: boolean } & Pick<BoardLoad, "records" | "total" | "truncated">)
  | { readonly status: "failed"; readonly failure: Failure }
);

type TargetState =
  | { readonly status: "loaded"; readonly options: readonly ReferenceOption[]; readonly more: boolean; readonly total: number }
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string };

/** An open card: the target table, with the clicked card's bindings applied, replacing the board. */
interface Opened {
  readonly view: TableView;
  readonly heading: DrillHeading;
}

/**
 * Renders a board view: the records of one entity as cards in columns, one
 * column per value of the grouping field, with the viewer's choice of field
 * switchable. It loads the cards through the runtime (one query, grouped on
 * the client, so switching the grouping never refetches), loads a reference
 * grouping's target records for its columns, and hands columns, card nodes,
 * group-by choices and callbacks to the registry's `layout.Board`. There is no
 * drag code here: the component calls `onMove`, and so does its "Move to…"
 * action. A move is optimistic; any failure puts the card back, shows the
 * adapter's message, announces it and reloads the cards (RFC 0005).
 *
 * With a `rowAction`, activating a card replaces the board, in the same
 * container, with the target table filtered by that card and a Back button.
 * The board stays mounted (hidden), so Back returns to the same grouping.
 */
export function BoardRenderer({ params, ...props }: BoardRendererProps): ReactNode {
  const { resolved, pass, derived } = useParamScope(props.view, params, props.now);
  return <ParamsGate resolved={resolved} derived={derived}>{(ready) => <BoardLevels {...props} ready={ready} {...(pass ? { params: pass } : {})} />}</ParamsGate>;
}

/** The board and the table opened from it. */
function BoardLevels({ ready, params, entity: entityProp, view: viewProp, registry, dataSources: dataSourcesProp, entities: entitiesProp, reloadKey, documents: documentsProp, now, groupBy, initialGroupBy, onGroupByChange, viewer: viewerProp, formatting, drafts, onChanged, onOpen }: BoardRendererProps & { readonly ready: ReadyParams }): ReactNode {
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
    afterRender.current = () => containerRef.current?.querySelector<HTMLElement>("[data-yadad-board-view]")?.focus();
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
        <BoardBody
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
          {...(groupBy !== undefined ? { groupBy } : {})}
          {...(initialGroupBy !== undefined ? { initialGroupBy } : {})}
          {...(onGroupByChange ? { onGroupByChange } : {})}
          {...(formatting ? { formatting } : {})}
          {...(drafts !== undefined ? { drafts } : {})}
          {...rows}
          {...(onChanged ? { onChanged } : {})}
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

interface BoardBodyProps {
  readonly ready: ReadyParams;
  /** What the edit form is given. */
  readonly params: ParamValues | undefined;
  readonly entity: EntityDocument;
  readonly view: BoardView;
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
  readonly groupBy?: string;
  readonly initialGroupBy?: string;
  readonly onGroupByChange?: (field: string) => void;
  readonly onOpen?: (record: DataRecord) => void;
  /** Set when only some records can be opened (a `param` row action on a row with nothing to pass). */
  readonly opens?: (record: DataRecord) => boolean;
  readonly formatting?: FieldFormatting;
  /** Opt-in drafts for the edit form (`editForm`) and for tables opened from here: unsaved input survives leaving it. */
  readonly drafts?: FormRendererProps["drafts"];
  readonly onChanged?: () => void;
}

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
  return [{ path: "", code, message: failureMessage(error), hint: "The card is back in its column. Try again." }];
}

function BoardBody({ ready, params, entity, view, registry, dataSources, entities, reloadKey, now, extraErrors, editForm, documents, viewer, groupBy, initialGroupBy, onGroupByChange, onOpen, opens, formatting, drafts, onChanged }: BoardBodyProps): ReactNode {
  // RFC 0013 item 8: which unit each number is in.
  const units = useUnits(entity, viewer);
  const clock = (): Date => now ?? new Date();

  // The grouping choice: uncontrolled state by default, host-controlled when `groupBy` is set.
  // `initialGroupBy` only seeds the uncontrolled state; an unknown id falls back below.
  const ids = view.groupBy.map((g) => g.field);
  const defaultId = ids[0] ?? "";
  const [choice, setChoice] = useState(() => groupBy ?? initialGroupBy ?? defaultId);
  const controlled = groupBy !== undefined;
  const activeId = controlled ? (groupBy !== undefined && ids.includes(groupBy) ? groupBy : defaultId) : ids.includes(choice) ? choice : defaultId;
  const groupField = boardGroupField(view, entity, activeId);

  const [loadedCards, setCards] = useState<CardState | undefined>(undefined);
  // Cards read for other param values are never shown: until the new ones are here it is loading.
  const cards = loadedCards?.for === ready ? loadedCards : undefined;
  const [targets, setTargets] = useState<ReadonlyMap<string, TargetState>>(new Map());
  const [reloads, setReloads] = useState(0);
  /** Card 107: the record open in the edit form, and the focus hold that returns the viewer to its place. */
  const [editing, setEditing] = useState<{ readonly record: DataRecord; readonly endHold: (saved?: DataRecord) => void } | undefined>(undefined);
  const [targetReloads, setTargetReloads] = useState(0);
  /** Records whose move is in flight, with the value the move writes. */
  const [pending, setPending] = useState<ReadonlyMap<string, FieldValue>>(new Map());
  /** Records whose completion toggle is in flight, with the value being written (RFC 0008 item 3). */
  const [toggling, setToggling] = useState<ReadonlyMap<string, boolean>>(new Map());
  const inFlight = useRef(new Set<string>());
  const [errors, setErrors] = useState<readonly DocumentError[]>([]);
  const [announcement, setAnnouncement] = useState<{ readonly seq: number; readonly text: string } | undefined>(undefined);

  const adapter = dataSources.get(view.dataSource);
  const editable = viewEditable(view, viewer);

  // RFC 0013 item 9: read again when midnight or a shown page changes what a relative value means.
  const zone = formatting?.timeZone;
  const tick = useClock(followsClock(view, entity), zone, now);
  const epoch = useRollover(() => JSON.stringify(resolveFilter(view.filter, ready, now, { entity, timeZone: zone }) ?? null), view, tick);

  // Every write through this data source puts its answer on screen at once; the re-read follows (card 110o).
  const writes = useRecordWrites(adapter, (write) => {
    if (write.entity !== entity.id) return;
    setCards((s) => (s?.status === "loaded" ? { ...s, records: applyWrite(s.records, write) } : s));
  });
  // One card load per (view, data source, reloadKey, reload). The query carries
  // no grouping, so switching the grouping never refetches. A reload starts
  // from scratch: the previous cards are not kept (RFC 0005).
  useEffect(() => {
    if (!adapter) return;
    let current = true;
    setCards(undefined);
    const since = writes.mark(); // writes answered while this read is out are put into what it brings
    loadBoardCards(adapter, view, { entity, now: clock(), params: ready, ...(zone !== undefined ? { timeZone: zone } : {}) }).then(
      (load: BoardLoad) => current && setCards({ status: "loaded", for: ready, read: load, records: writes.apply(entity.id, since, load.records), total: load.total, truncated: load.truncated }),
      (error: unknown) => current && setCards({ status: "failed", for: ready, failure: failureOf(error) }),
    );
    return () => {
      current = false;
    };
    // `clock` reads `now`, which is a stable input in practice.
  }, [adapter, entity, view, ready, zone, epoch, reloadKey, reloads, units.key]);

  const isReference = groupField.type === "reference";
  const targetEntity = isReference ? entities?.get(groupField.entity) : undefined;
  // RFC 0008 item 10: columnsFrom "options" builds the columns from the target
  // entity's records; the default "records" derives them from the loaded page
  // and never fetches targets (a huge or slow target pays nothing).
  const fromOptions = isReference && view.columnsFrom === "options" && groupField.type === "reference";

  // A reference grouping in options mode: one find, sorted by the display
  // field, capped at the column cap. Loaded once per target entity and data
  // source, not on every switch.
  useEffect(() => {
    if (!fromOptions || !targetEntity || !adapter) return;
    const key = targetEntity.id;
    let current = true;
    setTargets((prev) => {
      const next = new Map(prev);
      if (!next.has(key)) next.set(key, { status: "loading" });
      return next;
    });
    loadBoardTargets(adapter, targetEntity, groupField).then(
      (result) =>
        current &&
        setTargets((prev) => {
          const next = new Map(prev);
          next.set(key, { status: "loaded", options: result.options, more: result.more, total: result.total });
          return next;
        }),
      (error: unknown) =>
        current &&
        setTargets((prev) => {
          const next = new Map(prev);
          next.set(key, { status: "failed", message: failureMessage(error) });
          return next;
        }),
    );
    return () => {
      current = false;
    };
  }, [adapter, groupField, fromOptions, targetEntity, reloadKey, reloads, targetReloads]);

  const targetState = fromOptions && targetEntity ? targets.get(targetEntity.id) : undefined;

  const loadedRecords = cards?.status === "loaded" ? cards.records : undefined;

  // A pending card shows its move's target value (the empty column clears it
  // to null). It keeps its query-sort position, so it sits where the sort
  // gives it in the new column (RFC 0005, answer 3).
  const records = useMemo(
    () =>
      (loadedRecords ?? []).map((r) => {
        const done = view.doneField === undefined ? undefined : toggling.get(r.id);
        if (!pending.has(r.id) && done === undefined) return r;
        const values = { ...r.values };
        if (pending.has(r.id)) values[groupField.id] = pending.get(r.id) ?? null;
        if (done !== undefined && view.doneField !== undefined) values[view.doneField] = done;
        return { ...r, values };
      }),
    [loadedRecords, pending, toggling, groupField, view.doneField],
  );

  const titleField = view.titleField ?? entity.fields.find((f) => f.type === "text")?.id;
  const detailFields = (view.cardFields ?? []).flatMap((id) => entity.fields.filter((f) => f.id === id));
  const referenceFields = detailFields.filter((f): f is ReferenceField => f.type === "reference");
  const wants = records.flatMap((r) =>
    [...referenceFields, ...(isReference && !fromOptions && groupField.type === "reference" ? [groupField] : [])].flatMap((field) => {
      const value = r.values[field.id];
      return typeof value === "string" && value !== "" ? [{ field, id: value }] : [];
    }),
  );
  const references = useReferences(adapter, entities, [], wants, reloadKey);

  // The columns shown (RFC 0008 item 10): options mode uses the target records
  // loaded above; the default records mode derives one column per value present
  // in the loaded page, labelled the way the card labels the same reference.
  // Records-derived columns are only built once cards are loaded, so the empty
  // board shows the empty column alone (and no phantom drop targets).
  const columnDefs: BoardColumnDef[] = useMemo(() => {
    if (!isReference) return boardColumns(groupField);
    if (groupField.type !== "reference") return [];
    if (fromOptions) return targetState?.status === "loaded" ? boardColumns(groupField, targetState.options) : [];
    if (loadedRecords === undefined) return [];
    return boardRecordColumns(groupField, records, (id) => references.display(groupField, id).label);
  }, [isReference, fromOptions, groupField, targetState, loadedRecords, records, references]);

  const refs = [
    ...view.groupBy.map((g, i) => ({ field: g.field, path: ["groupBy", i, "field"] as const })),
    ...(view.titleField ? [{ field: view.titleField, path: ["titleField"] as const }] : []),
    ...(view.cardFields ?? []).map((field, i) => ({ field, path: ["cardFields", i] as const })),
    // A via sort key (card 116) names the reference field it sorts through; the field it sorts on the
    // referenced record is checked by the validator, not against this entity.
    ...(view.sort ?? []).map((s, i) => (s.via === undefined ? { field: s.field, path: ["sort", i, "field"] as const } : { field: s.via, path: ["sort", i, "via"] as const })),
    // the reserved "id" is a legal filter target even when the entity declares no "id" field
    ...(view.filter ? conditionFields(view.filter).filter((field) => !isReservedIdField(entity, field)).map((field) => ({ field, path: ["filter"] as const })) : []),
  ];
  const setupErrors: DocumentError[] = [...checkViewSetup(entity, view, adapter, refs), ...extraErrors, ...recordActionSetupErrors(entity, view, adapter, registry)];
  if (groupField && groupField.type !== "select" && groupField.type !== "boolean" && groupField.type !== "reference") {
    setupErrors.push({
      path: `/groupBy/0/field`,
      code: "invalid-value",
      message: `Field "${groupField.id}" is a ${groupField.type} field, not a groupable field.`,
      hint: "Use a select, boolean or reference field as a group-by field.",
    });
  }
  const { Board, ErrorSummary, Button } = registry.layout;
  if (!Board) {
    setupErrors.push({
      path: "/layout/Board",
      code: "required",
      message: `This registry has no layout.Board component, so the board view ${view.id} cannot be shown.`,
      hint: "Add a layout.Board component to the registry.",
    });
  }
  const announce = (text: string): void => setAnnouncement((a) => ({ seq: (a?.seq ?? 0) + 1, text }));
  const recordActions = useRecordActions({ entity, view, viewer, registry, adapter, reload: () => setReloads((n) => n + 1), ...(entities ? { entities } : {}), ...(formatting ? { formatting } : {}), announce, ...(onChanged ? { onChanged } : {}), now, data: cards?.status === "loaded" ? cards.read : undefined, shownFields: [...(titleField === undefined ? [] : [titleField]), ...(view.cardFields ?? []), ...view.groupBy.map((g) => g.field), ...(view.doneField === undefined ? [] : [view.doneField])] });
  if (setupErrors.length > 0 || !Board) return <ErrorSummary errors={setupErrors} />;

  const cardsLoading = cards === undefined;
  // Busy only while a target fetch this board starts is in flight: the default records grouping
  // fetches nothing, and an unwired target never starts a fetch (it warns instead).
  const targetsLoading = fromOptions && targetEntity !== undefined && (!targetState || targetState.status === "loading");
  const loading = cardsLoading || targetsLoading;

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
  /** The Edit control of a card: an item in its record actions, which the component draws like any other. */
  const editItems = (record: DataRecord): readonly RecordActionItem[] =>
    editForm !== undefined && editFormOffered(view, record, viewer, formatting?.timeZone)
      ? [{ id: EDIT_ACTION_ID, label: `Edit ${recordTitle(record)}`, tone: "neutral", pending: writes.busy(entity.id, record.id), onPress: () => setEditing({ record, endHold: recordActions.holdFocus(record) }) }]
      : [];

  const plain = (field: Field, record: DataRecord): string => withUnitText(plainText(field, record.values[field.id], references, formatting?.locale), field, units.stored(field, record));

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

  const grouped = groupByColumn(groupField, columnDefs, records);
  const hasOther = grouped.has(OTHER_COLUMN_DEF.id);
  /** RFC 0013 item 2: the open control's fixed wording, and the records that get none. */
  const openProps = (record: DataRecord, title: string): { openLabel?: string; openable?: false } => {
    if (!onOpen) return {};
    if (opens && !opens(record)) return { openable: false };
    return view.rowAction?.label === undefined ? {} : { openLabel: `${view.rowAction.label} — ${title}` };
  };

  const cardsOf = (columnId: string): BoardCard<ReactNode>[] =>
    (grouped.get(columnId) ?? []).map((record) => {
      const title = recordTitle(record);
      const isPending = pending.has(record.id);
      const details = detailFields.filter((f) => record.values[f.id] !== undefined && record.values[f.id] !== null && record.values[f.id] !== "");
      return {
        id: record.id,
        ...openProps(record, title),
        content: (
          <>
            <span data-yadad-board-title="" data-yadad-record={record.id} data-yadad-record-view={recordActions.viewKey}>{title}</span>
            {details.map((field) => (
              <small key={field.id} data-yadad-board-detail={field.id}>
                {renderDisplay(registry, units.field(field, record), record.values[field.id], references, formatting)}
              </small>
            ))}
          </>
        ),
        label: [title, ...details.map((f) => `${f.label}: ${plain(f, record)}`)].join(", "),
        movable: editable && canMoveColumn(record, groupField.id) && !isPending, // RFC 0008 item 9: can.fields narrows the drag
        pending: isPending,
        ...(doneDef === undefined
          ? {}
          : { done: { checked: record.values[doneDef.id] === true, disabled: !editable || !canEditField(record, doneDef.id) || toggling.has(record.id) || writes.busy(entity.id, record.id), toggle: () => toggleDone(record) } }),
        actions: [...editItems(record), ...recordActions.items(record, columnId)],
      };
    });
  const columns: BoardColumn<ReactNode>[] = [
    ...shownBoardColumns(columnDefs, grouped).map((def): BoardColumn<ReactNode> => ({ id: def.id, label: def.label, ...(def.color === undefined ? {} : { color: def.color }), count: grouped.get(def.id)?.length ?? 0, droppable: true, cards: cardsOf(def.id) })),
    ...(hasOther
      ? [{ id: OTHER_COLUMN_DEF.id, label: OTHER_COLUMN_DEF.label, count: grouped.get(OTHER_COLUMN_DEF.id)?.length ?? 0, droppable: false, cards: cardsOf(OTHER_COLUMN_DEF.id) }]
      : []),
  ];

  // The hidden empty column stays a move target (card 56b): handed over separately so the component can offer it in "Move to…" and while dragging.
  const shownIds = new Set(shownBoardColumns(columnDefs, grouped).map((d) => d.id));
  const hiddenColumns: BoardColumn<ReactNode>[] = editable
    ? columnDefs.filter((def) => !shownIds.has(def.id)).map((def) => ({ id: def.id, label: def.label, count: 0, droppable: true, cards: [] }))
    : [];

  const changeGroup = (fieldId: string): void => {
    const field = entity.fields.find((f) => f.id === fieldId);
    const label = field?.label ?? fieldId;
    let count: number | undefined;
    if (field) {
      if (field.type === "select" || field.type === "boolean") count = boardColumns(field).length;
      else if (field.type === "reference") {
        const state = targets.get(field.entity);
        if (state?.status === "loaded") count = boardColumns(field, state.options).length;
      }
    }
    setChoice(fieldId);
    onGroupByChange?.(fieldId);
    announce(`Grouped by ${label}${count !== undefined ? `, ${count} columns` : ""}`);
  };

  const move = (recordId: string, columnId: string): void => {
    const record = loadedRecords?.find((r) => r.id === recordId);
    if (!record || !adapter || !editable || !canMoveColumn(record, groupField.id) || inFlight.current.has(recordId)) return;
    const title = recordTitle(record);
    const def = columnId === OTHER_COLUMN_DEF.id ? OTHER_COLUMN_DEF : columnDefs.find((c) => c.id === columnId);
    if (!def) return; // a stale column id (the grouping changed mid-gesture): ignore
    let plan;
    try {
      plan = moveCard(view, entity, groupField, record, def);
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
    setPending((p) => new Map(p).set(recordId, def.value));
    const endHold = recordActions.holdFocus(record, { moved: true }); // a deliberate move: focus follows the card to its new place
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
        announce(`Moved ${title} to ${def.label}`);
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

  const notices: string[] = [];
  if (cards?.status === "loaded" && cards.truncated) {
    notices.push(`Showing the first ${NUMBER.format(cards.records.length)} of ${NUMBER.format(cards.total)} cards. Narrow the filter.`);
  }
  if (isReference && targetState?.status === "loaded" && targetState.more) {
    notices.push(`Showing ${NUMBER.format(targetState.options.length)} of ${NUMBER.format(targetState.total)} ${groupField.label} columns. Cards for the others are in Other.`);
  }
  const notice = notices.length > 0 ? <p data-yadad-board-notice="">{notices.join(" ")}</p> : undefined;

  // Card 113: a board with no cards says why, as the table does. The view's own fixed filter is not
  // the viewer's doing (card 112's rule on tables): a filter that matches nothing on its own gets
  // `emptyText`, or "No cards yet." without one. A board has no quick filters and no saved filters,
  // so the one thing that makes "match the filters" true is an optional param with a value the
  // view's filter reads — a search box outside the view. Loading, a failed load and a missing
  // param keep their own words.
  const narrowedByParam = view.params?.some((p) => p.optional === true && ready.values.has(p.id)) === true;
  const emptyMessage =
    cards?.status === "loaded" && cards.records.length === 0
      ? narrowedByParam
        ? "No cards match the filters."
        : view.emptyText !== undefined && cards.total === 0
          ? view.emptyText
          : "No cards yet."
      : undefined;

  if (cards?.status === "failed") {
    return (
      <div data-yadad-board-view={view.id} tabIndex={-1}>
        <div data-yadad-board-load-error="">
          <LoadFailure registry={registry} failure={cards.failure} always onRetry={() => setReloads((n) => n + 1)} />
        </div>
      </div>
    );
  }

  const referenceFailed = isReference && targetState?.status === "failed";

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
    <div data-yadad-board-view={view.id} tabIndex={-1} {...(editing ? { hidden: true } : {})}>
      {referenceFailed && (
        <div data-yadad-board-targets-error="">
          <ErrorSummary errors={[{ path: "", code: "invalid-value", message: `Could not load the ${groupField.label} columns: ${targetState.message}`, hint: "Retry, or switch to another grouping." }]} />
          <Button label="Retry" type="button" variant="secondary" disabled={false} onPress={() => setTargetReloads((n) => n + 1)} />
        </div>
      )}
      {errors.length > 0 && <ErrorSummary errors={[...errors]} />}
      {emptyMessage !== undefined && <p data-yadad-board-empty="">{emptyMessage}</p>}
      <Board
        label={view.title ?? entity.id}
        groupChoices={view.groupBy.map((g) => {
          const field = entity.fields.find((f) => f.id === g.field);
          return { field: g.field, label: field?.label ?? g.field };
        })}
        groupField={activeId}
        columns={referenceFailed ? [] : columns}
        {...(hiddenColumns.length > 0 && !referenceFailed ? { hiddenColumns } : {})}
        loading={loading}
        {...(notice ? { notice } : {})}
        {...(announcement ? { announcement } : {})}
        onGroupBy={changeGroup}
        {...(onOpen ? { onOpenCard: (id: string) => { const record = loadedRecords?.find((r) => r.id === id); if (record) onOpen(record); } } : {})}
        {...(editable ? { onMove: move } : {})}
      />
      {recordActions.failures !== undefined && <ErrorSummary errors={recordActions.failures} />}
      {recordActions.dialog}
    </div>
    </>
  );
}
