import { describe, expect, test } from "vitest";
import { describeContract, validateDocument, validateDocuments } from "./index.js";

// RFC 0013 item 18 (card 110t): a calendar's chosen day and phone month grid. Fixtures in
// fixtures/invalid/params-chosen-*.json and fixtures/invalid/calendar-phone-layout-*.json cover each
// refusal; these tests cover the legal edges and the shapes the fixtures cannot show.

const exercise = { kind: "entity", specVersion: 10, id: "exercise", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const entry = {
  kind: "entity",
  specVersion: 10,
  id: "entry",
  revision: 1,
  fields: [
    { id: "exercise", type: "reference", label: "Exercise", entity: "exercise" },
    { id: "date", type: "date", label: "Date" },
    { id: "notes", type: "text", label: "Notes" },
  ],
};
const dayParam = { id: "day", label: "Day", type: "date", optional: true };
const textParam = { id: "note", label: "Note", type: "text", optional: true };
const calendar = (extra: Record<string, unknown>) => ({ kind: "calendar", specVersion: 10, id: "cal", entity: "entry", revision: 1, dataSource: "default", dateField: "date", titleField: "notes", ...extra });

const setOf = (...docs: unknown[]) => validateDocuments([exercise, entry, ...docs]);
const errors = (result: ReturnType<typeof validateDocuments>) => (result.ok ? [] : result.errors.map((e) => `${e.path} ${e.code}`));

describe("a calendar's chosen day", () => {
  test("a calendar with a chosen day and a phone grid validates", () => {
    expect(setOf(calendar({ params: [dayParam], chosen: { param: "day" }, phoneLayout: "grid" })).ok).toBe(true);
  });
  test("phoneLayout \"list\" validates, and so does a calendar with neither key", () => {
    expect(setOf(calendar({ params: [dayParam], chosen: { param: "day" }, phoneLayout: "list" })).ok).toBe(true);
    expect(setOf(calendar({})).ok).toBe(true);
  });
  test("chosen may name the same param as anchor", () => {
    expect(setOf(calendar({ params: [dayParam], anchor: { param: "day" }, chosen: { param: "day" } })).ok).toBe(true);
  });
  test("chosen must be a param reference", () => {
    expect(errors(setOf(calendar({ params: [dayParam], chosen: "day" })))).toContainEqual("/chosen type");
  });
  test("chosen must name a date param this calendar declares", () => {
    expect(errors(setOf(calendar({ params: [textParam], chosen: { param: "note" } })))).toContainEqual("/chosen/param invalid-value");
  });
  test("chosen must name a declared param", () => {
    expect(errors(setOf(calendar({ params: [dayParam], chosen: { param: "nope" } })))).toContainEqual("/chosen/param unknown-reference");
  });
  test("chosen takes no other key", () => {
    expect(errors(setOf(calendar({ params: [dayParam], chosen: { param: "day", default: "x" } })))).toContainEqual("/chosen/default unknown-property");
  });
  test("an unknown phoneLayout is refused", () => {
    expect(errors(setOf(calendar({ phoneLayout: "cards" })))).toContainEqual("/phoneLayout invalid-value");
  });
});

describe("the contract", () => {
  test("describeContract lists chosen and phoneLayout on the calendar", () => {
    const contract = describeContract();
    const keys = contract.documentKinds.find((k) => k.kind === "calendar")?.properties.map((p) => p.key);
    expect(keys).toContain("chosen");
    expect(keys).toContain("phoneLayout");
  });
  test("a single document validates the same way", () => {
    expect(validateDocument(calendar({ params: [dayParam], chosen: { param: "day" }, phoneLayout: "grid" })).ok).toBe(true);
  });
});