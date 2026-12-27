import { validateDocuments } from "@yadad/core";
import { expect, test } from "vitest";
import { dayDocuments } from "./day";

test("the params demo's documents are a valid set", () => {
  expect(validateDocuments([...dayDocuments])).toMatchObject({ ok: true });
});
