import { validateDocument } from "@yadad/core";
import type { Condition, Document, Field, FieldValue, Registry, Scalar } from "@yadad/core";
import type { CSSProperties, ReactNode } from "react";
import { describeComparisonValue } from "./conditions.js";
import { renderInput } from "./inputs.js";

/** Toolbar layout shared by the editors; hosts can change the gap with --yadad-toolbar-gap. */
export const toolbarStyle: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "end", gap: "var(--yadad-toolbar-gap, 0.5rem)", marginBlockEnd: "var(--yadad-toolbar-gap, 0.5rem)" };

/** A labelled input for an editor property, drawn with the registry's own field components. */
export function propertyInput(registry: Registry<ReactNode>, inputId: string, field: Field, value: FieldValue | undefined, onChange: (value: FieldValue | undefined) => void): ReactNode {
  const { FieldFrame } = registry.layout;
  return (
    <FieldFrame key={inputId} inputId={inputId} errorId={`${inputId}-errors`} label={field.label} required={field.required === true} errors={[]}>
      {renderInput(registry, field, value, { inputId, invalid: false }, onChange)}
    </FieldFrame>
  );
}

/** A choice list over labelled options; the first option is selected when the value is unset. */
export function choiceField(id: string, label: string, choices: readonly string[]): Field {
  return { id, type: "select", label, options: { source: "static", values: [...choices] } };
}

/** What a picker calls an item: its label, with the id behind it when another item has the same label. The choice is found again by this text, so it has to be unique. */
export function pickLabel(item: { readonly id: string; readonly label: string }, among: readonly { readonly id: string; readonly label: string }[]): string {
  return among.some((other) => other.id !== item.id && other.label === item.label) ? `${item.label} (${item.id})` : item.label;
}

/** A document-style id from a title: lowercase letters, digits and underscores, unique among `used`. */
export function idFromTitle(title: string, used: Iterable<string>, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = /^[a-z]/.test(slug) ? slug : slug === "" ? fallback : `${fallback}_${slug}`;
  const taken = new Set(used);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

export const asText = (v: FieldValue | undefined): string => (typeof v === "string" ? v : "");

const OP_WORDS = { eq: "is", neq: "is not", gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most" } as const;

/** A condition in plain words, using field labels, e.g. "How did it feel? is Hard". */
export function describeCondition(condition: Condition, label: (fieldId: string) => string, factLabel: (factId: string) => string = (id) => id, paramName: (id: string) => string = (id) => id): string {
  const show = (v: Scalar) => (typeof v === "boolean" ? (v ? "yes" : "no") : String(v));
  switch (condition.op) {
    case "and":
    case "or":
      return condition.conditions.length === 0 ? (condition.op === "and" ? "always" : "never") : condition.conditions.map((c) => describeCondition(c, label, factLabel, paramName)).join(` ${condition.op} `);
    case "not":
      return `not (${describeCondition(condition.condition, label, factLabel, paramName)})`;
    case "in":
      return `${label(condition.field)} is one of ${condition.values.map(show).join(", ")}`;
    case "contains":
      return typeof condition.value === "string" ? `${label(condition.field)} contains "${condition.value}"` : `${label(condition.field)} contains ${describeComparisonValue(condition.value, paramName)}`;
    case "empty":
      return `${label(condition.field)} is empty`;
    case "notEmpty":
      return `${label(condition.field)} is filled in`;
    case "viewerIn":
      return `the viewer's ${factLabel(condition.fact)} is one of ${condition.values.map(show).join(", ")}`;
    case "fieldEqFact": // // RFC 0008/9: card 47b — full builder UI in 47g
      return `${label(condition.field)} equals the viewer's ${factLabel(condition.fact)}`;
    default:
      return `${label(condition.field)} ${OP_WORDS[condition.op]} ${describeComparisonValue(condition.value, paramName)}`;
  }
}

/** Validation warnings for the document being edited (valid, but probably unintended), as a short list. */
export function warningList(doc: Document): ReactNode {
  const warnings = validateDocument(doc).warnings;
  if (warnings.length === 0) return null;
  return (
    <ul data-yadad-editor-warnings="" role="status">
      {warnings.map((w) => (
        <li key={`${w.path} ${w.code}`}>
          {w.message} {w.hint}
        </li>
      ))}
    </ul>
  );
}
