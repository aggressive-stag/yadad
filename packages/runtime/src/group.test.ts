// RFC 0013 item 5: the sort that keeps groups together, and where one group ends and the next begins.
import type { DataRecord, Field, FieldValue } from "@yadad/core";
import { describe, expect, test } from "vitest";

import { groupSort, rowGroups } from "./group.js";

const text: Field = { id: "g", type: "text", label: "G" };
const select: Field = { id: "g", type: "select", label: "G", options: { source: "static", values: ["a", "A"] } };
const reference: Field = { id: "g", type: "reference", label: "G", entity: "x", display: "name" };
const boolean: Field = { id: "g", type: "boolean", label: "G" };
const number: Field = { id: "g", type: "number", label: "G" };

const row = (value: FieldValue | undefined, i: number): DataRecord => ({ id: `r${i}`, entityId: "e", entityRevision: 1, version: "1", values: value === undefined ? {} : { g: value } });
const shape = (field: Field, values: readonly (FieldValue | undefined)[], before?: FieldValue | undefined, hasBefore = false) =>
  rowGroups(values.map(row), field, hasBefore ? row(before, 99) : undefined).map((g) => [g.value, g.firstRow, g.continued]);

describe("groupSort", () => {
  test("orderBy, then field, then the rest, without naming a field twice", () => {
    expect(groupSort({ field: "day" }, [])).toEqual([{ field: "day", dir: "asc" }]);
    expect(groupSort({ field: "day", orderBy: "day", dir: "desc" }, [{ field: "title", dir: "asc" }])).toEqual([{ field: "day", dir: "desc" }, { field: "title", dir: "asc" }]);
    expect(groupSort({ field: "topic", orderBy: "pos", dir: "desc" }, [{ field: "pos", dir: "asc" }, { field: "title", dir: "desc" }, { field: "topic", dir: "asc" }]))
      .toEqual([{ field: "pos", dir: "desc" }, { field: "topic", dir: "desc" }, { field: "title", dir: "desc" }]);
  });

  test("a via key sorts the referenced record's field, so it stays even when a group key shares the id (card 116)", () => {
    expect(groupSort({ field: "topic" }, [{ field: "topic", via: "exercise", dir: "asc" }])).toEqual([
      { field: "topic", dir: "asc" },
      { field: "topic", via: "exercise", dir: "asc" },
    ]);
  });
});

describe("rowGroups", () => {
  test("one group per run, in order, covering every row", () => {
    expect(shape(number, [1, 1, 2, 3, 3])).toEqual([[1, 0, false], [2, 2, false], [3, 3, false]]);
    expect(shape(number, [])).toEqual([]);
    expect(shape(number, [0, undefined])).toEqual([[0, 0, false], [undefined, 1, false]]);
  });

  test("no value is one group: missing, null and empty text", () => {
    expect(shape(text, ["a", undefined, null, ""])).toEqual([["a", 0, false], [undefined, 1, false]]);
    expect(shape(boolean, [false, true, undefined])).toEqual([[false, 0, false], [true, 1, false], [undefined, 2, false]]);
  });

  test("texts the engine's sort ties are one group; options and record ids are compared exactly", () => {
    expect(shape(text, ["Álpha", "alpha", "ALPHA", "beta"])).toEqual([["Álpha", 0, false], ["beta", 3, false]]);
    expect(shape(select, ["a", "A"])).toEqual([["a", 0, false], ["A", 1, false]]);
    expect(shape(reference, ["r1", "R1"])).toHaveLength(2);
  });

  test("a group the row before the page is in is continued, and only the first one", () => {
    expect(shape(number, [1, 2], 1, true)).toEqual([[1, 0, true], [2, 1, false]]);
    expect(shape(number, [2, 1], 1, true)).toEqual([[2, 0, false], [1, 1, false]]);
    expect(shape(number, [undefined], undefined, true)).toEqual([[undefined, 0, true]]);
    expect(shape(number, [1], undefined, true)).toEqual([[1, 0, false]]);
  });

  test("a value that comes back gets its own id, and ids survive a change of page content", () => {
    const groups = rowGroups([1, 2, 1].map(row), number);
    expect(new Set(groups.map((g) => g.id)).size).toBe(3);
    expect(rowGroups([2, 1].map(row), number).map((g) => g.id)).toEqual([groups[1]!.id, groups[0]!.id]);
  });
});
