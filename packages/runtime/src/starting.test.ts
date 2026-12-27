import type { EntityDocument, Field, FormView } from "@yadad/core";
import { describe, expect, test } from "vitest";
import { emptyFormState } from "./form.js";
import { NO_PARAMS } from "./params.js";
import type { ReadyParams } from "./params.js";
import { sameFieldValue, setTypedValue, startingDraftId, startingValues, withoutUnchanged } from "./starting.js";

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "list", type: "text", label: "List" },
    { id: "owner", type: "text", label: "Owner" },
    { id: "due", type: "date", label: "Due" },
    { id: "week", type: "date", label: "Week" },
    { id: "at", type: "datetime", label: "At" },
    { id: "labels", type: "tags", label: "Labels" },
    { id: "done", type: "boolean", label: "Done" },
  ],
};
const view: FormView = {
  kind: "form",
  specVersion: 10,
  id: "f",
  entity: "task",
  revision: 1,
  dataSource: "default",
  initial: [
    { field: "title", value: "New" },
    { field: "list", value: { param: "list" } },
    { field: "owner", value: { param: "who" } },
    { field: "due", value: { daysFromToday: 1 } },
    { field: "week", value: { startOf: "week" } },
    { field: "at", value: { hoursFromNow: -1 } },
    { field: "labels", value: ["a"] },
  ],
  sections: [{ id: "main", items: [{ field: "title" }, { field: "owner", visibleWhen: { op: "viewerIn", fact: "role", values: ["lead"] } }] }],
};
const params = (values: Record<string, string>): ReadyParams => ({ status: "ready", values: new Map(Object.entries(values)), unset: new Set() });
const now = new Date("2026-12-27T12:00:00Z"); // a Sunday
const lead = { facts: [{ fact: "role", value: "lead" }] };
const field = (id: string): Field => entity.fields.find((f) => f.id === id)!;

describe("startingValues", () => {
  test("makes every kind of value fixed and leaves out an unset param", () => {
    expect(startingValues(entity, view, params({ list: "l1" }), { now, timeZone: "UTC", viewer: lead })).toEqual({
      title: "New",
      list: "l1",
      due: "2026-12-28",
      week: "2026-12-21",
      at: "2026-12-27T11:00:00.000Z",
      labels: ["a"],
    });
  });

  test("a value for an item this viewer can never see is not sent", () => {
    const given = params({ who: "ana" });
    expect(startingValues(entity, view, given, { now, viewer: lead })["owner"]).toBe("ana");
    expect(startingValues(entity, view, given, { now, viewer: { facts: [{ fact: "role", value: "guest" }] } })["owner"]).toBeUndefined();
    expect(startingValues(entity, view, given, { now })["owner"]).toBeUndefined();
  });

  test("a form without initial starts empty", () => {
    const { initial: _initial, ...plain } = view;
    expect(startingValues(entity, plain, NO_PARAMS)).toEqual({});
  });
});

describe("startingDraftId", () => {
  const starting = { title: "New", list: "l1", owner: "ana", due: "2026-12-28" };
  test("holds the params that start fields the person may not see, and nothing else", () => {
    expect(startingDraftId(view, starting)).toBe('new:[["list","l1"],["owner","ana"]]');
    expect(startingDraftId(view, starting, new Set(["who"]))).toBe('new:[["list","l1"]]');
  });
  test("is the usual one when there is no such value", () => {
    expect(startingDraftId(view, { title: "New", due: "2026-12-28" })).toBeUndefined();
  });
});

describe("what counts as typed", () => {
  test("empty values are one, lists go item by item, instants to the minute", () => {
    expect(sameFieldValue(field("title"), "", null)).toBe(true);
    expect(sameFieldValue(field("title"), " ", null)).toBe(false);
    expect(sameFieldValue(field("title"), "a\nb", "a\r\nb")).toBe(true);
    expect(sameFieldValue(field("labels"), [], undefined)).toBe(true);
    expect(sameFieldValue(field("labels"), ["a", "b"], ["b", "a"])).toBe(false);
    expect(sameFieldValue(field("done"), false, undefined)).toBe(true);
    expect(sameFieldValue(field("at"), "2026-01-01T10:00:00.000Z", "2026-01-01T10:00:59.999Z", "UTC")).toBe(true);
    expect(sameFieldValue(field("at"), "2026-01-01T10:00:00.000Z", "2026-01-01T10:01:00.000Z", "UTC")).toBe(false);
  });

  test("setTypedValue drops a value put back and keeps an emptied one as null", () => {
    const typed = setTypedValue(emptyFormState, field("title"), "x", "New");
    expect(typed.values).toEqual({ title: "x" });
    expect(setTypedValue(typed, field("title"), "New", "New").values).toEqual({});
    expect(setTypedValue(typed, field("title"), undefined, "New").values).toEqual({ title: null });
  });

  test("withoutUnchanged keeps only what differs", () => {
    expect(withoutUnchanged(entity, { title: "a", list: "b" }, { title: "a" })).toEqual({ list: "b" });
  });
});
