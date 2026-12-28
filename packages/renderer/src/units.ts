// RFC 0013 item 8 in the renderer: which unit a number on screen is in, and whether a typed number is still in
// the unit it was typed under. A unit that is not known for certain is left out.

import type { DataRecord, DocumentError, EntityDocument, Field, FieldValue, RecordValues, ResolvedViewer } from "@yadad/core";
import { jsonPointer } from "@yadad/core";
import { fieldWithUnit, numberInputText, numberUnit, viewerUnitKey } from "@yadad/runtime";
import type { FormState } from "@yadad/runtime";
import { useRef } from "react";

export interface Units {
  /** Changes when a unit read from the viewer does: reads depend on it, so numbers come again with it. */
  readonly key: string;
  /** The unit of a number among these values, under the viewer as they are now. */
  of(field: Field, values: RecordValues | undefined): string | undefined;
  /** The unit of a stored number of this record: none if the viewer's fact changed since it arrived. */
  stored(field: Field, record: DataRecord): string | undefined;
  /** False for a record that arrived under another unit of the viewer. */
  current(record: DataRecord): boolean;
  /** The field as a component should get it for a stored number of this record, or for these values. */
  field<F extends Field>(field: F, record: DataRecord): F;
  typedField<F extends Field>(field: F, values: RecordValues | undefined): F;
}

export function useUnits(entity: EntityDocument, viewer: ResolvedViewer | undefined): Units {
  const key = viewerUnitKey(entity, viewer);
  // When each record was first seen: a server sends numbers in the unit of the viewer that asked.
  const seen = useRef(new WeakMap<DataRecord, string>());
  const current = (record: DataRecord): boolean => {
    const under = seen.current.get(record);
    if (under === undefined) seen.current.set(record, key);
    return under === undefined || under === key;
  };
  const of = (field: Field, values: RecordValues | undefined): string | undefined => (field.type === "number" ? numberUnit(entity, field, values, viewer) : undefined);
  const stored = (field: Field, record: DataRecord): string | undefined => {
    if (field.type !== "number") return undefined;
    const fresh = current(record);
    return !fresh && field.unitFrom?.fact !== undefined ? undefined : of(field, record.values);
  };
  const depends = (field: Field): boolean => field.type === "number" && field.unitFrom !== undefined;
  return {
    key,
    of,
    stored,
    current,
    field: (field, record) => (depends(field) ? fieldWithUnit(field, stored(field, record)) : field),
    typedField: (field, values) => (depends(field) ? fieldWithUnit(field, of(field, values)) : field),
  };
}

/** A number written as text (a card's title, an accessible name): a unit that depends on something is part of it. */
export function withUnitText(text: string, field: Field, unit: string | undefined): string {
  return field.type === "number" && field.unitFrom !== undefined && unit !== undefined && text !== "" ? `${text} ${unit}` : text;
}

/** A typed number whose unit is no longer the one it was typed under. */
export interface HeldUnit {
  readonly field: Field;
  readonly now: string | undefined;
  readonly error: DocumentError;
  /** The words of the button that keeps the number in the unit of now. */
  readonly keep: string;
}

/**
 * The typed numbers that may not be saved as they are (a stored number never changes meaning silently):
 * those typed while another unit was shown than `unitNow` gives.
 */
export function heldUnits(
  fields: readonly Field[],
  values: RecordValues,
  typedIn: Readonly<Record<string, string>> | undefined,
  unitNow: (field: Field) => string | undefined,
  locale: string | undefined,
): HeldUnit[] {
  return fields.flatMap((field) => {
    const was = typedIn?.[field.id];
    const value = values[field.id];
    if (field.type !== "number" || field.unitFrom === undefined || was === undefined || typeof value !== "number") return [];
    const now = unitNow(field);
    if (now === was) return [];
    const text = field.format === undefined ? String(value) : numberInputText(value, field.format, locale);
    return [{
      field,
      now,
      error: {
        path: jsonPointer([field.id]),
        code: "invalid-value" as const,
        message: `"${field.label}" was typed in ${was}, and ${now === undefined ? "its unit is not known now" : `it is now in ${now}`}. Check the number.`,
        hint: "Change the number, switch the unit back, or keep it as it is.",
      },
      keep: now === undefined ? `Keep ${text}` : `Keep ${text} ${now}`,
    }];
  });
}

/** `typedIn` with one field's unit set, or forgotten. */
export function withTypedUnit(typedIn: Readonly<Record<string, string>> | undefined, fieldId: string, unit: string | undefined): Readonly<Record<string, string>> | undefined {
  const { [fieldId]: _old, ...rest } = typedIn ?? {};
  const next = unit === undefined ? rest : { ...rest, [fieldId]: unit };
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * `next` with the unit its numbers are typed under, after `changed` was set to `value` among `shown`. Picking
 * the unit in the same input is meant for what was typed there too, so those numbers take the new one.
 */
export function stampTyped<S extends FormState>(
  fields: readonly Field[],
  next: S,
  changed: string,
  value: FieldValue | undefined,
  shown: RecordValues,
  unitNow: (field: Field, values: RecordValues, typed: RecordValues) => string | undefined,
): S {
  const restamp = fields.filter((f) => f.type === "number" && f.unitFrom !== undefined && (f.id === changed || (f.unitFrom.field === changed && f.id in next.values)));
  if (restamp.length === 0) return next;
  const after: RecordValues = { ...shown, [changed]: value ?? null };
  const typedIn = restamp.reduce((all, f) => withTypedUnit(all, f.id, unitNow(f, after, { ...next.values, [f.id]: after[f.id] ?? null })), next.units);
  return withUnits(next, typedIn);
}

/** `state` with these typed units; with none, without the key. */
export function withUnits<S extends FormState>(state: S, typedIn: Readonly<Record<string, string>> | undefined): S {
  const { units: _units, ...rest } = state;
  return (typedIn === undefined ? rest : { ...rest, units: typedIn }) as S;
}

/**
 * The stored numbers a unit picked in the input relabels without anyone retyping them, each as a sentence.
 * A number never changes its meaning silently.
 */
export function relabelledNumbers(entity: EntityDocument, units: Units, record: DataRecord, typed: RecordValues, locale: string | undefined): { readonly id: string; readonly text: string }[] {
  return entity.fields.flatMap((field) => {
    const source = field.type === "number" ? field.unitFrom?.field : undefined;
    const value = record.values[field.id];
    if (field.type !== "number" || source === undefined || !(source in typed) || field.id in typed || typeof value !== "number") return [];
    const was = units.stored(field, record);
    const now = units.of(field, { ...record.values, ...typed });
    if (was === now) return [];
    const text = field.format === undefined ? String(value) : numberInputText(value, field.format, locale);
    const change = now === undefined ? "Its unit is not known now." : was === undefined ? `It is now in ${now}.` : `It was in ${was}, and is now in ${now}.`;
    return [{ id: field.id, text: `"${field.label}" still reads ${text}. ${change}` }];
  });
}
