# @yadad/editor

## 0.34.0

### Minor Changes

- 313c395: A calendar can hold a chosen day and show a month grid on phones (card 110t; RFC 0013 item 19). `chosen` names a `date` param the calendar declares, the way `anchor` does: the calendar marks the day that param holds and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list on a phone, where listing every day is a very long list; `"list"` (the default) is unchanged. A day's accessible name says whether it has entries, and today and the chosen day are announced. Today moves at midnight even with no relative date in the document. A range load's `notice` is drawn beside the over-cap message. Additive: both keys are optional, so documents that validate today still validate and draw the same; no `specVersion` bump.

### Patch Changes

- Updated dependencies [313c395]
  - @yadad/core@0.37.0
  - @yadad/runtime@0.39.0

## 0.33.10

### Patch Changes

- Updated dependencies [3b9a757]
  - @yadad/core@0.36.0
  - @yadad/runtime@0.38.2

## 0.33.9

### Patch Changes

- Updated dependencies [9c427de]
  - @yadad/runtime@0.38.1

## 0.33.8

### Patch Changes

- Updated dependencies [abe7fd8]
  - @yadad/core@0.35.0
  - @yadad/runtime@0.38.0

## 0.33.7

### Patch Changes

- Updated dependencies [dfb34d7]
  - @yadad/core@0.34.0
  - @yadad/runtime@0.37.0

## 0.33.6

### Patch Changes

- Updated dependencies [ade8871]
  - @yadad/runtime@0.36.3

## 0.33.5

### Patch Changes

- Updated dependencies [b1b2f62]
  - @yadad/runtime@0.36.2

## 0.33.4

### Patch Changes

- Updated dependencies [3195050]
  - @yadad/runtime@0.36.1

## 0.33.3

### Patch Changes

- Updated dependencies [ae0077f]
  - @yadad/core@0.33.0
  - @yadad/runtime@0.36.0

## 0.33.2

### Patch Changes

- Updated dependencies
  - @yadad/runtime@0.35.1

## 0.33.1

### Patch Changes

- Updated dependencies [0ad85a2]
  - @yadad/runtime@0.35.0

## 0.33.0

### Minor Changes

- 6150e61: A unit that depends on the record or the viewer (RFC 0013 item 8, core 0.32.0): a number field takes `unitFrom`, exactly one of `{ "field": "<a text or select field>" }` and `{ "fact": "<a select viewer fact>" }`. It is a label only; nothing is converted. A unit that is not known for certain is not shown, typed numbers are not saved under another unit than the one they were typed in, and a sum, average, minimum or maximum over mixed units shows no number.
  
  What changes for existing documents: `stat` and `series` widgets now show a number field's plain `unit` (`min`, `max`, `sum`, `avg`), in the value, the value header and `formatValue`.
  
  For hosts: pass viewer facts through `resolveViewer`, also when they equal the default. `ResolvedViewer.facts` entries now carry `defaulted: true` when the host gave no value (and `label` for a labelled choice), so a test comparing them exactly needs updating. `aggregate` and `aggregateSeries` report `unit` and `mixedUnits` when given `entity`, and give no `value` for mixed units.

### Patch Changes

- Updated dependencies [6150e61]
  - @yadad/core@0.32.0
  - @yadad/runtime@0.34.0

## 0.32.0

### Minor Changes

- a498ba4: `increment` on a number field's form item says how far a stepper button moves, apart from `step` (RFC 0013 item 17; core 0.31.0). It is a number above 0 that is a multiple of the field's `step`, or a `{ "param" }` of a `number` param that is optional or has a default. A number input gets it as the new `increment` prop. It changes the buttons only: what may be typed and saved is unchanged, and a component set that ignores the prop behaves as before.

### Patch Changes

- Updated dependencies [a498ba4]
  - @yadad/core@0.31.0
  - @yadad/runtime@0.33.1

## 0.31.0

### Minor Changes

- 31b9176: Rows under headings: a table view takes `groupBy: { field, orderBy?, dir? }` (RFC 0013 item 5). Additive: documents without it validate and draw as before.
  
  - core: `TableView.groupBy`, `TableGroupBy`, `TABLE_GROUP_FIELD_TYPES`, `TableRowGroup` and `TableProps.groups`.
  - runtime: `groupSort`, `rowGroups` and `RowGroupSpan`; the state grid gains a `groups` axis on grouped tables and `TableStateRender.initialPage`.
  - renderer: headings with "continued" across offset and cursor pages, and `TableRendererProps.initialPage`.
  - editor: group, order and direction in the table editor.
  - testing: the mock table draws `groups`, and the registry contract kit has a check for them.
  
  **What users have to do.** A component set must draw `TableProps.groups` (one `tbody` per group, headed by a `th scope="rowgroup"`, with "(continued)"); one that does not shows the table without headings, and fails the new contract-kit check. A server must accept a sort by any stored field, a reference included. A state-grid `render` function passes `state.render.initialPage` to `TableRenderer`.

### Patch Changes

- Updated dependencies [31b9176]
  - @yadad/core@0.30.0
  - @yadad/runtime@0.33.0

## 0.30.0

### Minor Changes

- a867a54: A form for one known record (RFC 0013 item 4, core 0.29.0): `record: { "param": "<id>" }` on a form view names a reference param over the form's entity. `FormRenderer` and dashboards read it with `findOne`, save only changed fields under its version, and show loading, missing, refused and offline states. Typed input stays with its record. While an optional param is unset the form creates.
  
  Also changed: a form that edits a record (also one opened by `editForm`) now shows a field the server withholds (`can.fields`) as not editable and never sends it, and offers no Save for a record with `can.update: false`.
  
  New: editor `setFormRecord` and a "Edit one record" panel; testing source state `"not-found"` and check `record-not-found`. A host that switches over every `SourceState` or `StateCheck` has one more case in each.

### Patch Changes

- Updated dependencies [a867a54]
  - @yadad/core@0.29.0
  - @yadad/runtime@0.32.0

## 0.29.0

### Minor Changes

- 91cd838: Number formats (RFC 0013 item 7). A number field may say how it is written: `"format": { "decimals": 0-6 }` or `"format": { "duration": "seconds" }` (`mm:ss`, `h:mm:ss`; needs `min` of 0 or more, a whole-number `step` and no `unit`). From core 0.28.0. The stored number does not change, and documents without the key behave as before.
  
  - core: `NumberField.format` (`NumberFieldFormat`), optional `text` and `onText` for a number `Input` (`NumberInputExtras`), `text` for its `Display` (`NumberDisplayExtras`) and `formatValue` on `SeriesWidgetProps`.
  - runtime: `formatNumberValue`, `numberInputText`, `parseNumberText`, `formatMeasureValue`; `validateRecord` says a duration's limits as times.
  - renderer: formatted numbers everywhere they are shown or typed, read in `formatting.locale`. Text that cannot be read stays in the box and the draft and blocks the save.
  - editor: the entity editor offers and keeps `format`.
  - testing: the mock registry draws `text` and a text box for `onText`.
  
  Component sets: draw `text` in the number `Display`; when `onText` is given, draw the number `Input` as a plain text box. A set that does not still works, showing the stored number.

### Patch Changes

- Updated dependencies [91cd838]
  - @yadad/core@0.28.0
  - @yadad/runtime@0.31.0

## 0.28.0

### Minor Changes

- 12fe54c: Start a new record from the last one (RFC 0013 item 3).
  
  - A form view takes `startFrom: { view, fields }`: a new record copies those fields from the first record of a table view. What the person typed always wins, and after a save the next record starts from the one just saved. `FormRenderer` needs the table view in its `documents` prop.
  - An action's input field takes `default`, a fixed or relative value the dialog opens with.
  - With `startFrom`, a second submit within 500 ms with nothing changed between is ignored, and focus returns to the pressed button after the save.
  - `FormViewEditor` takes `tables` and edits both keys (`setStartFrom`); taking a field off a form also takes it out of `startFrom`.
  - New in `@yadad/runtime`: `copiedValues` and `actionInputDefaults`.

### Patch Changes

- Updated dependencies [12fe54c]
  - @yadad/core@0.27.0
  - @yadad/runtime@0.30.0

## 0.27.0

### Minor Changes

- 91542c8: Checklist rows can be moved up and down (RFC 0013 item 6). No `specVersion` bump; documents without `movable` draw as before.
  
  - **Document:** `"movable": true` on a form section's `subRecords`, from core 0.26.0. It needs an `orderField` that is not `readOnly` and accepts every whole number from 1 (no `max`, a `min` of 1 or less, no step that skips one).
  - **Backends:** a move is one `POST {entity}/_batch` with `update: [{ id, values, baseVersion }]`, answered with `updated`. All or nothing; every `baseVersion` is compared with the records as they were before the batch. See "Batch" in the records protocol. A server without it is told apart from one that saved, and the person reads that the move was not saved.
  - **API:** core `BatchOperations.update`, `BatchResult.updated`, `SubRecordSection.movable`, `takesRowPositions`; runtime `planRowMove`, `submitMove`. The memory, key-value and HTTP adapters implement `update`. A custom `DataAdapter` that offers moving must too.
  - **Conformance suite (`@yadad/testing/protocol`):** new `batch:` checks for `update`. A backend without it now fails them: say so with `offers: { batch: { update: false } }`. A backend that only updates in `_batch` says `offers: { batch: { create: false, delete: false } }`, and is checked to refuse the others with a `403`.

### Patch Changes

- Updated dependencies [91542c8]
  - @yadad/core@0.26.0
  - @yadad/runtime@0.29.0

## 0.26.0

### Minor Changes

- b0a1c9c: Starting values for a new record (RFC 0013 item 3). A form view may say `initial`: fixed values, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`, for fields on the form or not (core introduces the key in this version). `FormRenderer` opens a new record with them, treats them as untouched until the person changes a field, and takes a new `now` prop. When a param that starts a hidden field changes, typed input is set aside under the old value; a custom `DraftStore` then receives a record id of the form `new:[...]`. The form editor edits starting values, and the state grid's `fill` axis gains `started`.

### Patch Changes

- Updated dependencies [b0a1c9c]
- Updated dependencies [b0a1c9c]
  - @yadad/runtime@0.28.0
  - @yadad/core@0.25.0

## 0.25.1

### Patch Changes

- Updated dependencies [94c42d4]
  - @yadad/runtime@0.27.1

## 0.25.0

### Minor Changes

- 4018bf1: Calendar-tied dates, a table's empty text, network errors and three fixes (RFC 0013 items 9, 10 and 13; `specVersion` stays 10).
  
  - **`{ "startOf": "day" | "week" | "month" | "year", "offset"?: n }`** is a comparison value on `date` and `datetime` fields: the first day of that period in the viewer's zone, weeks from Monday; on a `datetime` field the first instant of that day. It is resolved before the adapter. `resolveRelativeDates` and `resolveFilter` take a `{ entity, timeZone }` context for it, and `calendarQuery`, `boardQuery`, `aggregate` and `aggregateSeries` take `entity` and `timeZone` options; without the entity such a filter matches nothing.
  - **Rollover.** Relative values, `{ "daysFromToday" }` and `{ "hoursFromNow" }` too, are now resolved again at the viewer's next midnight and when a hidden page is shown again, and a view reads again when a value changed. A host that passes `now` still owns the clock.
  - **`TableView.emptyText`**: what a table says instead of "No records yet." when it has no records for its own filter. The table editor offers it, and the condition builder offers "start of a period".
  - **Network errors.** `createHttpAdapter` throws a `NetworkError` (`AdapterError` with the new code `network`) when a request gets no answer. **A host that switches over every `AdapterErrorCode` or `ErrorCode` must add the case.** An aborted request is passed on as it was. A failed write no longer reads as "did not work": the view says it may have been saved. Failed table, figure and checklist reads offer "Retry", as calendars and boards already do.
  - The validator warns about a `pageSize` above 500, which a records-protocol server cannot answer.

### Patch Changes

- Updated dependencies [4018bf1]
  - @yadad/core@0.24.0
  - @yadad/runtime@0.27.0

## 0.24.1

### Patch Changes

- Updated dependencies [03103fb]
  - @yadad/runtime@0.26.1

## 0.24.0

### Minor Changes

- 99bb2a1: A row, calendar entry or board card can open any view (RFC 0013 item 2). No `specVersion` bump; documents that validate today still validate and draw the same.
  
  - **Documents (core 0.23.0):** `rowAction.bind` may be `{ field, param }`, which fills the target view's params; `rowAction.label` (1 to 40 characters) is the control's fixed text. `validateDocuments` checks the target, its params and their types.
  - **Renderers:** pass `onOpen={({ view, params }) => …}` to `TableRenderer`, `CalendarRenderer`, `BoardRenderer` or `DashboardRenderer` and show that view. Without it those rows are plain.
  - **TypeScript:** `RowAction["bind"]` is now `readonly RowBinding[] | readonly RowParamBinding[]`. Code that reads `bind[].to` must narrow with `isRowParamBinding` first.
  - **Component sets:** draw `ButtonProps.text` (with `label` as the accessible name), use `openLabel` as the open control's name on entries and cards, and draw no open control where `openable` is `false`. Until then a labelled button shows the full `label`, and a card with nothing to open has a button that does nothing.
  - **Testing:** `checkViewStates` passes `context.onOpen`; hand it to your renderer's `onOpen` for views with `param` bindings. New check: `open-target`.
  - **Editor:** the row action panel edits both kinds and the button text; pass `context.views` so it can open any view. Re-setting a row action now keeps its `visibleWhen`.

### Patch Changes

- Updated dependencies [99bb2a1]
  - @yadad/core@0.23.0
  - @yadad/runtime@0.26.0

## 0.23.0

### Minor Changes

- 14f6420: Each view editor has a Params section, the condition builder and quick filter defaults offer the params that fit a field, a calendar picks the param it opens on, and editing never drops a param. New: `setViewParams` and `setCalendarAnchor`.

### Patch Changes

- Updated dependencies [331f64f]
- Updated dependencies [5b5cff5]
  - @yadad/runtime@0.25.0
  - @yadad/core@0.22.1

## 0.22.4

### Patch Changes

- Updated dependencies [4938c59]
  - @yadad/core@0.22.0
  - @yadad/runtime@0.24.0

## 0.22.3

### Patch Changes

- Updated dependencies [f12b0d8]
  - @yadad/runtime@0.23.2

## 0.22.2

### Patch Changes

- Updated dependencies [31b4a2c]
  - @yadad/runtime@0.23.1

## 0.22.1

### Patch Changes

- edc2ae0: A condition on a tags field can be built in the editors: "contains" asks for one tag and "is one of" for a list (both stayed on "Fill in every row" whatever was typed), and a new comparison starts with an operator the field's type offers. Pickers show the id behind a label that two fields share, so the second one can be chosen.

## 0.22.0

### Minor Changes

- 470ef3d: A field can no longer be removed while something still names it: a calendar's or board's done field, saved filters, compare columns, row actions, checklists, the entity's own actions, or another entity's `display` or `colorFrom`. `removeField` takes the other entities as an optional fourth argument for that last case; `EntityFieldsEditor` passes its `entities`. A dashboard over another entity with the same field id no longer blocks a removal.

### Patch Changes

- Updated dependencies [be8b73a]
- Updated dependencies [b69dcee]
  - @yadad/core@0.21.1
  - @yadad/runtime@0.23.0

## 0.21.0

### Minor Changes

- a515f79: The calendar and board editors have an edit form picker and an "Edit control shows when" rule.

### Patch Changes

- Updated dependencies [a1a2093]
- Updated dependencies [893b760]
  - @yadad/core@0.21.0
  - @yadad/runtime@0.22.0

## 0.20.0

### Minor Changes

- d171804: The table editor has an "Edit button shows when" rule (a condition builder, record and viewer facts) once an edit form is picked, and `setEditVisibleWhen` in the view edit helpers. Clearing the edit form also clears the rule.

### Patch Changes

- Updated dependencies [366218b]
- Updated dependencies [74e1a9c]
  - @yadad/core@0.20.0
  - @yadad/runtime@0.21.0

## 0.19.0

### Minor Changes

- 084e7a1: `TableViewEditor` gets a "Row Edit button opens" picker for the table's `editForm` (core 0.19.0), listing the non-batch form views over the same entity; `setTableEditForm` and `tableEditFormTargets` are the headless parts.

### Patch Changes

- Updated dependencies [3875e8a]
- Updated dependencies [4c12c40]
  - @yadad/runtime@0.20.0
  - @yadad/core@0.19.0

## 0.18.6

### Patch Changes

- 252d1f6: The README now shows how to pass `checkStates` to `StatesPreview` (`checkViewStates` from `@yadad/testing/state-checks`, run one at a time) and notes the bundle cost.

## 0.18.5

### Patch Changes

- Updated dependencies [e97af54]
  - @yadad/core@0.18.3
  - @yadad/runtime@0.19.3

## 0.18.4

### Patch Changes

- 4cb93eb: The editors now follow the `view` (or `entity`, `dashboard`, `viewer`) prop after a Save, as their README says. A host that stores the saved document and passes it back, without a `key`, gets a clean editor (Save disabled until the next edit), revisions N+1 then N+2 on two saves in a row, and Undo that still steps back past the Save. A document with another id, or a revision the editor did not produce, starts a new session; the same revision again (a failed save) keeps the edits.

## 0.18.3

### Patch Changes

- 9ecce12: Add the MIT licence: a `LICENSE` file ships in every package and `package.json` now declares `"license": "MIT"`.
- Updated dependencies [9ecce12]
  - @yadad/core@0.18.2
  - @yadad/runtime@0.19.2

## 0.18.2

### Patch Changes

- 1b09bda: Visual docs (card 62b): each package README gained the picture or diagram of what that package does — the five renderers drawn from the showcase over the real component set, the editor mid-reorder with numbered call-outs and a three-frame reorder, the theme's light/dark pair on one document, core's document path and the state grid's axis flow as diagrams, and the state-check run's coverage. READMEs ship in the npm tarball, so the published pages change.
- Updated dependencies [1b09bda]
  - @yadad/core@0.18.1
  - @yadad/runtime@0.19.1

## 0.18.1

### Patch Changes

- 071d1b8: UI-polish audit (card 62a): disambiguate colliding palette labels by view id (React duplicate-key crash when two views share a title); replace the dashboard layout grid with an honest "needs a larger screen" note below 40rem instead of a crushed 12-column canvas; give the reorder grip, the state-kit tiles and the "only new and changed" checkbox the 44px tap floor under a coarse pointer; wrap the field-row action buttons instead of overflowing the cell.

## 0.18.0

### Minor Changes

- b19a39c: The calendar editor offers the rolling periods and the phone list start.
  
  The mode checkbox list grows from month/week to 1day, 3day and 5day (RFC 0004
  amendment), and a two-option "Phone list starts at" control — "Start of period" or
  "Today" — sets `listStart`. The defaults are unchanged: a calendar left as it was keeps
  month/week and a period-started list, and choosing the default option removes the key
  rather than writing it, so an untouched document saves byte-identically.

## 0.17.6

### Patch Changes

- Updated dependencies [2b914a0]
  - @yadad/runtime@0.19.0

## 0.17.5

### Patch Changes

- fc163eb: RFC 0004 amendment (2026-10-31), core half: `CalendarMode` widens to the rolling family — `"1day"` through `"6day"` alongside `month` and `week`. An n-day period starts at the anchor and covers n consecutive days; prev/next move by n; Today re-anchors. `0day`, `7day`, `10day` and a bare `day` are refused, each with a hint naming the family. `CalendarView.listStart` (`"period" | "today"`, default `"period"`) and `CalendarProps.listStart` arrive validated; the laptop grid ignores it. `weekdays` is now "one per grid column, in column order" — identical for month/week, correct for a rolling period. `isCalendarMode()` guards document values; `CALENDAR_MODES_DEFAULT` is the absent-key default. specVersion stays 10: additive, no migrate() step. The editor and renderer keep compiling with the smallest change (month/week behaviour unchanged); their real N-day work is cards 61b/61c.
- Updated dependencies [fc163eb]
  - @yadad/core@0.18.0
  - @yadad/runtime@0.18.2

## 0.17.4

### Patch Changes

- Updated dependencies [38a8b74]
  - @yadad/core@0.17.1
  - @yadad/runtime@0.18.1

## 0.17.3

### Patch Changes

- Updated dependencies [53eddc2]
  - @yadad/runtime@0.18.0

## 0.17.2

### Patch Changes

- Updated dependencies [5bfb5a5]
  - @yadad/runtime@0.17.0

## 0.17.1

### Patch Changes

- Updated dependencies [0b65de0]
  - @yadad/runtime@0.16.0

## 0.17.0

### Minor Changes

- 8bbb91d: The action editor has a "Name the record with" picker that writes `confirm.subjectField`, and the table editor offers reference columns as quick filters, with a record id typed as the default (a picker over live records is not offered in the editor).

### Patch Changes

- Updated dependencies [3856559]
- Updated dependencies [ff70dc0]
- Updated dependencies [4a7c283]
- Updated dependencies [8501d2a]
- Updated dependencies [9543bfd]
  - @yadad/core@0.17.0
  - @yadad/runtime@0.15.0

## 0.16.1

### Patch Changes

- Updated dependencies [43ddfc9]
- Updated dependencies [967c63a]
  - @yadad/runtime@0.14.1

## 0.16.0

### Minor Changes

- 435df4b: The editors write the RFC 0010 keys. A quick filter row takes a label, a placeholder (text filters only) and a first value of the kind the filter takes. The table editor has "Make column not sortable" per column and "Not sortable (every column)" for the table; a sort that names an unsortable column is refused. The field editor has a "Set by the server (read-only)" toggle. The condition builder offers "Hours from now" for datetime fields with the comparing operators, writing `{ "hoursFromNow": n }`.

### Patch Changes

- Updated dependencies [616b2fb]
- Updated dependencies [ba3a7bd]
- Updated dependencies [857c23d]
- Updated dependencies [dae59e6]
- Updated dependencies [56470ba]
- Updated dependencies [6a95a8d]
- Updated dependencies [547299f]
- Updated dependencies [24212d8]
- Updated dependencies [9c2ebdc]
- Updated dependencies [fad57e0]
- Updated dependencies [59601ab]
- Updated dependencies [1da41e8]
- Updated dependencies [0945183]
- Updated dependencies [939df3b]
- Updated dependencies [4bc846a]
  - @yadad/core@0.16.0
  - @yadad/runtime@0.14.0

## 0.15.2

### Patch Changes

- Updated dependencies [0ff673e]
  - @yadad/runtime@0.13.1

## 0.15.1

### Patch Changes

- Updated dependencies [d4ce13b]
  - @yadad/runtime@0.13.0

## 0.15.0

### Minor Changes

- 9574fa8: Author the RFC 0008 and RFC 0009 contract keys (card 47g).
  
  Editor: `doneField` and `maxEntriesPerDay` rows in the calendar editor; `doneField` and a
  `columnsFrom` switch in the board editor; an `addForm` picker and named-filter rows (`filters`)
  in the table editor; option label + colour rows in the field-options editor; per-item
  `FormItem.label`, `multiline`/`maxLength`, `colorFrom`, the sub-record section builder and the
  `repeat: "batch"` toggle in the form editor; and the `fieldEqFact` leaf (field + declared-fact
  pickers, no free text) in the condition builder.
  
  Core: `TextField.multiline` and `TextField.maxLength` (validated, ceiling
  `TEXT_MAX_LENGTH_CEILING`), the keys the text-field panel writes.

### Patch Changes

- 920dffa: Add the `time` and `tags` field types (RFC 0008 items 14 and 15).
  
  - `time` stores a time of day as `"HH:MM"` — 24-hour, zero-padded, no day and no zone. It compares with eq/neq/gt/gte/lt/lte/in/empty/notEmpty (never `contains`, never a relative date), takes optional `min`/`max` bounds and a `step` in whole minutes, and can be an action input. A `time` field is never a stand-in for `date`: it cannot place a calendar entry, and `due_date` plus `due_time` stay two fields.
  - `tags` stores an array of non-empty strings in the order entered — the only field type whose value is a list. `contains` and `in` match ANY element (wrap in `not` for the negation); it has no ordering, so gt/gte/lt/lte are refused. It cannot be a sort key or a board `groupBy` (a card carries many tags and a column needs one value per card), and it declares no properties beyond label and required — no options, static or from an entity.
  - `recordJsonSchema`: `time` is a string with the `HH:MM` pattern; `tags` is an array of string with `uniqueItems`. `validateRecord` is the step gate and leaves duplicates to the input, so the two deliberate divergences are pinned in the parity table.
  - Editor: both types appear in the new-field type menu with no property panel of their own, and the input/display dispatcher routes them through the registry. The mock registry drives them with a native time box and a comma-separated text box; the real widgets (including the tags chips input) ship with the components repo's card 23a. `tags` is not an action input until that chips widget exists.
- afa08dd: RFC 0008 view/field contract keys (validator side; the renderer follows in its own card).
  
  - `StaticOptions.values` entries may now be `{ value, label?, color? }` as well as plain strings (item 5): `label` defaults to `value`, `color` is a `#RRGGBB` display hint. Stored records, filters and conditions keep using `value`. Helper `optionValue()` returns the stored value of either form.
  - `FormItem.label?` relabels a field in one form view (item 6).
  - `CalendarView.maxEntriesPerDay?` replaces the fixed "+N more" cutoff of 3 (item 7); default is still 3, so no document changes meaning.
  - `ReferenceField.colorFrom?` names a colour-shaped field on the target (item 8); the renderer consumes it later.
  - `TableView.addForm?` names a form view over the same entity the table offers as "Add" (item 4); the set validator checks existence, kind and entity.
  - `BoardView.columnsFrom?: "options" | "records"` opts a reference grouping into target-derived columns (item 10); default `"records"` is today's behaviour.
  
  No `specVersion` bump: every new key is optional and old documents validate and render exactly as before.
- Updated dependencies [d11aad3]
- Updated dependencies [ea7fd75]
- Updated dependencies [8d7ffdb]
- Updated dependencies [920dffa]
- Updated dependencies [5d25641]
- Updated dependencies [9574fa8]
- Updated dependencies [f918c21]
- Updated dependencies [afa08dd]
- Updated dependencies [e038f8b]
  - @yadad/core@0.15.0
  - @yadad/runtime@0.12.0

## 0.14.3

### Patch Changes

- 5765929: The states preview runs the core set validators on the draft: a broken reference — a field a view still names after the entity dropped it, or any cross-document break `npm test` would catch — is named in the status line as soon as the draft changes, instead of surfacing only after the copy-and-test round trip. The host's `checkStates` hook still adds per-state host checks on top.

## 0.14.2

### Patch Changes

- 0832531: One `runEdit` owns what a rejected save does (card 45e): the four view editors (`board`, `calendar`, `form`, `table`) each carried the same nine-line `run` callback, and each `applyAndAnnounce` repeated its apply-and-report half. The rule and the apply step now live in `save-result.ts` — `runEdit`, `editRunner`, `applyEdit` — and the editors bind them. `viewer-panel`'s `run` sets the session only after its conflict check, so it stays its own function (renamed `runViewerEdit` to say so). No behaviour change is intended; if a rejected save announces itself differently anywhere, that is the bug.
- Updated dependencies [78b0d67]
- Updated dependencies [37ff50e]
- Updated dependencies [08db8af]
- Updated dependencies [a13f16d]
- Updated dependencies [43eab04]
  - @yadad/core@0.14.0
  - @yadad/runtime@0.11.0

## 0.14.1

### Patch Changes

- e2ae6de: Ship CHANGELOG.md in every published tarball. The `files` arrays shipped `dist` and `src` only, so a consumer upgrading from the registry could not read the upgrade notes — only `@yadad/components` shipped its changelog.
- Updated dependencies [7345e6c]
- Updated dependencies [e2ae6de]
  - @yadad/runtime@0.10.1
  - @yadad/core@0.13.1

## 0.14.0

### Minor Changes

- 247439a: The dashboard layout editor gained the series widget (RFC 0001 slice 2). The add-widget list offers "Series of <table>" beside the count and the stat, seeded with the first groupable field, the first number field's sum (or a count) and a bar display. The series panel picks the table view, the groupBy field, the bucket (shown only when the groupBy is a date), the display, the sort and the limit, and reuses the stat's measure picker untouched, so a series is edited exactly like a stat; its filter uses the same condition builder. Every choice list is the validator's own enum or its field-type rule, so no pick can leave an invalid widget behind. The patch functions (setSeriesView, setSeriesGroupBy, setSeriesBucket, setSeriesMeasure, setSeriesDisplay, setSeriesSort, setSeriesLimit) mirror the validator's checks one-for-one and refuse with its hints; pointing a series at another entity's table reseeds its groupBy and measure for that entity rather than dropping the required keys. Field-impact reports (the rename and delete refusals) now list a series' filter, groupBy field and measure fields.

### Patch Changes

- Updated dependencies [6a45b28]
- Updated dependencies [d902a53]
- Updated dependencies [7a1e601]
  - @yadad/runtime@0.10.0
  - @yadad/core@0.13.0

## 0.13.0

### Minor Changes

- 66b8cc9: EntityFieldsEditor's "Save fields" now sees a filled Add-field panel.
  Typing an id and label enabled nothing and pressing Save silently
  dropped the draft — the two-step commit (Add field, then Save fields)
  was invisible. A filled, valid draft enables Save fields and adds the
  field before saving; an invalid one keeps Save disabled and shows the
  validator's reason in the panel. Typing still never touches the edit
  session until a press.
- 4dcda96: EntityFieldsEditor and DashboardLayoutEditor take `onChange`, reporting
  the in-progress document after every edit, undo or redo — the same hook
  the view editors already had. A host's live preview and unsaved-JSON
  panel showed only the last saved revision for these two: Remove and
  Undo were invisible until Save. The README now says all editors take
  `onChange`, because all of them do.

### Patch Changes

- 428acbc: StatesPreview: the state-preview frame is now `pointer-events: none`. It
  is a scaled picture of the view, `aria-hidden` and `inert`, but it still
  caught pointer events — a dashboard editor whose preview overlapped the
  grid could not be dragged at all: clicks hit the frame, not the cards.
  Keyboard card move/resize stays pinned by a test the way a consumer's
  Tab-and-arrows session hits it.
- 61069f6: The README now carries the complete `renderState` a host writes for
  `StatesPreview`: the five-kinds switch, entity lookup, one fresh
  `createStateAdapter(state)` under every data-source key the set names
  (dashboards included), and the state seeds — `initialMode`,
  `initialGroupBy`, `initialTab` — with `key={state.id}` so they apply.
  It was discoverable only in the showcase's own states page, and the
  editor may not import the renderer to ship it. Two host facts join it:
  Save bumps `revision`, so keying the editor on the document remounts
  it and resets the undo stack, and `STATES_PREVIEW_DEFAULT_LIMIT` caps
  the preview at twelve states. The sample is compiled and run by a
  showcase test so it cannot drift from the renderers' props.
- 2887aca: FormViewEditor: Enter in a section's title input commits the rename, the
  same as the "Rename section" button. Typing a new title already enabled
  the button and dirtying the session, but Enter did nothing at all — a
  keyboard user pressing it to finish the edit left Save disabled and the
  section unchanged.

## 0.12.2

### Patch Changes

- Updated dependencies [0c1d5ad]
- Updated dependencies [4a1c1bc]
  - @yadad/runtime@0.9.3

## 0.12.1

### Patch Changes

- cc55b2e: README documents authoring the review screen: the entity editor's Actions section (confirm, input fields, visibleWhen, refusal while a view offers the action), the "Offer actions" panel on the table, calendar and board editors, compare on a text column, and the states preview naming the action and paging axes.
- Updated dependencies [cb8579e]
- Updated dependencies [f8bad61]
  - @yadad/core@0.12.1
  - @yadad/runtime@0.9.2

## 0.12.0

### Minor Changes

- 13ecfdf: Action panels on the entity editor now author the dialog: up to five input fields (all types but reference, reusing the field property machinery) and a `visibleWhen` condition built with the shared condition builder over record fields and viewer facts.
- 4ea9d59: datetime fields and compare columns are editable. The fields panel gives a datetime field its `min` and `max` as canonical instants (the native box types a local time, read as UTC; the stored form is accepted verbatim, and anything else the document validator refuses, naming the form). A datetime column can be a quick filter — a from/to range, like `date`. Each table column gains a Compare choice: the previous row, the next row, or another text field of the same entity; an editable column, a non-text column, a comparator that is not another text field, and a column comparing with itself are all refused against the live entity, each naming the real reason.
- 9febbd2: The entity editor gained an Actions section: add, rename, set the confirm (title, message, confirmLabel, tone), reorder, and remove an entity's record actions, each as an undoable JSON Patch. Removal is refused while a view still offers the action, naming the views. New helpers in `@yadad/editor`: `addAction`, `updateAction`, `moveAction`, `removeAction`, `actionReferences`.
- 2761512: Table, board and calendar editors gained an "Offer actions" panel: an ordered pick of the entity's actions (1 to 6, each once) that writes the view's `recordActions`, with move up/down, stop-offering and offer-nothing. An id the entity no longer declares is refused against the live entity, naming the real ones.
- b7b83d0: The states preview names the RFC 0007 axes the grid already varied: one line lists the offered record actions (`action:<id>`, available / withheld) and, for a table, the paging axis (total / cursor-more / cursor-end), the way the viewer-fact line names the facts a view reads.

## 0.11.4

### Patch Changes

- Updated dependencies [d67034d]
- Updated dependencies [48f10a8]
  - @yadad/core@0.12.0
  - @yadad/runtime@0.9.1

## 0.11.3

### Patch Changes

- Updated dependencies [c11cfb5]
- Updated dependencies [407bc6c]
- Updated dependencies [317cde1]
- Updated dependencies [dbc6ded]
- Updated dependencies [0b2e595]
- Updated dependencies [6babd0d]
- Updated dependencies [bc971b7]
- Updated dependencies [7ca1105]
- Updated dependencies [878bfa3]
  - @yadad/runtime@0.9.0

## 0.11.2

### Patch Changes

- d13f4cb: The editor knows the `datetime` field type (label, condition operators; a plain text box stands in for the input while a registry has no `fields.datetime`).
- Updated dependencies [d13f4cb]
- Updated dependencies [d13f4cb]
  - @yadad/core@0.11.0
  - @yadad/runtime@0.8.3

## 0.11.1

### Patch Changes

- 0f0279e: The table view editor's columns table scrolls sideways inside its own region on narrow screens, so the Actions column is reachable without scrolling the page. The region takes focus, so arrow keys scroll it.
- 869cd83: The README describes the current exports: boards, viewer facts and the state grid, with examples that type-check.
- Updated dependencies [869cd83]
- Updated dependencies [869cd83]
  - @yadad/core@0.10.1
  - @yadad/runtime@0.8.2

## 0.11.0

### Minor Changes

- 94af1e2: Edit viewer facts and viewer conditions (RFC 0006).
  
  - New `ViewerPanel` declares the facts of a `viewer` document: add, remove, reorder and relabel facts, edit a select fact's values and each default. Given `documents`, removing a fact or value that a condition still reads is refused and the places that read it are listed. Patch helpers are exported (`addViewerFact`, `removeViewerFactValue`, `viewerEditConflicts`, ...), plus `blankViewer`.
  - The condition builder takes `viewer` and `sources`, and offers a "The viewer" source next to the record field. `FormViewEditor`, `TableViewEditor`, `CalendarViewEditor`, `BoardViewEditor` and `DashboardLayoutEditor` take an optional `viewer` prop; with it, columns, row actions, calendars, boards, dashboard tabs and widgets get `visibleWhen` / `editableWhen` controls (`ViewerRule`), and form items can read a viewer fact. Turning editing off also drops `editableWhen`.
  - `StatesPreview` matches saved and edited states by the axis values they share, so adding a condition no longer marks every state New and lists all the old ones as gone, and it names the viewer facts a view reads.
  
  `ConditionBuilder`'s `entity` prop is now optional (omit it where there is no record). `describeCondition` takes an optional third argument to label viewer facts.

## 0.10.1

### Patch Changes

- Updated dependencies [3d50d86]
  - @yadad/runtime@0.8.1

## 0.10.0

### Minor Changes

- b22a2a3: Add `StatesPreview`, which a host puts next to a view editor to see every state of the document being edited. It marks the states that are new or look different from the saved revision, and shows the host's check problems per state (through `checkStates`, since the editor cannot import the testing package). The form, table, calendar and board editors take a new optional `onChange` that reports the document after each edit, undo or redo.

## 0.9.1

### Patch Changes

- Updated dependencies [7aedd18]
  - @yadad/runtime@0.8.0

## 0.9.0

### Minor Changes

- 0f1de59: Add `BoardViewEditor` for `board` views, in the style of the calendar editor. It edits the title, the title field, whether dragging a card moves it, the card order within a column, a fixed filter (through the shared condition builder), the `groupBy` list (only select, reference and optional boolean fields are offered, one to `BOARD_GROUP_BY_MAX`, the first is the default), up to `BOARD_CARD_FIELDS_MAX` card fields, and the `rowAction` (shared with the table editor's row-action targets). Groupings and card fields can be dragged by a grip or moved with the arrow keys or Move buttons; each change is one validated, undoable patch and the new position is announced. Also adds the board patch helpers in `views.ts` (`addBoardGroupBy`, `setBoardTitleField`, `moveBoardCardField` and so on), `blankBoard`, and offers board views as embeddable widgets in `DashboardLayoutEditor`'s palette.

### Patch Changes

- 6dde494: The board panel now announces "Board settings applied." when Apply settings is pressed, instead of leaving the previous message in the live region.
- 6a83b20: Keep up with the new `viewerIn` condition op (RFC 0006, not implemented yet in these packages). `evaluateCondition` returns false for a `viewerIn` leaf (the answer for no viewer), `viewStates` ignores one, and the editor describes one in words and treats it as not editable in the condition builder. Viewer semantics arrive in later releases.
- Updated dependencies [91a2d86]
- Updated dependencies [9ff56b5]
- Updated dependencies [b6a63f6]
- Updated dependencies [6a83b20]
- Updated dependencies [6a83b20]
  - @yadad/runtime@0.7.0
  - @yadad/core@0.10.0

## 0.8.2

### Patch Changes

- Updated dependencies [8ff4e7d]
  - @yadad/runtime@0.6.2

## 0.8.1

### Patch Changes

- Updated dependencies [b7012ca]
  - @yadad/core@0.9.0
  - @yadad/runtime@0.6.1

## 0.8.0

### Minor Changes

- 343507e: Add `CalendarViewEditor` for `calendar` views, in the style of the table and form editors. It edits the title, date/title/colour fields, week start, whether dragging an entry moves it, the sort within a day and a fixed filter (through the shared condition builder), up to `CALENDAR_DETAIL_FIELDS_MAX` detail fields (draggable by a grip or moved with the arrow keys, each move one undoable patch), the `modes` a viewer can switch between and their default, and the `rowAction` (shared with the table editor's row-action targets). The showcase's bookings calendar now goes through the normal view/edit flow (the demo entity and views are folded into its documents) instead of a hardcoded section, so it is reachable from the standard "Edit" toolbar and `DashboardLayoutEditor`'s palette offers calendars as embeddable widgets.

## 0.7.3

### Patch Changes

- Updated dependencies [0f5e074]
  - @yadad/runtime@0.6.0

## 0.7.2

### Patch Changes

- Updated dependencies [524f917]
  - @yadad/core@0.8.0
  - @yadad/runtime@0.5.2

## 0.7.1

### Patch Changes

- Updated dependencies [0d0c2d0]
  - @yadad/core@0.7.0
  - @yadad/runtime@0.5.1

## 0.7.0

### Minor Changes

- 6ec0fed: The entity fields editor can add a reference field (pick the target entity and an optional display field; pass `entities` for pickers). The condition builder offers is, is not, is empty and is filled in for references; they are not offered as quick filters or sort keys.
- 64fcdd7: `TableViewEditor` can set and clear a table's row action (RFC 0003): pick another table view, one field here and a same-typed field of the target. It takes an optional `context` prop (`{ tables, entities }`); without it the section is hidden. `setRowAction()` and `rowActionTargets()` are exported; the patch is checked with the document validator, so unknown targets, type mismatches, cycles and over-deep chains are refused with its message and hint.
- ed001aa: The dashboard layout editor can add a stat widget, change its measure (op, field, and a second field to multiply by for sum and avg), and edit its filter with the condition builder. New `setStatMeasure()` and `measureFor()` helpers; `fieldReferences()` reports stat measures and filters.

### Patch Changes

- Updated dependencies [6ec0fed]
- Updated dependencies [6ec0fed]
- Updated dependencies [7b3c167]
- Updated dependencies [d2cad00]
- Updated dependencies [696677d]
- Updated dependencies [de5d2d3]
- Updated dependencies [2d1368b]
  - @yadad/core@0.6.0
  - @yadad/runtime@0.5.0

## 0.6.0

### Minor Changes

- e21c2e7: The condition builder offers "a fixed date" or "today plus or minus days" for date comparisons, and the table editor can turn number and date columns into quick filters.

### Patch Changes

- 7bcc624: Grid item ids are unique per tab, not per dashboard: switching tabs no longer carries a form's typed input into another tab's widget that shares the item id, and the layout editor's open count filter stays on its own tab.
- Updated dependencies [0ccfcd9]
- Updated dependencies [e21c2e7]
- Updated dependencies [e21c2e7]
  - @yadad/runtime@0.4.0
  - @yadad/core@0.5.0

## 0.5.1

### Patch Changes

- 76d71b1: Fix two condition builder bugs:
  
  - Apply stays disabled until every condition row is complete, and the builder says so. Before, an unfinished row (for example a comparison with no value yet) was dropped silently when applying.
  - Changing a row's field now resets its operator to "is" when the new field's type does not offer it (for example "is one of" carried onto a number field), instead of leaving a row that could never be applied.

## 0.5.0

### Minor Changes

- ec78c02: Add `ConditionBuilder` and condition helpers for form, table, and layout editors:
  
  - `conditions.ts`: `ConditionDraft` (flat canonical form), `toCondition`, `draftFromCondition` (non-canonical/deep conditions round-trip as-is), `summaryCondition`
  - `condition-builder.tsx`: comparison rows with field/op/value derived from entity field types, all/any combining, negation, add/remove, draft validation
  - `views.ts`: `setFormItemCondition` (requiredWhen + visibleWhen + clearWhenHidden), `setTableFilter`, `setCountWidgetFilter`
  - `FormViewEditor`: per-item required/visible rules editable in place; deep conditions render read-only with a Replace button (wholesale replace only, no half-edits)
  - `TableViewEditor`: "rows always match" filter editable via the builder
  - `DashboardLayoutEditor`: count-widget filter per widget, isolated from the counted table's own filter

## 0.4.0

### Minor Changes

- 805e8f5: Drag-to-reorder in the view editors: field rows and section legends in `form-view-editor` and column headers in `table-view-editor` can be reordered by pointer drag (mouse and touch) or by focusing a drag grip and using the arrow keys. A drop indicator shows the landing row while dragging, applied moves are announced in the editor's live status line, and a drop onto a row's current position is a no-op that leaves the undo stack untouched.
  
  Also exported for custom editors: the `useReorder` hook with its `ReorderGrip` and `DropIndicator`, the shared pointer-drag math (`nearestSpan`, `insertIndex`, `flatIndex`), and the single-patch move primitives `moveFieldTo`, `moveSectionTo`, and `moveColumnTo`.

## 0.3.2

### Patch Changes

- Updated dependencies [3b26d75]
  - @yadad/core@0.4.0
  - @yadad/runtime@0.3.3

## 0.3.1

### Patch Changes

- 12bb9fa: Each package now ships a short README describing what it is and linking to the repo README and ARCHITECTURE.md, so the published packages say what they are without opening the repo.
- Updated dependencies [12bb9fa]
  - @yadad/core@0.3.1
  - @yadad/runtime@0.3.2

## 0.3.0

### Minor Changes

- 4bb09dc: Breaking: table views use `quickFilters` (type `QuickFilter`) instead of `filters`; rename the key in existing documents. Validation results now carry `warnings` (code `empty`) for valid but empty documents, which the editors show; condition errors name the key each op takes and show its exact shape.

### Patch Changes

- Updated dependencies [4bb09dc]
  - @yadad/core@0.3.0
  - @yadad/runtime@0.3.1

## 0.2.0

### Minor Changes

- fcce1fc: Build a whole app in the editor: `FormViewEditor` and `TableViewEditor` lay out forms and set up tables; `DashboardLayoutEditor` takes `views` to add widgets, removes widgets and manages tabs; patch helpers for all of these plus `blankEntity`, `blankForm`, `blankTable`, `blankDashboard` and `idFromTitle`.

## 0.1.3

### Patch Changes

- Updated dependencies [c3da156]
  - @yadad/runtime@0.3.0

## 0.1.2

### Patch Changes

- Updated dependencies [8585146]
  - @yadad/runtime@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [01ed46c]
- Updated dependencies [7ed972d]
- Updated dependencies [7ed972d]
  - @yadad/core@0.2.0
  - @yadad/runtime@0.2.0

## 0.1.0

### Minor Changes

- a572431: Add `applyPatch` (JSON Patch) to runtime, and the first editor: patch-based edit sessions with undo and redo, dashboard layout and field edit helpers, `DashboardLayoutEditor` and `EntityFieldsEditor`.

### Patch Changes

- Updated dependencies [2535b59]
- Updated dependencies [9b53d91]
- Updated dependencies [3e64a96]
- Updated dependencies [804f491]
- Updated dependencies [a572431]
- Updated dependencies [dc3605f]
- Updated dependencies [7017f82]
- Updated dependencies [8f6a1b0]
- Updated dependencies [dbd1cd9]
  - @yadad/core@0.1.0
  - @yadad/runtime@0.1.0
