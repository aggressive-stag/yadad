import type {
  Condition,
  CountWidget,
  DashboardView,
  DataAdapter,
  DataRecord,
  DocumentError,
  EntityDocument,
  GridItem,
  Measure,
  NumberFieldFormat,
  ParamValues,
  Registry,
  ResolvedViewer,
  SeriesWidget,
  StatWidget,
  TableView,
} from "@yadad/core";
import { conditionFields, isReservedIdField, jsonPointer } from "@yadad/core";
import { AGGREGATE_MAX_RECORDS, aggregate, aggregateSeries, applyParams, formatMeasureValue, formatNumberValue, resolveRelativeDates, viewerUnitKey, visibleItems, visibleTabs } from "@yadad/runtime";
import type { AggregateResult, ReadyParams, SeriesResult, SeriesSpec } from "@yadad/runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoadFailure, failureOf } from "./load-failure.js";
import type { Failure } from "./load-failure.js";
import { followsClock, useClock, useRollover } from "./relative.js";
import type { ReactNode, RefObject } from "react";
import type { DocumentSet } from "./document-set.js";
import type { FieldFormatting } from "./fields.js";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { FormRenderer } from "./form-renderer.js";
import type { FormRendererProps } from "./form-renderer.js";
import { isFormattedNumber } from "./number-entry.js";
import { useReferences } from "./references.js";
import type { DrillStep } from "./table-renderer.js";
import type { OpenTarget } from "./row-open.js";
import { TableRenderer } from "./table-renderer.js";
import { useViewerSetup } from "./viewer.js";
import { useContentStable } from "./use-stable.js";
import { ParamsGate, useParamScope } from "./params.js";

export interface DashboardRendererProps {
  readonly dashboard: DashboardView;
  readonly documents: DocumentSet;
  readonly registry: Registry<ReactNode>;
  /** Host-provided adapters, looked up by each view's `dataSource` key. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /**
   * The values of the dashboard's `params` (RFC 0013 item 1), by id, passed on to every view it embeds. While a
   * required one is missing the dashboard shows "<label>: nothing chosen yet." once and sends no query.
   */
  readonly params?: ParamValues;
  /** Below this width in pixels the grid stacks into one full-width column. Defaults to 640. */
  readonly stackBelow?: number;
  /** Passed to every embedded form: opt-in drafts of unsaved input. */
  readonly drafts?: FormRendererProps["drafts"];
  /**
   * Who is viewing (RFC 0006), from `resolveViewer`. Tabs and widgets the viewer
   * may not see are not rendered, and the viewer is passed unchanged to every
   * view the dashboard embeds. Without it, the document set's viewer document
   * is used at its defaults; a dashboard that reads a viewer fact and cannot
   * find the document shows an error.
   */
  readonly viewer?: ResolvedViewer;
  /** The viewer's locale and zone for datetime fields (RFC 0007), passed to every embedded view; absent, the environment's. */
  readonly formatting?: FieldFormatting;
  /**
   * The clock for "today" and relative dates, passed unchanged to every embedded
   * view that reads one (calendar, board). Absent, each view uses the current
   * time. A host that renders a saved document at a fixed moment — a states
   * preview, a test with dated fixtures — pins it here so "today" cannot drift
   * under the document.
   */
  readonly now?: Date;
  /**
   * The tab selected on the first render. Only the first render reads it:
   * after that the viewer's choice wins. An id that names no tab, or a tab
   * this viewer may not see, falls back to the first visible tab. This is
   * what a states preview passes to open a dashboard on another tab without
   * taking control of the selection.
   */
  readonly initialTab?: string;
  /**
   * The selected tab, controlled (RFC 0011 item 1), shaped like `drills`: the
   * host owns it and the renderer shows it, so update it in `onTabChange`.
   * Unset, the renderer keeps its own selection, seeded by `initialTab`. An id
   * that names no tab, or a tab this viewer may not see, falls back to the
   * first visible tab and the fallback is reported through `onTabChange`.
   * Restoring a drill never changes the tab; the host owns both.
   */
  readonly tab?: string;
  /** Called with the tab id when the viewer picks a tab, and when a supplied `tab` fell back to the first visible one. */
  readonly onTabChange?: (tab: string) => void;
  /**
   * Controlled drill-downs of the table widgets (RFC 0010 item 1), keyed by
   * grid item id: each entry is that widget's `drill` as `TableRenderer`
   * takes it. A widget with no entry keeps its private stack, unless
   * `onDrillChange` is set; then it starts at the top level. Entries for
   * widgets on other tabs are left alone.
   */
  readonly drills?: Readonly<Record<string, readonly DrillStep[]>>;
  /** Called with the grid item id and that widget's whole new drill. */
  readonly onDrillChange?: (itemId: string, drill: readonly DrillStep[]) => void;
  /**
   * Called when a row, entry or card of a placed view asks the host to show a view (RFC 0013 item 2), as on the
   * other renderers: `params` carries the dashboard's resolved values where the two views share an id.
   */
  readonly onOpen?: (target: OpenTarget) => void;
  /**
   * An embedded form saved a record (RFC 0013 item 11). `itemId` is the grid
   * item. A batch composer calls it once per record. A reload never calls it.
   * It runs before `onChanged` for the same save.
   */
  readonly onSaved?: (itemId: string, record: DataRecord) => void;
  /**
   * An embedded view wrote something: a form save, an in-place edit, a record
   * action, a move on a board (RFC 0013 item 11). A reload never calls it.
   */
  readonly onChanged?: (itemId: string) => void;
}

const DEFAULT_COLUMNS = 12;
const DEFAULT_STACK_BELOW = 640;

/** Reading order: top to bottom, then left to right. DOM order follows it, so screen readers and Tab do too. */
const readingOrder = (a: GridItem, b: GridItem) => a.y - b.y || a.x - b.x;

/** The element's width, tracked with ResizeObserver; undefined where that is unavailable (e.g. jsdom without a stub). */
function useWidth(): [RefObject<HTMLDivElement | null>, number | undefined] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * Renders a dashboard: tabs from the registry, each a CSS grid of widgets
 * placed by x, y, w, h. Rows have a fixed height (--yadad-grid-row-height,
 * default 4rem), so h is a real number of rows as in react-grid-layout; a
 * widget taller than its area scrolls inside its Panel. The gap is
 * --yadad-grid-gap. Narrower than `stackBelow`, the items stack into one
 * full-width column in reading order. Saving a form anywhere on the
 * dashboard reloads its tables, counts and stats.
 */
export function DashboardRenderer({ params, ...props }: DashboardRendererProps): ReactNode {
  const { resolved, pass, derived } = useParamScope(props.dashboard, params, props.now);
  return <ParamsGate resolved={resolved} derived={derived}>{(ready) => <DashboardBody {...props} ready={ready} {...(pass ? { params: pass } : {})} />}</ParamsGate>;
}

function DashboardBody({ ready, params, dashboard: dashboardProp, documents: documentsProp, registry, dataSources: dataSourcesProp, stackBelow = DEFAULT_STACK_BELOW, drafts, viewer: viewerProp, formatting, now, initialTab, tab: tabProp, onTabChange, drills: drillsProp, onDrillChange, onOpen, onSaved, onChanged }: DashboardRendererProps & { readonly ready: ReadyParams }): ReactNode {
  const dashboard = useContentStable(dashboardProp);
  const documents = useContentStable(documentsProp);
  const dataSources = useContentStable(dataSourcesProp);
  const drills = useContentStable(drillsProp);
  const { viewer, error: viewerError } = useViewerSetup(viewerProp, dashboard, documents);
  const tabs = useMemo(() => visibleTabs(dashboard, viewer), [dashboard, viewer]);
  const [rootRef, width] = useWidth();
  // `initialTab` seeds the selection; a name that matches no visible tab falls back to the first one below.
  const [selected, setSelected] = useState(initialTab ?? tabs[0]?.id ?? "");
  const selectedId = tabProp ?? selected;
  const shownId = tabs.find((t) => t.id === selectedId)?.id ?? tabs[0]?.id;
  // A supplied tab the viewer cannot see: report the fallback so the host's state agrees with the screen.
  const onTabChangeRef = useRef(onTabChange);
  onTabChangeRef.current = onTabChange;
  useEffect(() => {
    if (tabProp !== undefined && shownId !== undefined && shownId !== tabProp) onTabChangeRef.current?.(shownId);
  }, [tabProp, shownId]);
  const selectTab = (id: string): void => {
    if (tabProp === undefined) setSelected(id);
    onTabChange?.(id);
  };
  const [reloadKey, setReloadKey] = useState(0);
  // One bump for every successful write in any widget: a form save (onSaved)
  // and a write inside a table/board/calendar (onChanged) both go through it.
  // A reload never calls onChanged back, so this cannot loop.
  const bump = (): void => setReloadKey((k) => k + 1);
  // A form starts from the record it saved itself, so its own saves must not make it read `startFrom` again.
  const ownSaves = useRef(new Map<string, number>());
  // The host hears of a write after the dashboard has reloaded its own widgets' keys.
  const changed = (itemId: string): void => {
    bump();
    onChanged?.(itemId);
  };
  const { Tabs, Panel, ErrorSummary } = registry.layout;

  const setupErrors = [...checkDashboard(dashboard, documents, dataSources), ...(viewerError ? [viewerError] : [])];
  if (setupErrors.length > 0) return <ErrorSummary errors={setupErrors} />;

  const tab = tabs.find((t) => t.id === selectedId) ?? tabs[0];
  if (!tab) return <p data-yadad-dashboard-nothing="">There is nothing to show you here.</p>;
  const stacked = width !== undefined && width < stackBelow;
  const columns = stacked ? 1 : (tab.columns ?? DEFAULT_COLUMNS);

  const drillProps = (id: string): { drill?: readonly DrillStep[]; onDrillChange?: (drill: readonly DrillStep[]) => void } => {
    const own = drills?.[id];
    const drill = own ?? (onDrillChange ? [] : undefined);
    return { ...(drill !== undefined ? { drill } : {}), ...(onDrillChange ? { onDrillChange: (d: readonly DrillStep[]) => onDrillChange(id, d) } : {}) };
  };
  const renderWidget = (item: GridItem): ReactNode => {
    const view = documents.views.get(item.view);
    const entity = view && view.kind !== "dashboard" ? documents.entities.get(view.entity) : undefined;
    if (!view || !entity) return null; // reported by checkDashboard
    if (item.widget === "count" || item.widget === "stat") {
      return view.kind === "table" ? (
        <WidgetParams view={view} params={params} now={now}>
          {(tableReady) => <CountLoader widget={item} view={view} entity={entity} registry={registry} dataSources={dataSources} reloadKey={reloadKey} formatting={formatting} now={now} ready={ready} tableReady={tableReady} viewer={viewer} />}
        </WidgetParams>
      ) : null;
    }
    if (item.widget === "series") {
      return view.kind === "table" ? (
        <WidgetParams view={view} params={params} now={now}>
          {(tableReady) => <SeriesLoader widget={item} itemId={item.id} view={view} entity={entity} registry={registry} dataSources={dataSources} entities={documents.entities} reloadKey={reloadKey} ready={ready} tableReady={tableReady} viewer={viewer} {...(formatting ? { formatting } : {})} {...(now ? { now } : {})} />}
        </WidgetParams>
      ) : null;
    }
    if (view.kind === "form") {
      return <FormRenderer entity={entity} view={view} {...(params ? { params } : {})} {...(now ? { now } : {})} registry={registry} dataSources={dataSources} viewer={viewer} entities={documents.entities} {...(view.startFrom !== undefined || view.record !== undefined ? { documents, reloadKey: reloadKey - (ownSaves.current.get(item.id) ?? 0) } : {})} onSaved={(record) => { ownSaves.current.set(item.id, (ownSaves.current.get(item.id) ?? 0) + 1); onSaved?.(item.id, record); changed(item.id); }} {...(drafts ? { drafts } : {})} {...(formatting ? { formatting } : {})} />;
    }
    if (view.kind === "table") {
      return <TableRenderer {...(onOpen ? { onOpen } : {})} entity={entity} view={view} {...(params ? { params } : {})} registry={registry} dataSources={dataSources} entities={documents.entities} documents={documents} reloadKey={reloadKey} viewer={viewer} {...(formatting ? { formatting } : {})} {...(now ? { now } : {})} onChanged={() => changed(item.id)} {...(drafts !== undefined ? { drafts } : {})} {...drillProps(item.id)} />;
    }
    if (view.kind === "calendar") {
      return <CalendarRenderer {...(onOpen ? { onOpen } : {})} entity={entity} view={view} {...(params ? { params } : {})} registry={registry} dataSources={dataSources} entities={documents.entities} documents={documents} reloadKey={reloadKey} viewer={viewer} {...(formatting ? { formatting } : {})} {...(now ? { now } : {})} onChanged={() => changed(item.id)} {...(drafts !== undefined ? { drafts } : {})} />;
    }
    if (view.kind === "board") {
      // The group-by choice is uncontrolled inside a cell (RFC 0005).
      return <BoardRenderer {...(onOpen ? { onOpen } : {})} entity={entity} view={view} {...(params ? { params } : {})} registry={registry} dataSources={dataSources} entities={documents.entities} documents={documents} reloadKey={reloadKey} viewer={viewer} {...(formatting ? { formatting } : {})} {...(now ? { now } : {})} onChanged={() => changed(item.id)} {...(drafts !== undefined ? { drafts } : {})} />;
    }
    return null;
  };

  const grid = (
    <div
      data-yadad-grid={tab.id}
      data-yadad-grid-stacked={stacked ? "" : undefined}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        // Stacked cards size to their content; fixed rows only matter side by side.
        gridAutoRows: stacked ? "auto" : "var(--yadad-grid-row-height, 4rem)",
        gap: "var(--yadad-grid-gap, 1rem)",
      }}
    >
      {[...visibleItems(tab, viewer)].sort(readingOrder).map((item) => (
        <div
          key={`${tab.id}/${item.id}`}
          data-yadad-grid-item={item.id}
          style={
            stacked
              ? { gridColumn: "1 / -1", minWidth: 0 }
              : { gridColumn: `${item.x + 1} / span ${item.w}`, gridRow: `${item.y + 1} / span ${item.h}`, minWidth: 0 }
          }
        >
          <Panel>{renderWidget(item)}</Panel>
        </div>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} data-yadad-dashboard={dashboard.id}>
      {tabs.length === 1 ? (
        // One tab: the strip would repeat the page title and push content down on a phone. The
        // grid keeps a named landmark instead, so the page does not lose the region.
        <section aria-label={dashboard.title ?? dashboard.id}>{grid}</section>
      ) : (
        <Tabs label={dashboard.title ?? dashboard.id} tabs={tabs.map((t) => ({ id: t.id, title: t.title }))} selected={tab.id} onSelect={selectTab} panel={grid} />
      )}
    </div>
  );
}

/** A count, stat or series reads its table's filter, whose params are the table's own. */
function WidgetParams({ view, params, now, children }: { readonly view: TableView; readonly params: ParamValues | undefined; readonly now: Date | undefined; readonly children: (ready: ReadyParams) => ReactNode }): ReactNode {
  const { resolved, derived } = useParamScope(view, params, now);
  return <ParamsGate resolved={resolved} derived={derived}>{children}</ParamsGate>;
}

/** The table's filter and the widget's own (which reads the dashboard's params), as they are sent. */
function useFigureFilter(tableFilter: Condition | undefined, widgetFilter: Condition | undefined, tableReady: ReadyParams, ready: ReadyParams): Condition | undefined {
  return useMemo((): Condition | undefined => {
    const parts = [applyParams(tableFilter, tableReady), applyParams(widgetFilter, ready)].filter((c): c is Condition => c !== undefined);
    return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { op: "and", conditions: parts };
  }, [tableFilter, widgetFilter, tableReady, ready]);
}

/** What a figure's `{ startOf }` resolves with, and when the clock has changed what its filter asks for (RFC 0013 item 9). */
function useFigureClock(view: TableView, widget: object, entity: EntityDocument, filter: Condition | undefined, formatting: FieldFormatting | undefined, now: Date | undefined): { readonly epoch: number; readonly context: { readonly entity: EntityDocument; readonly timeZone?: string } } {
  const timeZone = formatting?.timeZone;
  const context = { entity, ...(timeZone !== undefined ? { timeZone } : {}) };
  const tick = useClock(followsClock(view, widget), timeZone, now);
  const epoch = useRollover(() => JSON.stringify(resolveRelativeDates(filter, now, context) ?? null), filter, tick);
  return { epoch, context };
}

/** Grouped digits and at most two decimals, in the viewer's locale. */
const numberText = (n: number, formatting: FieldFormatting | undefined): string => new Intl.NumberFormat(formatting?.locale, { maximumFractionDigits: 2 }).format(n);
const NO_VALUE = "\u2014";

const withUnit = (text: string, unit: string | undefined): string => (unit === undefined || text === NO_VALUE ? text : `${text} ${unit}`);
/** The first few units by name; a column of free text could hold many. */
const namedUnits = (units: readonly string[]): string => (units.length > 3 ? `${units.slice(0, 3).join(", ")} and ${units.length - 3} more` : units.join(", "));

/** A stat's value as text: written as its field is (RFC 0013 item 7), else grouped digits and at most two decimals; a dash for nothing. */
function formatStat(value: AggregateResult["value"], formatting: FieldFormatting | undefined, write?: (n: number) => string): string {
  if (value === undefined) return NO_VALUE;
  return typeof value === "number" ? (write ? write(value) : numberText(value, formatting)) : value;
}

/** The format of the field a measure reads: for `min`, `max`, `sum` and `avg` of one field, not for counts or products. */
function measureFormat(measure: Measure, entity: EntityDocument): NumberFieldFormat | undefined {
  if (measure.op === "count" || measure.op === "countDistinct" || "product" in measure) return undefined;
  const field = entity.fields.find((f) => f.id === measure.field);
  return field?.type === "number" ? field.format : undefined;
}

/** Loads a count or a stat and shows it through the registry's count component (a labelled number). */
function CountLoader({
  widget,
  view,
  entity,
  registry,
  dataSources,
  reloadKey,
  formatting,
  now,
  ready,
  tableReady,
  viewer,
}: {
  ready: ReadyParams;
  tableReady: ReadyParams;
  viewer: ResolvedViewer;
  widget: CountWidget | StatWidget;
  view: TableView;
  entity: EntityDocument;
  registry: Registry<ReactNode>;
  dataSources: ReadonlyMap<string, DataAdapter>;
  reloadKey: number;
  formatting?: FieldFormatting | undefined;
  now?: Date | undefined;
}): ReactNode {
  const [answer, setAnswer] = useState<Answer<AggregateResult>>({});
  const adapter = dataSources.get(view.dataSource);
  const filter = useFigureFilter(view.filter, widget.filter, tableReady, ready);
  const measure: Measure = widget.widget === "stat" ? widget.measure : COUNT;
  // Stable across renders while the document is unchanged.
  const measureKey = JSON.stringify(measure);
  const nowMs = now?.getTime();
  const { epoch, context } = useFigureClock(view, widget, entity, filter, formatting, now);
  const [attempt, setAttempt] = useState(0);
  // RFC 0013 item 8: another unit of the viewer is another question, so a figure is not shown under it.
  const unitKey = viewerUnitKey(entity, viewer);
  const viewerNow = useRef(viewer);
  viewerNow.current = viewer;

  useEffect(() => {
    if (!adapter) return;
    let current = true;
    // aggregate() turns relative dates into fixed ones, so the adapter (and any server) never sees them.
    aggregate(adapter, entity.id, JSON.parse(measureKey) as Measure, { ...context, viewer: viewerNow.current, ...(filter ? { filter } : {}), ...(nowMs !== undefined ? { now: new Date(nowMs) } : {}) })
      .then((next) => {
        if (current) setAnswer({ for: filter, under: unitKey, result: next });
      })
      .catch((error: unknown) => {
        if (current) setAnswer({ for: filter, under: unitKey, failure: failureOf(error) });
      });
    return () => {
      current = false;
    };
  }, [adapter, entity.id, filter, measureKey, nowMs, epoch, context.timeZone, reloadKey, attempt, unitKey]);
  const { result, failure } = answer.for === filter && answer.under === unitKey ? answer : NO_ANSWER;

  const Count = registry.widgets.count;
  if (failure !== undefined) {
    return <LoadFailure registry={registry} failure={failure} onRetry={() => { setAnswer({}); setAttempt((n) => n + 1); }} />;
  }
  if (widget.widget === "count") {
    // A counting server answers `total` in one read; a counting-free one walked pages up to the cap, and the cap with more pending shows "5000+" (RFC 0007).
    const capped = result !== undefined && result.partial && result.read === AGGREGATE_MAX_RECORDS;
    return <Count label={widget.label} value={result?.total} {...(capped ? { text: `${numberText(AGGREGATE_MAX_RECORDS, formatting)}+` } : {})} />;
  }
  const value = typeof result?.value === "number" ? result.value : undefined;
  const format = measureFormat(measure, entity);
  const write = format === undefined ? undefined : (n: number): string => formatMeasureValue(n, format, measure.op, formatting?.locale);
  const text = result === undefined ? undefined : formatStat(result.value, formatting, write);
  return (
    <>
      <Count label={widget.label} value={value} {...(text !== undefined ? { text: withUnit(text, result?.unit) } : {})} />
      {result?.mixedUnits ? (
        <small data-yadad-stat-mixed="" role="note">
          Mixed units ({namedUnits(result.mixedUnits)}): no figure.
        </small>
      ) : null}
      {result?.partial ? (
        <small data-yadad-stat-partial="" role="note">
          Partial: the first {numberText(result.read, formatting)}{result.total > result.read ? ` of ${numberText(result.total, formatting)}` : ""} records.
        </small>
      ) : null}
    </>
  );
}

const COUNT: Measure = { op: "count" };

/** A figure with the filter it answers: after a param change the old number is not shown as the new one's. */
interface Answer<T> {
  readonly for?: Condition | undefined;
  /** The viewer's units it was asked under. */
  readonly under?: string | undefined;
  readonly result?: T | undefined;
  readonly failure?: Failure | undefined;
}
const NO_ANSWER: Answer<never> = {};

/** A date series' group label, formatted for the viewer (card 43f): short day, "Week of <date>", "<Month YYYY>". */
function seriesDateLabel(key: string, bucket: "day" | "week" | "month", formatting: FieldFormatting | undefined): string {
  // A date is a calendar date: format it in UTC so the host's zone cannot shift it a day.
  const locale = formatting?.locale;
  if (bucket === "month") return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
  const short = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));
  return bucket === "week" ? `Week of ${short}` : short;
}

/** What each group's number is, in words — the value-axis label the chart shows (RFC 0001 slice 2, decision 6). */
export function measureLabel(measure: Measure, entity?: EntityDocument): string {
  // The field's own label, as the form and the table show it; its id only when there is no such field.
  const name = (id: string): string => entity?.fields.find((f) => f.id === id)?.label ?? id;
  switch (measure.op) {
    case "count":
      return "Count";
    case "countDistinct":
      return `Distinct ${name(measure.field)}`;
    case "min":
      return `Minimum ${name(measure.field)}`;
    case "max":
      return `Maximum ${name(measure.field)}`;
    case "sum":
    case "avg": {
      const what = measure.op === "sum" ? "Sum" : "Average";
      return "product" in measure ? `${what} of ${name(measure.product[0])} \u00d7 ${name(measure.product[1])}` : `${what} of ${name(measure.field)}`;
    }
  }
}

/**
 * Loads a series and hands the registry's `widgets.series` its ready-to-draw
 * props (RFC 0001 slice 2): the engine computes groups, buckets, gaps and the
 * cap through `aggregateSeries`, and this loader adds only what needs a document
 * or a locale — group labels (select/text raw, boolean Yes/No, dates formatted,
 * reference ids resolved through the references hook) and the measure's words.
 * The component draws; nothing here does. With no `widgets.series` in the
 * registry the widget names the missing key, as a missing `layout.Calendar` does.
 */
function SeriesLoader({
  widget,
  itemId,
  view,
  entity,
  registry,
  dataSources,
  entities,
  formatting,
  reloadKey,
  now,
  ready,
  tableReady,
  viewer,
}: {
  ready: ReadyParams;
  tableReady: ReadyParams;
  viewer: ResolvedViewer;
  widget: SeriesWidget;
  /** The grid item's id, for error paths. */
  itemId: string;
  view: TableView;
  entity: EntityDocument;
  registry: Registry<ReactNode>;
  dataSources: ReadonlyMap<string, DataAdapter>;
  entities: ReadonlyMap<string, EntityDocument>;
  formatting?: FieldFormatting;
  reloadKey: number;
  now?: Date;
}): ReactNode {
  const nowMs = now?.getTime();
  const [answer, setAnswer] = useState<Answer<SeriesResult>>({});
  const adapter = dataSources.get(view.dataSource);
  const filter = useFigureFilter(view.filter, widget.filter, tableReady, ready);
  const groupField = entity.fields.find((f) => f.id === widget.groupBy.field);
  const spec: SeriesSpec = useMemo(
    () => ({
      groupBy: { ...widget.groupBy, type: groupField?.type === "date" ? "date" : groupField?.type === "boolean" ? "boolean" : groupField?.type === "reference" ? "reference" : "text" },
      measure: widget.measure,
      ...(widget.sort ? { sort: widget.sort } : {}),
      ...(widget.limit !== undefined ? { limit: widget.limit } : {}),
    }),
    // The document is stable; stringify keeps the effect's identity honest.
    [JSON.stringify(widget.groupBy), JSON.stringify(widget.measure), JSON.stringify(widget.sort ?? null), widget.limit ?? null, groupField?.type],
  );

  const { epoch, context } = useFigureClock(view, widget, entity, filter, formatting, now);
  const [attempt, setAttempt] = useState(0);
  const unitKey = viewerUnitKey(entity, viewer);
  const viewerNow = useRef(viewer);
  viewerNow.current = viewer;

  useEffect(() => {
    if (!adapter) return;
    let current = true;
    aggregateSeries(adapter, entity.id, spec, { ...context, viewer: viewerNow.current, ...(filter ? { filter } : {}), ...(nowMs !== undefined ? { now: new Date(nowMs) } : {}) })
      .then((next) => {
        if (current) setAnswer({ for: filter, under: unitKey, result: next });
      })
      .catch((error: unknown) => {
        if (current) setAnswer({ for: filter, under: unitKey, failure: failureOf(error) });
      });
    return () => {
      current = false;
    };
  }, [adapter, entity.id, spec, filter, nowMs, epoch, context.timeZone, reloadKey, attempt, unitKey]);
  const { result, failure } = answer.for === filter && answer.under === unitKey ? answer : NO_ANSWER;

  // Reference groups label through the same hook the tables use, so the 39b
  // unwired-target warning fires the same way when the host forgot an entity.
  const referenceField = groupField?.type === "reference" ? groupField : undefined;
  const wants = useMemo(
    () => (referenceField && result ? result.groups.map((g) => ({ field: referenceField, id: g.key })) : []),
    [referenceField, result],
  );
  const references = useReferences(adapter, entities, [], wants, reloadKey);

  const { ErrorSummary } = registry.layout;
  if (failure !== undefined) {
    return <LoadFailure registry={registry} failure={failure} onRetry={() => { setAnswer({}); setAttempt((n) => n + 1); }} />;
  }
  const Series = registry.widgets.series;
  if (!Series) {
    return (
      <ErrorSummary
        errors={[{ path: "/widgets/series", code: "required", message: `This registry has no widgets.series component, so the series widget ${itemId} cannot be drawn.`, hint: "Add a widgets.series component to the registry." }]}
      />
    );
  }

  const bucket = widget.groupBy.bucket ?? "day";
  const format = measureFormat(widget.measure, entity);
  const groups = (result?.groups ?? []).map((g) => ({
    key: g.key,
    label:
      groupField?.type === "boolean"
        ? g.key === "true"
          ? "Yes"
          : "No"
        : groupField?.type === "date"
          ? seriesDateLabel(g.key, bucket, formatting)
          : referenceField
            ? references.display(referenceField, g.key).label
            : groupField !== undefined && isFormattedNumber(groupField) && g.key !== "" && Number.isFinite(Number(g.key))
              ? formatNumberValue(Number(g.key), groupField.format, formatting?.locale)
              : g.key,
    value: g.value,
    text: g.mixedUnits !== undefined ? "Mixed units" : g.value === undefined ? NO_VALUE : withUnit(format !== undefined ? formatMeasureValue(g.value, format, widget.measure.op, formatting?.locale) : numberText(g.value, formatting), g.unit),
  }));
  const unit = result?.unit;
  const axis =
    unit === undefined && format === undefined ? undefined : (n: number): string => withUnit(format !== undefined ? formatMeasureValue(n, format, undefined, formatting?.locale) : numberText(n, formatting), unit);
  // One axis can not carry two units: groups that differ are listed, each with its own.
  const differing = result?.mixedUnits;

  const drawn = <Series label={widget.label} display={differing ? "table" : widget.display} groups={groups} skipped={result?.skipped ?? 0} {...(result?.partial ? { partial: result.partial } : {})} loading={result === undefined} measureLabel={unit === undefined ? measureLabel(widget.measure, entity) : `${measureLabel(widget.measure, entity)} (${unit})`} aggregation={widget.measure.op} {...(axis !== undefined ? { formatValue: axis } : {})} />;
  return (
    <>
      {drawn}
      {differing ? (
        <small data-yadad-series-mixed="" role="note">
          Mixed units ({namedUnits(differing)}).{widget.display === "table" ? "" : " Shown as a table."}
        </small>
      ) : null}
    </>
  );
}

/** Every widget must point at a view that exists and fits it, with its entity and data source. */
function checkDashboard(dashboard: DashboardView, documents: DocumentSet, dataSources: ReadonlyMap<string, DataAdapter>): DocumentError[] {
  const errors: DocumentError[] = [];
  const add = (path: (string | number)[], message: string, hint: string) => errors.push({ path: jsonPointer(path), code: "invalid-value", message, hint });
  dashboard.tabs.forEach((tab, i) =>
    tab.items.forEach((item, j) => {
      const path = ["tabs", i, "items", j];
      const view = documents.views.get(item.view);
      if (!view) return add([...path, "view"], `No view with id "${item.view}".`, `Use one of: ${[...documents.views.keys()].join(", ")}.`);
      if (view.kind === "dashboard") return add([...path, "view"], `"${item.view}" is a dashboard; dashboards cannot be nested.`, "Embed a form, table or calendar view.");
      if ((item.widget === "count" || item.widget === "stat" || item.widget === "series") && view.kind !== "table") return add([...path, "view"], `A ${item.widget} widget needs a table view; "${item.view}" is a ${view.kind}.`, "Point it at a table view.");
      const entity = documents.entities.get(view.entity);
      if (!entity) return add([...path, "view"], `View "${view.id}" is for entity "${view.entity}", which is not loaded.`, "Load that entity document.");
      if (!dataSources.has(view.dataSource)) add([...path, "view"], `View "${view.id}" uses data source "${view.dataSource}", which was not provided.`, "Add it to the dataSources the host passes in.");
      if ((item.widget === "count" || item.widget === "stat" || item.widget === "series") && item.filter) {
        for (const field of conditionFields(item.filter)) {
          // the reserved "id" is a legal filter target even when the entity declares no "id" field
          if (isReservedIdField(entity, field)) continue;
          if (!entity.fields.some((f) => f.id === field)) add([...path, "filter"], `Field "${field}" does not exist on entity "${entity.id}".`, `Use one of: ${entity.fields.map((f) => f.id).join(", ")}.`);
        }
      }
      if (item.widget === "stat" || item.widget === "series") {
        for (const field of measureFields(item.measure)) {
          if (!entity.fields.some((f) => f.id === field)) add([...path, "measure"], `Field "${field}" does not exist on entity "${entity.id}".`, `Use one of: ${entity.fields.map((f) => f.id).join(", ")}.`);
        }
      }
      if (item.widget === "series" && !entity.fields.some((f) => f.id === item.groupBy.field)) {
        add([...path, "groupBy"], `Field "${item.groupBy.field}" does not exist on entity "${entity.id}".`, `Use one of: ${entity.fields.map((f) => f.id).join(", ")}.`);
      }
      return undefined;
    }),
  );
  return errors;
}

function measureFields(measure: Measure): readonly string[] {
  if (measure.op === "count") return [];
  return "product" in measure ? measure.product : [measure.field];
}
