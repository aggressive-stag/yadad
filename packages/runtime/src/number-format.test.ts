import type { EntityDocument, TableView, NumberFieldFormat } from "@yadad/core";
import { describe, expect, it } from "vitest";
import { formatMeasureValue, formatNumberValue, numberInputText, parseNumberText } from "./number-format.js";
import { viewStates } from "./view-states.js";

const LOCALES = ["en-US", "en-GB", "de-DE", "de-CH", "fr-FR", "es-ES", "pl-PL", "sv-SE", "en-IN", "hi-IN-u-nu-deva", "bn-BD", "ar-EG", "fa-IR", "he-IL", "th-TH-u-nu-thai", "ja-JP", "pt-BR", "nb-NO", "lt-LT", "zh-CN-u-nu-hanidec", "my-MM"];
const SECONDS: NumberFieldFormat = { duration: "seconds" };
const places = (decimals: number): NumberFieldFormat => ({ decimals });

/** A seeded generator, so a failure repeats. */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

const EDGES = [0, 1, -1, 0.05, -0.05, 0.1 + 0.2, 1.005, 2.675, 59.999, 60, 999.9999999, 1000, 1234.5, 100000, 1234567.891, 1e15, 1e21, 1e23, -1e23, 1e-7, -1.5e-9, 5e-324, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER];

function numbers(): number[] {
  const next = random(7);
  const out = [...EDGES];
  for (let i = 0; i < 300; i++) {
    const magnitude = 10 ** Math.floor(next() * 30 - 12);
    const value = (next() - 0.5) * magnitude;
    out.push(value, Math.round(value), Number(value.toFixed(3)));
  }
  return out;
}

describe("writing and reading numbers", () => {
  it.each(LOCALES)("reads back every written number in %s", (locale) => {
    for (const decimals of [0, 1, 2, 6]) {
      for (const value of numbers()) {
        for (const written of [formatNumberValue(value, places(decimals), locale), numberInputText(value, places(decimals), locale)]) {
          const read = parseNumberText(written, places(decimals), locale);
          expect(read, `${value} as ${written}`).toEqual({ ok: true, value: value + 0 });
        }
      }
    }
  });

  it.each(LOCALES)("reads back every written duration in %s", (locale) => {
    const next = random(11);
    const values = [0, 5, 59, 60, 61, 3599, 3600, 3725, 86399, 86400, 90061, 36000000, Number.MAX_SAFE_INTEGER];
    for (let i = 0; i < 2000; i++) values.push(Math.floor(next() * 10 ** Math.floor(next() * 9)));
    for (const value of values) {
      const written = formatNumberValue(value, SECONDS, locale);
      expect(parseNumberText(written, SECONDS, locale), `${value} as ${written}`).toEqual({ ok: true, value });
      expect(numberInputText(value, SECONDS, locale)).toBe(written);
    }
  });

  it("writes the RFC's examples", () => {
    expect([5, 1335, 3725, 5400].map((v) => formatNumberValue(v, SECONDS, "en-US"))).toEqual(["00:05", "22:15", "1:02:05", "1:30:00"]);
    expect([150, 2.4, 1.005].map((v) => formatNumberValue(v, places(1), "en-US"))).toEqual(["150.0", "2.4", "1.005"]);
    expect(formatNumberValue(2.4, places(2), "en-US")).toBe("2.40");
    expect(formatNumberValue(1234.5, places(1), "de-DE")).toBe("1.234,5");
    expect(numberInputText(1234.5, places(1), "de-DE")).toBe("1234,5");
  });

  it("shows a value a duration cannot write as the number it is", () => {
    expect(formatNumberValue(90.5, SECONDS, "en-US")).toBe("90.5");
    expect(formatNumberValue(-60, SECONDS, "en-US")).toBe("-60");
    expect(formatNumberValue(59.999, SECONDS, "en-US")).toBe("59.999");
  });

  it("reads what the duration table allows", () => {
    const read = (t: string) => parseNumberText(t, SECONDS, "en-US");
    expect(read(" 1:30 ")).toEqual({ ok: true, value: 90 });
    expect(read("90:00")).toEqual({ ok: true, value: 5400 });
    expect(read("100:00:00")).toEqual({ ok: true, value: 360000 });
    expect(read("\u00a01:30\u202f")).toEqual({ ok: true, value: 90 });
    expect(read("١:٣٠")).toEqual({ ok: true, value: 90 });
    expect(read("")).toEqual({ ok: true, value: undefined });
    expect(read("   ")).toEqual({ ok: true, value: undefined });
  });

  it.each(["90", "1:5", "1:60", "1:100", "1:2:30", "1:30:5", ":30", "1.5", "-1:00", "1 : 30", "1m30", "99999999999999999:00"])("refuses the duration %j", (typed) => {
    expect(parseNumberText(typed, SECONDS, "en-US")).toMatchObject({ ok: false });
  });

  it("tells half-typed durations from wrong ones", () => {
    const partial = (t: string) => (parseNumberText(t, SECONDS, "en-US") as { partial?: boolean }).partial;
    for (const t of ["9", "90", "1:", "1:3", "1:30:", "1:30:0"]) expect(partial(t), t).toBe(true);
    for (const t of ["1:7", "1:99", "a", "-1", "1:30:7", "1.5"]) expect(partial(t), t).toBe(false);
  });

  it.each<[string, string, number]>([
    ["de-DE", "1,5", 1.5],
    ["de-DE", "1.500", 1500],
    ["de-DE", "1 500,5", 1500.5],
    ["fr-FR", "1 234,5", 1234.5],
    ["de-CH", "1'234.5", 1234.5],
    ["en-US", " 1,234,567 ", 1234567],
    ["en-US", "1 234", 1234],
    ["en-US", "−5", -5],
    ["en-US", "- 5", -5],
    ["en-US", "+5", 5],
    ["en-US", ".5", 0.5],
    ["en-US", "5.", 5],
    ["en-US", "-0", 0],
    ["en-US", "１２", 12],
    ["en-US", "۱۲.۵", 12.5],
    ["en-US", "007", 7],
    ["en-IN", "12,34,567", 1234567],
    ["ar-EG", "١٬٢٣٤٫٥", 1234.5],
    ["sv-SE", "−1 234,5", -1234.5],
  ])("reads in %s: %j", (locale, typed, value) => {
    expect(parseNumberText(typed, places(1), locale)).toEqual({ ok: true, value });
  });

  it.each<[string, string]>([
    ["de-DE", "1.5"],
    ["de-DE", "0.500"],
    ["en-US", "1,5"],
    ["en-US", "0,500"],
    ["en-US", "1,23,456"],
    ["en-US", "1,000 000"],
    ["en-US", "1.234,5"],
    ["en-US", "1e5"],
    ["en-US", "12 kg"],
    ["en-US", "--1"],
    ["en-US", "1-"],
    ["en-US", "Infinity"],
    ["en-US", "NaN"],
    ["en-US", "0x10"],
    ["en-US", "½"],
    ["en-US", "10²"],
    ["en-US", "12345678901234567890"],
    ["en-US", "0.10000000000000001"],
    ["en-US", "1" + "0".repeat(400)],
  ])("refuses in %s: %j", (locale, typed) => {
    expect(parseNumberText(typed, places(1), locale)).toMatchObject({ ok: false });
  });

  it("says what to write, in the locale", () => {
    expect(parseNumberText("x", places(1), "de-DE")).toEqual({ ok: false, partial: false, message: "Write a number, like 1,5." });
    expect(parseNumberText("x", places(0), "en-US")).toMatchObject({ message: "Write a number, like 12." });
    expect(parseNumberText("x", SECONDS, "de-DE")).toMatchObject({ message: "Write minutes and seconds, like 1:30." });
    for (const t of ["-", "1,", "."]) expect(parseNumberText(t, places(1), "en-US"), t).toMatchObject({ partial: true });
  });

  it("rounds computed figures and not stored ones", () => {
    expect(formatMeasureValue(1.005, places(2), "avg", "en-US")).toBe("1.01");
    expect(formatMeasureValue(0.1 + 0.2, places(1), "sum", "en-US")).toBe("0.3");
    expect(formatMeasureValue(-0.001, places(1), "avg", "en-US")).toBe("0.0");
    expect(formatMeasureValue(1.005, places(1), "max", "en-US")).toBe("1.005");
    expect(formatMeasureValue(59.999, SECONDS, "avg", "en-US")).toBe("01:00");
    expect(formatMeasureValue(1500, SECONDS, undefined, "en-US")).toBe("25:00");
    expect(formatMeasureValue(0.25, places(0), undefined, "en-US")).toBe("0.25");
    expect(formatMeasureValue(1e21, places(1), "sum", "en-US")).toBe(formatNumberValue(1e21, places(1), "en-US"));
  });
});

describe("state samples", () => {
  it("shows a duration of an hour or more and a value with more decimals than asked", () => {
    const entity: EntityDocument = {
      kind: "entity", specVersion: 10, id: "set", revision: 1,
      fields: [
        { id: "time", type: "number", label: "Time", min: 0, step: 1, format: { duration: "seconds" } },
        { id: "weight", type: "number", label: "Weight", format: { decimals: 1 } },
      ],
    };
    const view: TableView = { kind: "table", specVersion: 10, id: "set_table", entity: "set", revision: 1, dataSource: "main", columns: [{ field: "time" }, { field: "weight" }], filter: { op: "gt", field: "time", value: 60 } };
    const { axes, states } = viewStates(view, [entity, view], { now: new Date("2026-10-19T12:00:00Z") });
    expect(axes.find((a) => a.id.endsWith("time"))?.values.map((v) => v.id)).toContain("v:3725");
    // The record with long values carries both.
    expect(states.some((s) => JSON.stringify(s).includes('"time":3725,"weight":1.05'))).toBe(true);
  });
});
