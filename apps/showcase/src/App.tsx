import { optionValue, validateDocument } from "@yadad/core"; // RFC 0008: card 47a adds optionValue
import type { ResolvedViewer, ViewerDocument, ViewerFactValue, BoardView, CalendarView, DashboardView, DataAdapter, Document, EntityDocument, FormView, Registry, TableView, ViewDocument } from "@yadad/core";
import { addWidget, blankBoard, blankDashboard, blankEntity, blankForm, blankTable, BoardViewEditor, CalendarViewEditor, ViewerPanel, DashboardLayoutEditor, EntityFieldsEditor, FormViewEditor, idFromTitle, TableViewEditor, uniqueItemId } from "@yadad/editor";
import { BoardRenderer, CalendarRenderer, DashboardRenderer, FormRenderer, TableRenderer } from "@yadad/renderer";
import type { DocumentSet, DrillStep } from "@yadad/renderer";
import { applyPatch, createDraftStore, createKeyValueAdapter, createMemoryAdapter, resolveViewer } from "@yadad/runtime";
import type { DraftStorage, DraftStore, KeyValueStore } from "@yadad/runtime";

import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { bookingEntity, bookingsAdapter } from "./bookings";
import { withLatency } from "./latency";
import { checklistItemEntity, personEntity, taskEntity, tasksAdapter } from "./tasks";
import { teamAdapter, teamViewer, teamViews } from "./team";
import { DECISION_CODES, NOTE_KEYS, reviewDocuments, reviewStore } from "./review";
import type { ReviewStore } from "./review";
import dashboardTraining from "../../../fixtures/valid/dashboard-training.json?raw";
import entityHello from "../../../fixtures/valid/entity-hello.json?raw";
import entityWorkoutSet from "../../../fixtures/valid/entity-workout-set.json?raw";
import formHello from "../../../fixtures/valid/form-hello.json?raw";
import formLogSet from "../../../fixtures/valid/form-log-set.json?raw";
import tableExerciseHistory from "../../../fixtures/valid/table-exercise-history.json?raw";
import tableSets from "../../../fixtures/valid/table-sets.json?raw";
import { loadDocumentSet } from "./documents";
import { stressAdapter, stressDocuments } from "./stress";
import { DayPage } from "./day";
import { ChosenPage } from "./chosen";
import { OpenPage } from "./open";
import { WithStatesPreview } from "./editor-preview";
import { StatesPage } from "./states";

/** The fixture documents, as raw JSON. Edit those files and the page follows. */
export const defaultSources: readonly string[] = [entityWorkoutSet, formLogSet, tableSets, tableExerciseHistory, dashboardTraining, entityHello, formHello];

/** Views rendered at the top level of the page, by id. */
export const defaultRoots: readonly string[] = ["training", "hello_form", "bookings_board", "bookings_calendar", "tasks_board", "tasks_table", "tasks_home", "drill_home", "team_home"];

/** The review page's sections, in reading order: changes, history, decisions, the join. */
const REVIEW_ROOTS: readonly string[] = ["review_changes", "review_history", "review_decisions", "review_decision_records"];

/** The bookings table the calendar's row action opens for a booking. */
const bookingsTable: TableView = {
  kind: "table",
  specVersion: 3,
  id: "booking_history",
  title: "Bookings",
  entity: "booking",
  revision: 1,
  dataSource: "bookings",
  columns: [{ field: "title" }, { field: "day" }, { field: "client" }, { field: "status" }, { field: "kind" }],
  quickFilters: [{ field: "status" }, { field: "kind" }],
};

/**
 * The calendar page's documents: a bookings calendar with a colour field and
 * a row action that opens the bookings table scoped to the clicked booking.
 * They are not fixture files (they need a seeded data source), so they are
 * written as code, the way a host would build a view around its own data.
 */
const bookingsView: CalendarView = {
  kind: "calendar",
  specVersion: 9,
  id: "bookings_calendar",
  title: "Bookings",
  entity: "booking",
  revision: 1,
  dataSource: "bookings",
  dateField: "day",
  titleField: "title",
  detailFields: ["client", "kind"],
  colorField: "status",
  doneField: "completed",
  maxEntriesPerDay: 4,
  sort: [{ field: "title", dir: "asc" }],
  modes: ["month", "week"],
  weekStartsOn: 1,
  editable: true,
  recordActions: ["flag", "snooze"],
  rowAction: { open: "booking_history", bind: [{ field: "client", to: "client" }] },
};

/**
 * The same bookings as a board by status, shown above the calendar: one record on the page in two views,
 * as a host's dashboard often has, so focus after a move or an action has to find its own view's copy.
 */
const bookingsBoard: BoardView = {
  kind: "board",
  specVersion: 9,
  id: "bookings_board",
  title: "Bookings by status",
  entity: "booking",
  revision: 1,
  dataSource: "bookings",
  groupBy: [{ field: "status" }],
  titleField: "title",
  cardFields: ["client"],
  sort: [{ field: "title", dir: "asc" }],
  editable: true,
  recordActions: ["flag", "snooze"],
};

/**
 * The board page's documents: tasks grouped by status, owner or priority
 * (the viewer picks), editable so a move changes the field, and the same
 * board embedded in a small dashboard.
 */
const tasksView: BoardView = {
  kind: "board",
  specVersion: 9,
  id: "tasks_board",
  title: "Tasks",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  groupBy: [{ field: "status" }, { field: "owner" }, { field: "priority" }],
  titleField: "title",
  cardFields: ["owner", "priority", "tags"],
  sort: [{ field: "title", dir: "asc" }],
  editable: true,
  doneField: "done",
  recordActions: ["flag", "snooze"],
};

/**
 * The tasks table (card 47h): a tags column with a quick filter over tags,
 * two named saved filters (RFC 0009 item 5) and an addForm the "Add task"
 * control opens (RFC 0008 item 4). A filter is a server query, so it cannot read
 * the viewer: `fieldEqFact` is legal in a form item's `visibleWhen`, not here.
 */
const tasksTable: TableView = {
  kind: "table",
  specVersion: 9,
  id: "tasks_table",
  title: "All tasks",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  columns: [
    { field: "ref" },
    { field: "title" },
    { field: "status" },
    { field: "priority" },
    { field: "tags", sortable: false },
    { field: "due_time" },
    { field: "owner" },
  ],
  // RFC 0010 items 4, 5 and 6: opens on active work, with its own labels and a text hint; the tags column is not sortable.
  quickFilters: [
    { field: "title", label: "Search", placeholder: "Search titles" },
    { field: "status", label: "Status", default: "In progress" },
    { field: "tags" },
    { field: "priority" },
  ],
  filters: [
    { id: "open", name: "Open", condition: { op: "neq", field: "status", value: "Done" } },
    { id: "high", name: "High priority", condition: { op: "eq", field: "priority", value: "High" } },
  ],
  addForm: "tasks_batch_form",
  editForm: "tasks_edit_form", // card 99: a row's Edit button opens the task, checklist included
  sort: [{ field: "title", dir: "asc" }],
};

/** The table's addForm: a batch form (RFC 0008 item 6) with a sub-record checklist (RFC 0009 item 3). */
const tasksBatchForm: FormView = {
  kind: "form",
  specVersion: 9,
  id: "tasks_batch_form",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  repeat: "batch",
  sections: [
    { id: "details", title: "Task", items: [{ field: "title" }, { field: "priority" }, { field: "owner" }, { field: "tags" }, { field: "due_time" }] },
    { id: "checklist", title: "First steps", subRecords: { entity: "checklist_item", via: "task", titleField: "title", doneField: "done", orderField: "order", movable: true, addLabel: "Add step" } },
  ],
};

/** The table's editForm (card 99): the same fields as the add form, for one existing task; its checklist is that task's. */
const tasksEditForm: FormView = {
  kind: "form",
  specVersion: 9,
  id: "tasks_edit_form",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  sections: [
    { id: "details", title: "Task", items: [{ field: "title" }, { field: "status" }, { field: "priority" }, { field: "owner" }, { field: "tags" }, { field: "due_time" }] },
    { id: "checklist", title: "Steps", subRecords: { entity: "checklist_item", via: "task", titleField: "title", doneField: "done", orderField: "order", movable: true, addLabel: "Add step" } },
  ],
};

const tasksHome: DashboardView = {
  kind: "dashboard",
  specVersion: 4,
  id: "tasks_home",
  title: "Team home",
  revision: 1,
  tabs: [{ id: "work", title: "Work", items: [{ id: "board", x: 0, y: 0, w: 12, h: 10, widget: "view", view: "tasks_board" }] }],
};

/**
 * A dashboard with two drillable table widgets (RFC 0010 item 1): a task opens the tasks of the same owner,
 * a booking opens the bookings of the same client. The host keeps both drills in the URL
 * (see `UrlDrilledDashboard`), so a reload restores them.
 */
const tasksByOwner: TableView = {
  kind: "table",
  specVersion: 9,
  id: "tasks_by_owner",
  title: "Tasks",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  columns: [{ field: "ref" }, { field: "title" }, { field: "owner" }],
  pageSize: 5,
  sort: [{ field: "ref", dir: "asc" }],
  rowAction: { open: "tasks_for_owner", bind: [{ field: "owner", to: "owner" }] },
};
const tasksForOwner: TableView = {
  kind: "table",
  specVersion: 9,
  id: "tasks_for_owner",
  title: "Tasks",
  entity: "task",
  revision: 1,
  dataSource: "tasks",
  columns: [{ field: "ref" }, { field: "title" }, { field: "status" }],
  pageSize: 5,
  sort: [{ field: "ref", dir: "asc" }],
};
const bookingsByClient: TableView = {
  kind: "table",
  specVersion: 9,
  id: "bookings_by_client",
  title: "Bookings",
  entity: "booking",
  revision: 1,
  dataSource: "bookings",
  columns: [{ field: "title" }, { field: "day" }, { field: "client" }],
  pageSize: 5,
  sort: [{ field: "day", dir: "asc" }],
  rowAction: { open: "booking_history", bind: [{ field: "client", to: "client" }] },
};
const drillHome: DashboardView = {
  kind: "dashboard",
  specVersion: 9,
  id: "drill_home",
  title: "Drill-downs in the URL",
  revision: 1,
  tabs: [
    {
      id: "drills",
      title: "Drill-downs",
      items: [
        { id: "tasks", x: 0, y: 0, w: 6, h: 8, widget: "view", view: "tasks_by_owner" },
        { id: "bookings", x: 6, y: 0, w: 6, h: 8, widget: "view", view: "bookings_by_client" },
      ],
    },
    {
      id: "all_tasks",
      title: "All tasks",
      items: [{ id: "all", x: 0, y: 0, w: 12, h: 8, widget: "view", view: "tasks_by_owner" }],
    },
  ],
};

/** Folds the bookings and tasks demo documents into a loaded set, as a host would seed its own data sources. */
export function withBookings(base: DocumentSet): DocumentSet {
  const entities = new Map(base.entities);
  const views = new Map(base.views);
  entities.set(personEntity.id, personEntity);
  entities.set(taskEntity.id, taskEntity);
  views.set(tasksView.id, tasksView);
  views.set(tasksTable.id, tasksTable);
  views.set(tasksBatchForm.id, tasksBatchForm);
  views.set(tasksEditForm.id, tasksEditForm);
  views.set(tasksHome.id, tasksHome);
  for (const view of [tasksByOwner, tasksForOwner, bookingsByClient, drillHome]) views.set(view.id, view);
  entities.set(checklistItemEntity.id, checklistItemEntity);
  entities.set(bookingEntity.id, bookingEntity);
  views.set(bookingsView.id, bookingsView);
  views.set(bookingsBoard.id, bookingsBoard);
  views.set(bookingsTable.id, bookingsTable);
  for (const view of teamViews) views.set(view.id, view);
  for (const doc of reviewDocuments) {
    if (doc.kind === "entity") entities.set(doc.id, doc);
    else if (doc.kind !== "viewer") views.set(doc.id, doc);
  }
  return { ...base, entities, views, viewer: base.viewer ?? teamViewer };
}

/** Folds the stress audit documents into a loaded set (V11 fixtures, `?stress=1`). */
export function withStress(base: DocumentSet): DocumentSet {
  const entities = new Map(base.entities);
  const views = new Map(base.views);
  for (const doc of stressDocuments) {
    if (doc.kind === "entity") entities.set(doc.id, doc);
    else views.set(doc.id, doc);
  }
  return { ...base, entities, views };
}

export interface AppProps {
  /** Injected by the host: the mock registry, or a real component set. */
  readonly registry: Registry<ReactNode>;
  readonly sources?: readonly string[];
  readonly roots?: readonly string[];
  /** Where records, edited documents and form drafts persist (e.g. localStorage). Without it everything lives in memory. */
  readonly storage?: DraftStorage;
  /** Shown as a "Reset saved data" button when given. */
  readonly onReset?: () => void;
  /** Which page to open on: the live views (default) or the grid of every state. */
  readonly initialPage?: Page;
  /** The view the States page starts on. */
  readonly initialStatesView?: string;
  /** The visual audit's stress mode (V11): the long-content demo documents and their roots. */
  readonly stress?: boolean;
  /** The visual audit's empty mode: every demo data source holds zero records. */
  readonly empty?: boolean;
}

export type Page = "views" | "states" | "review" | "day" | "chosen" | "open";

const PREFIX = "yadad-showcase";
const DOCUMENTS_KEY = `${PREFIX}:documents`;

/** Edited documents saved earlier, re-validated: anything that no longer validates is dropped and reported. */
function loadEdited(storage: KeyValueStore | undefined): { docs: ReadonlyMap<string, Document>; dropped: string[] } {
  const docs = new Map<string, Document>();
  const dropped: string[] = [];
  let raw: unknown = [];
  try {
    raw = JSON.parse(storage?.getItem(DOCUMENTS_KEY) ?? "[]");
  } catch {
    dropped.push("saved documents (not valid JSON)");
  }
  for (const item of Array.isArray(raw) ? raw : []) {
    const result = validateDocument(item);
    if (result.ok) docs.set(docKey(result.value), result.value);
    else dropped.push(typeof item === "object" && item !== null && "id" in item ? String(item.id) : "a saved document");
  }
  return { docs, dropped };
}

/** Entity and view ids are unique per kind only, so edited documents are keyed by both. */
const docKey = (doc: Document) => `${doc.kind}:${doc.id}`;

type Mode =
  | { readonly kind: "view" }
  | { readonly kind: "viewer" }
  | { readonly kind: "layout"; readonly id: string }
  | { readonly kind: "fields"; readonly id: string }
  | { readonly kind: "form"; readonly id: string }
  | { readonly kind: "table"; readonly id: string }
  | { readonly kind: "calendar"; readonly id: string }
  | { readonly kind: "board"; readonly id: string };

export function App({ registry, sources = defaultSources, roots = defaultRoots, storage, onReset, initialPage = "views", initialStatesView, stress = false, empty = false }: AppProps): ReactNode {
  // The host decides which adapter backs each dataSource key. The calendar demo keeps its own
  // seeded bookings on a dedicated data source, with a wrapper that refuses moves into the past.
  // The audit's empty mode zeroes every demo source; its stress mode adds the long-content source.
  const roleRef = useRef("viewer");
  // The review demo reads the same "View as" role; only the owner may apply decisions.
  const [review] = useState<ReviewStore>(() => reviewStore(() => (roleRef.current === "owner" ? "owner" : "editor")));
  const [dataSources] = useState<ReadonlyMap<string, DataAdapter>>(() => {
    const map = new Map<string, DataAdapter>([["default", storage ? createKeyValueAdapter(storage, PREFIX) : createMemoryAdapter()]]);
    map.set("bookings", withLatency(empty ? createMemoryAdapter() : bookingsAdapter()));
    map.set("tasks", withLatency(empty ? createMemoryAdapter() : tasksAdapter()));
    map.set("team", teamAdapter(() => roleRef.current));
    map.set("review", review.adapter);
    if (stress) map.set("stress", withLatency(empty ? createMemoryAdapter() : stressAdapter()));
    return map;
  });
  // Documents saved from the editors replace the loaded ones, and persist when storage is given.
  const [initial] = useState(() => loadEdited(storage));
  // Unsaved form input survives a reload when the page has storage.
  const [draftStore] = useState(() => (storage ? createDraftStore(storage, PREFIX) : undefined));
  const [edited, setEdited] = useState<ReadonlyMap<string, Document>>(initial.docs);
  const [mode, setMode] = useState<Mode>({ kind: "view" });
  const [page, setPage] = useState<Page>(initialPage);
  const loaded = loadDocumentSet(sources);
  const documents = overlay(stress ? withStress(withBookings(loaded.documents)) : withBookings(loaded.documents), edited);
  const [appName, setAppName] = useState("");
  // What the review page's "Simulate another editor" button will bump.
  const [simTarget, setSimTarget] = useState("v|note_1|2");
  // "View as": what the host knows about the viewer. The renderers get the resolved facts; the data source reads the role.
  const [viewerInput, setViewerInput] = useState<readonly ViewerFactValue[]>([]);
  const viewer = resolveViewer(documents.viewer, viewerInput).viewer;
  roleRef.current = String(viewer.facts.find((f) => f.fact === "role")?.value ?? "viewer");
  const viewerKey = JSON.stringify(viewer.facts);
  const store = (docs: readonly Document[]) => {
    const next = new Map(edited);
    for (const doc of docs) next.set(docKey(doc), doc);
    setEdited(next);
    storage?.setItem(DOCUMENTS_KEY, JSON.stringify([...next.values()]));
    setMode({ kind: "view" });
  };
  const save = (doc: Document) => store([doc]);
  // Dashboards built here from blank are shown after the fixture ones.
  const allRoots = [...roots, ...[...edited.values()].filter((d) => d.kind === "dashboard" && !loaded.documents.views.has(d.id) && !roots.includes(d.id)).map((d) => d.id)];
  const createApp = () => {
    const title = appName.trim();
    const id = idFromTitle(title, [...documents.entities.keys(), ...documents.views.keys()], "app");
    const created = newApp(id, title);
    store(created);
    setAppName("");
  };
  // "Add a board" makes a board grouped by the entity's first groupable field, puts it on the dashboard and opens its editor.
  const addBoard = (dashboard: DashboardView, entity: EntityDocument, dataSource: string) => {
    const boardId = idFromTitle(`${entity.id} board`, [...documents.views.keys()], "board");
    const board = blankBoard(entity, boardId, dataSource);
    const tab = dashboard.tabs[0];
    if (!board || !tab) return;
    const patched = applyPatch(dashboard, addWidget(dashboard, tab.id, uniqueItemId(dashboard, tab.id, boardId), { widget: "view", view: boardId }, 6, 6));
    if (!patched.ok) return;
    store([board, { ...(patched.value as DashboardView), revision: dashboard.revision + 1 }]);
    setMode({ kind: "board", id: boardId });
  };
  const close = () => setMode({ kind: "view" });
  const { Button, FieldFrame } = registry.layout;
  const TextInput = registry.fields.text.Input;

  return (
    <main>
      <h1>yadad showcase</h1>
      <nav aria-label="Pages" data-showcase-toolbar="">
        {(["views", "states", "review", "day", "chosen", "open"] as const).map((p) => (
          <button key={p} type="button" aria-current={page === p ? "page" : undefined} onClick={() => { setPage(p); try { window.history.replaceState(null, "", p === "views" ? "#" : `#${p}`); } catch { /* no history in this environment */ } }}>
            {p === "views" ? "Views" : p === "states" ? "States" : p === "review" ? "Review" : p === "day" ? "Day" : p === "chosen" ? "Chosen" : "Open"}
          </button>
        ))}
      </nav>
      {onReset && <Button label="Reset saved data" type="button" variant="secondary" disabled={false} onPress={onReset} />}
      {initial.dropped.length > 0 && <p role="status">Some saved edits no longer validate and were ignored: {initial.dropped.join(", ")}.</p>}
      {loaded.errors.length > 0 && (
        <ul role="alert" data-testid="document-errors">
          {loaded.errors.map((e) => (
            <li key={`${e.source} ${e.path} ${e.code}`}>
              {e.source}
              {e.path}: {e.message} {e.hint}
            </li>
          ))}
        </ul>
      )}
      <div data-showcase-toolbar="">
        <FieldFrame inputId="new-app" errorId="new-app-errors" label="New app name" required={false} errors={[]}>
          <TextInput inputId="new-app" invalid={false} field={{ id: "new_app", type: "text", label: "New app name" }} value={appName} onChange={(v) => setAppName(v ?? "")} />
        </FieldFrame>
        <Button label="Start a new app" type="button" variant="secondary" disabled={appName.trim() === ""} onPress={createApp} />
      </div>
      {page === "views" && documents.viewer && mode.kind === "viewer" && (
        <ViewerPanel viewer={documents.viewer} registry={registry} documents={[...documents.entities.values(), ...documents.views.values()]} onSave={save} onCancel={close} />
      )}
      {page === "views" && documents.viewer && mode.kind !== "viewer" && (
        <Button label="Edit viewer facts" type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: "viewer" })} />
      )}
      {page === "views" && documents.viewer && <ViewAs document={documents.viewer} viewer={viewer} onChange={(fact, value) => setViewerInput([...viewer.facts.filter((f) => f.fact !== fact), { fact, value }])} />}
      {page === "day" && <DayPage registry={registry} />}
      {page === "chosen" && <ChosenPage registry={registry} />}
      {page === "open" && <OpenPage registry={registry} />}
      {page === "states" && <StatesPage documents={documents} registry={registry} {...(initialStatesView ? { initialView: initialStatesView } : {})} />}
      {page === "review" && (
        <Fragment key={viewerKey}>
          {documents.viewer && (
            <ViewAs
              document={{ ...documents.viewer, facts: documents.viewer.facts.filter((f) => f.id === "role") }}
              viewer={viewer}
              onChange={(fact, value) => setViewerInput([...viewer.facts.filter((f) => f.fact !== fact), { fact, value }])}
            />
          )}
          <div data-showcase-toolbar="">
            <label>
              Simulate another editor{" "}
              <select value={simTarget} onChange={(e) => setSimTarget(e.target.value)}>
                <optgroup label="note versions">
                  {NOTE_KEYS.flatMap((key) => [1, 2, 3].map((v) => (
                    <option key={`${key}:${v}`} value={`v|${key}|${v}`}>
                      {key} v{v}
                    </option>
                  )))}
                </optgroup>
                <optgroup label="decisions">
                  {DECISION_CODES.map((code) => (
                    <option key={code} value={`d|${code}`}>
                      {code}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <Button
              label="Simulate another editor"
              type="button"
              variant="secondary"
              disabled={false}
              onPress={() => {
                // Rewrites the record's own values, which bumps its version. The tables on
                // screen still hold the version they loaded, so the next action pressed on
                // that row earns a 409 from the adapter's staleness guard.
                const parts = simTarget.split("|");
                if (parts[0] === "v") void review.simulateAnotherEditor("record_version", review.versionId(parts[1] ?? "", Number(parts[2] ?? "1")));
                else void review.simulateAnotherEditor("decision", review.decisionId(parts[1] ?? ""));
              }}
            />
            <span role="status">Then press an action on that row: it reports a conflict, as a concurrent write would.</span>
          </div>
          {REVIEW_ROOTS.map((id) => {
            const view = documents.views.get(id);
            const entityId = view && view.kind !== "dashboard" ? view.entity : undefined;
            const entity = entityId === undefined ? undefined : documents.entities.get(entityId);
            // The review example is editable like any other page (RFC 0007):
            // the same buttons the views page offers, and the table editors
            // wrapped in the states preview through `viewEditor`.
            return (
              <section key={id} aria-label={id}>
                <div data-showcase-toolbar="">
                  {entity && <Button label={`Edit ${entity.id} fields`} type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: "fields", id: entity.id })} />}
                  {view && view.kind !== "dashboard" && <Button label={`Edit ${describe(id, documents).toLowerCase()}`} type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: view.kind, id })} />}
                </div>
                {mode.kind === "fields" && entityId !== undefined && mode.id === entityId && entity ? (
                  <EntityFieldsEditor entity={entity} views={[...documents.views.values()]} registry={registry} {...(documents.viewer ? { viewer: documents.viewer } : {})} onSave={save} onCancel={close} />
                ) : (mode.kind === "table" || mode.kind === "form" || mode.kind === "calendar" || mode.kind === "board") && mode.id === id ? (
                  viewEditor(mode, documents, registry, save, close)
                ) : (
                  renderRoot(id, documents, registry, dataSources, draftStore, viewer)
                )}
              </section>
            );
          })}
        </Fragment>
      )}
      {page === "views" && allRoots.map((id) => {
        const view = documents.views.get(id);
        const entityId = view?.kind === "dashboard" ? firstEntity(view.id, documents) : view?.entity;
        const entity = entityId ? documents.entities.get(entityId) : undefined;
        const parts = viewsOf(id, documents);
        const editing = mode.kind !== "view" && mode.kind !== "viewer" && (mode.id === id || mode.id === entityId || parts.some((v) => v.id === mode.id && v.kind === mode.kind));
        return (
          <section key={id} aria-label={id}>
            {!editing && view && (
              <div data-showcase-toolbar="">
                {view.kind === "dashboard" && <Button label="Edit layout" type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: "layout", id })} />}
                {entity && <Button label={`Edit ${entity.id} fields`} type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: "fields", id: entity.id })} />}
                {view.kind === "dashboard" && entity && !parts.some((v) => v.kind === "board") && blankBoard(entity, "probe", "default") && (
                  <Button label={`Add a board for ${entity.id}`} type="button" variant="secondary" disabled={false} onPress={() => addBoard(view, entity, parts.find((v) => v.entity === entity.id)?.dataSource ?? "default")} />
                )}
                {parts.map((v) => (
                  <Button key={v.id} label={`Edit ${describe(v.id, documents).toLowerCase()}`} type="button" variant="secondary" disabled={false} onPress={() => setMode({ kind: v.kind, id: v.id })} />
                ))}
              </div>
            )}
            {mode.kind === "layout" && mode.id === id && view?.kind === "dashboard" ? (
              <DashboardLayoutEditor dashboard={view} registry={registry} {...(documents.viewer ? { viewer: documents.viewer } : {})} onSave={save} onCancel={close} describeView={(v) => describe(v, documents)} views={[...documents.views.values()]} entities={documents.entities} />
            ) : mode.kind === "fields" && entity && mode.id === entity.id ? (
              <EntityFieldsEditor entity={entity} views={[...documents.views.values()]} registry={registry} {...(documents.viewer ? { viewer: documents.viewer } : {})} onSave={save} onCancel={close} />
            ) : (mode.kind === "form" || mode.kind === "table" || mode.kind === "calendar" || mode.kind === "board") && editing ? (
              viewEditor(mode, documents, registry, save, close)
            ) : (
              <Fragment key={viewerKey}>{renderRoot(id, documents, registry, dataSources, draftStore, viewer)}</Fragment>
            )}
          </section>
        );
      })}
    </main>
  );
}

/** The forms, tables and calendars a root shows: itself, or the views its dashboard embeds. */
function viewsOf(rootId: string, documents: DocumentSet): (FormView | TableView | CalendarView | BoardView)[] {
  const root = documents.views.get(rootId);
  if (!root) return [];
  if (root.kind !== "dashboard") return root.kind === "calendar" || root.kind === "form" || root.kind === "table" || root.kind === "board" ? [root] : [];
  const ids = [...new Set(root.tabs.flatMap((t) => t.items.filter((i) => i.widget === "view").map((i) => i.view)))];
  return ids.map((id) => documents.views.get(id)).filter((v): v is FormView | TableView | CalendarView | BoardView => v !== undefined && (v.kind === "form" || v.kind === "table" || v.kind === "calendar" || v.kind === "board"));
}

function viewEditor(mode: { readonly kind: "form" | "table" | "calendar" | "board"; readonly id: string }, documents: DocumentSet, registry: Registry<ReactNode>, save: (doc: Document) => void, close: () => void): ReactNode {
  const view = documents.views.get(mode.id);
  const entity = view && view.kind !== "dashboard" ? documents.entities.get(view.entity) : undefined;
  if (!entity) return null;
  const tableContext = { tables: [...documents.views.values()].filter((v): v is TableView => v.kind === "table"), entities: [...documents.entities.values()], views: [...documents.views.values()] };
  const viewerProp = documents.viewer ? { viewer: documents.viewer } : {};
  const wrap = (editor: (onChange: (v: ViewDocument) => void) => ReactNode): ReactNode => (
    <WithStatesPreview key={`${view?.id}-${view?.revision}`} view={view as ViewDocument} documents={documents} registry={registry} editor={editor} />
  );
  if (view?.kind === "form") return wrap((onChange) => <FormViewEditor view={view} entity={entity} registry={registry} {...viewerProp} entities={tableContext.entities} tables={tableContext.tables} onSave={save} onChange={onChange} onCancel={close} />);
  if (view?.kind === "table") return wrap((onChange) => <TableViewEditor view={view} entity={entity} registry={registry} {...viewerProp} context={tableContext} onSave={save} onChange={onChange} onCancel={close} />);
  if (view?.kind === "calendar") return wrap((onChange) => <CalendarViewEditor view={view} entity={entity} registry={registry} {...viewerProp} context={tableContext} onSave={save} onChange={onChange} onCancel={close} />);
  if (view?.kind === "board") return wrap((onChange) => <BoardViewEditor view={view} entity={entity} registry={registry} {...viewerProp} context={tableContext} onSave={save} onChange={onChange} onCancel={close} />);
  return null;
}

/**
 * A new app from blank: an entity with one text field to start from, a form
 * and a table for it, and a dashboard showing both side by side.
 */
function newApp(id: string, title: string): Document[] {
  const entity: EntityDocument = { ...blankEntity(id), fields: [{ id: "name", type: "text", label: "Name", required: true }] };
  const form = blankForm(entity, `${id}_form`, "default");
  const table = blankTable(entity, `${id}_table`, "default");
  const dashboard = blankDashboard(`${id}_home`, title);
  const items = [
    { id: "form", x: 0, y: 0, w: 6, h: 5, widget: "view" as const, view: form.id },
    ...(table ? [{ id: "table", x: 6, y: 0, w: 6, h: 5, widget: "view" as const, view: table.id }] : []),
  ];
  const home = { ...dashboard, tabs: dashboard.tabs.map((t) => ({ ...t, items })) };
  return [entity, { ...form, sections: form.sections.map((s) => ({ ...s, title })) }, ...(table ? [{ ...table, title }] : []), home] satisfies (EntityDocument | ViewDocument)[];
}

function overlay(base: DocumentSet, edited: ReadonlyMap<string, Document>): DocumentSet {
  if (edited.size === 0) return base;
  const entities = new Map(base.entities);
  const views = new Map(base.views);
  let viewer = base.viewer;
  for (const doc of edited.values()) {
    if (doc.kind === "entity") entities.set(doc.id, doc);
    else if (doc.kind === "viewer") viewer = doc;
    else views.set(doc.id, doc);
  }
  return { entities, views, ...(viewer ? { viewer } : {}) };
}

/** The entity behind a dashboard's first view widget, for its "Edit fields" button. */
function firstEntity(dashboardId: string, documents: DocumentSet): string | undefined {
  const dashboard = documents.views.get(dashboardId);
  if (dashboard?.kind !== "dashboard") return undefined;
  for (const item of dashboard.tabs.flatMap((t) => t.items)) {
    const view = documents.views.get(item.view);
    if (view && view.kind !== "dashboard") return view.entity;
  }
  return undefined;
}

function describe(viewId: string, documents: DocumentSet): string {
  const view = documents.views.get(viewId);
  if (!view) return viewId;
  if (view.kind === "table") return `Table: ${view.title ?? view.id}`;
  if (view.kind === "form") return `Form: ${view.sections[0]?.title ?? view.id}`;
  if (view.kind === "calendar") return `Calendar: ${view.title ?? view.id}`;
  if (view.kind === "board") return `Board: ${view.title ?? view.id}`;
  return view.id;
}

function renderRoot(id: string, documents: DocumentSet, registry: Registry<ReactNode>, dataSources: ReadonlyMap<string, DataAdapter>, draftStore: DraftStore | undefined, viewer: ResolvedViewer): ReactNode {
  const view = documents.views.get(id);
  if (!view) return null;
  const drafts = draftStore ? { drafts: { store: draftStore } } : {};
  if (view.kind === "dashboard" && view.id === drillHome.id) return <UrlDrilledDashboard dashboard={view} documents={documents} registry={registry} dataSources={dataSources} viewer={viewer} />;
  if (view.kind === "dashboard") return <DashboardRenderer dashboard={view} documents={documents} registry={registry} dataSources={dataSources} viewer={viewer} {...drafts} />;
  const entity = documents.entities.get(view.entity);
  if (!entity) return null;
  if (view.kind === "calendar") return <CalendarRenderer entity={entity} view={view} registry={registry} dataSources={dataSources} documents={documents} viewer={viewer} />;
  if (view.kind === "board") return <BoardRenderer entity={entity} view={view} registry={registry} dataSources={dataSources} entities={documents.entities} documents={documents} viewer={viewer} />;
  return view.kind === "form" ? (
    <FormRenderer entity={entity} view={view} registry={registry} dataSources={dataSources} viewer={viewer} {...drafts} />
  ) : (
    <TableRenderer entity={entity} view={view} registry={registry} dataSources={dataSources} documents={documents} viewer={viewer} {...drafts} />
  );
}

/** The URL parameter that holds a dashboard's drills: `?drills.<dashboard id>=<json>`. */
const drillParam = (dashboardId: string): string => `drills.${dashboardId}`;

/** The URL parameter that holds a dashboard's selected tab: `?tab.<dashboard id>=<tab id>`. */
const tabParam = (dashboardId: string): string => `tab.${dashboardId}`;

/** The tab named in the URL, or undefined; the renderer falls back to the first visible tab for an unknown id. */
function readTab(dashboardId: string): string | undefined {
  try {
    return new URLSearchParams(window.location.search).get(tabParam(dashboardId)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads the drills from the URL; anything that is not the expected shape is ignored (a hand-edited URL). */
function readDrills(dashboardId: string): Readonly<Record<string, readonly DrillStep[]>> {
  try {
    const raw = new URLSearchParams(window.location.search).get(drillParam(dashboardId));
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, readonly DrillStep[]> = {};
    for (const [item, steps] of Object.entries(parsed)) {
      if (!Array.isArray(steps)) continue;
      const valid = steps.every((x): x is DrillStep => typeof x === "object" && x !== null && typeof (x as DrillStep).viewId === "string" && typeof (x as DrillStep).bindings === "object" && (x as DrillStep).bindings !== null);
      if (valid) out[item] = steps;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * A dashboard whose table widgets' drill-downs live in the URL (RFC 0010 item 1): each drill is pushed
 * as a history entry, a reload restores them, and the browser's Back and Forward move between them.
 */
function UrlDrilledDashboard({ dashboard, documents, registry, dataSources, viewer }: { readonly dashboard: DashboardView; readonly documents: DocumentSet; readonly registry: Registry<ReactNode>; readonly dataSources: ReadonlyMap<string, DataAdapter>; readonly viewer: ResolvedViewer }): ReactNode {
  const [drills, setDrills] = useState(() => readDrills(dashboard.id));
  const [tab, setTab] = useState(() => readTab(dashboard.id) ?? dashboard.tabs[0]?.id);
  useEffect(() => {
    const onPop = () => {
      setDrills(readDrills(dashboard.id));
      setTab(readTab(dashboard.id) ?? dashboard.tabs[0]?.id);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [dashboard.id]);
  const change = (item: string, drill: readonly DrillStep[]) => {
    const next = { ...drills, [item]: drill };
    for (const key of Object.keys(next)) if ((next[key]?.length ?? 0) === 0) delete next[key];
    setDrills(next);
    try {
      const url = new URL(window.location.href);
      if (Object.keys(next).length === 0) url.searchParams.delete(drillParam(dashboard.id));
      else url.searchParams.set(drillParam(dashboard.id), JSON.stringify(next));
      window.history.pushState(null, "", url);
    } catch { /* no history in this environment: the drills still work, they are just not in the URL */ }
  };
  const changeTab = (next: string) => {
    if (next === tab) return;
    setTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set(tabParam(dashboard.id), next);
      window.history.pushState(null, "", url);
    } catch { /* no history in this environment */ }
  };
  return <DashboardRenderer dashboard={dashboard} documents={documents} registry={registry} dataSources={dataSources} viewer={viewer} drills={drills} onDrillChange={change} {...(tab !== undefined ? { tab } : {})} onTabChange={changeTab} />;
}

/**
 * "View as": one control per viewer fact, native selects so it works from the keyboard.
 * A host would build the viewer from its session; this lets you switch live.
 */
function ViewAs({ document: doc, viewer, onChange }: { readonly document: ViewerDocument; readonly viewer: ResolvedViewer; readonly onChange: (fact: string, value: string | boolean) => void }): ReactNode {
  return (
    <fieldset data-view-as="">
      <legend>View as</legend>
      {doc.facts.map((fact) => {
        const value = viewer.facts.find((f) => f.fact === fact.id)?.value;
        return fact.type === "select" ? (
          <label key={fact.id}>
            {fact.label}{" "}
            <select value={String(value)} onChange={(e) => onChange(fact.id, e.target.value)}>
              {fact.options.values.map(optionValue).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label key={fact.id}>
            <input type="checkbox" checked={value === true} onChange={(e) => onChange(fact.id, e.target.checked)} /> {fact.label}
          </label>
        );
      })}
    </fieldset>
  );
}
