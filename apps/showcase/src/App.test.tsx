import { mockRegistry } from "@yadad/testing";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App, defaultSources } from "./App";

test("renders the training dashboard and the hello form", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} />);
  expect(html).toContain('role="tablist" aria-label="Training log"');
  expect(html).toContain(">Log</button>");
  expect(html).toContain("<legend>Log a set</legend>");
  expect(html).toContain("Working sets");
  expect(html).toContain("<legend>Hello</legend>");
});

test("a label edited in the JSON shows up with no code changes", () => {
  const entity = JSON.stringify({ kind: "entity", specVersion: 0, id: "hello", revision: 2, fields: [{ id: "name", type: "text", label: "Full name", required: true }] });
  const sources = defaultSources.map((s) => (s.includes('"id": "hello"') && s.includes('"kind": "entity"') ? entity : s));
  expect(renderToStaticMarkup(<App registry={mockRegistry} sources={sources} />)).toContain("Full name");
});

test("invalid documents are reported", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} sources={["{ not json", '{"kind":"form","id":"broken"}']} roots={[]} />);
  expect(html).toContain('data-testid="document-errors"');
  expect(html).toContain("Not valid JSON");
  expect(html).toContain("broken/specVersion");
});

test("the bookings calendar page renders its demo", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} roots={["bookings_calendar"]} />);
  const section = html.match(/<section aria-label="bookings_calendar">[\s\S]*?<\/section>/)?.[0] ?? "";
  expect(section).toContain('aria-label="Bookings"');
  expect(section).toContain('role="grid"');
  expect(section).toContain("Previous month"); // navigation is available while the range loads
});

test("the chosen page renders a calendar that chooses a day, with the host's press channel", () => {
  // RFC 0013 item 19 (card 110t): the host passes `onChosen` and the `day` param; the calendar
  // marks the chosen day itself. No handler sits on yadad's own elements (see chosen.tsx).
  const html = renderToStaticMarkup(<App registry={mockRegistry} initialPage="chosen" />);
  expect(html).toContain('aria-label="Chosen day"');
  expect(html).toContain('role="grid"');
  expect(html).toContain("Previous month"); // navigation is available while the range loads
});

test("saved edits are restored, and edits that no longer validate are reported", () => {
  const saved = [
    { kind: "entity", specVersion: 0, id: "hello", revision: 3, fields: [{ id: "name", type: "text", label: "Restored name" }] },
    { kind: "form", id: "broken" },
  ];
  const storage = { getItem: (k: string) => (k === "yadad-showcase:documents" ? JSON.stringify(saved) : null), setItem: () => {}, removeItem: () => {} };
  const html = renderToStaticMarkup(<App registry={mockRegistry} storage={storage} onReset={() => {}} />);
  expect(html).toContain("Restored name");
  expect(html).toContain("no longer validate and were ignored: broken");
  expect(html).toContain(">Reset saved data</button>");
});

test("the tasks board page renders its demo, and its dashboard embed", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} roots={["tasks_board", "tasks_home"]} />);
  const board = html.match(/<section aria-label="tasks_board">[\s\S]*?<\/section>/)?.[0] ?? "";
  expect(board).toContain("Tasks");
  expect(html).toContain('<section aria-label="tasks_home">');
});

test("a dashboard whose entity can be grouped offers to add a board, once", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} roots={["training", "tasks_home"]} />);
  expect(html).toContain(">Add a board for workout_set</button>");
  // tasks_home already embeds a board, and a board root has its own editor button.
  expect(html).not.toContain("Add a board for task");
  expect(html).toContain(">Edit board: tasks</button>");
});

test("the States page lists the states of a view with their labels", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} initialPage="states" initialStatesView="hello_form" />);
  expect(html).toContain("Filter by axis");
  expect(html).toContain("data-state-open");
  expect(html).toMatch(/Showing \d+ of \d+ states/);
  expect(html).not.toContain('<section aria-label="hello_form">');
});

test("the review page renders its demo: role switch, staleness button, all four tables", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} initialPage="review" />);
  expect(html).toContain("<legend>View as</legend>"); // the same role switch the team demo uses
  expect(html).toContain("Simulate another editor");
  expect(html).toContain("Version history");
  expect(html).toContain("Records named by the decision");
  expect(html).not.toContain("document-errors"); // the review documents validate inside the app too
});

test("the team page has a View as control and renders for the default (least privileged) viewer", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} roots={["team_home"]} />);
  expect(html).toContain("<legend>View as</legend>");
  expect(html).toContain("<option value=\"owner\"");
  expect(html).not.toContain("document-errors");
});

test("the review page is editable: every root offers its editors", () => {
  const html = renderToStaticMarkup(<App registry={mockRegistry} initialPage="review" />);
  expect(html).toContain(">Edit decision fields</button>");
  expect(html).toContain(">Edit record_version fields</button>");
  expect(html).toContain(">Edit table: decisions</button>");
  expect(html).toContain(">Edit table: changes</button>");
});

test("an edited decision document saved from the editor replaces the loaded one", () => {
  const editedDecision = { kind: "table", specVersion: 4, id: "review_decisions", entity: "decision", revision: 2, dataSource: "review", title: "Decisions renamed", columns: [{ field: "kind" }, { field: "summary" }] };
  const saved = [editedDecision];
  const storage = { getItem: (k: string) => (k === "yadad-showcase:documents" ? JSON.stringify(saved) : null), setItem: () => {}, removeItem: () => {} };
  const html = renderToStaticMarkup(<App registry={mockRegistry} initialPage="review" storage={storage} onReset={() => {}} />);
  expect(html).toContain("Decisions renamed");
});
