// RFC 0013 item 1: the params a view declares. A param's id and type are fixed once added (conditions and
// other views pass it by id); its label and what happens without a value can be changed.

import { PARAMS_MAX, PARAM_LABEL_MAX, isRelativeDate, isRelativeInstant } from "@yadad/core";
import type { Field, FieldValue, ParamDeclaration, Registry } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import { instantFromPanel, panelFromInstant } from "./field-options.js";
import { asText, choiceField, idFromTitle, propertyInput, toolbarStyle } from "./ui.js";
import type { EditorResult } from "./save-result.js";
import { setViewParams } from "./views.js";
import type { ParamsView } from "./views.js";

export interface ParamsPanelProps {
  readonly view: ParamsView;
  /** Entity ids a `reference` param may point at. */
  readonly entityIds: readonly string[];
  readonly registry: Registry<ReactNode>;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
  readonly base: string;
  /** Why a param cannot be removed, when something outside the view document still needs it. */
  readonly keeps?: (param: ParamDeclaration) => string | undefined;
}

const TYPE_WORDS = { text: "Text", number: "Number", boolean: "Yes or no", date: "Date", datetime: "Date and time", reference: "A record" } as const;
type ParamType = keyof typeof TYPE_WORDS;

const STATE_WORDS = { required: "Required: nothing is shown without it", default: "Has a default", optional: "Optional: left out when unset" } as const;
type ParamState = keyof typeof STATE_WORDS;

const DEFAULT_WORDS = { fixed: "A fixed value", relative: "Relative to now" } as const;

const stateOf = (p: ParamDeclaration): ParamState => (p.default !== undefined ? "default" : p.optional === true ? "optional" : "required");

/** What a new default of this type starts as. */
const startDefault = (type: ParamType): ParamDeclaration["default"] => {
  switch (type) {
    case "date":
      return { daysFromToday: 0 };
    case "datetime":
      return { hoursFromNow: 0 };
    case "boolean":
      return false;
    case "number":
      return 0;
    default:
      return undefined;
  }
};

/** Lists, adds, changes and removes a view's params. */
export function ParamsPanel({ view, entityIds, registry, run, announce, base, keeps }: ParamsPanelProps): ReactNode {
  const { Section, Button } = registry.layout;
  const params = view.params ?? [];
  const [adding, setAdding] = useState(false);
  return (
    <Section id={`${base}-params`} title="Params">
      <p>Values the app chooses while it runs, such as a day or a search text. Filters read them.</p>
      {params.length === 0 ? <p>None yet.</p> : null}
      {params.map((p) => (
        <ParamRow key={JSON.stringify(p)} param={p} view={view} registry={registry} run={run} announce={announce} base={base} keeps={keeps} />
      ))}
      {adding ? (
        <NewParam view={view} entityIds={entityIds} registry={registry} run={run} announce={announce} base={base} onDone={() => setAdding(false)} />
      ) : (
        <Button label="Add param" type="button" variant="secondary" disabled={params.length >= PARAMS_MAX} onPress={() => setAdding(true)} />
      )}
    </Section>
  );
}

interface RowProps {
  readonly param: ParamDeclaration;
  readonly view: ParamsView;
  readonly registry: Registry<ReactNode>;
  readonly run: ParamsPanelProps["run"];
  readonly announce: (message: string) => void;
  readonly base: string;
  readonly keeps: ParamsPanelProps["keeps"];
}

/** The declaration with this label and state; undefined while "has a default" has no default yet. */
function declared(param: ParamDeclaration, label: string, state: ParamState, value: ParamDeclaration["default"]): ParamDeclaration | undefined {
  if (label.trim() === "" || (state === "default" && value === undefined)) return undefined;
  const { default: _default, optional: _optional, label: _label, ...rest } = param;
  return { ...rest, label: label.trim(), ...(state === "default" ? { default: value } : state === "optional" ? { optional: true } : {}) } as ParamDeclaration;
}

function ParamRow({ param, view, registry, run, announce, base, keeps }: RowProps): ReactNode {
  const { Button } = registry.layout;
  const [label, setLabel] = useState(param.label);
  const [state, setState] = useState<ParamState>(stateOf(param));
  const [value, setValue] = useState<ParamDeclaration["default"]>(param.default);
  const id = `${base}-param-${param.id}`;
  const next = declared(param, label, state, value);
  const others = view.params ?? [];
  const dirty = next !== undefined && JSON.stringify(next) !== JSON.stringify(declared(param, param.label, stateOf(param), param.default));
  const kept = keeps?.(param);
  return (
    <div data-yadad-param-row={param.id} data-yadad-editor-toolbar="" style={toolbarStyle}>
      <p>
        {param.id}: {TYPE_WORDS[param.type].toLowerCase()}
        {param.type === "reference" ? ` of ${param.entity}` : ""}
      </p>
      {propertyInput(registry, `${id}-label`, { id: `${param.id}_label`, type: "text", label: `${param.label} label` }, label, (v) => setLabel(asText(v)))}
      {propertyInput(registry, `${id}-state`, choiceField(`${param.id}_state`, `${param.label} without a value`, Object.values(STATE_WORDS)), STATE_WORDS[state], (v) => {
        const picked = (Object.keys(STATE_WORDS) as ParamState[]).find((k) => STATE_WORDS[k] === v);
        if (!picked || picked === state) return;
        setState(picked);
        if (picked === "default" && value === undefined) setValue(startDefault(param.type));
      })}
      {state === "default" && <DefaultInput id={id} param={param} value={value} registry={registry} onChange={setValue} />}
      <Button
        label={`Apply ${param.label} param`}
        type="button"
        variant="secondary"
        disabled={!dirty}
        onPress={() => next && run(setViewParams(view, others.map((p) => (p.id === param.id ? next : p))), () => announce(`Param ${next.label}: applied.`))}
      />
      <Button
        label={`Remove ${param.label} param`}
        type="button"
        variant="secondary"
        disabled={kept !== undefined}
        onPress={() => run(setViewParams(view, others.filter((p) => p.id !== param.id)), () => announce(`Param ${param.label} removed.`))}
      />
      {kept !== undefined && <p>{kept}</p>}
    </div>
  );
}

function DefaultInput({ id, param, value, registry, onChange }: { readonly id: string; readonly param: ParamDeclaration; readonly value: ParamDeclaration["default"]; readonly registry: Registry<ReactNode>; readonly onChange: (value: ParamDeclaration["default"]) => void }): ReactNode {
  const name = `${param.label} default`;
  const input = (field: Field, shown: FieldValue | undefined, set: (v: FieldValue | undefined) => void): ReactNode => propertyInput(registry, `${id}-default`, field, shown, set);
  const text = (v: FieldValue | undefined) => onChange(asText(v) === "" ? undefined : asText(v));
  switch (param.type) {
    case "number":
      return input({ id: `${param.id}_default`, type: "number", label: name }, typeof value === "number" ? value : undefined, (v) => onChange(typeof v === "number" ? v : undefined));
    case "boolean":
      return input(choiceField(`${param.id}_default`, name, ["Yes", "No"]), value === true ? "Yes" : "No", (v) => onChange(v === "Yes"));
    case "text":
      return input({ id: `${param.id}_default`, type: "text", label: name }, typeof value === "string" ? value : "", text);
    case "reference":
      return input({ id: `${param.id}_default`, type: "text", label: `${name} record id` }, typeof value === "string" ? value : "", text);
    case "date":
    case "datetime": {
      const relative = value !== undefined && (param.type === "date" ? isRelativeDate(value) : isRelativeInstant(value));
      const unit = param.type === "date" ? "days from today" : "hours from now";
      const amount = isRelativeDateValue(value) ? value.daysFromToday : isRelativeInstantValue(value) ? value.hoursFromNow : undefined;
      return (
        <>
          {propertyInput(registry, `${id}-default-mode`, choiceField(`${param.id}_default_mode`, `${name} is`, Object.values(DEFAULT_WORDS)), relative ? DEFAULT_WORDS.relative : DEFAULT_WORDS.fixed, (v) => {
            if ((v === DEFAULT_WORDS.relative) !== relative) onChange(v === DEFAULT_WORDS.relative ? startDefault(param.type) : undefined);
          })}
          {relative
            ? input({ id: `${param.id}_default`, type: "number", label: `${name}, ${unit}`, step: 1 }, amount, (v) => {
                const n = typeof v === "number" && Number.isInteger(v) ? v : 0;
                onChange(param.type === "date" ? { daysFromToday: n } : { hoursFromNow: n });
              })
            : param.type === "date"
              ? input({ id: `${param.id}_default`, type: "date", label: name }, typeof value === "string" ? value : undefined, text)
              : input({ id: `${param.id}_default`, type: "datetime", label: name }, panelFromInstant(typeof value === "string" ? value : undefined) ?? undefined, (v) => onChange(instantFromPanel(v)))}
        </>
      );
    }
  }
}

const isRelativeDateValue = (v: ParamDeclaration["default"]): v is { readonly daysFromToday: number } => typeof v === "object" && "daysFromToday" in v;
const isRelativeInstantValue = (v: ParamDeclaration["default"]): v is { readonly hoursFromNow: number } => typeof v === "object" && "hoursFromNow" in v;

function NewParam({ view, entityIds, registry, run, announce, base, onDone }: Omit<ParamsPanelProps, "keeps"> & { readonly onDone: () => void }): ReactNode {
  const { Button } = registry.layout;
  const [label, setLabel] = useState("");
  const types = (Object.keys(TYPE_WORDS) as ParamType[]).filter((t) => t !== "reference" || entityIds.length > 0);
  const [type, setType] = useState<ParamType>("text");
  const [entity, setEntity] = useState(entityIds[0]);
  const id = `${base}-param-new`;
  const add = (): void => {
    const params = view.params ?? [];
    const paramId = idFromTitle(label, params.map((p) => p.id), "param");
    const name = label.trim();
    const next = (type === "reference" ? { id: paramId, label: name, type, entity: entity! } : { id: paramId, label: name, type }) as ParamDeclaration;
    run(setViewParams(view, [...params, next]), () => {
      onDone();
      announce(`Param ${name} added.`);
    });
  };
  return (
    <div data-yadad-param-new="" data-yadad-editor-toolbar="" style={toolbarStyle}>
      {propertyInput(registry, `${id}-label`, { id: "param_label", type: "text", label: "New param label" }, label, (v) => setLabel(asText(v).slice(0, PARAM_LABEL_MAX)))}
      {propertyInput(registry, `${id}-type`, choiceField("param_type", "New param type", types.map((t) => TYPE_WORDS[t])), TYPE_WORDS[type], (v) => setType(types.find((t) => TYPE_WORDS[t] === v) ?? "text"))}
      {type === "reference" && propertyInput(registry, `${id}-entity`, choiceField("param_entity", "Record of", entityIds), entity, (v) => setEntity(asText(v)))}
      <Button label="Save new param" type="button" variant="primary" disabled={label.trim() === ""} onPress={add} />
      <Button label="Cancel new param" type="button" variant="secondary" disabled={false} onPress={onDone} />
    </div>
  );
}
