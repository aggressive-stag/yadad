// RFC 0013 item 3: what a new record of this form starts with. A field may have a starting value whether or
// not it is on the form; one that is not is saved with the record all the same.

import { PERIOD_UNITS, isParamRef, isPeriodStart, isRelativeDate, isRelativeInstant } from "@yadad/core";
import type { EntityDocument, Field, FieldValue, FormView, InitialValue, PeriodUnit, Registry } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import { describeComparisonValue, paramsFor } from "./conditions.js";
import { instantFromPanel, panelFromInstant } from "./field-options.js";
import type { EditorResult } from "./save-result.js";
import { asText, choiceField, pickLabel, propertyInput, toolbarStyle } from "./ui.js";
import { setStartingValue } from "./views.js";

const KINDS = { fixed: "A fixed value", today: "Days from today", now: "Hours from now", period: "The start of a period", param: "A param" } as const;
type Kind = keyof typeof KINDS;

const UNIT_WORDS: Readonly<Record<PeriodUnit, string>> = { day: "Day", week: "Week (from Monday)", month: "Month", year: "Year" };

/** What kinds of starting value a field can take in this form. */
function kindsFor(field: Field, view: FormView): readonly Kind[] {
  return [
    "fixed",
    ...(field.type === "date" ? (["today", "period"] as const) : field.type === "datetime" ? (["now", "period"] as const) : []),
    ...(paramsFor(field, view.params).length > 0 ? (["param"] as const) : []),
  ];
}

/** A starting value in words. */
export function describeStartingValue(value: InitialValue, paramName: (id: string) => string = (id) => id): string {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object" && !(isParamRef(value) || isRelativeDate(value) || isRelativeInstant(value) || isPeriodStart(value))) return "…";
  return describeComparisonValue(value as Exclude<InitialValue, readonly string[]>, paramName);
}

export interface StartingValuesPanelProps {
  readonly view: FormView;
  readonly entity: EntityDocument;
  readonly registry: Registry<ReactNode>;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
  readonly base: string;
}

/** Lists, sets and removes a form's starting values. */
export function StartingValuesPanel({ view, entity, registry, run, announce, base }: StartingValuesPanelProps): ReactNode {
  const { Section, Button } = registry.layout;
  const id = `${base}-starting`;
  const fields = entity.fields.filter((f) => f.readOnly !== true);
  const items = fields.map((f) => ({ id: f.id, label: f.label }));
  const nameOf = (fieldId: string) => entity.fields.find((f) => f.id === fieldId)?.label ?? fieldId;
  const paramName = (paramId: string) => view.params?.find((p) => p.id === paramId)?.label ?? paramId;

  const [fieldId, setFieldId] = useState<string>();
  const [kind, setKind] = useState<Kind>("fixed");
  const [value, setValue] = useState<InitialValue>();
  const [text, setText] = useState("");
  const field = fields.find((f) => f.id === fieldId);
  const kinds = field ? kindsFor(field, view) : [];
  const shownKind = kinds.includes(kind) ? kind : "fixed";

  const startOf = (next: Kind, of: Field): InitialValue | undefined => {
    if (next === "today") return { daysFromToday: 0 };
    if (next === "now") return { hoursFromNow: 0 };
    if (next === "period") return { startOf: "week" };
    if (next === "param") {
      const first = paramsFor(of, view.params)[0];
      return first && { param: first.id };
    }
    return of.type === "boolean" ? true : undefined;
  };
  const reset = (next: Kind, of: Field | undefined): void => {
    setKind(next);
    setValue(of && startOf(next, of));
    setText("");
  };

  const whole = (v: FieldValue | undefined): number => (typeof v === "number" && Number.isInteger(v) ? v : 0);
  const input = (of: Field, shown: FieldValue | undefined, set: (v: FieldValue | undefined) => void, suffix = "value"): ReactNode => propertyInput(registry, `${id}-${suffix}`, of, shown, set);
  const name = field ? `${field.label} starting value` : "";
  const valueInput = (of: Field): ReactNode => {
    if (shownKind === "today" || shownKind === "now") {
      const amount = isRelativeDate(value) ? value.daysFromToday : isRelativeInstant(value) ? value.hoursFromNow : 0;
      return input({ id: "starting_amount", type: "number", label: `${name}, ${shownKind === "today" ? "days from today" : "hours from now"}`, step: 1 }, amount, (v) =>
        setValue(shownKind === "today" ? { daysFromToday: whole(v) } : { hoursFromNow: whole(v) }),
      );
    }
    if (shownKind === "period") {
      const period = isPeriodStart(value) ? value : { startOf: "week" as const };
      return (
        <>
          {input(choiceField("starting_unit", `${name}, start of`, PERIOD_UNITS.map((u) => UNIT_WORDS[u])), UNIT_WORDS[period.startOf], (v) => {
            const unit = PERIOD_UNITS.find((u) => UNIT_WORDS[u] === v);
            if (unit) setValue({ ...period, startOf: unit });
          }, "unit")}
          {input({ id: "starting_offset", type: "number", label: `${name}, periods from this one`, step: 1 }, period.offset ?? 0, (v) => setValue({ ...period, offset: whole(v) }))}
        </>
      );
    }
    if (shownKind === "param") {
      const params = paramsFor(of, view.params).map((p) => ({ id: p.id, label: p.label }));
      const chosen = isParamRef(value) ? params.find((p) => p.id === value.param) : undefined;
      return input(choiceField("starting_param", `${name}, param`, params.map((p) => pickLabel(p, params))), chosen && pickLabel(chosen, params), (v) => {
        const picked = params.find((p) => pickLabel(p, params) === v);
        if (picked) setValue({ param: picked.id });
      });
    }
    const label = name;
    switch (of.type) {
      case "boolean":
        return input(choiceField("starting_value", label, ["Yes", "No"]), value === false ? "No" : "Yes", (v) => setValue(v === "Yes"));
      case "tags":
        return input({ id: "starting_value", type: "text", label: `${label}, separated by commas` }, text, (v) => {
          setText(asText(v));
          setValue(asText(v).split(",").map((t) => t.trim()).filter((t) => t !== ""));
        });
      case "reference":
        return input({ id: "starting_value", type: "text", label: `${label} record id` }, typeof value === "string" ? value : "", (v) => setValue(asText(v)));
      case "datetime":
        return input({ id: "starting_value", type: "datetime", label }, panelFromInstant(typeof value === "string" ? value : undefined) ?? undefined, (v) => setValue(instantFromPanel(v)));
      default: {
        const { required: _required, readOnly: _readOnly, ...plain } = of;
        return input({ ...plain, label } as Field, typeof value === "string" || typeof value === "number" ? value : undefined, (v) => setValue(typeof v === "string" || typeof v === "number" ? v : undefined));
      }
    }
  };

  const unfinished = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  return (
    <Section id={id} title="Starting values">
      <p>What a new record starts with. A field that is not on the form is saved with the record.</p>
      {(view.initial ?? []).length === 0 ? <p>None yet.</p> : null}
      {(view.initial ?? []).map((entry) => (
        <div key={entry.field} data-yadad-starting-row={entry.field} data-yadad-editor-toolbar="" style={toolbarStyle}>
          <p>
            {nameOf(entry.field)}: {describeStartingValue(entry.value, paramName)}
          </p>
          <Button label={`Remove starting value for ${nameOf(entry.field)}`} type="button" variant="secondary" disabled={false} onPress={() => run(setStartingValue(view, entity, entry.field, undefined), () => announce(`Starting value for ${nameOf(entry.field)} removed.`))} />
        </div>
      ))}
      <div data-yadad-starting-new="" data-yadad-editor-toolbar="" style={toolbarStyle}>
        {input(choiceField("starting_field", "Starting value for", ["Choose a field", ...items.map((i) => pickLabel(i, items))]), field ? pickLabel({ id: field.id, label: field.label }, items) : "Choose a field", (v) => {
          const picked = fields.find((f) => pickLabel({ id: f.id, label: f.label }, items) === v);
          setFieldId(picked?.id);
          reset("fixed", picked);
        }, "field")}
        {field && kinds.length > 1 && input(choiceField("starting_kind", "Starts with", kinds.map((k) => KINDS[k])), KINDS[shownKind], (v) => reset(kinds.find((k) => KINDS[k] === v) ?? "fixed", field), "kind")}
        {field && valueInput(field)}
        {field && (
          <Button
            label="Set starting value"
            type="button"
            variant="secondary"
            disabled={unfinished}
            onPress={() =>
              value !== undefined &&
              run(setStartingValue(view, entity, field.id, value), () => {
                announce(`Starting value for ${field.label} set.`);
                setFieldId(undefined);
                reset("fixed", undefined);
              })
            }
          />
        )}
      </div>
    </Section>
  );
}
