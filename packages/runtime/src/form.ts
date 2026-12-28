import { jsonPointer } from "@yadad/core";
import type { DataAdapter, DataRecord, DocumentError, EntityDocument, FieldValue, FormView, RecordValues, ResolvedViewer } from "@yadad/core";
import { AdapterError, ForbiddenError, RecordConflictError, RecordNotFoundError, RecordValidationError, UnauthorizedError } from "@yadad/core";
import { applyFormRules } from "./condition.js";
import { validateRecord } from "./record.js";

/** Headless form state. The renderer holds it; these functions update it. */
export interface FormState {
  readonly values: RecordValues;
  readonly errors: readonly DocumentError[];
  /** The unit each typed number was typed in, where one was shown (RFC 0013 item 8). */
  readonly units?: Readonly<Record<string, string>>;
}

export const emptyFormState: FormState = { values: {}, errors: [] };

/** Sets one field's value (undefined clears it) and drops that field's errors. */
export function setFieldValue(state: FormState, fieldId: string, value: FieldValue | undefined): FormState {
  const rest = Object.fromEntries(Object.entries(state.values).filter(([key]) => key !== fieldId));
  const path = jsonPointer([fieldId]);
  return {
    values: value === undefined ? rest : { ...rest, [fieldId]: value },
    errors: state.errors.filter((e) => e.path !== path),
    ...(state.units === undefined ? {} : { units: state.units }),
  };
}

export type SubmitResult =
  | { readonly ok: true; readonly record: DataRecord }
  | { readonly ok: false; readonly errors: readonly DocumentError[] };

/**
 * Validates an edit to an existing record (merged over its current values),
 * then saves only the changed values under the entity's current revision. The
 * loaded record's version is sent as `baseVersion`, so a change made elsewhere
 * surfaces as a conflict instead of silently overwriting it. When nothing
 * changed, nothing is sent and the record comes back as it was.
 */
export async function submitEdit(entity: EntityDocument, record: DataRecord, patch: RecordValues, adapter: DataAdapter): Promise<SubmitResult> {
  // A records host may serve values the entity does not declare (computed or
  // server-managed fields). Those keys belong to the server, not to this edit:
  // keep them out of the merge, or one of them refuses every edit of every
  // record of the entity. Keys the *patch* introduces stay under validation
  // below, so a record the client builds is still checked strictly.
  // A readOnly field (RFC 0010 item 8) is served but never sent back: the server sets it.
  const declared = new Set(entity.fields.filter((f) => f.readOnly !== true).map((f) => f.id));
  const served = Object.fromEntries(Object.entries(record.values).filter(([key]) => declared.has(key)));
  const errors = validateRecord(entity, { ...served, ...patch });
  if (errors.length > 0) return { ok: false, errors };
  // A missing value and null both mean empty, so clearing an empty field is no change.
  const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => !sameValue(record.values[key] ?? null, value)));
  if (Object.keys(changed).length === 0) return { ok: true, record };
  try {
    const saved = await adapter.update(entity.id, record.id, changed, { entityRevision: entity.revision, baseVersion: record.version });
    return { ok: true, record: saved };
  } catch (error) {
    return { ok: false, errors: adapterFailure(error) };
  }
}

/** Two stored values are the same; a tags value is a list, so it is compared item by item. */
const sameValue = (a: FieldValue, b: FieldValue): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b);

/**
 * What a form that edits `record` hands to `submitEdit`: the values the viewer touched, with the form's
 * rules applied to the record as it would look after the edit. A field the rules clear (hidden with
 * `clearWhenHidden`) goes in as null when the record holds a value for it, and is left out when it does
 * not; a field the form never shows is not in `touched`, so it is never in the patch and stays as it is.
 * `entity` has the fields the rules make required marked as such, for `submitEdit` to validate against.
 */
export function formEditPatch(entity: EntityDocument, view: FormView, record: DataRecord, touched: RecordValues, viewer?: ResolvedViewer, timeZone?: string): { readonly entity: EntityDocument; readonly patch: RecordValues } {
  const after = { ...record.values, ...touched };
  const effective = applyFormRules(entity, view, after, viewer, timeZone);
  const patch: Record<string, FieldValue> = { ...touched };
  for (const key of Object.keys(after)) {
    if (key in effective.values) continue;
    if ((record.values[key] ?? null) !== null) patch[key] = null;
    else delete patch[key];
  }
  return { entity: effective.entity, patch };
}

/** Validates against the entity, then creates the record under the entity's current revision. */
export async function submitForm(entity: EntityDocument, values: RecordValues, adapter: DataAdapter): Promise<SubmitResult> {
  const errors = validateRecord(entity, values);
  if (errors.length > 0) return { ok: false, errors };
  try {
    const record = await adapter.create(entity.id, values, { entityRevision: entity.revision });
    return { ok: true, record };
  } catch (error) {
    return { ok: false, errors: adapterFailure(error) };
  }
}

/**
 * Locates a server-side issue where the form can show it. The protocol puts a
 * record-value error at `/values/<field>` (a pointer into the request body);
 * the form marks fields at `jsonPointer([field.id])`, so a located error is
 * rewritten to that path and the field gets its message and `aria-invalid`.
 * `""` (form level), `/input/…` and anything else are left as the server sent
 * them.
 */
function locateIssue(issue: DocumentError): DocumentError {
  const located = /^\/values\/([^/]+)$/.exec(issue.path);
  if (located === null || located[1] === undefined) return issue;
  const field = located[1].replaceAll("~1", "/").replaceAll("~0", "~");
  return { ...issue, path: jsonPointer([field]) };
}

/** The hint beside a write that got no answer (RFC 0013 item 13): it must not say the write failed. */
export const UNANSWERED_WRITE_HINT = "It may have been saved all the same, so check before you try again.";

/**
 * The protocol's `errors[]` a refused save carries, located for display, when
 * the thrown error has any. `undefined` when it does not (network failure,
 * 5xx, an error with an empty body) — those get a summary line instead.
 */
export function serverValidationIssues(error: unknown): readonly DocumentError[] | undefined {
  if (!(error instanceof RecordValidationError) || error.issues.length === 0) return undefined;
  return error.issues.map(locateIssue);
}

/**
 * Turns a failed save (a thrown adapter error) into the form's error list, so
 * the existing error display can show it. The protocol's `errors[]` pass
 * through with their own message, hint and located field; a conflict and the
 * other failures become a single summary line.
 */
export function adapterFailure(error: unknown): readonly DocumentError[] {
  const located = serverValidationIssues(error);
  if (located !== undefined) return located;
  if (error instanceof AdapterError && error.code === "network") {
    return [{ path: "", code: "network", message: error.message, hint: UNANSWERED_WRITE_HINT }];
  }
  if (error instanceof RecordConflictError) {
    return [
      {
        path: "",
        code: "conflict",
        message: "This record was changed elsewhere.",
        hint: "Look at the latest version, then apply your change again.",
      },
    ];
  }
  if (error instanceof RecordNotFoundError) {
    return [{ path: "", code: "not-found", message: "This record no longer exists.", hint: "It may have been deleted." }];
  }
  if (error instanceof UnauthorizedError) {
    return [{ path: "", code: "unauthorized", message: error.message, hint: "Sign in and try again." }];
  }
  if (error instanceof ForbiddenError) {
    return [{ path: "", code: "forbidden", message: error.message, hint: "You are not allowed to save this." }];
  }
  const message = error instanceof Error ? error.message : "Could not save this record.";
  return [{ path: "", code: "invalid-value", message, hint: "Try again." }];
}
