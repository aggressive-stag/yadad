// RFC 0013 item 2: a row, an entry and a card open other views. The documents say what each press opens; the
// renderers report it through `onOpen`, and this page (the host) decides to show it in place of the home page.

import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, FormView, Registry, TableView, ViewDocument } from "@yadad/core";
import { CalendarRenderer, DashboardRenderer, FormRenderer } from "@yadad/renderer";
import type { DocumentSet, OpenTarget } from "@yadad/renderer";
import { createMemoryAdapter } from "@yadad/runtime";
import { useState } from "react";
import type { ReactNode } from "react";

const NOW = new Date("2026-03-02T12:00:00.000Z");
const base = { specVersion: 10, revision: 1, dataSource: "open" } as const;

const move: EntityDocument = { kind: "entity", specVersion: 10, id: "move", revision: 1, fields: [{ id: "name", type: "text", label: "Name", required: true }] };
const rep: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "rep",
  revision: 1,
  fields: [
    { id: "note", type: "text", label: "Note", required: true },
    { id: "move", type: "reference", label: "Exercise", entity: "move", display: "name" },
    { id: "day", type: "date", label: "Day" },
    { id: "state", type: "select", label: "State", options: { source: "static", values: ["Planned", "Done"] } },
    { id: "done", type: "boolean", label: "Done" },
  ],
};

const moveParam = { id: "move", label: "Exercise", type: "reference", entity: "move" } as const;
const dayParam = { id: "day", label: "Day", type: "date" } as const;

const moves: TableView = { ...base, kind: "table", id: "moves", entity: "move", title: "Exercises", columns: [{ field: "name" }], rowAction: { open: "move_page", label: "Log sets", bind: [{ field: "id", param: "move" }] } };
const repDays: CalendarView = { ...base, kind: "calendar", id: "rep_days", entity: "rep", title: "Calendar", dateField: "day", titleField: "note", doneField: "done", editable: true, rowAction: { open: "day_page", label: "Open day", bind: [{ field: "day", param: "day" }] } };
const repBoard: BoardView = { ...base, kind: "board", id: "rep_board", entity: "rep", title: "Board", groupBy: [{ field: "state" }], titleField: "note", doneField: "done", editable: true, rowAction: { open: "log_rep", bind: [{ field: "move", param: "move" }] } };

const logRep: FormView = { ...base, kind: "form", id: "log_rep", entity: "rep", params: [moveParam], sections: [{ id: "main", items: [{ field: "note" }, { field: "day" }] }] };
const moveReps: TableView = { ...base, kind: "table", id: "move_reps", entity: "rep", title: "Sets", params: [moveParam], filter: { op: "eq", field: "move", value: { param: "move" } }, columns: [{ field: "note" }, { field: "day" }], rowAction: { open: "move_history", label: "History", bind: [{ field: "move", param: "move" }] } };
const moveHistory: CalendarView = { ...base, kind: "calendar", id: "move_history", entity: "rep", title: "History", dateField: "day", titleField: "note", params: [moveParam], filter: { op: "eq", field: "move", value: { param: "move" } } };
const moveBoard: BoardView = { ...base, kind: "board", id: "move_board", entity: "rep", title: "By state", groupBy: [{ field: "state" }], titleField: "note", params: [moveParam], filter: { op: "eq", field: "move", value: { param: "move" } } };
const dayReps: TableView = { ...base, kind: "table", id: "day_reps", entity: "rep", title: "That day", params: [dayParam], filter: { op: "eq", field: "day", value: { param: "day" } }, columns: [{ field: "note" }] };

const widget = (id: string, view: string, y: number) => ({ id, widget: "view" as const, view, x: 0, y, w: 12, h: 6 });
const movePage: DashboardView = { kind: "dashboard", specVersion: 10, id: "move_page", revision: 1, title: "Exercise", params: [moveParam], tabs: [{ id: "main", title: "Main", items: [widget("sets", "move_reps", 0), widget("history", "move_history", 6), widget("states", "move_board", 12)] }] };
const dayPage: DashboardView = { kind: "dashboard", specVersion: 10, id: "day_page", revision: 1, title: "Day", params: [dayParam], tabs: [{ id: "main", title: "Main", items: [widget("sets", "day_reps", 0)] }] };
const openHome: DashboardView = { kind: "dashboard", specVersion: 10, id: "open_home", revision: 1, title: "Open a view", tabs: [{ id: "main", title: "Main", items: [widget("moves", "moves", 0), widget("calendar", "rep_days", 6), widget("board", "rep_board", 12)] }] };

export const openDocuments = [move, rep, moves, repDays, repBoard, logRep, moveReps, moveHistory, moveBoard, dayReps, movePage, dayPage, openHome] as const;

const views: readonly ViewDocument[] = [moves, repDays, repBoard, logRep, moveReps, moveHistory, moveBoard, dayReps, movePage, dayPage, openHome];
const set: DocumentSet = { entities: new Map([[move.id, move], [rep.id, rep]]), views: new Map(views.map((v) => [v.id, v])) };

function seeded(): DataAdapter {
  const db = createMemoryAdapter();
  // The memory adapter writes before its promise resolves, so the seed is there for the first read.
  void db.create("move", { name: "Squat" }, { entityRevision: 1 }).then(async (squat) => {
    await db.create("rep", { note: "Heavy triple", move: squat.id, day: "2026-03-02", state: "Planned" }, { entityRevision: 1 });
    await db.create("rep", { note: "Loose end", day: "2026-03-03", state: "Planned" }, { entityRevision: 1 });
  });
  void db.create("move", { name: "Bench" }, { entityRevision: 1 });
  return db;
}

export function OpenPage({ registry }: { readonly registry: Registry<ReactNode> }): ReactNode {
  const [dataSources] = useState<ReadonlyMap<string, DataAdapter>>(() => new Map([["open", seeded()]]));
  const [stack, setStack] = useState<readonly OpenTarget[]>([]);
  const [presses, setPresses] = useState(0);
  const onOpen = (target: OpenTarget): void => {
    setPresses((n) => n + 1);
    setStack((s) => [...s, target]);
  };
  const top = stack.at(-1);
  const view = top ? set.views.get(top.view) : undefined;
  const shared = { registry, dataSources, documents: set, now: NOW };
  return (
    <>
      <p data-showcase-opened="">{top ? `Opened ${top.view} with ${JSON.stringify(top.params)} (press ${presses})` : `Press a row, an entry or a card (${presses} so far).`}</p>
      {top && (
        <div data-showcase-toolbar="">
          <button type="button" onClick={() => setStack((s) => s.slice(0, -1))}>
            Back
          </button>
        </div>
      )}
      {/* The home page stays mounted, so Back returns to it as it was left. */}
      <div hidden={top !== undefined}>
        <DashboardRenderer {...shared} dashboard={openHome} onOpen={onOpen} />
      </div>
      {top && view?.kind === "dashboard" && <DashboardRenderer {...shared} key={stack.length} dashboard={view} params={top.params} onOpen={onOpen} />}
      {top && view?.kind === "calendar" && <CalendarRenderer {...shared} key={stack.length} entity={rep} view={view} params={top.params} />}
      {top && view?.kind === "form" && <FormRenderer {...shared} key={stack.length} entity={rep} view={view} params={top.params} />}
    </>
  );
}
