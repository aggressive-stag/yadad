import type { DataAdapter, EntityDocument, Field, FieldValue, ReferenceField } from "@yadad/core";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { useReferences } from "./references.js";

/** One chip of a drill heading: the target field a binding points at, and the value it took from the clicked row. */
export interface HeadingChip {
  readonly label: string;
  /** The value as text, used when the bound source field is not a reference. */
  readonly value?: string;
  /** Set when the bound source field is a reference: the heading names the referenced record by its label, the way a cell does. */
  readonly reference?: { readonly field: ReferenceField; readonly id: string };
}

/** A drill heading: the target view's title and one chip per binding. */
export interface DrillHeading {
  readonly title: string;
  readonly chips: readonly HeadingChip[];
}

/**
 * Builds a heading chip. A binding whose source field is a reference carries the referenced
 * record, so the heading can name it by its label like a cell does; any other binding carries
 * its value as text.
 */
export function headingChip(source: Field | undefined, label: string, value: FieldValue, text: string): HeadingChip {
  return source !== undefined && source.type === "reference" && typeof value === "string" && value !== ""
    ? { label, reference: { field: source, id: value } }
    : { label, value: text };
}

/**
 * Renders a drill heading. A reference chip is resolved through the same label rule a cell
 * uses (the target's display field, else its first text field, else the record id; "Unknown"
 * when the record is gone), so the heading names the referenced record by its label, not its
 * raw id. While the label loads the chip shows the id, exactly as a reference cell does.
 */
export function DrillHeadingView({ heading, adapter, entities, reloadKey }: { heading: DrillHeading; adapter: DataAdapter | undefined; entities: ReadonlyMap<string, EntityDocument> | undefined; reloadKey?: unknown }): ReactNode {
  const wants = useMemo(() => heading.chips.flatMap((c) => (c.reference === undefined ? [] : [c.reference])), [heading]);
  const references = useReferences(adapter, entities, [], wants, reloadKey);
  const chips = heading.chips.map((c) => `${c.label} = ${c.reference === undefined ? c.value ?? "" : references.display(c.reference.field, c.reference.id).label}`);
  return `${heading.title}: ${chips.join(", ")}`;
}