// RFC 0013 item 19 (card 110t): a host shows a month and the chosen day's records with no handler on
// yadad's own elements. The calendar declares a `chosen` date param and asks for the phone grid; the
// host holds the day, passes it as that param and as `onChosen`, and draws the day's records below.
// The calendar marks the chosen day itself and makes the days pressable; the host never reaches into
// yadad's DOM.

import type { CalendarView, DataAdapter, EntityDocument, Registry, TableView, ViewDocument } from "@yadad/core";
import { CalendarRenderer, TableRenderer } from "@yadad/renderer";
import type { DocumentSet } from "@yadad/renderer";
import { createMemoryAdapter } from "@yadad/runtime";
import { useState } from "react";
import type { ReactNode } from "react";
import { dayAfter, todayISO } from "./bookings";
import { withLatency } from "./latency";

const event: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "event",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title", required: true },
    { id: "day", type: "date", label: "Day", required: true },
    { id: "notes", type: "text", label: "Notes" },
  ],
};

// The chosen day starts unset, so the param is optional: the calendar draws with no mark until a
// press fills it, and the host draws the day's records only once there is one.
const dayParam = { id: "day", label: "Day", type: "date" as const, optional: true as const };

const calendar: CalendarView = {
  kind: "calendar",
  specVersion: 10,
  id: "chosen_calendar",
  title: "Chosen day",
  entity: "event",
  revision: 1,
  dataSource: "chosen",
  dateField: "day",
  titleField: "title",
  detailFields: ["notes"],
  maxEntriesPerDay: 3,
  modes: ["month", "week"],
  weekStartsOn: 1,
  params: [dayParam],
  // The day the `day` param holds is the chosen day; a press on any day reports through `onChosen`.
  chosen: { param: "day" },
  // On a phone, mark the days instead of listing every one.
  phoneLayout: "grid",
};

const dayRecords: TableView = {
  kind: "table",
  specVersion: 10,
  id: "chosen_records",
  title: "That day",
  entity: "event",
  revision: 1,
  dataSource: "chosen",
  params: [dayParam],
  columns: [{ field: "title" }, { field: "notes" }],
  filter: { op: "eq", field: "day", value: { param: "day" } },
  sort: [{ field: "title", dir: "asc" }],
};

const documents: DocumentSet = {
  entities: new Map([[event.id, event]]),
  views: new Map<string, ViewDocument>([
    [calendar.id, calendar],
    [dayRecords.id, dayRecords],
  ]),
};

/** A few events around today, so the month is busy and the chosen day has records to show. */
function seeded(): DataAdapter {
  const db = createMemoryAdapter();
  const today = todayISO();
  const rows: readonly Record<string, string>[] = [
    { title: "Standup", day: today, notes: "Daily" },
    { title: "Design review", day: today, notes: "Bring the mockups" },
    { title: "1:1 with Sam", day: today, notes: "" },
    { title: "Sprint demo", day: dayAfter(today, 1), notes: "" },
    { title: "Retro", day: dayAfter(today, -1), notes: "What went well?" },
    { title: "Budget call", day: dayAfter(today, -2), notes: "" },
    { title: "Workshop", day: dayAfter(today, 3), notes: "Room 4" },
  ];
  for (const values of rows) void db.create("event", values, { entityRevision: 1 });
  return db;
}

export function ChosenPage({ registry }: { readonly registry: Registry<ReactNode> }): ReactNode {
  const [dataSources] = useState<ReadonlyMap<string, DataAdapter>>(() => new Map([["chosen", withLatency(seeded())]]));
  // The host's only state: the chosen day. It is the param the calendar reads and the press reports.
  const [day, setDay] = useState("");
  return (
    <>
      <CalendarRenderer entity={event} view={calendar} registry={registry} dataSources={dataSources} documents={documents} params={{ day: day || undefined }} onChosen={setDay} />
      {day !== "" && <TableRenderer entity={event} view={dayRecords} registry={registry} dataSources={dataSources} documents={documents} params={{ day }} />}
    </>
  );
}