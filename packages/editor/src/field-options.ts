import { isIsoDate, isIsoDatetime, optionColor, optionLabel, optionValue } from "@yadad/core";
import type { Field, FieldType, FieldValue, NumberFieldFormat, RecordValues, StaticOptionValue, UnitFrom } from "@yadad/core";

/** The panel's words for `format` (RFC 0013 item 7). */
export const NUMBER_FORMAT_LABELS = { plain: "Plain number", decimals: "A number of decimals", duration: "Time (minutes and seconds)" } as const;

/** The panel's words for where a unit comes from (RFC 0013 item 8). */
export const UNIT_SOURCE_LABELS = { text: "The text above", field: "A field of the record", fact: "A viewer fact" } as const;

/**
 * The property panel for each field type, described as fields: the editor
 * renders them with the registry's own inputs. Exhaustive over FieldType, so
 * a new field type cannot ship without its panel.
 */
export const FIELD_PROPERTIES: { readonly [K in FieldType]: readonly Field[] } = {
  // RFC 0008 item 13: a text field can hold paragraphs and cap its own length.
  text: [
    { id: "multiline", type: "boolean", label: "Multiline (a paragraph box)" },
    { id: "maxLength", type: "number", label: "Maximum length (characters)" },
  ],
  boolean: [],
  number: [
    { id: "min", type: "number", label: "Minimum" },
    { id: "max", type: "number", label: "Maximum" },
    { id: "step", type: "number", label: "Step (e.g. 2.5)", min: 0 },
    { id: "unit", type: "text", label: "Unit (e.g. kg)" },
    { id: "unitSource", type: "select", label: "Unit comes from", options: { source: "static", values: Object.values(UNIT_SOURCE_LABELS) } },
    { id: "unitField", type: "text", label: "Field that holds the unit" },
    { id: "unitFact", type: "text", label: "Viewer fact that names the unit" },
    { id: "format", type: "select", label: "Written as", options: { source: "static", values: Object.values(NUMBER_FORMAT_LABELS) } },
    { id: "decimals", type: "number", label: "Decimals shown at least (0 to 6)", min: 0, max: 6, step: 1 },
  ],
  // Option rows (value + optional label + optional colour) are rendered by the entity editor itself; the comma list stays as the quick path.
  select: [{ id: "choices", type: "text", label: "Choices, separated by commas", required: true }],
  date: [
    { id: "min", type: "date", label: "Earliest date" },
    { id: "max", type: "date", label: "Latest date" },
  ],
  // RFC 0007: min and max are canonical instants. The panel accepts the stored
  // form or a bare local time, which is read as UTC (37d).
  datetime: [
    { id: "min", type: "datetime", label: "Earliest instant" },
    { id: "max", type: "datetime", label: "Latest instant" },
  ],
  // The entity editor swaps these for pickers when it knows the other entities.
  reference: [
    { id: "entity", type: "text", label: "Target entity id", required: true },
    { id: "display", type: "text", label: "Display field id (default: the target's first text field)" },
    { id: "colorFrom", type: "text", label: "Colour source field on the target (optional)" },
  ],
  // RFC 0008 items 14-15 (card 47k): no property panel for either type; min/max/step on a time are document-only for now.
  time: [],
  tags: [],
};

/** Properties every field has, shown above the type-specific ones. */
export const COMMON_PROPERTIES: readonly Field[] = [
  { id: "id", type: "text", label: "Id (letters, digits, underscores)", required: true },
  { id: "label", type: "text", label: "Label", required: true },
  { id: "required", type: "boolean", label: "Required" },
  { id: "readOnly", type: "boolean", label: "Set by the server (read-only)" },
];

export const FIELD_TYPE_LABELS: { readonly [K in FieldType]: string } = {
  text: "Text",
  number: "Number",
  boolean: "Checkbox",
  select: "Choice list",
  date: "Date",
  datetime: "Date and time",
  reference: "Link to another record",
  time: "Time",
  tags: "Tags",
};

const str = (v: FieldValue | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const num = (v: FieldValue | undefined): number | undefined => (typeof v === "number" ? v : undefined);
const date = (v: FieldValue | undefined): string | undefined => (typeof v === "string" && isIsoDate(v) ? v : undefined);

const BARE_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * A datetime property-panel value as the stored instant. The panel accepts the
 * stored form itself and the bare `YYYY-MM-DDTHH:MM` a native box gives, which
 * is read as UTC — the property panel keeps one clock (the stored one) so the
 * same document shows the same bounds on every machine. Anything else is kept
 * verbatim so the document validator refuses it, naming the stored form.
 */
export function instantFromPanel(value: FieldValue | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (v === "") return undefined;
  if (isIsoDatetime(v)) return v;
  if (BARE_LOCAL.test(v)) {
    const d = new Date(`${v}:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return v;
}

/** The stored instant in the form a native datetime box shows (UTC, minute precision), or null when absent. */
export function panelFromInstant(instant: string | undefined): string | null {
  return instant !== undefined && isIsoDatetime(instant) ? instant.slice(0, 16) : null;
}

function formatFromProperties(v: RecordValues): NumberFieldFormat | undefined {
  if (v["format"] === NUMBER_FORMAT_LABELS.duration) return { duration: "seconds" };
  if (v["format"] === NUMBER_FORMAT_LABELS.decimals) return { decimals: num(v["decimals"]) ?? 1 };
  return undefined;
}

/** A chosen source with nothing named is kept, so the validator says what is missing. */
function unitFromProperties(v: RecordValues): UnitFrom | undefined {
  if (v["unitSource"] === UNIT_SOURCE_LABELS.field) return { field: str(v["unitField"]) ?? "" };
  if (v["unitSource"] === UNIT_SOURCE_LABELS.fact) return { fact: str(v["unitFact"]) ?? "" };
  return undefined;
}

/** Builds a field definition from property panel values; validation of the result happens in the edit session. */
export function fieldFromProperties(type: FieldType, v: RecordValues, options?: readonly (string | StaticOptionValue)[]): Field {
  const base = { id: str(v["id"]) ?? "", label: str(v["label"]) ?? "", ...(v["required"] === true ? { required: true } : {}), ...(v["readOnly"] === true ? { readOnly: true as const } : {}) };
  const opt = <K extends string, T>(key: K, value: T | undefined) => (value === undefined ? {} : ({ [key]: value } as { [P in K]: T }));
  switch (type) {
    case "text":
      return { ...base, type, ...(v["multiline"] === true ? { multiline: true } : {}), ...opt("maxLength", num(v["maxLength"])) };
    case "boolean":
      return { ...base, type };
    case "number":
      return { ...base, type, ...opt("min", num(v["min"])), ...opt("max", num(v["max"])), ...opt("step", num(v["step"])), ...opt("unit", str(v["unit"])), ...opt("unitFrom", unitFromProperties(v)), ...opt("format", formatFromProperties(v)) };
    case "date":
      return { ...base, type, ...opt("min", date(v["min"])), ...opt("max", date(v["max"])) };
    case "datetime":
      return { ...base, type, ...opt("min", instantFromPanel(v["min"])), ...opt("max", instantFromPanel(v["max"])) };
    case "reference":
      return { ...base, type, entity: str(v["entity"]) ?? "", ...opt("display", str(v["display"])), ...opt("colorFrom", str(v["colorFrom"])) };
    case "select": {
      // Option rows win when the editor built them; the comma list is the quick path.
      const values =
        options !== undefined && options.length > 0
          ? options
          : (str(v["choices"]) ?? "")
              .split(",")
              .map((c) => c.trim())
              .filter((c) => c !== "");
      return { ...base, type, options: { source: "static", values } };
    }
    case "time":
    case "tags":
      return { ...base, type };
  }
}

/** An option row as the entity editor edits it: value plus optional label and colour. */
export interface OptionRowDraft {
  readonly value: string;
  readonly label?: string | undefined;
  readonly color?: string | undefined;
}

/** The stored option values as editable rows. */
export function optionRowsFromValues(values: readonly (string | StaticOptionValue)[]): readonly OptionRowDraft[] {
  return values.map((o) => ({ value: optionValue(o), ...(optionLabel(o) !== optionValue(o) ? { label: optionLabel(o) } : {}), ...(optionColor(o) !== undefined ? { color: optionColor(o) } : {}) }));
}

/** Rows as stored option values: a plain string unless it earned a label or colour. */
export function optionValuesFromRows(rows: readonly OptionRowDraft[]): readonly (string | StaticOptionValue)[] {
  const out: (string | StaticOptionValue)[] = [];
  for (const row of rows) {
    const value = row.value.trim();
    if (value === "") continue;
    const label = row.label?.trim();
    const color = row.color?.trim();
    if ((label === undefined || label === "" || label === value) && (color === undefined || color === "")) out.push(value);
    else out.push({ value, ...(label !== undefined && label !== "" && label !== value ? { label } : {}), ...(color !== undefined && color !== "" ? { color } : {}) });
  }
  return out;
}

/** Property panel values for an existing field. */
export function propertiesFromField(field: Field): RecordValues {
  const base: Record<string, FieldValue> = { id: field.id, label: field.label, required: field.required === true, readOnly: field.readOnly === true };
  switch (field.type) {
    case "number":
      return { ...base, min: field.min ?? null, max: field.max ?? null, step: field.step ?? null, unit: field.unit ?? null, unitSource: UNIT_SOURCE_LABELS[field.unitFrom?.field !== undefined ? "field" : field.unitFrom !== undefined ? "fact" : "text"], unitField: field.unitFrom?.field ?? null, unitFact: field.unitFrom?.fact ?? null, format: NUMBER_FORMAT_LABELS[field.format?.duration !== undefined ? "duration" : field.format !== undefined ? "decimals" : "plain"], decimals: field.format?.decimals ?? null };
    case "date":
      return { ...base, min: field.min ?? null, max: field.max ?? null };
    case "datetime":
      return { ...base, min: panelFromInstant(field.min), max: panelFromInstant(field.max) };
    case "reference":
      return { ...base, entity: field.entity, display: field.display ?? null, colorFrom: field.colorFrom ?? null };
    case "text":
      return { ...base, multiline: field.multiline === true, maxLength: field.maxLength ?? null };
    case "select":
      return { ...base, choices: field.options.values.map(optionValue).join(", ") }; // RFC 0008: card 47a
    default:
      return base;
  }
}
