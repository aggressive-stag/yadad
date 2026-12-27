import { validateDocuments } from "@yadad/core";
import { expect, test } from "vitest";
import { openDocuments } from "./open";

test("the open page's documents validate as a set", () => {
  expect(validateDocuments([...openDocuments])).toMatchObject({ ok: true });
});
