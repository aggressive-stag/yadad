// RFC 0013 items 1, 3 and 4: a page where the host chooses a day and an exercise, and the dashboard follows,
// with the chosen exercise's own details in a form below.

import type { DashboardView, DataAdapter, EntityDocument, FormView, Registry, TableView, ViewerDocument } from "@yadad/core";
import { DashboardRenderer } from "@yadad/renderer";
import type { DocumentSet } from "@yadad/renderer";
import { createDraftStore, createMemoryAdapter, resolveViewer } from "@yadad/runtime";
import { useState } from "react";
import type { ReactNode } from "react";
import { withLatency } from "./latency";

const DAYS = ["2026-03-01", "2026-03-02"];
/** What each exercise adds in one press; an exercise without one moves by the field's step. */
const WEIGHT_STEPS: Readonly<Record<string, number>> = { Squat: 5, Bench: 2.5 };
const EXERCISES = ["Squat", "Bench", "Row"];

const lift: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "lift",
  revision: 1,
  fields: [
    { id: "exercise", type: "select", label: "Exercise", options: { source: "static", values: EXERCISES } },
    { id: "day", type: "date", label: "Day" },
    // RFC 0013 item 7: written `42.5` and `1:30`, stored as numbers.
    // RFC 0013 item 17: saved in steps of 0.5; the form's buttons move further (see `logLift`).
    // Item 8: each lift says what it was weighed in. Nothing is converted.
    { id: "unit", type: "select", label: "Unit", options: { source: "static", values: ["kg", "lb"] } },
    { id: "weight", type: "number", label: "Weight", min: 0, step: 0.5, format: { decimals: 1 }, unitFrom: { field: "unit" } },
    // Item 8: the goal is weighed in the viewer's own unit, read from the viewer document's `weight_unit` fact.
    { id: "goal", type: "number", label: "Goal", min: 0, step: 0.5, format: { decimals: 1 }, unitFrom: { fact: "weight_unit" } },
    { id: "reps", type: "number", label: "Reps" },
    { id: "rest", type: "number", label: "Rest", min: 0, step: 1, format: { duration: "seconds" } },
  ],
  // RFC 0013 item 3: the dialog opens with today.
  actions: [{ id: "move", label: "Move", input: [{ id: "day", type: "date", label: "New day", default: { daysFromToday: 0 } }] }],
};

// RFC 0013 item 8: a unit that depends on the viewer. The viewer's weight unit is a fact here, so a number
// field can show it without each record carrying one. The host gives the value; the declared default alone
// shows no unit (a defaulted fact is not read for a unit).
const dayViewer: ViewerDocument = {
  kind: "viewer",
  specVersion: 10,
  id: "day_viewer",
  revision: 1,
  facts: [{ id: "weight_unit", label: "Weight unit", type: "select", options: { source: "static", values: ["kg", "lb"] }, default: "kg" }],
};

const params = [
  { id: "day", label: "Day", type: "date" as const },
  { id: "exercise", label: "Exercise", type: "text" as const, optional: true as const },
];

const lifts: TableView = {
  kind: "table",
  specVersion: 10,
  id: "day_lifts",
  title: "Lifts",
  entity: "lift",
  revision: 1,
  dataSource: "day",
  params,
  columns: [{ field: "exercise", editable: true }, { field: "weight", editable: true }, { field: "unit", editable: true }, { field: "goal", editable: true }, { field: "reps", editable: true }, { field: "rest", editable: true }],
  quickFilters: [{ field: "rest" }],
  // RFC 0013 item 5: each exercise's lifts under its name; a page that starts inside one says it continues.
  groupBy: { field: "exercise" },
  filter: { op: "and", conditions: [{ op: "eq", field: "day", value: { param: "day" } }, { op: "eq", field: "exercise", value: { param: "exercise" } }] },
  sort: [{ field: "weight", dir: "asc" }],
  pageSize: 3,
  recordActions: ["move"],
};

/** What the form starts from: the newest lift of the chosen exercise. */
const lastLift: TableView = {
  kind: "table",
  specVersion: 10,
  id: "last_lift",
  entity: "lift",
  revision: 1,
  dataSource: "day",
  params: [params[1]!],
  columns: [{ field: "weight" }],
  filter: { op: "eq", field: "exercise", value: { param: "exercise" } },
  sort: [{ field: "day", dir: "desc" }],
};

const logLift: FormView = {
  kind: "form",
  specVersion: 10,
  id: "day_log",
  entity: "lift",
  revision: 1,
  dataSource: "day",
  // RFC 0013 item 3: a lift logged here belongs to the chosen day, without a day picker.
  params: [...params, { id: "weight_step", label: "Weight increment", type: "number", optional: true }],
  initial: [{ field: "day", value: { param: "day" } }, { field: "exercise", value: { param: "exercise" } }],
  // And it starts from the last lift, so that logging the same again is one press.
  startFrom: { view: "last_lift", fields: ["unit", "weight", "reps", "rest"] },
  // RFC 0013 item 17: the host passes the exercise's own weight increment; rest moves by a quarter minute.
  sections: [{ id: "lift", items: [{ field: "exercise" }, { field: "unit" }, { field: "weight", increment: { param: "weight_step" } }, { field: "goal" }, { field: "reps" }, { field: "rest", increment: 15 }] }],
};

const dayHome: DashboardView = {
  kind: "dashboard",
  specVersion: 10,
  id: "day_home",
  title: "One day",
  revision: 1,
  params,
  tabs: [
    {
      id: "day",
      title: "Day",
      items: [
        { id: "count", x: 0, y: 0, w: 3, h: 2, widget: "count", label: "Lifts", view: "day_lifts" },
        { id: "rest", x: 3, y: 0, w: 3, h: 2, widget: "stat", label: "Average rest", view: "day_lifts", measure: { op: "avg", field: "rest" } },
        { id: "heaviest", x: 6, y: 0, w: 3, h: 2, widget: "stat", label: "Heaviest", view: "day_lifts", measure: { op: "max", field: "weight" } },
        { id: "goal_stat", x: 9, y: 0, w: 3, h: 2, widget: "stat", label: "Heaviest goal", view: "day_lifts", measure: { op: "max", field: "goal" } },
        { id: "table", x: 0, y: 2, w: 12, h: 8, widget: "view", view: "day_lifts" },
        { id: "chart", x: 6, y: 10, w: 6, h: 8, widget: "series", label: "Heaviest by exercise", view: "day_lifts", groupBy: { field: "exercise" }, measure: { op: "max", field: "weight" }, display: "bar" },
        { id: "log", x: 0, y: 10, w: 6, h: 8, widget: "view", view: "day_log" },
        { id: "goal_chart", x: 6, y: 18, w: 6, h: 8, widget: "series", label: "Goal by exercise", view: "day_lifts", groupBy: { field: "exercise" }, measure: { op: "max", field: "goal" }, display: "bar" },
      ],
    },
  ],
};

const exercise: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "exercise",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name", required: true },
    { id: "cue", type: "text", label: "Cue" },
    { id: "rest", type: "number", label: "Usual rest", min: 0, step: 1, format: { duration: "seconds" } },
  ],
};

const detailParams = [{ id: "details", label: "Exercise", type: "reference" as const, entity: "exercise" }];

// RFC 0013 item 4: a form for the one record a param names, with no table around it.
const details: FormView = {
  kind: "form",
  specVersion: 10,
  id: "exercise_details",
  entity: "exercise",
  revision: 1,
  dataSource: "day",
  params: detailParams,
  record: { param: "details" },
  sections: [{ id: "details", title: "Exercise details", items: [{ field: "name" }, { field: "cue" }, { field: "rest" }] }],
};

const detailsHome: DashboardView = {
  kind: "dashboard",
  specVersion: 10,
  id: "details_home",
  revision: 1,
  params: detailParams,
  tabs: [{ id: "main", title: "Details", items: [{ id: "details", x: 0, y: 0, w: 6, h: 6, widget: "view", view: "exercise_details" }] }],
};

export const dayDocuments = [lift, lifts, lastLift, logLift, dayHome, exercise, details, detailsHome, dayViewer] as const;

const set: DocumentSet = { entities: new Map([[lift.id, lift], [exercise.id, exercise]]), views: new Map([lifts, lastLift, logLift, dayHome, details, detailsHome].map((v) => [v.id, v])), viewer: dayViewer };

function seeded(): DataAdapter {
  const db = createMemoryAdapter({ actions: { "lift.move": (_record, input) => ({ values: { day: input["day"] ?? null } }) } });
  const rows = DAYS.flatMap((day, d) => EXERCISES.flatMap((exercise, e) => (d === 1 && exercise === "Row" ? [] : [0, 1].map((n) => ({ day, exercise, unit: exercise === "Row" ? "lb" : "kg", weight: 40 + 20 * e + 5 * n + 10 * d, goal: 50 + 20 * e + 5 * n, reps: 5 + n, rest: 90 + 30 * n + 60 * e })))));
  // The memory adapter writes before its promise resolves, so the seed is there for the first read. It numbers
  // records in the order they are made, so the exercises are "1" to "3".
  EXERCISES.forEach((name, i) => void db.create("exercise", { name, cue: "Brace", rest: 90 + 60 * i }, { entityRevision: 1 }));
  for (const values of rows) void db.create("lift", values, { entityRevision: 1 });
  return db;
}

export function DayPage({ registry }: { readonly registry: Registry<ReactNode> }): ReactNode {
  const [dataSources] = useState<ReadonlyMap<string, DataAdapter>>(() => new Map([["day", withLatency(seeded())]]));
  const [drafts] = useState(() => ({ store: createDraftStore(window.localStorage, { scope: "showcase-day" }) }));
  const [day, setDay] = useState("");
  const [exercise, setExercise] = useState("");
  const [detailsOf, setDetailsOf] = useState("");
  return (
    <>
      <div data-showcase-toolbar="">
        <label>
          Choose a day{" "}
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="">None</option>
            {DAYS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        <label>
          Choose an exercise{" "}
          <select value={exercise} onChange={(e) => setExercise(e.target.value)}>
            <option value="">All</option>
            {EXERCISES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <DashboardRenderer dashboard={dayHome} drafts={drafts} documents={set} registry={registry} dataSources={dataSources} viewer={resolveViewer(dayViewer, [{ fact: "weight_unit", value: "lb" }]).viewer} params={{ day: day || undefined, exercise: exercise || undefined, weight_step: WEIGHT_STEPS[exercise] }} />
      <div data-showcase-toolbar="">
        <label>
          Show details of{" "}
          <select value={detailsOf} onChange={(e) => setDetailsOf(e.target.value)}>
            <option value="">None</option>
            {EXERCISES.map((x, i) => (
              <option key={x} value={String(i + 1)}>
                {x}
              </option>
            ))}
            <option value="removed">A removed exercise</option>
          </select>
        </label>
      </div>
      <DashboardRenderer dashboard={detailsHome} drafts={drafts} documents={set} registry={registry} dataSources={dataSources} params={{ details: detailsOf || undefined }} />
    </>
  );
}
