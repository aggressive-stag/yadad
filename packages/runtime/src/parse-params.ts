// RFC 0013 item 1: params in the address bar. The host owns the URL (where in the address the values sit is its
// business); these two functions are the typed way in and out. `parseParams` takes untrusted text, so whatever it
// does not accept is listed in `refused` and never passed through.

import { ID_PATTERN, PARAM_REFERENCE_MAX, PARAM_TEXT_MAX, isIsoDate, isIsoDatetime } from "@yadad/core";
import type { ParamDeclaration, ParamValue, ParamValues } from "@yadad/core";
import type { ParamsHolder } from "./params.js";

/**
 * Text for each param id: a plain object (a parsed query string, a router's query), or pairs
 * (`new URLSearchParams(...)`, a `Map`). An id that appears twice, as a pair or as an array, is refused.
 */
export type ParamText = Readonly<Record<string, string | readonly string[] | undefined>> | Iterable<readonly [string, string]>;

/** Why a param's text was not accepted. */
export type ParamRefusal = "repeated" | "too-long" | "invalid";

export interface RefusedParam {
  readonly id: string;
  readonly reason: ParamRefusal;
}

export interface ParsedParams {
  /** The accepted values, typed: a number, a boolean, or text (a date and a reference stay text). Only declared ids; an empty text is left out, as unset. */
  readonly values: ParamValues;
  /** Declared ids whose text was refused, in declaration order. Nothing here is in `values`. */
  readonly refused: readonly RefusedParam[];
}

/** A number as written by `formatParams`: no sign but "-", no spaces, no hex, an optional fraction and exponent. */
const NUMBER_TEXT = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
/** No finite number needs more characters than this. */
const NUMBER_TEXT_MAX = 400;

function isIterable(text: ParamText): text is Iterable<readonly [string, string]> {
  return typeof (text as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function";
}

/** The text given for `id`: undefined when absent, an array when it was given more than once. Only own properties are read. */
function givenText(text: ParamText, pairs: ReadonlyMap<string, string[]> | undefined, id: string): readonly string[] | undefined {
  if (pairs !== undefined) return pairs.get(id);
  if (!Object.hasOwn(text, id)) return undefined;
  const raw: unknown = (text as Readonly<Record<string, unknown>>)[id];
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? (raw as string[]) : [raw as string];
}

function parseOne(param: ParamDeclaration, text: string): { readonly value: ParamValue } | { readonly refused: ParamRefusal } | undefined {
  if (typeof text !== "string") return { refused: "invalid" };
  if (text === "") return undefined; // an empty text counts as unset
  switch (param.type) {
    case "text":
      return text.length > PARAM_TEXT_MAX ? { refused: "too-long" } : { value: text };
    case "reference":
      return text.length > PARAM_REFERENCE_MAX ? { refused: "too-long" } : { value: text };
    case "number": {
      if (text.length > NUMBER_TEXT_MAX) return { refused: "too-long" };
      if (!NUMBER_TEXT.test(text)) return { refused: "invalid" };
      const n = Number(text);
      return Number.isFinite(n) ? { value: n === 0 ? 0 : n } : { refused: "invalid" }; // "1e999" is Infinity; "-0" is 0
    }
    case "boolean":
      return text === "true" ? { value: true } : text === "false" ? { value: false } : { refused: "invalid" };
    case "date":
      return isIsoDate(text) ? { value: text } : { refused: "invalid" };
    case "datetime":
      return isIsoDatetime(text) ? { value: text } : { refused: "invalid" };
  }
}

/**
 * Turns the text a host reads from an address into typed values for the view's declared params (RFC 0013 item
 * 1). It reads only the ids the view declares, so everything else in the address (`tab`, `drill`, `__proto__`,
 * `constructor`) is ignored, never copied. What it cannot accept is **refused and listed**, never passed on:
 * an id given twice, text over the limit (`PARAM_TEXT_MAX`, `PARAM_REFERENCE_MAX`), a number that is not a
 * finite number (`NaN`, `Infinity`, `0x10`, ` 5`), a boolean other than `true`/`false`, a date that is not a
 * real calendar day, an instant not in the stored form. An empty text is not refused: it is "not set".
 */
export function parseParams(view: ParamsHolder, text: ParamText): ParsedParams {
  const params = view.params;
  if (params === undefined || params.length === 0) return { values: {}, refused: [] };
  let pairs: Map<string, string[]> | undefined;
  if (isIterable(text)) {
    pairs = new Map();
    for (const [key, value] of text) {
      const list = pairs.get(key);
      if (list) list.push(value);
      else pairs.set(key, [value]);
    }
  }
  const entries: [string, ParamValue][] = [];
  const refused: RefusedParam[] = [];
  for (const param of params) {
    const given = givenText(text, pairs, param.id);
    if (given === undefined) continue;
    if (given.length !== 1) {
      if (given.length > 1) refused.push({ id: param.id, reason: "repeated" });
      continue;
    }
    const parsed = parseOne(param, given[0] as string);
    if (parsed === undefined) continue;
    if ("refused" in parsed) refused.push({ id: param.id, reason: parsed.refused });
    else entries.push([param.id, parsed.value]);
  }
  // fromEntries defines own properties, so an id such as "constructor" can never touch a prototype.
  return { values: Object.fromEntries(entries), refused };
}

/**
 * The way back: each set value as text, ready for an address (`parseParams` reads it again). `undefined`,
 * empty text and non-finite numbers are left out, and so is any key that is not a valid id. The result is a
 * plain object of strings; where it goes in the address is the host's choice.
 */
export function formatParams(values: ParamValues): Record<string, string> {
  const entries: [string, string][] = [];
  for (const id of Object.keys(values)) {
    if (!ID_PATTERN.test(id)) continue;
    const value = values[id];
    if (typeof value === "string") {
      if (value !== "") entries.push([id, value]);
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) entries.push([id, String(value === 0 ? 0 : value)]);
    } else if (typeof value === "boolean") entries.push([id, value ? "true" : "false"]);
  }
  return Object.fromEntries(entries);
}
