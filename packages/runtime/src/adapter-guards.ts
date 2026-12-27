import { ForbiddenError, RecordConflictError, RecordNotFoundError, RecordValidationError } from "@yadad/core";
import type { AdapterOptions } from "./memory-adapter.js";
import { validateFieldIds } from "./memory-adapter.js";
import type { ActionRequest, BatchOperations, Condition, DataRecord, Query, RecordPermissions, RecordValues } from "@yadad/core";
import type { ActionHandler, ActionOutcome } from "./actions.js";

/** The record as the adapter returns it: with `can` when `recordPermissions` states any. */
export function withPermissions(options: AdapterOptions | undefined, record: DataRecord): DataRecord {
  const can = options?.recordPermissions?.(record);
  return can === undefined ? record : { ...record, can };
}

/** Throws a ForbiddenError when the record's permissions refuse `action`. */
export function assertPermitted(options: AdapterOptions | undefined, record: DataRecord, action: "update" | "delete"): void {
  if (options?.recordPermissions?.(record)?.[action] === false) {
    throw new ForbiddenError(`You are not allowed to ${action} the "${record.entityId}" record "${record.id}".`);
  }
}

/**
 * The `update` items of a batch (RFC 0013 item 6), checked against the records as they were before it, so
 * records sharing a version do not conflict with each other. Per item: it exists, it may be updated, its
 * `baseVersion` is current, its fields are known. Returns the stored records, in order; writes nothing.
 */
export function checkBatchUpdates(options: AdapterOptions | undefined, entity: string, find: (id: string) => DataRecord | undefined, ops: BatchOperations): readonly DataRecord[] {
  const seen = new Set((ops.delete ?? []).map((d) => d.id));
  const updates = ops.update ?? [];
  updates.forEach((u, i) => {
    if (seen.has(u.id)) {
      throw new RecordValidationError("Some values were rejected.", [{ path: `/update/${i}/id`, code: "invalid-value", message: `The record "${u.id}" appears twice in the batch.`, hint: "Name each record once." }]);
    }
    seen.add(u.id);
  });
  return updates.map((u, i) => {
    const existing = find(u.id);
    if (!existing) throw new RecordNotFoundError(`No "${entity}" record with id "${u.id}".`);
    assertPermitted(options, existing, "update");
    if (typeof u.baseVersion !== "string") {
      throw new RecordValidationError("Some values were rejected.", [{ path: `/update/${i}/baseVersion`, code: "required", message: "baseVersion is required on an update.", hint: "Send the version you loaded." }]);
    }
    if (existing.version !== u.baseVersion) throw new RecordConflictError(`The "${entity}" record was changed since you loaded it.`, withPermissions(options, existing));
    const issues = validateFieldIds(options?.fields, entity, u.values, ["update", i, "values"]);
    if (issues.length > 0) throw new RecordValidationError("Some values were rejected.", issues);
    return existing;
  });
}

/** True when a condition reads the viewer anywhere. */
function readsViewer(condition: Condition): boolean {
  switch (condition.op) {
    case "viewerIn":
    case "fieldEqFact": // it reads the viewer's fact too (RFC 0009 item 1): a server cannot evaluate it
      return true;
    case "and":
    case "or":
      return condition.conditions.some(readsViewer);
    case "not":
      return readsViewer(condition.condition);
    default:
      return false;
  }
}

/** Rejects a query whose filter has a `viewerIn` or `fieldEqFact` leaf: filters go to servers, which scope records themselves. */
export function assertQueryHasNoViewer(query: Query): void {
  if (query.filter !== undefined && readsViewer(query.filter)) {
    throw new RecordValidationError("A filter cannot depend on the viewer.", [
      {
        path: "/filter",
        code: "invalid-value",
        message: "A filter cannot depend on the viewer.",
        hint: "Filters are sent to the server. Scope records on the server, or hide this view with a viewer condition.",
      },
    ]);
  }
}


const PERMISSION_KEYS: readonly string[] = ["update", "delete", "actions", "fields"];

/**
 * `can.actions` (RFC 0007): an object from action id to boolean, where only
 * `false` restricts. Anything else — not an object, a non-boolean value — is
 * malformed and the whole `can` is dropped, as with the other keys: a hint,
 * never an error.
 */
function validActions(value: unknown): Readonly<Record<string, boolean>> | false {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  if (entries.some(([, v]) => typeof v !== "boolean")) return false;
  return Object.fromEntries(entries) as Record<string, boolean>;
}

/**
 * The `can` of a record from a server, if it is valid: an object of booleans
 * with only the known keys, plus `actions` as an object of booleans. A
 * malformed `can` is dropped (undefined), never an error: it is a hint.
 */
export function validCan(value: unknown): RecordPermissions | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.some(([key, v]) => !PERMISSION_KEYS.includes(key) || (key !== "actions" && key !== "fields" && typeof v !== "boolean"))) return undefined;
  const can = value as Record<string, unknown>;
  const actions = can["actions"] === undefined ? undefined : validActions(can["actions"]);
  if (actions === false) return undefined; // malformed actions drops the whole can
  const fields = can["fields"] === undefined ? undefined : validActions(can["fields"]);
  if (fields === false) return undefined; // malformed fields drops the whole can (RFC 0008 item 9)
  return {
    ...(typeof can["update"] === "boolean" ? { update: can["update"] } : {}),
    ...(typeof can["delete"] === "boolean" ? { delete: can["delete"] } : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(fields !== undefined ? { fields } : {}),
  };
}

/** The handler an adapter's options state for `<entity>.<action>`, or undefined. */
export function actionHandler(options: AdapterOptions | undefined, entity: string, action: string): ActionHandler | undefined {
  return options?.actions?.[`${entity}.${action}`];
}

/**
 * The checks `act` runs before the handler, in the order the protocol says
 * (RFC 0007): unknown action then unknown record (`RecordNotFoundError`),
 * `baseVersion` (`RecordConflictError` with the current record), then the
 * host's `can.actions[action] === false` or `can.update`-style rules
 * (`ForbiddenError`). Returns the handler to run; the caller stores its
 * outcome. A handler may itself throw `RecordConflictError`.
 */
export function assertActionRunnable(
  options: AdapterOptions | undefined,
  entity: string,
  id: string,
  action: string,
  existing: DataRecord | undefined,
  request: ActionRequest,
): { readonly handler: ActionHandler; readonly record: DataRecord } {
  const handler = actionHandler(options, entity, action);
  if (handler === undefined) {
    throw new RecordNotFoundError(`Entity "${entity}" has no action "${action}" (no handler was given to the adapter).`);
  }
  if (existing === undefined) {
    throw new RecordNotFoundError(`No "${entity}" record with id "${id}".`);
  }
  if (existing.version !== request.meta.baseVersion) {
    throw new RecordConflictError(`The "${entity}" record was changed since you loaded it.`, withPermissions(options, existing));
  }
  if (options?.recordPermissions?.(existing)?.actions?.[action] === false) {
    throw new ForbiddenError(`You are not allowed to run action "${action}" on the "${entity}" record "${id}".`);
  }
  assertPermitted(options, existing, "update"); // an action writes the record; update rules apply
  return { handler, record: existing };
}

/** What the handler asked for: a values patch, or removal. */
export type ActEffect = { readonly kind: "patch"; readonly values: RecordValues } | { readonly kind: "remove" };

/** Normalize an ActionOutcome to what the adapter stores. An outcome with neither member changes nothing (a no-op patch). */
export function actEffect(outcome: ActionOutcome): ActEffect {
  if ("remove" in outcome) {
    return { kind: "remove" };
  }
  return { kind: "patch", values: outcome.values ?? {} };
}
