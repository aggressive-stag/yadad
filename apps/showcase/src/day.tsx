// RFC 0013 items 1 and 3: a page where the host chooses a day and an exercise, and the dashboard follows.

import type { DashboardView, DataAdapter, EntityDocument, FormView, Registry, TableView } from "@yadad/core";
import { DashboardRenderer } from "@yadad/renderer";
import type { DocumentSet } from "@yadad/renderer";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import { useState } from "react";
import type { ReactNode } from "react";
import { withLatency } from "./latency";

const DAYS = ["2026-03-01", "2026-03-02"];
const EXERCISES = ["Squat", "Bench", "Row"];

const lift: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "lift",
  revision: 1,
  fields: [
    { id: "exercise", type: "select", label: "Exercise", options: { source: "static", values: EXERCISES } },
    { id: "day", type: "date", label: "Day" },
    { id: "weight", type: "number", label: "Weight" },
    { id: "reps", type: "number", label: "Reps" },
  ],
  // RFC 0013 item 3: the dialog opens with today.
  actions: [{ id: "move", label: "Move", input: [{ id: "day", type: "date", label: "New day", default: { daysFromToday: 0 } }] }],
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
  columns: [{ field: "exercise" }, { field: "weight", editable: true }, { field: "reps", editable: true }],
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
  params,
  initial: [{ field: "day", value: { param: "day" } }, { field: "exercise", value: { param: "exercise" } }],
  // And it starts from the last lift, so that logging the same again is one press.
  startFrom: { view: "last_lift", fields: ["weight", "reps"] },
  sections: [{ id: "lift", items: [{ field: "exercise" }, { field: "weight" }, { field: "reps" }] }],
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
        { id: "table", x: 0, y: 2, w: 6, h: 8, widget: "view", view: "day_lifts" },
        { id: "chart", x: 6, y: 2, w: 6, h: 8, widget: "series", label: "Heaviest by exercise", view: "day_lifts", groupBy: { field: "exercise" }, measure: { op: "max", field: "weight" }, display: "bar" },
        { id: "log", x: 0, y: 10, w: 6, h: 8, widget: "view", view: "day_log" },
      ],
    },
  ],
};

export const dayDocuments = [lift, lifts, lastLift, logLift, dayHome] as const;

const set: DocumentSet = { entities: new Map([[lift.id, lift]]), views: new Map([lifts, lastLift, logLift, dayHome].map((v) => [v.id, v])) };

function seeded(): DataAdapter {
  const db = createMemoryAdapter({ actions: { "lift.move": (_record, input) => ({ values: { day: input["day"] ?? null } }) } });
  const rows = DAYS.flatMap((day, d) => EXERCISES.flatMap((exercise, e) => (d === 1 && exercise === "Row" ? [] : [0, 1].map((n) => ({ day, exercise, weight: 40 + 20 * e + 5 * n + 10 * d, reps: 5 + n })))));
  // The memory adapter writes before its promise resolves, so the seed is there for the first read.
  for (const values of rows) void db.create("lift", values, { entityRevision: 1 });
  return db;
}

export function DayPage({ registry }: { readonly registry: Registry<ReactNode> }): ReactNode {
  const [dataSources] = useState<ReadonlyMap<string, DataAdapter>>(() => new Map([["day", withLatency(seeded())]]));
  const [drafts] = useState(() => ({ store: createDraftStore(window.localStorage, { scope: "showcase-day" }) }));
  const [day, setDay] = useState("");
  const [exercise, setExercise] = useState("");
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
      <DashboardRenderer dashboard={dayHome} drafts={drafts} documents={set} registry={registry} dataSources={dataSources} params={{ day: day || undefined, exercise: exercise || undefined }} />
    </>
  );
}
