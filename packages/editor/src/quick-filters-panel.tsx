import { isParamRef, optionLabel, optionValue } from "@yadad/core";
import type { EntityDocument, Field, FieldValue, ParamRef, QuickFilter, QuickFilterDefault, QuickFilterRange, Registry, TableView } from "@yadad/core";
import { useState } from "react";
import type { ReactNode } from "react";
import { instantFromPanel, panelFromInstant } from "./field-options.js";
import { asText, choiceField, pickLabel, propertyInput, toolbarStyle } from "./ui.js";
import { paramsFor } from "./conditions.js";
import { QUICK_FILTER_KINDS, setQuickFilterSettings } from "./views.js";
import type { EditorResult } from "./save-result.js";

// RFC 0013 item 1: a default, or one end of a range, may read a param. The panel shows it as that, keeps it
// when something else in the row is applied, and never turns it into a fixed value by itself.
type End = string | number | ParamRef | undefined;
const fixedEnd = (bound: End): string | number | undefined => (typeof bound === "object" ? undefined : bound);
const FIXED = "A fixed value";

const NO_DEFAULT = "(no default)";
const YES = "Yes";
const NO = "No";

interface QuickFiltersPanelProps {
  readonly view: TableView;
  readonly entity: EntityDocument;
  readonly registry: Registry<ReactNode>;
  readonly run: (result: EditorResult, onOk?: () => void) => boolean;
  readonly announce: (message: string) => void;
  readonly base: string;
}

/** A range end as the panel shows it: datetime ends as a native datetime box value. */
const endForPanel = (field: Field, v: string | number | undefined): FieldValue | undefined => (field.type === "datetime" ? (panelFromInstant(typeof v === "string" ? v : undefined) ?? undefined) : v);
const endFromPanel = (field: Field, v: FieldValue | undefined): string | number | undefined => {
  if (field.type === "number") return typeof v === "number" ? v : undefined;
  if (field.type === "datetime") return instantFromPanel(v);
  return typeof v === "string" && v !== "" ? v : undefined;
};

/**
 * What each quick filter starts with (RFC 0010 items 4 and 5): a label of its
 * own, a placeholder for a text filter, and a first value of the kind the
 * filter takes. The default is the initial state only; viewers clear it like
 * any chip. Each row is edited as a draft and applied as one undoable step.
 */
export function QuickFiltersPanel({ view, entity, registry, run, announce, base }: QuickFiltersPanelProps): ReactNode {
  const { Section } = registry.layout;
  const filters = view.quickFilters ?? [];
  if (filters.length === 0) return null;
  return (
    <Section id={`${base}-quick-filters`} title="Quick filters">
      {filters.map((qf) => {
        const field = entity.fields.find((f) => f.id === qf.field);
        return field ? <QuickFilterRow key={`${qf.field}:${JSON.stringify(qf)}`} qf={qf} field={field} view={view} registry={registry} run={run} announce={announce} base={base} /> : null;
      })}
    </Section>
  );
}

interface QuickFilterRowProps {
  readonly qf: QuickFilter;
  readonly field: Field;
  readonly view: TableView;
  readonly registry: Registry<ReactNode>;
  readonly run: QuickFiltersPanelProps["run"];
  readonly announce: (message: string) => void;
  readonly base: string;
}

function QuickFilterRow({ qf, field, view, registry, run, announce, base }: QuickFilterRowProps): ReactNode {
  const { Button } = registry.layout;
  const [label, setLabel] = useState(qf.label ?? "");
  const [placeholder, setPlaceholder] = useState(qf.placeholder ?? "");
  const [def, setDef] = useState<QuickFilterDefault | undefined>(qf.default);
  const kind = QUICK_FILTER_KINDS[field.type];
  const id = `${base}-qf-${qf.field}`;

  /**
   * The choice between a fixed value and a param for one slot of the default, when a param fits the field (or
   * the slot reads one already). `value` is what the slot holds; a param slot gets no value input.
   */
  const sourceOf = (slotId: string, label: string, value: unknown, set: (next: ParamRef | undefined) => void): ReactNode => {
    const read = isParamRef(value) ? value.param : undefined;
    const offered = paramsFor(field, view.params);
    const ids = [...offered.map((p) => p.id), ...(read !== undefined && !offered.some((p) => p.id === read) ? [read] : [])];
    if (ids.length === 0) return null;
    const words = (pid: string): string => {
      const found = view.params?.find((p) => p.id === pid);
      return `The chosen ${found ? pickLabel(found, view.params!) : pid}`;
    };
    const shown = read === undefined ? FIXED : words(read);
    return propertyInput(registry, `${slotId}-from`, choiceField("default_from", `${label} comes from`, [FIXED, ...ids.map(words)]), shown, (v) => {
      if (v === shown) return;
      const pid = ids.find((x) => words(x) === v);
      set(pid === undefined ? undefined : { param: pid });
    });
  };
  const rangeParams = kind === "range" ? paramsFor(field, view.params) : [];
  // A number, date or datetime range reads a param only in an end; the others may read one as the whole default.
  const wholeSource = kind === "range" ? null : sourceOf(`${id}-default`, `${field.label} default`, def, setDef);

  const defaultInput = (): ReactNode => {
    const dId = `${id}-default`;
    if (kind !== "range" && isParamRef(def)) return null;
    if (kind === "range") {
      const range: QuickFilterRange = typeof def === "object" && def !== null && !Array.isArray(def) ? (def as QuickFilterRange) : {};
      // One end changes; the other is kept exactly as it is, a param included.
      const setEnd = (end: "from" | "to", value: End): void => {
        const next: Record<string, End> = { from: range.from, to: range.to, [end]: value };
        const kept = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
        setDef(Object.keys(kept).length > 0 ? (kept as QuickFilterRange) : undefined);
      };
      return (["from", "to"] as const).map((end) => (
        <span key={end} style={{ display: "contents" }}>
          {(rangeParams.length > 0 || isParamRef(range[end])) && sourceOf(`${dId}-${end}`, `${field.label} default ${end}`, range[end], (next) => setEnd(end, next))}
          {isParamRef(range[end])
            ? null
            : propertyInput(registry, `${dId}-${end}`, { id: `${qf.field}_default_${end}`, type: field.type, label: `${field.label} default ${end}` } as Field, endForPanel(field, fixedEnd(range[end])), (v) => setEnd(end, endFromPanel(field, v)))}
        </span>
      ));
    }
    if (kind === "contains") return propertyInput(registry, dId, { id: `${qf.field}_default`, type: "text", label: `${field.label} default` }, typeof def === "string" ? def : "", (v) => setDef(asText(v) === "" ? undefined : asText(v)));
    if (field.type === "boolean") {
      const shown = def === true ? YES : def === false ? NO : NO_DEFAULT;
      return propertyInput(registry, dId, choiceField(`${qf.field}_default`, `${field.label} default`, [NO_DEFAULT, YES, NO]), shown, (v) => setDef(v === YES ? true : v === NO ? false : undefined));
    }
    if (field.type === "select" && field.options.source === "static") {
      const values = field.options.values;
      const current = values.find((o) => optionValue(o) === def);
      return propertyInput(registry, dId, choiceField(`${qf.field}_default`, `${field.label} default`, [NO_DEFAULT, ...values.map(optionLabel)]), current ? optionLabel(current) : NO_DEFAULT, (v) => {
        const picked = values.find((o) => optionLabel(o) === v);
        setDef(picked === undefined ? undefined : optionValue(picked));
      });
    }
    if (field.type === "reference") {
      // RFC 0011 item 3: the default is a record id, typed; a picker over live records is not offered here.
      return propertyInput(registry, dId, { id: `${qf.field}_default`, type: "text", label: `${field.label} default record id` }, typeof def === "string" ? def : "", (v) => setDef(asText(v).trim() === "" ? undefined : asText(v).trim()));
    }
    return null;
  };

  const settings = { label, placeholder: kind === "contains" ? placeholder : "", default: def };
  const dirty = JSON.stringify([qf.label ?? "", qf.placeholder ?? "", qf.default ?? null]) !== JSON.stringify([label.trim(), settings.placeholder.trim(), def ?? null]);
  return (
    <div data-yadad-quick-filter-row={qf.field} data-yadad-editor-toolbar="" style={toolbarStyle}>
      {propertyInput(registry, `${id}-label`, { id: `${qf.field}_label`, type: "text", label: `${field.label} filter label` }, label, (v) => setLabel(asText(v)))}
      {kind === "contains" && propertyInput(registry, `${id}-placeholder`, { id: `${qf.field}_placeholder`, type: "text", label: `${field.label} filter placeholder` }, placeholder, (v) => setPlaceholder(asText(v)))}
      {wholeSource}
      {defaultInput()}
      <Button
        label={`Apply ${field.label} filter details`}
        type="button"
        variant="secondary"
        disabled={!dirty}
        onPress={() => run(setQuickFilterSettings(view, qf.field, settings, field.type), () => announce(`${field.label} filter: details applied.`))}
      />
    </div>
  );
}
