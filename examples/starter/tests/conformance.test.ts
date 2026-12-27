// The starter's server, checked by the records-protocol conformance suite. A backend's own CI looks like this:
// start the server on a fresh database, then hand the suite its URL and an entity document.
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll } from "vitest";
import { describeConformance } from "@yadad/testing/protocol";
import { createRecordsApp, loadEntities, openDatabase } from "../server/index.ts";

const dir = mkdtempSync(join(tmpdir(), "starter-conformance-"));
const entities = loadEntities(resolve(import.meta.dirname, "../documents"));
const server = createRecordsApp(openDatabase(join(dir, "conformance.db")), entities);

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

// The server has no sign-in, so no credential is given. It pages by offset, and does not state `can`.
const common = { baseUrl: () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/records` };

describeConformance({ ...common, title: "starter server: task", entity: entities.get("task")!, fields: { text: "notes" } });

describeConformance({
  ...common,
  title: "starter server: subtask",
  entity: entities.get("subtask")!,
  parent: { entity: "task", field: "task", values: { title: "Parent", status: "To do" } },
});
