import type { DataRecord, DocumentError, EntityDocument, FieldValue, RecordValues } from "@yadad/core";
import type { KeyValueStore } from "./key-value-adapter.js";
import { validateRecord } from "./record.js";
import { sameFieldValue } from "./starting.js";

/** What drafts need from storage: the key-value interface plus removal. localStorage fits as-is. */
export interface DraftStorage extends KeyValueStore {
  removeItem(key: string): void;
}

/** Unsaved form input, as stored. */
export interface Draft {
  readonly values: RecordValues;
  /** The entity revision the values were typed against. */
  readonly entityRevision: number;
  /** When the draft was last written, in milliseconds since the epoch. */
  readonly savedAt: number;
  /** The version of the record being edited, if the form edits one. */
  readonly recordVersion?: string;
  /** The unit each number was typed in (RFC 0013 item 8), where one was shown. */
  readonly units?: Readonly<Record<string, string>>;
  /**
   * What the record held in each typed field when it was typed over (null for empty), so a change someone else
   * made to that field can be told from a change to another one. Optional: a draft without it (from an older
   * release, or a store that does not keep it) is taken to know nothing once the record's version differs, and
   * the person is asked about every typed field that differs from the record.
   */
  readonly was?: RecordValues;
}

/**
 * Keeps unsaved form input per form view and record ("new" for a create
 * form). Storage failures (private mode, a full quota, corrupt entries) are
 * swallowed: a draft is a convenience and must never break the form.
 */
export interface DraftStore {
  load(formId: string, recordId?: string): Draft | null;
  save(formId: string, recordId: string | undefined, draft: Draft): void;
  /** Removes one draft; with no `formId`, removes every draft in this store's scope. */
  clear(formId?: string, recordId?: string): void;
}

/** Options for `createDraftStore` and `clearDrafts`. */
export interface DraftOptions {
  /** Key prefix. Default "yadad". */
  readonly prefix?: string;
  /** A user or session id the host supplies. Keeps one user's drafts away from the next user's. */
  readonly scope?: string;
}

/** Storage that can list its keys, as localStorage can. */
interface EnumerableStorage {
  readonly length: number;
  key(index: number): string | null;
}

const DEFAULT_PREFIX = "yadad";
let warnedUnscoped = false;
/** Keys written through a store, for storages that cannot list their keys. */
const tracked = new WeakMap<object, Set<string>>();

/** The runtime has no DOM or Node typings, so reach `console` through globalThis. */
function warn(message: string): void {
  (globalThis as { console?: { warn?: (m: string) => void } }).console?.warn?.(message);
}

function scopePart(scope: string | undefined): string {
  return scope === undefined ? "" : `${encodeURIComponent(scope)}:`;
}

function resolveOptions(arg: string | DraftOptions | undefined): { prefix: string; scope?: string } {
  if (typeof arg === "string") return { prefix: arg };
  return { prefix: arg?.prefix ?? DEFAULT_PREFIX, ...(arg?.scope !== undefined ? { scope: arg.scope } : {}) };
}

function isEnumerable(storage: object): storage is EnumerableStorage {
  const s = storage as Partial<EnumerableStorage>;
  return typeof s.length === "number" && typeof s.key === "function";
}

function removeKeys(storage: DraftStorage, startsWith: string): void {
  try {
    let keys: string[];
    if (isEnumerable(storage)) {
      keys = [];
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (k !== null) keys.push(k);
      }
    } else {
      keys = [...(tracked.get(storage) ?? [])];
    }
    for (const k of keys) {
      if (!k.startsWith(startsWith)) continue;
      storage.removeItem(k);
      tracked.get(storage)?.delete(k);
    }
  } catch {
    // Storage disabled: there is nothing to remove.
  }
}

/**
 * Creates a draft store. Pass the signed-in user's id as `scope` so drafts on a
 * shared browser never reach the next user; without it the store still works
 * (single-user hosts) but warns once. The second argument may be a prefix string
 * (the older signature) or `{ prefix, scope }`.
 */
export function createDraftStore(storage: DraftStorage, options?: string | DraftOptions): DraftStore {
  const { prefix, scope } = resolveOptions(options);
  if (scope === undefined && !warnedUnscoped) {
    warnedUnscoped = true;
    warn(
      "@yadad/runtime: drafts are not scoped to a user. Pass { scope: <user id> } to createDraftStore and call clearDrafts on sign-out (see the runtime README, \"Drafts and shared browsers\").",
    );
  }
  const base = `${prefix}:draft:${scopePart(scope)}`;
  const key = (formId: string, recordId: string | undefined) => `${base}${formId}:${recordId ?? "new"}`;
  return {
    load(formId, recordId) {
      try {
        const raw = storage.getItem(key(formId, recordId));
        return raw === null ? null : parseDraft(JSON.parse(raw));
      } catch {
        return null;
      }
    },
    save(formId, recordId, draft) {
      try {
        const k = key(formId, recordId);
        // Typed before a sign-out that cleared these drafts: drop it, do not undo the clear.
        if (clearedAt.get(storage)?.some((c) => k.startsWith(c.base) && draft.savedAt <= c.at)) return;
        storage.setItem(k, JSON.stringify(draft));
        let set = tracked.get(storage);
        if (set === undefined) tracked.set(storage, (set = new Set()));
        set.add(k);
      } catch {
        // Out of quota or storage disabled: the form keeps working without a draft.
      }
    },
    clear(formId, recordId) {
      if (formId === undefined) {
        removeKeys(storage, base);
        return;
      }
      try {
        const k = key(formId, recordId);
        storage.removeItem(k);
        tracked.get(storage)?.delete(k);
      } catch {
        // Storage disabled: there is nothing to remove.
      }
    },
  };
}

/**
 * Removes drafts under the prefix: only one scope's with `scope`, every draft
 * (including unscoped legacy keys) without it. Call it on sign-out. It lists
 * keys with `storage.key(i)` / `length` (localStorage has them); a storage
 * without them cannot be enumerated, so only drafts written through
 * `createDraftStore` in this page session are cleared. Other keys are left alone.
 */
export function clearDrafts(storage: DraftStorage, options?: DraftOptions): void {
  const { prefix, scope } = resolveOptions(options);
  const base = `${prefix}:draft:${scopePart(scope)}`;
  removeKeys(storage, base);
  // Remember when, so a write that was typed before this moment and flushed after it (a form closing)
  // cannot bring the draft back.
  // Only the latest time per base matters; an equal time counts as typed before (the safe side for a sign-out).
  const list = (clearedAt.get(storage) ?? []).filter((c) => c.base !== base);
  list.push({ base, at: Date.now() });
  clearedAt.set(storage, list);
}

const clearedAt = new WeakMap<object, { base: string; at: number }[]>();

/** Test hook: lets a test see the one-time warning again. */
export function resetDraftWarning(): void {
  warnedUnscoped = false;
}

function isFieldValue(value: unknown): value is FieldValue {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean" || (Array.isArray(value) && value.every((v) => typeof v === "string"));
}

/** Accepts only the stored shape; anything else reads as "no draft". */
function parseDraft(json: unknown): Draft | null {
  if (typeof json !== "object" || json === null) return null;
  const { values, entityRevision, savedAt, recordVersion, units, was } = json as Record<string, unknown>;
  if (typeof values !== "object" || values === null || Array.isArray(values)) return null;
  if (typeof entityRevision !== "number" || typeof savedAt !== "number") return null;
  if (recordVersion !== undefined && typeof recordVersion !== "string") return null;
  const entries = Object.entries(values);
  if (!entries.every(([, v]) => isFieldValue(v))) return null;
  const typedIn = typeof units === "object" && units !== null && !Array.isArray(units) ? Object.entries(units).filter((e): e is [string, string] => typeof e[1] === "string") : [];
  // A `was` that can not be read is as good as none: the typed values are still the person's.
  const held = typeof was === "object" && was !== null && !Array.isArray(was) && Object.values(was).every(isFieldValue) ? (was as RecordValues) : undefined;
  return { values: Object.fromEntries(entries), entityRevision, savedAt, ...(recordVersion !== undefined ? { recordVersion } : {}), ...(typedIn.length > 0 ? { units: Object.fromEntries(typedIn) } : {}), ...(held !== undefined ? { was: held } : {}) };
}

/**
 * What each of a stored draft's `values` was typed over, seen from `record`: the draft's `was`, or, for a
 * draft typed on this very version, what the record holds. A field neither of them tells about is left out,
 * which `unseenChanges` reads as "not known".
 */
export function draftWas(draft: Draft, values: RecordValues, record: DataRecord): RecordValues {
  const was: Record<string, FieldValue> = {};
  for (const id of Object.keys(values)) {
    if (draft.was !== undefined && Object.hasOwn(draft.was, id)) was[id] = draft.was[id]!;
    else if (draft.recordVersion === record.version) was[id] = record.values[id] ?? null;
  }
  return was;
}

/**
 * The fields where saving `typed` over `current` would replace a value the person has not seen: the two
 * differ, and `current` is not what the field held when it was typed over (`was`), or that is not known.
 * A field that already holds what was typed replaces nothing.
 */
export function unseenChanges(entity: EntityDocument, typed: RecordValues, was: RecordValues, current: RecordValues, timeZone?: string): readonly string[] {
  return Object.entries(typed).flatMap(([id, value]) => {
    const field = entity.fields.find((f) => f.id === id);
    if (field === undefined || sameFieldValue(field, value, current[id], timeZone)) return [];
    return Object.hasOwn(was, id) && sameFieldValue(field, was[id], current[id], timeZone) ? [] : [id];
  });
}

/**
 * The `was` and `recordVersion` to store beside `values` typed over `record`. While some field holds a value
 * the person has not seen, or one that is not known about, the record's version is not written: an older
 * one (from `olderVersions`) or none is, so the draft is not later taken to have been typed on this version.
 */
export function draftBasis(entity: EntityDocument, values: RecordValues, was: RecordValues, record: DataRecord, olderVersions: readonly (string | undefined)[] = [], timeZone?: string): Pick<Draft, "was" | "recordVersion"> {
  const ids = Object.keys(values);
  const known = ids.filter((id) => Object.hasOwn(was, id));
  const doubtful = known.length < ids.length || unseenChanges(entity, values, was, record.values, timeZone).length > 0;
  const version = doubtful ? olderVersions.find((v) => v !== undefined && v !== record.version) : record.version;
  return { was: Object.fromEntries(known.map((id) => [id, was[id]!])), ...(version !== undefined ? { recordVersion: version } : {}) };
}

/** A draft ready to put back into a form, with what changed since it was taken. */
export interface RestoredDraft {
  readonly values: RecordValues;
  readonly savedAt: number;
  /** The unit each restored number was typed in (RFC 0013 item 8), where one was shown. */
  readonly units?: Readonly<Record<string, string>>;
  /** The entity changed revision since the draft was taken. */
  readonly revisionChanged: boolean;
  /** Field ids in the draft that the entity no longer has; their values were dropped. */
  readonly droppedFields: readonly string[];
  /** The record being edited was saved elsewhere since the draft was taken. */
  readonly recordChanged: boolean;
  /**
   * Restored values the current schema rejects — same issue shape as
   * `FormState.errors`, so a caller seeds them into the form and the field
   * frames show them. The values are still restored: a draft is the user's
   * typed data, and silently dropping it is data loss. `required` is excluded
   * — a draft typed halfway through legitimately lacks optional-but-required
   * values, and the submit path (`submitForm`/`submitEdit`) reports those.
   */
  readonly invalidFields: readonly DocumentError[];
}

/**
 * Fits a stored draft to the entity as it is now: values for fields that no
 * longer exist are dropped, and values the current schema rejects are kept but
 * reported in `invalidFields`. Returns null when nothing is left to restore.
 */
export function restoreDraft(entity: EntityDocument, draft: Draft, recordVersion?: string): RestoredDraft | null {
  const known = new Set(entity.fields.map((f) => f.id));
  const entries = Object.entries(draft.values);
  const kept = entries.filter(([id]) => known.has(id));
  if (kept.length === 0) return null;
  const keptIds = new Set(kept.map(([id]) => id));
  const invalidFields = validateRecord(entity, Object.fromEntries(kept)).filter(
    (issue) => issue.code !== "required" && keptIds.has(issue.path.slice(1)),
  );
  return {
    values: Object.fromEntries(kept),
    ...(draft.units === undefined ? {} : { units: Object.fromEntries(Object.entries(draft.units).filter(([id]) => keptIds.has(id))) }),
    invalidFields,
    savedAt: draft.savedAt,
    revisionChanged: draft.entityRevision !== entity.revision,
    droppedFields: entries.filter(([id]) => !known.has(id)).map(([id]) => id),
    recordChanged: draft.recordVersion !== undefined && recordVersion !== undefined && draft.recordVersion !== recordVersion,
  };
}
