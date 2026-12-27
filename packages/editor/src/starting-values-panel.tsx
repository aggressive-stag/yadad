// RFC 0013 item 3: what a new record of this form starts with. A field may have a starting value whether or
// not it is on the form; one that is not is saved with the record all the same.

import { PERIOD_UNITS, isParamRef, isPeriodStart, isRelativeDate, isRelativeInstant } from "@yadad/core";
import type { EntityDocument, Field, FieldValue, FormView, InitialValue, PeriodUnit, Registry, TableView } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import { describeComparisonValue, paramsFor } from "./conditions.js";
import { instantFromPanel, panelFromInstant } from "./field-options.js";
import type { EditorResult } from "./save-result.js";
import { asText, choiceField, pickLabel, propertyInput, toolbarStyle } from "./ui.js";
import { setStartFrom, setStartingValue } from "./views.js";

const KINDS = { fixed: "A fixed value", today: "Days from today", now: "Hours from now", period: "The start of a period", param: "A param" } as const;
type Kind = keyof typeof KINDS;

const UNIT_WORDS: Readonly<Record<PeriodUnit, string>> = { day: "Day", week: "Week (from Monday)", month: "Month", year: "Year" };

/** What kinds of starting value a field can take in this form. */
function kindsFor(field: Field, view: FormView | undefined): readonly Kind[] {
  return [
    "fixed",
    ...(field.type === "date" ? (["today", "period"] as const) : field.type === "datetime" ? (["now", "period"] as const) : []),
    ...(paramsFor(field, view?.params).length > 0 ? (["param"] as const) : []),
  ];
}

/** A starting value in words. */
export function describeStartingValue(value: InitialValue, paramName: (id: string) => string = (id) => id): string {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object" && !(isParamRef(value) || isRelativeDate(value) || isRelativeInstant(value) || isPeriodStart(value))) return "…";
  return describeComparisonValue(value as Exclude<InitialValue, readonly string[]>, paramName);
}

/** The value a kind opens with, before anything is entered. */
function startOf(next: Kind, of: Field, params: FormView["params"]): InitialValue | undefined {
  if (next === "today") return { daysFromToday: 0 };
  if (next === "now") return { hoursFromNow: 0 };
  if (next === "period") return { startOf: "week" };
  if (next === "param") {
    const first = paramsFor(of, params)[0];
    return first && { param: first.id };
  }
  return of.type === "boolean" ? true : undefined;
}

interface ValueControls {
  readonly of: Field;
  readonly kind: Kind;
  readonly value: InitialValue | undefined;
  readonly setValue: (value: InitialValue | undefined) => void;
  /** What a tags field has been typed as. */
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly params: FormView["params"];
  readonly input: (of: Field, shown: FieldValue | undefined, set: (v: FieldValue | undefined) => void, suffix?: string) => ReactNode;
  /** What the controls are labelled after. */
  readonly name: string;
}

/** The controls that enter one value of a kind. */
function valueControls({ of, kind, value, setValue, text, setText, params: declared, input, name }: ValueControls): ReactNode {
  const whole = (v: FieldValue | undefined): number => (typeof v === "number" && Number.isInteger(v) ? v : 0);
  if (kind === "today" || kind === "now") {
    const amount = isRelativeDate(value) ? value.daysFromToday : isRelativeInstant(value) ? value.hoursFromNow : 0;
    return input({ id: "starting_amount", type: "number", label: `${name}, ${kind === "today" ? "days from today" : "hours from now"}`, step: 1 }, amount, (v) =>
      setValue(kind === "today" ? { daysFromToday: whole(v) } : { hoursFromNow: whole(v) }),
    );
  }
  if (kind === "period") {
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
  if (kind === "param") {
    const params = paramsFor(of, declared).map((p) => ({ id: p.id, label: p.label }));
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
}

const NO_DEFAULT = "No default";

/** How an action input's default is being entered. */
export interface DefaultDraft {
  readonly kind: Kind | "none";
  readonly value?: InitialValue | undefined;
}

export function defaultDraft(value: InitialValue | undefined): DefaultDraft {
  if (value === undefined) return { kind: "none" };
  return { kind: isRelativeDate(value) ? "today" : isRelativeInstant(value) ? "now" : isPeriodStart(value) ? "period" : "fixed", value };
}

/** The default of one action input (RFC 0013 item 3): none, a fixed value, or a relative one. No params. */
export function ActionDefaultControls({ field, draft, onChange, registry, base }: { readonly field: Field; readonly draft: DefaultDraft; readonly onChange: (draft: DefaultDraft) => void; readonly registry: Registry<ReactNode>; readonly base: string }): ReactNode {
  const kinds = kindsFor(field, undefined);
  const input = (of: Field, shown: FieldValue | undefined, set: (v: FieldValue | undefined) => void, suffix = "value"): ReactNode => propertyInput(registry, `${base}-default-${suffix}`, of, shown, set);
  return (
    <>
      {input(choiceField("default_kind", "Opens with", [NO_DEFAULT, ...kinds.map((k) => KINDS[k])]), draft.kind === "none" ? NO_DEFAULT : KINDS[draft.kind], (v) => {
        const kind = kinds.find((k) => KINDS[k] === v);
        onChange(kind === undefined ? { kind: "none" } : { kind, value: startOf(kind, field, undefined) });
      }, "kind")}
      {draft.kind !== "none" && valueControls({ of: field, kind: draft.kind, value: draft.value, setValue: (value) => onChange({ kind: draft.kind, value }), text: "", setText: () => {}, params: undefined, input, name: "Default" })}
    </>
  );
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

  const reset = (next: Kind, of: Field | undefined): void => {
    setKind(next);
    setValue(of && startOf(next, of, view.params));
    setText("");
  };

  const input = (of: Field, shown: FieldValue | undefined, set: (v: FieldValue | undefined) => void, suffix = "value"): ReactNode => propertyInput(registry, `${id}-${suffix}`, of, shown, set);
  const valueInput = (of: Field): ReactNode => valueControls({ of, kind: shownKind, value, setValue, text, setText, params: view.params, input, name: field ? `${field.label} starting value` : "" });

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

export interface StartFromPanelProps {
  readonly view: FormView;
  readonly entity: EntityDocument;
  /** The set's table views, to pick from and check against. Without them the view is named by id. */
  readonly tables?: readonly TableView[] | undefined;
  readonly registry: Registry<ReactNode>;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
  readonly base: string;
}

/** Which table view's first record a new record copies from, and which fields (RFC 0013 item 3). */
export function StartFromPanel({ view, entity, tables, registry, run, announce, base }: StartFromPanelProps): ReactNode {
  const { Section, Button } = registry.layout;
  const id = `${base}-start-from`;
  const from = view.startFrom;
  const choices = (tables ?? []).filter((t) => t.entity === entity.id).map((t) => t.id);
  const shown = view.sections.flatMap((s) => (s.items ?? []).map((i) => i.field));
  const copyable = entity.fields.filter((f) => f.readOnly !== true && shown.includes(f.id));
  const [picked, setPicked] = useState<string>();
  const table = picked ?? from?.view;
  const fields = from?.fields ?? [];
  const nameOf = (fieldId: string) => entity.fields.find((f) => f.id === fieldId)?.label ?? fieldId;
  const set = (next: { view: string; fields: readonly string[] } | undefined, said: string) => run(setStartFrom(view, entity, next, tables), () => announce(said));
  const input = (of: Field, value: FieldValue | undefined, onChange: (v: FieldValue | undefined) => void, suffix: string): ReactNode => propertyInput(registry, `${id}-${suffix}`, of, value, onChange);
  return (
    <Section id={id} title="Start from the last record">
      <p>A new record copies these fields from the first record of a table view, under its filter and sort.</p>
      {from === undefined ? <p>Off.</p> : <p>Copies {from.fields.map(nameOf).join(", ")} from {from.view}.</p>}
      <div data-yadad-editor-toolbar="" style={toolbarStyle}>
        {choices.length > 0
          ? input(choiceField("start_view", "Table view", ["Choose a view", ...choices]), table ?? "Choose a view", (v) => {
              const next = choices.find((c) => c === v);
              setPicked(next);
              if (next && from) set({ view: next, fields }, `Copying from ${next}.`);
            }, "view")
          : input({ id: "start_view", type: "text", label: "Table view id" }, table ?? "", (v) => setPicked(asText(v)), "view")}
        {copyable.map((field) =>
          input({ id: `start_${field.id}`, type: "boolean", label: `Copy ${field.label}` }, fields.includes(field.id), (v) => {
            if (!table) return announce("Choose a table view first.");
            const next = v === true ? [...fields, field.id] : fields.filter((f) => f !== field.id);
            set(next.length === 0 ? undefined : { view: table, fields: next }, next.length === 0 ? "Nothing is copied now." : `Copying ${next.map(nameOf).join(", ")}.`);
          }, `field-${field.id}`),
        )}
        {from !== undefined && <Button label="Stop copying" type="button" variant="secondary" disabled={false} onPress={() => set(undefined, "Nothing is copied now.")} />}
      </div>
    </Section>
  );
}
