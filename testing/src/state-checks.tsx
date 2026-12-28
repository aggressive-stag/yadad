// Check every state of a view in one test, imported as "@yadad/testing/state-checks"
// (like the contract kit it needs a DOM and a test runner, so the main entry
// stays free of them). It never imports a renderer: the host passes a
// `render` function that wires its own.

import { act, render as mount } from "@testing-library/react";
import { isRowParamBinding, sectionItems } from "@yadad/core"; // RFC 0008/9: card 47b
import type { BoardProps, CalendarProps, DataAdapter, DataRecord, DiffSegment, Document, EntityDocument, FieldDisplayProps, FormView, ParamValues, RecordValues, Registry, ResolvedViewer, TableProps, TabsProps, ViewDocument } from "@yadad/core";
import { applyParamsToQuickFilters, availableActions, bindingValues, rowOpenParams, canEditField, canUpdate, columnEditable, compareCells, createDraftStore, evaluateFormRules, resolveParams, rowActionVisible, formDraftId, startingValues, viewEditable, viewStates, visibleColumns, visibleTabs } from "@yadad/runtime";
import type { DraftStore, ReadyParams, SkippedState, ViewStatesOptions } from "@yadad/runtime";
import axe from "axe-core";
import type { ReactNode } from "react";
import { mockRegistry } from "./mock-registry.js";
import { sourceStates } from "./source-states.js";
import type { SourceViewState } from "./source-states.js";
import type { StateAdapter } from "./state-adapter.js";

/** The named checks, one per kind of problem. */
export type StateCheck =
  | "render-threw"
  | "console-error"
  | "yadad-warning"
  | "field-shown-but-hidden"
  | "field-missing"
  | "required-marker"
  | "accessible-name"
  | "error-message"
  | "viewer-visibility"
  | "editable-offered"
  | "editable-missing"
  | "can-fields-offered"
  | "can-fields-missing"
  | "group-by-ignored"
  | "mode-ignored"
  | "anchor-ignored"
  | "action-offered"
  | "action-missing"
  | "done-missing"
  | "done-offered"
  | "saved-filter"
  | "diff-missing"
  | "diff-offered"
  | "sort-offered"
  | "sort-missing"
  | "quick-default"
  | "notice-missing"
  | "axis-missing"
  | "grid-fault"
  /** A document names a data source key the host does not provide (option `dataSources`). */
  | "data-source-missing"
  | "params-missing"
  | "params-ignored"
  /** A form with `record` whose record is not there shows a form, or says nothing (RFC 0013 item 4). */
  | "record-not-found"
  /** A `param` row action offers the wrong records, or `onOpen` was given the wrong thing. */
  | "open-target"
  | "too-many-skipped";

export interface StateProblem {
  readonly check: StateCheck;
  readonly message: string;
}

/** The outcome for one state. `problems` is empty when the state is fine. */
export interface StateCheckResult {
  readonly id: string;
  readonly label: string;
  readonly problems: readonly StateProblem[];
}

/** What `render` gets besides the state: the pieces to wire into a renderer. */
export interface StateRenderContext {
  /** The view being rendered. */
  readonly view: ViewDocument;
  /** The entity of the view, when it has one (a dashboard does not). */
  readonly entity: EntityDocument | undefined;
  readonly documents: readonly Document[];
  readonly registry: Registry<ReactNode>;
  /** Seeded with the state's records and put in its source state. */
  readonly adapter: StateAdapter;
  /** `adapter` under every data source key the documents use, ready for a renderer's `dataSources` prop. */
  readonly dataSources: ReadonlyMap<string, DataAdapter>;
  /** For a form state: a draft store holding the state's values, for the form's `drafts` prop. Undefined otherwise. */
  readonly drafts: { readonly store: DraftStore } | undefined;
  /** The `now` the states were built with. */
  readonly now: Date;
  /** The viewer this state renders for (`state.viewer`). */
  readonly viewer: ResolvedViewer;
  /** True on the "viewer not provided" state: leave the renderer's `viewer` prop out entirely. */
  readonly omitViewer: boolean;
  /**
   * Pass to the renderer's `onOpen` prop. The checks record what it is given: a view whose row action binds
   * params has plain rows without it, which is reported.
   */
  readonly onOpen: (target: { readonly view: string; readonly params: ParamValues }) => void;
}

export interface CheckViewStatesOptions {
  /** Zone generated `datetime` values are rendered in; passed to `viewStates` (defaults to "UTC" there). */
  readonly timeZone?: string;
  /** The view document, or its id among `documents`. */
  readonly view: ViewDocument | string;
  /** Every document the view needs: its entity, and for a dashboard the views it embeds. */
  readonly documents: readonly Document[];
  /** Renders one state with the host's renderer. Called once per state. */
  readonly render: (state: SourceViewState, context: StateRenderContext) => ReactNode;
  /** Passed to `render` as `context.registry`. Defaults to the mock registry. */
  readonly registry?: Registry<ReactNode>;
  /**
   * The data source keys your host provides. Each view among `documents` that names
   * another key adds one `data-source-missing` problem to the first result. Unset: not checked, and
   * every key a document names is served.
   */
  readonly dataSources?: readonly string[];
  /** The moment relative dates resolve against. Required, so the states are the same on every run. */
  readonly now: Date;
  /** The most data states (see `viewStates`). */
  readonly limit?: ViewStatesOptions["limit"];
  readonly embeddedLimit?: ViewStatesOptions["embeddedLimit"];
  readonly manyRecords?: ViewStatesOptions["manyRecords"];
  /** Checks to leave out. */
  readonly skip?: readonly StateCheck[];
  /** How long to wait for a loading source to (not) settle, in milliseconds. Defaults to 30. */
  readonly settleMs?: number;
  /** The longest to wait for a ready state to stop showing a loading indicator, in milliseconds. Defaults to 2000. */
  readonly timeoutMs?: number;
  /**
   * Axis ids the grid must contain (`field:<id>`, `records`, `mode`, `group`,
   * `tab`, `widget`, a viewer fact's id, `permission`, `action:<id>`,
   * `paging`, `filter`, `done`). Each listed id missing from the view's grid adds one
   * `axis-missing` problem to the first result — a view that silently lost
   * its permission axis (say, its last editable column in a refactor) would
   * otherwise stay green with fewer states and nothing to say so.
   */
  readonly expectAxes?: readonly string[];
  /**
   * The most declared-limit skips (`skippedStates` of kind `"limit"`) the view
   * may have. Unset: any number. Above it the report fails with
   * `too-many-skipped`. Grid faults always fail, whatever this is.
   */
  readonly maxSkipped?: number;
}

const AXE_NAME_RULES = [
  "button-name",
  "input-button-name",
  "label",
  "select-name",
  "link-name",
  "aria-input-field-name",
  "aria-toggle-field-name",
  "aria-command-name",
  "aria-dialog-name",
  "aria-meter-name",
  "aria-progressbar-name",
  "aria-tooltip-name",
  "aria-treeitem-name",
  "role-img-alt",
  "image-alt",
  "frame-title",
  "summary-name",
  "nested-interactive",
];

export interface StateCheckReport {
  readonly results: StateCheckResult[];
  /** How many states were rendered — size test timeouts by this, not by guesswork. */
  readonly states: number;
  /** `"full"`: every combination of the axes. `"pairwise"`: every pair of values from two axes appears in some state. */
  readonly strategy: "full" | "pairwise";
  /** False when `limit` cut the grid short: a green run then covers a sample, not every combination. */
  readonly complete: boolean;
  /** The ids of the axes the grid varied along (the data axes, then `source`). */
  readonly axes: readonly string[];
  /** States the grid left out on purpose (e.g. a state a condition makes unreachable). */
  readonly skipped: number;
  /** Every skipped state with its reason. `"fault"` skips fail the report (`grid-fault`); `"limit"` skips are the grid's declared limits. */
  readonly skippedStates: readonly SkippedState[];
}

/**
 * Like `checkViewStates`, but reports what the grid actually covered: a green
 * run over a view with 9,000 combinations may prove only a pairwise cover, and
 * a consumer sizing test timeouts needs the state count, not a guess.
 */
export async function checkViewStatesReport(options: CheckViewStatesOptions): Promise<StateCheckReport> {
  const { documents, now } = options;
  const view = typeof options.view === "string" ? documents.find((d): d is ViewDocument => isView(d) && d.id === options.view) : options.view;
  if (!view) throw new RangeError(`view "${String(options.view)}" is not among the documents`);
  const entity = "entity" in view ? documents.find((d): d is EntityDocument => d.kind === "entity" && d.id === view.entity) : undefined;
  const registry = options.registry ?? mockRegistry;
  const skip = new Set(options.skip ?? []);
  const keys = new Set<string>(documents.flatMap((d) => (isView(d) && "dataSource" in d ? [d.dataSource] : [])));
  if ("dataSource" in view) keys.add(view.dataSource);

  const stateOptions: ViewStatesOptions = {
    now,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.embeddedLimit !== undefined ? { embeddedLimit: options.embeddedLimit } : {}),
    ...(options.manyRecords !== undefined ? { manyRecords: options.manyRecords } : {}),
    ...(options.timeZone !== undefined ? { timeZone: options.timeZone } : {}),
  };
  const grid = sourceStates(viewStates(view, documents, stateOptions), documents);

  const missingAxes: StateProblem[] = (options.expectAxes ?? [])
    .filter((axis) => !grid.axes.some((a) => a.id === axis))
    .map((axis) => ({ check: "axis-missing" as const, message: `state grid for view "${view.id}" has no "${axis}" axis — its states are silently absent` }));

  const provided = options.dataSources;
  const missingSources: StateProblem[] =
    provided === undefined
      ? []
      : documents.filter(isView).flatMap((d) =>
          "dataSource" in d && !provided.includes(d.dataSource)
            ? [{ check: "data-source-missing" as const, message: `${d.kind} view "${d.id}" uses data source "${d.dataSource}", which the host does not provide. It provides: ${provided.map((k) => `"${k}"`).join(", ") || "none"}.` }]
            : [],
        );

  const results: StateCheckResult[] = [];
  for (const state of grid.states) {
    const problems = await checkState(state, view, entity, documents, registry, keys, options, skip);
    results.push({ id: state.id, label: state.label, problems: problems.filter((p) => !skip.has(p.check)) });
  }
  const gridProblems: StateProblem[] = [
    ...(skip.has("data-source-missing") ? [] : missingSources),
    ...(skip.has("axis-missing") ? [] : missingAxes),
    ...(skip.has("grid-fault") ? [] : grid.skipped.filter((s) => s.kind === "fault").map((s) => ({ check: "grid-fault" as const, message: `${s.id}: ${s.reason}` }))),
  ];
  const limitSkips = grid.skipped.filter((s) => s.kind === "limit").length;
  if (options.maxSkipped !== undefined && limitSkips > options.maxSkipped && !skip.has("too-many-skipped")) {
    gridProblems.push({ check: "too-many-skipped", message: `${limitSkips} states were skipped (limit ${options.maxSkipped}): ${grid.skipped.filter((s) => s.kind === "limit").map((s) => `${s.id} (${s.reason})`).join("; ")}` });
  }
  if (gridProblems.length > 0) {
    if (results.length === 0) results.push({ id: "no-states", label: "no states rendered", problems: [] });
    results[0] = { ...results[0]!, problems: [...gridProblems, ...results[0]!.problems] };
  }
  return { results, states: grid.states.length, strategy: grid.strategy, complete: grid.complete, axes: grid.axes.map((a) => a.id), skipped: grid.skipped.length, skippedStates: grid.skipped.map((s) => ({ id: s.id, reason: s.reason, kind: s.kind })) };
}

/**
 * Renders every state of a view (its data states from `viewStates` crossed with
 * the source states from `sourceStates`) with the host's `render` function and
 * checks each one. Needs a DOM: call it from a test file with
 * `// @vitest-environment jsdom`. For what the grid covered, call
 * `checkViewStatesReport` — this is its `results`.
 */
export async function checkViewStates(options: CheckViewStatesOptions): Promise<StateCheckResult[]> {
  return (await checkViewStatesReport(options)).results;
}

/**
 * Flattens results into one line per problem, "<state label>: <check>: <message>".
 * Use `expect(problems(await checkViewStates(...))).toEqual([])`: a failure lists every failing state.
 */
export function problems(results: readonly StateCheckResult[]): string[] {
  return results.flatMap((r) => r.problems.map((p) => `${r.label} [${r.id}]: ${p.check}: ${p.message}`));
}

async function checkState(
  state: SourceViewState,
  view: ViewDocument,
  entity: EntityDocument | undefined,
  documents: readonly Document[],
  registry: Registry<ReactNode>,
  keys: ReadonlySet<string>,
  options: CheckViewStatesOptions,
  skip: ReadonlySet<StateCheck>,
): Promise<StateProblem[]> {
  const found: StateProblem[] = [];
  const adapter = state.adapter();
  // RFC 0013 item 1: a view missing a required param must not read anything, so the reads are counted.
  let reads = 0;
  const { find, findOne } = adapter;
  adapter.find = (...args) => (reads++, find(...args));
  adapter.findOne = (...args) => (reads++, findOne(...args));
  const resolved = resolveParams(view, state.render.params, options.now);
  const seen: Seen = { tables: [], tabs: [], calendars: [], boards: [], displays: [] };
  const observed = observe(registry, seen);
  const dataSources = new Map<string, DataAdapter>([...keys].map((k) => [k, adapter]));
  const drafts = draftsFor(state, view, entity);
  const opened: Opened[] = [];
  const logged: string[] = [];
  const warned: string[] = [];
  // Manual swaps for error and warn, not vi.spyOn: the checks then need no test
  // runner (a host can run them in a page), and a host that spies on either
  // method itself gets its own spy back, untouched, once the check is done.
  const previousError = console.error;
  console.error = (...args: unknown[]): void => {
    logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ").slice(0, 300));
  };
  const previousWarn = console.warn;
  console.warn = (...args: unknown[]): void => {
    const line = args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ").slice(0, 300);
    // Only `yadad:` warnings are findings; everything else passes through untouched.
    if (line.startsWith("yadad:")) warned.push(line);
    else previousWarn(...args);
  };
  let unmount: (() => void) | undefined;
  try {
    let container: HTMLElement;
    try {
      const element = options.render(state, { view, entity, documents, registry: observed, adapter, dataSources, drafts, now: options.now, viewer: state.viewer, omitViewer: state.omitViewer === true, onOpen: (target) => void opened.push(target) });
      const mounted = mount(element);
      unmount = mounted.unmount;
      container = mounted.container;
    } catch (error) {
      found.push({ check: "render-threw", message: errorText(error) });
      return found;
    }
    try {
      await settle(container, state, options);
      if (state.render.kind === "dashboard" && resolved.status === "ready") await openTab(container, view, state);
      await settle(container, state, options);
    } catch (error) {
      found.push({ check: "render-threw", message: errorText(error) });
      return found;
    }
    for (const line of logged) found.push({ check: "console-error", message: line });
    for (const line of warned) found.push({ check: "yadad-warning", message: line });
    if (resolved.status === "missing") {
      // The one thing this state shows: the message, once, with nothing read. No other check applies.
      const times = (container.textContent ?? "").split(resolved.message).length - 1;
      if (times !== 1) found.push({ check: "params-missing", message: `a required param is missing, so "${resolved.message}" must be shown once; it is shown ${times} times` });
      if (reads > 0) found.push({ check: "params-missing", message: `a required param is missing, but the data source was read ${reads} times` });
      if (!skip.has("accessible-name")) found.push(...(await nameChecks(container)));
      return found;
    }
    if (view.params !== undefined && (container.textContent ?? "").includes("nothing chosen yet.")) {
      found.push({ check: "params-ignored", message: "every required param was given, but the page says one is missing: pass the state's `params` to the renderer" });
    }
    // A form with `record` draws no fields until it has the record.
    const unread = view.kind === "form" && view.record !== undefined && (state.source === "loading" || state.source === "error" || state.source === "not-found");
    if (view.kind === "form" && entity && !unread) found.push(...formChecks(container, view, entity, state));
    if (state.source === "not-found" && (container.querySelector("[data-yadad-form]") !== null || !(container.textContent ?? "").includes("no longer exists"))) {
      found.push({ check: "record-not-found", message: "the record is not there: the form must say so and show no form" });
    }
    found.push(...viewerChecks(container, view, state, seen));
    if (resolved.status === "ready") found.push(...(await openChecks(container, view, documents, state, seen, resolved, opened)));
    found.push(...groupChecks(state, seen));
    found.push(...calendarChecks(state, seen));
    if (entity) {
      found.push(...actionChecks(entity, view, documents, state, seen));
      found.push(...diffChecks(entity, view, state, seen));
    }
    found.push(...sortChecks(entity, view, seen));
    found.push(...noticeChecks(container, state, adapter));
    if (view.kind === "table" && entity) {
      // A default that reads a param starts where the state's value says.
      const quickFilters = resolved.status === "ready" ? applyParamsToQuickFilters(view.quickFilters, resolved) : view.quickFilters;
      found.push(...(await quickDefaultChecks(container, entity, quickFilters === undefined ? view : { ...view, quickFilters: [...quickFilters] }, state, options)));
    }
    if (!skip.has("accessible-name")) found.push(...(await nameChecks(container)));
    if (!skip.has("error-message") && state.source === "error") found.push(...errorChecks(container, adapter));
  } finally {
    unmount?.();
    console.error = previousError;
    console.warn = previousWarn;
  }
  return found;
}

type Opened = Parameters<StateRenderContext["onOpen"]>[0];

/** The ids of the table rows that draw a row-action control (the renderer marks each). */
const rowOpenIds = (container: HTMLElement): ReadonlySet<string> => new Set([...container.querySelectorAll("[data-yadad-row-open]")].map((el) => el.getAttribute("data-yadad-row-open") ?? ""));

/**
 * RFC 0013 item 2: a `param` row action offers its control exactly on the records that have something to pass,
 * and one press hands `onOpen` every param the target requires and nothing it does not declare.
 */
async function openChecks(container: HTMLElement, view: ViewDocument, documents: readonly Document[], state: SourceViewState, seen: Seen, ready: ReadyParams, opened: Opened[]): Promise<StateProblem[]> {
  if (view.kind !== "table" && view.kind !== "calendar" && view.kind !== "board") return [];
  const action = view.rowAction;
  if (!action) return [];
  const bind = action.bind.filter(isRowParamBinding);
  const render = state.render;
  if (bind.length === 0 || (render.kind !== "table" && render.kind !== "calendar" && render.kind !== "board")) return [];
  const target = documents.filter(isView).find((d) => d.id === action.open);
  const entity = documents.find((d): d is EntityDocument => d.kind === "entity" && d.id === view.entity);
  if (!target || !entity) return [{ check: "open-target", message: `the row action opens "${action.open}": pass it, and the view's entity, among \`documents\`` }];
  const calendar = seen.calendars.at(-1);
  const board = seen.boards.at(-1);
  const ids = view.kind === "table" ? (seen.tables.at(-1)?.rows.map((r) => r.id) ?? []) : calendar ? calendar.days.flatMap((d) => d.entries).map((e) => e.id) : (board?.columns.flatMap((c) => c.cards).map((c) => c.id) ?? []);
  const items = [...(calendar?.days.flatMap((d) => d.entries) ?? []), ...(board?.columns.flatMap((c) => c.cards) ?? [])];
  const onOpenItem = calendar ? calendar.onOpenEntry : board?.onOpenCard;
  const offered = view.kind === "table" ? rowOpenIds(container) : new Set(onOpenItem ? items.filter((i) => i.openable !== false).map((i) => i.id) : []);
  const visible = rowActionVisible(action, state.viewer);
  const out: StateProblem[] = [];
  let first: string | undefined;
  for (const id of ids) {
    const record = render.records.find((r) => r.id === id);
    if (!record) continue;
    const want = visible && rowOpenParams(bind, bindingValues(record, entity), target, ready).status === "open";
    if (want && !offered.has(id)) out.push({ check: "open-target", message: `"${id}" offers no way to open "${target.id}" although it has everything to pass: pass \`context.onOpen\` to the renderer` });
    if (!want && offered.has(id)) out.push({ check: "open-target", message: `"${id}" offers to open "${target.id}" although ${visible ? "it has nothing usable to pass" : "this viewer may not"}` });
    if (want && offered.has(id)) first ??= id;
  }
  if (first === undefined || out.length > 0) return out;
  const before = opened.length;
  const button = [...container.querySelectorAll("[data-yadad-row-open]")].find((el) => el.getAttribute("data-yadad-row-open") === first)?.querySelector("button");
  await act(async () => {
    if (view.kind === "table") button?.click();
    else onOpenItem?.(first);
  });
  const calls = opened.slice(before);
  const call = calls[0];
  if (calls.length !== 1 || !call) return [{ check: "open-target", message: `one press on "${first}" must call \`onOpen\` once; it called it ${calls.length} times` }];
  const declared = target.params ?? [];
  const missing = declared.filter((p) => p.optional !== true && p.default === undefined && call.params[p.id] === undefined).map((p) => p.id);
  const extra = Object.keys(call.params).filter((key) => !declared.some((p) => p.id === key));
  if (call.view !== target.id) out.push({ check: "open-target", message: `\`onOpen\` named "${call.view}" instead of "${target.id}"` });
  if (missing.length > 0) out.push({ check: "open-target", message: `\`onOpen\` was not given ${missing.join(", ")}, which "${target.id}" requires` });
  if (extra.length > 0) out.push({ check: "open-target", message: `\`onOpen\` was given ${extra.join(", ")}, which "${target.id}" does not declare` });
  return out;
}

const isView = (d: Document): d is ViewDocument => d.kind !== "entity" && d.kind !== "viewer";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The saved-draft path is how a renderer takes a form state's values. */
function draftsFor(state: SourceViewState, view: ViewDocument | undefined, entity: EntityDocument | undefined): { readonly store: DraftStore } | undefined {
  if (state.render.kind !== "form" || !entity || Object.keys(state.render.values).length === 0) return undefined;
  const data = new Map<string, string>();
  const store = createDraftStore({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  });
  // A form's draft is kept under its hidden starting values, so it is seeded there.
  const id = view?.kind === "form" && entity && state.render.kind === "form" ? formDraftId(entity, view, state.render.params, { now: state.render.now, viewer: state.viewer }) : undefined;
  const record = state.render.records?.find((r) => r.id === id);
  store.save(state.render.view, id, { values: state.render.values, entityRevision: entity.revision, savedAt: state.render.now.getTime(), ...(record ? { recordVersion: record.version } : {}) });
  return { store };
}

/** What the form of this state starts with, under its sample params. */
function startingIn(state: SourceViewState, view: FormView, entity: EntityDocument): RecordValues {
  if (state.render.kind !== "form") return {};
  const params = resolveParams(view, state.render.params, state.render.now);
  return params.status === "ready" ? startingValues(entity, view, params, { now: state.render.now, viewer: state.viewer }) : {};
}

const isBusy = (container: HTMLElement): boolean => container.querySelector('[aria-busy="true"]') !== null || /(^|\s)Loading…/.test(container.textContent ?? "");

/** Lets pending reads settle. A loading source never does, so it only gets a short wait. */
async function settle(container: HTMLElement, state: SourceViewState, options: CheckViewStatesOptions): Promise<void> {
  const pause = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  await pause(0);
  if (state.source === "loading") return pause(options.settleMs ?? 30);
  const deadline = Date.now() + (options.timeoutMs ?? 2000);
  while (isBusy(container) && Date.now() < deadline) await pause(10);
  await pause(0);
}

/** A dashboard shows its first tab; the state may be on another. */
async function openTab(container: HTMLElement, view: ViewDocument, state: SourceViewState): Promise<void> {
  if (view.kind !== "dashboard" || state.render.kind !== "dashboard") return;
  const tabId = state.render.tab;
  if (view.tabs[0]?.id === tabId) return;
  // A tab this viewer may not see is not listed, so there is nothing to open: the check below sees that it is absent.
  const visible = visibleTabs(view, state.viewer);
  if (!visible.some((t) => t.id === tabId)) return;
  // One visible tab means no strip at all: the renderer shows that tab's grid directly.
  if (visible.length === 1) return;
  const title = view.tabs.find((t) => t.id === tabId)?.title;
  const button = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent?.trim() === title);
  if (!button) throw new Error(`no tab named "${title ?? tabId}" to open`);
  await act(async () => void button.click());
}

/** Which of the entity's fields have a control on screen, found by the control id the renderer gives each (`...-<fieldId>`). */
function shownFields(container: HTMLElement, entity: EntityDocument, ids: readonly string[]): Map<string, HTMLElement> {
  const found = new Map<string, HTMLElement>();
  const byLength = [...ids].sort((a, b) => b.length - a.length);
  for (const el of container.querySelectorAll<HTMLElement>("[data-yadad-form] [id]")) {
    const id = el.id;
    const field = byLength.find((f) => id.endsWith(`-${f}`) && entity.fields.some((x) => x.id === f));
    if (field !== undefined && !found.has(field)) found.set(field, el);
  }
  return found;
}

function markedRequired(container: HTMLElement, control: HTMLElement): boolean {
  if ((control as HTMLInputElement).required === true || control.getAttribute("aria-required") === "true") return true;
  const label = control.id ? container.querySelector(`label[for="${CSS.escape(control.id)}"]`) : null;
  return label !== null && /\*|\brequired\b/i.test(label.textContent ?? "");
}

function formChecks(container: HTMLElement, view: FormView, entity: EntityDocument, state: SourceViewState): StateProblem[] {
  const out: StateProblem[] = [];
  if (state.render.kind !== "form") return out;
  const items = view.sections.flatMap(sectionItems); // RFC 0008/9: card 47b
  const under = state.render.records?.[0]?.values ?? startingIn(state, view, entity);
  const rules = evaluateFormRules(view, { ...under, ...state.render.values }, state.viewer);
  const shown = shownFields(container, entity, items.map((i) => i.field));
  for (const item of items) {
    const field = entity.fields.find((f) => f.id === item.field);
    const control = shown.get(item.field);
    if (rules.hidden.has(item.field)) {
      if (control) out.push({ check: "field-shown-but-hidden", message: `"${item.field}" is shown but its visibleWhen is false` });
      continue;
    }
    if (!control) {
      out.push({ check: "field-missing", message: `"${item.field}" is not shown but its visibleWhen is true` });
      continue;
    }
    const expected = field?.required === true || rules.required.has(item.field);
    const marked = markedRequired(container, control);
    if (expected !== marked) out.push({ check: "required-marker", message: `"${item.field}" ${marked ? "is marked required but is not" : "is required but not marked"} in this state` });
  }
  return out;
}

async function nameChecks(container: HTMLElement): Promise<StateProblem[]> {
  const results = await axe.run(container, { runOnly: { type: "rule", values: AXE_NAME_RULES }, resultTypes: ["violations"] });
  return results.violations.flatMap((v) => v.nodes.map((n) => ({ check: "accessible-name" as const, message: `${v.help}: ${n.html.slice(0, 120)}` })));
}

/** A failed read must put its message on screen. */
function errorChecks(container: HTMLElement, adapter: StateAdapter): StateProblem[] {
  const text = container.textContent ?? "";
  if (adapter.options.message !== "" && text.includes(adapter.options.message)) return [];
  return [{ check: "error-message", message: `the data source failed ("${adapter.options.message}") but no message is visible` }];
}

/**
 * RFC 0010 item 6: a header is sortable exactly when the view and the column both allow it (and the field is
 * not a reference). An unsortable column is "not offered" and must reach the component as plain text.
 */
function sortChecks(entity: EntityDocument | undefined, view: ViewDocument, seen: Seen): StateProblem[] {
  const table = seen.tables.at(-1);
  if (view.kind !== "table" || !entity || !table) return [];
  const out: StateProblem[] = [];
  for (const column of view.columns) {
    const field = entity.fields.find((f) => f.id === column.field);
    const header = table.columns.find((c) => c.id === column.field);
    if (!field || !header) continue; // a column this viewer cannot see has no header: the visibility check owns that
    // The group keys of a grouped table are fixed inside a group, so their headers offer no sort (RFC 0013 item 5).
    const grouping = view.groupBy !== undefined && (column.field === view.groupBy.field || column.field === view.groupBy.orderBy);
    const expected = view.sortable !== false && column.sortable !== false && field.type !== "reference" && !grouping;
    if (header.sortable && !expected) out.push({ check: "sort-offered", message: `column "${column.field}" is declared unsortable but its header is offered for sorting` });
    if (!header.sortable && expected) out.push({ check: "sort-missing", message: `column "${column.field}" is sortable but its header is not offered for sorting` });
  }
  return out;
}

/** RFC 0010 item 7: a notice state must put the server's text on screen, in a status region with its tone. */
function noticeChecks(container: HTMLElement, state: SourceViewState, adapter: StateAdapter): StateProblem[] {
  if (state.source !== "notice-info" && state.source !== "notice-warning") return [];
  const tone = state.source === "notice-info" ? "info" : "warning";
  const region = [...container.querySelectorAll<HTMLElement>('[role="status"]')].find((el) => (el.textContent ?? "").includes(adapter.options.message));
  if (!region) return [{ check: "notice-missing", message: `the data source sent a ${tone} notice ("${adapter.options.message}") but no status region shows it` }];
  const shown = region.getAttribute("data-tone");
  if (shown !== null && shown !== tone) return [{ check: "notice-missing", message: `the notice has tone "${tone}" but the page shows it as "${shown}"` }];
  return [];
}

/**
 * RFC 0010 item 4: the `quick` axis. In "applied" every defaulted text or select filter control shows its default;
 * in "cleared" the check clears each one the way a viewer would, and the control must then be empty. A `reference` filter
 * is a select over the target entity's records (RFC 0011 item 3) and is checked the same way.
 */
async function quickDefaultChecks(container: HTMLElement, entity: EntityDocument, view: ViewDocument, state: SourceViewState, options: CheckViewStatesOptions): Promise<StateProblem[]> {
  if (view.kind !== "table" || state.render.kind !== "table" || state.render.quickDefaults === undefined) return [];
  const out: StateProblem[] = [];
  for (const q of view.quickFilters ?? []) {
    const field = entity.fields.find((f) => f.id === q.field);
    if (!field || typeof q.default !== "string" || (field.type !== "text" && field.type !== "select" && field.type !== "reference")) continue;
    const control = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-yadad-filter-field="${q.field}"] input, [data-yadad-filter-field="${q.field}"] select`);
    if (!control) continue; // no control for this viewer: the visibility check owns that
    // A reference picker lists the target's records through the data source: while that load is pending or has failed there is no option to show.
    if (field.type === "reference" && (state.source === "loading" || state.source === "error")) continue;
    if (state.render.quickDefaults === "applied") {
      if (control.value !== q.default) out.push({ check: "quick-default", message: `quick filter "${q.field}" has default "${q.default}" but its control shows "${control.value}"` });
      continue;
    }
    const proto = control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(control, "");
      control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
    await act(async () => void (await new Promise((r) => setTimeout(r, options.settleMs ?? 30))));
    const after = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-yadad-filter-field="${q.field}"] input, [data-yadad-filter-field="${q.field}"] select`);
    if (after && after.value !== "") out.push({ check: "quick-default", message: `quick filter "${q.field}" was cleared but its control still shows "${after.value}"` });
  }
  return out;
}

/** What the registry's layout components were given, in the order they rendered. */
interface Seen {
  readonly tables: TableProps<ReactNode>[];
  readonly tabs: TabsProps<ReactNode>[];
  readonly calendars: CalendarProps<ReactNode>[];
  readonly boards: BoardProps<ReactNode>[];
  /** One entry per field value the registry's Display components rendered, in order (RFC 0007 props checks). */
  readonly displays: Displayed[];
}

/** One text value as the registry's Display got it: what the compare checks read. */
interface Displayed {
  /** The `diff` extras the text Display was given, if any (RFC 0007 compare columns). */
  readonly diff: readonly DiffSegment[] | undefined;
}

/** The registry with its layout components wrapped to record their props. It knows no component. */
function observe(registry: Registry<ReactNode>, seen: Seen): Registry<ReactNode> {
  const layout = registry.layout;
  const { Table, Tabs, Calendar, Board } = layout;
  const textEntry = registry.fields.text;
  const TextDisplay = textEntry.Display;
  return {
    ...registry,
    fields: {
      ...registry.fields,
      text: {
        ...textEntry,
        // Records the `diff` each text value was given; the compare checks read it.
        Display: (props: FieldDisplayProps<"text">) => (seen.displays.push({ diff: props.diff }), TextDisplay(props)),
      },
    },
    layout: {
      ...layout,
      Table: (props) => (seen.tables.push(props), Table(props)),
      Tabs: (props) => (seen.tabs.push(props), Tabs(props)),
      ...(Calendar ? { Calendar: (props: CalendarProps<ReactNode>) => (seen.calendars.push(props), Calendar(props)) } : {}),
      ...(Board ? { Board: (props: BoardProps<ReactNode>) => (seen.boards.push(props), Board(props)) } : {}),
    },
  };
}

/** A board state names the field it is grouped by; the board the renderer drew must use it. */
function groupChecks(state: SourceViewState, seen: Seen): StateProblem[] {
  const board = seen.boards.at(-1);
  if (state.render.kind !== "board" || !board || state.render.groupBy === "") return [];
  if (board.groupField === state.render.groupBy) return [];
  return [{ check: "group-by-ignored", message: `this state is grouped by "${state.render.groupBy}" but the board is grouped by "${board.groupField}"` }];
}

/** A calendar state names a mode and the range it shows; the calendar the renderer drew must open on both. */
function calendarChecks(state: SourceViewState, seen: Seen): StateProblem[] {
  const calendar = seen.calendars.at(-1);
  if (state.render.kind !== "calendar" || !calendar) return [];
  const { mode, range, anchor } = state.render;
  if (calendar.mode !== mode) return [{ check: "mode-ignored", message: `this state is in ${mode} mode but the calendar is in ${calendar.mode} mode` }];
  const first = calendar.days.at(0)?.date;
  const last = calendar.days.at(-1)?.date;
  if (first === range.first && last === range.last) return [];
  return [{ check: "anchor-ignored", message: `this state is anchored on ${anchor} (${range.first} to ${range.last}) but the calendar shows ${first ?? "nothing"} to ${last ?? "nothing"}` }];
}

interface ActionUnit {
  readonly kind: "table" | "calendar" | "board";
  readonly viewId: string;
  readonly records: readonly DataRecord[];
  readonly items: readonly { readonly id: string; readonly actions: readonly string[] | undefined }[];
}

/**
 * RFC 0007: the action buttons the registry was given must be exactly the
 * actions the record allows — `availableActions` is the one answer, so a
 * withheld action (`can.actions[id] === false`), one whose `visibleWhen` is
 * false for this state, or one that should be there and is not, all surface.
 */
function actionChecks(entity: EntityDocument, view: ViewDocument, documents: readonly Document[], state: SourceViewState, seen: Seen): StateProblem[] {
  const out: StateProblem[] = [];
  const views = new Map(documents.filter((d): d is ViewDocument => isView(d)).map((d) => [d.id, d]));
  const units: ActionUnit[] = [];
  const walk = (v: ViewDocument, render: SourceViewState["render"]): void => {
    if (v.kind === "table" && render.kind === "table") {
      const table = seen.tables.at(-1);
      if (table) units.push({ kind: "table", viewId: v.id, records: render.records, items: table.rows.map((r) => ({ id: r.id, actions: r.actions?.map((a) => a.id) })) });
    } else if (v.kind === "calendar" && render.kind === "calendar") {
      const calendar = seen.calendars.at(-1);
      if (calendar) units.push({ kind: "calendar", viewId: v.id, records: render.records, items: calendar.days.flatMap((d) => d.entries).map((e) => ({ id: e.id, actions: e.actions?.map((a) => a.id) })) });
    } else if (v.kind === "board" && render.kind === "board") {
      const board = seen.boards.at(-1);
      if (board) units.push({ kind: "board", viewId: v.id, records: render.records, items: board.columns.flatMap((c) => c.cards).map((k) => ({ id: k.id, actions: k.actions?.map((a) => a.id) })) });
    } else if (v.kind === "dashboard" && render.kind === "dashboard") {
      for (const widget of render.widgets) {
        const target = views.get(widget.view);
        if (target) walk(target, widget.state.render);
      }
    }
  };
  walk(view, state.render);
  for (const unit of units) {
    const unitView = views.get(unit.viewId);
    const offered = unitView !== undefined && "recordActions" in unitView ? unitView.recordActions : undefined;
    if (offered === undefined) continue;
    for (const item of unit.items) {
      const record = unit.records.find((r) => r.id === item.id);
      if (record === undefined) continue;
      const expected = availableActions(entity, { recordActions: offered }, record, state.viewer).map((a) => a.id);
      const actual = item.actions ?? [];
      for (const id of actual) {
        if (!expected.includes(id)) out.push({ check: "action-offered", message: `${unit.kind} "${unit.viewId}" offers "${id}" on "${item.id}" but it is withheld or its visibleWhen is false for this state` });
      }
      for (const id of expected) {
        if (!actual.includes(id)) out.push({ check: "action-missing", message: `${unit.kind} "${unit.viewId}" hides "${id}" on "${item.id}" although this state allows it` });
      }
    }
  }
  return out;
}

/**
 * RFC 0007: a `compare` column's cells are word diffs against the comparator,
 * so a drawn row WITH a neighbour must reach its text Display with `diff`, and
 * a drawn row without one must not. The registry's text Display was wrapped to
 * record its props; `compareCells` is the one answer for who has a neighbour.
 */
function diffChecks(entity: EntityDocument, view: ViewDocument, state: SourceViewState, seen: Seen): StateProblem[] {
  const out: StateProblem[] = [];
  const render = state.render;
  if (view.kind !== "table" || render.kind !== "table" || render.records.length === 0) return out;
  const table = seen.tables.at(-1);
  if (table === undefined) return out;
  // The rows the component actually drew, in the order it drew them — the
  // positional compares (previousRow/nextRow) depend on the display order.
  const drawn = table.rows
    .map((r) => render.records.find((rec) => rec.id === r.id))
    .filter((r): r is DataRecord => r !== undefined);
  if (drawn.length === 0) return out;
  for (const column of view.columns) {
    if (column.compare === undefined) continue;
    const field = entity.fields.find((f) => f.id === column.field);
    if (field === undefined || field.type !== "text") continue; // the renderer only diffs text columns; validation owns the rest
    const cells = compareCells(drawn, { field: column.field, compare: column.compare });
    // A row whose comparator side is both-empty gets an EMPTY diff from
    // compareCells — it still has a neighbour, so a Display given `diff={[]}`
    // counts as given a diff. Any text Display reached with a `diff` prop does.
    const gotDiff = seen.displays.some((d) => d.diff !== undefined);
    const anyNeighbour = cells.some((c) => c !== undefined);
    if (anyNeighbour && !gotDiff) {
      out.push({ check: "diff-missing", message: `column "${column.field}" compares and a neighbour is present, but its Display was given no diff` });
    }
    if (!anyNeighbour && gotDiff) {
      out.push({ check: "diff-offered", message: `column "${column.field}" compared every shown row against nothing, yet its Display was given a diff` });
    }
  }
  return out;
}

const buttonsNamed = (container: HTMLElement, match: (text: string) => boolean): number => [...container.querySelectorAll("button")].filter((b) => match(b.textContent?.trim() ?? "")).length;

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/**
 * What the viewer may see and do, against what the registry was given (RFC 0006):
 * tabs and table columns shown only when allowed; an inline editor, a move or an
 * open handler offered only when the viewer condition holds and the record is
 * not locked, and offered whenever both do.
 */
function viewerChecks(container: HTMLElement, view: ViewDocument, state: SourceViewState, seen: Seen): StateProblem[] {
  const out: StateProblem[] = [];
  const viewer = state.viewer;
  const refusedId = (id: string): boolean => {
    const render = state.render;
    const record = render.kind === "table" || render.kind === "calendar" || render.kind === "board" ? render.records.find((r) => r.id === id) : undefined;
    return record !== undefined && !canUpdate(record);
  };
  if (view.kind === "dashboard") {
    const tabs = seen.tabs.at(-1)?.tabs.map((t) => t.id);
    const expected = visibleTabs(view, viewer).map((t) => t.id);
    if (tabs && !same(tabs, expected)) out.push({ check: "viewer-visibility", message: `tabs shown are [${tabs.join(", ")}] but this viewer may see [${expected.join(", ")}]` });
  }
  if (view.kind === "table") {
    const table = seen.tables.at(-1);
    const shown = visibleColumns(view, viewer);
    // a trailing "_actions" column is the renderer's own (edit and open buttons), not a document column
    const headers = table?.columns.map((c) => c.id).filter((id) => !id.startsWith("_")) ?? [];
    if (table && shown.length > 0 && !same(headers, shown.map((c) => c.field))) {
      out.push({ check: "viewer-visibility", message: `columns shown are [${headers.join(", ")}] but this viewer may see [${shown.map((c) => c.field).join(", ")}]` });
    }
    if (table && shown.length === 0) out.push({ check: "viewer-visibility", message: "a table is rendered although this viewer may see none of its columns" });
    if (state.render.kind === "table" && (view.filters?.length ?? 0) > 0) {
      const chips = [...container.querySelectorAll('nav[aria-label="Saved filters"] button')];
      const lit = state.render.savedFilter;
      for (const filter of view.filters ?? []) {
        const chip = chips.find((c) => c.textContent?.trim() === filter.name);
        if (chip === undefined) out.push({ check: "saved-filter", message: `saved filter "${filter.name}" has no chip` });
        else if ((chip.getAttribute("aria-pressed") === "true") !== (lit === filter.id)) out.push({ check: "saved-filter", message: `saved filter "${filter.name}" is ${lit === filter.id ? "lit in the state but not pressed" : "pressed but not lit in the state"}` });
      }
    }
    if (table) {
      const anyColumn = shown.some((c) => columnEditable(c, viewer));
      // RFC 0008 item 9 (card 47h): can.fields narrows the edit affordance per record — a row
      // offers Edit only when some editable column's field is open on THAT record.
      const recordFor = (id: string): DataRecord | undefined => {
        const render = state.render;
        return render.kind === "table" ? render.records.find((r) => r.id === id) : undefined;
      };
      const mayEdit = (rowId: string): boolean => {
        const record = recordFor(rowId);
        if (record === undefined) return !refusedId(rowId);
        return canUpdate(record) && shown.some((c) => columnEditable(c, viewer) && canEditField(record, c.field));
      };
      const expected = anyColumn ? table.rows.filter((r) => mayEdit(r.id)).length : 0;
      const edits = buttonsNamed(container, (t) => t === "Edit");
      if (edits > expected) out.push({ check: "editable-offered", message: `${edits} rows offer an inline edit but this viewer or the record may edit in ${expected}` });
      if (edits < expected) out.push({ check: "editable-missing", message: `${edits} rows offer an inline edit but ${expected} may be edited` });
      if (view.rowAction) {
        const opens = rowOpenIds(container).size;
        // A `param` action may offer fewer (a row with nothing to pass); `openChecks` counts those exactly.
        const want = view.rowAction.bind.some(isRowParamBinding) ? opens : rowActionVisible(view.rowAction, viewer) ? table.rows.length : 0;
        if (opens > want) out.push({ check: "editable-offered", message: `${opens} rows open another view but this viewer may not` });
        if (opens < want) out.push({ check: "editable-missing", message: `${opens} of ${want} rows open another view although this viewer may` });
      }
    }
  }
  if (view.kind === "calendar" || view.kind === "board") {
    const editable = viewEditable(view, viewer);
    const calendar = seen.calendars.at(-1);
    const board = seen.boards.at(-1);
    const items: readonly { readonly id: string; readonly movable: boolean; readonly done?: { readonly checked: boolean; readonly disabled: boolean } }[] = calendar ? calendar.days.flatMap((d) => d.entries) : board ? board.columns.flatMap((c) => c.cards) : [];
    // RFC 0008 item 9 (card 47h): can.fields narrows the drag — a record whose move field the
    // server withheld is not movable, and one it left open is movable whenever the view is.
    const collection = state.render.kind === "calendar" || state.render.kind === "board" ? state.render : undefined;
    const moveFieldId = collection === undefined || view.editable !== true || editable !== true ? undefined : collection.kind === "board" ? collection.groupBy : view.kind === "calendar" ? view.dateField : undefined;
    if (collection !== undefined && moveFieldId !== undefined) {
      for (const record of collection.records) {
        const item = items.find((i) => i.id === record.id);
        if (item === undefined || record.can?.fields === undefined) continue; // a plain lock is the editable check's business
        const expected = canUpdate(record) && canEditField(record, moveFieldId);
        if (item.movable && !expected) out.push({ check: "can-fields-offered", message: `"${record.id}" is movable but can.fields withholds "${moveFieldId}" (or the record is locked)` });
        if (!item.movable && expected) out.push({ check: "can-fields-missing", message: `"${record.id}" is not movable although can.fields leaves "${moveFieldId}" open` });
      }
    }
    // RFC 0008 item 3: a doneField view hands every entry a done toggle whose state mirrors the record, and the component draws it as a checkbox.
    if (collection !== undefined && (calendar || board)) {
      const boxes = [...container.querySelectorAll('input[type="checkbox"]')];
      let wanted = 0;
      for (const item of items) {
        const record = collection.records.find((r) => r.id === item.id);
        if (view.doneField === undefined) {
          if (item.done !== undefined) out.push({ check: "done-offered", message: `"${item.id}" got a done toggle but the view has no doneField` });
          continue;
        }
        if (item.done === undefined) {
          out.push({ check: "done-missing", message: `"${item.id}" got no done toggle although the view declares doneField "${view.doneField}"` });
          continue;
        }
        wanted++;
        if (record === undefined) continue;
        const expectedDisabled = editable !== true || !canEditField(record, view.doneField);
        if (item.done.checked !== (record.values[view.doneField] === true)) out.push({ check: "done-offered", message: `"${item.id}" done.checked is ${String(item.done.checked)} but the stored ${view.doneField} differs` });
        if (item.done.disabled && !expectedDisabled) out.push({ check: "done-missing", message: `"${item.id}" done toggle is disabled although the viewer may write ${view.doneField}` });
        if (!item.done.disabled && expectedDisabled) out.push({ check: "done-offered", message: `"${item.id}" done toggle is enabled but the viewer or the record forbids writing ${view.doneField}` });
      }
      // A day over `maxEntriesPerDay` draws only `shown` entries behind a "+N more": the hidden ones need no checkbox.
      if (calendar) wanted = Math.max(0, wanted - calendar.days.reduce((sum, d) => sum + (d.overflow?.hidden ?? 0), 0));
      if (view.doneField !== undefined && boxes.length < wanted) out.push({ check: "done-missing", message: `${boxes.length} checkboxes are drawn for ${wanted} done toggles: the component set drops the completion checkbox` });
    }
    const onMove = calendar ? calendar.onMove : board?.onMove;
    const onOpen = calendar ? calendar.onOpenEntry : board?.onOpenCard;
    if (calendar || board) {
      if (!editable && onMove) out.push({ check: "editable-offered", message: "onMove is passed but this viewer may not move" });
      if (editable && !onMove) out.push({ check: "editable-missing", message: "onMove is not passed although this viewer may move" });
      for (const item of items) {
        const expected = editable && !refusedId(item.id);
        if (item.movable && !expected) out.push({ check: "editable-offered", message: `"${item.id}" is movable but ${editable ? "the record is locked" : "this viewer may not move"}` });
        if (!item.movable && expected) out.push({ check: "editable-missing", message: `"${item.id}" is not movable although it may be moved` });
      }
      if (view.rowAction) {
        const want = rowActionVisible(view.rowAction, viewer);
        if (want && !onOpen) out.push({ check: "editable-missing", message: "entries do not open another view although this viewer may" });
        if (!want && onOpen) out.push({ check: "editable-offered", message: "entries open another view but this viewer may not" });
      }
    }
  }
  return out;
}
