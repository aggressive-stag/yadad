// RFC 0013 item 17 (card 110n): `increment` on a number field's form item. The invalid cases are
// fixtures/invalid/increment-*.json.

import { describe, expect, test } from "vitest";
import { describeContract } from "./contract.js";
import { stepIncrement } from "./document.js";

describe("stepIncrement", () => {
  test.each([
    [5, 0.5, 5],
    [0.3, 0.1, 0.3],
    [2.5, 0.5, 2.5],
    [0.5, 0.5, 0.5],
    [1000000000, 0.1, 1000000000],
    [7, undefined, 7],
    [0.125, undefined, 0.125],
    // A computed value is off by a rounding error, and is handed on without it.
    [0.1 + 0.2, 0.1, 0.3],
    [0.1 * 3, 0.1, 0.3],
    [90, 1, 90],
  ])("%s on a step of %s is %s", (value, step, out) => {
    expect(stepIncrement(value, step)).toBe(out);
  });

  test.each([
    [0, 0.5],
    [-5, 0.5],
    [0, undefined],
    [-1, undefined],
    [1.25, 0.5],
    [0.25, 0.1],
    [0.2, 0.5],
    [1e-12, 1],
    [1000000000.05, 0.1],
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 1],
    [Number.NaN, undefined],
  ])("%s on a step of %s cannot be used", (value, step) => {
    expect(stepIncrement(value, step)).toBeUndefined();
  });
});

test("describeContract names increment", () => {
  const sections = describeContract().documentKinds.find((k) => k.kind === "form")?.properties.find((k) => k.key === "sections");
  expect(sections?.description).toContain("increment");
});
