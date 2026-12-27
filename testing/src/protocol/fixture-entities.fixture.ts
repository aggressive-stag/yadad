// The entities the suite's own tests run against: every field type the suite uses, a parent, and three actions.
import type { EntityDocument } from "@yadad/core";

export const owner: EntityDocument = {
  kind: "entity", specVersion: 10, id: "owner", revision: 1,
  fields: [{ id: "name", type: "text", label: "Name", required: true }],
};

export const item: EntityDocument = {
  kind: "entity", specVersion: 10, id: "item", revision: 3,
  fields: [
    { id: "note", type: "text", label: "Note" },
    { id: "title", type: "text", label: "Title", required: true },
    { id: "qty", type: "number", label: "Quantity", min: 0 },
    { id: "done", type: "boolean", label: "Done" },
    { id: "kind", type: "select", label: "Kind", required: true, options: { source: "static", values: ["open", "closed", "blocked"] } },
    { id: "due", type: "date", label: "Due" },
    { id: "at", type: "datetime", label: "At" },
    { id: "labels", type: "tags", label: "Labels" },
    { id: "owner", type: "reference", label: "Owner", entity: "owner", display: "name", required: true },
  ],
  actions: [
    { id: "archive", label: "Archive" },
    { id: "annotate", label: "Annotate", input: [{ id: "reason", type: "text", label: "Reason", required: true }] },
    { id: "copy", label: "Copy" },
  ],
};

/** A catalogue whose names are unique, whose records are never deleted, with a value the server derives. */
export const folder: EntityDocument = {
  kind: "entity", specVersion: 10, id: "folder", revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name", required: true },
    { id: "colour", type: "text", label: "Colour" },
    { id: "swatch", type: "text", label: "Swatch", readOnly: true },
  ],
};

/** A computed entity: the server makes its records, and every field is read-only. */
export const summary: EntityDocument = {
  kind: "entity", specVersion: 10, id: "summary", revision: 1,
  fields: item.fields.flatMap((f) => (f.type === "reference" ? [] : [{ ...f, readOnly: true }])),
};

/** Fields a server may be unable to hold empty. */
export const chore: EntityDocument = {
  kind: "entity", specVersion: 10, id: "chore", revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title", required: true },
    { id: "note", type: "text", label: "Note" },
    { id: "done", type: "boolean", label: "Done" },
    { id: "flag", type: "select", label: "Flag", options: { source: "static", values: ["none", "low", "high"] } },
  ],
};
