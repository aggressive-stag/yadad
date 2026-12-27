import type { EntityDocument } from "@yadad/core";

/** The entities a `reference` param may be offered for: the view's own, what its fields point at, and the rest the host passed. */
export function paramEntityIds(entity: EntityDocument | undefined, context?: { readonly entities?: readonly EntityDocument[] }): readonly string[] {
  return [...new Set([...(entity?.fields.flatMap((f) => (f.type === "reference" ? [f.entity] : [])) ?? []), ...(entity ? [entity.id] : []), ...(context?.entities?.map((e) => e.id) ?? [])])];
}
