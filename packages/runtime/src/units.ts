import { optionValue } from "@yadad/core";
import type { EntityDocument, Field, NumberField, RecordValues, ResolvedViewer } from "@yadad/core";

/**
 * The unit of a number that depends on the record or the viewer (RFC 0013 item 8). One rule holds: a unit
 * that is not known for certain is left out. Nothing here converts a number.
 */

/** The longest unit that is shown. A longer one is left out, never cut: half a unit can read as another. */
export const UNIT_TEXT_MAX_LENGTH = 16;

/** A unit from data as one line of plain text, or undefined when it cannot be shown. */
export function unitText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  // Line breaks and runs of space become one space; control and direction characters are dropped.
  const text = raw.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return text === "" || [...text].length > UNIT_TEXT_MAX_LENGTH ? undefined : text;
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/**
 * The unit of a number field, or undefined when it is not known. A plain `unit` is the document's own text
 * and is returned as written. With `unitFrom.field`, `values` are the record's (undefined: no one record,
 * so no unit); an empty unit field means the field's `unit`, if it has one. With `unitFrom.fact`, only a
 * value the host gave counts, never the fact's default.
 */
export function numberUnit(entity: EntityDocument, field: NumberField, values: RecordValues | undefined, viewer?: ResolvedViewer): string | undefined {
  const from = field.unitFrom;
  if (from === undefined) return field.unit;
  if (from.fact !== undefined) {
    const fact = viewer?.facts.find((f) => f.fact === from.fact);
    return fact === undefined || fact.defaulted === true ? undefined : unitText(fact.label ?? fact.value);
  }
  if (values === undefined) return undefined;
  const stored = values[from.field];
  if (isEmpty(stored)) return field.unit;
  const source = entity.fields.find((f) => f.id === from.field);
  const option = source?.type === "select" ? source.options.values.find((o) => optionValue(o) === stored) : undefined;
  return unitText(typeof option === "object" ? (option.label ?? option.value) : stored);
}

/** The field as a component should see it: its `unit` is the one to show, or absent. */
export function fieldWithUnit<F extends Field>(field: F, unit: string | undefined): F {
  if (field.type !== "number") return field;
  const { unit: _unit, ...rest } = field as NumberField;
  return (unit === undefined ? rest : { ...rest, unit }) as F;
}

/**
 * What the viewer's facts say about the units of an entity's numbers, as one string: it changes exactly when
 * a unit read from a fact does, and it is empty for an entity that reads none.
 */
export function viewerUnitKey(entity: EntityDocument, viewer: ResolvedViewer | undefined): string {
  const facts = new Set<string>();
  for (const field of [...entity.fields, ...(entity.actions ?? []).flatMap((a) => a.input ?? [])]) if (field.type === "number" && field.unitFrom?.fact !== undefined) facts.add(field.unitFrom.fact);
  if (facts.size === 0) return "";
  return JSON.stringify([...facts].map((id) => {
    const fact = viewer?.facts.find((f) => f.fact === id);
    return fact === undefined || fact.defaulted === true ? null : (fact.label ?? fact.value);
  }));
}
