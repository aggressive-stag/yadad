import { formatDateTime, formatNumberValue, instantToLocal, localToInstant, LOCAL_DATETIME_PATTERN } from "@yadad/runtime";

import { isIsoDatetime } from "@yadad/core";
import type { DiffSegment, Field, FieldValue, Registry } from "@yadad/core";
import type { ReactNode } from "react";
import { isFormattedNumber, NumberEntry } from "./number-entry.js";
import type { NumberFrame } from "./number-entry.js";
import type { ReferenceSupport } from "./references.js";

/** Props every Input gets besides its field, value and onChange. */
export interface CommonInputProps {
  readonly inputId: string;
  readonly invalid: boolean;
  readonly describedBy?: string;
  readonly labelledBy?: string;
}

/**
 * The viewer's locale and zone (RFC 0007). Renderers take it as an optional
 * `formatting` prop; absent, the environment's are used.
 */
export interface FieldFormatting {
  readonly locale?: string;
  readonly timeZone?: string;
}

/** The environment's IANA zone, for the picker conversions when `formatting` has none. */
const environmentTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const asString = (v: FieldValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const asNumber = (v: FieldValue | undefined): number | undefined => (typeof v === "number" ? v : undefined);
const asBoolean = (v: FieldValue | undefined): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const asTags = (v: FieldValue | undefined): readonly string[] | undefined => (Array.isArray(v) ? (v as readonly string[]) : undefined);

/** RFC 0007: card 35b. A registry without the optional fields.datetime shows an ErrorSummary naming the key. */
function missingDatetime(registry: Registry<ReactNode>, field: Field): ReactNode {
  const { ErrorSummary } = registry.layout;
  return (
    <ErrorSummary
      errors={[
        {
          path: "/fields/datetime",
          code: "required",
          message: `This registry has no fields.datetime component, so the datetime field ${field.id} cannot be shown.`,
          hint: "Add a fields.datetime entry (an Input and a Display) to the registry.",
        },
      ]}
    />
  );
}

/**
 * Renders the field's Input from the registry. The switch narrows the field
 * and its stored value together, so every entry gets exactly its own props.
 */
export function renderInput(
  registry: Registry<ReactNode>,
  field: Field,
  value: FieldValue | undefined,
  common: CommonInputProps,
  onChange: (value: FieldValue | undefined) => void,
  references: ReferenceSupport,
  formatting?: FieldFormatting,
  placeholder?: string,
  numberFrame?: NumberFrame,
  /** How far a number's stepper buttons move (RFC 0013 item 17): a form item's, so absent everywhere else. */
  increment?: number,
): ReactNode {
  switch (field.type) {
    case "text": {
      const { Input } = registry.fields.text;
      return <Input {...common} {...(placeholder !== undefined ? { placeholder } : {})} field={field} value={asString(value)} onChange={onChange} />;
    }
    case "number": {
      const { Input } = registry.fields.number;
      const moves = increment === undefined ? {} : { increment };
      if (!isFormattedNumber(field)) return <Input {...common} {...moves} field={field} value={asNumber(value)} onChange={onChange} />;
      return <NumberEntry key={field.id} registry={registry} field={field} value={asString(value) ?? asNumber(value)} common={common} onChange={onChange} locale={formatting?.locale} frame={numberFrame} {...moves} />;
    }
    case "boolean": {
      const { Input } = registry.fields.boolean;
      return <Input {...common} field={field} value={asBoolean(value)} onChange={onChange} />;
    }
    case "select": {
      const { Input } = registry.fields.select;
      return <Input {...common} field={field} value={asString(value)} onChange={onChange} />;
    }
    case "date": {
      const { Input } = registry.fields.date;
      return <Input {...common} field={field} value={asString(value)} onChange={onChange} />;
    }
    case "time": {
      // RFC 0008 item 14 (card 47d): a stored "HH:MM" is the input's value verbatim.
      const { Input } = registry.fields.time;
      return <Input {...common} field={field} value={asString(value)} onChange={onChange} />;
    }
    case "tags": {
      // RFC 0008 item 15 (card 47d): a stored tag list is the input's value verbatim.
      const { Input } = registry.fields.tags;
      return <Input {...common} field={field} value={asTags(value)} onChange={onChange} />;
    }
    case "datetime": {
      if (!registry.fields.datetime) return missingDatetime(registry, field);
      const { Input } = registry.fields.datetime;
      // RFC 0007: the picker shows the local wall time in the viewer's zone; onChange stores the instant back.
      const stored = asString(value);
      const zone = formatting?.timeZone ?? environmentTimeZone();
      const local = stored !== undefined && isIsoDatetime(stored) ? instantToLocal(stored, zone) : "";
      // RFC 0010 item 12: the limits as local wall time in the same zone; an unparseable limit is left out.
      const minLocal = field.min !== undefined && isIsoDatetime(field.min) ? instantToLocal(field.min, zone) : undefined;
      const maxLocal = field.max !== undefined && isIsoDatetime(field.max) ? instantToLocal(field.max, zone) : undefined;
      return (
        <Input
          {...common}
          {...(minLocal !== undefined ? { minLocal } : {})}
          {...(maxLocal !== undefined ? { maxLocal } : {})}
          field={field}
          value={local}
          onChange={(v) => {
            const localValue = asString(v);
            if (localValue === undefined || localValue === "") return onChange(undefined);
            // A malformed value reaches the Input only from a bad document; pass it through for the validation error.
            if (!LOCAL_DATETIME_PATTERN.test(localValue)) return onChange(localValue);
            onChange(localToInstant(localValue, zone));
          }}
        />
      );
    }
    case "reference": {
      const { Input } = registry.fields.reference;
      const id = asString(value);
      return <Input {...common} {...references.input(field, id)} field={field} value={id} onChange={onChange} />;
    }
  }
}

/** Renders the field's read-only Display from the registry. */
export function renderDisplay(
  registry: Registry<ReactNode>,
  field: Field,
  value: FieldValue | undefined,
  references: ReferenceSupport,
  formatting?: FieldFormatting,
  diff?: readonly DiffSegment[],
): ReactNode {
  switch (field.type) {
    case "text": {
      const { Display } = registry.fields.text;
      return <Display field={field} value={asString(value)} {...(diff !== undefined ? { diff } : {})} />;
    }
    case "number": {
      const { Display } = registry.fields.number;
      const number = asNumber(value);
      const text = number !== undefined && field.format !== undefined ? formatNumberValue(number, field.format, formatting?.locale) : undefined;
      return <Display field={field} value={number} {...(text !== undefined ? { text } : {})} />;
    }
    case "boolean": {
      const { Display } = registry.fields.boolean;
      return <Display field={field} value={asBoolean(value)} />;
    }
    case "select": {
      const { Display } = registry.fields.select;
      return <Display field={field} value={asString(value)} />;
    }
    case "date": {
      const { Display } = registry.fields.date;
      return <Display field={field} value={asString(value)} />;
    }
    case "datetime": {
      if (!registry.fields.datetime) return missingDatetime(registry, field);
      const { Display } = registry.fields.datetime;
      const stored = asString(value);
      // RFC 0007: the Display gets the formatted text and the stored instant (for a <time dateTime>). A value the document should not have (not an instant) has no formatting: show it raw, the validation error names it.
      const text = stored !== undefined && isIsoDatetime(stored) ? formatDateTime(stored, formatting) : stored;
      return <Display field={field} value={stored} {...(text !== undefined ? { text } : {})} />;
    }
    case "reference": {
      const { Display } = registry.fields.reference;
      const id = asString(value);
      // An empty reference has no record to look up: show nothing.
      return <Display {...(id === undefined || id === "" ? { label: "", status: "found" as const } : references.display(field, id))} field={field} value={id} />;
    }
    case "time": {
      const { Display } = registry.fields.time;
      return <Display field={field} value={asString(value)} />;
    }
    case "tags": {
      const { Display } = registry.fields.tags;
      return <Display field={field} value={asTags(value) ?? []} />;
    }
  }
}
