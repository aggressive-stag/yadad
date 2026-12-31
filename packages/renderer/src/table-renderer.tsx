import { MAX_ROW_ACTION_DEPTH, conditionFields, isParamRef, isReservedIdField, jsonPointer } from "@yadad/core";
import type { Condition, DataAdapter, DataRecord, DocumentError, EntityDocument, Field, FieldValue, FormView, PageNotice, ParamValues, RecordValues, ReferenceField, Registry, ResolvedViewer, SortSpec, TableColumnHeader, TableRow, TableRowGroup, TableView } from "@yadad/core";
import { applyParams, applyParamsToQuickFilters, bindFilter, bindingValues, canEditField, canUpdate, columnEditable, draftBasis, draftWas, editFormOffered, compareCells, emptyFormState, formatNumberValue, groupSort, initialQuickFilters, neighbourQuery, quickRangeKey, resolveRelativeDates, restoreDraft, rowActionVisible, rowGroups, sameFieldValue, setTypedValue, submitEdit, unseenChanges, visibleColumns, withoutUnchanged, fieldWithUnit, numberUnit } from "@yadad/runtime";
import type { CompareCell, CompareEdge, DraftStore, FormState, ReadyParams, RestoredDraft } from "@yadad/runtime";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FocusEvent, ReactNode, RefObject } from "react";
import { FormRenderer } from "./form-renderer.js";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";
import { followsClock, useClock, useRollover } from "./relative.js";
import type { DocumentSet } from "./document-set.js";
import { checkViewSetup } from "./setup.js";
import { instantRangeBounds, localToInstant, LOCAL_DATETIME_PATTERN, REFERENCE_OPTION_LIMIT } from "@yadad/runtime";
import { renderDisplay, renderInput } from "./fields.js";
import { isFormattedNumber, numberTextErrors } from "./number-entry.js";
import type { FieldFormatting } from "./fields.js";
import { plainText, useReferenceFilterChoices, useReferences } from "./references.js";
import { fieldBindings, opensThroughHost, useHostRowAction } from "./row-open.js";
import type { OpenTarget } from "./row-open.js";
import { DrillHeadingView, headingChip } from "./drill-heading.js";
import type { DrillHeading } from "./drill-heading.js";
import type { ReferenceFilterChoicesState } from "./references.js";
import { useViewerSetup } from "./viewer.js";
import { heldUnits, relabelledNumbers, stampTyped, useUnits, withTypedUnit, withUnits, withUnitText } from "./units.js";
import { useContentStable } from "./use-stable.js";
import { recordActionSetupErrors, useRecordActions } from "./record-actions.js";
import { rowDeleteSetupErrors, useRowDelete } from "./row-delete.js";
import { ParamsGate, useParamScope } from "./params.js";
import { sameContent } from "./use-stable.js";
import { applyWrite, rebaseHeld, useRecordWrites } from "./record-writes.js";
import { useRefetchTick } from "./refetch.js";
import { UnseenNote } from "./unseen-note.js";

export interface TableRendererProps {
  /**
   * The page the table opens on, from 1. Read once, when the table appears; offset paging only. It is how the
   * state grid shows a page that starts in a continued group (RFC 0013 item 5).
   */
  readonly initialPage?: number | undefined;
  readonly entity: EntityDocument;
  readonly view: TableView;
  readonly registry: Registry<ReactNode>;
  /** Host-provided adapters, looked up by the view's `dataSource` key. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /**
   * The documents of the target entities of the entity's reference fields,
   * by id. Labels and picker options are loaded from the table's own data source.
   */
  readonly entities?: ReadonlyMap<string, EntityDocument>;
  /**
   * The values of the view's `params` (RFC 0013 item 1), by id. The view reads the ids it declares and ignores
   * the rest, so one object can serve a whole page. While a required one is missing the view shows
   * "<label>: nothing chosen yet." and sends no query.
   */
  readonly params?: ParamValues;
  /** Change this to reload rows, e.g. after a form saves a record. */
  readonly reloadKey?: unknown;
  /**
   * Card 120: re-read the records every this many milliseconds, so the table
   * notices what changed elsewhere — a record another session removed, a value
   * edited in another tab — without the host polling and bumping `reloadKey` by
   * hand. Unset, the table reads on mount and when its query, `reloadKey` or a
   * write changes, never on a timer. A refetch keeps the rows on screen until
   * the new ones land and never discards an open edit's draft.
   */
  readonly refetchInterval?: number;
  /**
   * Card 120: re-read the records when the window gains focus, the way a host
   * notices a record another tab changed after the user comes back. Unset,
   * focus does nothing. Like `refetchInterval`, a refetch never discards an
   * open edit's draft.
   */
  readonly refetchOnFocus?: boolean;
  /**
   * The other documents in the set. Needed when the view has a `rowAction`: the
   * target table and its entity are looked up here.
   */
  readonly documents?: DocumentSet;
  /**
   * Who is viewing (RFC 0006), from `resolveViewer`. Columns, in-place editing
   * and the row action the viewer may not use are not offered. Without it, a
   * renderer with `documents` uses the viewer document's defaults; a table that
   * reads a viewer fact and cannot find the document shows an error.
   */
  readonly viewer?: ResolvedViewer;
  /** The viewer's locale and zone for datetime fields (RFC 0007); absent, the environment's. */
  readonly formatting?: FieldFormatting;
  /**
   * The clock for relative dates in the view's filter ("today"). Absent, the
   * current time, read at each load. A dashboard passes its own `now` here.
   */
  readonly now?: Date;
  /**
   * Called once after each **successful user-initiated write** made inside this
   * renderer: an in-place edit, a record action. Never on load or reload. A
   * dashboard passes it to every widget in a cell so the others (counts, stats)
   * can refresh — a reload does not call it, so passing a bump down cannot loop.
   */
  readonly onChanged?: () => void;
  /**
   * Opt-in drafts for in-place edits, the same shape and meaning as the
   * form's: unsaved input in an open row edit is kept in the store
   * (debounced, default 400 ms) under the view id and the record id, and
   * restored when that row's edit is opened again, until it is saved or
   * cancelled. A refused save keeps the draft.
   */
  readonly drafts?: { readonly store: DraftStore; readonly debounceMs?: number };
  /**
   * Which named saved filter (RFC 0009 item 5) is lit: one of the view's
   * `filters` ids. The renderer never stores it — the host owns which chip is
   * pressed and persists that choice; this is query shape joined to the query.
   * Its condition is ANDed with the view's fixed filter and the quick filters.
   */
  readonly savedFilter?: string;
  /** Called with the chip's id, or undefined when the lit chip is pressed again. */
  readonly onSavedFilterChange?: (id: string | undefined) => void;
  /**
   * The drill-down the viewer is in (RFC 0010 item 1), one entry per hop from
   * the top-level table: the target view's id and the clicked row's bound
   * values by the target field id (`rowAction.bind[].to`), as text. Supplied,
   * the host owns the drill: the renderer renders it and reports every push
   * and Back through `onDrillChange`, so a URL can hold it. Each level is
   * re-validated through the same checks a click goes through; at the first
   * level that fails the renderer stops there, reports the valid prefix and
   * shows a polite notice. Unset, the renderer keeps its own stack.
   */
  readonly drill?: readonly DrillStep[];
  /** Called with the whole drill after a push, a Back, or a stale `drill` was cut back to its valid prefix. */
  readonly onDrillChange?: (drill: readonly DrillStep[]) => void;
  /**
   * Called when a row action with `{ field, param }` bindings is pressed (RFC 0013 item 2): show `target.view`
   * with `target.params`. Without it such rows are plain (one console warning). `to` bindings never call it.
   */
  readonly onOpen?: (target: OpenTarget) => void;
  /**
   * Called with the record the `addForm` made, after a successful save (card 114): the host can then open
   * the new record's view, e.g. "Track for the new record". It is beside the panel closing and the rows
   * reloading, not instead of them. Never called for an edit form's save.
   */
  readonly onAdded?: (record: DataRecord) => void;
}

/** One hop of a drill: the opened view and the clicked row's bound values, by target field id, as text. */
export interface DrillStep {
  readonly viewId: string;
  readonly bindings: Readonly<Record<string, string>>;
}

/** What the table shows for a row's action: its accessible name and what happens on activation. */
interface RowActionHandle {
  readonly label: (record: DataRecord) => string;
  readonly open: (record: DataRecord) => void;
  /** The record's bound values as a drill step holds them, to match a restored level to its row. */
  readonly bindings: (record: DataRecord) => Readonly<Record<string, string>>;
}

interface TableBodyProps extends Omit<TableRendererProps, "documents" | "viewer"> {
  /** Where a `param` row action looks its target up. */
  readonly actionDocuments?: DocumentSet | undefined;
  /** The view's resolved params; `params` is what the add and edit forms are given. */
  readonly ready: ReadyParams;
  /** RFC 0008 item 4: the "Add" control for the view's `addForm` (top level only); the panel opens under the table. */
  readonly add?: ReactNode;
  /** The add form's panel, when open. */
  readonly addPanel?: ReactNode;
  /** Bumped when the add form saves: reloads rows beside the host's reloadKey. */
  readonly reloadSignal?: number;
  /** Card 120: the refetch tick from `useRefetchTick`, folded into the load so a timer or focus re-reads the records. */
  readonly refetchTick?: number;
  readonly viewer: ResolvedViewer;
  /** Replaces the view's own fixed filter: the target's filter with the row bindings applied. */
  readonly baseFilter?: Condition | undefined;
  /** Fields whose quick filters are hidden because a row action fixed them. */
  readonly lockedFields?: readonly string[];
  readonly rowAction?: RowActionHandle | undefined;
  /** Problems with the row action itself (unknown or non-table target). */
  readonly extraErrors?: readonly DocumentError[];
  /** Card 99: the view's resolved `editForm`; rows get an Edit button that opens their record in it. */
  readonly editForm?: FormView | undefined;
  /** The document set the edit form's viewer defaults come from. */
  readonly formDocuments?: DocumentSet | undefined;
}

/** One level of the in-container back stack: the table shown, and how the viewer got here. */
interface Level {
  readonly view: TableView;
  readonly entity: EntityDocument;
  /** The target's own filter with the clicked row's bindings applied. */
  readonly baseFilter?: Condition | undefined;
  readonly lockedFields: readonly string[];
  /** The heading: what this level shows. */
  readonly heading?: DrillHeading;
  /** The record whose action opened this level, to return focus to on Back. */
  readonly originRow?: string;
  /** The step that leads to this level, as a controlled `drill` holds it. */
  readonly step?: DrillStep;
}

const DEFAULT_PAGE_SIZE = 25;
/** Not a valid field id (they start with a letter), so it can never collide with one. */
const ACTIONS_COLUMN = "_actions";

interface Editing {
  readonly record: DataRecord;
  readonly state: FormState;
  /** The params the edit was last seen listed under. */
  readonly at: Asked;
  /** What the typed fields were typed over; a typed field missing from it is not known (card 110u). */
  readonly was: RecordValues;
  /** The version a restored draft was typed on. */
  readonly version?: string;
  /** The save was refused because the record changed: offer to load it. */
  readonly conflict?: boolean | undefined;
  /** The fields that came back different, once the latest record was loaded: all of them, the typed ones replaced by a save. */
  readonly changed?: readonly string[] | undefined;
}

/** What rows were read for: the params' values and how often the clock has changed a value. Either makes them someone else's rows. */
interface Asked {
  readonly ready: ReadyParams;
}

type Rows =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly filter: Condition | undefined; readonly for: Asked; readonly read: unknown; readonly items: readonly DataRecord[]; readonly previous?: DataRecord | undefined; readonly total?: number; readonly next?: string | null; readonly notice?: PageNotice }
  | { readonly status: "failed"; readonly for: Asked; readonly failure: Failure };

const LOADING: Rows = { status: "loading" };

/**
 * Renders a table view: rows from the data adapter, sortable column headers,
 * paging, and in-place editing of the columns the view marks editable. The
 * table chrome, cells, editors and buttons all come from the registry.
 *
 * With a `rowAction`, every row gets an "Open ..." button that replaces the
 * table, in the same container, with the target table filtered by that row
 * and a Back button. Earlier tables stay mounted (hidden), so Back restores
 * their page, sort and quick filters.
 */
export function TableRenderer({ params, ...props }: TableRendererProps): ReactNode {
  const { resolved, pass, derived } = useParamScope(props.view, params, props.now);
  return <ParamsGate resolved={resolved} derived={derived}>{(ready) => <TableLevels {...props} ready={ready} {...(pass ? { params: pass } : {})} />}</ParamsGate>;
}

/** The table and the drill levels opened from it; `ready` is the top table's params. */
function TableLevels({ ready, params, entity: entityProp, view: viewProp, registry, dataSources: dataSourcesProp, entities: entitiesProp, reloadKey, refetchInterval, refetchOnFocus, documents: documentsProp, viewer: viewerProp, formatting, now, onChanged, drafts, savedFilter, onSavedFilterChange, drill: drillProp, onDrillChange, onOpen, onAdded, initialPage }: TableRendererProps & { readonly ready: ReadyParams }): ReactNode {
  // Card 120: one tick for the whole table (every level), grown by the host's timer/focus triggers.
  const refetchTick = useRefetchTick(refetchInterval, refetchOnFocus);
  const entity = useContentStable(entityProp);
  const view = useContentStable(viewProp);
  const dataSources = useContentStable(dataSourcesProp);
  const entities = useContentStable(entitiesProp);
  const documents = useContentStable(documentsProp);
  const drill = useContentStable(drillProp);
  const { viewer, error: viewerError } = useViewerSetup(viewerProp, view, documents);
  const [privateStack, setPrivateStack] = useState<readonly Level[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  const afterRender = useRef<(() => void) | undefined>(undefined);
  const { Button, ErrorSummary } = registry.layout;
  const refEntities = entities ?? documents?.entities;

  const top0: Level = { view, entity, baseFilter: view.filter, lockedFields: [] };
  // A supplied drill is re-validated level by level; `valid` is the prefix that resolved.
  const controlled = drill !== undefined;
  // Levels derived from a step are kept by the step's content (view id + bindings), so a step that did
  // not change keeps the same filter object and its loaded rows when another hop opens.
  const levelCache = useRef<{ inputs: readonly unknown[]; byKey: Map<string, Level> }>({ inputs: [], byKey: new Map() });
  const derived = useMemo(() => {
    const levels: Level[] = [];
    if (!drill) return { levels, failed: false };
    const inputs = [documents, viewer, view, entity, formatting?.locale];
    if (levelCache.current.inputs.length !== inputs.length || inputs.some((v, i) => v !== levelCache.current.inputs[i])) {
      levelCache.current = { inputs, byKey: new Map() };
    }
    const cache = levelCache.current.byKey;
    const kept = new Map<string, Level>();
    let parent = top0;
    let path = "";
    for (let i = 0; i < drill.length; i++) {
      const step = drill[i];
      path += `${JSON.stringify([step?.viewId, Object.entries(step?.bindings ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))])}/`;
      const next = cache.get(path) ?? (step && documents && viewer ? levelFromBindings(parent, i, step, documents, viewer, formatting?.locale) : undefined);
      if (!next) return { levels, failed: true };
      kept.set(path, next);
      levels.push(next);
      parent = next;
    }
    levelCache.current.byKey = kept;
    return { levels, failed: false };
  }, [drill, documents, viewer, view, entity, formatting?.locale]);
  const stack: readonly Level[] = controlled ? derived.levels : privateStack;
  const [notice, setNotice] = useState(false);
  const failed = controlled && derived.failed;
  const validCount = derived.levels.length;
  useEffect(() => {
    if (!failed) return;
    setNotice(true);
    onDrillChange?.(derived.levels.map((l) => l.step as DrillStep));
  }, [failed, validCount]);

  useEffect(() => {
    const run = afterRender.current;
    afterRender.current = undefined;
    run?.();
  }, [stack]);

  const levels: readonly Level[] = [top0, ...stack];
  const top = levels.length - 1;

  /** The row action of the table at `index` in the stack, with problems found while resolving its target. */
  const resolveAction = (index: number): Pick<TableBodyProps, "rowAction" | "extraErrors"> => {
    const level = levels[index];
    const action = level?.view.rowAction;
    if (!level || !action || opensThroughHost(action)) return {}; // a `param` action is the level's own business
    const fail = (message: string, hint: string): Pick<TableBodyProps, "extraErrors"> => ({ extraErrors: [{ path: "/rowAction/open", code: "invalid-value", message, hint }] });
    const target = documents?.views.get(action.open);
    if (!documents) return fail(`View "${level.view.id}" has a row action, but no documents were passed to look up "${action.open}".`, "Pass the document set as the documents prop.");
    if (!target || target.kind !== "table") return fail(`Row action opens "${action.open}", which is not a table view in the document set.`, "Point rowAction.open at a table view, or load that view.");
    const targetEntity = documents.entities.get(target.entity);
    if (!targetEntity) return fail(`View "${target.id}" is for entity "${target.entity}", which is not loaded.`, "Load that entity document.");
    if (index >= MAX_ROW_ACTION_DEPTH) return {}; // the validator caps chains; never nest deeper at run time
    if (!rowActionVisible(action, viewer)) return {}; // hidden for this viewer: rows are plain rows
    const text = (record: DataRecord, field: string): string => {
      const value = bindingValues(record, level.entity)[field];
      return value === undefined || value === null || value === "" ? "" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
    };
    const bind = fieldBindings(action);
    const first = bind[0];
    return {
      rowAction: {
        label: (record) => {
          // Names are read by people: a formatted number is written as its cell writes it.
          const named = (id: string): string => {
            const field = level.entity.fields.find((f) => f.id === id);
            const value = record.values[id];
            const written = field !== undefined && isFormattedNumber(field) && typeof value === "number" ? formatNumberValue(value, field.format, formatting?.locale) : text(record, id);
            return field?.type === "number" ? withUnitText(written, field, numberUnit(level.entity, field, record.values, viewer)) : written;
          };
          const bound = first ? named(first.field) : "";
          const here = named(level.view.columns[0]?.field ?? "");
          const name = target.title ?? target.id;
          return `Open ${name}${bound ? ` — ${bound}` : ""}${here && here !== bound ? ` (${here})` : ""}`;
        },
        bindings: (record) => Object.fromEntries(bind.map((b) => [b.to, text(record, b.field)])),
        open: (record) => {
          const bindings = Object.fromEntries(bind.map((b) => [b.to, text(record, b.field)]));
          const opened = levelFromBindings(level, index, { viewId: action.open, bindings }, documents, viewer, formatting?.locale);
          if (!opened) return;
          const next: Level = { ...opened, originRow: record.id };
          afterRender.current = () => {
            const headings = containerRef.current?.querySelectorAll<HTMLElement>("[data-yadad-drill-heading]");
            headings?.[headings.length - 1]?.focus();
          };
          setNotice(false);
          if (!controlled) setPrivateStack((s) => [...s, next]);
          onDrillChange?.([...stack, next].map((l) => l.step as DrillStep));
        },
      },
    };
  };

  /** Card 99: the form a level's `editForm` names, or the problem with it. */
  const resolveEditForm = (level: Level): Pick<TableBodyProps, "editForm" | "extraErrors" | "formDocuments"> => {
    const id = level.view.editForm;
    if (id === undefined) return {};
    const fail = (message: string, hint: string): Pick<TableBodyProps, "extraErrors"> => ({ extraErrors: [{ path: "/editForm", code: "invalid-value", message, hint }] });
    if (!documents) return fail(`View "${level.view.id}" edits records in a form, but no documents were passed to look up "${id}".`, "Pass the document set as the documents prop.");
    const formView = documents.views.get(id);
    if (!formView || formView.kind !== "form") return fail(`editForm "${id}" is not a form view in the document set.`, "Point editForm at a form view, or drop it.");
    if (formView.entity !== level.entity.id) return fail(`Edit form "${formView.id}" is for entity "${formView.entity}", not "${level.entity.id}".`, "The edit form must be over the table's own entity.");
    if (formView.repeat === "batch") return fail(`Edit form "${formView.id}" is a batch composer, which only creates records.`, "Point editForm at a form without repeat.");
    if (!dataSources.has(formView.dataSource)) return fail(`Edit form "${formView.id}" uses data source "${formView.dataSource}", which was not provided.`, "Provide that data source in dataSources.");
    return { editForm: formView, formDocuments: documents };
  };

  const back = (): void => {
    const closing = levels[top];
    const index = top - 1;
    if (!closing || index < 0) return;
    const rowId = closing.originRow;
    const wanted = closing.step?.bindings;
    afterRender.current = () => {
      const root = containerRef.current;
      if (!root) return;
      if (rowId !== undefined) {
        root.querySelectorAll<HTMLElement>(`[data-yadad-drill-level="${index}"] [data-yadad-row-open="${rowId}"] button`)[0]?.focus();
        return;
      }
      // A restored level has no origin row: find the row whose bound values are the popped step's.
      if (wanted) {
        for (const span of root.querySelectorAll<HTMLElement>(`[data-yadad-drill-level="${index}"] [data-yadad-row-open]`)) {
          let bound: Record<string, string> = {};
          try {
            bound = JSON.parse(span.getAttribute("data-yadad-row-bindings") ?? "{}") as Record<string, string>;
          } catch {
            continue;
          }
          const keys = Object.keys(wanted);
          if (keys.length > 0 && keys.every((k) => bound[k] === wanted[k])) {
            const button = span.querySelector<HTMLElement>("button");
            if (button) {
              button.focus();
              return;
            }
          }
        }
      }
      // Otherwise the table's heading (a drilled level has one), else the container.
      const level = root.querySelector<HTMLElement>(`[data-yadad-drill-level="${index}"]`);
      (level?.querySelector<HTMLElement>("[data-yadad-drill-heading]") ?? root).focus();
    };
    setNotice(false);
    if (!controlled) setPrivateStack((s) => s.slice(0, -1));
    onDrillChange?.(stack.slice(0, -1).map((l) => l.step as DrillStep));
  };

  // RFC 0008 item 4 (addForm): "Add" under the top-level table opens the named form view inline;
  // a save closes the panel and reloads the rows. It is rowAction.open in the create direction.
  const [adding, setAdding] = useState(false);
  const [addSaves, setAddSaves] = useState(0);
  if (viewerError) return <ErrorSummary errors={[viewerError]} />;

  const addControl = (): { add: ReactNode; addPanel?: ReactNode } | undefined => {
    if (view.addForm === undefined) return undefined;
    const fail = (message: string, hint: string): { add: ReactNode } => ({ add: <ErrorSummary errors={[{ path: "/addForm", code: "invalid-value", message, hint }]} /> });
    const formView = documents?.views.get(view.addForm);
    if (!documents) return fail(`View "${view.id}" offers an add form, but no documents were passed to look up "${view.addForm}".`, "Pass the document set as the documents prop.");
    if (!formView || formView.kind !== "form") return fail(`Add form opens "${view.addForm}", which is not a form view in the document set.`, "Point addForm at a form view, or drop it.");
    if (formView.entity !== entity.id) return fail(`Add form "${formView.id}" is for entity "${formView.entity}", not "${entity.id}".`, "The add form must be over the table's own entity.");
    if (!dataSources.has(formView.dataSource)) return fail(`Add form "${formView.id}" uses data source "${formView.dataSource}", which was not provided.`, "Provide that data source in dataSources.");
    // Add creates (RFC 0013 item 4): a form that can also edit is never told which record.
    const named = formView.record?.param;
    const addParams = named === undefined || params === undefined ? params : Object.fromEntries(Object.entries(params).filter(([id]) => id !== named));
    return {
      add: (
        // The card's `view.addForm.button` premise rotted (addForm is the form view's id, a string);
        // the RFC body's own affordance is "Add {entity}".
        <Button label={`Add ${entity.id}`} type="button" variant="secondary" disabled={false} aria-expanded={adding} onPress={() => setAdding((a) => !a)} />
      ),
      ...(adding
        ? {
            addPanel: (
              <div data-yadad-add-form={formView.id}>
                <FormRenderer
                  entity={entity}
                  view={formView}
                  {...(addParams ? { params: addParams } : {})}
                  {...(now ? { now } : {})}
                  registry={registry}
                  dataSources={dataSources}
                  {...(refEntities ? { entities: refEntities } : {})}
                  documents={documents}
                  viewer={viewer}
                  {...(drafts !== undefined ? { drafts } : {})}
                  {...(formatting ? { formatting } : {})}
                  onSaved={(record) => {
                    setAdding(false);
                    setAddSaves((n) => n + 1);
                    onChanged?.();
                    // Card 114: hand the record the add form made to the host, so it can go on to it
                    // ("Track for the new record"). Beside the close and the reload, never instead.
                    onAdded?.(record);
                  }}
                />
              </div>
            ),
          }
        : {}),
    };
  };
  const addParts = levels.length === 1 ? addControl() : undefined;

  return (
    <div ref={containerRef} tabIndex={-1} data-yadad-drill={view.id}>
      {notice && <div role="status" data-yadad-drill-notice="">That drill-down is no longer available, so you are back where it stopped being valid.</div>}
      {levels.map((level, i) => (
        <div key={`${i}:${level.view.id}`} data-yadad-drill-level={i} {...(i === top ? {} : { hidden: true })}>
          {i > 0 && (
            <div data-yadad-drill-header="">
              <Button label="Back" type="button" variant="secondary" disabled={false} onPress={back} />
              <h2 tabIndex={-1} data-yadad-drill-heading="">
                {level.heading === undefined ? null : <DrillHeadingView heading={level.heading} adapter={dataSources.get(level.view.dataSource)} entities={refEntities} reloadKey={reloadKey} />}
              </h2>
            </div>
          )}
          <TableLevel
            topReady={i === 0 ? ready : undefined}
            params={params}
            entity={level.entity}
            view={level.view}
            registry={registry}
            dataSources={dataSources}
            viewer={viewer}
            {...(refEntities ? { entities: refEntities } : {})}
            reloadKey={reloadKey}
            refetchTick={refetchTick}
            {...(i === 0 && addParts ? { ...addParts, reloadSignal: addSaves } : {})}
            {...(i === 0 && initialPage !== undefined ? { initialPage } : {})}
            baseFilter={level.baseFilter}
            lockedFields={level.lockedFields}
            {...(formatting ? { formatting } : {})}
            {...(now ? { now } : {})}
            {...(onChanged ? { onChanged } : {})}
            {...(drafts !== undefined ? { drafts } : {})}
            {...(savedFilter !== undefined ? { savedFilter } : {})}
            {...(onSavedFilterChange !== undefined ? { onSavedFilterChange } : {})}
            {...(documents ? { actionDocuments: documents } : {})}
            {...(onOpen ? { onOpen } : {})}
            {...mergeResolved(resolveAction(i), resolveEditForm(level))}
          />
        </div>
      ))}
    </div>
  );
}

/** One level's table. The top one's params are already resolved; an opened one resolves its own from what the top passes down. */
function TableLevel({ topReady, params, ...props }: Omit<TableBodyProps, "ready" | "params"> & { readonly topReady: ReadyParams | undefined; readonly params: ParamValues | undefined }): ReactNode {
  return topReady !== undefined ? <TableBody {...props} ready={topReady} {...(params ? { params } : {})} /> : <OpenedLevel {...props} params={params} />;
}

function OpenedLevel({ params, ...props }: Omit<TableBodyProps, "ready" | "params"> & { readonly params: ParamValues | undefined }): ReactNode {
  const { resolved, pass, derived } = useParamScope(props.view, params, props.now);
  return <ParamsGate resolved={resolved} derived={derived}>{(ready) => <TableBody {...props} ready={ready} {...(pass ? { params: pass } : {})} />}</ParamsGate>;
}

/** Both resolutions can report a problem; keep every one. */
function mergeResolved(a: Pick<TableBodyProps, "rowAction" | "extraErrors">, b: Pick<TableBodyProps, "editForm" | "extraErrors" | "formDocuments">): Pick<TableBodyProps, "rowAction" | "extraErrors" | "editForm" | "formDocuments"> {
  const errors = [...(a.extraErrors ?? []), ...(b.extraErrors ?? [])];
  return { ...a, ...b, ...(errors.length > 0 ? { extraErrors: errors } : {}) };
}

function TableBody({ ready, params, entity, view, viewer, registry, dataSources, entities, reloadKey, reloadSignal, refetchTick, baseFilter, lockedFields = [], rowAction, extraErrors = [], editForm, formDocuments, formatting, now, onChanged, drafts, add, addPanel, savedFilter, onSavedFilterChange, actionDocuments, onOpen, initialPage = 1 }: TableBodyProps): ReactNode {
  const tableId = useId();
  const hostRow = useHostRowAction(view.id, entity, view.rowAction, actionDocuments, viewer, onOpen);
  const [sort, setSort] = useState<readonly SortSpec[]>(view.sort ?? []);
  const [page, setPage] = useState(() => Math.max(0, Math.floor(initialPage) - 1));
  // RFC 0007 cursor paging: the cursors visited so Previous works without backward cursors.
  // Keyed by the query signature; a sort, quick filter or page-size change is a new signature and clears the stack.
  const [paging, setPaging] = useState<Paging>(NEW_QUESTION);
  // Read in the load effect without re-triggering it: the stack updates after every load.
  const pagingRef = useRef(paging);
  pagingRef.current = paging;
  const [loaded, setRows] = useState<Rows>(LOADING);
  // One extra row beyond the page edge per `to` compare column (RFC 0007), loaded beside the page and never displayed.
  const [edges, setEdges] = useState<Readonly<Record<string, CompareEdge | undefined>>>({});
  // RFC 0013 item 8: which unit each number is in.
  const units = useUnits(entity, viewer);
  const [editing, setEditing] = useState<Editing | undefined>(undefined);
  const store = drafts?.store;
  const debounceMs = drafts?.debounceMs ?? 400;
  const [restored, setRestored] = useState<RestoredDraft | undefined>(undefined);
  // Only input typed in this session is written back, so restoring alone never touches the stored draft (the form's rule).
  const typed = useRef(false);
  const [saving, setSaving] = useState(false);
  const [reloads, setReloads] = useState(0);
  // Card 99: the record open in the edit form, which takes the table's place (the table stays mounted, hidden).
  const [formRecord, setFormRecord] = useState<DataRecord | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const formHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusTo = useRef<string | undefined>(undefined);
  const formOpen = formRecord !== undefined;
  const headingFocused = useRef(false);
  useEffect(() => {
    if (formOpen) {
      // Once per opening: a view shown again after a missing param must not take focus from the host's control.
      if (!headingFocused.current) formHeadingRef.current?.focus();
      headingFocused.current = true;
      return;
    }
    headingFocused.current = false;
    const id = returnFocusTo.current;
    returnFocusTo.current = undefined;
    if (id === undefined) return;
    const rows = rootRef.current?.querySelectorAll<HTMLElement>("[data-yadad-row-edit]") ?? [];
    for (const row of rows) if (row.getAttribute("data-yadad-row-edit") === id) row.querySelector<HTMLElement>("button")?.focus();
  }, [formOpen]);
  // A quick filter's default may read a param: it says where the filter starts.
  const quickDefaults = useMemo(() => applyParamsToQuickFilters(view.quickFilters, ready), [view.quickFilters, ready]);
  const startView = useMemo((): TableView => (quickDefaults === view.quickFilters ? view : { ...view, quickFilters: quickDefaults ?? [] }), [view, quickDefaults]);
  const [quick, setQuick] = useState<RecordValues>(() => initialQuickFilters(startView, entity, viewerZone(formatting)));
  // The document's own starting point changed under a mounted table (an editor's preview): start from the new one.
  const startsFrom = JSON.stringify([view.sort ?? [], view.quickFilters ?? [], view.groupBy ?? null]);
  const [startedFrom, setStartedFrom] = useState(startsFrom);
  if (startsFrom !== startedFrom) {
    setStartedFrom(startsFrom);
    setSort(view.sort ?? []);
    setQuick(initialQuickFilters(startView, entity, viewerZone(formatting)));
    setPage(0);
  }
  // RFC 0010 item 10: a text quick filter shows what the viewer types at once but commits (and reloads) only after a pause.
  const [typedQuick, setTypedQuick] = useState<Readonly<RecordValues>>({});
  const typedTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const typedRef = useRef(typedQuick);
  typedRef.current = typedQuick;
  useEffect(() => {
    const timers = typedTimers.current;
    // Shown again after a missing param, with text whose pause was cut short: commit it now.
    const waiting = typedRef.current;
    if (Object.keys(waiting).length > 0) {
      setQuick((q) => ({ ...q, ...waiting }));
      setTypedQuick({});
    }
    return () => { for (const t of timers.values()) clearTimeout(t); timers.clear(); };
  }, []);
  // A new param value (RFC 0013 item 1): back to page 1 with no cursors, and the quick filters that start from a
  // param start from the new one. The viewer's sort and other quick filters stay. Done while rendering, so the
  // one load that follows already asks for page 1.
  const [seen, setSeen] = useState({ ready, quickDefaults });
  if (seen.ready !== ready) {
    setSeen({ ready, quickDefaults });
    setPage(0);
    setPaging((p) => ({ ...NEW_QUESTION, mode: p.mode }));
    const starts = (filters: typeof quickDefaults): RecordValues => initialQuickFilters({ ...view, quickFilters: filters ?? [] }, entity, viewerZone(formatting));
    const before = starts(seen.quickDefaults);
    const after = starts(quickDefaults);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !sameContent(before[k], after[k]));
    if (changed.length > 0) {
      for (const k of changed) clearTimeout(typedTimers.current.get(k));
      setTypedQuick((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !changed.includes(k))));
      setQuick((q) => ({ ...q, ...Object.fromEntries(changed.map((k) => [k, after[k] ?? null])) }));
    }
  }
  const changeTextQuick = (id: string, v: FieldValue | undefined): void => {
    const timers = typedTimers.current;
    const pending = timers.get(id);
    if (pending !== undefined) clearTimeout(pending);
    timers.delete(id);
    const commit = (): void => {
      timers.delete(id);
      setQuick((q) => ({ ...q, [id]: v ?? null }));
      setTypedQuick(({ [id]: _drop, ...rest }) => rest);
      setPage(0);
    };
    if (v === undefined || v === null || v === "") { commit(); return; } // clearing is immediate
    setTypedQuick((t) => ({ ...t, [id]: v }));
    timers.set(id, setTimeout(commit, QUICK_TEXT_DEBOUNCE_MS));
  };
  const shownColumns = useMemo(() => visibleColumns(view, viewer), [view, viewer]);

  const adapter = dataSources.get(view.dataSource);
  const pageSize = view.pageSize ?? DEFAULT_PAGE_SIZE;
  const zone = viewerZone(formatting);
  const nowMs = now?.getTime(); // a host may build a new Date on every render; the time is what counts
  // RFC 0009 item 5: the lit named filter joins the base before the quick filters do —
  // one `and` over the view's fixed filter and the saved condition, then combineFilters as-is.
  const savedCondition = savedFilter === undefined ? undefined : view.filters?.find((x) => x.id === savedFilter)?.condition;
  // Params become values before anything is joined or sent: no adapter ever sees a `{ param }`.
  const fixedBase = useMemo(() => applyParams(baseFilter, ready), [baseFilter, ready]);
  const fixedSaved = useMemo(() => applyParams(savedCondition, ready), [savedCondition, ready]);
  // Memoized: this is a dependency of `filter`, and `filter` of the load, so a new object each render reloads for ever.
  const joinedBase = useMemo((): Condition | undefined =>
    fixedSaved === undefined ? fixedBase
      : fixedBase === undefined ? fixedSaved
        : { op: "and", conditions: [fixedBase, fixedSaved] },
  [fixedBase, fixedSaved]);
  const filter = useMemo(() => combineFilters(startView, entity, quick, joinedBase, zone), [startView, entity, quick, joinedBase, zone]);
  // Card 112: a param that is a quick filter's `default` says where the view starts — the view's own
  // starting point, not a search box the viewer set. Collect those so `narrowedByParam` skips them.
  const quickStartParams = useMemo(() => {
    const ids = new Set<string>();
    for (const { default: def } of view.quickFilters ?? []) {
      if (def === undefined) continue;
      if (isParamRef(def)) { ids.add(def.param); continue; }
      if (typeof def === "object" && !Array.isArray(def)) {
        const range = def as { readonly from?: unknown; readonly to?: unknown };
        if (isParamRef(range.from)) ids.add(range.from.param);
        if (isParamRef(range.to)) ids.add(range.to.param);
      }
    }
    return ids;
  }, [view.quickFilters]);
  // An optional param with a value narrows like a filter the viewer set (a search box outside the view) —
  // unless the view starts a quick filter from it, which is the view's own starting point (card 112).
  const narrowedByParam = view.params?.some((p) => p.optional === true && ready.values.has(p.id) && !quickStartParams.has(p.id)) === true;
  // Card 112: a quick filter at its starting value — its `default`, which may read a param — is the view's
  // own starting point, not the viewer's doing. Only a quick filter the viewer moved away from its start counts.
  const startQuick = useMemo(() => initialQuickFilters(startView, entity, zone), [startView, entity, zone]);
  const movedQuick = useMemo(() => {
    const out: Record<string, FieldValue> = {};
    for (const k of Object.keys(quick)) {
      const v = quick[k];
      if (v !== undefined && !sameContent(v, startQuick[k])) out[k] = v;
    }
    return out;
  }, [quick, startQuick]);
  // The view's own fixed filter is not the viewer's doing: only a quick filter the viewer moved, a lit saved
  // filter, a drill, or an active param makes "match the filters" true (card 112).
  const viewerFiltered = narrowedByParam || savedCondition !== undefined || lockedFields.length > 0 || combineFilters(startView, entity, movedQuick, undefined, zone) !== undefined;
  // RFC 0013 item 9: at the viewer's midnight, or when the page is shown again, the filter is resolved anew. Only a
  // changed value counts, and then the table treats it as a new question, like a changed param.
  const tick = useClock(followsClock(view, entity, baseFilter), zone, now);
  const epoch = useRollover(() => JSON.stringify(resolveRelativeDates(filter, now, { entity, timeZone: zone }) ?? null), filter, tick);
  const at = useMemo((): Asked => ({ ready }), [ready, epoch]);
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (seenEpoch !== epoch) {
    setSeenEpoch(epoch);
    // A cursor belongs to the old query.
    if (paging.mode === "cursor") {
      setPage(0);
      setPaging((p) => ({ ...NEW_QUESTION, mode: p.mode }));
    }
  }
  // Rows read for other params, or before the clock changed a value, are not this view's rows.
  const rows = loaded.status !== "loading" && loaded.for !== at ? LOADING : loaded;
  // Record actions (RFC 0007): buttons the component draws from TableRow.actions.
  const recordActions = useRecordActions({ entity, view, viewer, registry, adapter, reload: () => setReloads((n) => n + 1), ...(entities ? { entities } : {}), ...(formatting ? { formatting } : {}), ...(onChanged ? { onChanged } : {}), now, data: rows.status === "loaded" ? rows.read : undefined, shownFields: shownColumns.map((c) => c.field) });
  // Card 119: the row delete. The component draws the button and the dialog; the hook runs the DELETE.
  const rowDelete = useRowDelete({ entity, delete: view.delete, viewer, registry, adapter, reload: () => setReloads((n) => n + 1), ...(entities ? { entities } : {}), ...(formatting ? { formatting } : {}), ...(onChanged ? { onChanged } : {}), nameOf: (r) => recordName(r) });
  // RFC 0013 item 5: on a grouped table the group keys come first in the sort, and the viewer's sort orders
  // the rows inside a group. `sort` stays what the viewer chose.
  const groupBy = view.groupBy;
  const groupField = groupBy && entity.fields.find((f) => f.id === groupBy.field);
  const groupKeys = JSON.stringify(groupBy ?? null); // a host may build a new view object on every render
  const querySort = useMemo(() => (groupBy ? groupSort(groupBy, sort) : sort), [sort, groupKeys]);
  // The query signature: sort, filter and page size. A change is a new question — the cursor stack is cleared (RFC 0007).
  const sig = JSON.stringify([querySort, filter, pageSize]);

  // Every write through this data source puts its answer on screen at once, and moves an open edit on to the
  // version it answered (card 110o), never past a typed field that came back different.
  const writes = useRecordWrites(adapter, (write) => {
    if (write.entity !== entity.id) return;
    const written = (record: DataRecord | undefined): DataRecord | undefined => (record === undefined ? undefined : applyWrite([record], write)[0]);
    setRows((r) => (r.status === "loaded" ? { ...r, items: applyWrite(r.items, write), previous: written(r.previous) } : r));
    setPaging((p) => ({ ...p, lasts: p.lasts.map(written) }));
    const rebased = (e: Editing): Editing => {
      const record = rebaseHeld(entity.id, e.record, write, e.state.values);
      return record === e.record ? e : { ...e, record };
    };
    setEditing((e) => (e === undefined ? e : rebased(e)));
    setSetAside((m) => (m.size === 0 ? m : new Map([...m].map(([id, e]) => [id, rebased(e)]))));
  });

  useEffect(() => {
    if (!adapter) return;
    let current = true;
    const since = writes.mark(); // writes answered while this read is out are put into what it brings
    // Relative dates become fixed ones here, on every load, so adapters never see them and "today" stays today.
    const fixed = filter ? resolveRelativeDates(filter, nowMs !== undefined ? new Date(nowMs) : undefined, { entity, timeZone: zone }) : undefined;
    // RFC 0007: the first request has no cursor and offset 0; a visited page goes by its saved cursor.
    const visited = pagingRef.current;
    const cursor = page > 0 && visited.sig === sig ? visited.cursors[page] : undefined;
    const mainQuery = { sort: querySort, page: cursor !== undefined ? { cursor, limit: pageSize } : { offset: page * pageSize, limit: pageSize }, ...(fixed ? { filter: fixed } : {}) };
    // A `to` compare column needs the row just outside the page edge (RFC 0007): neighbourQuery widens the query,
    // and the extra row is kept for compareCells only — the page itself never shows it.
    const compareCols = shownColumns.filter((c) => c.compare !== undefined && entity.fields.some((f) => f.id === c.field && f.type === "text"));
    const prevCol = compareCols.find((c) => c.compare?.to === "previousRow");
    const nextCol = compareCols.find((c) => c.compare?.to === "nextRow");
    const prevLoad = prevCol !== undefined && page > 0 ? adapter.find(entity.id, neighbourQuery(mainQuery, prevCol)) : undefined;
    const nextLoad = nextCol !== undefined ? adapter.find(entity.id, neighbourQuery(mainQuery, nextCol)) : undefined;
    // A grouped table also needs the row before the page, to say that a heading continues (RFC 0013 item 5). A
    // cursor page remembers it from the page it came from. An offset page reads it with the page itself, so
    // grouping adds no read; only a page already at the protocol's largest limit reads it on its own.
    const remembered = cursor !== undefined ? visited.lasts[page] : undefined;
    const wantsPrevious = groupKeys !== "null" && page > 0 && cursor === undefined && prevLoad === undefined;
    const offset = page * pageSize;
    const widened = wantsPrevious && pageSize < PROTOCOL_LIMIT_MAX;
    const previousLoad = wantsPrevious && !widened ? adapter.find(entity.id, { ...mainQuery, page: { offset: offset - 1, limit: 1 } }) : undefined;
    const sent = widened ? { ...mainQuery, page: { offset: offset - 1, limit: pageSize + 1 } } : mainQuery;
    Promise.all([adapter.find(entity.id, sent), prevLoad, nextLoad, previousLoad]).then(
      ([answer, prev, next, alone]) => {
        if (!current) return;
        const result = widened ? { ...answer, items: answer.items.slice(1) } : answer;
        const before = widened ? answer.items[0] : cursor !== undefined ? remembered : (prev ?? alone)?.items[0];
        const previousRow = before !== undefined && before.id !== result.items[0]?.id ? before : undefined;
        if (result.items.length === 0 && page > 0) {
          // The page is gone: its last records were removed or left the filter. Go to the last one
          // that exists; "No records yet." and no pager would leave the viewer nowhere to go.
          setPage(result.total === undefined ? page - 1 : Math.min(page - 1, Math.max(0, Math.ceil(result.total / pageSize) - 1)));
          return;
        }
        setRows({ status: "loaded", for: at, filter, read: result, items: writes.apply(entity.id, since, result.items), previous: previousRow && writes.apply(entity.id, since, [previousRow])[0], ...(result.total !== undefined ? { total: result.total } : {}), ...(result.next !== undefined ? { next: result.next } : {}), ...(result.notice !== undefined ? { notice: result.notice } : {}) });
        // The response decides: total keeps offset paging; next with no total switches to cursors (RFC 0007).
        setPaging((prev) => {
          const base: Paging = prev.sig === sig ? prev : { ...NEW_QUESTION, sig };
          if (result.total !== undefined) return base.mode === "offset" && base === prev ? prev : { ...base, mode: "offset" };
          const mode = result.next != null || base.mode === "cursor" ? "cursor" : "offset";
          const cursors = [...base.cursors];
          cursors[page + 1] = result.next ?? undefined;
          const lasts = [...base.lasts];
          lasts[page + 1] = result.items.at(-1);
          return { sig, cursors, lasts, mode };
        });
        const nextEdgeRow = next?.items[pageSize];
        setEdges({
          ...(prevCol !== undefined ? { [prevCol.field]: prev !== undefined && prev.items[0] !== undefined && prev.items[0].id !== result.items[0]?.id ? { items: prev.items } : undefined } : {}),
          ...(nextCol !== undefined ? { [nextCol.field]: nextEdgeRow !== undefined ? { items: [nextEdgeRow] } : undefined } : {}),
        });
      },
      (error: unknown) => current && setRows({ status: "failed", for: at, failure: failureOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [adapter, entity.id, querySort, groupKeys, page, pageSize, filter, at, nowMs, zone, reloadKey, reloadSignal, refetchTick, reloads, shownColumns, units.key]);

  // Labels for the references on the loaded page; picker options only while a row is being edited.
  const referenceColumns = shownColumns.flatMap((c) => entity.fields.filter((f): f is ReferenceField => f.type === "reference" && f.id === c.field));
  // A grouped reference is drawn in headings, whether or not a column shows it.
  const labelled = groupField?.type === "reference" && !referenceColumns.some((f) => f.id === groupField.id) ? [...referenceColumns, groupField] : referenceColumns;
  const wants = rows.status !== "loaded" ? [] : rows.items.flatMap((record) => labelled.flatMap((field) => {
    const value = (editing?.record.id === record.id && field.id in editing.state.values ? editing.state.values[field.id] : undefined) ?? record.values[field.id];
    return typeof value === "string" && value !== "" ? [{ field, id: value }] : [];
  }));
  const editableReferences = editing ? referenceColumns.filter((f) => shownColumns.some((c) => c.field === f.id && f.readOnly !== true && columnEditable(c, viewer))) : [];
  const references = useReferences(adapter, entities, editableReferences, wants, reloadKey);
  // RFC 0011 item 3: a reference quick filter is a picker over the target's records.
  const referenceFilters = (view.quickFilters ?? []).flatMap((f) => entity.fields.filter((x): x is ReferenceField => x.type === "reference" && x.id === f.field && !lockedFields.includes(x.id)));
  const filterChoices = useReferenceFilterChoices(adapter, entities, referenceFilters, reloadKey);

  // An edit a changed param took off the list, by record id: kept until that record is listed again.
  const [setAside, setSetAside] = useState<ReadonlyMap<string, Editing>>(new Map());
  const rowFocus = useRowFocus(rootRef);

  // Entering edit mode moves focus to the row's first editable input.
  const editingId = editing?.record.id;
  const focusedEdit = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (editingId === focusedEdit.current) return;
    focusedEdit.current = editingId;
    if (editingId === undefined) return;
    const first = shownColumns.find((c) => columnEditable(c, viewer) && entity.fields.find((f) => f.id === c.field)?.readOnly !== true);
    if (!first) return;
    document.getElementById(`${tableId}-${editingId}-${first.field}`)?.focus();
  }, [editingId, tableId, shownColumns, viewer, entity]);

  // RFC 0007 compare columns: the word diff of each row against its comparator, by column. Diffing long
  // text is the slowest thing a table does, so only new rows pay for it, not every keystroke or click.
  const diffs = useMemo(() => {
    const items = rows.status === "loaded" ? rows.items : [];
    return new Map(shownColumns.flatMap((c) =>
      c.compare !== undefined && entity.fields.some((f) => f.id === c.field && f.type === "text") ? [[diffKey(c), compareCells(items, { field: c.field, compare: c.compare }, edges[c.field])] as const] : [],
    ));
  }, [rows, edges, shownColumns, entity]);

  /** An open row edit as it is stored. */
  const draftOf = ({ record, state, was, version }: Editing) => ({
    values: state.values,
    entityRevision: entity.revision,
    savedAt: Date.now(),
    ...draftBasis(entity, state.values, was, record, [version], formatting?.timeZone),
    ...(state.units ? { units: state.units } : {}),
  });
  /** The typed fields whose save would replace a value not shown yet (a restored draft, card 110u). */
  const unseenIn = ({ record, state, was }: Editing): readonly string[] =>
    unseenChanges(entity, state.values, was, record.values, formatting?.timeZone).filter((f) => canEditField(record, f));

  // Drafts (the form's rule): typed input in the open row edit is stored after a pause; a
  // restored draft alone never rewrites the store. An emptied edit clears the stored draft.
  useEffect(() => {
    if (!store || !editing || !typed.current) return;
    const { record, state } = editing;
    const timer = setTimeout(() => {
      if (Object.keys(state.values).length === 0) store.clear(view.id, record.id);
      else store.save(view.id, record.id, draftOf(editing));
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [store, debounceMs, view.id, entity.revision, editing]);

  // Save and Load are disabled while they run, which drops focus: a conflict puts it on the way forward,
  // and the loaded record puts it back into the edit.
  const conflicted = editing?.conflict === true;
  const changedFields = editing?.changed;
  useEffect(() => {
    if (conflicted) rootRef.current?.querySelector<HTMLElement>("[data-yadad-row-latest] button")?.focus();
  }, [conflicted]);
  useEffect(() => {
    if (changedFields === undefined || editing === undefined) return;
    const first = shownColumns.find((c) => columnEditable(c, viewer) && entity.fields.find((f) => f.id === c.field)?.readOnly !== true);
    if (first) document.getElementById(`${tableId}-${editing.record.id}-${first.field}`)?.focus();
  }, [changedFields]);

  const refs = [
    ...view.columns.map((c, i) => ({ field: c.field, path: ["columns", i, "field"] })),
    // A via sort key (card 116) names the reference field it sorts through; the field it sorts on the
    // referenced record is checked by the validator, not against this entity.
    ...(view.sort ?? []).map((s, i) => (s.via === undefined ? { field: s.field, path: ["sort", i, "field"] } : { field: s.via, path: ["sort", i, "via"] })),
    ...(groupBy ? [{ field: groupBy.field, path: ["groupBy", "field"] }, { field: groupBy.orderBy ?? groupBy.field, path: ["groupBy", "orderBy"] }] : []),
    // the reserved "id" is a legal filter target even when the entity declares no "id" field
    ...(view.filter ? conditionFields(view.filter).filter((field) => !isReservedIdField(entity, field)).map((field) => ({ field, path: ["filter"] })) : []),
    ...(view.quickFilters ?? []).map((f, i) => ({ field: f.field, path: ["quickFilters", i, "field"] })),
  ];
  const setupErrors = [...checkViewSetup(entity, view, adapter, refs), ...extraErrors, ...hostRow.errors, ...recordActionSetupErrors(entity, view, adapter, registry), ...rowDeleteSetupErrors(view, registry)];
  const { Table, Button, ErrorSummary, Section, FieldFrame, Pager } = registry.layout;
  if (setupErrors.length > 0) return <ErrorSummary errors={setupErrors} />;
  // RFC 0008 item 11: the registry's styled pager when it has one, today's nav otherwise.
  const pager = (label: string, hasPrevious: boolean, hasNext: boolean, pageCount: number | undefined): ReactNode =>
    Pager ? (
      <Pager
        label={label}
        hasPrevious={hasPrevious}
        hasNext={hasNext}
        page={page + 1}
        {...(pageCount === undefined ? {} : { pageCount })}
        onPrevious={() => setPage((p) => p - 1)}
        onNext={() => setPage((p) => p + 1)}
      />
    ) : (
      <nav aria-label={label} data-yadad-pager="">
        <Button label="Previous" type="button" variant="secondary" disabled={!hasPrevious} onPress={() => setPage((p) => p - 1)} />
        <span>{pageCount === undefined ? `Page ${page + 1}` : `Page ${page + 1} of ${pageCount}`}</span>
        <Button label="Next" type="button" variant="secondary" disabled={!hasNext} onPress={() => setPage((p) => p + 1)} />
      </nav>
    );

  const columns = shownColumns.flatMap((c) => {
    const field = entity.fields.find((f) => f.id === c.field);
    // A readOnly field is set by the server: never an input, even if a column asks for one.
    return field ? [{ field, editable: field.readOnly !== true && columnEditable(c, viewer), sortable: view.sortable !== false && c.sortable !== false, ...(c.compare !== undefined ? { compare: c.compare } : {}) }] : [];
  });
  if (shownColumns.length === 0) return <p data-yadad-table-view={view.id} data-yadad-table-nothing="">There is nothing to show you here.</p>;
  const canEditRows = columns.some((c) => c.editable);
  const editsInForm = editForm !== undefined;
  const opensRows = rowAction !== undefined || hostRow.target !== undefined;
  // Card 119: the view's `delete` key offers a Delete button on every row the server has not withheld.
  const deleteOffered = view.delete !== undefined;
  const hasActions = canEditRows || opensRows || editsInForm || deleteOffered;
  // Headed after what the column holds, so it never repeats the record-actions column's "Actions".
  const rowButtons = [
    ...((canEditRows || editsInForm) ? ["Edit"] : []),
    ...(opensRows ? [(canEditRows || editsInForm) ? "open" : "Open"] : []),
    ...(deleteOffered ? [(canEditRows || editsInForm || opensRows) ? "delete" : "Delete"] : []),
  ];
  const rowButtonsLabel = rowButtons.length === 0 ? "Edit" : rowButtons.length === 1 ? rowButtons[0]! : rowButtons.length === 2 ? `${rowButtons[0]} and ${rowButtons[1]}` : `${rowButtons.slice(0, -1).join(", ")} and ${rowButtons[rowButtons.length - 1]}`;
  const headerId = (columnId: string) => `${tableId}-col-${columnId}`;
  const editErrorsId = `${tableId}-edit-errors`;

  const headers: TableColumnHeader[] = [
    ...columns.map(({ field, sortable }) => {
      // A via sort key (card 116) orders the referenced record's field, not this column's.
      const active = sort[0]?.field === field.id && sort[0]?.via === undefined ? { sort: sort[0].dir } : {};
      // A reference holds a record id, which says nothing about order.
      // Every row of a group has one value for the group's keys, so sorting by them inside it changes nothing.
      const grouping = field.id === groupBy?.field || field.id === groupBy?.orderBy;
      return { id: field.id, headerId: headerId(field.id), label: field.label, sortable: sortable && !grouping && field.type !== "reference", ...active };
    }),
    ...(hasActions ? [{ id: ACTIONS_COLUMN, headerId: headerId(ACTIONS_COLUMN), label: rowButtonsLabel, sortable: false }] : []),
  ];

  /** First click sorts ascending; clicking the sorted column again flips it. A via key never sorts this column, so the first click is always ascending. */
  const onSort = (columnId: string): void => {
    if (!headers.some((h) => h.id === columnId && h.sortable)) return;
    const dir = sort[0]?.field === columnId && sort[0]?.via === undefined && sort[0].dir === "asc" ? "desc" : "asc";
    setSort([{ field: columnId, dir }]);
    setPage(0);
  };

  async function saveEdit(): Promise<void> {
    if (!adapter || !editing || saving || held.length > 0 || writes.busy(entity.id, editing.record.id)) return;
    if (unseenIn(editing).length > 0) {
      setEditing({ ...editing, conflict: true, state: { ...editing.state, errors: [{ path: "", code: "conflict", message: "Nothing was saved.", hint: "Load the latest version first, then save." }] } });
      return;
    }
    setSaving(true);
    const flight = writes.start(entity.id, editing.record);
    const result = await submitEdit(entity, editing.record, editing.state.values, adapter);
    setSaving(false);
    if (result.ok) flight.answered(result.record);
    else flight.failed();
    if (result.ok) {
      // The saved record is on screen already (the write's answer); refresh, as the sort order may change.
      const movedId = editing.record.id;
      typed.current = false;
      store?.clear(view.id, movedId);
      setRestored(undefined);
      setEditing(undefined);
      setReloads((n) => n + 1);
      onChanged?.(); // neighbours (a dashboard's counts and stats) refresh too
    } else {
      // A refused save keeps the draft: the text is still there to fix and retry.
      setEditing({ ...editing, conflict: result.errors.some((e) => e.code === "conflict"), changed: undefined, state: { ...editing.state, errors: numberTextErrors(entity.fields, editing.state.values, result.errors, formatting?.locale) } });
      // The row on screen is not what the server has: its permissions, its version or the record itself
      // changed. Reload, so the next Edit starts from the current one instead of conflicting for ever.
      if (result.errors.some((e) => e.code === "forbidden" || e.code === "conflict" || e.code === "not-found")) setReloads((n) => n + 1);
    }
  }

  /** After a refused save: continue the edit from the server's record. What was typed stays; nothing is written. */
  async function loadLatest(): Promise<void> {
    if (!adapter || !editing || saving) return;
    const held = editing;
    setSaving(true);
    let latest: DataRecord | null;
    try {
      latest = await adapter.findOne(entity.id, held.record.id);
    } catch (error) {
      setSaving(false);
      setEditing((e) => (e === undefined ? e : { ...e, state: { ...e.state, errors: [{ path: "", code: "invalid-value", message: error instanceof Error ? error.message : "Could not load the latest version.", hint: "Try again." }] } }));
      return;
    }
    setSaving(false);
    if (latest === null) {
      setEditing((e) => (e === undefined ? e : { ...e, conflict: false, state: { ...e.state, errors: [{ path: "", code: "not-found", message: "This record no longer exists.", hint: "Cancel to close the edit." }] } }));
      return;
    }
    const record = latest;
    // Changed since the person saw it: by this read, or (a restored draft) since it was typed over.
    const before = unseenChanges(entity, held.state.values, held.was, record.values, formatting?.timeZone);
    const changed = entity.fields
      .filter((f) => before.includes(f.id) || (shownColumns.some((c) => c.field === f.id) && JSON.stringify(held.record.values[f.id] ?? null) !== JSON.stringify(record.values[f.id] ?? null)))
      .map((f) => f.id);
    const was = Object.fromEntries(entity.fields.map((f) => [f.id, record.values[f.id] ?? null]));
    setEditing((e) => {
      if (e === undefined || e.record.id !== record.id) return e;
      const { version: _version, ...rest } = e;
      return { ...rest, record, was, conflict: false, changed, state: { ...e.state, errors: [] } };
    });
  }
  /** Open a row's in-place edit, restoring its unsaved draft when one is stored. */
  const openEdit = (record: DataRecord): void => {
    typed.current = false;
    const kept = setAside.get(record.id);
    if (kept !== undefined) {
      takeBack(kept);
      return;
    }
    const draft = store?.load(view.id, record.id);
    let restoredDraft = draft ? restoreDraft(entity, draft, record.version) : null;
    if (draft && restoredDraft) {
      // What the record already holds replaces nothing: put back, or set to the same by someone else.
      const values = withoutUnchanged(entity, restoredDraft.values, record.values, formatting?.timeZone);
      if (Object.keys(values).length !== Object.keys(restoredDraft.values).length) {
        if (Object.keys(values).length === 0) store?.clear(view.id, record.id);
        else store?.save(view.id, record.id, { ...draft, values, ...(draft.was !== undefined ? { was: Object.fromEntries(Object.entries(draft.was).filter(([f]) => f in values)) } : {}) });
        restoredDraft = Object.keys(values).length === 0 ? null : { ...restoredDraft, values, invalidFields: restoredDraft.invalidFields.filter((e) => e.path.slice(1) in values) };
      }
    }
    setRestored(restoredDraft ?? undefined);
    const was = draft && restoredDraft ? draftWas(draft, restoredDraft.values, record) : {};
    setEditing({ record, at, was, ...(restoredDraft && draft?.recordVersion !== undefined ? { version: draft.recordVersion } : {}), state: restoredDraft ? { values: restoredDraft.values, ...(restoredDraft.units ? { units: restoredDraft.units } : {}), errors: numberTextErrors(entity.fields, restoredDraft.values, restoredDraft.invalidFields, formatting?.locale) } : emptyFormState });
  };

  const forget = (recordId: string): void =>
    setSetAside((m) => {
      const next = new Map(m);
      next.delete(recordId);
      return next;
    });
  function takeBack(kept: Editing): void {
    forget(kept.record.id);
    typed.current = false;
    setRestored(undefined);
    setEditing({ ...kept, at });
  }

  // After a param change (RFC 0013 item 1) an open edit stays if its record is still listed. If not, it is
  // closed and what was typed is set aside for that record: never lost, and never shown against another one.
  useEffect(() => {
    if (rows.status !== "loaded" || saving) return;
    if (editing !== undefined) {
      if (editing.at === at) return;
      if (rows.items.some((r) => r.id === editing.record.id)) {
        setEditing({ ...editing, at });
        return;
      }
      if (Object.keys(editing.state.values).length > 0) {
        // Written now: the debounced write below is dropped when the edit closes.
        store?.save(view.id, editing.record.id, draftOf(editing));
        setSetAside((m) => new Map(m).set(editing.record.id, editing));
      }
      typed.current = false;
      setRestored(undefined);
      setEditing(undefined);
      return;
    }
    const back = rows.items.find((r) => setAside.has(r.id) && canUpdate(r));
    if (back === undefined) return;
    focusedEdit.current = back.id; // it comes back by itself: focus stays where the person is
    takeBack(setAside.get(back.id)!);
  }, [rows, at, editing, saving, setAside]);

  const cancelEdit = (): void => {
    typed.current = false;
    store?.clear(view.id, editing?.record.id);
    setRestored(undefined);
    setEditing(undefined);
  };

  const discardDraft = (): void => {
    typed.current = false;
    store?.clear(view.id, editing?.record.id);
    setRestored(undefined);
    setEditing((e) => (e ? { ...e, was: {}, state: emptyFormState } : e));
  };

  /** The unit a number of the open edit is in: what was typed goes by the viewer as they are, the rest by the record. */
  const unitNow = (record: DataRecord, field: Field, values: RecordValues, typedValues: RecordValues): string | undefined =>
    field.type === "number" && field.unitFrom?.fact !== undefined && !(field.id in typedValues) && record.values[field.id] !== undefined && record.values[field.id] !== null && !units.current(record) ? undefined : units.of(field, values);
  /** The typed numbers of the open edit that may not be saved as they are. */
  const held = editing === undefined ? [] : heldUnits(entity.fields, editing.state.values, editing.state.units, (f) => unitNow(editing.record, f, { ...editing.record.values, ...editing.state.values }, editing.state.values), formatting?.locale);

  const isEditing = (record: DataRecord): boolean => editing?.record.id === record.id && canUpdate(record);

  const renderCell = (record: DataRecord, field: Field, editable: boolean, diff?: CompareCell): ReactNode => {
    // RFC 0008 item 9: can.fields narrows inline edit per field — a locked field
    // stays read-only inside an open edit; the server remains the authority.
    if (!editable || !editing || !isEditing(record) || !canEditField(record, field.id)) return renderDisplay(registry, units.field(field, record), record.values[field.id], references, formatting, diff);
    const state = editing.state;
    const errors = [...state.errors, ...held.map((h) => h.error)].filter((e) => e.path === jsonPointer([field.id]));
    // What the edit holds, not the row as read since: the save goes against it, and putting a value back means this one.
    const stored = editing.record.values[field.id];
    const value = field.id in state.values ? state.values[field.id] : stored;
    const onChange = (v: FieldValue | undefined) =>
      setEditing((e) => {
        if (e) typed.current = true;
        if (!e) return e;
        const current = e.record.values[field.id];
        // A field not typed in yet, or typed to what the record holds, is typed over what is in front of the person.
        const fresh = !(field.id in e.state.values) || sameFieldValue(field, e.state.values[field.id], current, formatting?.timeZone);
        const next = setTypedValue(e.state, field, v, current, formatting?.timeZone);
        return { ...e, ...(fresh ? { was: { ...e.was, [field.id]: current ?? null } } : {}), state: stampTyped(entity.fields, next, field.id, v, { ...e.record.values, ...e.state.values }, (f, values, typedValues) => unitNow(e.record, f, values, typedValues)) };
      });
    return renderInput(
      registry,
      field.type === "number" && field.unitFrom !== undefined ? fieldWithUnit(field, unitNow(editing.record, field, { ...editing.record.values, ...state.values }, state.values)) : field,
      value,
      {
        inputId: `${tableId}-${record.id}-${field.id}`,
        labelledBy: headerId(field.id),
        invalid: errors.length > 0,
        ...(errors.length > 0 ? { describedBy: editErrorsId } : {}),
      },
      onChange,
      references,
      formatting,
      undefined,
      // A cell has no frame of its own: text that cannot be read is said under the input.
      {
        errorId: `${tableId}-${record.id}-${field.id}-unread`,
        frame: (input, problem) => (
          <>
            {input}
            {problem !== undefined && !errors.some((e) => e.message === problem.message) && (
              <span role="alert" id={`${tableId}-${record.id}-${field.id}-unread`} data-yadad-cell-error={field.id}>{problem.message}</span>
            )}
          </>
        ),
      },
    );
  };

  /** What a record is called in the edit form's button and heading: its first column when that is text, else the entity. */
  const recordName = (record: DataRecord): string => {
    const first = columns[0]?.field;
    const value = first !== undefined && first.type === "text" ? record.values[first.id] : undefined;
    return typeof value === "string" && value.trim() !== "" ? value.trim() : "";
  };
  /** A row control's text: today's generated name, or the action's fixed `label`, still named after the record. */
  const openText = (record: DataRecord, generated: (record: DataRecord) => string): { label: string; text?: string } => {
    const fixed = view.rowAction?.label;
    if (fixed === undefined) return { label: generated(record) };
    const first = columns[0]?.field;
    const name = first ? withUnitText(plainText(first, record.values[first.id], references, formatting?.locale), first, units.stored(first, record)) : "";
    return { label: `${fixed} — ${name || recordName(record) || entity.id}`, text: fixed };
  };
  const hostOpenName = (record: DataRecord): string => {
    const action = view.rowAction!;
    const target = actionDocuments?.views.get(action.open);
    const first = action.bind[0];
    const value = (field: string): string => {
      const raw = bindingValues(record, entity)[field];
      return raw === undefined || raw === null || raw === "" ? "" : typeof raw === "boolean" ? (raw ? "Yes" : "No") : String(raw);
    };
    const bound = first ? value(first.field) : "";
    const here = value(view.columns[0]?.field ?? "");
    return `Open ${(target && "title" in target ? target.title : undefined) ?? action.open}${bound ? ` — ${bound}` : ""}${here && here !== bound ? ` (${here})` : ""}`;
  };
  const openForm = (record: DataRecord): void => {
    returnFocusTo.current = record.id;
    setFormRecord(record);
  };
  const closeForm = (): void => {
    setFormRecord(undefined);
    // Whatever happened in the form (a conflict says "reload"), the next Edit opens what the server has now.
    setReloads((n) => n + 1);
  };

  const renderActions = (record: DataRecord): ReactNode =>
    isEditing(record) ? (
      <>
        <Button label="Save" type="button" variant="primary" disabled={saving || writes.busy(entity.id, record.id)} onPress={() => void saveEdit()} />
        {held.map((h) => (
          <Button
            key={h.field.id}
            label={h.keep}
            type="button"
            variant="secondary"
            disabled={saving}
            onPress={() => {
              typed.current = true;
              setEditing((e) => (e === undefined ? e : { ...e, state: withUnits(e.state, withTypedUnit(e.state.units, h.field.id, h.now)) }));
            }}
          />
        ))}
        {editing !== undefined && (editing.conflict === true || unseenIn(editing).length > 0) && (
          <span data-yadad-row-latest={record.id}>
            <Button label="Load the latest version" type="button" variant="secondary" disabled={saving} onPress={() => void loadLatest()} />
          </span>
        )}
        <Button label="Cancel" type="button" variant="secondary" disabled={saving} onPress={cancelEdit} />
      </>
    ) : (
      <>
        {columns.some((c) => c.editable && canEditField(record, c.field.id)) && <Button label="Edit" type="button" variant="secondary" disabled={saving} onPress={() => openEdit(record)} />}
        {editForm !== undefined && editFormOffered(view, record, viewer, formatting?.timeZone) && (
          <span data-yadad-row-edit={record.id}>
            <Button label={recordName(record) ? `Edit ${recordName(record)}` : `Edit ${entity.id}`} type="button" variant="secondary" disabled={saving || writes.busy(entity.id, record.id)} onPress={() => openForm(record)} />
          </span>
        )}
        {rowAction && (
          <span data-yadad-row-open={record.id} data-yadad-row-bindings={JSON.stringify(rowAction.bindings(record))}>
            <Button {...openText(record, rowAction.label)} type="button" variant="secondary" disabled={saving} onPress={() => rowAction.open(record)} />
          </span>
        )}
        {hostRow.target?.(record, ready) !== undefined && (
          <span data-yadad-row-open={record.id}>
            <Button {...openText(record, hostOpenName)} type="button" variant="secondary" disabled={saving} onPress={() => hostRow.open(record, ready)} />
          </span>
        )}
        {rowDelete.offered(record) && (
          <span data-yadad-row-delete={record.id}>
            <Button label={recordName(record) ? `Delete ${recordName(record)}` : `Delete ${entity.id}`} type="button" variant="secondary" tone="danger" disabled={saving || writes.busy(entity.id, record.id)} onPress={() => rowDelete.open(record)} />
          </span>
        )}
      </>
    );

  const items = rows.status === "loaded" ? rows.items : [];
  const columnDiffs = columns.map((c) => (c.compare !== undefined ? diffs.get(diffKey({ field: c.field.id, compare: c.compare })) : undefined));
  // Record actions (RFC 0007): the component draws these buttons; the renderer never builds one.
  const rowActions = items.map((record) => recordActions.items(record));
  const tableRows: TableRow<ReactNode>[] = items.map((record, rowIndex) => ({
    id: record.id,
    cells: [...columns.map(({ field, editable }, colIndex) => {
      const cell = renderCell(record, field, editable, columnDiffs[colIndex]?.[rowIndex]);
      // A row with actions names its record in the DOM (an empty marker in its first cell), so a pressed action's focus return finds the row again after a re-sort.
      const marked = colIndex === 0 && rowActions[rowIndex]!.length > 0;
      const grouped = colIndex === 0 && groupBy !== undefined;
      return marked || grouped ? (
        <>
          {grouped && <span hidden data-yadad-group-row={record.id} />}
          {marked && <span hidden data-yadad-record={record.id} data-yadad-record-view={recordActions.viewKey} />}
          {cell}
        </>
      ) : cell;
    }), ...(hasActions ? [renderActions(record)] : [])],
    ...(rowActions[rowIndex]!.length > 0 ? { actions: rowActions[rowIndex] } : {}),
  }));
  // RFC 0013 item 5: headings are read off the rows as they arrived, drawn as the value is in a cell.
  const groups: TableRowGroup<ReactNode>[] =
    groupField === undefined || rows.status !== "loaded"
      ? []
      : rowGroups(items, groupField, rows.previous).map(({ id, value, firstRow, continued }) => ({
          id,
          heading: value === undefined ? "None" : renderDisplay(registry, units.field(groupField, items[firstRow]!), value, references, formatting),
          firstRow,
          continued,
        }));
  // A server that returns neither total nor next cannot say "there is more": its page is the last (RFC 0007).
  const cursorMode = paging.mode === "cursor" && paging.sig === sig;
  const total = rows.status === "loaded" ? rows.total ?? 0 : 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const editErrors = editing?.state.errors ?? [];

  // RFC 0013 item 10: the document's words only when the table really has nothing for its own filter, which
  // rows still answering an earlier filter (one the viewer just cleared) can not say.
  const emptyOfItsOwn = (): string => {
    if (view.emptyText === undefined || rows.status !== "loaded") return "No records yet.";
    if (rows.filter !== filter) return "Loading…";
    return (rows.total ?? 0) > 0 || rows.next != null ? "No records yet." : view.emptyText;
  };

  /** A reference quick filter (RFC 0011 item 3): the select input over the target's records; choosing one filters on its id. */
  const renderReferenceFilter = (field: ReferenceField, label: string, state: ReferenceFilterChoicesState): ReactNode => {
    const inputId = `${tableId}-filter-${field.id}`;
    const errorId = `${inputId}-errors`;
    const value = typeof quick[field.id] === "string" ? (quick[field.id] as string) : undefined;
    // The picker is a select over the loaded records; the loading state keeps its label and is disabled.
    const choices = state.status === "ready" ? state.choices : [];
    const control: Field = { id: field.id, type: "select", label, options: { source: "static", values: choices.map((c) => ({ value: c.value, label: c.label })) } };
    const input = renderInput(registry, control, value, { inputId, invalid: false, ...(state.status === "error" ? { describedBy: errorId } : {}) }, (v) => {
      setQuick((q) => ({ ...q, [field.id]: v ?? null }));
      setPage(0);
    }, references);
    return (
      <FieldFrame inputId={inputId} errorId={errorId} label={label} required={false} errors={[]}>
        {state.status === "loading" ? (
          <fieldset disabled aria-busy="true" data-yadad-filter-loading="" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>{input}</fieldset>
        ) : (
          input
        )}
        {state.status === "error" && <p id={errorId} role="status" data-yadad-filter-error="">The choices could not be loaded: {state.message}</p>}
        {state.status === "ready" && state.more && <p data-yadad-filter-more="">Showing the first {REFERENCE_OPTION_LIMIT} choices.</p>}
      </FieldFrame>
    );
  };

  const quickFields = (view.quickFilters ?? []).flatMap((f) => {
    if (lockedFields.includes(f.field)) return [];
    // No filter control for a column this viewer cannot see (the filter itself still works).
    if (view.columns.some((c) => c.field === f.field) && !shownColumns.some((c) => c.field === f.field)) return [];
    const field = entity.fields.find((x) => x.id === f.field);
    return field ? [{ field, filter: f }] : [];
  });

  // RFC 0009 item 5: named saved filters as chips beside the quick filters. The renderer
  // draws them; which one is lit is the host's (the savedFilter prop), never renderer state.
  const savedChips = view.filters ?? [];

  return (
    <>
    {formRecord !== undefined && editForm !== undefined && (
      <div data-yadad-edit-form={editForm.id} data-yadad-edit-record={formRecord.id}>
        <div data-yadad-edit-header="">
          <Button label="Back" type="button" variant="secondary" disabled={false} onPress={closeForm} />
          <h2 ref={formHeadingRef} tabIndex={-1} data-yadad-edit-heading="">
            {`Edit ${recordName(formRecord) || entity.id}`}
          </h2>
        </div>
        <FormRenderer
          key={formRecord.id}
          entity={entity}
          view={editForm}
          {...(params ? { params } : {})}
          registry={registry}
          dataSources={dataSources}
          {...(entities ? { entities } : {})}
          {...(formDocuments ? { documents: formDocuments } : {})}
          viewer={viewer}
          {...(formatting ? { formatting } : {})}
          {...(drafts !== undefined ? { drafts } : {})}
          record={formRecord}
          onSaved={() => {
            closeForm();
            onChanged?.(); // neighbours (a dashboard's counts and stats) refresh too
          }}
        />
      </div>
    )}
    <div ref={rootRef} data-yadad-table-view={view.id} {...(formOpen ? { hidden: true } : {})} {...(groupBy ? rowFocus : {})}>
      {savedChips.length > 0 && (
        <nav aria-label="Saved filters" data-yadad-saved-filters="">
          {savedChips.map((x) => (
            <Button
              key={x.id}
              label={x.name}
              type="button"
              variant="secondary"
              disabled={false}
              pressed={savedFilter === x.id}
              onPress={() => onSavedFilterChange?.(savedFilter === x.id ? undefined : x.id)}
            />
          ))}
        </nav>
      )}
      {editing && restored && (
        <div role="status">
          <Section id={`${view.id}-draft`} title={`Restored unsaved changes from ${new Date(restored.savedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`}>
            <>
              {restored.revisionChanged && <p>This table has changed since then. Check the restored values before saving.</p>}
              {restored.droppedFields.length > 0 && <p>Some values belong to fields this table no longer has and were left out.</p>}
              <Button label="Discard" type="button" variant="secondary" disabled={saving} onPress={discardDraft} />
            </>
          </Section>
        </div>
      )}
      {[...setAside.values()].map(({ record, state }) => {
        const name = recordName(record) || entity.id;
        return (
          <div key={record.id} role="status" data-yadad-set-aside={record.id}>
            <p>
              {state.errors.length === 0 ? "" : state.errors[0]!.code === "network" ? `${name} may or may not have been saved: ${state.errors[0]!.message} ` : `Saving ${name} did not work: ${state.errors[0]!.message} `}
              Unsaved changes to {name} are kept. They come back when it is listed again.
            </p>
            <Button
              label={`Discard changes to ${name}`}
              type="button"
              variant="secondary"
              disabled={false}
              onPress={() => {
                store?.clear(view.id, record.id);
                forget(record.id);
              }}
            />
          </div>
        );
      })}
      {quickFields.length > 0 && (
        <Section id={`${view.id}-filters`} title="Filter">
          {quickFields.map(({ field, filter }) =>
            isRangeFilter(field) ? (
              <div key={field.id} data-yadad-filter-field={field.id}>
              {RANGE_ENDS.map(({ end, word }) => {
                const name = filter.label ?? field.label;
                const control = field.type === "datetime" && formatting?.timeZone !== undefined
                  ? { ...filterControl(field), label: `${name} ${word} (${formatting.timeZone})` }
                  : units.typedField({ ...filterControl(field), label: `${name} ${word}` }, undefined);
                const key = quickRangeKey(end, field.id);
                const inputId = `${tableId}-filter-${field.id}-${end}`;
                const frame = (input: ReactNode, problem?: DocumentError): ReactNode => (
                  <FieldFrame key={key} inputId={inputId} errorId={`${inputId}-errors`} label={control.label} required={false} errors={problem ? [problem] : []}>
                    {input}
                  </FieldFrame>
                );
                const input = renderInput(registry, control, quick[key], { inputId, invalid: false }, (v) => {
                  setQuick((q) => ({ ...q, [key]: v ?? null }));
                  setPage(0);
                }, references, formatting?.locale === undefined ? undefined : { locale: formatting.locale }, undefined, { errorId: `${inputId}-errors`, frame });
                // A formatted number frames itself, to say what it could not read.
                return isFormattedNumber(control) ? <Fragment key={key}>{input}</Fragment> : frame(input);
              })}
              </div>
            ) : field.type === "reference" ? (
              <div key={field.id} data-yadad-filter-field={field.id}>
                {renderReferenceFilter(field, filter.label ?? field.label, filterChoices.get(field.id) ?? { status: "loading" })}
              </div>
            ) : (
              <div key={field.id} data-yadad-filter-field={field.id}>
              <FieldFrame inputId={`${tableId}-filter-${field.id}`} errorId={`${tableId}-filter-${field.id}-errors`} label={filter.label ?? field.label} required={false} errors={[]}>
                {renderInput(registry, filterControl(field), field.id in typedQuick ? typedQuick[field.id] : quick[field.id], { inputId: `${tableId}-filter-${field.id}`, invalid: false }, (v) => {
                  if (field.type === "text") { changeTextQuick(field.id, v); return; }
                  setQuick((q) => ({ ...q, [field.id]: v ?? null }));
                  setPage(0);
                }, references, undefined, field.type === "text" ? filter.placeholder : undefined)}
              </FieldFrame>
              </div>
            ),
          )}
        </Section>
      )}
      {rows.status === "failed" && (
        <LoadFailure registry={registry} failure={rows.failure} onRetry={() => { setRows(LOADING); setReloads((n) => n + 1); }} />
      )}
      {rows.status === "loaded" && rows.notice !== undefined && (
        <Section id={`${tableId}-notice`}>
          <p role="status" data-yadad-page-notice="" data-tone={rows.notice.tone}>{rows.notice.text}</p>
        </Section>
      )}
      <Table
        caption={view.title ?? entity.id}
        columns={headers}
        rows={tableRows}
        {...(groups.length > 0 ? { groups } : {})}
        onSort={onSort}
        empty={rows.status === "loading" ? "Loading…" : rows.status === "failed" ? "No records to show." : viewerFiltered ? "No records match the filters." : emptyOfItsOwn()}
        {...(rowActions.some((a) => a.length > 0) ? { actionsLabel: "Actions" } : {})}
      />
      {recordActions.failures !== undefined && <ErrorSummary errors={recordActions.failures} />}
      {recordActions.announcement !== undefined && <div role="status">{recordActions.announcement.text}</div>}
      {recordActions.dialog}
      {rowDelete.failures !== undefined && <ErrorSummary errors={rowDelete.failures} />}
      {rowDelete.announcement !== undefined && <div role="status">{rowDelete.announcement}</div>}
      {rowDelete.dialog}
      {editErrors.length > 0 && <ErrorSummary id={editErrorsId} errors={editErrors} />}
      {editing !== undefined && relabelledNumbers(entity, units, editing.record, editing.state.values, formatting?.locale).map((r) => <p key={r.id} role="status" data-yadad-table-units="">{r.text}</p>)}
      {editing !== undefined && unseenIn(editing).length > 0 && (
        <UnseenNote
          id={view.id}
          of="table"
          sure={fieldsIn(entity, unseenIn(editing)).filter((f) => f.id in editing.was)}
          unsure={fieldsIn(entity, unseenIn(editing)).filter((f) => !(f.id in editing.was))}
          show={(fields) => {
            // The row as last read, when it is listed: it may be newer than what the edit holds.
            const read = (rows.status === "loaded" ? rows.items.find((r) => r.id === editing.record.id) : undefined) ?? editing.record;
            return fields.map((field, i) => (
              <span key={field.id}>
                {i > 0 && ", "}
                {field.label} (now {isEmptyValue(read.values[field.id]) ? "empty" : renderDisplay(registry, units.field(field, read), read.values[field.id], references, formatting)})
              </span>
            ));
          }}
        />
      )}
      {editing?.changed !== undefined && (
        <div role="status" data-yadad-table-loaded-latest="">
          <p>Loaded the latest version. What you typed is kept.</p>
          {fieldsIn(entity, editing.changed, columns.map((c) => c.field.id)).map((field) => (
            <p key={field.id} data-yadad-table-changed={field.id}>
              {`${field.label} is now: `}
              {renderDisplay(registry, units.field(field, editing.record), editing.record.values[field.id], references, formatting)}
              {field.id in editing.state.values ? ". Saving replaces it with what you typed." : ""}
            </p>
          ))}
        </div>
      )}
      {cursorMode ? (
        pager(`${view.title ?? entity.id} pages`, page > 0, rows.status === "loaded" && rows.next != null, undefined)
      ) : (
        pages > 1 && pager(`${view.title ?? entity.id} pages`, page > 0, page < pages - 1, pages)
      )}
      {add}
      {addPanel}
    </div>
    </>
  );
}

/** Where a table is in its pages (RFC 0007). */
interface Paging {
  /** The query these belong to. */
  readonly sig: string;
  readonly cursors: readonly (string | undefined)[];
  /** Per page, the last row of the page before it: what a grouped table's "continued" is told from. */
  readonly lasts: readonly (DataRecord | undefined)[];
  readonly mode: "offset" | "cursor";
}

const NEW_QUESTION: Paging = { sig: "", cursors: [undefined], lasts: [], mode: "offset" };

/** A records-protocol server refuses a larger `limit`. */
const PROTOCOL_LIMIT_MAX = 500;

const ROW_CONTROLS = "button, a[href], input, select, textarea, [tabindex]";
const controlName = (el: Element): string => `${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent ?? ""}`;

/**
 * A row that moves to another group is built anew (another `tbody`), which would drop the focus held in it. The
 * focused control is remembered by its row and put back on the same control of the rebuilt row.
 */
function useRowFocus(root: RefObject<HTMLDivElement | null>): { readonly onFocus: (event: FocusEvent) => void; readonly onBlur: (event: FocusEvent) => void } {
  const held = useRef<{ readonly element: Element; readonly record: string; readonly name: string; readonly index: number } | undefined>(undefined);
  const controlsOf = (row: Element) => [...row.querySelectorAll<HTMLElement>(ROW_CONTROLS)];
  // After every commit, and after the record actions' own focus return, which knows more about its buttons.
  useEffect(() => {
    const last = held.current;
    if (last === undefined || last.element.isConnected) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const row = root.current?.querySelector(`[data-yadad-group-row="${CSS.escape(last.record)}"]`)?.closest("tr, [role=row]");
    if (!row) return; // the row is not there (yet): a later commit may bring it
    const controls = controlsOf(row);
    (controls.find((c) => controlName(c) === last.name) ?? controls[last.index])?.focus();
  });
  return {
    onFocus: ({ target }) => {
      const row = target.closest("tr, [role=row]");
      const record = row?.querySelector("[data-yadad-group-row]")?.getAttribute("data-yadad-group-row");
      held.current = row && record ? { element: target, record, name: controlName(target), index: controlsOf(row).indexOf(target as HTMLElement) } : undefined;
    },
    // The person left for nothing in particular (a press on the page): nothing to put back. A removal by a
    // re-render reports no blur.
    onBlur: ({ target, relatedTarget }) => {
      if (relatedTarget === null && target.isConnected && !(target as HTMLButtonElement).disabled) held.current = undefined;
    },
  };
}

/** The entity's fields among `ids`: those of `first` in that order (the columns), then the rest. */
function fieldsIn(entity: EntityDocument, ids: readonly string[], first: readonly string[] = []): readonly Field[] {
  const rank = (f: Field): number => (first.includes(f.id) ? first.indexOf(f.id) : first.length);
  return entity.fields.filter((f) => ids.includes(f.id)).sort((a, b) => rank(a) - rank(b));
}

const isEmptyValue = (v: FieldValue | undefined): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** A compare column by what it compares, so two columns over one field keep their own diffs. */
const diffKey = (c: { readonly field: string; readonly compare?: TableView["columns"][number]["compare"] }): string => JSON.stringify([c.field, c.compare]);

const BOOLEAN_CHOICES = ["Yes", "No"];

/** Number and date fields filter as a from/to range; the other types match one value. */
const isRangeFilter = (field: Field): boolean => field.type === "number" || field.type === "date" || field.type === "datetime";


const RANGE_ENDS = [
  { end: "from", word: "from", op: "gte" },
  { end: "to", word: "to", op: "lte" },
] as const;

/** How long a text quick filter waits after the last keystroke before it reloads (RFC 0010 item 10). */
const QUICK_TEXT_DEBOUNCE_MS = 300;

/** The control a quick filter shows: the field itself (never required), Yes/No for a checkbox, or a plain text box for a datetime range — the viewer types a local time there, and combineFilters converts it to instants. */
function filterControl(field: Field): Field {
  if (field.type === "boolean") return { id: field.id, type: "select", label: field.label, options: { source: "static", values: BOOLEAN_CHOICES } };
  if (field.type === "datetime") return { id: field.id, type: "text", label: field.label };
  return { ...field, required: false };
}

/** The zone the quick filter's local times are read in: the viewer's, else the environment's. */
const viewerZone = (formatting?: FieldFormatting): string => formatting?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The view's fixed filter and every quick filter the viewer has set, combined with "and". */
function combineFilters(view: TableView, entity: EntityDocument, quick: RecordValues, baseFilter: Condition | undefined, zone: string): Condition | undefined {
  const parts: Condition[] = baseFilter ? [baseFilter] : [];
  for (const { field: id } of view.quickFilters ?? []) {
    const field = entity.fields.find((f) => f.id === id);
    if (field && isRangeFilter(field)) {
      // A range filter is a from and a to bound; either end may stay empty.
      for (const { end, op } of RANGE_ENDS) {
        const bound = quick[quickRangeKey(end, id)];
        if (typeof bound === "number" && field.type === "number") parts.push({ op, field: id, value: bound });
        else if (typeof bound === "string" && bound !== "" && field.type === "date") parts.push({ op, field: id, value: bound });
        else if (field.type === "datetime" && typeof bound === "string" && LOCAL_DATETIME_PATTERN.test(bound)) {
          // The viewer typed a local time; compare instants; "to" covers its whole minute (RFC 0007).
          // With only this end set, the other bound is a placeholder — the pushed one is what filters.
          const other = quick[quickRangeKey(op === "gte" ? "to" : "from", id)];
          const bounds = typeof other === "string" && other !== ""
            ? instantRangeBounds(op === "gte" ? bound : other, op === "gte" ? other : bound, zone)
            : { from: localToInstant(bound, zone), to: new Date(new Date(localToInstant(bound, zone)).getTime() + 59_999).toISOString() };
          parts.push({ op, field: id, value: op === "gte" ? bounds.from : bounds.to });
        }
      }
      continue;
    }
    const value = quick[id];
    if (!field || value === undefined || value === null || value === "") continue;
    // RFC 0008 item 15: a tags quick filter is multi-chip — the viewer types
    // tags and a record matches when it carries ANY of them; no chips, no filter.
    if (field.type === "tags") {
      const tags = Array.isArray(value) ? value.filter((t) => typeof t === "string" && t !== "") : [];
      if (tags.length === 1) parts.push({ op: "contains", field: id, value: tags[0]! });
      else if (tags.length > 1) parts.push({ op: "or", conditions: tags.map((t) => ({ op: "contains" as const, field: id, value: t })) });
      continue;
    }
    // An untouched checkbox is never saved, so "No" also matches a missing value.
    if (field.type === "boolean")
      parts.push(value === "Yes" ? { op: "eq", field: id, value: true } : { op: "or", conditions: [{ op: "eq", field: id, value: false }, { op: "empty", field: id }] });
    else if (field.type === "text" && typeof value === "string") parts.push({ op: "contains", field: id, value });
    else if (typeof value === "string") parts.push({ op: "eq", field: id, value });
  }
  return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { op: "and", conditions: parts };
}

/**
 * The level a row action opens, from the clicked row's bound values as text, or
 * undefined when the step cannot be taken: no row action at `parentIndex`, it
 * is hidden from this viewer, past the depth cap, a different or unknown or
 * non-table target, an unloaded entity, or a binding that is missing or does not
 * parse as its source field's type. Both a click and a supplied `drill` go through it.
 */
function levelFromBindings(parent: Level, parentIndex: number, step: DrillStep, documents: DocumentSet, viewer: ResolvedViewer, locale?: string): Level | undefined {
  const action = parent.view.rowAction;
  if (!action || opensThroughHost(action) || action.open !== step.viewId || parentIndex >= MAX_ROW_ACTION_DEPTH || !rowActionVisible(action, viewer)) return undefined;
  const target = documents.views.get(action.open);
  if (!target || target.kind !== "table") return undefined;
  const targetEntity = documents.entities.get(target.entity);
  if (!targetEntity) return undefined;
  const bind = fieldBindings(action);
  const values: Record<string, FieldValue> = {};
  for (const b of bind) {
    const text = step.bindings[b.to];
    if (text === undefined) return undefined;
    const type = parent.entity.fields.find((f) => f.id === b.field)?.type;
    if (text === "") {
      values[b.field] = null;
    } else if (type === "number") {
      const n = Number(text);
      if (Number.isNaN(n)) return undefined;
      values[b.field] = n;
    } else if (type === "boolean") {
      if (text !== "Yes" && text !== "No") return undefined;
      values[b.field] = text === "Yes";
    } else if (type === "tags") {
      values[b.field] = text.split(",");
    } else {
      values[b.field] = text;
    }
  }
  // The step keeps numbers as they are stored; the heading writes them as the field does (RFC 0013 item 7).
  const shownBinding = (b: { readonly field: string; readonly to: string }): string => {
    const field = parent.entity.fields.find((f) => f.id === b.field);
    const value = values[b.field];
    return field !== undefined && isFormattedNumber(field) && typeof value === "number" ? formatNumberValue(value, field.format, locale) : step.bindings[b.to] || "(empty)";
  };
  const chips = bind.map((b) => headingChip(parent.entity.fields.find((f) => f.id === b.field), targetEntity.fields.find((f) => f.id === b.to)?.label ?? b.to, values[b.field] ?? null, shownBinding(b)));
  return {
    view: target,
    entity: targetEntity,
    baseFilter: bindFilter(values, bind, target.filter),
    lockedFields: bind.map((b) => b.to),
    heading: { title: target.title ?? target.id, chips },
    step: { viewId: step.viewId, bindings: step.bindings },
  };
}
