# Document reference

What a document can contain, one section per kind, with an example for each. Every example is a complete document and every one validates: a test (`testing/src/reference-examples.test.ts`) loads them together as one set, so the examples refer to each other by id. The keys come from `describeContract()`. For the exact, current list for the version you installed, run `pnpm describe-registry` (or `--json`).

The examples use the set below. Each section adds one or two documents to it.

- [Entity and field types](#entity-and-field-types)
- [Viewer](#viewer)
- [Conditions](#conditions)
- [Form](#form)
- [Table](#table)
- [Calendar](#calendar)
- [Board](#board)
- [Dashboard and widgets](#dashboard-and-widgets)

## Entity and field types

An **entity** is the data model: its fields, their types and the rules a record must meet. Views never change these rules, they can only make them stricter. An entity can also declare `actions`, commands a record can run (see [Table](#table)).

The field types are `text`, `number`, `boolean`, `select`, `date`, `datetime`, `reference`, `time` and `tags`.

- `text`: a short or long text. `multiline` shows a textarea; `maxLength` caps the length.
- `number`: a number, with optional `min`, `max`, `step`, a `unit` shown next to it (which can [depend on the record or the viewer](#a-unit-that-depends-on-the-record-or-the-viewer)) and a `format` ([how a number is written](#how-a-number-is-written)).
- `boolean`: yes or no. A required boolean must be true (a "I agree" box).
- `select`: a fixed list of choices in `options`. An entry is a text, or `{ "value", "label", "color" }`.
- `date`: a calendar day stored as `"YYYY-MM-DD"`, with optional `min` and `max`.
- `datetime`: an instant stored in one form, UTC with milliseconds and a trailing `Z`. Cells show the viewer's zone and locale.
- `reference`: the id of a record of another entity (`entity`), shown by the target's `display` field.
- `time`: a time of day stored as `"HH:MM"`, with optional `min`, `max` and a `step` in minutes.
- `tags`: a list of text values, in the order entered. It is the only field type whose value is an array. Conditions match any element; it never sorts or groups.

A field may also be `required` (every record needs a value) or `readOnly` (the server sets it; it is shown but never sent back). `readOnly` combined with `required` is valid.

```json
{
  "kind": "entity", "specVersion": 10, "id": "project", "revision": 1,
  "fields": [{ "id": "name", "type": "text", "label": "Name", "required": true }]
}
```

```json
{
  "kind": "entity", "specVersion": 10, "id": "task", "revision": 1,
  "fields": [
    { "id": "title", "type": "text", "label": "Title", "required": true, "maxLength": 120 },
    { "id": "notes", "type": "text", "label": "Notes", "multiline": true },
    { "id": "points", "type": "number", "label": "Points", "min": 0, "max": 40, "step": 1, "unit": "pts" },
    { "id": "done", "type": "boolean", "label": "Done" },
    { "id": "status", "type": "select", "label": "Status", "options": { "source": "static", "values": ["open", "doing", "closed"] } },
    { "id": "due", "type": "date", "label": "Due" },
    { "id": "started", "type": "datetime", "label": "Started" },
    { "id": "at", "type": "time", "label": "Reminder", "step": 15 },
    { "id": "project", "type": "reference", "label": "Project", "entity": "project", "display": "name" },
    { "id": "labels", "type": "tags", "label": "Labels" }
  ],
  "actions": [
    { "id": "archive", "label": "Archive", "confirm": { "message": "Archive this task?", "subjectField": "title", "tone": "danger" } }
  ]
}
```

A second entity for checklists, used by the form below:

```json
{
  "kind": "entity", "specVersion": 10, "id": "step", "revision": 1,
  "fields": [
    { "id": "text", "type": "text", "label": "Step", "required": true },
    { "id": "done", "type": "boolean", "label": "Done" },
    { "id": "task", "type": "reference", "label": "Task", "entity": "task" },
    { "id": "order", "type": "number", "label": "Order" }
  ]
}
```

Actions: an entity has at most 12 `actions`. Each is `{ id, label }` with an optional `confirm` (asks first, in a dialog), optional `input` fields (the dialog collects 1 to 5 values) and an optional `visibleWhen`. An input field may have a `default`, what the dialog opens with: a fixed value the field accepts, `{ "daysFromToday": 0 }`, `{ "hoursFromNow": 0 }` or `{ "startOf": "week" }`, worked out when the dialog opens (not `{ "param" }`: an entity has no params). The person can change or empty it; a default left alone is sent like a typed value, and an emptied one is sent as `null`. A view offers some of them per row with `recordActions` (see [Table](#table)). The server runs them; see the records protocol.

### How a number is written

A `format` says how a number is shown and typed. It has exactly one key. The stored value and the wire do not change: it is the same number, checked by the same `min`, `max` and `step`.

```json
{
  "kind": "entity", "specVersion": 10, "id": "set_entry", "revision": 1,
  "fields": [
    { "id": "duration_s", "type": "number", "label": "Time", "min": 0, "step": 1, "format": { "duration": "seconds" } },
    { "id": "weight", "type": "number", "label": "Weight", "step": 0.5, "format": { "decimals": 1 } }
  ]
}
```

**`decimals`** (0 to 6) is the fewest digits after the decimal mark: with 1, `150` is written `150.0`. A stored value with more digits (`1.005`) is shown in full. A stored value is never rounded, so what you read is what is stored.

**`duration`** names the stored unit; `"seconds"` is the only one. It is written `mm:ss`, or `h:mm:ss` from an hour up (`00:05`, `22:15`, `1:02:05`). It needs a `min` of 0 or more, a whole-number `step` and no `unit`. A stored value that breaks these rules (`90.5`, a negative) is shown as the plain number.

**What may be typed.** Spaces around the text are ignored. An empty box is no value.

| Field | Accepted | Refused |
| --- | --- | --- |
| `duration` | `m:ss` (`90:00` is 5400) and `h:mm:ss`; exactly two digits, 00 to 59, after a colon | a bare `90` (seconds or minutes?), `1:5` (1:05 or 1:50?), `1:60`, `-1:00`, `1.5` |
| `decimals` | the locale's decimal mark and grouping (`1.234,5` in `de-DE`), spaces as grouping (`1 234`), any minus sign, the digits of any script | a mark or grouping of another locale (`1.5` in `de-DE`, `1,5` in `en-US`), `1e5`, `12 kg`, more digits than a number can hold |

The messages are `Write minutes and seconds, like 1:30.`, `Write a number, like 1.5.` (in the locale) and `That number has more digits than can be kept.`, each after the field's label. Refused text stays in the box, is kept in the draft like any typed text, and blocks the save: it is never saved as empty or as another number. Half-typed text (`1:`, `90`) is not reported until the person leaves the field or saves.

The locale is the `formatting.locale` prop of the renderer, and the environment's without it.

**Where it applies.** Table cells, row edits and quick filters, forms (with their rows in a batch composer), action inputs, calendar entries and board cards with their accessible names, conflict messages, and `stat` and `series` widgets using `min`, `max`, `sum` or `avg` of the field (not counts or products). A `sum` or `avg` is computed, so it is rounded: to `decimals`, or to the whole second. A series gets a `formatValue` function for its axis. Sorting, filtering and conditions compare the stored numbers.

**What the component set does.** A number's `Display` gets `text` to show instead of `value`. Its `Input` gets `text` and `onText`: given `onText` it must be a plain text box (not `type="number"`, which cannot hold a colon or a locale's comma) showing `text`, and report every change of the box through `onText`, including emptying it. It calls `onChange` only from controls that produce a number, such as stepper buttons; `value` is that number, and undefined while the box is empty or refused. A set that ignores both keeps a number input holding the stored number: correct, but unformatted.

In code, `formatNumberValue`, `numberInputText`, `parseNumberText` and `formatMeasureValue` are exported by `@yadad/runtime`.

### How far a button moves

A number input may have stepper buttons. They move by the field's `step`, which also says which values are valid: a weight with a `step` of 0.5 takes ten presses to go up 5. `increment` on the field's form item sizes the press alone (RFC 0013 item 17).

```json
{
  "kind": "form", "specVersion": 10, "id": "log_set", "entity": "set_entry", "revision": 1, "dataSource": "default",
  "params": [{ "id": "weight_increment", "label": "Weight increment", "type": "number", "optional": true }],
  "sections": [{ "id": "main", "items": [
    { "field": "weight", "increment": { "param": "weight_increment" } },
    { "field": "duration_s", "increment": 15 }
  ] }]
}
```

- **It changes the buttons only.** What may be typed and saved is still `step`, `min` and `max`, and documents without the key behave as before.
- **A number** must be above 0 and, when the field has a `step`, a multiple of it (0.3 is a multiple of 0.1). Anything else is refused by the validator. A field without a `step` takes any, and gets buttons too.
- **A param** must be a `number` param that is `optional` or has a `default`, so that a missing increment never holds the form back. While it is unset (nothing passed, `undefined`, `null` or empty text) the default applies, else the buttons move by `step`. A value that is not a number above 0, or not a multiple of the field's `step`, is ignored with a console warning and the buttons move by `step`, default or not. Unlike other params, a value of the wrong type does not make the form show "nothing chosen yet", unless the form also reads the same param elsewhere. It may change while the form is open: the buttons follow, and what was typed stays.
- **Larger than the range** (500 on a field from 0 to 100) is allowed: a press stops at the limit.
- **In other units.** A field with a `format` moves in its stored unit: 15 on a duration is 15 seconds.
- **Where it applies:** every form, so a new record, an edit, each row of a batch composer, [a form for one record](#a-form-for-one-record) and a table's, calendar's or board's edit dialog. It does **not** apply to inline cell edits, checklist rows, quick filters or action inputs, which have no form item.

**What the component set does.** A number's `Input` gets `increment` (absent without a usable one). A set with stepper buttons shows them when the field has a `step` or `increment` is given, and on a press:

- with no value, gives 0 held inside `min` and `max` (on the step), without adding anything;
- otherwise adds or takes away `increment ?? step`, exact to the decimals of the value, the increment and the step;
- if the result is off the step (the value typed was), goes back to the last value on `min` (or 0) + n × `step` that does not pass the result, so from 102.3 with 5 and a step of 0.5, up gives 107 and down 97.5;
- holds the result inside `min` and the last value on the step that is not above `max`.

The box keeps `field.step`, `min` and `max`, so arrow keys in it still move by the step. A set that ignores `increment` moves by `step`, as before.

### A unit that depends on the record or the viewer

Some people lift in kilograms and some in pounds, and one exercise may differ from the rest. `unitFrom` says where a number's unit comes from. It has exactly one key.

- `{ "field": "unit" }`: a `text` or `select` field of the same entity, read from each record. A select's choice is shown by its label.
- `{ "fact": "weight_unit" }`: a `select` [viewer fact](#viewer), also shown by its label.

```json
{
  "kind": "entity", "specVersion": 10, "id": "lift", "revision": 1,
  "fields": [
    { "id": "unit", "type": "select", "label": "Unit", "options": { "source": "static", "values": ["kg", "lb"] } },
    { "id": "weight", "type": "number", "label": "Weight", "unit": "kg", "unitFrom": { "field": "unit" } }
  ]
}
```

It is **a label only**. yadad never converts a number: the server has already sent it in that unit, and takes back what is typed in the unit that was shown. So `min`, `max`, `step`, sorting, filtering and conditions work on the stored numbers, whatever their unit. A duration has no unit. A unit is plain text of at most 16 characters; a longer one is left out, never cut.

`unit` beside `field` is what a record whose unit field is empty is in. Declare it only if an empty field really means that. It is refused beside `fact`, where it could never be shown.

**What the server must do.** With `field`: send the unit field in every record it returns, empty (`null` or left out) only where the `unit` fallback is true. A server that leaves it out shows the fallback, or nothing. With `fact`: send, and take, every number in the unit of the viewer who asks, and give the renderer a new `viewer` only once it does. The renderers then read again.

**What the host must do.** Pass the fact in `resolveViewer`, also when it equals the default. A default filled in for a fact the host did not give is used by conditions, but never names a unit: until the host knows the viewer, nothing is labelled.

**When no unit is shown.**

| Case | Shown |
| --- | --- |
| The host did not give the fact, or gave a value the fact does not have | no unit |
| A record's unit field is empty and there is no `unit` | no unit |
| The unit text is longer than 16 characters | no unit |
| A new record whose unit field is not on the form (or is hidden by a rule) and has no value from `initial` | no unit: only the server knows what it will store |
| A quick filter on a number with `unitFrom.field` | no unit: the rows it compares may differ |
| A record on screen that arrived under another unit of the viewer | no unit until it is read again. A `record` the host passes keeps none until the host passes a new one |
| A count, a distinct count, or a sum or average of a product | no unit |
| A `sum`, `avg`, `min` or `max` over records of which one has no known unit | the number, no unit |
| The same over more than 5000 records, with `unitFrom.field` | the number, no unit: the rest were not read |
| The same over records in **different** units | no number: a dash and "Mixed units (kg, lb): no figure." A product over mixed units likewise |
| A series group of mixed units | "Mixed units", no number |
| A series whose groups are each in one unit, but not the same one | a table, each group with its unit, whatever `display` says; sorted by group where it asked for `value` |

yadad finds out without asking the server for anything more: a figure already reads every record it covers (up to 5000), and compares their unit fields. A figure's filter decides which records those are, so a figure filtered to one exercise can have a unit where the unfiltered one has none. A series cannot group by a number, and a table cannot group by a number with `unitFrom.field`, so no group or heading mixes amounts.

**A typed number keeps its unit.** A form, a row edit, an action input and a draft remember the unit each number was typed in. If another one applies before the save (the viewer switched, a newer record came, a draft is from before the switch), the text stays as typed, the field says so, and nothing is saved until the person changes the number, switches back, or presses "Keep 100 lb". Picking the unit in the same form is deliberate and applies to what was typed there. In an edit, stored numbers that a picked unit relabels without being retyped are named: "\"Weight\" still reads 100. It was in kg, and is now in lb." Whether to convert them when the unit field is saved is the server's decision. [`startFrom`](#start-from-the-last-record) copies such a number only into the unit it was in, so list the unit field in `startFrom.fields` and put it on the form.

A fixed number in `initial`, in a `default` or in a condition is that number in whatever unit applies.

**Where it shows.** Table cells and row edits, forms, action inputs and confirms, conflict messages, stats, series (each group, the value header, and `formatValue` for the axis), calendar entries and board cards with their accessible names, and the names of row buttons. A reference's label and a table drill-down's heading show the number alone, as they do for a plain `unit`. `stat` and `series` widgets also show a field's plain `unit`.

**What the component set does.** A number's `Input` and `Display` show `field.unit`: the renderer puts the resolved text there and removes it when none is known. So a set that shows units needs nothing new, except on a chart's value axis, which needs the `formatValue` it is given. A set must treat the unit as text, and let a long one wrap rather than push the layout.

In code, `numberUnit`, `unitText` and `fieldWithUnit` are exported by `@yadad/runtime`, and `aggregate` and `aggregateSeries` take a `viewer` and report `unit` and `mixedUnits`.

## Viewer

A **viewer** document declares the facts a host can tell the renderers about the person looking: a role, a plan, a flag. Conditions read them with `viewerIn`. A set has at most one. It draws nothing. The facts are `select` (2 to 8 values) or `boolean`, each with a `default`; pick the least privileged default, because it is what a viewer gets when the host says nothing.

```json
{
  "kind": "viewer", "specVersion": 10, "id": "viewer", "revision": 1,
  "facts": [
    { "id": "role", "label": "Role", "type": "select", "default": "reader", "options": { "source": "static", "values": ["reader", "editor"] } },
    { "id": "home", "label": "Home project", "type": "select", "default": "none", "options": { "source": "static", "values": ["none", "p1"] } }
  ]
}
```

## Conditions

A **condition** is a small JSON tree that decides whether something is shown, required, editable or matched. There are no string expressions. The operators:

- Compare a field with a value: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in` (a list under `values`), `contains` (text, or any element of a tags field).
- Check for a value: `empty`, `notEmpty`.
- Combine: `and` and `or` (a list under `conditions`), `not` (one `condition`).
- Look at the viewer: `viewerIn` (the viewer's value of a fact is one of `values`) and `fieldEqFact` (the record's value of a field equals the viewer's value of a fact). `fieldEqFact` is not legal in a filter: a filter goes to the server, which scopes records itself.

Date values can be relative: `{ "daysFromToday": -7 }`. The runtime resolves them to a day before any query is sent. A condition that is sent to the server as a filter cannot read the viewer. Conditions that decide what a viewer sees (columns, tabs, widgets, actions) can only read the viewer. Form fields can read both. The examples are in the form, table and dashboard below.

A filter can compare **the record's own id** with the reserved field `"id"`: `{ "op": "eq", "field": "id", "value": "<the record id>" }` selects that one record. It is legal only while the entity declares no field of that name — a declared `"id"` field always wins, the same rule row-action bindings follow. The id is opaque text, so `eq`, `neq` and `in` are the comparisons that mean something; an id that matches no record leaves the view empty, never an error. No other position — a column, a sort key, a quick filter, a visibility condition — may use `"id"`; they still require a declared field.

A value can also be **the start of a calendar period**, on a `date` or a `datetime` field, with `eq`, `neq`, `gt`, `gte`, `lt` or `lte`:

```jsonc
{ "op": "gte", "field": "completed_at", "value": { "startOf": "week" } }           // since Monday
{ "op": "gte", "field": "date", "value": { "startOf": "month", "offset": -1 } }    // since the first of last month
```

- `startOf` is `day`, `week`, `month` or `year`; weeks start on Monday. `offset` counts those units from the current one: 0 (the default) is this one, -1 the one before. It may reach about 100 years either way.
- On a `date` field it is that day. On a `datetime` field it is the first instant of that day in the viewer's zone: `formatting.timeZone` when the host gives one, else the environment's. Where the clocks jump over midnight the day starts when they land; where midnight comes twice it starts at the first. So "this week" is `gte`, "before this week" is `lt`, and `lte` on a `date` field includes the Monday itself.
- Like relative dates it is resolved before any query, so no adapter or server ever sees it. It is refused anywhere nothing would resolve it: in `in` and `contains`, on other field types, and in a param or quick filter default.
- `{ "daysFromToday" }` and relative defaults count days in the environment's zone, not `formatting.timeZone`. A host that sets a different zone sees the two differ around midnight.

**Rollover.** Relative values (`daysFromToday`, `hoursFromNow`, `startOf`) are resolved again at the viewer's next midnight and when a hidden page is shown again. A view reads again only if a value changed; a row edit still open is kept. A host that passes `now` owns the clock: pass a new one to move on.

## Params

A **param** is a value chosen while the app runs: a day, a record, a search text. A view declares the ones it needs in `params`, reads them in its filters, and the host passes one object of values. Any of the five view kinds can declare them.

```json
{
  "kind": "table", "specVersion": 10, "id": "task_search", "entity": "task", "revision": 1, "dataSource": "default",
  "params": [
    { "id": "status", "label": "Status", "type": "text", "default": "open" },
    { "id": "search", "label": "Search", "type": "text", "optional": true }
  ],
  "columns": [{ "field": "title" }, { "field": "status" }],
  "filter": { "op": "and", "conditions": [
    { "op": "eq", "field": "status", "value": { "param": "status" } },
    { "op": "contains", "field": "title", "value": { "param": "search" } }
  ] }
}
```

- A param has an `id`, a `label` (1 to 80 characters, shown as "Status: nothing chosen yet.") and a `type`: `text`, `number`, `boolean`, `date`, `datetime` or `reference` (which also names the `entity` whose record it holds). At most 12 per view.
- A param is in one of three states. **Required** is the default. With a **`default`** it is never missing (a date may use `{ "daysFromToday": 0 }`, a datetime `{ "hoursFromNow": 0 }`). With **`"optional": true`** it may be unset. `default` and `optional` together are refused.
- `{ "param": "<id>" }` is a value beside `{ "daysFromToday" }`. It works in `eq`, `neq`, `gt`, `gte`, `lt`, `lte` and `contains`, in a view's `filter`, in a table's named `filters` and in a widget's `filter`, and nowhere else: a form item's `visibleWhen`, an action's `visibleWhen` and every viewer condition refuse it. The runtime replaces it before any query, as it does relative dates, so no adapter or server ever sees one.
- The type must fit the field: a `text` param goes with a text or select field (and `contains`), `number`, `boolean`, `date` and `datetime` with a field of the same type, and a `reference` with a reference field that points at the same entity.
- A quick filter's `default` may be `{ "param": "<id>" }` (select, text, boolean and reference fields), or a number, date or datetime range may read one in `from` or `to`. The param sets where the filter starts; the viewer can still change or clear it.
- A calendar may say `"anchor": { "param": "<id>" }`, naming a `date` param: it opens on the period holding that day. Previous and Next stay the viewer's.
- A calendar may say `"chosen": { "param": "<id>" }`, naming a `date` param: the day that param holds is the chosen day, and the calendar marks it. A press on any day reports it to the host's `onChosen`, which writes the param; the mark follows the param. See the [calendar](#calendar).
- A form item's `increment` may read a `number` param: it sizes that field's stepper buttons ([how far a button moves](#how-far-a-button-moves)).

**An unset optional param drops its comparison**, but only where "dropped" has one meaning: at the top of a filter, or directly inside `and` conditions from the top. Inside `or` or `not` it is an error, because there dropping could mean everything or nothing.

**A missing required param means no query.** The view shows "Status: nothing chosen yet." and asks the server for nothing. A value of the wrong type (a mangled link) counts as missing, even for a param with a default or an optional one: falling back would show other data than the link asked for. A param only a form item's `increment` reads is the exception: it shows no data, so a value it cannot use leaves the form as it is.

**Params pass by id.** When one view embeds or opens another (a dashboard widget, `addForm`, `editForm`, `rowAction`), the outer view must declare every param the inner one requires (except those a [`param` row action](#row-actions) binds), with the same type, and a same-named param must have the same type on both. The host passes one object for the whole page: a view reads the ids it declares and ignores the rest. A param nothing reads is a warning.

**In an address.** The host owns the URL. `parseParams(view, text)` from `@yadad/runtime` turns text (a plain object, `URLSearchParams`, a `Map`) into typed values and lists what it refused: an id given twice, text over 500 characters (a reference id over 200), a number that is not finite, a date that does not exist. It reads only declared ids. `formatParams(values)` is the way back.

**In the renderers.** All five take the same prop, `params`, a `ParamValues` object (`@yadad/core`). The host may pass a new object on every render: values are compared, not the object.

- While a required param is missing, the view shows the message (once on a dashboard) and reads nothing: no query, no reference choices, no `findOne`.
- When a value changes, a table goes back to page 1; the viewer's sort and other quick filters stay, and a quick filter the param starts is set to the new value. A board re-reads; a calendar moves to the anchor's period. A late answer for the old value is ignored. Relative defaults ("today") are worked out when the view opens and again when a given value or `now` changes.
- **Typed text is kept.** A table's open row edit stays open if its record is still listed. If it is not, the edit closes, the table says "Unsaved changes to <name> are kept", and the edit comes back when the record is listed again (or the viewer discards it). Nothing typed is ever saved to another record. A form keeps what was typed, also while a param is missing; it is the same form after the change, so a new record is created from what is on screen. An open edit form and an open record-action dialog stay open and write to their own record.
- A form reads params in its [starting values](#starting-values); a dashboard or a table passes them on to it.

**Outside a renderer.** Resolve params with `resolveParams` and `resolveFilter` from `@yadad/runtime` before you query. A filter that still holds a `{ "param" }` matches nothing instead of widening.

**In the editor.** Each view editor has a **Params** section: add one, change its label, make it required, optional or give it a default, remove it. The condition builder offers the params whose type fits a field, quick filter defaults can read one, and a calendar picks the date param it opens on.

## Form

A **form** creates a record of one entity, or edits one: a table's `addForm` opens it empty, its `editForm` opens a row's record in it (a host can also give `FormRenderer` a `record`). Sections hold items; each item names a field and can carry `visibleWhen`, `requiredWhen` and `clearWhenHidden` (drop the typed value when the field hides; editing a record, it sets the field to empty). Fields a form does not list are left as they are when it edits a record.

```json
{
  "kind": "form", "specVersion": 10, "id": "new_task", "entity": "task", "revision": 1, "dataSource": "default",
  "sections": [
    { "id": "main", "title": "New task", "items": [
      { "field": "title" },
      { "field": "status" },
      { "field": "points", "visibleWhen": { "op": "neq", "field": "status", "value": "closed" } },
      { "field": "notes", "requiredWhen": { "op": "and", "conditions": [{ "op": "eq", "field": "status", "value": "doing" }, { "op": "empty", "field": "labels" }] } },
      { "field": "labels", "visibleWhen": { "op": "viewerIn", "fact": "role", "values": ["editor"] } }
    ] }
  ]
}
```

- **Unsaved input** is what the person changed. A field put back to the value it was loaded with is not: it is left out of the save and the draft, so it never overwrites what someone else changed meanwhile. This holds for an open row edit and a checklist row too. Empty text, an empty list and no value are the same (for a checkbox, also unchecked); a datetime is compared to the minute.
- **Cancel** (card 121): when the host gives `FormRenderer` an `onCancel`, the form draws a Cancel button beside Save. Pressing it clears the draft the form is about — only the values this form owns, so a second form of the same view on the page keeps what was typed there — empties the form (a batch composer's queued rows too), and calls `onCancel`, which is the host's cue to leave the page or close the panel. Cancel never saves, and a form with no changes still reports. A saved record is untouched: Cancel discards unsaved input only.
- **A restored draft** (the renderers' opt-in `drafts`) never replaces a value the person has not seen. Beside each typed field of an existing record a draft keeps what that field held when it was typed over, and nothing about other fields. When the draft comes back:

| Since the text was typed | What happens |
| --- | --- |
| Nothing, or only other fields changed | The record's values show under the typed text, without a word, and a save goes through |
| Someone set a typed field to what was typed | That field no longer counts as typed; with nothing else typed the draft is removed |
| Someone set a typed field to something else | Both values show and nothing is saved until "Load the latest version" is pressed; a save after that replaces theirs |
| The draft holds no earlier values (written by an older release, or a custom store that drops `was`) and the record's version differs | The same, for every typed field that differs from the record, saying that it cannot be told whether someone changed it |

  Putting a field back to what the record holds now settles it. A checklist row and a form set aside under another param value are kept in memory with the version they were made from, so a save over a newer change is refused by the server.
- **Batch composer.** `"repeat": "batch"` shows the field set several times and creates all the records in one write that either saves them all or none. It only creates, so it cannot be an `editForm`.
- **Checklist.** A section with `subRecords` is an inline checklist over a child entity: each step is its own record that points back at the parent through the `via` reference field. The form only hosts the editing; a create form has no parent record yet, so the section says so until the record exists (the host passes the parent record to the form; a form editing a record uses that record). The add box is an input and a button; after an add the cursor returns to the emptied box and the new step is not opened for editing, so several steps can be typed with the keyboard alone. A checklist always has its add box; there is no key that removes it, and Remove is hidden only when the server's `can` withholds the title field. See [Moving checklist rows](#moving-checklist-rows) for `movable`.

```json
{
  "kind": "form", "specVersion": 10, "id": "task_batch", "entity": "task", "revision": 1, "dataSource": "default", "repeat": "batch",
  "sections": [
    { "id": "main", "items": [{ "field": "title" }, { "field": "project", "visibleWhen": { "op": "fieldEqFact", "field": "project", "fact": "home" } }] },
    { "id": "steps", "title": "Steps", "subRecords": { "entity": "step", "via": "task", "titleField": "text", "doneField": "done", "orderField": "order", "addLabel": "Add a step" } }
  ]
}
```

### A form for one record

`record` names the record the form edits: a [param](#params) that is a reference to the form's own entity (RFC 0013 item 4). A detail page or a settings screen needs no table around it.

```json
{
  "kind": "form", "specVersion": 10, "id": "project_details", "entity": "project", "revision": 1, "dataSource": "default",
  "params": [{ "id": "project", "label": "Project", "type": "reference", "entity": "project" }],
  "record": { "param": "project" },
  "sections": [{ "id": "main", "items": [{ "field": "name" }] }]
}
```

The form reads the record with one `findOne`, and again when `reloadKey` changes, on Retry, and when a form that was set aside is shown again. It saves as an [edit form](#table) does: only the changed fields, under the record's version, and then stays on the server's answer. A conflict keeps what was typed and offers the latest version.

| The param | The form |
| --- | --- |
| Required, no value | "Project: nothing chosen yet." Nothing is read |
| With a `default` | Edits that record when the host gives none (one settings record per account: the server serves it under an id the host knows) |
| `"optional": true`, unset | Creates, so one form serves "new" and "edit". `initial` and `startFrom` are allowed only then |

| The record | What is shown |
| --- | --- |
| Being read | "Loading…" |
| Not there | "This record no longer exists." and no form |
| Refused (403) | "You are not allowed to see this record.", the server's message, and no form |
| No answer, or another failure | The message and Retry |
| Gone or closed while the person has typed | The form stays with the text, says why, offers no Save and can be discarded |
| Changed elsewhere, not in a typed field | The new values show; the typed ones stay |
| Changed elsewhere in a typed field | The typed text stays, the form says so, and a save conflicts until the latest version is loaded |
| `can.update` is `false` | The values, not editable, and no Save |
| `can.fields` withholds a field | That field is shown, not editable. Text typed before that is said and not sent |

- **Typed input belongs to its record.** When the param names another record, the form with unsaved input (checklist text included) is set aside, says so, and returns with its record. Drafts are kept per record. A draft of a record that is gone is listed, not shown as a form.
- **Two forms on one record** follow each other's saves. In the one draft each keeps the fields it was typed in; for the same field the last typed wins.
- **With `addForm` and `editForm`.** A table that names the form in `addForm` always creates with it (the param must be optional); in `editForm` it edits the row. A `record` the host gives `FormRenderer` wins.
- **Refused:** `"repeat": "batch"`; `initial` or `startFrom` when the param is not optional; an `initial` value that reads the record's own param. A form has no record actions.

### Starting values

`initial` says what a **new** record starts with: a list of `{ "field", "value" }`, each field once.

```json
{
  "kind": "form", "specVersion": 10, "id": "add_task", "entity": "task", "revision": 1, "dataSource": "default",
  "params": [{ "id": "project", "label": "Project", "type": "reference", "entity": "project" }],
  "initial": [
    { "field": "project", "value": { "param": "project" } },
    { "field": "status", "value": "open" }
  ],
  "sections": [{ "id": "main", "items": [{ "field": "title" }, { "field": "status" }] }]
}
```

- `value` is a fixed value (a list of strings for a tags field), `{ "daysFromToday": 0 }` (date), `{ "hoursFromNow": 0 }` (datetime), `{ "startOf": "week" }` (date or datetime) or `{ "param": "<id>" }` of a param whose type fits the field. The validator refuses what could never be saved: a read-only field, a value the field does not accept, an empty value.
- **A field need not be on the form.** It is saved with the record all the same: that is how a task gets its project without a picker. A value that breaks the field's rules (a param can bring one) refuses the save with a message naming the field.
- **Creating only.** A form that edits a record ignores `initial`, and waits for no param that only `initial` reads. A [batch composer](#form) applies it to every row. After a save the next record starts from the starting values again. A table's add form closes after its save, and opens with them again.
- **A starting value is not typed input.** It alone leaves no draft. Until the person changes a field on the form, it follows the param; after that nothing overwrites it. A field changed and put back counts as untouched. A field the person empties stays empty and is not sent.
- **What the form is about.** When a `{ "param" }` starts a field that is not on the form (or is on it with a `visibleWhen`), another value of that param makes it another form: what was typed is set aside under the old value, the form says so, and it returns with that value. It is kept in the draft store, under the form and those values, or without a store in memory while the form is mounted. Nothing typed for one value is saved under another.
- Relative values are counted when the form opens and after each save, so a form left open over midnight does not change. The same holds for a param's relative `default` that the host does not give.
- **The viewer.** A field whose `visibleWhen` can never hold for this viewer, whatever the record says, gets no starting value. A field hidden by the record's own values keeps it, unless the item says `clearWhenHidden`.

### Moving checklist rows

`"movable": true` on `subRecords` gives each row a Move up and a Move down button (RFC 0013 item 6).

```jsonc
{ "id": "steps", "title": "Steps", "subRecords": { "entity": "step", "via": "task", "titleField": "text", "doneField": "done", "orderField": "order", "movable": true } }
```

It needs `orderField`, and that field must not be `readOnly` and must accept every whole number from 1: no `max`, a `min` of 1 or less, no `step` that skips a whole number. The child entity's backend has to take [`update` in `_batch`](records-protocol.md#batch); the built-in adapters do.

| Situation | What happens |
| --- | --- |
| The rows have distinct positions | The two rows exchange their values, in one batch |
| Some are empty or equal | The list is numbered from 1, and the rows whose value changes are written |
| A new row | Gets the highest position plus one. While some row has none, it gets none either, so that it stays last |
| Either row of the move changed or was deleted elsewhere | Nothing is written. The list is read again and says "This list was changed elsewhere, so nothing was moved." |
| Something else in the list changed | The move is saved, and the list is read again |
| The server does not know `update`, or refuses it | Nothing is taken as saved; the message says the move was not saved |
| No answer from the server | The message says the move may not have been saved, and the list is read again |
| A row the viewer may not write (`can.update` or `can.fields`) | It has no buttons, and a move that would have to change it is disabled |
| The list is cut off at 500 rows | No Move buttons |

The buttons are disabled while a move is out, and until the list has been read again. Nothing is shown as moved before the server says it is. Afterwards focus is on the pressed button, or on the other one when the row reached an end, and the new position is announced. The two buttons of a row are a group named "Move" and the row's title. There is no dragging.

### Start from the last record

`startFrom` copies fields from the last record into a **new** one, so that logging the same thing again is one press.

```json
{
  "kind": "form", "specVersion": 10, "id": "new_step", "entity": "step", "revision": 1, "dataSource": "default",
  "params": [{ "id": "task", "label": "Task", "type": "reference", "entity": "task" }],
  "initial": [{ "field": "task", "value": { "param": "task" } }],
  "startFrom": { "view": "last_step", "fields": ["text"] },
  "sections": [{ "id": "main", "items": [{ "field": "text" }] }]
}
```

```json
{
  "kind": "table", "specVersion": 10, "id": "last_step", "entity": "step", "revision": 1, "dataSource": "default",
  "params": [{ "id": "task", "label": "Task", "type": "reference", "entity": "task" }],
  "columns": [{ "field": "text" }],
  "filter": { "op": "eq", "field": "task", "value": { "param": "task" } },
  "sort": [{ "field": "order", "dir": "desc" }]
}
```

- `view` is a table view over the same entity. The form reads its **first record** (one read of one record) under that view's `filter`, `params` and `sort`; quick filters and saved filters take no part. Values pass to it [by id](#params), so the form declares every param the view requires. Give the view a sort that puts the newest record first.
- `fields` are writable fields the form shows. A value is copied only if the field would take it today: a choice that was removed, a number outside the limits, a reference to a record that is not there and an empty value are left out, as is a field the viewer can never see. A copied value in a field the record's rules hide is not sent.
- `FormRenderer` needs the view, in its `documents` prop. A table's add form and a dashboard pass theirs on.
- **A copied value is a starting value**, like [`initial`](#starting-values)'s: it leaves no draft, and left alone it is saved as it is. `initial` wins for a field both give a value.
- **What the person typed always wins**, over a slow answer, a new param value, a restored draft and a reload. A late answer changes only fields the person has not changed and is not in.
- No record, or a read that fails, copies nothing and shows no message: the form works as one without `startFrom`.
- **After a save** the next record starts from the one just saved, at once, with no further read. Only when the saved record is not one the view is filtered to (another choice was made in a picker the view reads by param) does the form keep what it showed and read again.
- The form reads again when the view's params change, and when `reloadKey` changes (a dashboard changes it for a write in another widget, not for the form's own save). A param on a field the form does not show makes it another form, as with `initial`.
- A second press on Save within half a second, with nothing changed between, is ignored: the next record is already filled in. After a save focus is back on the button that was pressed, so the keyboard can save again.
- **Creating only.** A form that edits a record reads nothing. A [batch composer](#form) starts every row from the same record, and after its save from the last row saved.

## Table

A **table** lists the records of one entity as rows. Columns can be `editable` (an inline edit saves one record at a time), hidden or locked for some viewers (`visibleWhen`, `editableWhen`), or compare their text with the neighbouring row.

Table keys:

- `sort` is the initial sort, `sortable: false` turns sorting off for a list the server serves in one order, `pageSize` is rows per page (1 to 1000; above 500 the validator warns, because a records-protocol server answers at most 500 in one read).
  - **A sort key may go through a reference** (card 116): `{ "field": "<a field of the target>", "via": "<a reference field of this entity>", "dir": ... }` orders rows by `field` on the record the reference points to, so a table over a reference can sort by a field of the record it references — a set list ordered by its exercise's position, say. `via` must name a reference field of the view's entity, and `field` a field of the record it points to; the target's own reference fields are not sort keys through it (one reference only), and a `tags` field is no sort key. A row whose reference is empty, or points at a record the server does not have, reads the value as empty and sorts last in both directions. The server holds `field` to the target entity's own document; the validator checks the ids it can.
- `filter` is a condition every row must match. It cannot read the viewer.
- `groupBy` puts the rows under headings: see [Rows under headings](#rows-under-headings).
- `emptyText` (1 to 200 characters) is what the table says when it has no records for its own filter, instead of "No records yet.", for example `"Nothing logged on this day."`. The rule for when the table instead says "No records match the filters." (card 112): a quick filter still at its starting value — its `default`, which may read a param — is the view's own starting point, not the viewer's doing, so an address that sets a param a quick filter starts from still gets `emptyText`. Only these make "match the filters" true: a quick filter the viewer moved away from its start, a lit saved filter, a drill, or an optional param with a value that is not a quick filter's starting point (a search box outside the view, read by the view's `filter`). Loading, a failed load and a missing param keep their own words.
- `filters` are named saved filters: each is `{ id, name, condition }`, shown as chips. Which one is selected is the host's business.
- `quickFilters` give the viewer controls over fields; each may carry a `default`, a `label` and a `placeholder`.
- `addForm` names a form over the same entity; the table then offers an add button that opens it. The button is offered at the top level only: a table opened in place by a row action has none. The form gets the table's viewer and draft store, so its `visibleWhen` and `requiredWhen` follow the signed-in viewer. A field the entity requires but the form hides from this viewer blocks the save with a message naming the field. When the save succeeds, the renderer calls the host's `onAdded(record)` with the record the form made, beside closing the panel and reloading the rows, so the host can go on to the new record (for example a "Track for the new record" step). An `editForm`'s save never calls it.
- `editForm` names a form over the same entity that is not a batch composer; each row then gets an Edit button that opens that record in the form, in place of the table. A save sends only the fields the viewer changed, with the loaded version as `baseVersion`, and a record changed elsewhere shows a conflict message in the form, with a "Load the latest version" button: it takes the newer record as the form's base, keeps what was typed, names a field both sides changed, and writes nothing until the person presses Save. Fields the form does not show are left as they are. It can be the same form as `addForm`, and sits beside `rowAction` and editable columns.
- `editVisibleWhen` (optional, needs `editForm`) is a condition over the row's values and the viewer, written like a form item's `visibleWhen`: only rows it holds for get the Edit button, for example `{ "op": "not", "condition": { "op": "in", "field": "status", "values": ["closed"] } }`. It only narrows: a row with `can.update: false` has no button either way.
- `rowAction` says what a press on a row opens: see [Row actions](#row-actions).
- `recordActions` lists the entity's actions this view offers on each row. A press runs, or asks first. An action the record or viewer withholds is not rendered.
- A column's `compare` shows what changed in a text cell, against the previous or next row, or against another text field of the same record.
- `delete` (optional) gives every row a Delete button: a press always asks first — a destructive write with no undo — and confirming removes the record through the protocol's DELETE. The row's loaded version goes as `baseVersion`, so a record changed elsewhere is a conflict the table shows instead of deleting over it. A row the server withholds (`can.delete: false`) has no button; a delete the server refuses shows the refusal and reads the records again, never a silent success. `delete` may carry `confirm` — the shape an action's `confirm` has (see [Entity and field types](#entity-and-field-types)): `{ "message", "title"?, "confirmLabel"?, "tone"?, "subjectField"? }` over the table's entity, and `subjectField` shows that field's display value as the subject line. Without `confirm` the dialog uses built-in words ("Delete this record?") and a danger tone. The actions column is headed after what it holds ("Edit and delete", "Delete").
- **Conflicts.** A write is sent with the version it was made from. When the record has changed since, nothing is written and the view says so where the write was made: an inline edit and a checklist row keep their input and offer "Load the latest version", as the edit form does; an action dialog stays open with the same offer; a pressed action, a refused delete or a moved entry or card shows the server's message and reads the records again.
- **Refetching.** A table reads on mount and when its query, the host's `reloadKey` or a write changes. A host can also ask it to re-read on a timer (`refetchInterval`, in milliseconds) and/or when the window gains focus (`refetchOnFocus`), so the table notices a record another session removed or a value edited in another tab without the host polling and bumping `reloadKey` by hand. A refetch keeps the rows on screen until the new ones land, and never discards an open inline edit's or edit form's draft.

```json
{
  "kind": "table", "specVersion": 10, "id": "tasks", "title": "Tasks", "entity": "task", "revision": 1, "dataSource": "default",
  "columns": [
    { "field": "title", "compare": { "to": "previousRow" } },
    { "field": "status" }, { "field": "due" }, { "field": "points", "editable": true, "editableWhen": { "op": "viewerIn", "fact": "role", "values": ["editor"] } },
    { "field": "labels", "visibleWhen": { "op": "viewerIn", "fact": "role", "values": ["editor"] } }
  ],
  "sort": [{ "field": "due", "dir": "asc" }], "pageSize": 20,
  "filter": { "op": "gte", "field": "due", "value": { "daysFromToday": -7 } },
  "filters": [{ "id": "open", "name": "Open", "condition": { "op": "neq", "field": "status", "value": "closed" } }],
  "quickFilters": [{ "field": "status", "default": "open" }, { "field": "title", "placeholder": "Search" }],
  "addForm": "new_task", "editForm": "new_task", "rowAction": { "open": "task_steps", "bind": [{ "field": "id", "to": "task" }] },
  "recordActions": ["archive"],
  "delete": { "confirm": { "message": "Delete this task?", "subjectField": "title", "tone": "danger" } }
}
```

```json
{
  "kind": "table", "specVersion": 10, "id": "task_steps", "title": "Steps", "entity": "step", "revision": 1, "dataSource": "default",
  "columns": [{ "field": "text" }, { "field": "done" }]
}
```

### Rows under headings

`"groupBy": { "field", "orderBy"?, "dir"? }` draws a heading where the value of `field` changes, for example a log's lifts under each exercise, or a history under each day. The rows stay one paged query.

```json
{
  "kind": "table", "specVersion": 10, "id": "tasks_by_day", "title": "By day", "entity": "task", "revision": 1, "dataSource": "default",
  "columns": [{ "field": "title" }, { "field": "status" }],
  "groupBy": { "field": "due", "dir": "desc" },
  "sort": [{ "field": "title", "dir": "asc" }]
}
```

- `field` is a `text`, `select`, `boolean`, `date`, `number` or `reference` field. The heading is its value, drawn as the same value is in a cell: an option with its label and colour, a reference with the record's label, a date and a formatted number as in the viewer's cells. Rows with no value come last, under "None". The field need not be a column, and a column of it that `visibleWhen` hides from a viewer does not hide the headings. A number whose unit is [in another field](#a-unit-that-depends-on-the-record-or-the-viewer) is refused: one heading would cover different amounts.
- `orderBy` (default: `field`) is what the groups are sorted by, and `dir` (`asc`, the default, or `desc`) is its direction. A reference needs an `orderBy`, since a record id says nothing about order. It cannot be a reference or `tags` field. **Every row of a group must have the same `orderBy` value** (an exercise's position, not the time of the set): otherwise the sort itself takes a group apart and its heading comes more than once.
- The query's sort is `orderBy`, then `field` (both in `dir`), then the viewer's sort or the document's `sort`. So a column header sorts the rows **inside** the groups, and the headers of `field` and `orderBy` offer no sort. `field` is sorted by even when it is a reference, so that two records with one `orderBy` value do not mix their rows; they come in the order of their ids.
- Refused with `sortable: false`, and `sort` must not name `field` or `orderBy`.
- **Across pages.** A heading says the rows below it have this value, not that they are all of them. A page that starts inside a group the page before ended in shows the heading marked "(continued)". A counting server is asked for one row more, with the page itself (a page of 500 rows reads it on its own, the protocol's `limit` being 500; a `compare` column's read of the previous row serves both). A cursor page remembers the last row of the page it was reached from.
- **No counts or totals in headings.** A page cannot know them. A `stat` widget or a server field can.
- Headings are read off the rows in the order the server sent them; nothing is re-sorted. A server that splits a group gets its heading twice. Two texts that differ only in case, accents or leading zeros are one group, as the engine's sort ties them; select options and references are compared exactly, so two records with the same label have a heading each.
- Filters, saved filters, quick filters, params, `pageSize` and the pager's page count work as on a flat table. An edit that changes a row's group moves it under the other heading.

The component draws the headings: `TableProps.groups` is `{ id, heading, firstRow, continued }[]`, one `tbody` per group headed by a `th scope="rowgroup"`. **A component set that does not know `groups` shows a flat table without headings** (correctly sorted), so check yours draws them before relying on the key: `describeRegistryContract` from `@yadad/testing` does.

### Row actions

`rowAction` is `{ "open", "bind", "label"?, "mode"?, "visibleWhen"? }`, on tables, calendars (a press on an entry) and boards (on a card). Its `bind` entries are all of one kind:

- **`{ "field", "to" }`: a table, in place.** `open` is a table view. It takes the view's place, with a Back button, filtered by `eq(to, row[field])`. Chains are at most 3 hops with no revisits. `mode` may only be `"replace"`. The heading above the opened table names each binding by the target field's label and the row's value; a binding whose source field is a reference names the referenced record by its label — the same label its cell shows (the target's display field, else its first text field, else the record's id), or "Unknown" when the record is gone — never the raw id.
- **`{ "field", "param" }`: any view, shown by the host** (RFC 0013 item 2). `open` is any view in the set. The renderer calls `onOpen({ view, params })` and the host shows it. `params` holds the bound values, plus every param the two views share by id (resolved, defaults included), and only params the target declares. A select field fills a `text` param; the reserved field `id` fills a `reference` to the row's own entity. The target must declare each bound param with the field's type, and each other param it requires must be declared here with the same type. `mode` is refused, and these opens count towards no chain.

```jsonc
"rowAction": { "open": "exercise_page", "label": "Log sets", "bind": [{ "field": "id", "param": "exercise" }] }
```

`label` is the control's fixed text, 1 to 40 characters; its accessible name still names the record ("Log sets — Squat"). Record values cannot be put inside it. Without `label` the text is "Open <title> — …". On a calendar or board the whole entry is the control, so `label` only names it.

With a `param` action:

- Without `onOpen` the rows are plain, and the console says why once.
- A row whose bound field is empty has no control when the target requires that param. A row holding a value the param cannot take never has one.
- A press on an entry's or card's checkbox, Edit, action or move control does not open anything.

`visibleWhen` (a viewer condition) hides either kind from viewers it does not hold for.

When the server answers a page with a `next` cursor and no total, the table pages with Previous and Next. A server can also send a `notice` with a page; the table shows it in a status region.

## Calendar

A **calendar** places records on the days of a month or week by one `date` field. With `editable`, moving an entry to another day changes that field. Only dates, no time of day.

- `modes` lists the periods the viewer can switch between: `month`, `week` and the rolling `1day` to `6day`; the first is the default.
- `titleField`, `detailFields` (up to 3), `colorField` (a select or reference), `maxEntriesPerDay`, `weekStartsOn` (0 Sunday to 6 Saturday) and `listStart` (`period` or `today`, for the phone list).
- A calendar may say `"chosen": { "param": "<id>" }`, naming a `date` param it declares: the day that param holds is the **chosen day**. The calendar marks it and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day, and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. A press on an entry is not a press on the day.
- `phoneLayout` (`list` or `grid`, `list` by default) says what a phone shows in place of the day list: `grid` marks the days that have entries and the chosen day instead of listing every day, which on a phone is a very long list. The laptop grid ignores it.
- `doneField` shows a completion checkbox on each entry; `sort`, `filter`, `editable`, `editableWhen`, `rowAction` and `recordActions` work as on a table.
- `editForm` (and `editVisibleWhen`) work as on a table: each entry gets an Edit control, drawn with its record actions, that opens the record in that form in place of the calendar. A save returns to the calendar with focus on the entry; a stale save shows the conflict message in the form.

```json
{
  "kind": "calendar", "specVersion": 10, "id": "task_calendar", "entity": "task", "revision": 1, "dataSource": "default",
  "dateField": "due", "titleField": "title", "detailFields": ["status"], "colorField": "status",
  "modes": ["month", "week", "3day"], "doneField": "done", "editable": true
}
```

## Board

A **board** shows records as cards in columns, one column per value of a field. `groupBy` lists the fields the viewer may group by (select, boolean or reference; 1 to 5, the first is the default). With `editable`, dragging a card to another column changes that field. With a reference group, `columnsFrom: "options"` builds the columns from the target's records so an empty column is still a drop target.

`emptyText` (1 to 200 characters) is what the board says when it has no cards for its own filter, instead of "No cards yet.", for example `"Nothing to do today."`. The rule for when the board instead says "No cards match the filters." follows card 112's rule for tables: the view's own fixed `filter` is not the viewer's doing, so a filter that matches nothing on its own gets `emptyText`. A board has no quick filters and no saved filters, and a drill opens it with params, so the one thing that makes "match the filters" true is an optional param with a value that the view's `filter` reads — a search box outside the view. Loading, a failed load and a missing param keep their own words.

`editForm` (and `editVisibleWhen`) work as on a table: each card gets an Edit control, drawn with its record actions, that opens the record in that form in place of the board; a save returns to the board with focus on the card.

```json
{
  "kind": "board", "specVersion": 10, "id": "task_board", "entity": "task", "revision": 1, "dataSource": "default",
  "groupBy": [{ "field": "project" }, { "field": "status" }], "titleField": "title", "cardFields": ["due", "points"],
  "doneField": "done", "editable": true, "columnsFrom": "options"
}
```

## Dashboard and widgets

A **dashboard** is tabs of grid items. Each item has a position and size (`x`, `y`, `w`, `h`; the grid has 12 columns unless a tab sets `columns`, up to 24) and one widget. A tab or an item can carry `visibleWhen`, a viewer condition.

The widgets:

- `view` embeds a form, table, calendar or board by id.
- `count` counts the records of a table view, optionally narrowed by a `filter`.
- `stat` computes one number over a table view with a `measure`: `count`, `sum`, `countDistinct`, `min`, `max` or `avg`. A sum or average can take the product of two number fields (`"product": ["points", "points"]`).
- `series` groups a table view by one field and shows one measure per group as a `table`, `bar` or `line` chart. A date field takes a `bucket` of `day`, `week` or `month`. `sort` and `limit` (1 to 200) shape the groups.

```json
{
  "kind": "dashboard", "specVersion": 10, "id": "overview", "title": "Overview", "revision": 1,
  "tabs": [
    { "id": "now", "title": "Now", "items": [
      { "id": "open", "x": 0, "y": 0, "w": 3, "h": 1, "widget": "count", "label": "Open tasks", "view": "tasks", "filter": { "op": "neq", "field": "status", "value": "closed" } },
      { "id": "total", "x": 3, "y": 0, "w": 3, "h": 1, "widget": "stat", "label": "Points", "view": "tasks", "measure": { "op": "sum", "field": "points" } },
      { "id": "by_status", "x": 6, "y": 0, "w": 6, "h": 2, "widget": "series", "label": "Tasks by status", "view": "tasks", "groupBy": { "field": "status" }, "measure": { "op": "count" }, "display": "bar" },
      { "id": "list", "x": 0, "y": 1, "w": 6, "h": 4, "widget": "view", "view": "tasks" }
    ] },
    { "id": "plan", "title": "Plan", "visibleWhen": { "op": "viewerIn", "fact": "role", "values": ["editor"] }, "items": [
      { "id": "calendar", "x": 0, "y": 0, "w": 12, "h": 6, "widget": "view", "view": "task_calendar" }
    ] }
  ]
}
```

A form with [`record`](#a-form-for-one-record) on a dashboard reads again when another widget writes. The board, form and batch form examples above can be embedded the same way. Views are separate documents, so a dashboard never repeats them; it points at them by id.

## When the server cannot be reached

A request that gets no answer (offline, a name that does not resolve, a lost connection, a timeout) is a `NetworkError`, an `AdapterError` with the code `network`: "Can't reach the server. Check your connection and try again." A server's answer, an error status included, never is one. A cancelled request (`AbortError`) is passed on as it is.

- A failed read says so and offers to try again.
- A failed write keeps what was typed, where it was typed. It may have been saved all the same, because only the answer was lost, so the view says that and does not claim it failed. Saving an edit again is safe (a saved one answers with a conflict); a second create or action is not, so look first.
- The adapter sets no timeout of its own. A host that wants one passes a `fetch` with `AbortSignal.timeout`, which rejects with `TimeoutError`.

## Limits, and what the viewer sees past them

| What | Limit | Past it |
|---|---|---|
| Table page | `pageSize`, 25 by default, at most 1,000 | A pager. |
| Checklist rows | 500 | The first 500 in `orderField` order, and "Showing the first 500 rows." A movable checklist has no Move buttons then. |
| Choices in a reference picker or filter | 200 | The first 200, and a line that says so. |
| Reference labels looked up at once | 500 different records | The rest show the record's id. "Unknown" always means the record is gone. |
| Board cards | 1,000 in 50 columns | The first 1,000, and a note. |
| Calendar entries in a period | 2,000 | The first 2,000, and a note. |
| Records read for a `stat` or a `series` | 5,000 | The value covers what was read and is marked partial. |
| Params on a view | 12; a label of 1 to 80 characters | The document is refused. |
| A text param's value | 500 characters (200 for a reference id) | `parseParams` refuses it and lists it; `resolveParams` counts it as missing. Never cut. |
| Groups in a `series` | `limit`, 50 by default, at most 200 | A date series keeps the newest; any other keeps the first in the chosen order. |

A server may send less than it is asked for. The records protocol's own default is 50 records a request and its cap is 500.

## Checking your views

`checkViewStates` from `@yadad/testing/state-checks` renders every state of a view with your renderer and reports the ones that break. [The testing README](../testing/README.md#check-every-state-of-your-views) has the setup and every option.

The values it generates stay inside the limits the entity declares (a form's draft may also hold what a condition compares with, and the values just past it, which can be outside them):

| Limit | Generated values |
|---|---|
| `maxLength` | Short samples are cut to it. The "long text" record holds exactly that many characters (at most 10,000). |
| `min`, `max`, `step` | Numbers, dates and times are inside them and on the step. |
| `options` | A select takes one of them. |

`dataSources` is the list of data source keys your host provides. A view that names another key fails the run with `data-source-missing`, which names the view, the key and the keys provided. Without it, every key a document names is served.

```ts
const results = await checkViewStates({ view: "task_table", documents, render, now, dataSources: ["tasks"] });
```

## Checking a backend

`@yadad/testing/protocol` checks that a server speaks the [records protocol](records-protocol.md), over HTTP. It is for a backend's own CI. It imports `@yadad/core`, `@yadad/runtime` and Vitest, and nothing that needs React or a DOM, so it runs on plain Node.

**It writes and deletes records** (unless `offers.create` is `false`). Point it at a test account, never at data you keep. It makes its own records, removes them when it finishes (also when a check throws), and deletes only what it made or what its own actions made (found by comparing record ids around each action). It refuses to start, with an error, when the account already holds records of the entity; set `allowExistingRecords: true` to run anyway on an otherwise idle account that holds fewer than 400 of them. The credential is sent to `baseUrl` only, as the header you name. It is never printed, never part of a result, and removed from any message that would hold it.

```ts
import { describeConformance } from "@yadad/testing/protocol";
import entity from "../documents/task.json";

describeConformance({
  baseUrl: () => server.url + "/api/records",              // a value, or a function run when the suite starts
  credential: async () => ({ header: "Cookie", value: await signUpFreshAccount() }),
  entity,
  parent: { entity: "list", field: "list", values: { name: "Groceries" } },   // when a task needs a list
  knownDeviations: [{ check: "sort: text order reads digits as numbers", reason: "Postgres collation" }],
});
```

| Export | What it does |
| --- | --- |
| `runConformance(options)` | Returns `Promise<ConformanceResult[]>`, one `{ name, ok, status, detail }` per check, in a fixed order. `status` is `passed`, `failed`, `skipped` or `deviation`; `ok` is true only for `passed`. Rejects, before writing anything, when the options are wrong, the credential is refused or the account is not empty |
| `describeConformance(options)` | The same run as a Vitest suite: one `it` per check, the run happening once before the first. A skipped check and a known deviation show as skipped with their reason; a failed check fails its test |
| `conformanceChecks(options)` | The names of the checks this entity and these options give, and the reason for each that is already known to be skipped. No request is sent |
| `failedChecks(results)` | The results that fail a run: `failed` ones, which include a listed deviation that now passes |
| `formatConformance(results)` | One line per check and a count, for a CI log |

| Option | Meaning |
| --- | --- |
| `baseUrl` | The records endpoint, for example `http://127.0.0.1:8000/api/records`. A string, or a function that returns one |
| `entity` | The entity document under test. The suite writes only fields it declares, and takes values that `validateRecord` accepts |
| `credential` | `{ header, value }`, or a function that returns it, for a fresh account. Leave it out for a backend without sign-in: the check that an unsigned request is a `401` is then skipped |
| `parent` | `{ entity, field, values, entityRevision? }`: a record of another entity that the entity needs. Made first, removed last |
| `offers` | `{ cursor, batch, total, create, delete }`. `batch` is `true`, `false` or `{ create, delete, update }` (each `true` unless said): `{ create: false, delete: false }` is a backend that only updates in `_batch`, and is checked to refuse the other two with a `403`. Defaults: pages by offset, offers `_batch`, counts unless it pages by cursor, takes creates and deletes. `batch: false` skips the `_batch` checks; `cursor: true` runs the cursor checks instead of the offset ones; see below for `create` and `delete` |
| `unique` | Field ids whose value no two records may share. Each record the suite writes gets its own value (from `values` first: give at least 100 for a field with rules of its own), and a second record with a taken one must be refused |
| `actions` | By action id, `{ input?, record?, release? }`. `input` (a value or a function) goes over the input values the suite makes up, for a real username or a date that fits. `record()` returns the id of a record the action applies to; the run that must succeed uses it, and `release(id)` removes it |
| `noEmptyState` | By field id, `"refused"` or `{ default }`: what `null` does to an optional field that cannot be empty. Each gets its own check, and "null clears" uses another field |
| `textOrder` | `"runtime"` (default) or `"bytes"`, for a database that orders text by the bytes of its UTF-8. The text order checks then expect that order, and fail a server that orders otherwise |
| `refusals` | Functions that make a record the credential may read but not change (`update`, `delete`, and one per action id), for the `can` and `403` checks. The protocol has no way to ask for one, so the backend makes it its own way. `release(id)` removes it afterwards. Without them those checks are skipped |
| `knownDeviations` | `{ check, reason }[]`. A listed check that fails is reported as a `deviation` and does not fail the run. A listed check that passes, or is skipped, **fails the run**, so the list cannot go stale. A name that is not a check is an error |
| `today` | `{ zone }`, for a backend that accepts only dates near its own today. The seed then uses the days around today in that IANA zone, and the run waits (up to three minutes) when the zone's midnight is within 90 seconds, so a change of day cannot split it. Without it the seed uses fixed dates in 2031, and no check depends on a time zone; datetimes are always UTC instants |
| `fields`, `values` | Which field plays each role (`text`, `number`, `boolean`, `select`, `date`, `datetime`, `tags`) when the first field of that type is the wrong one, and the values to try for a field whose rules the document cannot state |
| `allowExistingRecords`, `timeoutMs` | See above; and the time for one request in milliseconds (30,000) |

A result's `detail` says what an option did to its check, also when it passed, and `formatConformance` prints it. An option the server contradicts fails a check.

```ts
runConformance({
  ...connection,
  entity: category,
  offers: { delete: false },
  unique: ["name"],
});
runConformance({
  ...connection,
  entity: list,
  actions: {
    share: { input: async () => ({ username: (await secondAccount()).name }) },
    complete_missed: { record: () => makeOverdueRepeatingTask(), release: (id) => remove(id) },
  },
  noEmptyState: { colour: { default: "#888888" }, done: "refused" },
  textOrder: "bytes",
});
runConformance({ ...connection, entity: totals, offers: { create: false } });   // computed: reads only
```

```ts
runConformance({ ...connection, entity: step, offers: { batch: { create: false, delete: false } } });   // update in _batch only
```

**`offers.delete: false`** is for records that are never deleted. A delete must be a `403` that leaves the record, also in `_batch`; every record must say `can.delete: false`; an action must not remove one. The delete checks that expect a `204` are skipped. **What the suite makes stays**, so use a new account for each run; the read, filter, sort and paging checks run first, over the seed alone.

**`offers.create: false`** is for a computed entity or a single record. The suite seeds and writes nothing: it reads the records the account holds (at most 5,000; it refuses to start on none), builds each filter and sort from their values, and takes the runtime's answer over all of them. A check those values cannot decide (no record with an accent, no empty number) is skipped with that reason, so give it an account with varied data. Checks that would write are skipped. It sends one `POST` with a value no server can store, which must be a `403` or `405`. With `refusals`, it also sends the writes that the server must refuse, to the records you name. `parent`, `unique`, `noEmptyState`, `today`, `values` and `actions.record` are rejected, since nothing would use them.

**`viaSort`** checks a sort that goes through a reference (card 116): `{ via, field }`, where `via` is the reference field the suite fills (the one `parent` points at) and `field` a field of the record it points to. The suite checks the server accepts the sort and orders it as the runtime does — the suite seeds one parent and every row points at it, so every row's key reads the parent's value and the order check is the tie check — and refuses a `via` that is not a field, not a reference, or a field the target does not have. It needs `parent`; a read-only run skips the order check, since the records it lists may point at records the suite does not hold.

Every expected answer comes from the runtime itself: `evaluateCondition` for a filter and the memory adapter's sort for an order, over the records the suite created, so the suite and the memory adapter cannot disagree. The seed separates the cases a careless server confuses: empty, zero and `false`, upper and lower case, accents, numbers that sort differently as text (`9` and `10`), dates and instants a millisecond or a day either side of the cut, equal sort keys (paging must neither repeat nor skip a record), and tags that differ in case or are part of one another. Two checks follow the runtime's text collation, case and accents ignored and digit runs read as numbers (`sort: text order ignores case and accents`, `sort: text order reads digits as numbers`); a backend whose database orders text by bytes says so with `textOrder`, and one with another collation lists them. The check that a field left out keeps its value does not compare `readOnly` fields, which the server may derive. Text ordering operators (`gt` on text) are not checked, because every collation differs. A check that needs a field type the entity lacks, or a field that accepts too few distinct values, is skipped with that reason.

## See also

- [ARCHITECTURE.md](../ARCHITECTURE.md), section 6 for the design of each kind and section 7 for validation.
- [records-protocol.md](records-protocol.md) for what the server does with records, actions and pages.
- Design: RFC 0007 (record actions, datetimes, compare, cursor paging), RFC 0008 and 0009 (time, tags, batch, checklists, saved filters, `fieldEqFact`), RFC 0010 (read-only fields, quick filter defaults, page notices).
