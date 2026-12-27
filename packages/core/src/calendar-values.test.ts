// RFC 0013 items 9 and 10 and fix 6, as the contract and the validator state them.
import { describe, expect, test } from "vitest";
import { describeContract } from "./contract.js";
import { validateDocument } from "./validate.js";

const table = (pageSize: number) => validateDocument({ kind: "table", specVersion: 10, id: "t", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title" }], pageSize });

describe("the contract", () => {
  test("lists { startOf } and emptyText", () => {
    const contract = describeContract();
    expect(contract.conditions.periodStart).toMatchObject({ units: ["day", "week", "month", "year"], fieldTypes: ["date", "datetime"] });
    expect(contract.conditions.periodStart.maxOffsets.week).toBe(5200);
    expect(JSON.stringify(contract)).toContain('"emptyText"');
  });
});

describe("pageSize", () => {
  test("warns above what a records-protocol server answers, and stays valid", () => {
    expect(table(500)).toMatchObject({ ok: true, warnings: [] });
    expect(table(501)).toMatchObject({ ok: true, warnings: [{ path: "/pageSize" }] });
  });
});
