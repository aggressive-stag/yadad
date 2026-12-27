import type { Measure, NumberFieldFormat } from "@yadad/core";

/**
 * Writing and reading numbers that have a `format` (RFC 0013 item 7). The stored value never changes; these
 * turn it into text in a locale and text back into it. One rule holds throughout: what is written for a
 * stored value reads back as that value, and text that could mean two things is refused, never guessed.
 */

/** Text read into a value (`undefined`: the box is empty), or why it could not be. */
export type NumberTextResult =
  | { readonly ok: true; readonly value: number | undefined }
  | {
      readonly ok: false;
      readonly message: string;
      /** More typing could make it readable, so say nothing while the person is still at it. */
      readonly partial: boolean;
    };

interface Symbols {
  readonly format: Intl.NumberFormat;
  readonly digits: readonly string[];
  readonly decimal: string;
  readonly group: string;
  /** Digits in the group next to the decimal mark, and in each one further left (3 and 2 in en-IN). */
  readonly primary: number;
  readonly secondary: number;
}

const cache = new Map<string, Symbols>();

function symbols(locale: string | undefined): Symbols {
  let found = cache.get(locale ?? "");
  if (found === undefined) {
    const format = new Intl.NumberFormat(locale, { useGrouping: true });
    const parts = format.formatToParts(1234567.5);
    const integers = parts.filter((p) => p.type === "integer").map((p) => p.value.length);
    const primary = integers[integers.length - 1] ?? 3;
    found = {
      format,
      digits: Array.from({ length: 10 }, (_, i) => format.format(i)),
      decimal: parts.find((p) => p.type === "decimal")?.value ?? ".",
      group: parts.find((p) => p.type === "group")?.value ?? ",",
      primary,
      secondary: integers.length > 2 ? integers[integers.length - 2]! : primary,
    };
    cache.set(locale ?? "", found);
  }
  return found;
}

/** The shortest digits that give `value` back, without an exponent: its whole part and its fraction. */
function digitsOf(value: number): { readonly whole: string; readonly fraction: string } {
  const [mantissa, exponent] = String(Math.abs(value)).split("e") as [string, string | undefined];
  const [whole, fraction = ""] = mantissa.split(".") as [string, string | undefined];
  const all = whole + fraction;
  const point = whole.length + Number(exponent ?? 0);
  if (point <= 0) return { whole: "0", fraction: "0".repeat(-point) + all };
  if (point >= all.length) return { whole: all + "0".repeat(point - all.length), fraction: "" };
  return { whole: all.slice(0, point), fraction: all.slice(point) };
}

/** `value` in the locale with at least `places` decimals and every one it has beyond that. Never rounds. */
function written(value: number, places: number, locale: string | undefined, grouped: boolean): string {
  const s = symbols(locale);
  const { whole, fraction } = digitsOf(value);
  const decimals = fraction.padEnd(places, "0");
  const localDigits = (text: string): string => text.replace(/[0-9]/g, (d) => s.digits[Number(d)]!);
  // The formatter lays out the sign and the decimal mark; the digits are put in as they are.
  const parts = s.format.formatToParts(value < 0 ? -1.5 : 1.5);
  return parts
    .map((part) => {
      if (part.type === "integer") return grouped ? s.format.format(BigInt(whole)) : localDigits(whole);
      if (part.type === "decimal") return decimals === "" ? "" : part.value;
      if (part.type === "fraction") return localDigits(decimals);
      return part.value;
    })
    .join("");
}

/** A whole number of seconds, 0 or more: the only values a duration can write as time. */
const isSeconds = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

function time(value: number, locale: string | undefined): string {
  const s = symbols(locale);
  const two = (n: number): string => String(n).padStart(2, "0");
  const hours = Math.floor(value / 3600);
  const clock = `${two(Math.floor(value / 60) % 60)}:${two(value % 60)}`;
  return (hours > 0 ? `${hours}:${clock}` : clock).replace(/[0-9]/g, (d) => s.digits[Number(d)]!);
}

function text(value: number, format: NumberFieldFormat, locale: string | undefined, grouped: boolean): string {
  if (!Number.isFinite(value)) return String(value);
  if (format.duration === undefined) return written(value, format.decimals, locale, grouped);
  // A value that breaks the duration's rules (90.5, a negative) is shown as the number it is, not rounded.
  return isSeconds(value) ? time(value, locale) : written(value, 0, locale, false);
}

/**
 * A stored value as a cell shows it, in the locale (absent: the environment's): grouped digits and at least
 * `decimals` decimals, or `mm:ss` / `h:mm:ss`. A stored value is never rounded.
 */
export function formatNumberValue(value: number, format: NumberFieldFormat, locale?: string): string {
  return text(value, format, locale, true);
}

/** The same for a text box: without grouping, so it can be edited. */
export function numberInputText(value: number, format: NumberFieldFormat, locale?: string): string {
  return text(value, format, locale, false);
}

/**
 * A figure worked out from records. A `min` or `max` is a stored value and is written as one. A sum or an
 * average is computed: it is rounded to `decimals`, or to the whole second. With no `op` (a chart's axis
 * tick) as many decimals as the number needs are shown, up to six.
 */
export function formatMeasureValue(value: number, format: NumberFieldFormat, op: Measure["op"] | undefined, locale?: string): string {
  if (op === "min" || op === "max" || !Number.isFinite(value)) return formatNumberValue(value, format, locale);
  if (format.duration !== undefined) {
    const seconds = Math.round(value) + 0;
    return seconds < 0 ? written(seconds, 0, locale, false) : formatNumberValue(seconds, format, locale);
  }
  const places = op === undefined ? Math.max(6, format.decimals) : format.decimals;
  const scale = 10 ** places;
  // Intl rounds the decimal digits (1.005 to 1.01), which scaling in floating point does not.
  const rounded = Math.abs(value) * scale < Number.MAX_SAFE_INTEGER
    ? Number(new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: places }).format(value))
    : value;
  return formatNumberValue(rounded + 0, format, locale);
}

const MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const MINUS = /^[-\u2012\u2013\u2212\ufe63\uff0d]/;

/** Every decimal digit, in any script, and the locale's own, as 0 to 9. */
function asciiDigits(input: string, locale: string | undefined): string {
  const own = symbols(locale).digits;
  return [...input]
    .map((char) => {
      const index = own.indexOf(char);
      if (index >= 0) return String(index);
      if (!/\p{Nd}/u.test(char)) return char;
      // Unicode keeps each script's digits in a run of ten from zero, and runs may touch each other.
      let start = char.codePointAt(0)!;
      while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start -= 1;
      return String((char.codePointAt(0)! - start) % 10);
    })
    .join("");
}

/** The digits of a grouped whole number, or undefined when it is not grouped the way the locale groups. */
function ungroup(whole: string, s: Symbols): string | undefined {
  if (/^[0-9]*$/.test(whole)) return whole;
  const separators = whole.replace(/[0-9]/g, "");
  if (new Set(separators).size !== 1) return undefined;
  const sep = separators[0]!;
  const spaced = /\s/.test(sep);
  const apostrophe = /['\u2019]/;
  const known = spaced || sep === s.group || sep === "\u066c" || (apostrophe.test(sep) && apostrophe.test(s.group));
  if (!known) return undefined;
  const groups = whole.split(sep);
  const last = groups.length - 1;
  const fits = groups.every((group, i) => {
    if (i === last) return group.length === s.primary;
    // "0,500" is no grouping anyone writes; it may well mean a half.
    if (i === 0) return group.length >= 1 && group.length <= s.secondary && group[0] !== "0";
    return group.length === s.secondary;
  });
  return fits ? groups.join("") : undefined;
}

function readDecimal(input: string, locale: string | undefined): number | "unreadable" | "too precise" {
  const s = symbols(locale);
  const sign = MINUS.test(input) ? -1 : 1;
  const unsigned = MINUS.test(input) || input.startsWith("+") ? input.slice(1).trim() : input;
  const halves = unsigned.split(unsigned.includes("\u066b") ? "\u066b" : s.decimal);
  if (halves.length > 2) return "unreadable";
  const whole = ungroup(halves[0]!, s);
  const fraction = halves[1] ?? "";
  if (whole === undefined || !/^[0-9]*$/.test(fraction) || whole + fraction === "") return "unreadable";
  const value = Number(`${whole || "0"}.${fraction || "0"}`);
  if (!Number.isFinite(value)) return "too precise";
  // A number that cannot be kept exactly would be saved as another one.
  const kept = digitsOf(value);
  if (kept.whole !== (whole.replace(/^0+/, "") || "0") || kept.fraction !== fraction.replace(/0+$/, "")) return "too precise";
  return value === 0 ? 0 : sign * value;
}

function readDuration(input: string): number | "unreadable" | "too precise" {
  const match = /^(?:([0-9]+):([0-5][0-9])|([0-9]+):([0-5][0-9]):([0-5][0-9]))$/.exec(input.replace(/\uff1a/g, ":"));
  if (!match) return "unreadable";
  const value = match[1] !== undefined ? Number(match[1]) * 60 + Number(match[2]) : Number(match[3]) * 3600 + Number(match[4]) * 60 + Number(match[5]);
  return Number.isSafeInteger(value) ? value : "too precise";
}

/**
 * Reads what a person typed or pasted into the box of a number with a `format`, in the locale. Spaces around
 * it are ignored. A duration is `m:ss` or `h:mm:ss`; a bare number is refused, because it may mean seconds or
 * minutes. A number takes the locale's decimal mark and grouping, the digits of any script and any minus
 * sign. Exponents, units and grouping in the wrong places are refused.
 */
export function parseNumberText(input: string, format: NumberFieldFormat, locale?: string): NumberTextResult {
  const clean = asciiDigits(input.replace(MARKS, "").trim(), locale);
  if (clean === "") return { ok: true, value: undefined };
  const read = (s: string): number | "unreadable" | "too precise" => (format.duration !== undefined ? readDuration(s) : readDecimal(s, locale));
  const value = read(clean);
  if (typeof value === "number") return { ok: true, value };
  if (value === "too precise") return { ok: false, partial: false, message: "That number has more digits than can be kept." };
  const message = format.duration !== undefined
    ? "Write minutes and seconds, like 1:30."
    : `Write a number, like ${format.decimals === 0 ? written(12, 0, locale, false) : written(1.5, 0, locale, false)}.`;
  const partial = ["0", "00", "000", ":00"].some((more) => typeof read(clean + more) === "number");
  return { ok: false, partial, message };
}
