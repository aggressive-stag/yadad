// PRE-CONTRACT document shapes: entities with the five v0 field types and
// form views. Table and dashboard views, and the frozen contract, come later.

import type { Condition, ParamRef, PeriodStart, RelativeDate, RelativeInstant, ViewerCondition } from "./condition.js";

/**
 * Engine document format version. Version 1 adds relative dates in conditions
 * (`{ daysFromToday }`); a version 0 document is valid as it is, and
 * `migrate()` stamps it as version 1. Version 2 adds the first slices of
 * RFCs 0001-0003 (the `stat` widget, the `reference` field, table
 * `rowAction`); older documents stay valid and `migrate()` stamps them.
 * Version 3 adds the `calendar` view (RFC 0004); older documents stay valid
 * and `migrate()` stamps them. Version 4 adds the `board` view (RFC 0005);
 * older documents stay valid and `migrate()` stamps them. Version 5 adds the
 * `viewer` document kind, the `viewerIn` condition op and the viewer-only
 * `visibleWhen`/`editableWhen` keys (RFC 0006); older documents stay valid and
 * `migrate()` stamps them. Version 6 adds the RFC 0007 round (the `datetime`
 * field type, entity `actions`, view `recordActions`, the table column
 * `compare` setting); older documents stay valid and `migrate()` stamps them.
 * Version 7 adds the dashboard `series` widget (RFC 0001 slice 2); older
 * documents stay valid and `migrate()` stamps them.
 */
export const SPEC_VERSION = 10;
/** Every version the validator accepts: the current one and older ones that `migrate()` upgrades. */
export const SUPPORTED_SPEC_VERSIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type SpecVersion = (typeof SUPPORTED_SPEC_VERSIONS)[number];

/** Field types known to the engine. */
export const FIELD_TYPES = ["text", "number", "boolean", "select", "date", "datetime", "reference", "time", "tags"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

interface FieldBase {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
  /** The server sets this field (an id, a created-at). Shown in tables, never a form item, editable column or inline edit; stored records still carry it, and a write does not send it (RFC 0010 item 8). Only `true`. */
  readonly readOnly?: true;
}

export interface TextField extends FieldBase {
  readonly type: "text";
  /** Render the form input as a textarea and keep line breaks in display (RFC 0008 item 13a). Storage is unchanged — still a string. */
  readonly multiline?: boolean;
  /** Maximum stored length; the client can refuse "too long" before the round trip (RFC 0008 item 13c). A positive whole number. */
  readonly maxLength?: number;
}

export interface NumberField extends FieldBase {
  readonly type: "number";
  readonly min?: number;
  readonly max?: number;
  /** Allowed increment, e.g. 0.5. Defaults to any number. */
  readonly step?: number;
  /** Shown next to the value, e.g. "kg". With `unitFrom.field` it is what a record whose unit field is empty is in. */
  readonly unit?: string;
  /** Where the unit of this number comes from (RFC 0013 item 8). It is a label: nothing is converted. */
  readonly unitFrom?: UnitFrom;
  /** How the number is written, on screen and in entry (RFC 0013 item 7). The stored value does not change. */
  readonly format?: NumberFieldFormat;
}

/**
 * The source of a number's unit (RFC 0013 item 8); exactly one key. `field` is a text or select field of the
 * same entity, read from each record. `fact` is a select viewer fact. The text shown is the choice's label,
 * or the value. The server sends the number in that unit already.
 */
export type UnitFrom = { readonly field: string; readonly fact?: never } | { readonly fact: string; readonly field?: never };

/**
 * How a number is written (RFC 0013 item 7); exactly one key. `decimals` (0 to 6) is the fewest digits after
 * the decimal mark: a stored value with more is shown in full. `duration` names the stored unit and shows
 * `mm:ss`, or `h:mm:ss` from an hour up; it needs a `min` of 0 or more, a whole-number `step` and no `unit`.
 */
export type NumberFieldFormat =
  | { readonly decimals: number; readonly duration?: never }
  | { readonly duration: "seconds"; readonly decimals?: never };

/** A yes/no value. `required: true` means it must be checked (e.g. a consent box). */
export interface BooleanField extends FieldBase {
  readonly type: "boolean";
}

/** One option of a fixed list. Plain strings stay legal and mean `{ value }` (RFC 0008 item 5). */
export interface StaticOptionValue {
  readonly value: string;
  /** Human-readable name; defaults to `value`. Display-only — records store `value`. */
  readonly label?: string;
  /** `#RRGGBB` display hint (a swatch). Display-only; never stored. */
  readonly color?: string;
}

/** A fixed list of choices. Dynamic sources (another entity) come later. */
export interface StaticOptions {
  readonly source: "static";
  readonly values: readonly (string | StaticOptionValue)[];
}

/** Whether a static option is written as an object (RFC 0008 item 5). */
export function isStaticOptionValue(option: string | StaticOptionValue): option is StaticOptionValue {
  return typeof option === "object" && option !== null;
}

/** The stored value of a static option, however it was written. */
export function optionValue(option: string | StaticOptionValue): string {
  return isStaticOptionValue(option) ? option.value : option;
}

/** The text that labels a static option: its label when it has one, else its value (RFC 0008 item 5). */
export function optionLabel(option: string | StaticOptionValue): string {
  return isStaticOptionValue(option) ? option.label ?? option.value : option;
}

/** The option's `#RRGGBB` swatch hint, when it carries one (RFC 0008 item 5). Display-only; never stored. */
export function optionColor(option: string | StaticOptionValue): string | undefined {
  return isStaticOptionValue(option) ? option.color : undefined;
}

export interface SelectField extends FieldBase {
  readonly type: "select";
  readonly options: StaticOptions;
}

/** A calendar date, stored as "YYYY-MM-DD". */
export interface DateField extends FieldBase {
  readonly type: "date";
  readonly min?: string;
  readonly max?: string;
}

/**
 * An instant (RFC 0007), stored in exactly one form: "YYYY-MM-DDTHH:MM:SS.sssZ"
 * (UTC, three fractional digits, `Z`). Shown in the viewer's time zone.
 */
export interface DatetimeField extends FieldBase {
  readonly type: "datetime";
  /** Earliest allowed instant, in the stored form. */
  readonly min?: string;
  /** Latest allowed instant, in the stored form. */
  readonly max?: string;
}

/**
 * A time of day (RFC 0008 item 14), stored as "HH:MM" — 24-hour, zero-padded,
 * no day and no zone. Separate from `date` by design: `due_date` + `due_time`
 * stay two fields, a calendar entry is never placed by a `time`, and a
 * `datetime` remains the one-field answer when the instant itself is the fact.
 */
export interface TimeField extends FieldBase {
  readonly type: "time";
  /** Earliest allowed time, "HH:MM". */
  readonly min?: string;
  /** Latest allowed time, "HH:MM". */
  readonly max?: string;
  /** Allowed increment in minutes, e.g. 15. Defaults to any minute. */
  readonly step?: number;
}

/**
 * A list of free-text tags (RFC 0008 item 15), stored as an array of non-empty
 * strings in the order entered. The only field type whose value is an array.
 * Conditions: contains and in match ANY element (negate with not); empty and
 * notEmpty work as usual. Never a sort key, a board groupBy or a series groupBy.
 */
export interface TagsField extends FieldBase {
  readonly type: "tags";
}

/**
 * A link to a record of another entity (RFC 0002). The stored value is the
 * target record's id, a string. The server owns referential integrity; the
 * engine only offers existing records in the picker.
 */
export interface ReferenceField extends FieldBase {
  readonly type: "reference";
  /** Id of the target entity. Self references are allowed. */
  readonly entity: string;
  /** Id of a text or select field on the target that labels a record. Defaults to the target's first text field. */
  readonly display?: string;
  /**
   * Id of a colour-shaped field on the target (a hex-constrained `text`, or a `select` whose chosen
   * option carries `color` — RFC 0008 item 5): the entry borrows the referenced record's colour
   * (RFC 0008 item 8). Absent: the stable hash stays the colouring.
   */
  readonly colorFrom?: string;
}

/** Discriminated on `type`. */
export type Field = TextField | NumberField | BooleanField | SelectField | DateField | DatetimeField | ReferenceField | TimeField | TagsField;

/** An entity declares at most this many record actions, and an action at most this many input fields (RFC 0007). */
export const ACTIONS_MAX = 12;
export const ACTION_INPUT_MAX = 5;
/** A table, board or calendar offers at most this many actions on a record. */
export const RECORD_ACTIONS_MAX = 6;
/** A day cell shows this many entries before "+N more" unless the view says otherwise (RFC 0008 item 7). */
export const CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT = 3;
export const CALENDAR_MAX_ENTRIES_PER_DAY_MAX = 31;
/** Upper bound for a view-level label override (RFC 0008 item 6). */
export const FORM_ITEM_LABEL_MAX = 120;
/** Field types an action's input fields may have: those with a plain input, not `reference` (a picker needs a target query). */
export const ACTION_INPUT_FIELD_TYPES = ["text", "number", "boolean", "select", "date", "datetime", "time"] as const;
export type ActionInputFieldType = (typeof ACTION_INPUT_FIELD_TYPES)[number];
export const ACTION_CONFIRM_TONES = ["neutral", "danger"] as const;
export type ActionConfirmTone = (typeof ACTION_CONFIRM_TONES)[number];

/** A field definition of an action's input: the same properties as the entity field of that type. */
export type ActionInputField = (TextField | NumberField | BooleanField | SelectField | DateField | DatetimeField | TimeField) & {
  /** What the input holds when the dialog opens (RFC 0013 item 3). It must fit the field. */
  readonly default?: ActionInputDefault;
};

/** A fixed value, or one worked out when the dialog opens. No `{ param }`: actions belong to the entity, which has none. */
export type ActionInputDefault = string | number | boolean | RelativeDate | RelativeInstant | PeriodStart;

/** What the dialog says before an action runs. */
export interface ActionConfirm {
  readonly title?: string;
  readonly message: string;
  readonly confirmLabel?: string;
  /** "danger" marks the confirm button as destructive. Defaults to "neutral". */
  readonly tone?: ActionConfirmTone;
  /** A field id of the action's entity. The dialog shows that field's display value as a subject line under the message (RFC 0011). Any field type, including read-only ones. */
  readonly subjectField?: string;
}

/**
 * A named command a record can run (RFC 0007): approve, reject, restore. The
 * server decides what it changes; the document only says what is offered.
 */
export interface RecordAction {
  readonly id: string;
  /** The button text. */
  readonly label: string;
  /** Absent: the action runs on press without a dialog, unless it has `input`. */
  readonly confirm?: ActionConfirm;
  /** Asked for in the dialog; at most `ACTION_INPUT_MAX` fields. */
  readonly input?: readonly ActionInputField[];
  /** Offered on a record only while this holds (record and viewerIn leaves, as on a form item). */
  readonly visibleWhen?: Condition;
}

/** Data model: owns fields, types and validation. */
export interface EntityDocument {
  readonly kind: "entity";
  readonly specVersion: SpecVersion;
  readonly id: string;
  readonly revision: number;
  readonly fields: readonly Field[];
  /** Commands a record can run; views offer them with `recordActions` (RFC 0007). */
  readonly actions?: readonly RecordAction[];
}

export interface FormItem {
  /** Id of a field on the view's entity. */
  readonly field: string;
  /** Display label for this view only; defaults to the entity field's label (RFC 0008 item 6). */
  readonly label?: string;
  /** Show the field only while this holds. */
  readonly visibleWhen?: Condition;
  /** Require the field while this holds (views can only tighten the entity's rules). */
  readonly requiredWhen?: Condition;
  /** Drop the field's value while it is hidden. Defaults to false: hidden values are kept. */
  readonly clearWhenHidden?: boolean;
  /**
   * How far one press of a stepper button moves a number field (RFC 0013 item 17): a positive number, or a
   * `number` param (optional or with a default). Absent, or with the param unset, the buttons move by `step`.
   * It changes the buttons only: what may be typed and saved is still `step`, `min` and `max`.
   */
  readonly increment?: number | ParamRef;
}

/**
 * A declared sub-record checklist section (RFC 0009 item 3, ratified (b)): a
 * second entity whose records carry a `reference` back to the form's entity.
 * Each child stays an ordinary record — its own `can`, its own version; the
 * form only hosts the editing affordance, and writes go through the adapter
 * as ordinary writes to `entity`.
 */
export interface SubRecordSection {
  /** Id of the child entity; it must exist and carry `via` as a reference to the form's entity. */
  readonly entity: string;
  /** Id of a `reference` field on `entity` whose target is the form's entity. */
  readonly via: string;
  /** Id of a text field on `entity`: what the row's input edits. */
  readonly titleField: string;
  /** Id of a boolean field on `entity`: the row's checkbox. */
  readonly doneField: string;
  /** Id of a number field on `entity`: ascending order of the rows. Optional. */
  readonly orderField?: string;
  /**
   * Each row gets Move up and Move down (RFC 0013 item 6). Needs `orderField`, which must not be `readOnly`
   * and must accept every whole number from 1. A move is one `batch` of updates.
   */
  readonly movable?: boolean;
  /** Label for the add-row control. Defaults to the renderer's "Add <entity title>". */
  readonly addLabel?: string;
}

/** A section holds fields OR a sub-record checklist — discriminated by which key is present. */
export interface FormSection {
  readonly id: string;
  readonly title?: string;
  /** Field layout. Absent exactly when `subRecords` is present. */
  readonly items?: readonly FormItem[];
  /** Inline checklist over a child entity (RFC 0009 item 3). Absent exactly when `items` is present. */
  readonly subRecords?: SubRecordSection;
}


// ---- params (RFC 0013 item 1) ---------------------------------------------

/** The types of a view param. `time` and `tags` are left out until someone asks. */
export const PARAM_TYPES = ["text", "number", "boolean", "date", "datetime", "reference"] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

/** What a param holds while the app runs. A date is "YYYY-MM-DD", a datetime a stored instant, a reference a record id. */
export type ParamValue = string | number | boolean;

/**
 * The one object a host passes to a renderer: param id to value. A view reads the ids it declares and ignores
 * the rest, so a host can keep one object for the whole page. `undefined` and an empty text mean "not set".
 */
export type ParamValues = Readonly<Record<string, ParamValue | undefined>>;

/** What every param declaration has, whatever its type. */
export interface ParamBase {
  /** Unique among the view's params. */
  readonly id: string;
  /** Names the param to a person: "Exercise: nothing chosen yet." 1 to PARAM_LABEL_MAX characters. */
  readonly label: string;
  /** May be unset; a comparison that reads it is then dropped. Refused together with `default`. */
  readonly optional?: boolean;
}

export interface TextParam extends ParamBase {
  readonly type: "text";
  readonly default?: string;
}

export interface NumberParam extends ParamBase {
  readonly type: "number";
  readonly default?: number;
}

export interface BooleanParam extends ParamBase {
  readonly type: "boolean";
  readonly default?: boolean;
}

export interface DateParam extends ParamBase {
  readonly type: "date";
  /** A date, or a relative one worked out from the viewer's local date each time the param is read. */
  readonly default?: string | RelativeDate;
}

export interface DatetimeParam extends ParamBase {
  readonly type: "datetime";
  /** A stored instant, or a relative one worked out each time the param is read. */
  readonly default?: string | RelativeInstant;
}

export interface ReferenceParam extends ParamBase {
  readonly type: "reference";
  /** The id of the entity whose record the param names. */
  readonly entity: string;
  /** A record id. */
  readonly default?: string;
}

/**
 * A value a view needs that is chosen while the app runs (RFC 0013 item 1). Required unless it has a `default`
 * (never missing) or is `optional` (may be unset). Read with `{ "param": "<id>" }` in a filter, a quick
 * filter default or a calendar `anchor`.
 */
export type ParamDeclaration = TextParam | NumberParam | BooleanParam | DateParam | DatetimeParam | ReferenceParam;

/** A view declares at most this many params. */
export const PARAMS_MAX = 12;
/** A param's label is 1 to this many characters. */
export const PARAM_LABEL_MAX = 80;
/** A text param's value is at most this many characters; a longer one is refused, never cut. */
export const PARAM_TEXT_MAX = 500;
/** A reference param's record id is at most this many characters. */
export const PARAM_REFERENCE_MAX = 200;

/**
 * What a new record's field starts with (RFC 0013 item 3): a fixed value (a list of strings for a tags
 * field), `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`.
 */
export type InitialValue = string | number | boolean | readonly string[] | RelativeDate | RelativeInstant | PeriodStart | ParamRef;

/** One starting value of a form's `initial`. */
export interface FormInitial {
  /** Id of a writable field on the view's entity. It need not be on the form. */
  readonly field: string;
  /** What the field of a new record starts with. It must fit the field. */
  readonly value: InitialValue;
}

/** Layout only: references entity fields by id. */
/** Where a new record copies values from (RFC 0013 item 3). */
export interface FormStartFrom {
  /** Id of a table view over the form's entity. Its first record, under its own filter, params and sort, is read. */
  readonly view: string;
  /** Ids of writable fields the form shows: what is copied. */
  readonly fields: readonly string[];
}

export interface FormView {
  readonly kind: "form";
  readonly specVersion: SpecVersion;
  readonly id: string;
  readonly entity: string;
  readonly revision: number;
  /** Key the host maps to a DataAdapter. Never a URL. */
  readonly dataSource: string;
  /** Values chosen while the app runs (RFC 0013 item 1): at most PARAMS_MAX, each id once. The renderer reads these ids from its `params` prop. */
  readonly params?: readonly ParamDeclaration[];
  readonly sections: readonly FormSection[];
  /**
   * What a new record starts with (RFC 0013 item 3). Creating only: a form that edits a record ignores it.
   * A field the form does not show is saved with the record all the same.
   */
  readonly initial?: readonly FormInitial[];
  /**
   * Copies `fields` from the first record of a table view into a new record (RFC 0013 item 3). Creating only.
   * `initial` wins for a field that both give a value.
   */
  readonly startFrom?: FormStartFrom;
  /**
   * The record this form edits (RFC 0013 item 4): a reference param over the form's own entity. The form
   * reads it with `findOne`. A required param with no value reads nothing; while an optional one is unset
   * the form creates, and only then are `initial` and `startFrom` allowed. A record the host gives the
   * renderer wins. Not on a batch composer.
   */
  readonly record?: ParamRef;
  /**
   * The host renders the field set N times and the write path creates N
   * records atomically via `batch create` (RFC 0009 item 4). The one legal value.
   */
  readonly repeat?: "batch";
}

/** Which neighbour a `compare` column diffs against: the row before or after it in the table's own order. */
export const COMPARE_NEIGHBOURS = ["previousRow", "nextRow"] as const;
export type CompareNeighbour = (typeof COMPARE_NEIGHBOURS)[number];

/**
 * What a column's text is compared with (RFC 0007), exactly one of two:
 * the same field in a neighbouring row (`to`), or another text field of the
 * same record (`field`). The cell shows the column's value as the "after".
 */
export type ColumnCompare =
  | { readonly to: CompareNeighbour; readonly field?: never }
  | { readonly field: string; readonly to?: never };

export interface TableColumn {
  /** Id of a field on the view's entity. */
  readonly field: string;
  /** Whether rows can edit this column in place. Defaults to false. */
  readonly editable?: boolean;
  /** Show the column only while this holds for the viewer (RFC 0006). Absent: always shown. */
  readonly visibleWhen?: ViewerCondition;
  /** Edit the column in place only while this holds for the viewer. Needs `editable: true`; can only narrow it (RFC 0006). */
  readonly editableWhen?: ViewerCondition;
  /** Show what changed in this text field against a neighbouring row or another field (RFC 0007). Text fields only; not with `editable`. */
  readonly compare?: ColumnCompare;
  /** `false` keeps the header from offering a sort (RFC 0010 item 6). Only `false` is accepted; sortable is the default. */
  readonly sortable?: false;
}

export interface SortSpec {
  readonly field: string;
  /**
   * Id of a reference field on the row's entity (card 116): the sort reads `field` on the record the
   * reference points to, so a table orders rows by a field of the record it references. A row whose
   * reference is empty, or points at a missing record, reads the value as empty and sorts last in
   * both directions. Without it, `field` is a field of the row's own entity, and a reference or tags
   * field is refused; through a `via`, the target's field must be a plain one — no chaining.
   */
  readonly via?: string;
  readonly dir: "asc" | "desc";
}

/** The field types a table can put under headings (RFC 0013 item 5). */
export const TABLE_GROUP_FIELD_TYPES = ["text", "select", "boolean", "date", "number", "reference"] as const;

/**
 * Rows under headings (RFC 0013 item 5). The rows stay one paged query, sorted by `orderBy`, then `field`,
 * then the viewer's or the document's sort, and a heading is drawn where the value of `field` changes.
 */
export interface TableGroupBy {
  /** The field whose value is the heading: a text, select, boolean, date, number or reference field. */
  readonly field: string;
  /**
   * What the groups are sorted by; `field` itself when left out. Required for a reference. It should hold one
   * value per group, else a group comes in several parts. Not a reference or tags field.
   */
  readonly orderBy?: string;
  /** The direction of the groups. Defaults to ascending. */
  readonly dir?: "asc" | "desc";
}

/**
 * What a table's row delete says before it removes a record (card 119). The delete always asks first:
 * with no `confirm`, the dialog uses built-in words ("Delete this record?") and a danger tone. `confirm`
 * has the shape an action's confirm has (RFC 0007), over the table's entity; a `subjectField` shows that
 * field's display value as the subject line, naming the record about to go.
 */
export interface TableDelete {
  /** What the dialog says before the record is removed. Absent: built-in words, tone "danger". */
  readonly confirm?: ActionConfirm;
}

/** Records of one entity as rows; columns reference entity fields by id. */
export interface TableView {
  readonly kind: "table";
  readonly specVersion: SpecVersion;
  readonly id: string;
  /** Caption shown with the table. */
  readonly title?: string;
  readonly entity: string;
  readonly revision: number;
  /** Key the host maps to a DataAdapter. Never a URL. */
  readonly dataSource: string;
  /** Values chosen while the app runs (RFC 0013 item 1): at most PARAMS_MAX, each id once. The renderer reads these ids from its `params` prop. */
  readonly params?: readonly ParamDeclaration[];
  readonly columns: readonly TableColumn[];
  /** Rows under headings by one field's value (RFC 0013 item 5). Not with `sortable: false`, and `sort` must not name its `field` or `orderBy`. */
  readonly groupBy?: TableGroupBy;
  /** Initial sort; viewers can change it. First entry sorts first. */
  readonly sort?: readonly SortSpec[];
  /** `false` makes every column unsortable, for a list the server only serves in one order (RFC 0010 item 6). Only `false` is accepted. A declared `sort` is then an error. */
  readonly sortable?: false;
  /** Rows per page. Defaults to 25. */
  readonly pageSize?: number;
  /** What the table says instead of "No records yet." when it has no records for its own filter (RFC 0013 item 10). */
  readonly emptyText?: string;
  /** Rows must always match this. */
  readonly filter?: Condition;
  /** Named saved filters the host offers as chips (RFC 0009 item 5); which one is selected stays the host's. */
  readonly filters?: readonly NamedFilter[];
  /**
   * Id of a form view over the SAME entity (RFC 0008 item 4): the table offers "Add {entity}" and
   * opens that form; a save reloads the table. It is `rowAction.open` in the create direction.
   */
  readonly addForm?: string;
  /**
   * Id of a form view over the SAME entity that is not a batch composer (card 99): each row offers an
   * Edit button that opens that record in the form, and a save updates it (sending the loaded
   * record's version as `baseVersion`, so a change made elsewhere is a conflict) and reloads the
   * table. It is `addForm` in the edit direction; `rowAction` still opens another table.
   */
  readonly editForm?: string;
  /**
   * Card 106: the Edit button of `editForm` is offered on a row only while this holds for the row's values
   * and the viewer (record and viewerIn leaves, like a form item's `visibleWhen`). Absent, every row the
   * viewer may update gets it. Needs `editForm`.
   */
  readonly editVisibleWhen?: Condition;
  /** Quick filters the viewer can set: select and boolean fields match exactly, text fields by substring, number, date and datetime fields as a from/to range (gte/lte, either end optional). */
  readonly quickFilters?: readonly QuickFilter[];
  /** Clicking a row opens another table view scoped to that row (RFC 0003). */
  readonly rowAction?: RowAction;
  /** Ids of the entity's actions this view offers on each record, in this order (RFC 0007). 1 to `RECORD_ACTIONS_MAX`, each once. */
  readonly recordActions?: readonly string[];
  /**
   * Card 119: the table offers a delete on each row: a Delete button that asks first and then removes the
   * record through the protocol's DELETE, sending the row's loaded version as `baseVersion`, so a record
   * changed elsewhere is a conflict the table shows instead of deleting. A row whose `can.delete` is false
   * gets no button. The server still decides: a refused delete shows the refusal and reads the records again.
   */
  readonly delete?: TableDelete;
}

/** Row action modes. Slice 1 has `replace` only (the target takes the table's place, with Back). */
export const ROW_ACTION_MODES = ["replace"] as const;
export type RowActionMode = (typeof ROW_ACTION_MODES)[number];

/** Copies the clicked row's `field` value into the target view's filter on `to` (an `eq` condition). */
export interface RowBinding {
  /** Id of a field on this table's entity, or the reserved "id" for the record's own id (when the entity declares no field named "id"; it binds to a text field or to a reference to this entity). */
  readonly field: string;
  /** Id of a field on the target table's entity, of the same type. */
  readonly to: string;
}

/** Fills the target view's param `param` with the clicked row's `field` value (RFC 0013 item 2). */
export interface RowParamBinding {
  /** Id of a field on this table's entity, or the reserved "id" for the record's own id (when the entity declares no field named "id"; it binds to a reference param on this entity). */
  readonly field: string;
  /** Id of a param the target view declares, of the same type as the field (a select field fills a text param). */
  readonly param: string;
}

/** True for a binding that fills a param (`{ field, param }`); false for one that filters (`{ field, to }`). */
export function isRowParamBinding(binding: RowBinding | RowParamBinding): binding is RowParamBinding {
  return "param" in binding;
}

/** The most characters a `rowAction.label` may have (RFC 0013 item 2). */
export const ROW_ACTION_LABEL_MAX = 40;

/**
 * What a press on a row does. The documents are never modified. All bindings are of one kind:
 * with `to`, the target is a table that opens in place, filtered by the row; with `param`, the
 * target is any view and the host shows it (the renderer's `onOpen`).
 */
export interface RowAction {
  /** Id of the target view: a table for `to` bindings, any view for `param` bindings. */
  readonly open: string;
  /**
   * At least one. A `to` binding adds an `eq(to, row[field])` condition to the target's own filter;
   * a `param` binding gives the target's param the row's value.
   */
  readonly bind: readonly RowBinding[] | readonly RowParamBinding[];
  /** The control's fixed text, 1 to ROW_ACTION_LABEL_MAX characters. Its accessible name still names the record. */
  readonly label?: string;
  /** Defaults to "replace". Refused with `param` bindings: the host decides how the target is shown. */
  readonly mode?: RowActionMode;
  /** Open the target only while this holds for the viewer (RFC 0006). Absent: always. */
  readonly visibleWhen?: ViewerCondition;
}

/**
 * The periods a calendar can show (RFC 0004, widened by the 2026-10-31
 * amendment): `month`, `week`, and the rolling family `"1day"`..`"6day"` —
 * the period starts at the anchor and covers n days, prev/next move by n,
 * Today re-anchors. `"7day"` is refused (confusable with the weekStartsOn-
 * aligned `week`); a Mon-Fri work week would be its own future `workweek`.
 * A phone-width agenda is a rendering choice, not a mode.
 */
export type CalendarMode = "month" | "week" | `${1 | 2 | 3 | 4 | 5 | 6}day`;

/** Every mode in contract order; `CALENDAR_MODES_DEFAULT` is what a document without `modes` gets. */
export const CALENDAR_MODES: readonly CalendarMode[] = ["month", "week", "1day", "2day", "3day", "4day", "5day", "6day"];

/** The guard for values coming from documents: true for exactly the members of `CALENDAR_MODES`. */
export function isCalendarMode(value: unknown): value is CalendarMode {
  return typeof value === "string" && (CALENDAR_MODES as readonly string[]).includes(value);
}

/**
 * Where the phone list starts (RFC 0004 amendment, 2026-10-31). A phone-list
 * rendering option, not a period (so not a mode): `"period"` starts the list
 * at the period's first day; `"today"` folds days strictly before today that
 * are in the period into a collapsed "Earlier (N)" group, and behaves as
 * `"period"` when today is outside the period. The laptop grid ignores it.
 */
export const CALENDAR_LIST_STARTS = ["period", "today"] as const;
export type CalendarListStart = (typeof CALENDAR_LIST_STARTS)[number];
export const CALENDAR_LIST_START_DEFAULT: CalendarListStart = "period";

/**
 * What a phone shows in place of the day list (RFC 0013 item 18, 2026-12-31). A
 * rendering option, not a period (so not a mode): `"list"` lists every day of the
 * period, as today; `"grid"` marks the days that have entries (and the chosen day)
 * with a month grid and shows no day list, so the host shows the chosen day's
 * records below. The laptop grid ignores it. Defaults to "list".
 */
export const CALENDAR_PHONE_LAYOUTS = ["list", "grid"] as const;
export type CalendarPhoneLayout = (typeof CALENDAR_PHONE_LAYOUTS)[number];
export const CALENDAR_PHONE_LAYOUT_DEFAULT: CalendarPhoneLayout = "list";

/**
 * Records of one entity placed on the days of a month or week by one `date`
 * field (RFC 0004). With `editable`, moving an entry to another day changes
 * that field. Dates are calendar dates ("YYYY-MM-DD"): no time, no time zone.
 */
export interface CalendarView {
  readonly kind: "calendar";
  readonly specVersion: SpecVersion;
  readonly id: string;
  /** Accessible name and heading. Defaults to the entity id. */
  readonly title?: string;
  readonly entity: string;
  readonly revision: number;
  /** Key the host maps to a DataAdapter. Never a URL. */
  readonly dataSource: string;
  /** Values chosen while the app runs (RFC 0013 item 1): at most PARAMS_MAX, each id once. The renderer reads these ids from its `params` prop. */
  readonly params?: readonly ParamDeclaration[];
  /** Id of a `date` field of the entity: the day an entry is placed on. */
  readonly dateField: string;
  /** Id of a text or select field shown as the entry's title. Defaults to the entity's first text field. */
  readonly titleField?: string;
  /** Up to CALENDAR_DETAIL_FIELDS_MAX field ids shown small under the title (not the date or title field). */
  readonly detailFields?: readonly string[];
  /**
   * Entries a day cell shows before "+N more" (RFC 0008 item 7). 1 to CALENDAR_MAX_ENTRIES_PER_DAY_MAX;
   * defaults to CALENDAR_MAX_ENTRIES_PER_DAY_DEFAULT (today's fixed cutoff, so no document changes today).
   */
  readonly maxEntriesPerDay?: number;
  /** Id of a select or reference field that colours entries. */
  readonly colorField?: string;
  /**
   * Id of a boolean field of the entity (RFC 0008 item 3): each entry renders a
   * completion toggle that patches just that field through the adapter's normal
   * save (not `act`), disabled without `can.update`. Opt-in; absent today.
   */
  readonly doneField?: string;
  /** Entries must always match this. */
  readonly filter?: Condition;
  /** Order of entries within a day. */
  readonly sort?: readonly SortSpec[];
  /** The periods the viewer can switch between; the first is the default. Non-empty, no duplicates. Defaults to ["month", "week"]. */
  readonly modes?: readonly CalendarMode[];
  /** First day of the week, 0 (Sunday) to 6. Defaults to 1 (Monday). */
  readonly weekStartsOn?: number;
  /** Where the phone list starts (RFC 0004 amendment). A rendering option, not a period; the laptop grid ignores it. Defaults to "period". */
  readonly listStart?: CalendarListStart;
  /**
   * RFC 0013 item 1: opens on the period holding the day a `date` param names, and moves there when the param
   * changes. Previous and Next stay the viewer's and do not write the param. Unset, or absent, it opens on today.
   */
  readonly anchor?: ParamRef;
  /**
   * RFC 0013 item 18: names a `date` param this calendar declares, the way `anchor` does. The day the param
   * holds is the chosen day: the calendar marks it and passes it to the component as `chosenDay`. A press on
   * any day (empty ones too) calls the renderer's `onChosen` with that day; the host writes it into the param
   * and the mark follows the param. The calendar never writes the param and holds no selection of its own.
   * Unset, no day is chosen and days are not pressable.
   */
  readonly chosen?: ParamRef;
  /** What a phone shows in place of the day list (RFC 0013 item 18). Defaults to "list"; the laptop grid ignores it. */
  readonly phoneLayout?: CalendarPhoneLayout;
  /** Moving an entry changes `dateField`. Defaults to false. */
  readonly editable?: boolean;
  /** Moving is offered only while this holds for the viewer. Needs `editable: true`; can only narrow it (RFC 0006). */
  readonly editableWhen?: ViewerCondition;
  /** Activating an entry opens a table view scoped to it, as on tables. A calendar can start a chain, never be a target. */
  readonly rowAction?: RowAction;
  /** Ids of the entity's actions this view offers on each record, in this order (RFC 0007). 1 to `RECORD_ACTIONS_MAX`, each once. */
  /** Id of a form view over the SAME entity that is not a batch composer (card 107): each entry offers an Edit control that opens that record in the form, as on tables. */
  readonly editForm?: string;
  /** Card 106/107: the Edit control is offered on an entry only while this holds for its values and the viewer (record and viewerIn leaves). Needs `editForm`. */
  readonly editVisibleWhen?: Condition;
  readonly recordActions?: readonly string[];
}

/** One field the viewer may group a board by. */
export interface BoardGroupBy {
  /** Id of a select, boolean or reference field on the view's entity. */
  readonly field: string;
}

/**
 * Records of one entity shown as cards in columns, one column per value of a
 * field (RFC 0005). `groupBy` lists the fields the viewer may group by (the
 * first is the default); with `editable`, dragging a card to another column
 * changes that field.
 */
export interface BoardView {
  readonly kind: "board";
  readonly specVersion: SpecVersion;
  readonly id: string;
  /** Accessible name and heading. Defaults to the entity id. */
  readonly title?: string;
  readonly entity: string;
  readonly revision: number;
  /** Key the host maps to a DataAdapter. Never a URL. */
  readonly dataSource: string;
  /** Values chosen while the app runs (RFC 0013 item 1): at most PARAMS_MAX, each id once. The renderer reads these ids from its `params` prop. */
  readonly params?: readonly ParamDeclaration[];
  /** Fields the viewer may group by. 1 to BOARD_GROUP_BY_MAX entries, no duplicates; the first is the default. */
  readonly groupBy: readonly BoardGroupBy[];
  /** Id of a text or select field shown as the card's title. Defaults to the entity's first text field. */
  readonly titleField?: string;
  /** Up to BOARD_CARD_FIELDS_MAX field ids shown small under the title (not the title field), each once. */
  readonly cardFields?: readonly string[];
  /** What the board says instead of "No cards yet." when it has no cards for its own filter (RFC 0013 item 18). */
  readonly emptyText?: string;
  /** Cards must always match this. */
  readonly filter?: Condition;
  /**
   * For a reference `groupBy`: build columns from the target entity's records (through the adapter)
   * instead of from the loaded page, so a group with no cards is still a drop target
   * (RFC 0008 item 10). Defaults to "records" — today's behaviour. Meaningful only with a reference groupBy.
   */
  readonly columnsFrom?: "options" | "records";
  /**
   * Id of a boolean field of the entity (RFC 0008 item 3): each card renders a
   * completion toggle that patches just that field through the adapter's normal
   * save (not `act`), disabled without `can.update`. Not one of the `groupBy`
   * fields — a card cannot both toggle it and move columns with it. Opt-in.
   */
  readonly doneField?: string;
  /** Order of cards within a column. */
  readonly sort?: readonly SortSpec[];
  /** Dragging a card changes the field it is currently grouped by. Defaults to false. */
  readonly editable?: boolean;
  /** Moving is offered only while this holds for the viewer. Needs `editable: true`; can only narrow it (RFC 0006). */
  readonly editableWhen?: ViewerCondition;
  /** Activating a card opens a table view scoped to it, as on tables. A board can start a chain, never be a target. */
  readonly rowAction?: RowAction;
  /** Ids of the entity's actions this view offers on each record, in this order (RFC 0007). 1 to `RECORD_ACTIONS_MAX`, each once. */
  /** Id of a form view over the SAME entity that is not a batch composer (card 107): each card offers an Edit control that opens that record in the form, as on tables. */
  readonly editForm?: string;
  /** Card 106/107: the Edit control is offered on a card only while this holds for its values and the viewer (record and viewerIn leaves). Needs `editForm`. */
  readonly editVisibleWhen?: Condition;
  readonly recordActions?: readonly string[];
}

/** The two ends of a from/to quick filter; either end may be left out. Numbers for a number field, dates ("YYYY-MM-DD") for a date field, stored instants for a datetime field. */
export interface QuickFilterRange {
  readonly from?: string | number | ParamRef;
  readonly to?: string | number | ParamRef;
}

/**
 * A quick filter's first value (RFC 0010 item 4), in the shape the filter takes: a string for select, text
 * and time fields (a select's must be one of its options), a boolean for boolean fields, a string array
 * for tags, a record id (a non-empty string) for reference fields, `{ from?, to? }` for number, date and datetime fields.
 */
export type QuickFilterDefault = string | boolean | readonly string[] | QuickFilterRange | ParamRef;

export interface QuickFilter {
  readonly field: string;
  /** The filter's initial state only: the viewer clears it like any chip, and the renderer never persists it. */
  readonly default?: QuickFilterDefault;
  /** The control's label; the field's own label is the default. */
  readonly label?: string;
  /** Hint text in the control. Text quick filters only. */
  readonly placeholder?: string;
}

/**
 * A document-level named saved filter (RFC 0009 item 5): query *shape*, not
 * query state — which one is selected stays the host's. The condition is over
 * the view's entity, checked by the same validator a view `filter` passes.
 */
export interface NamedFilter {
  readonly id: string;
  readonly name: string;
  readonly condition: Condition;
}

/** Widget types a dashboard grid item can hold, discriminated on `widget`. */
export const WIDGET_TYPES = ["view", "count", "stat", "series"] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** Embeds a form, table, calendar or board view, by id. */
export interface ViewWidget {
  readonly widget: "view";
  readonly view: string;
}

/** Counts the records a table view shows (its fixed filter applies), optionally narrowed further. */
export interface CountWidget {
  readonly widget: "count";
  readonly label: string;
  /** Id of a table view: its entity, data source and fixed filter are used. */
  readonly view: string;
  readonly filter?: Condition;
}

/** The aggregate operations a stat measure can use. */
export const MEASURE_OPS = ["count", "sum", "countDistinct", "min", "max", "avg"] as const;
export type MeasureOp = (typeof MEASURE_OPS)[number];

/**
 * What a `stat` computes over the records, discriminated on `op`. `sum` and
 * `avg` take one number field or the product of two number fields per record
 * (a typed pair, not a formula). Empty values are skipped, except by `count`.
 */
export type Measure =
  | { readonly op: "count" }
  | { readonly op: "countDistinct"; readonly field: string }
  | { readonly op: "min" | "max"; readonly field: string }
  | { readonly op: "sum" | "avg"; readonly field: string }
  | { readonly op: "sum" | "avg"; readonly product: readonly [string, string] };

/** Shows one number computed over the records of a table view (its fixed filter applies), optionally narrowed further. */
export interface StatWidget {
  readonly widget: "stat";
  readonly label: string;
  /** Id of a table view: its entity, data source and fixed filter are used. */
  readonly view: string;
  readonly measure: Measure;
  readonly filter?: Condition;
}

/** How a series renders its groups (RFC 0001 slice 2). `bar` and `line` are drawn by the components repo. */
export const SERIES_DISPLAYS = ["table", "bar", "line"] as const;
export type SeriesDisplay = (typeof SERIES_DISPLAYS)[number];

/** Date groupings a date groupBy may collapse records into. Absent means `day`. */
export const SERIES_BUCKETS = ["day", "week", "month"] as const;
export type SeriesBucket = (typeof SERIES_BUCKETS)[number];

/** What a series sorts its groups by, and which way. Default group ascending. */
export const SERIES_SORT_BYS = ["group", "value"] as const;
export type SeriesSortBy = (typeof SERIES_SORT_BYS)[number];
export const SERIES_SORT_DIRS = ["asc", "desc"] as const;
export type SeriesSortDir = (typeof SERIES_SORT_DIRS)[number];

/** Groups shown: default and ceiling (RFC 0001 slice 2, decision 1). */
export const SERIES_LIMIT_DEFAULT = 50;
export const SERIES_LIMIT_MAX = 200;

/**
 * Groups the records of a table view by one field and shows one measure per
 * group as a table, bar chart or line chart (RFC 0001 slice 2). `groupBy.field`
 * is a select, boolean, reference, text or date field; only a date takes a
 * `bucket`. Records without a group value are skipped and counted. A date
 * series sorted by group fills missing buckets (0 for count/sum/countDistinct,
 * no value for min/max/avg) so a line shows the gap; past the cap the newest
 * N buckets are kept. Rendered through the optional `widgets.series` registry
 * key; without it the widget names the missing key.
 */
export interface SeriesWidget {
  readonly widget: "series";
  /** Required; doubles as the chart's accessible name. */
  readonly label: string;
  /** Id of a table view: its entity, data source and fixed filter are used. */
  readonly view: string;
  readonly groupBy: { readonly field: string; readonly bucket?: SeriesBucket };
  readonly measure: Measure;
  readonly display: SeriesDisplay;
  readonly sort?: { readonly by: SeriesSortBy; readonly dir: SeriesSortDir };
  /** Whole number 1 to SERIES_LIMIT_MAX; defaults to SERIES_LIMIT_DEFAULT. */
  readonly limit?: number;
  readonly filter?: Condition;
}

export type Widget = ViewWidget | CountWidget | StatWidget | SeriesWidget;

/** A widget placed on the tab's grid: column x, row y (from 0), w columns wide, h rows tall. */
export type GridItem = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Render the widget only while this holds for the viewer; otherwise its cell stays empty (RFC 0006). */
  readonly visibleWhen?: ViewerCondition;
} & Widget;

export interface DashboardTab {
  readonly id: string;
  readonly title: string;
  /** Grid columns. Defaults to 12. */
  readonly columns?: number;
  /** List the tab only while this holds for the viewer (RFC 0006). */
  readonly visibleWhen?: ViewerCondition;
  readonly items: readonly GridItem[];
}

/** Tabs of widgets laid out on a grid. Refers to other views by id, so it has no entity of its own. */
export interface DashboardView {
  readonly kind: "dashboard";
  readonly specVersion: SpecVersion;
  readonly id: string;
  readonly title?: string;
  readonly revision: number;
  /** Values chosen while the app runs (RFC 0013 item 1): at most PARAMS_MAX, each id once. The renderer reads these ids from its `params` prop. */
  readonly params?: readonly ParamDeclaration[];
  readonly tabs: readonly DashboardTab[];
}

/** Viewer fact types. Both have a closed set of values, so the state grid can list every case. */
export const VIEWER_FACT_TYPES = ["select", "boolean"] as const;
export type ViewerFactType = (typeof VIEWER_FACT_TYPES)[number];

interface ViewerFactBase {
  readonly id: string;
  readonly label: string;
}

/** A fact with a closed list of values, e.g. a role. */
export interface SelectViewerFact extends ViewerFactBase {
  readonly type: "select";
  readonly options: StaticOptions;
  /** One of `options.values`: what a viewer the host says nothing about gets. */
  readonly default: string;
}

/** A yes/no fact, e.g. a feature flag. */
export interface BooleanViewerFact extends ViewerFactBase {
  readonly type: "boolean";
  /** What a viewer the host says nothing about gets. */
  readonly default: boolean;
}

export type ViewerFact = SelectViewerFact | BooleanViewerFact;

/**
 * The facts a host can tell the renderers about the viewer (RFC 0006). A
 * document set has at most one. Not a view: it has no entity and draws nothing.
 */
export interface ViewerDocument {
  readonly kind: "viewer";
  readonly specVersion: SpecVersion;
  readonly id: string;
  readonly revision: number;
  /** 1 to VIEWER_FACTS_MAX facts, each id once. */
  readonly facts: readonly ViewerFact[];
}

/** One fact's value for one viewer. */
export interface ViewerFactValue {
  readonly fact: string;
  readonly value: string | boolean;
}

/** A fact of a resolved viewer. */
export interface ResolvedViewerFact extends ViewerFactValue {
  /**
   * The value is the declared default, because the host gave none that could be used. Conditions use it; a
   * unit is not read from it (RFC 0013 item 8).
   */
  readonly defaulted?: true;
  /** The chosen option's label, when it has one: the text of a unit read from this fact. */
  readonly label?: string;
}

/** A complete, valid viewer: every declared fact exactly once, in declaration order. */
export interface ResolvedViewer {
  readonly facts: readonly ResolvedViewerFact[];
}

/** Discriminated on `kind`. */
export type ViewDocument = FormView | TableView | CalendarView | BoardView | DashboardView;
export type Document = EntityDocument | ViewDocument | ViewerDocument;
export type DocumentKind = Document["kind"];

/**
 * The view title field an omitted `titleField` falls back to: the entity's
 * first text field. One owner (card 45a) — the validator's calendar/board
 * title checks and the runtime's titleFieldOf helpers must never drift apart.
 */
export function defaultTitleField(entity: EntityDocument): string | undefined {
  return entity.fields.find((f) => f.type === "text")?.id;
}

/**
 * `value` as a stepper increment on a field with `step`, or undefined when it cannot be one: not a positive
 * finite number, or not a whole number of steps. A computed value such as `0.1 + 0.2` is off by a rounding
 * error only, so it is taken and returned without it. The validator and the renderer share this rule.
 */
export function stepIncrement(value: number, step: number | undefined): number | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  if (step === undefined) return value;
  const ratio = value / step;
  const steps = Math.round(ratio);
  // A few rounding errors of the ratio itself; a fixed tolerance would refuse large counts of small steps.
  if (steps < 1 || Math.abs(ratio - steps) > Math.max(1e-9, steps * Number.EPSILON * 8)) return undefined;
  return Number((steps * step).toPrecision(15));
}

/**
 * The items of a form section: [] for a sub-record checklist section (RFC 0009
 * item 3), which has none. One owner — every consumer walks sections through
 * this instead of touching `items` directly, so the discriminator stays in core.
 */
export function sectionItems(section: FormSection): readonly FormItem[] {
  return section.items ?? [];
}
