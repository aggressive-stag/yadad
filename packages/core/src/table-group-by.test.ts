// RFC 0013 item 5: rows under headings, as the contract describes and refuses them.
import { describe, expect, test } from "vitest";

import { describeContract } from "./contract.js";
import { TABLE_GROUP_FIELD_TYPES } from "./document.js";
import { validateDocument } from "./validate.js";

const table = (more: Record<string, unknown>) => ({ kind: "table", specVersion: 10, id: "t", entity: "e", revision: 1, dataSource: "default", columns: [{ field: "a" }], ...more });

describe("table groupBy", () => {
  test("describeContract lists the key, its parts and the field types", () => {
    const contract = JSON.stringify(describeContract());
    expect(contract).toContain('"groupBy"');
    expect(contract).toContain("{ field, orderBy?, dir? }");
    expect(contract).toContain(TABLE_GROUP_FIELD_TYPES.join(", "));
  });

  test("a single document: the shape, and what it cannot stand beside", () => {
    expect(validateDocument(table({ groupBy: { field: "a" }, sort: [{ field: "b", dir: "asc" }] })).ok).toBe(true);
    for (const bad of [{ groupBy: "a" }, { groupBy: {} }, { groupBy: { field: "a" }, sortable: false }, { groupBy: { field: "a" }, sort: [{ field: "a", dir: "desc" }] }])
      expect(validateDocument(table(bad)).ok, JSON.stringify(bad)).toBe(false);
  });
});
