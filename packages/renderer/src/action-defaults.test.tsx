// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DataAdapter, EntityDocument, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const task: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [{ id: "title", type: "text", label: "Title" }],
  actions: [
    {
      id: "log",
      label: "Log",
      input: [
        { id: "day", type: "date", label: "Day", default: { daysFromToday: 0 } },
        { id: "count", type: "number", label: "Count", default: 3 },
        { id: "note", type: "text", label: "Note" },
      ],
    },
  ],
};
const view: TableView = { kind: "table", specVersion: 10, id: "t", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title" }], recordActions: ["log"] };
const NOW = new Date(2026, 2, 5, 12, 0, 0);

async function open() {
  const sent: unknown[] = [];
  const db = createMemoryAdapter({ actions: { "task.log": (_r, input) => (sent.push(input), { values: {} }) } });
  const record = await db.create("task", { title: "Run" }, { entityRevision: 1 });
  render(<TableRenderer entity={task} view={view} registry={mockRegistry} dataSources={new Map<string, DataAdapter>([["default", db]])} now={NOW} />);
  await waitForRows();
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Log/ })));
  return { db, record, sent };
}
const dialog = () => screen.getByRole("dialog");
const input = (label: string) => within(dialog()).getByLabelText(label) as HTMLInputElement;
const confirm = () => act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name: "Log" })));

describe("action input defaults", () => {
  test("the dialog opens with them and sends them when left alone", async () => {
    const s = await open();
    expect([input("Day").value, input("Count").value, input("Note").value]).toEqual(["2026-03-05", "3", ""]);
    await confirm();
    expect(s.sent).toEqual([{ day: "2026-03-05", count: 3 }]);
  });

  test("what the person enters wins, an emptied one is null, and a new dialog starts from the defaults again", async () => {
    const s = await open();
    fireEvent.change(input("Count"), { target: { value: "" } });
    fireEvent.change(input("Note"), { target: { value: "hills" } });
    await act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" })));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Log/ })));
    expect([input("Count").value, input("Note").value]).toEqual(["3", ""]);
    fireEvent.change(input("Count"), { target: { value: "" } });
    await confirm();
    expect(s.sent).toEqual([{ day: "2026-03-05", count: null }]);
  });

  test("after a conflict and the latest version, what was entered stays over the default", async () => {
    const s = await open();
    fireEvent.change(input("Count"), { target: { value: "9" } });
    await s.db.update("task", s.record.id, { title: "Walk" }, { entityRevision: 1, baseVersion: s.record.version });
    await confirm();
    await act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name: "Load the latest version" })));
    expect([input("Day").value, input("Count").value]).toEqual(["2026-03-05", "9"]);
    await confirm();
    expect(s.sent).toEqual([{ day: "2026-03-05", count: 9 }]);
  });
});
