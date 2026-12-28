import type { DocumentError, EntityDocument, Field, ViewDocument } from "@yadad/core";
import { sectionItems, conditionFields, jsonPointer, validateDocument, validateDocuments } from "@yadad/core";
import type { Json, PatchOperation } from "@yadad/runtime";

/** Patch appending a field to an entity. Adding is always safe for existing records. */
export function addField(entity: EntityDocument, field: Field): PatchOperation[] {
  return [{ op: "add", path: "/fields/-", value: field as unknown as Json }];
}

/**
 * Patch replacing a field's definition. Changing its id or type is refused:
 * existing records hold values under that id and type, so those are
 * destructive edits that need an explicit transform.
 */
export function updateField(entity: EntityDocument, field: Field): { ok: true; patch: PatchOperation[] } | { ok: false; error: DocumentError } {
  const i = entity.fields.findIndex((f) => f.id === field.id);
  const current = entity.fields[i];
  if (!current) return { ok: false, error: problem(["fields"], `No field "${field.id}" on "${entity.id}".`, "Add it instead of updating it.") };
  if (current.type !== field.type) {
    return {
      ok: false,
      error: problem(["fields", i, "type"], `Changing "${field.id}" from ${current.type} to ${field.type} would invalidate saved records.`, "Add a new field instead."),
    };
  }
  return { ok: true, patch: [{ op: "test", path: `/fields/${i}/id`, value: field.id }, { op: "replace", path: `/fields/${i}`, value: field as unknown as Json }] };
}

/** Where views refer to a field of an entity: columns, form items, sort keys and conditions. */
export function fieldReferences(views: Iterable<ViewDocument>, entityId: string, fieldId: string): string[] {
  const found: string[] = [];
  const all = [...views];
  for (const view of all) {
    if (view.kind === "dashboard") {
      view.tabs.forEach((tab, t) =>
        tab.items.forEach((item, i) => {
          // A widget reads the entity of the view it points at; the same field id elsewhere is another field.
          const target = "view" in item ? all.find((v) => v.id === item.view) : undefined;
          if (target && target.kind !== "dashboard" && target.entity !== entityId) return;
          if ((item.widget === "count" || item.widget === "stat" || item.widget === "series") && item.filter && conditionFields(item.filter).includes(fieldId)) found.push(`${view.id}${jsonPointer(["tabs", t, "items", i, "filter"])}`);
          if (item.widget === "series" && item.groupBy.field === fieldId) found.push(`${view.id}${jsonPointer(["tabs", t, "items", i, "groupBy", "field"])}`);
          if ((item.widget === "stat" || item.widget === "series") && (item.measure.op === "count" ? [] : "product" in item.measure ? item.measure.product : [item.measure.field]).includes(fieldId)) {
            found.push(`${view.id}${jsonPointer(["tabs", t, "items", i, "measure"])}`);
          }
        }),
      );
      continue;
    }
    if (view.entity !== entityId) continue;
    const at = (...path: (string | number)[]) => found.push(`${view.id}${jsonPointer(path)}`);
    if (view.kind === "form") {
      view.startFrom?.fields.forEach((id, i) => {
        if (id === fieldId) at("startFrom", "fields", i);
      });
      view.sections.forEach((s, si) =>
        sectionItems(s).forEach((item, ii) => { // // RFC 0008/9: card 47b
          if (item.field === fieldId) at("sections", si, "items", ii);
          for (const key of ["visibleWhen", "requiredWhen"] as const) {
            const c = item[key];
            if (c && conditionFields(c).includes(fieldId)) at("sections", si, "items", ii, key);
          }
        }),
      );
    } else if (view.kind === "calendar") {
      for (const key of ["dateField", "titleField", "colorField"] as const) if (view[key] === fieldId) at(key);
      view.detailFields?.forEach((f, i) => f === fieldId && at("detailFields", i));
      view.sort?.forEach((s, i) => s.field === fieldId && at("sort", i));
      if (view.filter && conditionFields(view.filter).includes(fieldId)) at("filter");
    } else if (view.kind === "board") {
      view.groupBy.forEach((g, i) => g.field === fieldId && at("groupBy", i, "field"));
      if (view.titleField === fieldId) at("titleField");
      view.cardFields?.forEach((f, i) => f === fieldId && at("cardFields", i));
      view.sort?.forEach((s, i) => s.field === fieldId && at("sort", i));
      if (view.filter && conditionFields(view.filter).includes(fieldId)) at("filter");
    } else {
      view.columns.forEach((c, i) => c.field === fieldId && at("columns", i));
      if (view.groupBy?.field === fieldId) at("groupBy", "field");
      if (view.groupBy?.orderBy === fieldId) at("groupBy", "orderBy");
      view.sort?.forEach((s, i) => s.field === fieldId && at("sort", i));
      view.quickFilters?.forEach((f, i) => f.field === fieldId && at("quickFilters", i));
      if (view.filter && conditionFields(view.filter).includes(fieldId)) at("filter");
    }
  }
  return found;
}

/**
 * What removing the field would break: the errors the document set has without it and does not have
 * with it. The validator knows every place that can name a field, so a new one needs no change here.
 */
function brokenBy(entity: EntityDocument, fieldId: string, views: readonly ViewDocument[], entities: readonly EntityDocument[]): string[] {
  const without: EntityDocument = { ...entity, fields: entity.fields.filter((f) => f.id !== fieldId) };
  const own = validateDocument(without); // e.g. an action that names the field
  if (!own.ok) return own.errors.map((e) => `${entity.id}${e.path}`);
  const rest = [...entities.filter((e) => e.id !== entity.id), ...views];
  const errorsOf = (doc: EntityDocument): string[] => {
    const result = validateDocuments([doc, ...rest]);
    return result.ok ? [] : result.errors.map((e) => `${e.document ?? ""}${e.path}`);
  };
  const before = new Set(errorsOf(entity));
  return [...new Set(errorsOf(without))].filter((where) => !before.has(where));
}

/**
 * Patch removing a field, refused while anything still refers to it. Saved values stay in old records.
 * Pass the other `entities` too, so a reference that shows this field (`display`, `colorFrom`) is seen.
 */
export function removeField(entity: EntityDocument, fieldId: string, views: Iterable<ViewDocument>, entities: Iterable<EntityDocument> = []): { ok: true; patch: PatchOperation[] } | { ok: false; error: DocumentError } {
  const i = entity.fields.findIndex((f) => f.id === fieldId);
  if (i < 0) return { ok: false, error: problem(["fields"], `No field "${fieldId}" on "${entity.id}".`, "Nothing to remove.") };
  const all = [...views];
  const known = fieldReferences(all, entity.id, fieldId);
  const refs = [...known, ...brokenBy(entity, fieldId, all, [...entities]).filter((where) => !known.some((k) => where.startsWith(k)))];
  if (refs.length > 0) {
    return { ok: false, error: problem(["fields", i], `"${fieldId}" is still used by: ${refs.join(", ")}.`, "Remove it from those places first.") };
  }
  return { ok: true, patch: [{ op: "test", path: `/fields/${i}/id`, value: fieldId }, { op: "remove", path: `/fields/${i}` }] };
}

function problem(path: (string | number)[], message: string, hint: string): DocumentError {
  return { path: jsonPointer(path), code: "invalid-value", message, hint };
}
