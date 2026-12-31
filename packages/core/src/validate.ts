// PRE-CONTRACT (P0-04). Hand-written structural validation for the skeleton
// documents. The validator library and generated JSON Schemas are a Phase 1
// decision (P1-01). Collects every error instead of stopping at the first.
// `validateDocument` checks one document's shape; `validateDocuments` adds the
// cross-document referential checks (entity exists, field ids exist on it,
// widgets point at existing views) that only hold across a whole set.

import { CONDITION_OPS, MAX_PERIOD_OFFSETS, MAX_RELATIVE_DAYS, MAX_RELATIVE_HOURS, PERIOD_UNITS, RELATIVE_DATE_OPS, isParamRef, isPeriodStart, isRelativeDate, isRelativeInstant } from "./condition.js";
import type { Condition, ConditionOp, ViewerCondition } from "./condition.js";
import { BOARD_CARD_FIELDS_MAX, BOARD_GROUP_BY_MAX, BOARD_GROUP_FIELD_TYPES, BOARD_TITLE_FIELD_TYPES, CALENDAR_DETAIL_FIELDS_MAX, CALENDAR_COLOR_FIELD_TYPES, CALENDAR_TITLE_FIELD_TYPES, DOCUMENT_KINDS, GRID_COLUMNS_DEFAULT, GRID_ITEM_KEYS, GRID_ITEM_MAX, ID_HINT, ID_PATTERN, MAX_CONDITION_DEPTH, MAX_GRID_COLUMNS, MAX_ROW_ACTION_DEPTH, MEASURE_FIELD_TYPES, MEASURE_PRODUCT_OPS, PAGE_SIZE_MAX, PROTOCOL_LIMIT_MAX, TABLE_EMPTY_TEXT_MAX, SERIES_GROUP_FIELD_TYPES, TEXT_MAX_LENGTH_CEILING, VIEWER_FACTS_MAX, VIEWER_FACT_VALUES_MAX, VIEWER_FACT_VALUES_MIN } from "./contract.js";
import { stepIncrement, sectionItems, TABLE_GROUP_FIELD_TYPES, ACTIONS_MAX, ACTION_CONFIRM_TONES, ACTION_INPUT_FIELD_TYPES, ACTION_INPUT_MAX, CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT, CALENDAR_MAX_ENTRIES_PER_DAY_MAX, CALENDAR_MODES, CALENDAR_LIST_STARTS, CALENDAR_PHONE_LAYOUTS, COMPARE_NEIGHBOURS, FORM_ITEM_LABEL_MAX, PARAMS_MAX, PARAM_LABEL_MAX, PARAM_REFERENCE_MAX, PARAM_TEXT_MAX, PARAM_TYPES, RECORD_ACTIONS_MAX, ROW_ACTION_LABEL_MAX, FIELD_TYPES, MEASURE_OPS, ROW_ACTION_MODES, SERIES_BUCKETS, SERIES_DISPLAYS, SERIES_LIMIT_DEFAULT, SERIES_LIMIT_MAX, SERIES_SORT_BYS, SERIES_SORT_DIRS, SPEC_VERSION, SUPPORTED_SPEC_VERSIONS, VIEWER_FACT_TYPES, WIDGET_TYPES, defaultTitleField, isCalendarMode, optionValue, isRowParamBinding } from "./document.js";
import type { BoardView, CalendarView, ParamDeclaration, QuickFilter, ViewDocument, Document, DashboardView, EntityDocument, Field, FieldType, FormView, InitialValue, Measure, SeriesWidget, TableView, ViewerDocument, ViewerFact, ParamType, RowAction, NumberField, FormItem } from "./document.js";
import { COLOR_PALETTE, isPaletteColor } from "./palette.js";
import { jsonPointer } from "./errors.js";
import type { DocumentError, ErrorCode } from "./errors.js";

/**
 * Errors make a document invalid. Warnings never do: they flag documents that
 * are valid but probably not what the author meant, such as a form with no fields.
 */
export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T; readonly warnings: readonly DocumentError[] }
  | { readonly ok: false; readonly errors: readonly DocumentError[]; readonly warnings: readonly DocumentError[] };


type Path = readonly (string | number)[];
type JsonObject = { readonly [key: string]: unknown };

class Errors {
  readonly list: DocumentError[] = [];
  readonly warnings: DocumentError[] = [];
  add(path: Path, code: ErrorCode, message: string, hint: string, allowed?: readonly string[]): void {
    this.list.push(allowed ? { path: jsonPointer(path), code, message, hint, allowed } : { path: jsonPointer(path), code, message, hint });
  }
  warn(path: Path, message: string, hint: string): void {
    this.warnings.push({ path: jsonPointer(path), code: "empty", message, hint });
  }
}

/** An option colour outside `COLOR_PALETTE` paints nothing in the components set, so it is flagged (a warning now, an error in a later specVersion, D50). */
function warnOffPalette(errors: Errors, color: string, path: Path): void {
  if (isPaletteColor(color)) return;
  errors.warn(path, `Colour ${JSON.stringify(color)} is not in the palette, so it paints nothing.`, `Use one of the eight palette colours: ${COLOR_PALETTE.map((c) => `${c.hex} (${c.name})`).join(", ")}.`);
}

/** Validates the shape of a single entity or view document. */
export function validateDocument(input: unknown): ValidationResult<Document> {
  const errors = new Errors();

  if (!isObject(input)) {
    errors.add([], "type", "A document must be a JSON object.", 'Wrap the document in {} and give it a "kind".');
  } else if (input["kind"] === "entity") {
    validateEntity(errors, input);
  } else if (input["kind"] === "form") {
    validateForm(errors, input);
  } else if (input["kind"] === "table") {
    validateTable(errors, input);
  } else if (input["kind"] === "calendar") {
    validateCalendar(errors, input);
  } else if (input["kind"] === "board") {
    validateBoard(errors, input);
  } else if (input["kind"] === "dashboard") {
    validateDashboard(errors, input);
  } else if (input["kind"] === "viewer") {
    validateViewer(errors, input);
  } else if (input["kind"] === undefined) {
    errors.add(["kind"], "required", 'Missing required property "kind".', `Add "kind": one of ${DOCUMENT_KINDS.join(", ")}.`);
  } else {
    errors.add(
      ["kind"],
      "unknown-kind",
      `Unknown document kind ${JSON.stringify(input["kind"])}.`,
      `Use one of: ${DOCUMENT_KINDS.join(", ")}.`,
      DOCUMENT_KINDS,
    );
  }

  return errors.list.length > 0
    ? { ok: false, errors: errors.list, warnings: errors.warnings }
    : // Every property was checked above; the narrowing is this function's job.
      { ok: true, value: input as Document, warnings: errors.warnings };
}

function validateEntity(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "revision", "fields"], ["actions"]);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkRevision(errors, doc);
  validateActions(errors, doc);

  const fields = checkArray(errors, doc, [], "fields");
  if (!fields) return;
  if (fields.length === 0) errors.warn(["fields"], "This entity has no fields yet.", 'Add a field, e.g. { "id": "name", "type": "text", "label": "Name" }.');
  const ids: { id: string; path: Path }[] = [];
  fields.forEach((field, i) => {
    const path = ["fields", i];
    if (!isObject(field)) {
      errors.add(path, "type", "A field must be a JSON object.", 'Use { "id", "type", "label" }.');
      return;
    }
    validateField(errors, field, path);
    if (typeof field["id"] === "string") ids.push({ id: field["id"], path: [...path, "id"] });
  });
  reportDuplicates(errors, ids, "field", "an entity");
  checkUnitSourceFields(errors, doc, fields);
}

/** `unitFrom.field` names a text or select field of the same entity, also from an action's input (RFC 0013 item 8). */
function checkUnitSourceFields(errors: Errors, doc: JsonObject, fields: readonly unknown[]): void {
  const sources = fields.filter((f): f is JsonObject => isObject(f) && (f["type"] === "text" || f["type"] === "select")).map((f) => f["id"]).filter((id): id is string => typeof id === "string");
  const check = (field: unknown, path: Path): void => {
    if (!isObject(field) || field["type"] !== "number") return;
    const from = field["unitFrom"];
    const name = isObject(from) ? from["field"] : undefined;
    if (typeof name !== "string" || name === "" || sources.includes(name)) return;
    const known = fields.some((f) => isObject(f) && f["id"] === name);
    errors.add(
      [...path, "unitFrom", "field"],
      known ? "invalid-value" : "unknown-reference",
      known ? `"${name}" cannot hold a unit: a unit comes from a text or select field.` : `There is no field "${name}" on this entity.`,
      sources.length > 0 ? `Use one of: ${sources.join(", ")}.` : "Add a text or select field that holds the unit.",
      sources,
    );
  };
  fields.forEach((field, i) => check(field, ["fields", i]));
  const actions = Array.isArray(doc["actions"]) ? doc["actions"] : [];
  actions.forEach((action, i) => {
    const input: unknown = isObject(action) ? action["input"] : undefined;
    if (Array.isArray(input)) input.forEach((field, j) => check(field, ["actions", i, "input", j]));
  });
}

/** Checks an entity's `actions` (RFC 0007): the shape of each action, its confirm and its input fields. Names of fields are checked against the entity in the set pass. */
function validateActions(errors: Errors, doc: JsonObject): void {
  const actions = checkArray(errors, doc, [], "actions");
  if (!actions) return;
  if (actions.length > ACTIONS_MAX) {
    errors.add(["actions"], "invalid-value", `An entity declares at most ${ACTIONS_MAX} actions, but ${actions.length} are listed.`, `Remove ${actions.length - ACTIONS_MAX}.`);
  }
  const ids: { id: string; path: Path }[] = [];
  actions.forEach((action, i) => {
    const path: Path = ["actions", i];
    if (!isObject(action)) {
      errors.add(path, "type", "An action must be a JSON object.", 'Use { "id", "label" } and optionally "confirm", "input", "visibleWhen".');
      return;
    }
    checkKeys(errors, action, path, ["id", "label"], ["confirm", "input", "visibleWhen"]);
    checkId(errors, action, path, "id");
    checkNonEmptyString(errors, action, path, "label");
    if (typeof action["id"] === "string") ids.push({ id: action["id"], path: [...path, "id"] });
    validateActionConfirm(errors, action["confirm"], [...path, "confirm"]);
    validateActionInput(errors, action["input"], [...path, "input"]);
    checkCondition(errors, action["visibleWhen"], [...path, "visibleWhen"]);
  });
  reportDuplicates(errors, ids, "action", "an entity");
}

/** Checks a view's `recordActions` (RFC 0007): 1 to RECORD_ACTIONS_MAX ids, each once. That each names an action of the entity is checked in the set pass. */
function checkRecordActions(errors: Errors, value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    errors.add(["recordActions"], "type", '"recordActions" must be an array.', 'Use [ "apply", "reject" ].');
    return;
  }
  if (value.length === 0) {
    errors.add(["recordActions"], "empty", '"recordActions" lists no actions.', 'Add an action id of the entity, or remove "recordActions".');
  } else if (value.length > RECORD_ACTIONS_MAX) {
    errors.add(["recordActions"], "invalid-value", `A view offers at most ${RECORD_ACTIONS_MAX} actions, but ${value.length} are listed.`, `Remove ${value.length - RECORD_ACTIONS_MAX}.`);
  }
  const ids: { id: string; path: Path }[] = [];
  value.forEach((id: unknown, i) => {
    if (typeof id !== "string") {
      errors.add(["recordActions", i], "type", "An action id must be a string.", 'Use the id of an action of the entity, e.g. "apply".');
    } else if (!ID_PATTERN.test(id)) {
      errors.add(["recordActions", i], "invalid-value", `${JSON.stringify(id)} is not a valid id.`, ID_HINT);
    } else {
      ids.push({ id, path: ["recordActions", i] });
    }
  });
  reportDuplicates(errors, ids, "action", "recordActions");
}

/** Checks a table's `delete` (card 119): an object with an optional `confirm` of the action-confirm shape. That the confirm's `subjectField` is a field of the entity is checked in the set pass. */
function checkTableDelete(errors: Errors, value: unknown): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.add(["delete"], "type", '"delete" must be an object.', 'Use { "confirm": { "message": "Delete this record?" } }, or remove "delete".');
    return;
  }
  checkKeys(errors, value, [], ["confirm"], []);
  validateActionConfirm(errors, value["confirm"], ["delete", "confirm"]);
}

function validateActionConfirm(errors: Errors, confirm: unknown, path: Path): void {
  if (confirm === undefined) return;
  if (!isObject(confirm)) {
    errors.add(path, "type", '"confirm" must be an object.', 'Use { "message": "Apply this decision?" }.');
    return;
  }
  checkKeys(errors, confirm, path, ["message"], ["title", "confirmLabel", "tone", "subjectField"]);
  checkNonEmptyString(errors, confirm, path, "message");
  checkNonEmptyString(errors, confirm, path, "subjectField");
  checkNonEmptyString(errors, confirm, path, "title");
  checkNonEmptyString(errors, confirm, path, "confirmLabel");
  const tone = confirm["tone"];
  if (tone !== undefined && !ACTION_CONFIRM_TONES.some((t) => t === tone)) {
    errors.add([...path, "tone"], "invalid-value", `Unknown tone ${JSON.stringify(tone)}.`, `Use one of: ${ACTION_CONFIRM_TONES.join(", ")}.`, ACTION_CONFIRM_TONES);
  }
}

function validateActionInput(errors: Errors, input: unknown, path: Path): void {
  if (input === undefined) return;
  if (!Array.isArray(input)) {
    errors.add(path, "type", '"input" must be an array.', 'Use [ { "id": "reason", "type": "text", "label": "Reason" } ].');
    return;
  }
  if (input.length === 0 || input.length > ACTION_INPUT_MAX) {
    errors.add(path, "invalid-value", `An action asks for 1 to ${ACTION_INPUT_MAX} input fields, but ${input.length} are listed.`, input.length === 0 ? 'Add a field, or remove "input".' : `Remove ${input.length - ACTION_INPUT_MAX}.`);
  }
  const ids: { id: string; path: Path }[] = [];
  input.forEach((field, i) => {
    const fieldPath: Path = [...path, i];
    if (!isObject(field)) {
      errors.add(fieldPath, "type", "An input field must be a JSON object.", 'Use { "id", "type", "label" }.');
      return;
    }
    const type = field["type"];
    if (type === "reference") {
      errors.add([...fieldPath, "type"], "invalid-value", "An action cannot ask for a reference field.", `Use one of: ${ACTION_INPUT_FIELD_TYPES.join(", ")} (a picker needs a target query, which actions do not have yet).`, ACTION_INPUT_FIELD_TYPES);
    } else if (typeof type === "string" && !isFieldType(type)) {
      errors.add([...fieldPath, "type"], "unknown-field-type", `Unknown field type ${JSON.stringify(type)}.`, `Input field types: ${ACTION_INPUT_FIELD_TYPES.join(", ")}.`, ACTION_INPUT_FIELD_TYPES);
    } else {
      const { default: given, ...rest } = field;
      const before = errors.list.length;
      validateField(errors, rest, fieldPath);
      // The value is checked against a field that is itself sound.
      if (given !== undefined && errors.list.length === before) checkActionDefault(errors, rest as unknown as Field, given, [...fieldPath, "default"]);
    }
    if (typeof field["id"] === "string") ids.push({ id: field["id"], path: [...fieldPath, "id"] });
  });
  reportDuplicates(errors, ids, "input field", "an action");
}

function checkActionDefault(errors: Errors, field: Field, value: unknown, path: Path): void {
  const shape = 'Give a value the field accepts, { "daysFromToday": 0 }, { "hoursFromNow": 0 } or { "startOf": "week" }, or remove "default".';
  if (value === null || (typeof value === "string" && value.trim() === "")) errors.add(path, "invalid-value", "An empty default does nothing: an input is empty already.", shape);
  else if (isParamRef(value)) errors.add(path, "invalid-value", "An action default cannot read a param: actions belong to the entity, which has none.", shape);
  else if (isRelativeDate(value)) checkRelativeDate(errors, value, path);
  else if (isRelativeInstant(value)) checkRelativeInstant(errors, value, path);
  else if (isPeriodStart(value)) checkPeriodStart(errors, value, path);
  else if (!isScalar(value) || (typeof value === "number" && !Number.isFinite(value))) errors.add(path, "type", "This is not a default.", shape);
  const problem = errors.list.some((e) => e.path === jsonPointer(path)) ? undefined : initialProblem(field, value as InitialValue, true);
  if (problem !== undefined) errors.add(path, "invalid-value", `This input can never start with this value: ${problem}.`, shape);
}

function validateField(errors: Errors, field: JsonObject, path: Path): void {
  const type = field["type"];
  if (type === undefined) {
    errors.add([...path, "type"], "required", 'Missing required property "type".', `Add "type": one of ${FIELD_TYPES.join(", ")}.`);
    return;
  }
  if (!isFieldType(type)) {
    errors.add(
      [...path, "type"],
      "unknown-field-type",
      `Unknown field type ${JSON.stringify(type)}.`,
      `Field types: ${FIELD_TYPES.join(", ")}.`,
      FIELD_TYPES,
    );
    return;
  }
  const keys = FIELD_KEYS[type];
  checkKeys(errors, field, path, ["id", "type", "label", ...keys.required], ["required", "readOnly", ...keys.optional]);
  checkId(errors, field, path, "id");
  checkNonEmptyString(errors, field, path, "label");
  checkBoolean(errors, field, path, "required");
  if (field["readOnly"] !== undefined && field["readOnly"] !== true) {
    errors.add([...path, "readOnly"], "invalid-value", `"readOnly" only accepts true (got ${JSON.stringify(field["readOnly"])}).`, 'Leave "readOnly" out for a field the viewer can fill, or use true for one the server sets.');
  }

  switch (type) {
    case "text": // RFC 0008 item 13 (a+c): card 47g — display hints; storage stays a plain string
      checkBoolean(errors, field, path, "multiline");
      if (field["maxLength"] !== undefined && !isWhole(field["maxLength"], 1, TEXT_MAX_LENGTH_CEILING)) {
        errors.add([...path, "maxLength"], "invalid-value", `"maxLength" must be a whole number of characters from 1 to ${TEXT_MAX_LENGTH_CEILING}.`, "Use a positive whole number, e.g. 4000.");
      }
      return;
    case "number":
      checkFiniteNumber(errors, field, path, "min");
      checkFiniteNumber(errors, field, path, "max");
      checkFiniteNumber(errors, field, path, "step");
      if (typeof field["step"] === "number" && field["step"] <= 0) {
        errors.add([...path, "step"], "invalid-value", '"step" must be greater than 0.', "Use a positive number, e.g. 0.5.");
      }
      checkNonEmptyString(errors, field, path, "unit");
      checkRange(errors, field, path, (v): v is number => typeof v === "number");
      checkNumberFormat(errors, field, path);
      checkUnitFrom(errors, field, path);
      return;
    case "select":
      checkStaticOptions(errors, field, [...path, "options"]);
      return;
    case "date":
      checkIsoDate(errors, field, path, "min");
      checkIsoDate(errors, field, path, "max");
      checkRange(errors, field, path, (v): v is string => typeof v === "string" && isIsoDate(v));
      return;
    case "datetime":
      checkIsoDatetime(errors, field, path, "min");
      checkIsoDatetime(errors, field, path, "max");
      checkRange(errors, field, path, (v): v is string => typeof v === "string" && isIsoDatetime(v));
      return;
    case "reference":
      checkId(errors, field, path, "entity");
      if (field["display"] !== undefined) checkId(errors, field, path, "display");
      if (field["colorFrom"] !== undefined) checkId(errors, field, path, "colorFrom");
      return;
    case "time": // RFC 0008: card 47k
      checkHhMm(errors, field, path, "min");
      checkHhMm(errors, field, path, "max");
      checkFiniteNumber(errors, field, path, "step");
      if (typeof field["step"] === "number" && (!Number.isInteger(field["step"]) || field["step"] <= 0)) {
        errors.add([...path, "step"], "invalid-value", '"step" must be a whole number of minutes greater than 0.', "Use e.g. 5, 15 or 30.");
      }
      checkRange(errors, field, path, (v): v is string => typeof v === "string" && isHhMm(v));
      return;
    case "tags": // RFC 0008: card 47k — a free-text list; nothing else to declare
      return;
  }
}

/** RFC 0013 item 8: exactly one source, and nothing beside it that could never be used. The source itself is checked against the entity and the viewer document. */
function checkUnitFrom(errors: Errors, field: JsonObject, path: Path): void {
  const from = field["unitFrom"];
  if (from === undefined) return;
  const shape = 'Use { "field": "<a text or select field>" } or { "fact": "<a select viewer fact>" }.';
  const key = isObject(from) && Object.keys(from).length === 1 ? Object.keys(from)[0] : undefined;
  if (!isObject(from) || (key !== "field" && key !== "fact")) {
    errors.add([...path, "unitFrom"], "invalid-value", '"unitFrom" must be an object with exactly one of "field" and "fact".', shape);
    return;
  }
  checkId(errors, from, [...path, "unitFrom"], key);
  if (key === "fact" && field["unit"] !== undefined) {
    errors.add([...path, "unit"], "invalid-value", 'A "unit" beside "unitFrom.fact" is never shown: a unit that is not known is left out.', 'Leave "unit" out.');
  }
  const format = field["format"];
  if (isObject(format) && format["duration"] !== undefined) {
    errors.add([...path, "unitFrom"], "invalid-value", 'A duration cannot have a unit: its text already says what it is.', 'Leave "unitFrom" out.');
  }
}

/** RFC 0013 item 7: `format` has exactly one key, and a duration's limits must keep every value writable. */
function checkNumberFormat(errors: Errors, field: JsonObject, path: Path): void {
  const format = field["format"];
  if (format === undefined) return;
  const shape = 'Use { "decimals": 0 to 6 } or { "duration": "seconds" }.';
  if (!isObject(format) || Object.keys(format).length !== 1 || (format["decimals"] === undefined && format["duration"] === undefined)) {
    errors.add([...path, "format"], "invalid-value", '"format" must be an object with exactly one of "decimals" and "duration".', shape);
    return;
  }
  if (format["decimals"] !== undefined) {
    if (!isWhole(format["decimals"], 0, 6)) errors.add([...path, "format", "decimals"], "invalid-value", '"decimals" must be a whole number from 0 to 6.', shape);
    return;
  }
  if (format["duration"] !== "seconds") {
    errors.add([...path, "format", "duration"], "invalid-value", `${JSON.stringify(format["duration"])} is not a duration unit.`, 'The only legal value is "seconds": it names the unit the number is stored in.', ["seconds"]);
    return;
  }
  if (field["unit"] !== undefined) {
    errors.add([...path, "unit"], "invalid-value", 'A duration cannot have a "unit": its text already says what it is.', 'Leave "unit" out.');
  }
  if (typeof field["min"] !== "number" || field["min"] < 0) {
    errors.add([...path, "min"], "invalid-value", 'A duration needs a "min" of 0 or more.', 'Add "min": 0.');
  }
  if (!Number.isInteger(field["step"])) {
    errors.add([...path, "step"], "invalid-value", 'A duration needs a whole-number "step".', 'Add "step": 1.');
  }
}

/** Properties each field type allows beyond id, type, label and required. */
const FIELD_KEYS: { readonly [K in FieldType]: { readonly required: readonly string[]; readonly optional: readonly string[] } } = {
  text: { required: [], optional: ["multiline", "maxLength"] }, // RFC 0008 item 13 (a+c): card 47g
  number: { required: [], optional: ["min", "max", "step", "unit", "unitFrom", "format"] },
  boolean: { required: [], optional: [] },
  select: { required: ["options"], optional: [] },
  date: { required: [], optional: ["min", "max"] },
  datetime: { required: [], optional: ["min", "max"] },
  reference: { required: ["entity"], optional: ["display", "colorFrom"] },
  time: { required: [], optional: ["min", "max", "step"] }, // RFC 0008: card 47k
  tags: { required: [], optional: [] }, // RFC 0008: card 47k
};

function validateForm(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "entity", "revision", "dataSource", "sections"], ["repeat", "params", "initial", "startFrom", "record"]);
  checkParams(errors, doc);
  checkInitial(errors, doc);
  checkStartFrom(errors, doc);
  checkRecordKey(errors, doc);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkId(errors, doc, [], "entity");
  if (doc["repeat"] !== undefined && doc["repeat"] !== "batch") {
    errors.add(["repeat"], "invalid-value", `${JSON.stringify(doc["repeat"])} is not a valid repeat mode.`, 'The only legal value is "batch" (RFC 0009 item 4), or omit the key.', ["batch"]);
  }
  checkRevision(errors, doc);
  checkNonEmptyString(errors, doc, [], "dataSource");

  const sections = checkArray(errors, doc, [], "sections");
  if (!sections) return;
  const sectionIds: { id: string; path: Path }[] = [];
  const placed: { id: string; path: Path }[] = [];
  sections.forEach((section, i) => {
    const path = ["sections", i];
    if (!isObject(section)) {
      errors.add(path, "type", "A section must be a JSON object.", 'Use { "id", "items" }.');
      return;
    }
    checkKeys(errors, section, path, ["id"], ["title", "items", "subRecords"]);
    checkId(errors, section, path, "id");
    checkNonEmptyString(errors, section, path, "title");
    if (typeof section["id"] === "string") sectionIds.push({ id: section["id"], path: [...path, "id"] });
    const hasItems = section["items"] !== undefined;
    const hasSub = section["subRecords"] !== undefined;
    if (!hasItems && !hasSub) {
      errors.add(path, "required", 'A section needs "items" or "subRecords".', 'Fields: { "id", "items": [ { "field": ... } ] }. Checklist: { "id", "subRecords": { "entity", "via", "titleField", "doneField" } } (RFC 0009 item 3).');
      return;
    }
    if (hasItems && hasSub) {
      errors.add(path, "invalid-value", 'A section has both "items" and "subRecords".', "A section holds fields or a sub-record checklist, never both. Split it in two.");
      return;
    }
    if (hasSub) {
      checkSubRecordSection(errors, section["subRecords"], [...path, "subRecords"]);
      return;
    }

    const items = checkArray(errors, section, path, "items");
    items?.forEach((item, j) => {
      const itemPath = [...path, "items", j];
      if (!isObject(item)) {
        errors.add(itemPath, "type", "A form item must be a JSON object.", 'Use { "field": "<field id>" }.');
        return;
      }
      checkKeys(errors, item, itemPath, ["field"], ["visibleWhen", "requiredWhen", "clearWhenHidden", "label", "increment"]);
      checkId(errors, item, itemPath, "field");
      checkIncrement(errors, item["increment"], [...itemPath, "increment"]);
      checkBoundedLabel(errors, item, itemPath, "label");
      checkCondition(errors, item["visibleWhen"], [...itemPath, "visibleWhen"]);
      checkCondition(errors, item["requiredWhen"], [...itemPath, "requiredWhen"]);
      checkBoolean(errors, item, itemPath, "clearWhenHidden");
      if (item["clearWhenHidden"] === true && containsViewerLeaf(item["visibleWhen"])) {
        errors.add([...itemPath, "clearWhenHidden"], "invalid-value", "clearWhenHidden cannot be combined with a viewer condition in visibleWhen.", "Clearing would erase a value the viewer cannot see. Remove clearWhenHidden.");
      }
      if (typeof item["field"] === "string") placed.push({ id: item["field"], path: [...itemPath, "field"] });
    });
  });
  reportDuplicates(errors, sectionIds, "section", "a form");
  reportDuplicates(errors, placed, "placed field", "a form (each field appears once)");
  // An empty form validates but renders only a Save button.
  if (placed.length === 0) errors.warn(["sections"], "This form shows no fields.", 'Place a field in a section: { "field": "<field id>" }.');
  else
    sections.forEach((section, i) => {
      if (isObject(section) && Array.isArray(section["items"]) && section["items"].length === 0) {
        errors.warn(["sections", i, "items"], `Section ${JSON.stringify(section["id"])} has no fields.`, "Place a field in it or remove the section.");
      }
    });
}

const INITIAL_SHAPE = 'Use { "field": "<field id>", "value": <a fixed value, { "daysFromToday": 0 }, { "hoursFromNow": 0 }, { "startOf": "week" } or { "param": "<id>" }> }.';

const INCREMENT_HINT = 'Use a number above 0, such as 2.5, or { "param": "<id>" } of a number param that is optional or has a default.';

/** The shape of a form item's `increment` (RFC 0013 item 17). Whether it fits its field is the set pass's business. */
function checkIncrement(errors: Errors, value: unknown, path: Path): void {
  if (value === undefined) return;
  if (isObject(value)) return checkParamRef(errors, value, path);
  if (typeof value !== "number") errors.add(path, "type", '"increment" says how far a stepper button moves: a number or a param.', INCREMENT_HINT);
  else if (!Number.isFinite(value) || value <= 0) errors.add(path, "invalid-value", `"increment" must be above 0, but is ${value}.`, INCREMENT_HINT);
}

/** The shape of a form's `initial` (RFC 0013 item 3). Whether a value fits its field is the set pass's business. */
function checkInitial(errors: Errors, doc: JsonObject): void {
  const list = checkArray(errors, doc, [], "initial");
  if (!list) return;
  const fields: { id: string; path: Path }[] = [];
  list.forEach((entry, i) => {
    const path: Path = ["initial", i];
    if (!isObject(entry)) {
      errors.add(path, "type", "A starting value must be a JSON object.", INITIAL_SHAPE);
      return;
    }
    checkKeys(errors, entry, path, ["field", "value"], []);
    checkId(errors, entry, path, "field");
    if (typeof entry["field"] === "string") fields.push({ id: entry["field"], path: [...path, "field"] });
    const value: unknown = entry["value"];
    if (value === undefined) return;
    const vpath: Path = [...path, "value"];
    if (value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0)) {
      errors.add(vpath, "invalid-value", "An empty starting value does nothing: a new field is empty already.", `Give a value or remove the entry. ${INITIAL_SHAPE}`);
    } else if (Array.isArray(value)) {
      if (value.some((t) => typeof t !== "string" || t.trim() === "")) errors.add(vpath, "type", "A list starting value is a list of non-empty tags.", 'Use ["urgent", "home"] on a tags field.');
    } else if (isParamRef(value)) checkParamRef(errors, value, vpath);
    else if (isRelativeDate(value)) checkRelativeDate(errors, value, vpath);
    else if (isRelativeInstant(value)) checkRelativeInstant(errors, value, vpath);
    else if (isPeriodStart(value)) checkPeriodStart(errors, value, vpath);
    else if (!isScalar(value) || (typeof value === "number" && !Number.isFinite(value))) errors.add(vpath, "type", "This is not a starting value.", INITIAL_SHAPE);
  });
  reportDuplicates(errors, fields, "starting value for field", "a form (each field once)");
}

const START_FROM_SHAPE = 'Use { "view": "<table view id>", "fields": ["<field id>"] }.';

/** The shape of a form's `startFrom` (RFC 0013 item 3). The view and the fields are checked in the set pass. */
function checkStartFrom(errors: Errors, doc: JsonObject): void {
  const value = doc["startFrom"];
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.add(["startFrom"], "type", '"startFrom" must be a JSON object.', START_FROM_SHAPE);
    return;
  }
  checkKeys(errors, value, ["startFrom"], ["view", "fields"], []);
  checkId(errors, value, ["startFrom"], "view");
  const fields: unknown = value["fields"];
  if (fields === undefined) return;
  if (!Array.isArray(fields) || fields.length === 0) {
    errors.add(["startFrom", "fields"], "type", '"fields" must be a non-empty array of field ids.', START_FROM_SHAPE);
    return;
  }
  const ids: { id: string; path: Path }[] = [];
  fields.forEach((id: unknown, i) => {
    if (typeof id !== "string" || id === "") errors.add(["startFrom", "fields", i], "type", "A field to copy is named by its id.", START_FROM_SHAPE);
    else ids.push({ id, path: ["startFrom", "fields", i] });
  });
  reportDuplicates(errors, ids, "field to copy", "startFrom (each field once)");
}

const RECORD_SHAPE = 'Use { "param": "<id>" }, naming a reference param for the form\'s entity.';

/**
 * A form's `record` (RFC 0013 item 4): a reference param of the form's own entity. A batch composer only
 * creates, so it has none; and unless the param is optional the form never creates, so what only a new
 * record reads (`initial`, `startFrom`) is refused.
 */
function checkRecordKey(errors: Errors, doc: JsonObject): void {
  const value = doc["record"];
  if (value === undefined) return;
  if (!isObject(value) || !("param" in value)) {
    errors.add(["record"], "type", '"record" names the param that holds the id of the record to edit.', RECORD_SHAPE);
    return;
  }
  checkParamRef(errors, value, ["record"]);
  if (doc["repeat"] === "batch") {
    errors.add(["record"], "invalid-value", 'A batch composer ("repeat": "batch") only creates records, so it cannot edit one.', 'Remove "record" or "repeat".');
  }
  const id = value["param"];
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return; // reported by checkParamRef
  const list: unknown[] = Array.isArray(doc["params"]) ? doc["params"] : [];
  const param = list.find((p): p is JsonObject => isObject(p) && p["id"] === id);
  if (!param) {
    const declared = list.flatMap((p) => (isObject(p) && typeof p["id"] === "string" ? [p["id"]] : []));
    errors.add(["record", "param"], "unknown-reference", `Param "${id}" is not declared on this view.`, `Declare it in "params", or use one of: ${declared.join(", ") || "(none declared)"}.`, declared);
    return;
  }
  if (param["type"] !== "reference" || (typeof param["entity"] === "string" && param["entity"] !== doc["entity"])) {
    errors.add(["record", "param"], "invalid-value", `Param "${id}" does not hold the id of a ${JSON.stringify(doc["entity"])} record.`, RECORD_SHAPE);
    return;
  }
  if (param["optional"] !== true) {
    for (const key of ["initial", "startFrom"]) {
      if (doc[key] !== undefined) {
        errors.add([key], "invalid-value", `"${key}" is what a new record starts with, and this form never creates one: its "record" param "${id}" is not optional.`, `Remove "${key}", or make "${id}" "optional": true so that the form creates while it is unset.`);
      }
    }
  } else if (Array.isArray(doc["initial"])) {
    doc["initial"].forEach((entry: unknown, i) => {
      if (isObject(entry) && isParamRef(entry["value"]) && entry["value"].param === id) {
        errors.add(["initial", i, "value"], "invalid-value", `Param "${id}" names the record to edit, so it is unset whenever this form creates: it can never start a field.`, "Start the field from another param, or remove the entry.");
      }
    });
  }
}

/** The keys that open a record in a form (cards 99, 106, 107), the same on a table, a calendar and a board. */
function checkEditFormKeys(errors: Errors, doc: JsonObject): void {
  checkId(errors, doc, [], "editForm");
  checkCondition(errors, doc["editVisibleWhen"], ["editVisibleWhen"]);
  if (doc["editVisibleWhen"] !== undefined && doc["editForm"] === undefined) errors.add(["editVisibleWhen"], "invalid-value", "editVisibleWhen has no editForm to apply to.", 'Set "editForm" to a form view, or remove editVisibleWhen.');
}

function validateTable(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "entity", "revision", "dataSource", "columns"], ["title", "sort", "sortable", "pageSize", "filter", "filters", "quickFilters", "rowAction", "recordActions", "addForm", "editForm", "editVisibleWhen", "params", "emptyText", "groupBy", "delete"]);
  checkParams(errors, doc);
  checkEditFormKeys(errors, doc);
  checkSortableFlag(errors, doc, []);
  checkCondition(errors, doc["filter"], ["filter"], "filter");
  checkRowAction(errors, doc["rowAction"]);
  checkRecordActions(errors, doc["recordActions"]);
  checkTableDelete(errors, doc["delete"]);
  const saved = checkArray(errors, doc, [], "filters");
  const savedIds: { id: string; path: Path }[] = [];
  saved?.forEach((entry, i) => {
    const path = ["filters", i];
    if (!isObject(entry)) {
      errors.add(path, "type", "A saved filter must be a JSON object.", 'Use { "id", "name", "condition": <condition> } (RFC 0009 item 5).');
      return;
    }
    checkKeys(errors, entry, path, ["id", "name", "condition"], []);
    checkId(errors, entry, path, "id");
    checkNonEmptyString(errors, entry, path, "name");
    if (typeof entry["id"] === "string") savedIds.push({ id: entry["id"], path: [...path, "id"] });
    // The same checkCondition the view's own `filter` uses — nothing new in the language.
    checkCondition(errors, entry["condition"], [...path, "condition"], "filter");
  });
  reportDuplicates(errors, savedIds, "saved filter", "a table (each saved filter id once)");

  const filters = checkArray(errors, doc, [], "quickFilters");
  const filtered: { id: string; path: Path }[] = [];
  filters?.forEach((f, i) => {
    const path = ["quickFilters", i];
    if (!isObject(f)) {
      errors.add(path, "type", "A filter must be a JSON object.", 'Use { "field": "<field id>" }.');
      return;
    }
    checkKeys(errors, f, path, ["field"], ["default", "label", "placeholder"]);
    checkId(errors, f, path, "field");
    checkNonEmptyString(errors, f, path, "label");
    checkNonEmptyString(errors, f, path, "placeholder");
    if (typeof f["field"] === "string") filtered.push({ id: f["field"], path: [...path, "field"] });
  });
  reportDuplicates(errors, filtered, "filter", "a table's quick filters");
  checkNonEmptyString(errors, doc, [], "title");
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkId(errors, doc, [], "entity");
  checkRevision(errors, doc);
  checkNonEmptyString(errors, doc, [], "dataSource");

  const columns = checkArray(errors, doc, [], "columns");
  if (columns?.length === 0) errors.add(["columns"], "invalid-value", "A table needs at least one column.", 'Add { "field": "<field id>" }.');
  const shown: { id: string; path: Path }[] = [];
  columns?.forEach((column, i) => {
    const path = ["columns", i];
    if (!isObject(column)) {
      errors.add(path, "type", "A column must be a JSON object.", 'Use { "field": "<field id>" }.');
      return;
    }
    checkKeys(errors, column, path, ["field"], ["editable", "visibleWhen", "editableWhen", "compare", "sortable"]);
    checkId(errors, column, path, "field");
    checkSortableFlag(errors, column, path);
    checkCompare(errors, column, path);
    checkBoolean(errors, column, path, "editable");
    checkCondition(errors, column["visibleWhen"], [...path, "visibleWhen"], "viewer");
    checkCondition(errors, column["editableWhen"], [...path, "editableWhen"], "viewer");
    checkEditableWhen(errors, column, path);
    if (typeof column["field"] === "string") shown.push({ id: column["field"], path: [...path, "field"] });
  });
  reportDuplicates(errors, shown, "column", "a table (each field appears once)");

  checkSort(errors, doc, "a table's sort");
  checkSortAgainstSortable(errors, doc, columns);
  checkTableGroupBy(errors, doc);

  checkEmptyText(errors, doc, "table");
  const pageSize = doc["pageSize"];
  if (pageSize !== undefined && (typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > PAGE_SIZE_MAX)) {
    errors.add(["pageSize"], "invalid-value", `"pageSize" must be a whole number from 1 to ${PAGE_SIZE_MAX}.`, "Use e.g. 25.");
  } else if (typeof pageSize === "number" && pageSize > PROTOCOL_LIMIT_MAX) {
    errors.warn(["pageSize"], `"pageSize" ${pageSize} is more than the ${PROTOCOL_LIMIT_MAX} records a records-protocol server answers in one read, so such a server refuses the request.`, `Use ${PROTOCOL_LIMIT_MAX} or less.`);
  }
}

/** Shape of a `sort` array: { field, via?, dir? } entries, each key once. A `via` names the reference field the key sorts through (card 116). */
function checkSort(errors: Errors, doc: JsonObject, scope: string): void {
  const sort = checkArray(errors, doc, [], "sort");
  const sorted: { id: string; path: Path }[] = [];
  sort?.forEach((key, i) => {
    const path = ["sort", i];
    if (!isObject(key)) {
      errors.add(path, "type", "A sort key must be a JSON object.", 'Use { "field": "<field id>", "dir": "asc" }, plus "via": "<reference field id>" to sort by a field of the record it points to.');
      return;
    }
    checkKeys(errors, key, path, ["field", "dir"], ["via"]);
    checkId(errors, key, path, "field");
    checkId(errors, key, path, "via");
    if (key["dir"] !== undefined && key["dir"] !== "asc" && key["dir"] !== "desc") {
      errors.add([...path, "dir"], "invalid-value", `Unknown sort direction ${JSON.stringify(key["dir"])}.`, 'Use "asc" or "desc".');
    }
    // A via key sorts a field of the referenced record, so it never repeats a plain key on the
    // same field id, and two via keys repeat only when both the reference and the field match.
    if (typeof key["field"] === "string") {
      const via = typeof key["via"] === "string" ? key["via"] : undefined;
      sorted.push({ id: via === undefined ? key["field"] : `${via}.${key["field"]}`, path: [...path, "field"] });
    }
  });
  reportDuplicates(errors, sorted, "sort", scope);
}

const CALENDAR_ID_KEYS = ["dateField", "titleField", "colorField", "doneField"] as const;

function validateCalendar(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "entity", "revision", "dataSource", "dateField"], ["title", "titleField", "detailFields", "colorField", "maxEntriesPerDay", "doneField", "filter", "sort", "modes", "weekStartsOn", "listStart", "editable", "editableWhen", "rowAction", "recordActions", "editForm", "editVisibleWhen", "params", "anchor", "chosen", "phoneLayout"]);
  checkParams(errors, doc);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkId(errors, doc, [], "entity");
  checkRevision(errors, doc);
  checkNonEmptyString(errors, doc, [], "dataSource");
  checkNonEmptyString(errors, doc, [], "title");
  for (const key of CALENDAR_ID_KEYS) checkId(errors, doc, [], key);
  checkCondition(errors, doc["filter"], ["filter"], "filter");
  checkRowAction(errors, doc["rowAction"]);
  checkRecordActions(errors, doc["recordActions"]);
  checkEditFormKeys(errors, doc);
  checkSort(errors, doc, "a calendar's sort");
  checkBoolean(errors, doc, [], "editable");
  checkCondition(errors, doc["editableWhen"], ["editableWhen"], "viewer");
  checkEditableWhen(errors, doc, []);

  const cap = doc["maxEntriesPerDay"];
  if (cap !== undefined && (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > CALENDAR_MAX_ENTRIES_PER_DAY_MAX)) {
    errors.add(["maxEntriesPerDay"], "invalid-value", `maxEntriesPerDay must be an integer from 1 to ${CALENDAR_MAX_ENTRIES_PER_DAY_MAX} (default ${CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT}).`, "Use a whole day-cell count in that range.");
  }

  const details = checkArray(errors, doc, [], "detailFields");
  if (details) {
    if (details.length > CALENDAR_DETAIL_FIELDS_MAX) {
      errors.add(["detailFields"], "invalid-value", `A calendar shows at most ${CALENDAR_DETAIL_FIELDS_MAX} detail fields, but ${details.length} are listed.`, `Remove ${details.length - CALENDAR_DETAIL_FIELDS_MAX}.`);
    }
    const seen = new Set<string>();
    details.forEach((d, i) => {
      if (typeof d !== "string") errors.add(["detailFields", i], "type", "A detail field must be a field id string.", ID_HINT);
      else if (!ID_PATTERN.test(d)) errors.add(["detailFields", i], "invalid-value", `${JSON.stringify(d)} is not a valid id.`, ID_HINT);
      else if (seen.has(d)) errors.add(["detailFields", i], "invalid-value", `Detail field "${d}" is listed twice.`, "Remove the duplicate.");
      else seen.add(d);
    });
  }

  const modes = checkArray(errors, doc, [], "modes");
  if (modes) {
    if (modes.length === 0) errors.add(["modes"], "invalid-value", "A calendar needs at least one mode.", `Use e.g. ["month", "week"]. Allowed: ${CALENDAR_MODES.join(", ")}.`, [...CALENDAR_MODES]);
    const seen = new Set<unknown>();
    modes.forEach((m, i) => {
      if (!isCalendarMode(m)) {
        // The N-day family is spelled "<n>day"; a bare "day" or an n outside
        // 1-6 is a typo of it, so the hint names the family rather than
        // claiming it is an unknown word (RFC 0004 amendment, 2026-10-31).
        const looksLikeNDay = typeof m === "string" && /^\d*day$/.test(m);
        errors.add(
          ["modes", i],
          "invalid-value",
          `Unknown calendar mode ${JSON.stringify(m)}.`,
          looksLikeNDay
            ? 'The rolling periods are "1day" through "6day" (n consecutive days from the anchor). "7day" is refused as confusable with "week", which aligns to weekStartsOn.'
            : `Use one of: ${CALENDAR_MODES.join(", ")}.`,
          [...CALENDAR_MODES],
        );
      } else if (seen.has(m)) {
        errors.add(["modes", i], "invalid-value", `Mode ${JSON.stringify(m)} is listed twice.`, "Remove the duplicate.");
      } else seen.add(m);
    });
  }

  const weekStartsOn = doc["weekStartsOn"];
  if (weekStartsOn !== undefined) {
    if (typeof weekStartsOn !== "number") errors.add(["weekStartsOn"], "type", '"weekStartsOn" must be a number.', "Use 0 (Sunday) to 6 (Saturday); 1 is Monday.");
    else if (!isWhole(weekStartsOn, 0, 6)) errors.add(["weekStartsOn"], "invalid-value", `weekStartsOn ${weekStartsOn} is not a whole number from 0 to 6.`, "Use 0 (Sunday) to 6 (Saturday); 1 is Monday.");
  }

  // RFC 0004 amendment (2026-10-31): where the phone list starts. Absent
  // means "period", which is byte-identical to the pre-amendment behaviour.
  const listStart = doc["listStart"];
  if (listStart !== undefined && !CALENDAR_LIST_STARTS.some((s) => s === listStart)) {
    errors.add(["listStart"], "invalid-value", `Unknown listStart ${JSON.stringify(listStart)}.`, `Use one of: ${CALENDAR_LIST_STARTS.join(", ")} — or remove the key to get "period".`, [...CALENDAR_LIST_STARTS]);
  }

  // RFC 0013 item 18 (2026-12-31): what a phone shows in place of the day list.
  // Absent means "list", which is byte-identical to the pre-item behaviour.
  const phoneLayout = doc["phoneLayout"];
  if (phoneLayout !== undefined && !CALENDAR_PHONE_LAYOUTS.some((s) => s === phoneLayout)) {
    errors.add(["phoneLayout"], "invalid-value", `Unknown phoneLayout ${JSON.stringify(phoneLayout)}.`, `Use one of: ${CALENDAR_PHONE_LAYOUTS.join(", ")} — or remove the key to get "list".`, [...CALENDAR_PHONE_LAYOUTS]);
  }
}

/** RFC 0013 item 10 (tables) and item 18 (boards): the empty-state text, 1 to TABLE_EMPTY_TEXT_MAX characters. */
function checkEmptyText(errors: Errors, doc: JsonObject, what: "table" | "board"): void {
  const emptyText = doc["emptyText"];
  if (emptyText === undefined) return;
  if (typeof emptyText !== "string" || emptyText.trim() === "") {
    errors.add(["emptyText"], "type", '"emptyText" must be non-empty text.', what === "table"
      ? 'Say what the empty table means, e.g. "Nothing logged on this day.", or remove it.'
      : 'Say what the empty board means, e.g. "Nothing to do today.", or remove it.');
  } else if (emptyText.length > TABLE_EMPTY_TEXT_MAX) {
    errors.add(["emptyText"], "invalid-value", `"emptyText" is limited to ${TABLE_EMPTY_TEXT_MAX} characters.`, "Shorten it.");
  }
}

function validateBoard(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "entity", "revision", "dataSource", "groupBy"], ["title", "titleField", "cardFields", "emptyText", "filter", "sort", "editable", "editableWhen", "rowAction", "recordActions", "columnsFrom", "doneField", "editForm", "editVisibleWhen", "params"]);
  checkParams(errors, doc);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkId(errors, doc, [], "entity");
  checkRevision(errors, doc);
  checkNonEmptyString(errors, doc, [], "dataSource");
  checkNonEmptyString(errors, doc, [], "title");
  checkId(errors, doc, [], "titleField");
  checkId(errors, doc, [], "doneField");
  checkCondition(errors, doc["filter"], ["filter"], "filter");
  checkRowAction(errors, doc["rowAction"]);
  checkRecordActions(errors, doc["recordActions"]);
  checkEditFormKeys(errors, doc);
  checkSort(errors, doc, "a board's sort");
  checkEmptyText(errors, doc, "board");
  checkBoolean(errors, doc, [], "editable");
  checkCondition(errors, doc["editableWhen"], ["editableWhen"], "viewer");
  checkEditableWhen(errors, doc, []);

  const groupBy = checkArray(errors, doc, [], "groupBy");
  if (groupBy) {
    if (groupBy.length === 0) errors.add(["groupBy"], "invalid-value", "A board needs at least one grouping.", 'Add { "field": "<field id>" }.');
    else if (groupBy.length > BOARD_GROUP_BY_MAX) errors.add(["groupBy"], "invalid-value", `A board allows at most ${BOARD_GROUP_BY_MAX} groupings, but ${groupBy.length} are listed.`, `Remove ${groupBy.length - BOARD_GROUP_BY_MAX}.`);
    const seen = new Set<string>();
    groupBy.forEach((g, i) => {
      const path: Path = ["groupBy", i];
      if (!isObject(g)) {
        errors.add(path, "type", "A grouping must be a JSON object.", 'Use { "field": "<field id>" }.');
        return;
      }
      checkKeys(errors, g, path, ["field"], []);
      checkId(errors, g, path, "field");
      const field = g["field"];
      if (typeof field === "string" && ID_PATTERN.test(field)) {
        if (seen.has(field)) errors.add([...path, "field"], "invalid-value", `Grouping field "${field}" is listed twice.`, "Remove the duplicate.");
        else seen.add(field);
      }
    });
  }

  const cardFields = checkArray(errors, doc, [], "cardFields");
  if (cardFields) {
    if (cardFields.length > BOARD_CARD_FIELDS_MAX) {
      errors.add(["cardFields"], "invalid-value", `A board shows at most ${BOARD_CARD_FIELDS_MAX} card fields, but ${cardFields.length} are listed.`, `Remove ${cardFields.length - BOARD_CARD_FIELDS_MAX}.`);
    }
    const seen = new Set<string>();
    cardFields.forEach((d, i) => {
      if (typeof d !== "string") errors.add(["cardFields", i], "type", "A card field must be a field id string.", ID_HINT);
      else if (!ID_PATTERN.test(d)) errors.add(["cardFields", i], "invalid-value", `${JSON.stringify(d)} is not a valid id.`, ID_HINT);
      else if (seen.has(d)) errors.add(["cardFields", i], "invalid-value", `Card field "${d}" is listed twice.`, "Remove the duplicate.");
      else seen.add(d);
    });
  }
}

const ROW_ACTION_HINT = 'Use { "open": "<view id>", "bind": [{ "field": "<field here>", "to": "<field on the target table>" }] }, or bind { "field", "param" } to hand the row\'s values to any view.';

function checkRowAction(errors: Errors, value: unknown): void {
  if (value === undefined) return;
  const path: Path = ["rowAction"];
  if (!isObject(value)) {
    errors.add(path, "type", "A rowAction must be a JSON object.", ROW_ACTION_HINT);
    return;
  }
  // `edit: true` was proposed in RFC 0003; editing a record in a form is the table's `editForm` instead.
  if ("edit" in value) errors.add([...path, "edit"], "unknown-property", 'A rowAction has no "edit" key.', 'To open a record in a form for editing, set "editForm": "<form view id>" on the table (a form over the same entity). rowAction opens another table, scoped by "bind".');
  checkKeys(errors, Object.fromEntries(Object.entries(value).filter(([k]) => k !== "edit")), path, ["open", "bind"], ["label", "mode", "visibleWhen"]);
  const label = value["label"];
  if (label !== undefined && (typeof label !== "string" || label.trim() === "" || label.length > ROW_ACTION_LABEL_MAX)) {
    errors.add([...path, "label"], "invalid-value", `"label" must be 1 to ${ROW_ACTION_LABEL_MAX} characters of text.`, "Use a short fixed word or two, such as \"Log sets\". Record values cannot be put inside it: the control's accessible name already names the record.");
  }
  checkId(errors, value, path, "open");
  checkCondition(errors, value["visibleWhen"], [...path, "visibleWhen"], "viewer");
  if (value["mode"] !== undefined && !ROW_ACTION_MODES.some((m) => m === value["mode"])) {
    errors.add([...path, "mode"], "invalid-value", `Unsupported rowAction mode ${JSON.stringify(value["mode"])}.`, `Use "replace" (the only mode so far; "dialog" is planned). Allowed: ${ROW_ACTION_MODES.join(", ")}.`, [...ROW_ACTION_MODES]);
  }
  const bind = checkArray(errors, value, path, "bind");
  if (bind?.length === 0) errors.add([...path, "bind"], "invalid-value", "A rowAction needs at least one binding.", 'Add { "field": "<field here>", "to": "<field on the target>" }.');
  const targets: { id: string; path: Path }[] = [];
  const kinds = new Set<"to" | "param">();
  bind?.forEach((b, i) => {
    const bpath = [...path, "bind", i];
    if (!isObject(b)) {
      errors.add(bpath, "type", "A binding must be a JSON object.", 'Use { "field": "<field here>", "to": "<field on the target>" } or { "field": "<field here>", "param": "<param of the target>" }.');
      return;
    }
    if ("to" in b && "param" in b) {
      errors.add(bpath, "invalid-value", 'A binding has "to" or "param", not both.', 'Keep "to" to filter a table opened in place, or "param" to hand the value to a view the host shows.');
      return;
    }
    const kind = "param" in b ? "param" : "to";
    kinds.add(kind);
    checkKeys(errors, b, bpath, ["field", kind], []);
    checkId(errors, b, bpath, "field");
    checkId(errors, b, bpath, kind);
    const target = b[kind];
    if (typeof target === "string") targets.push({ id: target, path: [...bpath, kind] });
  });
  if (kinds.size > 1) {
    errors.add([...path, "bind"], "invalid-value", 'A rowAction uses one kind of binding, but this one mixes "to" and "param".', 'Use "to" in every binding (a table opens in place with Back), or "param" in every binding (the host shows the view, which declares those params).');
  } else if (kinds.has("param") && value["mode"] !== undefined) {
    errors.add([...path, "mode"], "invalid-value", '"mode" does not apply to "param" bindings: the host decides how the view is shown.', 'Remove "mode".');
  }
  reportDuplicates(errors, targets, "binding", kinds.has("param") ? "a rowAction (each param is bound once)" : "a rowAction (each target field is bound once)");
}

function validateDashboard(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "revision", "tabs"], ["title", "params"]);
  checkParams(errors, doc);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkRevision(errors, doc);
  checkNonEmptyString(errors, doc, [], "title");

  const tabs = checkArray(errors, doc, [], "tabs");
  if (tabs?.length === 0) errors.add(["tabs"], "invalid-value", "A dashboard needs at least one tab.", 'Add { "id", "title", "items" }.');
  const tabIds: { id: string; path: Path }[] = [];
  tabs?.forEach((tab, i) => {
    const path = ["tabs", i];
    if (!isObject(tab)) {
      errors.add(path, "type", "A tab must be a JSON object.", 'Use { "id", "title", "items" }.');
      return;
    }
    checkKeys(errors, tab, path, ["id", "title", "items"], ["columns", "visibleWhen"]);
    checkCondition(errors, tab["visibleWhen"], [...path, "visibleWhen"], "viewer");
    checkId(errors, tab, path, "id");
    checkNonEmptyString(errors, tab, path, "title");
    if (typeof tab["id"] === "string") tabIds.push({ id: tab["id"], path: [...path, "id"] });
    const columns = tab["columns"] === undefined ? GRID_COLUMNS_DEFAULT : tab["columns"];
    if (!isWhole(columns, 1, MAX_GRID_COLUMNS)) {
      errors.add([...path, "columns"], "invalid-value", `"columns" must be a whole number from 1 to ${MAX_GRID_COLUMNS}.`, "Use e.g. 12.");
    }
    const items = checkArray(errors, tab, path, "items");
    const itemIds: { id: string; path: Path }[] = [];
    const placed: Rect[] = [];
    items?.forEach((item, j) => {
      const itemPath = [...path, "items", j];
      if (!isObject(item)) {
        errors.add(itemPath, "type", "A grid item must be a JSON object.", 'Use { "id", "x", "y", "w", "h", "widget": "view", "view": "<view id>" }.');
        return;
      }
      if (validateGridItem(errors, item, itemPath, typeof columns === "number" ? columns : GRID_COLUMNS_DEFAULT)) {
        placed.push({ x: item["x"] as number, y: item["y"] as number, w: item["w"] as number, h: item["h"] as number, index: j, name: typeof item["id"] === "string" ? `"${item["id"]}"` : `item ${j}` });
      }
      if (typeof item["id"] === "string") itemIds.push({ id: item["id"], path: [...itemPath, "id"] });
    });
    reportDuplicates(errors, itemIds, "grid item", "a tab");
    if (items?.length === 0) errors.warn([...path, "items"], `Tab ${JSON.stringify(tab["title"] ?? tab["id"])} has no widgets.`, "Add a widget or remove the tab.");
    for (const [a, b] of overlaps(placed)) {
      errors.add([...path, "items", b.index], "invalid-value", `${b.name} would overlap ${a.name}.`, "Move or resize one of them.");
    }
  });
  reportDuplicates(errors, tabIds, "tab", "a dashboard");
}

const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Validates one grid item; true when its position is usable for the overlap check. */
function validateGridItem(errors: Errors, item: JsonObject, path: Path, columns: number): boolean {
  const widget = item["widget"];
  const keys =
    widget === "count"
      ? { required: ["label", "view"], optional: ["filter"] }
      : widget === "stat"
        ? { required: ["label", "view", "measure"], optional: ["filter"] }
        : widget === "series"
          ? { required: ["label", "view", "groupBy", "measure", "display"], optional: ["sort", "limit", "filter"] }
          : { required: ["view"], optional: [] };
  checkKeys(errors, item, path, ["id", "x", "y", "w", "h", "widget", ...keys.required], [...keys.optional, "visibleWhen"]);
  checkCondition(errors, item["visibleWhen"], [...path, "visibleWhen"], "viewer");
  checkId(errors, item, path, "id");
  let usable = true;
  for (const { key, min } of GRID_ITEM_KEYS) {
    if (item[key] !== undefined && !isWhole(item[key], min, GRID_ITEM_MAX)) {
      errors.add([...path, key], "invalid-value", `"${key}" must be a whole number of at least ${min}.`, "Grid positions count columns and rows from 0.");
      usable = false;
    } else if (item[key] === undefined) usable = false;
  }
  if (usable && (item["x"] as number) + (item["w"] as number) > columns) {
    errors.add([...path, "w"], "invalid-value", `The item runs past the tab's ${columns} columns.`, "Reduce x or w.");
  }
  if (widget !== undefined && !WIDGET_TYPES.includes(widget as (typeof WIDGET_TYPES)[number])) {
    errors.add([...path, "widget"], "invalid-value", `Unknown widget ${JSON.stringify(widget)}.`, `Use one of: ${WIDGET_TYPES.join(", ")}.`);
  }
  checkId(errors, item, path, "view");
  if (widget === "count" || widget === "stat" || widget === "series") {
    checkNonEmptyString(errors, item, path, "label");
    checkCondition(errors, item["filter"], [...path, "filter"], "filter");
  }
  if (widget === "stat") checkMeasure(errors, item["measure"], [...path, "measure"]);
  if (widget === "series") checkSeries(errors, item, path);
  return usable;
}

const MEASURE_HINT = 'Use { "op": "count" }, { "op": "sum", "field": "<number field>" } or { "op": "sum", "product": ["<number field>", "<number field>"] }.';

const GROUP_BY_HINT = 'Use { "field": "<select, boolean, reference, text or date field>" }, optionally with "bucket": "day" | "week" | "month" (dates only).';
const SERIES_SORT_HINT = 'Use { "by": "group" | "value", "dir": "asc" | "desc" }, or leave "sort" out for group ascending.';

/**
 * Shape of a series widget's own properties (RFC 0001 slice 2): enums, the
 * closed `groupBy`/`sort` objects, and the `limit` bound. The measure reuses
 * stat's shape check. Which fields may group, bucket-on-date and the
 * date-sort rules are cross-document checks (card 43c).
 */
function checkSeries(errors: Errors, item: JsonObject, path: Path): void {
  const display = item["display"];
  if (display !== undefined && (typeof display !== "string" || !(SERIES_DISPLAYS as readonly string[]).includes(display))) {
    errors.add([...path, "display"], "invalid-value", `Unknown series display ${JSON.stringify(display)}.`, `Use one of: ${SERIES_DISPLAYS.join(", ")}.`, SERIES_DISPLAYS);
  }
  const groupBy = item["groupBy"];
  if (groupBy !== undefined) {
    if (!isObject(groupBy)) {
      errors.add([...path, "groupBy"], "type", "A groupBy must be a JSON object.", GROUP_BY_HINT);
    } else {
      checkKeys(errors, groupBy, [...path, "groupBy"], ["field"], ["bucket"]);
      checkId(errors, groupBy, [...path, "groupBy"], "field");
      const bucket = groupBy["bucket"];
      if (bucket !== undefined && (typeof bucket !== "string" || !(SERIES_BUCKETS as readonly string[]).includes(bucket))) {
        errors.add([...path, "groupBy", "bucket"], "invalid-value", `Unknown bucket ${JSON.stringify(bucket)}.`, `Use one of: ${SERIES_BUCKETS.join(", ")}.`, SERIES_BUCKETS);
      }
    }
  }
  const sort = item["sort"];
  if (sort !== undefined) {
    if (!isObject(sort)) {
      errors.add([...path, "sort"], "type", "A sort must be a JSON object.", SERIES_SORT_HINT);
    } else {
      checkKeys(errors, sort, [...path, "sort"], ["by", "dir"], []);
      const by = sort["by"];
      if (by !== undefined && (typeof by !== "string" || !(SERIES_SORT_BYS as readonly string[]).includes(by))) {
        errors.add([...path, "sort", "by"], "invalid-value", `Unknown sort "by" ${JSON.stringify(by)}.`, `Use one of: ${SERIES_SORT_BYS.join(", ")}.`, SERIES_SORT_BYS);
      }
      const dir = sort["dir"];
      if (dir !== undefined && (typeof dir !== "string" || !(SERIES_SORT_DIRS as readonly string[]).includes(dir))) {
        errors.add([...path, "sort", "dir"], "invalid-value", `Unknown sort "dir" ${JSON.stringify(dir)}.`, `Use one of: ${SERIES_SORT_DIRS.join(", ")}.`, SERIES_SORT_DIRS);
      }
    }
  }
  if (item["limit"] !== undefined && !isWhole(item["limit"], 1, SERIES_LIMIT_MAX)) {
    errors.add([...path, "limit"], "invalid-value", `"limit" must be a whole number from 1 to ${SERIES_LIMIT_MAX}.`, `Groups beyond the cap are dropped (the newest buckets are kept for a date series); the default is ${SERIES_LIMIT_DEFAULT}.`);
  }
  checkMeasure(errors, item["measure"], [...path, "measure"]);
}

/** Shape of a stat's measure: a closed union on `op`. Field ids and types are checked across the set. */
function checkMeasure(errors: Errors, value: unknown, path: Path): void {
  if (value === undefined) return; // reported as missing by checkKeys
  if (!isObject(value)) {
    errors.add(path, "type", "A measure must be a JSON object.", MEASURE_HINT);
    return;
  }
  const op = value["op"];
  if (op === undefined) {
    errors.add([...path, "op"], "required", 'Missing required property "op".', `Add "op": one of ${MEASURE_OPS.join(", ")}.`);
    return;
  }
  if (typeof op !== "string" || !(MEASURE_OPS as readonly string[]).includes(op)) {
    errors.add([...path, "op"], "invalid-value", `Unknown measure op ${JSON.stringify(op)}.`, `Use one of: ${MEASURE_OPS.join(", ")}.`, MEASURE_OPS);
    return;
  }
  const takesProduct = (MEASURE_PRODUCT_OPS as readonly string[]).includes(op);
  const keys = ["op", ...(op === "count" ? [] : takesProduct ? ["field", "product"] : ["field"])];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) errors.add([...path, key], "unknown-property", `"${op}" does not take "${key}".`, `Allowed here: ${keys.join(", ")}.`, keys);
  }
  if (op === "count") return;
  const hasField = "field" in value;
  const hasProduct = "product" in value;
  if (hasField && hasProduct) {
    errors.add([...path, "product"], "invalid-value", `"${op}" takes either "field" or "product", not both.`, "Remove one of them.");
  } else if (!hasField && !hasProduct) {
    errors.add([...path, "field"], "required", `Missing required property "field".`, takesProduct ? `Add "field", or "product": ["<number field>", "<number field>"].` : 'Add "field".');
  }
  if (hasField) checkId(errors, value, path, "field");
  if (hasProduct) {
    const product = value["product"];
    if (!Array.isArray(product) || product.length !== 2) {
      errors.add([...path, "product"], "invalid-value", '"product" must list exactly two field ids.', 'Use "product": ["<number field>", "<number field>"].');
    } else {
      product.forEach((id: unknown, i) => {
        if (typeof id !== "string") errors.add([...path, "product", i], "type", "A product operand must be a field id string.", ID_HINT);
        else if (!ID_PATTERN.test(id)) errors.add([...path, "product", i], "invalid-value", `${JSON.stringify(id)} is not a valid id.`, ID_HINT);
      });
    }
  }
}

type Rect = { x: number; y: number; w: number; h: number; index: number; name: string };

function overlaps(rects: readonly Rect[]): [Rect, Rect][] {
  const found: [Rect, Rect][] = [];
  rects.forEach((b, j) => {
    const a = rects.slice(0, j).find((a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
    if (a) found.push([a, b]);
  });
  return found;
}

// ---- conditions -----------------------------------------------------------

const isScalar = (v: unknown): boolean => typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean";
const CONDITION_HINT = 'Use e.g. { "op": "eq", "field": "exercise", "value": "Squat" }.';

/** The exact shape each op takes, so a hint shows the one the author is writing. */
const CONDITION_SHAPES: { readonly [K in ConditionOp]: string } = {
  eq: '{ "op": "eq", "field": "<field id>", "value": "Squat" }',
  neq: '{ "op": "neq", "field": "<field id>", "value": "Squat" }',
  gt: '{ "op": "gt", "field": "<field id>", "value": 100 }',
  gte: '{ "op": "gte", "field": "<field id>", "value": 100 }',
  lt: '{ "op": "lt", "field": "<field id>", "value": 100 }',
  lte: '{ "op": "lte", "field": "<field id>", "value": 100 }',
  in: '{ "op": "in", "field": "<field id>", "values": ["Squat", "Bench"] } (a list under "values")',
  contains: '{ "op": "contains", "field": "<field id>", "value": "text" }',
  empty: '{ "op": "empty", "field": "<field id>" }',
  notEmpty: '{ "op": "notEmpty", "field": "<field id>" }',
  and: '{ "op": "and", "conditions": [ <condition>, ... ] } (a list under "conditions")',
  or: '{ "op": "or", "conditions": [ <condition>, ... ] } (a list under "conditions")',
  not: '{ "op": "not", "condition": <condition> } (one condition under "condition")',
  viewerIn: '{ "op": "viewerIn", "fact": "<viewer fact id>", "values": ["editor", "owner"] } (a list under "values")',
  fieldEqFact: '{ "op": "fieldEqFact", "field": "<field id>", "fact": "<viewer fact id>" } (the record\'s value of "field" equals the viewer\'s value of the fact)',
};

/** Keys authors swap by one letter; an unknown one suggests its twin when that is what the op takes. */
const NEAR_MISSES: Readonly<Record<string, string>> = { value: "values", values: "value", condition: "conditions", conditions: "condition" };

/** Like checkKeys, with hints that show this op's exact shape and catch near misses. */
function checkConditionKeys(errors: Errors, obj: JsonObject, path: Path, op: ConditionOp, required: readonly string[]): void {
  const shape = `Use ${CONDITION_SHAPES[op]}.`;
  const allowed = ["op", ...required];
  // Unknown keys first: a near miss is usually why the required key is missing.
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    const twin = NEAR_MISSES[key];
    const message = twin !== undefined && allowed.includes(twin) ? `"${op}" takes "${twin}", not "${key}".` : `Unknown property "${key}" for "${op}".`;
    errors.add([...path, key], "unknown-property", message, shape, allowed);
  }
  for (const key of allowed) {
    if (!(key in obj)) errors.add([...path, key], "required", `Missing required property "${key}" for "${op}".`, shape);
  }
}

/**
 * Where a condition sits (RFC 0006): `any` takes record and viewer leaves (form
 * items), `viewer` only viewer leaves (places with no record), `filter` only
 * record leaves (a filter is sent to the server).
 */
type ConditionPlace = "any" | "viewer" | "filter";

/** Validates an optional condition (undefined is fine). */
function checkCondition(errors: Errors, value: unknown, path: Path, place: ConditionPlace = "any", depth = 0): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.add(path, "type", "A condition must be a JSON object.", CONDITION_HINT);
    return;
  }
  if (depth >= MAX_CONDITION_DEPTH) {
    errors.add(path, "invalid-value", `Conditions may nest at most ${MAX_CONDITION_DEPTH} levels.`, "Flatten it with and/or.");
    return;
  }
  const op = value["op"];
  if (place === "viewer" && typeof op === "string" && (CONDITION_OPS as readonly string[]).includes(op) && op !== "viewerIn" && op !== "and" && op !== "or" && op !== "not") {
    errors.add(path, "invalid-value", "Only viewer conditions are allowed here.", "Use op viewerIn, optionally inside and, or, not.");
    return;
  }
  switch (op) {
    case "viewerIn": {
      if (place === "filter") {
        errors.add(path, "invalid-value", "A filter cannot depend on the viewer.", "Filters are sent to the server. Scope records on the server, or hide this view with a viewer condition.");
        return;
      }
      checkConditionKeys(errors, value, path, op, ["fact", "values"]);
      checkId(errors, value, path, "fact");
      const values = checkArray(errors, value, path, "values");
      if (!values) return;
      if (values.length === 0 || values.length > VIEWER_FACT_VALUES_MAX) {
        errors.add([...path, "values"], "invalid-value", `"values" must list 1 to ${VIEWER_FACT_VALUES_MAX} values, but ${values.length} are listed.`, `Use ${CONDITION_SHAPES.viewerIn}.`);
      }
      const seen: unknown[] = [];
      values.forEach((v, i) => {
        if (typeof v !== "string" && typeof v !== "boolean") {
          errors.add([...path, "values", i], "type", "Each value must be text or true/false.", `Use ${CONDITION_SHAPES.viewerIn}.`);
        } else if (seen.includes(v)) {
          errors.add([...path, "values", i], "invalid-value", `Value ${JSON.stringify(v)} is listed twice.`, "Remove the duplicate.");
        } else seen.push(v);
      });
      return;
    }
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "contains":
      checkConditionKeys(errors, value, path, op, ["field", "value"]);
      checkId(errors, value, path, "field");
      if (value["value"] === undefined) return;
      if (isParamRef(value["value"])) {
        if (place !== "filter") {
          errors.add([...path, "value"], "invalid-value", "A param can only be read in a filter.", "Params go in a view's filter, a named filter, a widget's filter, a quick filter's default or a calendar's anchor. Here the condition decides what is offered, not what is queried.");
        } else checkParamRef(errors, value["value"], [...path, "value"]);
      } else if (isRelativeInstant(value["value"])) {
        if (op === "contains") {
          errors.add([...path, "value"], "type", '"contains" matches text, not a relative instant.', `Use ${CONDITION_SHAPES[op]}; relative instants work with ${RELATIVE_DATE_OPS.join(", ")} on datetime fields.`);
        } else {
          checkRelativeInstant(errors, value["value"], [...path, "value"]);
        }
      } else if (isRelativeDate(value["value"])) {
        if (op === "contains") {
          errors.add([...path, "value"], "type", '"contains" matches text, not a relative date.', `Use ${CONDITION_SHAPES[op]}; relative dates work with ${RELATIVE_DATE_OPS.join(", ")} on date fields.`);
        } else {
          checkRelativeDate(errors, value["value"], [...path, "value"]);
        }
      } else if (isPeriodStart(value["value"])) {
        if (op === "contains") {
          errors.add([...path, "value"], "type", '"contains" matches text, not the start of a period.', `Use ${CONDITION_SHAPES[op]}; { "startOf" } works with ${RELATIVE_DATE_OPS.join(", ")} on date and datetime fields.`);
        } else {
          checkPeriodStart(errors, value["value"], [...path, "value"]);
        }
      } else if (!(op === "contains" ? typeof value["value"] === "string" : isScalar(value["value"]))) {
        errors.add([...path, "value"], "type", `"value" must be ${op === "contains" ? "text" : "text, a number, true/false, { \"daysFromToday\": <whole number> }, { \"hoursFromNow\": <whole number> }, { \"startOf\": \"week\" } or { \"param\": \"<param id>\" }"}.`, `Use ${CONDITION_SHAPES[op]}.`);
      }
      return;
    case "in": {
      checkConditionKeys(errors, value, path, op, ["field", "values"]);
      checkId(errors, value, path, "field");
      const values = checkArray(errors, value, path, "values");
      values?.forEach((v, i) => {
        if (isPeriodStart(v)) {
          errors.add([...path, "values", i], "type", '"in" lists fixed values; { "startOf" } is not allowed here, because nothing would resolve it.', `Use ${CONDITION_SHAPES.in} with fixed values, or compare with gte/lt and { "startOf": "week" } on a date or datetime field.`);
        } else if (isRelativeDate(v) || isRelativeInstant(v)) {
          errors.add([...path, "values", i], "type", '"in" lists fixed values; a relative date or instant is not allowed here.', `Use ${CONDITION_SHAPES.in} with fixed values, or compare with gte/lte and { "daysFromToday": N } on a date field.`);
        } else if (!isScalar(v)) {
          errors.add([...path, "values", i], "type", "Each value must be text, a number or true/false.", `Use ${CONDITION_SHAPES.in}.`);
        }
      });
      return;
    }
    case "fieldEqFact": {
      // RFC 0009 item 1: names a field AND a fact; reuses eq's type rules (set pass).
      if (place === "filter") {
        errors.add(path, "invalid-value", "A filter cannot depend on the viewer.", "Filters are sent to the server. Scope records on the server, or hide this view with a viewer condition.");
        return;
      }
      checkConditionKeys(errors, value, path, op, ["field", "fact"]);
      checkId(errors, value, path, "field");
      checkId(errors, value, path, "fact");
      return;
    }
    case "empty":
    case "notEmpty":
      checkConditionKeys(errors, value, path, op, ["field"]);
      checkId(errors, value, path, "field");
      return;
    case "and":
    case "or": {
      checkConditionKeys(errors, value, path, op, ["conditions"]);
      const list = checkArray(errors, value, path, "conditions");
      list?.forEach((c, i) => checkCondition(errors, c, [...path, "conditions", i], place, depth + 1));
      return;
    }
    case "not":
      checkConditionKeys(errors, value, path, op, ["condition"]);
      checkCondition(errors, value["condition"], [...path, "condition"], place, depth + 1);
      return;
    case undefined:
      errors.add([...path, "op"], "required", 'Missing required property "op".', `Add "op": one of ${CONDITION_OPS.join(", ")}.`);
      return;
    default:
      errors.add(
        [...path, "op"],
        "invalid-value",
        `Unknown condition op ${JSON.stringify(op)}.`,
        `Use one of: ${CONDITION_OPS.join(", ")}.`,
        CONDITION_OPS,
      );
  }
}

/** A relative date is exactly { daysFromToday: <whole number within +-MAX_RELATIVE_DAYS> }. */
function checkRelativeDate(errors: Errors, value: object, path: Path): void {
  const obj = value as JsonObject;
  const shape = 'Use { "daysFromToday": 0 } for today, -7 for a week ago, 1 for tomorrow.';
  for (const key of Object.keys(obj)) {
    if (key !== "daysFromToday") errors.add([...path, key], "unknown-property", `Unknown property "${key}" in a relative date.`, shape, ["daysFromToday"]);
  }
  const days = obj["daysFromToday"];
  if (typeof days !== "number" || !Number.isInteger(days)) {
    errors.add([...path, "daysFromToday"], "type", '"daysFromToday" must be a whole number.', shape);
  } else if (Math.abs(days) > MAX_RELATIVE_DAYS) {
    errors.add([...path, "daysFromToday"], "invalid-value", `"daysFromToday" ${days} is out of range.`, `Use a whole number from -${MAX_RELATIVE_DAYS} to ${MAX_RELATIVE_DAYS}.`);
  }
}

/** The start of a period is exactly { startOf: <unit>, offset?: <whole number of those units> }. */
function checkPeriodStart(errors: Errors, value: object, path: Path): void {
  const obj = value as JsonObject;
  const shape = 'Use { "startOf": "week" } for this Monday, { "startOf": "month", "offset": -1 } for the first of last month.';
  for (const key of Object.keys(obj)) {
    if (key !== "startOf" && key !== "offset") errors.add([...path, key], "unknown-property", `Unknown property "${key}" in the start of a period.`, shape, ["startOf", "offset"]);
  }
  const unit = PERIOD_UNITS.find((u) => u === obj["startOf"]);
  if (unit === undefined) {
    errors.add([...path, "startOf"], "invalid-value", `"startOf" must be one of ${PERIOD_UNITS.join(", ")}.`, shape, PERIOD_UNITS);
  }
  const offset = obj["offset"];
  if (offset === undefined) return;
  if (typeof offset !== "number" || !Number.isInteger(offset)) {
    errors.add([...path, "offset"], "type", '"offset" must be a whole number.', shape);
  } else if (unit !== undefined && Math.abs(offset) > MAX_PERIOD_OFFSETS[unit]) {
    errors.add([...path, "offset"], "invalid-value", `"offset" ${offset} is out of range.`, `Use a whole number from -${MAX_PERIOD_OFFSETS[unit]} to ${MAX_PERIOD_OFFSETS[unit]} for "${unit}".`);
  }
}

/** A relative instant is exactly { hoursFromNow: <whole number within +-MAX_RELATIVE_HOURS> }. */
function checkRelativeInstant(errors: Errors, value: object, path: Path): void {
  const obj = value as JsonObject;
  const shape = 'Use { "hoursFromNow": -24 } for a day ago, 0 for now, 2 for in two hours.';
  for (const key of Object.keys(obj)) {
    if (key !== "hoursFromNow") errors.add([...path, key], "unknown-property", `Unknown property "${key}" in a relative instant.`, shape, ["hoursFromNow"]);
  }
  const hours = obj["hoursFromNow"];
  if (typeof hours !== "number" || !Number.isInteger(hours)) {
    errors.add([...path, "hoursFromNow"], "type", '"hoursFromNow" must be a whole number.', shape);
  } else if (Math.abs(hours) > MAX_RELATIVE_HOURS) {
    errors.add([...path, "hoursFromNow"], "invalid-value", `"hoursFromNow" ${hours} is out of range.`, `Use a whole number from -${MAX_RELATIVE_HOURS} to ${MAX_RELATIVE_HOURS}.`);
  }
}

/** True when a raw condition contains a `viewerIn` leaf anywhere (shape not required to be valid). */
function containsViewerLeaf(value: unknown, depth = 0): boolean {
  if (!isObject(value) || depth > MAX_CONDITION_DEPTH) return false;
  if (value["op"] === "viewerIn" || value["op"] === "fieldEqFact") return true;
  if (Array.isArray(value["conditions"])) return value["conditions"].some((c: unknown) => containsViewerLeaf(c, depth + 1));
  return containsViewerLeaf(value["condition"], depth + 1);
}

/** Checks a column's `compare` (RFC 0007): exactly one of `to` and `field`, and not on an editable column. Field types are checked in the set pass. */
function checkCompare(errors: Errors, column: JsonObject, path: Path): void {
  const compare = column["compare"];
  if (compare === undefined) return;
  const cpath = [...path, "compare"];
  if (!isObject(compare)) {
    errors.add(cpath, "type", '"compare" must be an object.', 'Use { "to": "previousRow" } or { "field": "<text field id>" }.');
    return;
  }
  checkKeys(errors, compare, cpath, [], ["to", "field"]);
  const hasTo = compare["to"] !== undefined;
  const hasField = compare["field"] !== undefined;
  if (hasTo && hasField) {
    errors.add(cpath, "invalid-value", '"compare" takes "to" or "field", not both.', 'Keep one: { "to": "previousRow" } or { "field": "<text field id>" }.');
  } else if (!hasTo && !hasField && Object.keys(compare).every((k) => k === "to" || k === "field")) {
    errors.add(cpath, "required", '"compare" needs "to" or "field".', 'Use { "to": "previousRow" } or { "field": "<text field id>" }.');
  }
  if (hasTo && !COMPARE_NEIGHBOURS.some((n) => n === compare["to"])) {
    errors.add([...cpath, "to"], "invalid-value", `Unknown neighbour ${JSON.stringify(compare["to"])}.`, `Use one of: ${COMPARE_NEIGHBOURS.join(", ")}.`, COMPARE_NEIGHBOURS);
  }
  checkId(errors, compare, cpath, "field");
  if (column["editable"] === true) {
    errors.add(cpath, "invalid-value", "A column that compares cannot also be editable.", "An edited cell has no meaningful diff. Remove compare or editable.");
  }
}

/** `editableWhen` only narrows `editable: true`, so it needs it (RFC 0006). */
function checkEditableWhen(errors: Errors, owner: JsonObject, path: Path): void {
  if (owner["editableWhen"] !== undefined && owner["editable"] !== true) {
    errors.add([...path, "editableWhen"], "invalid-value", `"editableWhen" has no effect while "editable" is not true.`, "editableWhen only narrows editable: true. Set editable to true or remove editableWhen.");
  }
}

// ---- viewer document ------------------------------------------------------

function validateViewer(errors: Errors, doc: JsonObject): void {
  checkKeys(errors, doc, [], ["kind", "specVersion", "id", "revision", "facts"], []);
  checkSpecVersion(errors, doc);
  checkId(errors, doc, [], "id");
  checkRevision(errors, doc);

  const facts = checkArray(errors, doc, [], "facts");
  if (!facts) return;
  if (facts.length === 0 || facts.length > VIEWER_FACTS_MAX) {
    errors.add(["facts"], "invalid-value", `A viewer declares 1 to ${VIEWER_FACTS_MAX} facts, but ${facts.length} are listed.`, facts.length === 0 ? 'Add a fact, e.g. { "id": "beta", "label": "Beta features", "type": "boolean", "default": false }.' : `Remove ${facts.length - VIEWER_FACTS_MAX}.`);
  }
  const seen = new Set<string>();
  facts.forEach((fact, i) => {
    const path: Path = ["facts", i];
    if (!isObject(fact)) {
      errors.add(path, "type", "A fact must be a JSON object.", 'Use { "id", "label", "type", "default" }.');
      return;
    }
    validateViewerFact(errors, fact, path);
    const id = fact["id"];
    if (typeof id === "string" && ID_PATTERN.test(id)) {
      if (seen.has(id)) errors.add([...path, "id"], "invalid-value", `Fact "${id}" is declared twice.`, "Fact ids are unique; rename or remove this one.");
      else seen.add(id);
    }
  });
}

const VIEWER_DEFAULT_HINT = "The value a viewer gets when the host says nothing; pick the least-privileged one.";

function validateViewerFact(errors: Errors, fact: JsonObject, path: Path): void {
  checkKeys(errors, fact, path, ["id", "label", "type"], ["options", "default"]);
  checkId(errors, fact, path, "id");
  checkNonEmptyString(errors, fact, path, "label");
  const type = fact["type"];
  if (type !== undefined && !VIEWER_FACT_TYPES.some((t) => t === type)) {
    errors.add([...path, "type"], "invalid-value", `Unknown viewer fact type ${JSON.stringify(type)}.`, `Use one of: ${VIEWER_FACT_TYPES.join(", ")}.`, VIEWER_FACT_TYPES);
    return;
  }
  const dflt = fact["default"];
  if (type === "boolean") {
    if ("options" in fact) errors.add([...path, "options"], "unknown-property", 'A boolean fact has no "options".', "Remove options.");
    if (dflt === undefined) errors.add([...path, "default"], "required", 'Missing required property "default".', VIEWER_DEFAULT_HINT);
    else if (typeof dflt !== "boolean") errors.add([...path, "default"], "type", 'A boolean fact\'s "default" must be true or false.', "Use true or false (without quotes).");
    return;
  }
  let values: readonly string[] | undefined;
  if (type === "select") {
    const options = fact["options"];
    const opath = [...path, "options"];
    if (options === undefined) errors.add(opath, "required", 'A select fact needs "options".', 'Add "options": { "source": "static", "values": ["viewer", "editor"] }.');
    else if (!isObject(options)) errors.add(opath, "type", '"options" must be an object.', 'Use { "source": "static", "values": ["viewer", "editor"] }.');
    else {
      checkKeys(errors, options, opath, ["source", "values"], []);
      if (options["source"] !== undefined && options["source"] !== "static") {
        errors.add([...opath, "source"], "invalid-value", `Unknown options source ${JSON.stringify(options["source"])}.`, 'Use "static".');
      }
      const list = checkArray(errors, options, opath, "values");
      if (list) {
        if (list.length < VIEWER_FACT_VALUES_MIN || list.length > VIEWER_FACT_VALUES_MAX) {
          errors.add([...opath, "values"], "invalid-value", `A select fact lists ${VIEWER_FACT_VALUES_MIN} to ${VIEWER_FACT_VALUES_MAX} values, but ${list.length} are listed.`, list.length < VIEWER_FACT_VALUES_MIN ? "Add a value, or make this a boolean fact." : `Remove ${list.length - VIEWER_FACT_VALUES_MAX}.`);
        }
        const seenValues = new Set<string>();
        list.forEach((v, j) => {
          const vpath = [...opath, "values", j];
          const value = typeof v === "string" ? v : isObject(v) && typeof v["value"] === "string" ? v["value"] : undefined;
          if (value === undefined || value.trim() === "") {
            errors.add(vpath, "invalid-value", "Each value must be non-empty text or { \"value\", \"label?\", \"color?\" }.", "Remove it or give it a name.");
            return;
          }
          if (seenValues.has(value)) errors.add(vpath, "invalid-value", `Value "${value}" is listed twice.`, "Remove the duplicate.");
          else seenValues.add(value);
          if (!isObject(v)) return;
          checkKeys(errors, v, vpath, ["value"], ["label", "color"]);
          checkBoundedLabel(errors, v, vpath, "label");
          if (v["color"] !== undefined && (typeof v["color"] !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v["color"]))) {
            errors.add([...vpath, "color"], "invalid-value", 'Option color must be "#RRGGBB".', `Got ${JSON.stringify(v["color"])}. Use six hex digits with a leading #.`);
          }
          else if (v["color"] !== undefined) warnOffPalette(errors, v["color"] as string, [...vpath, "color"]);
        });
        values = list.map((v) => (typeof v === "string" ? v : isObject(v) && typeof v["value"] === "string" ? v["value"] : "")).filter((s) => s !== "");
      }
    }
    if (dflt === undefined) errors.add([...path, "default"], "required", 'Missing required property "default".', VIEWER_DEFAULT_HINT);
    else if (typeof dflt !== "string") errors.add([...path, "default"], "type", 'A select fact\'s "default" must be one of its values (text).', "Use one of options.values.");
    else if (values && !values.includes(dflt)) {
      errors.add([...path, "default"], "invalid-value", `Default ${JSON.stringify(dflt)} is not one of the fact's values.`, `Use one of: ${values.join(", ")}.`, values);
    }
  }
}

// ---- checks ---------------------------------------------------------------

function isFieldType(value: unknown): value is FieldType {
  return FIELD_TYPES.some((t) => t === value);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reports missing required properties and any property not listed. */
function checkKeys(errors: Errors, obj: JsonObject, path: Path, required: readonly string[], optional: readonly string[]): void {
  for (const key of required) {
    if (!(key in obj)) errors.add([...path, key], "required", `Missing required property "${key}".`, `Add "${key}".`);
  }
  const allowed = [...required, ...optional];
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      errors.add([...path, key], "unknown-property", `Unknown property "${key}".`, `Remove it. Allowed here: ${allowed.join(", ")}.`);
    }
  }
}

function checkSpecVersion(errors: Errors, doc: JsonObject): void {
  const v = doc["specVersion"];
  if (v === undefined) return;
  if (typeof v !== "number") {
    errors.add(["specVersion"], "type", '"specVersion" must be a number.', `Use ${SPEC_VERSION}.`);
  } else if (!SUPPORTED_SPEC_VERSIONS.some((s) => s === v)) {
    errors.add(
      ["specVersion"],
      "unsupported-spec-version",
      `specVersion ${v} is not supported.`,
      `Use specVersion ${SPEC_VERSION} (older documents are upgraded with migrate()).`,
    );
  }
}

function checkId(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v === undefined) return;
  if (typeof v !== "string") {
    errors.add([...path, key], "type", `"${key}" must be a string.`, ID_HINT);
  } else if (!ID_PATTERN.test(v)) {
    errors.add([...path, key], "invalid-value", `${JSON.stringify(v)} is not a valid id.`, ID_HINT);
  }
}

function checkRevision(errors: Errors, doc: JsonObject): void {
  const v = doc["revision"];
  if (v === undefined) return;
  if (typeof v !== "number") {
    errors.add(["revision"], "type", '"revision" must be a number.', "Use a whole number, starting at 1.");
  } else if (!Number.isInteger(v) || v < 1) {
    errors.add(["revision"], "invalid-value", `revision ${v} is not a positive whole number.`, "Use a whole number, starting at 1.");
  }
}

function checkNonEmptyString(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v === undefined) return;
  if (typeof v !== "string") {
    errors.add([...path, key], "type", `"${key}" must be a string.`, `Give "${key}" a text value.`);
  } else if (v.trim() === "") {
    errors.add([...path, key], "invalid-value", `"${key}" must not be empty.`, `Give "${key}" a non-empty value.`);
  }
}

const TABLE_GROUP_BY_HINT = 'Use { "field": "<field id>" }, with "orderBy": "<field id>" and "dir": "asc" | "desc" as needed.';

/** A table's `groupBy` (RFC 0013 item 5) on its own: its shape, and what it cannot stand beside. Field types are checked in the set pass. */
function checkTableGroupBy(errors: Errors, doc: JsonObject): void {
  const groupBy = doc["groupBy"];
  if (groupBy === undefined) return;
  if (!isObject(groupBy)) {
    errors.add(["groupBy"], "type", "A table's groupBy must be a JSON object.", TABLE_GROUP_BY_HINT);
    return;
  }
  checkKeys(errors, groupBy, ["groupBy"], ["field"], ["orderBy", "dir"]);
  checkId(errors, groupBy, ["groupBy"], "field");
  checkId(errors, groupBy, ["groupBy"], "orderBy");
  const dir = groupBy["dir"];
  if (dir !== undefined && dir !== "asc" && dir !== "desc") {
    errors.add(["groupBy", "dir"], "invalid-value", `Unknown group direction ${JSON.stringify(dir)}.`, 'Use "asc" or "desc".');
  }
  if (doc["sortable"] === false) {
    errors.add(["groupBy"], "invalid-value", 'A table with "sortable": false cannot group: the server then has one order and cannot promise that groups are together.', 'Remove "groupBy", or remove "sortable": false.');
    return;
  }
  const sort = doc["sort"];
  if (!Array.isArray(sort)) return;
  sort.forEach((key, i) => {
    if (!isObject(key) || typeof key["field"] !== "string") return;
    // A via key sorts a field of the referenced record (card 116); an id that matches the group's
    // field or orderBy is a coincidence of naming, not the sort naming the group's key.
    if (key["via"] !== undefined) return;
    if (key["field"] === groupBy["field"] || key["field"] === groupBy["orderBy"]) {
      errors.add(["sort", i, "field"], "invalid-value", `The sort names "${key["field"]}", which "groupBy" already sorts by.`, 'Remove this sort key; "groupBy.dir" sets the direction of the groups. "sort" orders the rows inside a group.');
    }
  });
}

/** `sortable` (RFC 0010 item 6) accepts only `false`; `true` is the default and so is refused. */
function checkSortableFlag(errors: Errors, obj: JsonObject, path: Path): void {
  const v = obj["sortable"];
  if (v !== undefined && v !== false) {
    errors.add([...path, "sortable"], "invalid-value", `"sortable" only accepts false (got ${JSON.stringify(v)}).`, 'Leave "sortable" out to keep sorting on, or use false to turn it off.');
  }
}

/** A declared sort may not name an unsortable column, nor appear at all on an unsortable view. */
function checkSortAgainstSortable(errors: Errors, doc: JsonObject, columns: readonly unknown[] | undefined): void {
  const sort = doc["sort"];
  if (!Array.isArray(sort)) return;
  const viewOff = doc["sortable"] === false;
  const off = new Set<string>();
  columns?.forEach((c) => {
    if (isObject(c) && c["sortable"] === false && typeof c["field"] === "string") off.add(c["field"]);
  });
  sort.forEach((key, i) => {
    if (!isObject(key) || typeof key["field"] !== "string") return;
    const via = typeof key["via"] === "string" ? key["via"] : undefined;
    if (viewOff) {
      // A via key is a declared sort like any other: the server then serves one order and cannot promise it.
      errors.add(
        ["sort", i, "field"],
        "invalid-value",
        via === undefined
          ? `The sort names "${key["field"]}", but this table has "sortable": false.`
          : `The sort goes through "${via}" to "${key["field"]}", but this table has "sortable": false.`,
        'Remove "sort", or remove "sortable": false.',
      );
    } else if (via === undefined && off.has(key["field"])) {
      // A via key sorts a field of the referenced record (card 116), never this table's column.
      errors.add(["sort", i, "field"], "invalid-value", `The sort names column "${key["field"]}", which has "sortable": false.`, `Sort by another column, or remove "sortable": false from "${key["field"]}".`);
    }
  });
}

function checkBoolean(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v !== undefined && typeof v !== "boolean") {
    errors.add([...path, key], "type", `"${key}" must be true or false.`, `Use true or false (without quotes).`);
  }
}

function checkArray(errors: Errors, obj: JsonObject, path: Path, key: string): readonly unknown[] | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) {
    errors.add([...path, key], "type", `"${key}" must be an array.`, `Use [ ... ].`);
    return undefined;
  }
  return v;
}

function checkFiniteNumber(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v))) {
    errors.add([...path, key], "type", `"${key}" must be a number.`, "Use a plain number, e.g. 10.");
  }
}

/** "YYYY-MM-DD" that names a real calendar day. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/** "HH:MM" — 24-hour, zero-padded, one minute of precision (RFC 0008 item 14). */
export function isHhMm(value: string): boolean {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  return true;
}

function checkHhMm(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v !== undefined && (typeof v !== "string" || !isHhMm(v))) {
    errors.add([...path, key], "invalid-value", `"${key}" must be a time like "09:30".`, "Use HH:MM (24-hour, zero-padded).");
  }
}

function checkIsoDate(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v !== undefined && (typeof v !== "string" || !isIsoDate(v))) {
    errors.add([...path, key], "invalid-value", `"${key}" must be a date like "2026-10-04".`, "Use YYYY-MM-DD.");
  }
}

/** The one stored form of an instant: "YYYY-MM-DDTHH:MM:SS.sssZ" naming a real moment (RFC 0007). */
export function isIsoDatetime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime()) && d.toISOString() === value;
}

function checkIsoDatetime(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v !== undefined && (typeof v !== "string" || !isIsoDatetime(v))) {
    errors.add([...path, key], "invalid-value", `"${key}" must be an instant like "2026-10-17T09:30:00.000Z".`, "Write 2026-10-17T09:30:00.000Z: UTC, three fractional digits, a trailing Z.");
  }
}

/** Reports min above max, when both are valid values of the same kind. */
function checkRange(errors: Errors, obj: JsonObject, path: Path, valid: (v: unknown) => v is number | string): void {
  const min = obj["min"];
  const max = obj["max"];
  if (valid(min) && valid(max) && min > max) {
    errors.add([...path, "min"], "invalid-value", `"min" (${String(min)}) is above "max" (${String(max)}).`, "Swap them or fix one.");
  }
}

function checkStaticOptions(errors: Errors, field: JsonObject, path: Path): void {
  const options = field["options"];
  if (options === undefined) return;
  if (!isObject(options)) {
    errors.add(path, "type", '"options" must be an object.', 'Use { "source": "static", "values": ["A", "B"] }.');
    return;
  }
  checkKeys(errors, options, path, ["source", "values"], []);
  if (options["source"] !== undefined && options["source"] !== "static") {
    errors.add([...path, "source"], "invalid-value", `Unknown options source ${JSON.stringify(options["source"])}.`, 'Use "static".');
  }
  const values = checkArray(errors, options, path, "values");
  if (!values) return;
  if (values.length === 0) {
    errors.add([...path, "values"], "invalid-value", "A select needs at least one choice.", 'Add choices, e.g. ["Squat", "Bench"].');
  }
  const seen = new Set<string>();
  values.forEach((v, i) => {
    const vpath = [...path, "values", i];
    if (typeof v === "string") {
      if (v.trim() === "") {
        errors.add(vpath, "invalid-value", "Each choice must be non-empty text.", "Remove it or give it a name.");
        return;
      }
      if (seen.has(v)) errors.add(vpath, "duplicate-id", `Choice "${v}" is listed twice.`, "Remove the duplicate.");
      else seen.add(v);
      return;
    }
    if (!isObject(v)) {
      errors.add(vpath, "invalid-value", "Each choice must be non-empty text or { \"value\", \"label?\", \"color?\" }.", "Remove it or give it a name.");
      return;
    }
    checkKeys(errors, v, vpath, ["value"], ["label", "color"]);
    const value = typeof v["value"] === "string" ? v["value"] : undefined;
    if (value === undefined || value.trim() === "") return; // checkKeys already reported a missing value
    if (seen.has(value)) errors.add(vpath, "duplicate-id", `Choice "${value}" is listed twice.`, "Remove the duplicate.");
    else seen.add(value);
    checkBoundedLabel(errors, v, vpath, "label");
    if (v["color"] !== undefined && (typeof v["color"] !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v["color"]))) {
      errors.add([...vpath, "color"], "invalid-value", 'Option color must be "#RRGGBB".', `Got ${JSON.stringify(v["color"])}. Use six hex digits with a leading #.`);
    }
    else if (v["color"] !== undefined) warnOffPalette(errors, v["color"] as string, [...vpath, "color"]);
  });
}

/** A display label: non-empty text, at most FORM_ITEM_LABEL_MAX chars (RFC 0008 items 5/6). */
function checkBoundedLabel(errors: Errors, obj: JsonObject, path: Path, key: string): void {
  const v = obj[key];
  if (v === undefined) return;
  const lpath = [...path, key];
  if (typeof v !== "string" || v.trim() === "") {
    errors.add(lpath, "type", `"${key}" must be non-empty text.`, "Remove it or give it a name.");
    return;
  }
  if (v.length > FORM_ITEM_LABEL_MAX) {
    errors.add(lpath, "invalid-value", `"${key}" is limited to ${FORM_ITEM_LABEL_MAX} characters.`, "Shorten it.");
  }
}

function reportDuplicates(errors: Errors, entries: readonly { id: string; path: Path }[], what: string, scope: string): void {
  const seen = new Set<string>();
  for (const { id, path } of entries) {
    if (seen.has(id)) {
      errors.add(path, "duplicate-id", `Duplicate ${what} id "${id}".`, `Ids must be unique within ${scope}; rename or remove this one.`);
    }
    seen.add(id);
  }
}

// ---- params (RFC 0013 item 1) ----------------------------------------------

const PARAM_SHAPE = 'Use { "id": "exercise", "label": "Exercise", "type": "text" | "number" | "boolean" | "date" | "datetime" | "reference" }, plus "entity" for a reference, and either "optional": true or a "default".';

/** A `{ "param": "<id>" }` value is exactly that one key, and the id is a valid id. */
function checkParamRef(errors: Errors, value: object, path: Path): void {
  const obj = value as JsonObject;
  for (const key of Object.keys(obj)) {
    if (key !== "param") errors.add([...path, key], "unknown-property", `Unknown property "${key}" in a param reference.`, 'Use { "param": "<id of a param this view declares>" }.', ["param"]);
  }
  const id = obj["param"];
  if (typeof id !== "string") errors.add([...path, "param"], "type", '"param" must be the id of a declared param.', 'Use { "param": "day" }.');
  else if (!ID_PATTERN.test(id)) errors.add([...path, "param"], "invalid-value", `${JSON.stringify(id)} is not a valid id.`, ID_HINT);
}

interface DeclaredParam {
  readonly type: unknown;
  readonly optional: boolean;
  readonly defaulted: boolean;
}

/** Checks the shape of a view's `params` and every place that reads one. Which types fit which fields is the set pass's business. */
function checkParams(errors: Errors, doc: JsonObject): void {
  const declared = new Map<string, DeclaredParam>();
  const list = checkArray(errors, doc, [], "params");
  if (list) {
    if (list.length > PARAMS_MAX) errors.add(["params"], "invalid-value", `A view declares at most ${PARAMS_MAX} params, but ${list.length} are listed.`, "Remove the ones nothing needs.");
    const ids: { id: string; path: Path }[] = [];
    list.forEach((entry, i) => {
      const path: Path = ["params", i];
      if (!isObject(entry)) {
        errors.add(path, "type", "A param must be a JSON object.", PARAM_SHAPE);
        return;
      }
      checkKeys(errors, entry, path, ["id", "label", "type"], ["optional", "default", "entity"]);
      checkId(errors, entry, path, "id");
      const label = entry["label"];
      if (label !== undefined && (typeof label !== "string" || label.trim() === "" || label.length > PARAM_LABEL_MAX)) {
        errors.add([...path, "label"], "invalid-value", `"label" must be 1 to ${PARAM_LABEL_MAX} characters of text.`, "It is what a person reads in \"<label>: nothing chosen yet.\"");
      }
      const type = entry["type"];
      if (type !== undefined && !(PARAM_TYPES as readonly unknown[]).includes(type)) {
        errors.add([...path, "type"], "invalid-value", `Unknown param type ${JSON.stringify(type)}.`, `Use one of: ${PARAM_TYPES.join(", ")}.`, PARAM_TYPES);
      }
      const entity = entry["entity"];
      if (type === "reference") {
        if (entity === undefined) errors.add([...path, "entity"], "required", 'A reference param needs "entity", the id of the entity whose record it names.', 'Add "entity": "<entity id>".');
        else checkId(errors, entry, path, "entity");
      } else if (entity !== undefined) {
        errors.add([...path, "entity"], "unknown-property", `"entity" only belongs on a reference param, and this one is ${typeof type === "string" ? `a ${type} param` : "not one"}.`, 'Remove "entity".');
      }
      checkBoolean(errors, entry, path, "optional");
      const def = entry["default"];
      if (def !== undefined) {
        if (entry["optional"] === true) errors.add([...path, "default"], "invalid-value", 'A param with a "default" is never missing, so it cannot also be "optional".', 'Keep "default" (always has a value) or "optional": true (may be unset), not both.');
        else checkParamDefault(errors, type, def, [...path, "default"]);
      }
      if (typeof entry["id"] === "string") {
        ids.push({ id: entry["id"], path: [...path, "id"] });
        declared.set(entry["id"], { type, optional: entry["optional"] === true, defaulted: def !== undefined });
      }
    });
    reportDuplicates(errors, ids, "param", "a view (each param id once)");
  }

  const read = (ref: unknown, path: Path, droppable: boolean, where: string): void => {
    if (!isObject(ref)) return;
    const id = ref["param"];
    if (typeof id !== "string" || !ID_PATTERN.test(id)) return; // reported by checkParamRef
    const param = declared.get(id);
    if (!param) {
      errors.add([...path, "param"], "unknown-reference", `Param "${id}" is not declared on this view.`, `Declare it in "params", or use one of: ${[...declared.keys()].join(", ") || "(none declared)"}.`, [...declared.keys()]);
    } else if (param.optional && !droppable) {
      errors.add([...path, "param"], "invalid-value", `Optional param "${id}" is read ${where}, where leaving it out could mean everything or nothing.`, 'An optional param may only be read at the top of a filter or directly inside "and" conditions from the top. Make it required or give it a default, or move the comparison out of "or" and "not".');
    }
  };
  const walk = (cond: unknown, path: Path, droppable: boolean, depth = 0): void => {
    if (!isObject(cond) || depth > MAX_CONDITION_DEPTH) return;
    const op = cond["op"];
    if (op === "and" || op === "or") {
      if (Array.isArray(cond["conditions"])) cond["conditions"].forEach((c: unknown, i: number) => walk(c, [...path, "conditions", i], droppable && op === "and", depth + 1));
    } else if (op === "not") {
      walk(cond["condition"], [...path, "condition"], false, depth + 1);
    } else if (isParamRef(cond["value"])) {
      read(cond["value"], [...path, "value"], droppable, "inside an or or a not");
    }
  };

  // The buttons have `step` to fall back on, so an increment's param must be one that may go unset.
  const sections: unknown[] = Array.isArray(doc["sections"]) ? doc["sections"] : [];
  sections.forEach((section: unknown, i) => {
    if (!isObject(section) || !Array.isArray(section["items"])) return;
    section["items"].forEach((item: unknown, j: number) => {
      if (!isObject(item) || !isParamRef(item["increment"])) return;
      const path: Path = ["sections", i, "items", j, "increment"];
      read(item["increment"], path, true, "as an increment");
      const id = item["increment"].param;
      const param = declared.get(id);
      if (!param) return;
      if (param.type !== "number") errors.add([...path, "param"], "invalid-value", `"increment" needs a number param, but "${id}" is ${typeof param.type === "string" ? `a ${param.type} param` : "not one"}.`, 'Declare it with "type": "number".');
      else if (!param.optional && !param.defaulted) errors.add([...path, "param"], "invalid-value", `Param "${id}" says how far a button moves, so the form must not wait for it.`, `Make "${id}" "optional": true (while it is unset the buttons move by "step"), or give it a default.`);
    });
  });

  // An unset optional param gives a new record no starting value, which has only one meaning.
  if (Array.isArray(doc["initial"])) doc["initial"].forEach((entry: unknown, i) => isObject(entry) && isParamRef(entry["value"]) && read(entry["value"], ["initial", i, "value"], true, "as a starting value"));

  const filters: [unknown, Path][] = [[doc["filter"], ["filter"]]];
  if (Array.isArray(doc["filters"])) doc["filters"].forEach((f: unknown, i) => isObject(f) && filters.push([f["condition"], ["filters", i, "condition"]]));
  if (Array.isArray(doc["tabs"])) {
    doc["tabs"].forEach((tab: unknown, i) => {
      if (isObject(tab) && Array.isArray(tab["items"])) tab["items"].forEach((item: unknown, j: number) => isObject(item) && filters.push([item["filter"], ["tabs", i, "items", j, "filter"]]));
    });
  }
  for (const [cond, path] of filters) walk(cond, path, true);

  if (Array.isArray(doc["quickFilters"])) {
    doc["quickFilters"].forEach((q: unknown, i) => {
      if (!isObject(q)) return;
      const def = q["default"];
      const path: Path = ["quickFilters", i, "default"];
      if (isParamRef(def)) {
        checkParamRef(errors, def, path);
        read(def, path, true, "in a quick filter");
      } else if (isObject(def)) {
        for (const end of ["from", "to"]) {
          if (isParamRef(def[end])) {
            checkParamRef(errors, def[end] as object, [...path, end]);
            read(def[end], [...path, end], true, "in a quick filter");
          }
        }
      }
    });
  }

  if (doc["anchor"] !== undefined) {
    const path: Path = ["anchor"];
    if (!isParamRef(doc["anchor"])) {
      errors.add(path, "type", '"anchor" must be a param reference.', 'Use { "param": "day" }, naming a date param this view declares.');
    } else {
      checkParamRef(errors, doc["anchor"], path);
      read(doc["anchor"], path, true, "as an anchor");
      const param = typeof doc["anchor"]["param"] === "string" ? declared.get(doc["anchor"]["param"]) : undefined;
      if (param && param.type !== "date") errors.add([...path, "param"], "invalid-value", `A calendar's anchor needs a date param, but "${String(doc["anchor"]["param"])}" is ${typeof param.type === "string" ? `a ${param.type} param` : "not a date param"}.`, 'Declare it with "type": "date".');
    }
  }

  // RFC 0013 item 18: the chosen day, checked exactly as the anchor is.
  if (doc["chosen"] !== undefined) {
    const path: Path = ["chosen"];
    if (!isParamRef(doc["chosen"])) {
      errors.add(path, "type", '"chosen" must be a param reference.', 'Use { "param": "day" }, naming a date param this view declares.');
    } else {
      checkParamRef(errors, doc["chosen"], path);
      read(doc["chosen"], path, true, "as the chosen day");
      const param = typeof doc["chosen"]["param"] === "string" ? declared.get(doc["chosen"]["param"]) : undefined;
      if (param && param.type !== "date") errors.add([...path, "param"], "invalid-value", `A calendar's chosen day needs a date param, but "${String(doc["chosen"]["param"])}" is ${typeof param.type === "string" ? `a ${param.type} param` : "not a date param"}.`, 'Declare it with "type": "date".');
    }
  }
}

/** A param's `default` has the shape its type takes. A relative date or instant is worked out each time the param is read. */
function checkParamDefault(errors: Errors, type: unknown, def: unknown, path: Path): void {
  if ((type === "date" || type === "datetime") && isPeriodStart(def)) {
    errors.add(path, "invalid-value", 'A param default cannot be { "startOf" }: only a condition resolves it.', `Compare the field with { "startOf" } in the filter itself, or give the param ${type === "date" ? 'a date or { "daysFromToday": 0 }' : 'an instant or { "hoursFromNow": 0 }'}.`);
    return;
  }
  const bad = (hint: string): void => errors.add(path, "type", `The default does not fit a ${String(type)} param.`, hint);
  switch (type) {
    case "text":
      if (typeof def !== "string" || def === "" || def.length > PARAM_TEXT_MAX) bad(`Use text of 1 to ${PARAM_TEXT_MAX} characters.`);
      return;
    case "number":
      if (typeof def !== "number" || !Number.isFinite(def)) bad("Use a finite number.");
      return;
    case "boolean":
      if (typeof def !== "boolean") bad("Use true or false.");
      return;
    case "reference":
      if (typeof def !== "string" || def === "" || def.length > PARAM_REFERENCE_MAX) bad(`Use a record id of 1 to ${PARAM_REFERENCE_MAX} characters.`);
      return;
    case "date":
      if (isRelativeDate(def)) checkRelativeDate(errors, def, path);
      else if (typeof def !== "string" || !isIsoDate(def)) bad('Use a date like "2026-10-04", or { "daysFromToday": 0 } for today.');
      return;
    case "datetime":
      if (isRelativeInstant(def)) checkRelativeInstant(errors, def, path);
      else if (typeof def !== "string" || !isIsoDatetime(def)) bad('Use an instant like "2026-10-17T09:30:00.000Z", or { "hoursFromNow": 0 } for now.');
      return;
    default:
      return; // an unknown type is reported on the type
  }
}

// ---- set of documents: cross-reference validation -------------------------

/**
 * Validates a set of documents together, in addition to checking each one on
 * its own (as `validateDocument` does). Cross-document references that only
 * hold across the whole set are checked here:
 *
 * - every form/table view's `entity` exists and is an entity document;
 * - every field id a form (items and conditions), table (columns, sort, quick
 *   filters, fixed filter) or a dashboard `count` widget's filter uses exists
 *   on that view's entity;
 * - a dashboard `view` widget points at an existing form or table, and a
 *   `count` widget points at an existing table;
 * - document ids are unique per kind across the set.
 *
 * Errors that belong to a single document carry that document's id in
 * `DocumentError.document`; `path` is still a JSON Pointer into that one
 * document. Returns `ok` only when every document is structurally valid and
 * every reference resolves.
 */
export function validateDocuments(inputs: readonly unknown[]): ValidationResult<readonly Document[]> {
  const results = inputs.map(validateDocument);
  const errors: DocumentError[] = [];
  const warnings: DocumentError[] = [];
  const okDocs: Document[] = [];
  results.forEach((result, i) => {
    const label = documentLabel(inputs[i]);
    const tag = (e: DocumentError) => (label === undefined ? e : { ...e, document: label });
    warnings.push(...result.warnings.map(tag));
    if (result.ok) okDocs.push(result.value);
    else errors.push(...result.errors.map(tag));
  });
  checkSetReferences(errors, warnings, okDocs);
  checkViewerReferences(errors, warnings, okDocs);
  return errors.length > 0 ? { ok: false, errors, warnings } : { ok: true, value: okDocs, warnings };
}

/** The id of a document when it is a plain object with a string "id". */
function documentLabel(input: unknown): string | undefined {
  return isObject(input) && typeof input["id"] === "string" ? input["id"] : undefined;
}

interface SetIndex {
  readonly entities: Map<string, EntityDocument>;
  readonly forms: Map<string, FormView>;
  readonly tables: Map<string, TableView>;
  readonly calendars: Map<string, CalendarView>;
  readonly boards: Map<string, BoardView>;
  readonly dashboards: Map<string, DashboardView>;
}

function checkSetReferences(errors: DocumentError[], warnings: DocumentError[], docs: readonly Document[]): void {
  const idx: SetIndex = { entities: new Map(), forms: new Map(), tables: new Map(), calendars: new Map(), boards: new Map(), dashboards: new Map() };
  for (const doc of docs) {
    switch (doc.kind) {
      case "entity":
        putUnique(idx.entities, doc, "entity", errors);
        break;
      case "form":
        putUnique(idx.forms, doc, "form", errors);
        break;
      case "table":
        putUnique(idx.tables, doc, "table", errors);
        break;
      case "calendar":
        putUnique(idx.calendars, doc, "calendar", errors);
        break;
      case "board":
        putUnique(idx.boards, doc, "board", errors);
        break;
      case "dashboard":
        putUnique(idx.dashboards, doc, "dashboard", errors);
        break;
    }
  }
  const embeddable = [...idx.forms.keys(), ...idx.tables.keys(), ...idx.calendars.keys(), ...idx.boards.keys()];
  checkRowActionChains(errors, idx);
  for (const doc of docs) {
    switch (doc.kind) {
      case "entity":
        checkReferenceFields(errors, doc, idx);
        checkActionConditions(errors, doc);
        break;
      case "form":
      case "table":
        checkViewFields(errors, doc, idx);
        break;
      case "calendar":
        checkCalendarFields(errors, doc, idx);
        break;
      case "board":
        checkBoardFields(errors, doc, idx);
        break;
      case "dashboard":
        checkDashboard(errors, doc, idx, embeddable);
        break;
      default:
        break;
    }
  }
  checkSetParams(errors, warnings, docs, idx);
}

/** Reports a document whose id collides with another of the same kind. */
function putUnique<T extends { readonly id: string }>(map: Map<string, T>, doc: T, kind: string, errors: DocumentError[]): void {
  if (map.has(doc.id)) {
    errors.push({
      path: "/id",
      code: "duplicate-id",
      message: `A ${kind} with id "${doc.id}" is defined more than once.`,
      hint: "Document ids must be unique within a kind; rename one of them.",
      document: doc.id,
    });
    return;
  }
  map.set(doc.id, doc);
}

/** Builds a cross-reference error pointing at one document. */
function refError(document: string, path: Path, message: string, hint: string, allowed: readonly string[]): DocumentError {
  return { path: jsonPointer(path), code: "unknown-reference", message, hint, document, allowed };
}

/** True when `field` is the reserved "id" a filter may use to name the record's own id.
 *  Legal only while the entity declares no field of that name — a declared field wins,
 *  the same rule row-action bindings follow (RFC 0008 item 1). Exported so the renderer's
 *  setup check mirrors this rule at the positions a filter may appear. */
export function isReservedIdField(entity: EntityDocument, field: string): boolean {
  return field === "id" && !entity.fields.some((f) => f.id === "id");
}

/** Checks that a form or table view's entity and every field it uses exist. */
function checkViewFields(errors: DocumentError[], view: FormView | TableView, idx: SetIndex): void {
  const entity = idx.entities.get(view.entity);
  if (!entity) {
    errors.push(refError(view.id, ["entity"], `View references unknown entity "${view.entity}".`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
    return;
  }
  const fieldIds = entityFieldIds(entity);
  const checkField = (fieldId: string, path: Path): void => {
    if (fieldIds.includes(fieldId)) return;
    errors.push(refError(view.id, path, `Field "${fieldId}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
  };
  // A filter may name the record's own id with the reserved "id"; every other position
  // (columns, sort, quick filters, visibility) still requires a declared field.
  const checkFilterField = (fieldId: string, path: Path): void => {
    if (isReservedIdField(entity, fieldId)) return;
    checkField(fieldId, path);
  };
  const checkDates = (condition: Condition | undefined, base: Path): void => {
    checkRelativeDateFields(errors, view.id, entity, condition, base);
    checkReferenceOps(errors, view.id, entity, condition, base);
    checkDatetimeConditions(errors, view.id, entity, condition, base);
    checkTimeTagsConditions(errors, view.id, entity, condition, base);
  };
  if (view.kind === "form") {
    checkInitialFields(errors, view, entity, checkField);
    checkStartFromSet(errors, view, entity, idx);
    view.sections.forEach((section, i) => {
      const sub = section.subRecords;
      if (sub) {
        checkSubRecordRefs(errors, view, sub, idx, ["sections", i, "subRecords"]);
        return;
      }
      (section.items ?? []).forEach((item, j) => {
        const itemPath: Path = ["sections", i, "items", j];
        checkField(item.field, [...itemPath, "field"]);
        checkNotReadOnly(errors, view.id, entity, item.field, [...itemPath, "field"], "a form item");
        checkConditionFields(item.visibleWhen, [...itemPath, "visibleWhen"], checkField);
        checkConditionFields(item.requiredWhen, [...itemPath, "requiredWhen"], checkField);
        checkDates(item.visibleWhen, [...itemPath, "visibleWhen"]);
        checkDates(item.requiredWhen, [...itemPath, "requiredWhen"]);
        checkIncrementFits(errors, view, entity, item, itemPath);
      });
    });
    return;
  }
  view.columns.forEach((column, i) => {
    checkField(column.field, ["columns", i, "field"]);
    if (column.editable === true) checkNotReadOnly(errors, view.id, entity, column.field, ["columns", i, "field"], "an editable column (an inline edit)");
  });
  view.sort?.forEach((key, i) => {
    if (key.via === undefined) {
      checkField(key.field, ["sort", i, "field"]);
      checkNotReference(errors, view.id, entity, key.field, ["sort", i, "field"], "sort key");
      checkNotTags(errors, view.id, entity, key.field, ["sort", i, "field"], "sort key");
    } else {
      // Card 116: the key sorts a field of the record the reference points to.
      checkSortVia(errors, view.id, entity, idx, key.via, key.field, ["sort", i]);
    }
  });
  if (view.kind === "table") checkTableGroupFields(errors, view, entity, checkField);
  if (view.kind === "table" && view.addForm !== undefined) checkFormTarget(errors, view, entity, idx, "addForm");
  if (view.kind === "table" && view.editForm !== undefined) checkFormTarget(errors, view, entity, idx, "editForm");
  if (view.kind === "table") {
    checkConditionFields(view.editVisibleWhen, ["editVisibleWhen"], checkField);
    checkDates(view.editVisibleWhen, ["editVisibleWhen"]);
  }
  view.quickFilters?.forEach((filter, i) => {
    checkField(filter.field, ["quickFilters", i, "field"]);
    checkQuickFilterExtras(errors, view.id, entity, filter, ["quickFilters", i]);
  });
  checkConditionFields(view.filter, ["filter"], checkFilterField);
  checkDates(view.filter, ["filter"]);
  if (view.kind === "table")
    view.filters?.forEach((entry, i) => {
      checkConditionFields(entry.condition, ["filters", i, "condition"], checkFilterField);
      checkDates(entry.condition, ["filters", i, "condition"]);
    });
  checkRecordActionRefs(errors, view, entity);
  if (view.kind === "table") checkTableDeleteRefs(errors, view, entity);
  checkCompareFields(errors, view, entity);
  if (view.rowAction) checkRowActionTarget(errors, view, entity, idx);
}

/**
 * An `increment` against its field (RFC 0013 item 17): a number field, and a fixed value or a param's default
 * that is a whole number of its steps, so that a press from a value that can be saved gives another one.
 */
function checkIncrementFits(errors: DocumentError[], view: FormView, entity: EntityDocument, item: FormItem, itemPath: Path): void {
  const field = entity.fields.find((f) => f.id === item.field);
  if (item.increment === undefined || field === undefined) return;
  const add = (path: Path, message: string, hint: string): void => void errors.push({ path: jsonPointer(path), code: "invalid-value", message, hint, document: view.id });
  if (field.type !== "number") {
    add([...itemPath, "increment"], `"increment" is for number fields, but "${field.id}" is a ${field.type} field.`, 'Remove "increment".');
    return;
  }
  const check = (value: number, path: Path, what: string): void => {
    if (stepIncrement(value, field.step) !== undefined) return;
    add(path, `${what} ${value} cannot be the increment of "${field.id}": ${value > 0 ? `the field moves in steps of ${field.step}` : "an increment is above 0"}.`, field.step === undefined ? "Use a number above 0." : `Use a multiple of ${field.step}.`);
  };
  if (typeof item.increment === "number") {
    check(item.increment, [...itemPath, "increment"], "The number");
    return;
  }
  const id = item.increment.param;
  const at = (view.params ?? []).findIndex((p) => p.id === id);
  const fallback = view.params?.[at]?.default;
  if (typeof fallback === "number") check(fallback, ["params", at, "default"], "The default");
}

/**
 * Each starting value against its field (RFC 0013 item 3): what can never be saved is refused here. A param's
 * type is checked with the other params; a relative date can fall outside a field's limits on some days only.
 */
/** `startFrom` across a set: a table view over the form's entity, and only writable fields the form shows. */
function checkStartFromSet(errors: DocumentError[], view: FormView, entity: EntityDocument, idx: SetIndex): void {
  const from = view.startFrom;
  if (from === undefined) return;
  const table = idx.tables.get(from.view);
  const tables = [...idx.tables.values()].filter((t) => t.entity === view.entity).map((t) => t.id);
  if (table === undefined) {
    errors.push(refError(view.id, ["startFrom", "view"], `"startFrom" names "${from.view}", which is not a table view in the set.`, "Name a table view over the form's entity.", tables));
  } else if (table.entity !== view.entity) {
    errors.push(refError(view.id, ["startFrom", "view"], `Table "${table.id}" is for entity "${table.entity}", but the form is for "${view.entity}".`, "Name a table view over the form's entity.", tables));
  }
  const shown = new Set(view.sections.flatMap((s) => (s.items ?? []).map((i) => i.field)));
  from.fields.forEach((id, i) => {
    const path = ["startFrom", "fields", i];
    if (!entity.fields.some((f) => f.id === id)) {
      errors.push(refError(view.id, path, `"${entity.id}" has no field "${id}".`, "Name a field of the form's entity.", entity.fields.map((f) => f.id)));
      return;
    }
    checkNotReadOnly(errors, view.id, entity, id, path, "copied into a new record");
    if (!shown.has(id)) errors.push({ path: jsonPointer(path), code: "invalid-value", message: `"${id}" is not on the form, so it cannot be copied.`, hint: "Add the field to a section, or remove it from startFrom.fields.", document: view.id });
  });
}

function checkInitialFields(errors: DocumentError[], view: FormView, entity: EntityDocument, checkField: (fieldId: string, path: Path) => void): void {
  const shown = new Set(view.sections.flatMap((s) => (s.items ?? []).map((i) => i.field)));
  view.initial?.forEach((entry, i) => {
    checkField(entry.field, ["initial", i, "field"]);
    checkNotReadOnly(errors, view.id, entity, entry.field, ["initial", i, "field"], "a starting value");
    const field = entity.fields.find((f) => f.id === entry.field);
    if (!field || field.readOnly === true) return;
    const problem = initialProblem(field, entry.value, shown.has(field.id));
    if (problem !== undefined) {
      errors.push({ path: jsonPointer(["initial", i, "value"]), code: "invalid-value", message: `"${field.id}" can never start with this value: ${problem}.`, hint: "Give a value the field accepts, or remove the entry.", document: view.id });
    }
  });
}

/** Why a field could never be saved with this starting value, or undefined when it can. */
function initialProblem(field: Field, value: InitialValue, onForm: boolean): string | undefined {
  if (isParamRef(value)) return undefined;
  const only = (...types: FieldType[]): string | undefined => (types.includes(field.type) ? undefined : `it is a ${field.type} field`);
  if (isRelativeDate(value)) return only("date");
  if (isRelativeInstant(value)) return only("datetime");
  if (isPeriodStart(value)) return only("date", "datetime");
  if (Array.isArray(value)) return only("tags");
  const limits = (min: number | string | undefined, max: number | string | undefined, v: number | string): string | undefined =>
    min !== undefined && v < min ? `the field takes nothing below ${min}` : max !== undefined && v > max ? `the field takes nothing above ${max}` : undefined;
  const expected = (what: string): string => `a ${field.type} field takes ${what}`;
  switch (field.type) {
    case "text":
      if (typeof value !== "string") return expected("text");
      return field.maxLength !== undefined && [...value].length > field.maxLength ? `the field takes at most ${field.maxLength} characters` : undefined;
    case "number": {
      if (typeof value !== "number") return expected("a number");
      const steps = field.step === undefined ? 0 : (value - (field.min ?? 0)) / field.step;
      return limits(field.min, field.max, value) ?? (Math.abs(steps - Math.round(steps)) < 1e-9 ? undefined : `the field moves in steps of ${field.step}`);
    }
    case "boolean":
      if (typeof value !== "boolean") return expected("true or false");
      return field.required === true && !value && !onForm ? "it must be checked, and the form does not show it" : undefined;
    case "select": {
      const choices = field.options.values.map(optionValue);
      return typeof value === "string" && choices.includes(value) ? undefined : `it is not one of the choices (${choices.join(", ")})`;
    }
    case "reference":
      return typeof value === "string" ? undefined : expected("the id of a record");
    case "date":
      return typeof value === "string" && isIsoDate(value) ? limits(field.min, field.max, value) : expected('a date (YYYY-MM-DD) or { "daysFromToday" }');
    case "datetime":
      return typeof value === "string" && isIsoDatetime(value) ? limits(field.min, field.max, value) : expected('an instant (YYYY-MM-DDTHH:MM:SS.sssZ) or { "hoursFromNow" }');
    case "time": {
      if (typeof value !== "string" || !isHhMm(value)) return expected("a time (HH:MM)");
      const minutes = Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
      return limits(field.min, field.max, value) ?? (field.step !== undefined && minutes % field.step !== 0 ? `the field moves in steps of ${field.step} minutes` : undefined);
    }
    case "tags":
      return "a tags field takes a list of tags";
  }
}

/** Checks each `compare` column against its entity: both fields are text, and `compare.field` is another field than the column's (RFC 0007). */
function checkCompareFields(errors: DocumentError[], view: TableView, entity: EntityDocument): void {
  const textIds = entity.fields.filter((f) => f.type === "text").map((f) => f.id);
  view.columns.forEach((column, i) => {
    const compare = column.compare;
    if (!compare) return;
    const own = entity.fields.find((f) => f.id === column.field);
    if (own && own.type !== "text") {
      errors.push({
        path: jsonPointer(["columns", i, "compare"]),
        code: "invalid-value",
        message: `"compare" works on text fields, but "${own.id}" is a ${own.type} field.`,
        hint: textIds.length > 0 ? `Compare one of the text fields: ${textIds.join(", ")}.` : `Entity "${entity.id}" has no text field; remove compare.`,
        document: view.id,
        allowed: textIds,
      });
    }
    if (compare.field === undefined) return;
    const path: Path = ["columns", i, "compare", "field"];
    const other = entity.fields.find((f) => f.id === compare.field);
    if (!other) {
      errors.push(refError(view.id, path, `Field "${compare.field}" is not on entity "${entity.id}".`, `Use a text field id on "${entity.id}".`, textIds));
    } else if (other.type !== "text") {
      errors.push({ path: jsonPointer(path), code: "invalid-value", message: `"compare.field" must be a text field, but "${other.id}" is a ${other.type} field.`, hint: textIds.length > 0 ? `Use one of: ${textIds.join(", ")}.` : `Entity "${entity.id}" has no text field.`, document: view.id, allowed: textIds });
    } else if (other.id === column.field) {
      errors.push({ path: jsonPointer(path), code: "invalid-value", message: `A column cannot compare "${other.id}" with itself.`, hint: `Use another text field${textIds.length > 1 ? `: ${textIds.filter((id) => id !== other.id).join(", ")}` : ""}, or compare with "to": "previousRow".`, document: view.id, allowed: textIds.filter((id) => id !== other.id) });
    }
  });
}

/** A calendar's or board's `editForm` and `editVisibleWhen` (cards 106, 107), checked as a table's are. */
function checkEditFormView(errors: DocumentError[], view: CalendarView | BoardView, entity: EntityDocument, idx: SetIndex, unknown: (id: string, path: Path) => void): void {
  if (view.editForm !== undefined) checkFormTarget(errors, view, entity, idx, "editForm");
  const base: Path = ["editVisibleWhen"];
  const ids = entityFieldIds(entity);
  checkConditionFields(view.editVisibleWhen, base, (id, path) => {
    if (!ids.includes(id)) unknown(id, path);
  });
  checkRelativeDateFields(errors, view.id, entity, view.editVisibleWhen, base);
  checkReferenceOps(errors, view.id, entity, view.editVisibleWhen, base);
  checkDatetimeConditions(errors, view.id, entity, view.editVisibleWhen, base);
  checkTimeTagsConditions(errors, view.id, entity, view.editVisibleWhen, base);
}

/**
 * Checks the form a table opens, `addForm` (RFC 0008 item 4) or `editForm` (card 99): it exists, is a
 * form, shares the table's entity and, for `editForm`, is not a batch composer (which only creates).
 */
function checkFormTarget(errors: DocumentError[], view: { readonly id: string; readonly addForm?: string | undefined; readonly editForm?: string | undefined }, entity: EntityDocument, idx: SetIndex, key: "addForm" | "editForm"): void {
  const id = view[key]!;
  const noun = key === "addForm" ? "add form" : "edit form";
  const target = idx.forms.get(id);
  const sameEntity = [...idx.forms.values()].filter((f) => f.entity === entity.id && (key === "addForm" || f.repeat !== "batch")).map((f) => f.id);
  if (!target) {
    if (idx.tables.has(id) || idx.calendars.has(id) || idx.boards.has(id) || idx.dashboards.has(id)) {
      errors.push({
        path: jsonPointer([key]),
        code: "invalid-value",
        message: `${key} "${id}" is not a form view.`,
        hint: `An ${noun} must be a form view over "${entity.id}"; point at a form in the set${sameEntity.length > 0 ? ` (${sameEntity.join(", ")})` : ""}. To open another table from a row, use rowAction.`,
        document: view.id,
        allowed: sameEntity,
      });
    } else {
      errors.push(refError(view.id, [key], `${key} references unknown view "${id}".`, `Point at a form view over "${entity.id}" in the set${sameEntity.length > 0 ? ` (${sameEntity.join(", ")})` : ""}.`, sameEntity));
    }
    return;
  }
  if (target.entity !== entity.id) {
    errors.push({
      path: jsonPointer([key]),
      code: "invalid-value",
      message: `${key} "${id}" is a form over "${target.entity}", not over "${entity.id}".`,
      hint: key === "addForm"
        ? "The add form must create records of the table's own entity."
        : `The edit form must edit records of the table's own entity; ${sameEntity.length > 0 ? `use a form over "${entity.id}" (${sameEntity.join(", ")})` : `add a form view over "${entity.id}"`}.`,
      document: view.id,
      ...(sameEntity.length > 0 ? { allowed: sameEntity } : {}),
    });
    return;
  }
  const record = target.record;
  if (key === "addForm" && record !== undefined && target.params?.find((p) => p.id === record.param)?.optional !== true) {
    errors.push({
      path: jsonPointer([key]),
      code: "invalid-value",
      message: `addForm "${id}" edits the record its param "${record.param}" names and never creates one.`,
      hint: `Make "${record.param}" "optional": true on "${id}" (the Add button leaves it unset, so the form creates), or point addForm at a form without "record".`,
      document: view.id,
    });
    return;
  }
  if (key === "editForm" && target.repeat === "batch") {
    errors.push({
      path: jsonPointer([key]),
      code: "invalid-value",
      message: `editForm "${id}" is a batch composer ("repeat": "batch"), which only creates records.`,
      hint: `Point editForm at a form over "${entity.id}" without "repeat"${sameEntity.length > 0 ? ` (${sameEntity.join(", ")})` : ""}.`,
      document: view.id,
      allowed: sameEntity,
    });
  }
}

/** Checks a board's columnsFrom (RFC 0008 item 10): only meaningful with a reference groupBy. */
function checkColumnsFrom(errors: DocumentError[], view: BoardView, entity: EntityDocument): void {
  if (view.columnsFrom !== "options") return;
  const first = view.groupBy[0];
  if (!first) return; // the groupBy array itself is reported elsewhere
  const field = entity.fields.find((f) => f.id === first.field);
  if (field && field.type !== "reference") {
    errors.push({
      path: jsonPointer(["columnsFrom"]),
      code: "invalid-value",
      message: `columnsFrom "options" needs a reference groupBy, but "${first.field}" is a ${field.type} field.`,
      hint: 'Drop columnsFrom (records-derived columns) or group by a reference field — options come from the target entity.',
      document: view.id,
    });
  }
}

/** Checks a row action against the set: `to` bindings open a table in place, `param` bindings hand any view its params. */
function checkRowActionTarget(errors: DocumentError[], view: TableView | CalendarView | BoardView, entity: EntityDocument, idx: SetIndex): void {
  const action = view.rowAction;
  if (!action) return;
  const params = action.bind.filter(isRowParamBinding);
  if (params.length > 0) {
    checkRowActionParams(errors, view, entity, action.open, action.bind, idx);
    return;
  }
  const target = idx.tables.get(action.open);
  if (!target) {
    if (idx.forms.has(action.open) || idx.calendars.has(action.open) || idx.boards.has(action.open) || idx.dashboards.has(action.open)) {
      errors.push({
        path: jsonPointer(["rowAction", "open"]),
        code: "invalid-value",
        message: `Row action opens "${action.open}", which is not a table view.`,
        hint: 'A "to" binding filters a table opened in place; to open another kind of view, declare params on it and bind { "field", "param" } instead.',
        document: view.id,
        allowed: [...idx.tables.keys()],
      });
    } else {
      errors.push(refError(view.id, ["rowAction", "open"], `Row action opens unknown view "${action.open}".`, "Point at a table view in the set.", [...idx.tables.keys()]));
    }
    return;
  }
  const targetEntity = idx.entities.get(target.entity);
  action.bind.forEach((b, i) => {
    if (isRowParamBinding(b)) return;
    const { idPseudo, from } = rowSource(errors, view, entity, b.field, i);
    if (!targetEntity) return; // the target's own missing entity is reported on the target
    const to = targetEntity.fields.find((f) => f.id === b.to);
    if (!to) {
      const ids = [...new Set(targetEntity.fields.map((f) => f.id))];
      errors.push(refError(view.id, ["rowAction", "bind", i, "to"], `Field "${b.to}" is not on entity "${targetEntity.id}" (the entity of "${target.id}").`, `Use a field id on "${targetEntity.id}".`, ids));
    }
    if (idPseudo && to && !(to.type === "text" || (to.type === "reference" && to.entity === entity.id))) {
      errors.push({
        path: jsonPointer(["rowAction", "bind", i]),
        code: "invalid-value",
        message: `Cannot bind the record id ("id") to "${b.to}" (${describeKind(to)}): the id is text.`,
        hint: `Bind "id" to a text field, or to a reference to "${entity.id}", on "${targetEntity.id}".`,
        document: view.id,
      });
    }
    if (from && to && !bindable(from, to)) {
      errors.push({
        path: jsonPointer(["rowAction", "bind", i]),
        code: "invalid-value",
        message: `Cannot bind "${b.field}" (${describeKind(from)}) to "${b.to}" (${describeKind(to)}): the field types differ.`,
        hint: `Bind fields of the same type; pick a ${describeKind(from)} field on "${targetEntity.id}".`,
        document: view.id,
      });
    }
  });
}

/** The row's side of a binding. RFC 0008 item 1: "id" names the record's own id when the entity declares no field of that name. */
function rowSource(errors: DocumentError[], view: ViewDocument, entity: EntityDocument, field: string, i: number): { readonly idPseudo: boolean; readonly from: Field | undefined } {
  const idPseudo = field === "id" && !entity.fields.some((f) => f.id === "id");
  const from = idPseudo ? undefined : entity.fields.find((f) => f.id === field);
  if (!from && !idPseudo) {
    const ids = [...new Set(entity.fields.map((f) => f.id))];
    errors.push(refError(view.id, ["rowAction", "bind", i, "field"], `Field "${field}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, ids));
  }
  return { idPseudo, from };
}

/** The param type a field's value can fill, or undefined for the types no param has (time, tags). */
function paramTypeOf(field: Field): ParamType | undefined {
  switch (field.type) {
    case "text":
    case "select":
      return "text";
    case "number":
    case "boolean":
    case "date":
    case "datetime":
    case "reference":
      return field.type;
    default:
      return undefined;
  }
}

/** `{ field, param }` bindings (RFC 0013 item 2): any view may be the target, and each bound param must be one it declares, of the field's type. */
function checkRowActionParams(errors: DocumentError[], view: TableView | CalendarView | BoardView, entity: EntityDocument, open: string, bind: RowAction["bind"], idx: SetIndex): void {
  const target = anyView(open, idx);
  if (!target) {
    const views = [idx.tables, idx.forms, idx.calendars, idx.boards, idx.dashboards].flatMap((m) => [...m.keys()]);
    errors.push(refError(view.id, ["rowAction", "open"], `Row action opens unknown view "${open}".`, "Point at a view in the set.", views));
    return;
  }
  const declared = target.params ?? [];
  bind.forEach((b, i) => {
    if (!isRowParamBinding(b)) return;
    const { idPseudo, from } = rowSource(errors, view, entity, b.field, i);
    const param = declared.find((p) => p.id === b.param);
    if (!param) {
      errors.push(
        refError(
          view.id,
          ["rowAction", "bind", i, "param"],
          `View "${target.id}" declares no param "${b.param}".`,
          declared.length > 0 ? `Bind one of its params, or declare "${b.param}" on "${target.id}".` : `Declare "${b.param}" in the "params" of "${target.id}", and read it there.`,
          declared.map((p) => p.id),
        ),
      );
      return;
    }
    const mismatch = (message: string, hint: string): void => {
      errors.push({ path: jsonPointer(["rowAction", "bind", i]), code: "invalid-value", message, hint, document: view.id });
    };
    if (idPseudo) {
      if (param.type !== "reference" || param.entity !== entity.id) {
        mismatch(`Cannot bind the record id ("id") to param "${param.id}" (${describeParam(param)}): "id" fills a reference to "${entity.id}".`, `Declare "${param.id}" on "${target.id}" as { "type": "reference", "entity": "${entity.id}" }, or bind a field of the same type.`);
      }
    } else if (from && (paramTypeOf(from) !== param.type || (from.type === "reference" && param.type === "reference" && from.entity !== param.entity))) {
      mismatch(
        `Cannot bind "${b.field}" (${describeKind(from)}) to param "${param.id}" (${describeParam(param)}): the types differ.`,
        paramTypeOf(from) === undefined ? `No param takes a ${from.type} value; bind a different field.` : `Bind a field that matches the param, or declare "${param.id}" on "${target.id}" with ${from.type === "reference" ? `"type": "reference", "entity": "${from.entity}"` : `"type": "${paramTypeOf(from)}"`}.`,
      );
    }
  });
}

/** Row bindings compare equal values: same field type, and for references the same target entity. */
function bindable(from: Field, to: Field): boolean {
  return from.type === to.type && (from.type !== "reference" || (to.type === "reference" && from.entity === to.entity));
}

const describeKind = (field: Field): string => (field.type === "reference" ? `reference to ${field.entity}` : field.type);

/** Walks every row action chain: no view may be revisited, and a chain has at most MAX_ROW_ACTION_DEPTH hops. */
function checkRowActionChains(errors: DocumentError[], idx: SetIndex): void {
  // Only an open that happens in place nests: a "param" action hands over to the host, so it counts towards no chain.
  const inPlace = (action: RowAction | undefined): string | undefined => (action && !action.bind.some(isRowParamBinding) ? action.open : undefined);
  const next = (id: string): string | undefined => {
    const open = inPlace(idx.tables.get(id)?.rowAction);
    return open !== undefined && idx.tables.has(open) ? open : undefined;
  };
  const cyclic = new Set<string>();
  for (const start of idx.tables.keys()) {
    if (cyclic.has(start)) continue;
    const seen = [start];
    for (let cur = next(start); cur !== undefined && !seen.slice(1).includes(cur); cur = next(cur)) {
      if (cur === start) {
        seen.forEach((id) => cyclic.add(id));
        errors.push({
          path: jsonPointer(["rowAction", "open"]),
          code: "invalid-value",
          message: `Row actions form a cycle: ${[...seen, start].join(" -> ")}.`,
          hint: "A chain may not revisit a view it already opened; point this row action at a different table view or remove it.",
          document: seen[seen.length - 1] ?? start,
        });
        break;
      }
      seen.push(cur);
    }
  }
  const hops = (id: string, trail: readonly string[]): number => {
    const n = next(id);
    return n === undefined || trail.includes(n) ? 0 : 1 + hops(n, [...trail, n]);
  };
  for (const id of idx.tables.keys()) {
    if (cyclic.has(id)) continue;
    const n = next(id);
    if (n === undefined) continue;
    const length = hops(id, [id]);
    if (length > MAX_ROW_ACTION_DEPTH && hops(n, [id, n]) <= MAX_ROW_ACTION_DEPTH) {
      errors.push({
        path: jsonPointer(["rowAction", "open"]),
        code: "invalid-value",
        message: `Row actions starting at "${id}" are ${length} hops long; the most allowed is ${MAX_ROW_ACTION_DEPTH}.`,
        hint: `Shorten the chain to at most ${MAX_ROW_ACTION_DEPTH} hops (remove a rowAction).`,
        document: id,
      });
    }
  }
  // A calendar can start a chain but is never a target, so it cannot be part of a cycle; only the length counts.
  for (const calendar of idx.calendars.values()) {
    const open = inPlace(calendar.rowAction);
    if (open === undefined || !idx.tables.has(open)) continue;
    const rest = hops(open, [open]);
    if (rest <= MAX_ROW_ACTION_DEPTH && 1 + rest > MAX_ROW_ACTION_DEPTH) {
      errors.push({
        path: jsonPointer(["rowAction", "open"]),
        code: "invalid-value",
        message: `Row actions starting at "${calendar.id}" are ${1 + rest} hops long; the most allowed is ${MAX_ROW_ACTION_DEPTH}.`,
        hint: `Shorten the chain to at most ${MAX_ROW_ACTION_DEPTH} hops (remove a rowAction).`,
        document: calendar.id,
      });
    }
  }
  // A board can start a chain but is never a target, so it cannot be part of a cycle; only the length counts.
  for (const board of idx.boards.values()) {
    const open = inPlace(board.rowAction);
    if (open === undefined || !idx.tables.has(open)) continue;
    const rest = hops(open, [open]);
    if (rest <= MAX_ROW_ACTION_DEPTH && 1 + rest > MAX_ROW_ACTION_DEPTH) {
      errors.push({
        path: jsonPointer(["rowAction", "open"]),
        code: "invalid-value",
        message: `Row actions starting at "${board.id}" are ${1 + rest} hops long; the most allowed is ${MAX_ROW_ACTION_DEPTH}.`,
        hint: `Shorten the chain to at most ${MAX_ROW_ACTION_DEPTH} hops (remove a rowAction).`,
        document: board.id,
      });
    }
  }
}

/** De-duplicated field-id list for `allowed`/hint lists (card 45b: one owner for the seven copies). */
function entityFieldIds(entity: EntityDocument): string[] {
  return [...new Set(entity.fields.map((f) => f.id))];
}

/**
 * The field helpers every view-kind checker repeats (card 45b): `find`/`idsOfType`
 * over the entity plus `unknown`/`typed` error reports on the view document.
 * File-local by design — the error wording is the frozen validator contract.
 */
interface ViewFieldChecker {
  readonly fieldIds: string[];
  readonly find: (id: string) => Field | undefined;
  readonly idsOfType: (types: readonly FieldType[]) => string[];
  readonly unknown: (id: string, path: Path) => void;
  readonly typed: (id: string, path: Path, role: string, types: readonly FieldType[]) => Field | undefined;
}

function viewFieldChecker(errors: DocumentError[], view: { readonly id: string }, entity: EntityDocument, viewKind: "calendar" | "board"): ViewFieldChecker {
  const fieldIds = entityFieldIds(entity);
  const find = (id: string): Field | undefined => entity.fields.find((f) => f.id === id);
  const idsOfType = (types: readonly FieldType[]): string[] => [...new Set(entity.fields.filter((f) => types.includes(f.type)).map((f) => f.id))];
  const unknown = (id: string, path: Path): void => {
    errors.push(refError(view.id, path, `Field "${id}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
  };
  /** Reports an unknown field, or one whose type is not allowed; returns the field when it is fine. */
  const typed = (id: string, path: Path, role: string, types: readonly FieldType[]): Field | undefined => {
    const field = find(id);
    if (!field) {
      unknown(id, path);
      return undefined;
    }
    if (!types.includes(field.type)) {
      const allowed = idsOfType(types);
      errors.push({
        path: jsonPointer(path),
        code: "invalid-value",
        message: `"${id}" is a ${field.type} field, but a ${viewKind}'s ${role} must be a ${types.join(" or ")} field.`,
        hint:
          // The instants warning is the calendar's (local-day placement); the
          // board's hand-rolled checks never had it — keep the wording frozen.
          field.type === "datetime" && viewKind === "calendar"
            ? "Use a date field; placing instants on local days is not supported yet."
            : allowed.length > 0
              ? `Use one of: ${allowed.join(", ")}.`
              : `Entity "${entity.id}" has no ${types.join(" or ")} field; add one.`,
        document: view.id,
        allowed,
      });
      return undefined;
    }
    return field;
  };
  return { fieldIds, find, idsOfType, unknown, typed };
}

/**
 * The omitted-titleField fallback both calendar and board repeat (card 45b):
 * `defaultTitleField` (card 45a) or a `required` error whose wording names the
 * view's role ("entries"/"cards"). Returns the title to use, if any.
 */
function checkViewTitle(
  errors: DocumentError[],
  view: { readonly id: string },
  entity: EntityDocument,
  checker: ViewFieldChecker,
  titleField: string | undefined,
  titleTypes: readonly FieldType[],
  titleWord: string,
): string | undefined {
  if (titleField !== undefined) {
    return checker.typed(titleField, ["titleField"], "titleField", titleTypes) ? titleField : undefined;
  }
  const title = defaultTitleField(entity);
  if (title === undefined) {
    const allowed = checker.idsOfType(titleTypes);
    errors.push({
      path: jsonPointer(["titleField"]),
      code: "required",
      message: `Entity "${entity.id}" has no text field to title ${titleWord} with, so "titleField" is required.`,
      hint: allowed.length > 0 ? `Set "titleField" to a select field: ${allowed.join(", ")}.` : `Add a text or select field to "${entity.id}" and set "titleField" to it.`,
      document: view.id,
      allowed,
    });
  }
  return title;
}

/**
 * The filter/sort/actions tail both calendar and board run verbatim (card 45b).
 * The order of the checks is part of the frozen error sequence.
 */
function checkViewFilterSortTail(
  errors: DocumentError[],
  checker: ViewFieldChecker,
  entity: EntityDocument,
  view: CalendarView | BoardView,
  idx: SetIndex,
): void {
  checkConditionFields(view.filter, ["filter"], (id, path) => {
    if (isReservedIdField(entity, id)) return;
    if (!checker.find(id)) checker.unknown(id, path);
  });
  checkRelativeDateFields(errors, view.id, entity, view.filter, ["filter"]);
  checkReferenceOps(errors, view.id, entity, view.filter, ["filter"]);
  checkDatetimeConditions(errors, view.id, entity, view.filter, ["filter"]);
  checkTimeTagsConditions(errors, view.id, entity, view.filter, ["filter"]);
  view.sort?.forEach((key, i) => {
    if (key.via !== undefined) {
      // Card 116: the key sorts a field of the record the reference points to.
      checkSortVia(errors, view.id, entity, idx, key.via, key.field, ["sort", i]);
      return;
    }
    if (!checker.find(key.field)) checker.unknown(key.field, ["sort", i, "field"]);
    else { checkNotReference(errors, view.id, entity, key.field, ["sort", i, "field"], "sort key"); checkNotTags(errors, view.id, entity, key.field, ["sort", i, "field"], "sort key"); }
  });
  checkRecordActionRefs(errors, view, entity);
  if (view.rowAction) checkRowActionTarget(errors, view, entity, idx);
  if (view.kind === "board" && view.columnsFrom !== undefined) checkColumnsFrom(errors, view, entity);
  // Moving an item writes its grouping / date field, so a read-only one cannot be moved (RFC 0010 item 8).
  if (view.editable === true) {
    if (view.kind === "board") view.groupBy.forEach((g, i) => checkNotReadOnly(errors, view.id, entity, g.field, ["groupBy", i, "field"], "moved between columns (an editable board writes it)"));
    else checkNotReadOnly(errors, view.id, entity, view.dateField, ["dateField"], "moved to another day (an editable calendar writes it)");
  }
}

/** Checks a calendar's entity and every field it uses. */
function checkCalendarFields(errors: DocumentError[], view: CalendarView, idx: SetIndex): void {
  const entity = idx.entities.get(view.entity);
  if (!entity) {
    errors.push(refError(view.id, ["entity"], `View references unknown entity "${view.entity}".`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
    return;
  }
  const checker = viewFieldChecker(errors, view, entity, "calendar");
  const { find, unknown, typed, fieldIds } = checker;

  typed(view.dateField, ["dateField"], "dateField", ["date"]);
  const title = checkViewTitle(errors, view, entity, checker, view.titleField, CALENDAR_TITLE_FIELD_TYPES, "entries");
  view.detailFields?.forEach((id, i) => {
    const path: Path = ["detailFields", i];
    if (!find(id)) unknown(id, path);
    else if (id === view.dateField || id === title) {
      errors.push({
        path: jsonPointer(path),
        code: "invalid-value",
        message: `Detail field "${id}" is already shown as the calendar's ${id === view.dateField ? "date" : "title"}.`,
        hint: "Remove it or pick another field.",
        document: view.id,
        allowed: fieldIds.filter((f) => f !== view.dateField && f !== title),
      });
    }
  });
  if (view.colorField !== undefined) typed(view.colorField, ["colorField"], "colorField", CALENDAR_COLOR_FIELD_TYPES);
  // RFC 0008 item 3: the completion toggle patches one boolean field. A field
  // is either date or boolean, so `typed` already refuses naming the dateField;
  // the reachable overlap is the board's, where a boolean CAN group.
  if (view.doneField !== undefined) typed(view.doneField, ["doneField"], "doneField", ["boolean"]);
  checkEditFormView(errors, view, entity, idx, checker.unknown);
  checkViewFilterSortTail(errors, checker, entity, view, idx);
}

/** Checks a board's entity and every field it uses. */
function checkBoardFields(errors: DocumentError[], view: BoardView, idx: SetIndex): void {
  const entity = idx.entities.get(view.entity);
  if (!entity) {
    errors.push(refError(view.id, ["entity"], `View references unknown entity "${view.entity}".`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
    return;
  }
  const checker = viewFieldChecker(errors, view, entity, "board");
  const { find, unknown, typed, fieldIds } = checker;
  /** A required boolean can only ever be true, so it cannot usefully group a board. */
  const groupable = (field: Field): boolean => BOARD_GROUP_FIELD_TYPES.includes(field.type) && !(field.type === "boolean" && field.required === true);
  const groupableIds = entity.fields.filter(groupable).map((f) => f.id);

  view.groupBy.forEach((g, i) => {
    const path: Path = ["groupBy", i, "field"];
    const field = find(g.field);
    if (!field) {
      unknown(g.field, path);
      return;
    }
    if (!groupable(field)) {
      const required = field.type === "boolean" && field.required === true;
      errors.push({
        path: jsonPointer(path),
        code: "invalid-value",
        message: required
          ? `"${g.field}" is a required boolean field, so it can only be true and cannot group a board.`
          : field.type === "tags"
            ? `"${g.field}" is a tags field, so it cannot group a board: a card carries many tags and a column needs one value per card.`
            : `"${g.field}" is a ${field.type} field, but a board's groupBy must be a select, boolean or reference field.`,
        hint: required
          ? "Use a different field, or make it optional so it has two values."
          : field.type === "tags"
            ? "Group by a select, boolean or reference field; filter by tags instead (contains/in match any element)."
            : field.type === "datetime"
              ? "Use a select, boolean or reference field; grouping by instants is not supported yet."
            : groupableIds.length > 0
            ? `Use one of: ${groupableIds.join(", ")}.`
            : `Entity "${entity.id}" has no groupable field; add a select, boolean or reference field.`,
        document: view.id,
        allowed: groupableIds,
      });
    }
  });

  // RFC 0008 item 3: the completion toggle patches one boolean field.
  if (view.doneField !== undefined) {
    const done = typed(view.doneField, ["doneField"], "doneField", ["boolean"]);
    if (done && view.groupBy.some((g) => g.field === view.doneField)) {
      errors.push({
        path: jsonPointer(["doneField"]), code: "invalid-value",
        message: `doneField "${view.doneField}" also groups this board; a card cannot both toggle it and move columns with it.`,
        hint: "Pick a boolean field the board does not group by.", document: view.id,
        allowed: entity.fields.filter((f) => f.type === "boolean" && !view.groupBy.some((g) => g.field === f.id)).map((f) => f.id),
      });
    }
  }

  // Present-case wording is byte-identical to the checker's `typed` for
  // BOARD_TITLE_FIELD_TYPES (verified against the deleted block); only the
  // missing-title noun differs ("cards"), which checkViewTitle parameterises.
  const title = checkViewTitle(errors, view, entity, checker, view.titleField, BOARD_TITLE_FIELD_TYPES, "cards");

  view.cardFields?.forEach((id, i) => {
    const path: Path = ["cardFields", i];
    if (!find(id)) unknown(id, path);
    else if (id === title) {
      errors.push({
        path: jsonPointer(path),
        code: "invalid-value",
        message: `Card field "${id}" is already shown as the board's title.`,
        hint: "Remove it or pick another field.",
        document: view.id,
        allowed: fieldIds.filter((f) => f !== title),
      });
    }
  });

  checkEditFormView(errors, view, entity, idx, unknown);
  checkViewFilterSortTail(errors, checker, entity, view, idx);
}

/** Checks that each id in a view's `recordActions` is an action of the view's entity. */
function checkRecordActionRefs(errors: DocumentError[], view: TableView | CalendarView | BoardView, entity: EntityDocument): void {
  const ids = (entity.actions ?? []).map((a) => a.id);
  view.recordActions?.forEach((id, i) => {
    if (ids.includes(id)) return;
    errors.push(
      refError(view.id, ["recordActions", i], `"${id}" is not an action of entity "${entity.id}".`, ids.length > 0 ? `Use one of: ${ids.join(", ")}, or add the action to the entity first.` : `Entity "${entity.id}" declares no actions; add the action to the entity first.`, ids),
    );
  });
}

/** Checks that a table's `delete.confirm.subjectField` is a field of the view's entity (card 119). */
function checkTableDeleteRefs(errors: DocumentError[], view: TableView, entity: EntityDocument): void {
  const subject = view.delete?.confirm?.subjectField;
  if (subject === undefined) return;
  const fieldIds = entityFieldIds(entity);
  if (fieldIds.includes(subject)) return;
  errors.push(refError(view.id, ["delete", "confirm", "subjectField"], `Field "${subject}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
}

/** Checks that the fields an action's `visibleWhen` reads exist on its entity and fit the ops used on them (RFC 0007). */
function checkActionConditions(errors: DocumentError[], entity: EntityDocument): void {
  const fieldIds = entityFieldIds(entity);
  entity.actions?.forEach((action, i) => {
    const subject = action.confirm?.subjectField;
    if (subject !== undefined && !fieldIds.includes(subject)) {
      errors.push(refError(entity.id, ["actions", i, "confirm", "subjectField"], `Field "${subject}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
    }
    const base: Path = ["actions", i, "visibleWhen"];
    checkConditionFields(action.visibleWhen, base, (fieldId, path) => {
      if (!fieldIds.includes(fieldId)) {
        errors.push(refError(entity.id, path, `Field "${fieldId}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
      }
    });
    checkRelativeDateFields(errors, entity.id, entity, action.visibleWhen, base);
    checkReferenceOps(errors, entity.id, entity, action.visibleWhen, base);
    checkDatetimeConditions(errors, entity.id, entity, action.visibleWhen, base);
checkTimeTagsConditions(errors, entity.id, entity, action.visibleWhen, base);
  });
}

/** Checks each reference field of an entity: the target entity exists and `display` is a text or select field on it. */
function checkReferenceFields(errors: DocumentError[], entity: EntityDocument, idx: SetIndex): void {
  entity.fields.forEach((field, i) => {
    if (field.type !== "reference") return;
    const path: Path = ["fields", i];
    const target = idx.entities.get(field.entity);
    if (!target) {
      errors.push(refError(entity.id, [...path, "entity"], `Reference field "${field.id}" points at unknown entity "${field.entity}".`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
      return;
    }
    if (field.colorFrom !== undefined) {
      const colour = target.fields.find((f) => f.id === field.colorFrom);
      if (!colour) {
        errors.push(
          refError(entity.id, [...path, "colorFrom"], `Field "${field.colorFrom}" is not on entity "${target.id}".`, `Use a text or select field id on "${target.id}" (RFC 0008 item 8).`, target.fields.filter(isLabelField).map((f) => f.id)),
        );
      } else if (!isLabelField(colour)) {
        errors.push({
          path: jsonPointer([...path, "colorFrom"]),
          code: "invalid-value",
          message: `"colorFrom" must be a hex text or colour-optioned select field, but "${colour.id}" on "${target.id}" is a ${colour.type} field.`,
          hint: `Use one of: ${target.fields.filter(isLabelField).map((f) => f.id).join(", ") || "(none; add a text field to the target)"}.`,
          document: entity.id,
        });
      }
    }
    if (field.display === undefined) return;
    const shown = target.fields.find((f) => f.id === field.display);
    if (!shown) {
      errors.push(
        refError(entity.id, [...path, "display"], `Field "${field.display}" is not on entity "${target.id}".`, `Use a text or select field id on "${target.id}".`, target.fields.filter(isLabelField).map((f) => f.id)),
      );
    } else if (!isLabelField(shown)) {
      errors.push({
        path: jsonPointer([...path, "display"]),
        code: "invalid-value",
        message: `"display" must be a text or select field, but "${shown.id}" on "${target.id}" is a ${shown.type} field.`,
        hint: `Use one of: ${target.fields.filter(isLabelField).map((f) => f.id).join(", ") || "(none; add a text field to the target)"}.`,
        document: entity.id,
      });
    }
  });
}

const isLabelField = (f: Field): boolean => f.type === "text" || f.type === "select";

/** A table's `groupBy` against its entity (RFC 0013 item 5): a field a heading can show, and groups that can be sorted. */
function checkTableGroupFields(errors: DocumentError[], view: TableView, entity: EntityDocument, checkField: (id: string, path: Path) => void): void {
  const groupBy = view.groupBy;
  if (groupBy === undefined) return;
  checkField(groupBy.field, ["groupBy", "field"]);
  const field = entity.fields.find((f) => f.id === groupBy.field);
  const groupable: readonly string[] = TABLE_GROUP_FIELD_TYPES;
  if (field !== undefined && !groupable.includes(field.type)) {
    const allowed = entity.fields.filter((f) => groupable.includes(f.type)).map((f) => f.id);
    errors.push({ path: jsonPointer(["groupBy", "field"]), code: "invalid-value", message: `A table cannot group by the ${field.type} field "${field.id}".`, hint: `Group by a ${TABLE_GROUP_FIELD_TYPES.join(", ")} field${allowed.length > 0 ? `: ${allowed.join(", ")}` : ""}.`, document: view.id, allowed });
  }
  // RFC 0013 item 8: one heading would cover amounts that are not the same.
  if (field?.type === "number" && field.unitFrom?.field !== undefined) {
    errors.push({ path: jsonPointer(["groupBy", "field"]), code: "invalid-value", message: `A table cannot group by "${field.id}": its unit is in "${field.unitFrom.field}", so one heading would cover different amounts.`, hint: "Group by another field.", document: view.id });
  }
  const orderBy = groupBy.orderBy;
  if (orderBy !== undefined) {
    checkField(orderBy, ["groupBy", "orderBy"]);
    checkNotReference(errors, view.id, entity, orderBy, ["groupBy", "orderBy"], "sort key");
    checkNotTags(errors, view.id, entity, orderBy, ["groupBy", "orderBy"], "sort key");
  } else if (field?.type === "reference") {
    errors.push({ path: jsonPointer(["groupBy"]), code: "required", message: `Grouping by the reference field "${field.id}" needs an "orderBy".`, hint: 'A record id says nothing about order: name the field that orders the groups, e.g. "orderBy": "<a number or text field>".', document: view.id });
  }
}

/**
 * A sort key's `via` (card 116): the reference field it names on the row's entity, and the field it
 * sorts on the record the reference points to. The target's field must be a plain one — a sort goes
 * through one reference only — and the reserved "id" is not a field, so it is not a sort key either.
 */
function checkSortVia(errors: DocumentError[], document: string, entity: EntityDocument, idx: SetIndex, via: string, field: string, base: Path): void {
  const viaField = entity.fields.find((f) => f.id === via);
  if (viaField === undefined) {
    errors.push(refError(document, [...base, "via"], `Field "${via}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, entityFieldIds(entity)));
    return;
  }
  if (viaField.type !== "reference") {
    errors.push({
      path: jsonPointer([...base, "via"]),
      code: "invalid-value",
      message: `A sort can go through a reference field only, and "${via}" is a ${viaField.type} field.`,
      hint: `Sort through a reference field to order rows by a field of the record it points to, or drop "via" to sort by a field of "${entity.id}" itself.`,
      document,
    });
    return;
  }
  const target = idx.entities.get(viaField.entity);
  if (target === undefined) return; // the reference field's own unknown target is reported on the entity
  const targetField = target.fields.find((f) => f.id === field);
  if (targetField === undefined) {
    errors.push(refError(document, [...base, "field"], `Field "${field}" is not on entity "${target.id}", the entity "${via}" points to.`, `Use a field id on "${target.id}".`, entityFieldIds(target)));
    return;
  }
  if (targetField.type === "reference") {
    errors.push({
      path: jsonPointer([...base, "field"]),
      code: "invalid-value",
      message: `A sort through "${via}" cannot go on to "${field}": it is a reference field, and a sort goes through one reference only.`,
      hint: `Sort by a plain field of the referenced record instead.`,
      document,
    });
  } else if (targetField.type === "tags") {
    errors.push({
      path: jsonPointer([...base, "field"]),
      code: "invalid-value",
      message: `A sort through "${via}" cannot use "${field}": a tags field holds a list, so it has no order.`,
      hint: `Sort by a plain field of the referenced record.`,
      document,
    });
  }
}

/** Reference fields cannot be sort keys (RFC 0011 item 3 lets them be quick filters). */
function checkNotReference(errors: DocumentError[], document: string, entity: EntityDocument, fieldId: string, path: Path, what: string): void {
  const field = entity.fields.find((f) => f.id === fieldId);
  if (field?.type !== "reference") return;
  errors.push({
    path: jsonPointer(path),
    code: "invalid-value",
    message: `Reference field "${fieldId}" cannot be a ${what}.`,
    hint: "Reference fields hold a record id, so they cannot be a sort key. Use a fixed filter with eq, neq, in, empty or notEmpty instead.",
    document,
  });
}

/** A quick filter's `default` and `placeholder` against its field (RFC 0010 items 4 and 5). */
function checkQuickFilterExtras(errors: DocumentError[], document: string, entity: EntityDocument, filter: QuickFilter, base: Path): void {
  const field = entity.fields.find((f) => f.id === filter.field);
  if (!field) return; // unknown fields are reported elsewhere
  const bad = (key: string, message: string, hint: string, sub: Path = []): void => {
    errors.push({ path: jsonPointer([...base, key, ...sub]), code: "invalid-value", message, hint, document });
  };
  if (filter.placeholder !== undefined && field.type !== "text") {
    bad("placeholder", `A placeholder only applies to a text quick filter, and "${field.id}" is a ${field.type} field.`, "Remove the placeholder, or filter a text field.");
  }
  const value: unknown = filter.default;
  if (value === undefined || isParamRef(value)) return; // a param's type is checked by checkQuickFilterParam
  const shape = (hint: string): void => bad("default", `The default for ${field.type} quick filter "${field.id}" has the wrong shape.`, hint);
  switch (field.type) {
    case "text":
      if (typeof value !== "string") shape('Use a string, e.g. "draft".');
      return;
    case "time":
      if (typeof value !== "string" || !isHhMm(value)) shape('Use a time like "09:30" (HH:MM).');
      return;
    case "boolean":
      if (typeof value !== "boolean") shape("Use true or false.");
      return;
    case "select": {
      const allowed = field.options.values.map(optionValue);
      if (typeof value !== "string" || !allowed.includes(value)) {
        bad("default", `${JSON.stringify(value)} is not an option of select field "${field.id}".`, `Use one of: ${allowed.join(", ")}.`);
      }
      return;
    }
    case "reference":
      if (typeof value !== "string" || value === "") shape("Use a record id of the target entity, as a non-empty string.");
      return;
    case "tags":
      if (!Array.isArray(value) || value.some((t) => typeof t !== "string" || t === "")) shape('Use an array of non-empty strings, e.g. ["urgent"].');
      return;
    case "number":
    case "date":
    case "datetime": {
      const hint = field.type === "number" ? "Use { from?, to? } with numbers, e.g. { \"from\": 10 }." : field.type === "date" ? 'Use { from?, to? } with dates like "2026-10-04".' : 'Use { from?, to? } with instants like "2026-10-17T09:30:00.000Z".';
      if (typeof value !== "object" || value === null || Array.isArray(value)) return shape(hint);
      const range = value as Record<string, unknown>;
      for (const key of Object.keys(range)) {
        if (key !== "from" && key !== "to") bad("default", `Unknown key "${key}" in the default of "${field.id}".`, hint, [key]);
      }
      for (const end of ["from", "to"]) {
        const bound = range[end];
        if (bound === undefined || isParamRef(bound)) continue;
        if (isPeriodStart(bound)) {
          bad("default", `A quick filter's default cannot be { "startOf" }: only a condition resolves it.`, 'Put { "startOf" } in the view\'s "filter" or a named filter, or give the default a fixed value.', [end]);
          continue;
        }
        const ok = field.type === "number" ? typeof bound === "number" && Number.isFinite(bound) : typeof bound === "string" && (field.type === "date" ? isIsoDate(bound) : isIsoDatetime(bound));
        if (!ok) bad("default", `${JSON.stringify(bound)} is not a valid "${end}" bound for ${field.type} field "${field.id}".`, hint, [end]);
      }
      const { from, to } = range;
      if ((typeof from === "number" && typeof to === "number" && from > to) || (typeof from === "string" && typeof to === "string" && from > to)) {
        bad("default", `The default's "from" is after its "to".`, 'Swap them, or drop one end.');
      }
      return;
    }
    default:
      return;
  }
}

/** A `readOnly` field (RFC 0010 item 8) is set by the server: a form cannot ask for it and a table cannot edit it in place. */
function checkNotReadOnly(errors: DocumentError[], document: string, entity: EntityDocument, fieldId: string, path: Path, what: string): void {
  const field = entity.fields.find((f) => f.id === fieldId);
  if (field?.readOnly !== true) return;
  errors.push({
    path: jsonPointer(path),
    code: "invalid-value",
    message: `Field "${fieldId}" is read-only, so it cannot be ${what}.`,
    hint: 'The server sets a "readOnly" field. Show it in a table column without "editable", or remove "readOnly" from the entity field.',
    document,
  });
}

/** A tags field holds a list (RFC 0008 item 15): no order, no partition. */
function checkNotTags(errors: DocumentError[], document: string, entity: EntityDocument, fieldId: string, path: Path, what: string): void {
  const field = entity.fields.find((f) => f.id === fieldId);
  if (field?.type !== "tags") return;
  errors.push({
    path: jsonPointer(path),
    code: "invalid-value",
    message: `Tags field "${fieldId}" cannot be a ${what}.`,
    hint: "A tags field holds a list, so it has no order and no partition. Use a tags-valued filter (contains/in match any element) instead.",
    document,
  });
}

const REFERENCE_OPS: readonly ConditionOp[] = ["eq", "neq", "in", "empty", "notEmpty"];

/** Reports a comparison other than eq, neq, in, empty and notEmpty on a reference field. */
function checkReferenceOps(errors: DocumentError[], document: string, entity: EntityDocument, condition: Condition | undefined, base: Path): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkReferenceOps(errors, document, entity, c, [...base, "conditions", i]));
      return;
    case "not":
      checkReferenceOps(errors, document, entity, condition.condition, [...base, "condition"]);
      return;
    case "viewerIn":
    case "fieldEqFact": // comparing a reference with the viewer's own fact value is the point (RFC 0009 item 1)
      return;
    default: {
      const field = entity.fields.find((f) => f.id === condition.field);
      if (field?.type !== "reference" || REFERENCE_OPS.includes(condition.op)) return;
      errors.push({
        path: jsonPointer([...base, "op"]),
        code: "invalid-value",
        message: `"${condition.op}" cannot be used on reference field "${field.id}": it holds a record id.`,
        hint: `Use one of: ${REFERENCE_OPS.join(", ")}.`,
        document,
      });
    }
  }
}

/** Checks the SHAPE of a declared sub-record section (RFC 0009 item 3); its entity/field refs are checked in the set pass. */
function checkSubRecordSection(errors: Errors, value: unknown, path: Path): void {
  if (!isObject(value)) {
    errors.add(path, "type", '"subRecords" must be a JSON object.', 'Use { "entity", "via", "titleField", "doneField", "orderField?", "addLabel?" } (RFC 0009 item 3).');
    return;
  }
  checkKeys(errors, value, path, ["entity", "via", "titleField", "doneField"], ["orderField", "movable", "addLabel"]);
  checkId(errors, value, path, "entity");
  checkId(errors, value, path, "via");
  checkId(errors, value, path, "titleField");
  checkId(errors, value, path, "doneField");
  checkId(errors, value, path, "orderField");
  checkBoolean(errors, value, path, "movable");
  if (value["movable"] === true && value["orderField"] === undefined) {
    errors.add([...path, "movable"], "required", '"movable" needs an "orderField".', "Name the number field that holds each row's position, or leave movable out.");
  }
  checkBoundedLabel(errors, value, path, "addLabel");
}

/**
 * Reports a condition that does not fit a `time` or `tags` field (RFC 0008 items 14–15, card 47k).
 * A time compares like a date but never takes a relative date (that rule is checkRelativeDateFields,
 * which only accepts `date` fields) and has no substring; a tags list matches ANY element through
 * contains/in and has no ordering, so gt/gte/lt/lte are refused.
 */
function checkTimeTagsConditions(errors: DocumentError[], document: string, entity: EntityDocument, condition: Condition | undefined, base: Path): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkTimeTagsConditions(errors, document, entity, c, [...base, "conditions", i]));
      return;
    case "not":
      checkTimeTagsConditions(errors, document, entity, condition.condition, [...base, "condition"]);
      return;
    case "viewerIn":
    case "fieldEqFact": // the viewer's own value: no record field to fit
    case "empty":
    case "notEmpty":
      return;
    default: {
      const field = entity.fields.find((f) => f.id === condition.field);
      if (!field) return;
      if (field.type === "time") {
        if (condition.op === "contains") {
          errors.push({
            path: jsonPointer([...base, "op"]),
            code: "invalid-value",
            message: `"contains" cannot be used on time field "${field.id}": it holds a time of day, not free text.`,
            hint: "Use one of: eq, neq, gt, gte, lt, lte, in, empty, notEmpty with a time like \"09:30\".",
            document,
          });
          return;
        }
        const bad = (path: Path, value: unknown): void => {
          if (isParamRef(value) || isPeriodStart(value)) return; // reported by the param check / checkRelativeDateFields
          if (typeof value === "string" && isHhMm(value)) return;
          errors.push({ path: jsonPointer(path), code: "invalid-value", message: `${JSON.stringify(value)} is not a time like "09:30" for time field "${field.id}".`, hint: "Use HH:MM (24-hour, zero-padded).", document });
        };
        if (condition.op === "in") condition.values.forEach((v, i) => bad([...base, "values", i], v));
        else bad([...base, "value"], condition.value);
        return;
      }
      if (field.type !== "tags") return;
      if (condition.op === "gt" || condition.op === "gte" || condition.op === "lt" || condition.op === "lte") {
        errors.push({
          path: jsonPointer([...base, "op"]),
          code: "invalid-value",
          message: `"${condition.op}" cannot be used on tags field "${field.id}": a list has no total order.`,
          hint: "Use contains or in (either matches ANY element), or wrap them in not.",
          document,
        });
        return;
      }
      const bad = (path: Path, value: unknown): void => {
        if (isParamRef(value) || isPeriodStart(value) || (typeof value === "string" && value !== "")) return;
        errors.push({ path: jsonPointer(path), code: "invalid-value", message: `${JSON.stringify(value)} is not a tag for tags field "${field.id}".`, hint: "A tags condition compares with a non-empty text tag.", document });
      };
      if (condition.op === "in") condition.values.forEach((v, i) => bad([...base, "values", i], v));
      else if (condition.op === "contains") bad([...base, "value"], condition.value);
    }
  }
}

/** Reports, on a datetime field, a `contains` or a value that is not an instant in the one stored form (RFC 0007). */
function checkDatetimeConditions(errors: DocumentError[], document: string, entity: EntityDocument, condition: Condition | undefined, base: Path): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkDatetimeConditions(errors, document, entity, c, [...base, "conditions", i]));
      return;
    case "not":
      checkDatetimeConditions(errors, document, entity, condition.condition, [...base, "condition"]);
      return;
    case "viewerIn":
    case "fieldEqFact": // no literal to check the instant form of
    case "empty":
    case "notEmpty":
      return;
    default: {
      const field = entity.fields.find((f) => f.id === condition.field);
      if (field?.type !== "datetime") return;
      const canonical = 'Write an instant like "2026-10-17T09:30:00.000Z": UTC, three fractional digits, a trailing Z.';
      if (condition.op === "contains") {
        errors.push({
          path: jsonPointer([...base, "op"]),
          code: "invalid-value",
          message: `"contains" cannot be used on datetime field "${field.id}": it holds an instant.`,
          hint: "Use one of: eq, neq, gt, gte, lt, lte, in, empty, notEmpty.",
          document,
        });
        return;
      }
      const bad = (path: Path, value: unknown): void => {
        if (isRelativeDate(value) || isRelativeInstant(value) || isPeriodStart(value) || isParamRef(value)) return; // reported by checkRelativeDateFields / the param check
        if (typeof value === "string" && isIsoDatetime(value)) return;
        errors.push({ path: jsonPointer(path), code: "invalid-value", message: `${JSON.stringify(value)} is not an instant in the stored form for datetime field "${field.id}".`, hint: canonical, document });
      };
      if (condition.op === "in") condition.values.forEach((v, i) => bad([...base, "values", i], v));
      else bad([...base, "value"], condition.value);
    }
  }
}

/** Reports a relative date compared with a field that is not a date field (fields that do not exist are reported elsewhere). */
function checkRelativeDateFields(errors: DocumentError[], document: string, entity: EntityDocument, condition: Condition | undefined, base: Path): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkRelativeDateFields(errors, document, entity, c, [...base, "conditions", i]));
      return;
    case "not":
      checkRelativeDateFields(errors, document, entity, condition.condition, [...base, "condition"]);
      return;
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (isRelativeInstant(condition.value)) {
        const target = entity.fields.find((f) => f.id === condition.field);
        if (!target || target.type === "datetime") return;
        errors.push({
          path: jsonPointer([...base, "value"]),
          code: "invalid-value",
          message: `A relative instant ({ "hoursFromNow" }) can only be compared with a datetime field, but "${target.id}" is a ${target.type} field.`,
          hint: `Use ${exampleFor(condition.op, target.type)}, or point "${condition.op}" at a datetime field.`,
          document,
        });
        return;
      }
      if (isPeriodStart(condition.value)) {
        const target = entity.fields.find((f) => f.id === condition.field);
        if (!target || target.type === "date" || target.type === "datetime") return;
        errors.push({
          path: jsonPointer([...base, "value"]),
          code: "invalid-value",
          message: `The start of a period ({ "startOf" }) can only be compared with a date or datetime field, but "${target.id}" is a ${target.type} field, so nothing would resolve it.`,
          hint: `Use ${exampleFor(condition.op, target.type)}, or point "${condition.op}" at a date or datetime field.`,
          document,
        });
        return;
      }
      if (!isRelativeDate(condition.value)) return;
      const field = entity.fields.find((f) => f.id === condition.field);
      if (!field || field.type === "date") return;
      errors.push({
        path: jsonPointer([...base, "value"]),
        code: "invalid-value",
        message: `A relative date ({ "daysFromToday" }) can only be compared with a date field, but "${field.id}" is a ${field.type} field.`,
        hint: `Use ${exampleFor(condition.op, field.type)}, or point "${condition.op}" at a date field.`,
        document,
      });
      return;
    }
    default:
      return;
  }
}

/** A correct example of this op on a field of this (non-date) type, for the hint. */
function exampleFor(op: ConditionOp, type: FieldType): string {
  const sample = type === "number" ? "5" : type === "boolean" ? "true" : type === "datetime" ? '"2026-10-17T09:30:00.000Z"' : '"text"';
  return `{ "op": "${op}", "field": "<${type} field>", "value": ${sample} }`;
}

/** Checks a declared sub-record section's refs (RFC 0009 item 3): child entity exists, `via` is a reference back to the form's entity, the named fields exist with the right types. */
function checkSubRecordRefs(errors: DocumentError[], view: FormView, sub: NonNullable<FormView["sections"][number]["subRecords"]>, idx: SetIndex, base: Path): void {
  const child = idx.entities.get(sub.entity);
  if (!child) {
    errors.push(refError(view.id, [...base, "entity"], `Sub-record entity "${sub.entity}" is not in the set.`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
    return;
  }
  const via = child.fields.find((f) => f.id === sub.via);
  if (!via || via.type !== "reference") {
    errors.push(refError(view.id, [...base, "via"], `Field "${sub.via}" on "${child.id}" is not a reference field.`, "Name a reference field on the child entity that points back at this form's entity.", child.fields.filter((f) => f.type === "reference").map((f) => f.id)));
  } else if (via.entity !== view.entity) {
    errors.push({ path: jsonPointer([...base, "via"]), code: "invalid-value", message: `Reference "${sub.via}" on "${child.id}" points at "${via.entity}", not at this form's entity "${view.entity}".`, hint: "The via reference must point back at the form's entity — that link is what scopes the checklist.", document: view.id });
  }
  const title = child.fields.find((f) => f.id === sub.titleField);
  if (!title || title.type !== "text") {
    errors.push(refError(view.id, [...base, "titleField"], `Field "${sub.titleField}" on "${child.id}" is not a text field.`, "The row's input edits a text field.", child.fields.filter((f) => f.type === "text").map((f) => f.id)));
  }
  const done = child.fields.find((f) => f.id === sub.doneField);
  if (!done || done.type !== "boolean") {
    errors.push(refError(view.id, [...base, "doneField"], `Field "${sub.doneField}" on "${child.id}" is not a boolean field.`, "The row's checkbox needs a boolean field.", child.fields.filter((f) => f.type === "boolean").map((f) => f.id)));
  }
  if (sub.orderField !== undefined) {
    const order = child.fields.find((f) => f.id === sub.orderField);
    if (!order || order.type !== "number") {
      errors.push(refError(view.id, [...base, "orderField"], `Field "${sub.orderField}" on "${child.id}" is not a number field.`, "Ordering needs a number field, or omit orderField.", child.fields.filter((f) => f.type === "number").map((f) => f.id)));
    } else if (sub.movable === true && !takesRowPositions(order)) {
      errors.push(refError(view.id, [...base, "orderField"], `Field "${sub.orderField}" on "${child.id}" cannot hold a row's position, so the rows cannot be moved.`, "A movable list writes 1, 2, 3 and on: the field must not be readOnly, have no max, a min of 1 or less, and no step that skips a whole number.", child.fields.filter((f) => f.type === "number" && takesRowPositions(f)).map((f) => f.id)));
    }
  }
}

/**
 * Whether a number field accepts every whole number from 1, which a movable checklist writes into it
 * (RFC 0013 item 6): not `readOnly`, no `max`, a `min` of 1 or less, and no `step` that skips a whole number.
 */
export function takesRowPositions(field: NumberField): boolean {
  const { readOnly, min, max, step } = field;
  const whole = (n: number): boolean => Math.abs(n - Math.round(n)) < 1e-9;
  if (readOnly === true || max !== undefined || (min !== undefined && min > 1)) return false;
  return step === undefined || (whole(1 / step) && whole((1 - (min ?? 0)) / step));
}

/** Calls `check` for every field a condition references, with its JSON Pointer. */
function checkConditionFields(condition: Condition | undefined, base: Path, check: (fieldId: string, path: Path) => void): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkConditionFields(c, [...base, "conditions", i], check));
      break;
    case "not":
      checkConditionFields(condition.condition, [...base, "condition"], check);
      break;
    case "viewerIn":
      break;
    default:
      check(condition.field, [...base, "field"]);
  }
}

/**
 * Checks a series `groupBy` against the entity (RFC 0001 slice 2, decisions 2
 * and 3): the field exists, its type may be grouped, and `bucket` only rides
 * a date field. Errors list the qualifying fields the way stat's do.
 */
function checkSeriesFields(errors: DocumentError[], document: string, entity: EntityDocument, groupBy: SeriesWidget["groupBy"], base: Path): void {
  const fieldIds = entityFieldIds(entity);
  const field = entity.fields.find((f) => f.id === groupBy.field);
  if (!field) {
    errors.push(refError(document, [...base, "field"], `Field "${groupBy.field}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
    return;
  }
  if (!SERIES_GROUP_FIELD_TYPES.includes(field.type)) {
    const allowed = [...new Set(entity.fields.filter((f) => SERIES_GROUP_FIELD_TYPES.includes(f.type)).map((f) => f.id))];
    errors.push({
      path: jsonPointer([...base, "field"]),
      code: "invalid-value",
      message: `A series cannot group by "${field.id}"; a ${field.type} field is not a select, boolean, reference, text or date field.`,
      hint: allowed.length > 0 ? `Use one of: ${allowed.join(", ")}.` : `Entity "${entity.id}" has no groupable field; add a select, boolean, reference, text or date field.`,
      document,
      allowed,
    });
    return;
  }
  if (groupBy.bucket !== undefined && field.type !== "date") {
    const dated = [...new Set(entity.fields.filter((f) => f.type === "date").map((f) => f.id))];
    errors.push({
      path: jsonPointer([...base, "bucket"]),
      code: "invalid-value",
      message: `"bucket" groups dates; "${field.id}" is a ${field.type} field, which has no days, weeks or months to bucket.`,
      hint: dated.length > 0 ? `Remove "bucket", or group by a date field: ${dated.join(", ")}.` : 'Remove "bucket", or group by a date field; this entity has none.',
      document,
    });
  }
}

/** Checks that a measure's fields exist on the entity and have a type its op accepts. */
function checkMeasureFields(errors: DocumentError[], document: string, entity: EntityDocument, measure: Measure, base: Path): void {
  if (measure.op === "count") return;
  const fieldIds = entityFieldIds(entity);
  const accepted = MEASURE_FIELD_TYPES[measure.op];
  const check = (fieldId: string, path: Path, types: readonly FieldType[]): void => {
    const field = entity.fields.find((f) => f.id === fieldId);
    if (!field) {
      errors.push(refError(document, path, `Field "${fieldId}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
      return;
    }
    if (!types.includes(field.type)) {
      const allowed = [...new Set(entity.fields.filter((f) => types.includes(f.type)).map((f) => f.id))];
      errors.push({
        path: jsonPointer(path),
        code: "invalid-value",
        message: `"${measure.op}" needs a ${types.join(" or ")} field; "${fieldId}" is a ${field.type} field.`,
        hint: allowed.length > 0 ? `Use one of: ${allowed.join(", ")}.` : `Entity "${entity.id}" has no ${types.join(" or ")} field; add one or pick another op.`,
        document,
        allowed,
      });
    }
  };
  if ("product" in measure) measure.product.forEach((id, i) => check(id, [...base, "product", i], ["number"]));
  else check(measure.field, [...base, "field"], accepted);
}

/** Checks that a dashboard's widgets point at existing views (and, for counts, valid fields). */
function checkDashboard(errors: DocumentError[], doc: DashboardView, idx: SetIndex, embeddable: readonly string[]): void {
  doc.tabs.forEach((tab, i) => {
    tab.items.forEach((item, j) => {
      const itemPath: Path = ["tabs", i, "items", j];
      if (item.widget === "view") {
        if (!idx.forms.has(item.view) && !idx.tables.has(item.view) && !idx.calendars.has(item.view) && !idx.boards.has(item.view)) {
          errors.push(refError(doc.id, [...itemPath, "view"], `Widget references unknown view "${item.view}".`, "Point at a form, table, calendar or board view.", embeddable));
        }
        return;
      }
      const table = idx.tables.get(item.view);
      if (!table) {
        const what = item.widget === "stat" ? "Stat" : item.widget === "series" ? "Series" : "Count";
        const message = idx.calendars.has(item.view)
          ? `${what} widgets work from a table view, but "${item.view}" is a calendar view.`
          : idx.boards.has(item.view)
            ? `${what} widgets work from a table view, but "${item.view}" is a board view.`
            : `${what} widget references unknown table view "${item.view}".`;
        errors.push(refError(doc.id, [...itemPath, "view"], message, "Point at a table view.", [...idx.tables.keys()]));
        return;
      }
      const entity = idx.entities.get(table.entity);
      if (!entity) return; // the table's own missing entity is reported on the table
      const fieldIds = entityFieldIds(entity);
      checkRelativeDateFields(errors, doc.id, entity, item.filter, [...itemPath, "filter"]);
      checkReferenceOps(errors, doc.id, entity, item.filter, [...itemPath, "filter"]);
      checkDatetimeConditions(errors, doc.id, entity, item.filter, [...itemPath, "filter"]);
checkTimeTagsConditions(errors, doc.id, entity, item.filter, [...itemPath, "filter"]);
      checkConditionFields(item.filter, [...itemPath, "filter"], (fieldId, path) => {
        if (isReservedIdField(entity, fieldId)) return;
        if (!fieldIds.includes(fieldId)) {
          errors.push(refError(doc.id, path, `Field "${fieldId}" is not on entity "${entity.id}".`, `Use a field id on "${entity.id}".`, fieldIds));
        }
      });
      if (item.widget === "stat") checkMeasureFields(errors, doc.id, entity, item.measure, [...itemPath, "measure"]);
      if (item.widget === "series") checkSeriesFields(errors, doc.id, entity, item.groupBy, [...itemPath, "groupBy"]);
      if (item.widget === "series") checkMeasureFields(errors, doc.id, entity, item.measure, [...itemPath, "measure"]);
    });
  });
}

// ---- params across a set (RFC 0013 item 1) -----------------------------------

/** What a param of this type may be compared with, and why not otherwise. Undefined: it fits. */
function paramFieldProblem(param: ParamDeclaration, field: Field, op: ConditionOp | "default"): string | undefined {
  const is = (...types: FieldType[]): boolean => types.includes(field.type);
  switch (param.type) {
    case "text":
      if (op === "contains") return is("text", "select", "tags") ? undefined : `"contains" matches text, not a ${field.type} field`;
      return is("text", "select") ? undefined : `a text param fits a text or select field, not a ${field.type} field`;
    case "number":
      return is("number") ? undefined : `a number param fits a number field, not a ${field.type} field`;
    case "boolean":
      return is("boolean") ? undefined : `a boolean param fits a boolean field, not a ${field.type} field`;
    case "date":
      return is("date") ? undefined : `a date param fits a date field, not a ${field.type} field`;
    case "datetime":
      return is("datetime") ? undefined : `a datetime param fits a datetime field, not a ${field.type} field`;
    case "reference":
      if (field.type !== "reference") return `a reference param fits a reference field, not a ${field.type} field`;
      return field.entity === param.entity ? undefined : `the param names a record of "${param.entity}", but the field points at "${field.entity}"`;
  }
}

function checkParamLeaves(
  errors: DocumentError[],
  view: { readonly id: string },
  entity: EntityDocument,
  declared: ReadonlyMap<string, ParamDeclaration>,
  used: Set<string>,
  condition: Condition | undefined,
  base: Path,
): void {
  if (!condition) return;
  switch (condition.op) {
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => checkParamLeaves(errors, view, entity, declared, used, c, [...base, "conditions", i]));
      return;
    case "not":
      checkParamLeaves(errors, view, entity, declared, used, condition.condition, [...base, "condition"]);
      return;
    case "eq":
    case "neq":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
    case "contains": {
      if (!isParamRef(condition.value)) return;
      used.add(condition.value.param);
      const param = declared.get(condition.value.param);
      const field = entity.fields.find((f) => f.id === condition.field);
      if (!param || !field) return; // reported elsewhere
      const problem = paramFieldProblem(param, field, condition.op);
      if (problem !== undefined) {
        errors.push({ path: jsonPointer([...base, "value"]), code: "invalid-value", message: `Param "${param.id}" cannot be compared with "${field.id}": ${problem}.`, hint: "Compare a param with a field of the matching type, or declare the param with the type of the field.", document: view.id });
      }
      return;
    }
    default:
      return;
  }
}

/** A quick filter's default that reads a param: the param's type must fit the field, and ranges read one per end. */
function checkQuickFilterParam(errors: DocumentError[], view: { readonly id: string }, entity: EntityDocument, declared: ReadonlyMap<string, ParamDeclaration>, used: Set<string>, filter: QuickFilter, base: Path): void {
  const value: unknown = filter.default;
  const field = entity.fields.find((f) => f.id === filter.field);
  if (!field) return;
  const bad = (path: Path, message: string, hint: string): void => {
    errors.push({ path: jsonPointer(path), code: "invalid-value", message, hint, document: view.id });
  };
  const check = (ref: { readonly param: string }, path: Path, range: boolean): void => {
    used.add(ref.param);
    const param = declared.get(ref.param);
    if (!param) return; // undeclared: reported on the document
    const isRange = field.type === "number" || field.type === "date" || field.type === "datetime";
    if (range !== isRange) {
      bad(path, isRange ? `A ${field.type} quick filter takes a range, so a param goes in "from" or "to", not in the whole default.` : `Quick filter "${field.id}" is not a range, so a param cannot sit in "from" or "to".`, isRange ? 'Use { "from": { "param": "..." } } and/or "to".' : 'Use { "param": "..." } as the whole default.');
      return;
    }
    if (field.type === "time" || field.type === "tags") {
      bad(path, `No param type fits a ${field.type} quick filter.`, "Leave the default out, or filter a field of another type.");
      return;
    }
    const problem = paramFieldProblem(param, field, "default");
    if (problem !== undefined) bad(path, `Param "${param.id}" cannot start quick filter "${field.id}": ${problem}.`, "Use a param whose type fits the field.");
  };
  if (isParamRef(value)) check(value, [...base, "default"], false);
  else if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    for (const end of ["from", "to"] as const) {
      const bound = (value as { readonly from?: unknown; readonly to?: unknown })[end];
      if (isParamRef(bound)) check(bound, [...base, "default", end], true);
    }
  }
}

interface ParamEdge {
  readonly target: ViewDocument;
  readonly path: Path;
  /** Set for a `param` row action: the target's params the row fills, so they do not pass by id. */
  readonly bound?: ReadonlySet<string>;
}

const anyView = (id: string, idx: SetIndex): ViewDocument | undefined =>
  idx.forms.get(id) ?? idx.tables.get(id) ?? idx.calendars.get(id) ?? idx.boards.get(id) ?? idx.dashboards.get(id);

/** The views a view embeds or opens, by id: the places where params pass by id. */
/** Whether the table a form copies from declares this param, so the form reads it only for new records. */
function startFromReads(form: FormView, idx: SetIndex, param: string): boolean {
  const table = form.startFrom === undefined ? undefined : idx.tables.get(form.startFrom.view);
  return table?.params?.some((p) => p.id === param) === true;
}

function paramEdges(view: Document, idx: SetIndex): ParamEdge[] {
  const out: ParamEdge[] = [];
  const add = (target: ViewDocument | undefined, path: Path, bound?: ReadonlySet<string>): void => {
    if (target) out.push({ target, path, ...(bound ? { bound } : {}) });
  };
  const any = (id: string): ViewDocument | undefined => idx.forms.get(id) ?? idx.tables.get(id) ?? idx.calendars.get(id) ?? idx.boards.get(id);
  const addRowAction = (action: RowAction | undefined): void => {
    if (!action) return;
    const params = action.bind.filter(isRowParamBinding);
    if (params.length > 0) add(anyView(action.open, idx), ["rowAction", "open"], new Set(params.map((b) => b.param)));
    else add(idx.tables.get(action.open), ["rowAction", "open"]);
  };
  switch (view.kind) {
    case "form":
      if (view.startFrom !== undefined) add(idx.tables.get(view.startFrom.view), ["startFrom", "view"]);
      break;
    case "table":
      if (view.addForm !== undefined) add(idx.forms.get(view.addForm), ["addForm"]);
      if (view.editForm !== undefined) add(idx.forms.get(view.editForm), ["editForm"]);
      addRowAction(view.rowAction);
      break;
    case "calendar":
    case "board":
      if (view.editForm !== undefined) add(idx.forms.get(view.editForm), ["editForm"]);
      addRowAction(view.rowAction);
      break;
    case "dashboard":
      view.tabs.forEach((tab, i) =>
        tab.items.forEach((item, j) => add(item.widget === "view" ? any(item.view) : idx.tables.get(item.view), ["tabs", i, "items", j, "view"])),
      );
      break;
    default:
      break;
  }
  return out;
}

/**
 * Params across a set (RFC 0013 item 1): every `{ param }` fits the field it is compared with, a quick
 * filter default or anchor reads a param of the right type, and when one view embeds or opens another
 * (a dashboard widget, `addForm`, `editForm`, `rowAction`) the values pass by id: the outer view declares
 * every param the inner one requires, with the same type. A param nothing reads is a warning.
 */
function checkSetParams(errors: DocumentError[], warnings: DocumentError[], docs: readonly Document[], idx: SetIndex): void {
  for (const view of docs) {
    if (view.kind === "entity" || view.kind === "viewer") continue;
    const list = view.params ?? [];
    const declared = new Map<string, ParamDeclaration>(list.map((p) => [p.id, p]));
    const used = new Set<string>();
    list.forEach((p, i) => {
      if (p.type === "reference" && !idx.entities.has(p.entity)) {
        errors.push(refError(view.id, ["params", i, "entity"], `Param "${p.id}" names unknown entity "${p.entity}".`, "Name an entity that exists in the set.", [...idx.entities.keys()]));
      }
    });
    if (view.kind === "dashboard") {
      view.tabs.forEach((tab, i) =>
        tab.items.forEach((item, j) => {
          if (item.widget === "view" || item.filter === undefined) return;
          const table = idx.tables.get(item.view);
          const entity = table && idx.entities.get(table.entity);
          if (entity) checkParamLeaves(errors, view, entity, declared, used, item.filter, ["tabs", i, "items", j, "filter"]);
        }),
      );
    } else if (view.kind !== "form") {
      const entity = idx.entities.get(view.entity);
      if (entity) {
        checkParamLeaves(errors, view, entity, declared, used, view.filter, ["filter"]);
        if (view.kind === "table") {
          view.filters?.forEach((f, i) => checkParamLeaves(errors, view, entity, declared, used, f.condition, ["filters", i, "condition"]));
          view.quickFilters?.forEach((q, i) => checkQuickFilterParam(errors, view, entity, declared, used, q, ["quickFilters", i]));
        }
      }
      if (view.kind === "calendar" && view.anchor) used.add(view.anchor.param);
    }

    // A form reads params in its starting values; one a row action fills is what the form is opened for.
    if (view.kind === "form") {
      const entity = idx.entities.get(view.entity);
      if (view.record) used.add(view.record.param);
      for (const item of view.sections.flatMap(sectionItems)) if (isParamRef(item.increment)) used.add(item.increment.param);
      view.initial?.forEach((entry, i) => {
        if (!isParamRef(entry.value)) return;
        const param = declared.get(entry.value.param);
        if (!param) return; // reported by checkParams
        used.add(param.id);
        const field = entity?.fields.find((f) => f.id === entry.field);
        const problem = field && paramFieldProblem(param, field, "eq");
        if (problem) errors.push({ path: jsonPointer(["initial", i, "value"]), code: "invalid-value", message: `Param "${param.id}" cannot start "${entry.field}": ${problem}.`, hint: "Use a param of the field's type, or another field.", document: view.id });
      });
      for (const other of docs) {
        if ((other.kind !== "table" && other.kind !== "calendar" && other.kind !== "board") || other.rowAction?.open !== view.id) continue;
        for (const b of other.rowAction.bind) if (isRowParamBinding(b)) used.add(b.param);
      }
    }

    for (const { target, path, bound } of paramEdges(view, idx)) {
      for (const inner of target.params ?? []) {
        if (bound?.has(inner.id)) continue; // the row fills it; checkRowActionParams checks its type
        const outer = declared.get(inner.id);
        // Starting values are for new records, so an edit form needs nothing only they read.
        const startingOnly = path[0] === "editForm" && target.kind === "form" && ((target.initial ?? []).some((e) => isParamRef(e.value) && e.value.param === inner.id) || startFromReads(target, idx, inner.id));
        // A record param names what a form opened from a row or the Add button is not about (RFC 0013 item 4).
        const namesRecord = (path[0] === "editForm" || path[0] === "addForm") && target.kind === "form" && target.record?.param === inner.id;
        const required = !startingOnly && !namesRecord && inner.optional !== true && inner.default === undefined;
        const orBind = bound ? `bind a field to it ({ "field": "<field>", "param": "${inner.id}" }), ` : "";
        if (!outer) {
          if (required) {
            errors.push({
              path: jsonPointer(path),
              code: "invalid-value",
              message: `"${target.id}" needs param "${inner.id}", which "${view.id}" does not declare, so nothing can pass it.`,
              hint: `${orBind ? `B${orBind.slice(1)}or declare` : "Declare"} "${inner.id}" on "${view.id}" with the same type (${inner.type}), or give it a default or "optional": true on "${target.id}".`,
              document: view.id,
            });
          }
          continue;
        }
        // A row press has no other source for the value, so an outer param that may be left unset cannot supply it.
        if (bound && required && outer.optional === true) {
          errors.push({
            path: jsonPointer(path),
            code: "invalid-value",
            message: `"${target.id}" needs param "${inner.id}", which is optional on "${view.id}", so a row may have nothing to pass.`,
            hint: `Bind a field to it ({ "field": "<field>", "param": "${inner.id}" }), drop "optional" from "${inner.id}" on "${view.id}", or give it a default or "optional": true on "${target.id}".`,
            document: view.id,
          });
        }
        used.add(inner.id);
        if (outer.type !== inner.type || (outer.type === "reference" && inner.type === "reference" && outer.entity !== inner.entity)) {
          errors.push({
            path: jsonPointer(path),
            code: "invalid-value",
            message: `Param "${inner.id}" is ${describeParam(outer)} on "${view.id}" but ${describeParam(inner)} on "${target.id}", and values pass by id.`,
            hint: "Declare the param with the same type on both views, or rename one of them.",
            document: view.id,
          });
        }
      }
    }

    list.forEach((p, i) => {
      if (!used.has(p.id)) {
        warnings.push({ path: jsonPointer(["params", i]), code: "empty", message: `Param "${p.id}" is declared but nothing reads it.`, hint: "Read it in a filter, a quick filter default or an anchor, pass it to a view that declares it, or remove it.", document: view.id });
      }
    });
  }
}

function describeParam(p: ParamDeclaration): string {
  return p.type === "reference" ? `a reference to "${p.entity}"` : `a ${p.type}`;
}

// ---- viewer references (RFC 0006) -------------------------------------------

/** Calls `visit` for every `viewerIn` leaf in a condition, with its JSON Pointer path. */
function eachViewerLeaf(condition: Condition | ViewerCondition | undefined, base: Path, visit: (leaf: Extract<Condition, { readonly op: "viewerIn" | "fieldEqFact" }>, path: Path) => void): void {
  if (!condition) return;
  switch (condition.op) {
    case "viewerIn":
    case "fieldEqFact": // RFC 0009 item 1: it reads a fact like viewerIn does, and a field
      visit(condition, base);
      return;
    case "and":
    case "or":
      condition.conditions.forEach((c, i) => eachViewerLeaf(c, [...base, "conditions", i], visit));
      return;
    case "not":
      eachViewerLeaf(condition.condition, [...base, "condition"], visit);
      return;
    default:
      return;
  }
}

/**
 * Checks every `viewerIn` leaf in the set against the set's viewer document
 * (the fact exists, the values fit its type and list), that there is only one
 * viewer document, and warns about a fact nothing reads.
 */
function checkViewerReferences(errors: DocumentError[], warnings: DocumentError[], docs: readonly Document[]): void {
  const viewers = docs.filter((d): d is ViewerDocument => d.kind === "viewer");
  const viewer = viewers[0];
  for (const extra of viewers.slice(1)) {
    errors.push({ path: "", code: "invalid-value", message: `The set has more than one viewer document ("${viewer?.id ?? ""}" and "${extra.id}").`, hint: "A set has one viewer document. Merge the facts.", document: extra.id });
  }
  const facts = new Map<string, ViewerFact>((viewer?.facts ?? []).map((f) => [f.id, f]));
  const factIds = [...facts.keys()];
  const read = new Set<string>();

  for (const doc of docs) {
    const check = (condition: Condition | ViewerCondition | undefined, base: Path): void => {
      eachViewerLeaf(condition, base, (leaf, path) => {
        read.add(leaf.fact);
        const fact = facts.get(leaf.fact);
        if (!fact) {
          errors.push(
            viewer
              ? refError(doc.id, [...path, "fact"], `Viewer fact "${leaf.fact}" is not declared.`, `Use a fact of the viewer document "${viewer.id}", or declare it there.`, factIds)
              : refError(doc.id, [...path, "fact"], "No viewer document declares viewer facts.", "Add a document of kind viewer.", factIds),
          );
          return;
        }
        if (leaf.op === "fieldEqFact") return; // RFC 0009 item 1: no literal values to type-check; it reuses eq's runtime rules
        leaf.values.forEach((value, j) => {
          const vpath = [...path, "values", j];
          if (fact.type === "boolean") {
            if (typeof value !== "boolean") {
              errors.push({ path: jsonPointer(vpath), code: "type", message: `Fact "${fact.id}" is a boolean, but ${JSON.stringify(value)} is text.`, hint: "Use true or false (without quotes).", document: doc.id });
            }
          } else if (typeof value !== "string") {
            const allowedValues = fact.options.values.map(optionValue);
            errors.push({ path: jsonPointer(vpath), code: "type", message: `Fact "${fact.id}" is a select, but ${JSON.stringify(value)} is a boolean.`, hint: `Use one of: ${allowedValues.join(", ")}.`, document: doc.id });
          } else if (!fact.options.values.some((o) => optionValue(o) === value)) {
            const allowedValues = fact.options.values.map(optionValue);
            errors.push({ path: jsonPointer(vpath), code: "invalid-value", message: `${JSON.stringify(value)} is not a value of fact "${fact.id}".`, hint: `Use one of: ${allowedValues.join(", ")}.`, document: doc.id, allowed: allowedValues });
          }
        });
      });
    };
    const checkUnit = (field: Field, base: Path): void => {
      const id = field.type === "number" ? field.unitFrom?.fact : undefined;
      if (id === undefined) return;
      read.add(id);
      const selects = [...facts.values()].filter((f) => f.type === "select").map((f) => f.id);
      const fact = facts.get(id);
      const path = [...base, "unitFrom", "fact"];
      if (!fact) {
        errors.push(refError(doc.id, path, viewer ? `Viewer fact "${id}" is not declared.` : "No viewer document declares viewer facts.", viewer ? `Use a select fact of the viewer document "${viewer.id}", or declare it there.` : "Add a document of kind viewer.", selects));
      } else if (fact.type !== "select") {
        errors.push({ path: jsonPointer(path), code: "invalid-value", message: `Fact "${id}" is a ${fact.type}, so it names no unit.`, hint: "Use a select fact whose values are the units.", document: doc.id, allowed: selects });
      }
    };
    switch (doc.kind) {
      case "entity":
        doc.fields.forEach((field, i) => checkUnit(field, ["fields", i]));
        doc.actions?.forEach((action, i) => action.input?.forEach((field, j) => checkUnit(field, ["actions", i, "input", j])));
        doc.actions?.forEach((action, i) => check(action.visibleWhen, ["actions", i, "visibleWhen"]));
        break;
      case "form":
        doc.sections.forEach((section, i) =>
          (section.items ?? []).forEach((item, j) => {
            check(item.visibleWhen, ["sections", i, "items", j, "visibleWhen"]);
            check(item.requiredWhen, ["sections", i, "items", j, "requiredWhen"]);
          }),
        );
        break;
      case "table":
        doc.columns.forEach((column, i) => {
          check(column.visibleWhen, ["columns", i, "visibleWhen"]);
          check(column.editableWhen, ["columns", i, "editableWhen"]);
        });
        check(doc.rowAction?.visibleWhen, ["rowAction", "visibleWhen"]);
        check(doc.editVisibleWhen, ["editVisibleWhen"]);
        break;
      case "calendar":
      case "board":
        check(doc.editableWhen, ["editableWhen"]);
        check(doc.rowAction?.visibleWhen, ["rowAction", "visibleWhen"]);
        check(doc.editVisibleWhen, ["editVisibleWhen"]);
        break;
      case "dashboard":
        doc.tabs.forEach((tab, t) => {
          check(tab.visibleWhen, ["tabs", t, "visibleWhen"]);
          tab.items.forEach((item, i) => check(item.visibleWhen, ["tabs", t, "items", i, "visibleWhen"]));
        });
        break;
      default:
        break;
    }
  }

  viewer?.facts.forEach((fact, i) => {
    if (!read.has(fact.id)) {
      warnings.push({ path: jsonPointer(["facts", i]), code: "empty", message: `Nothing reads the fact "${fact.id}".`, hint: "Use it in a viewerIn or fieldEqFact condition or a unitFrom, or remove it.", document: viewer.id });
    }
  });
}
