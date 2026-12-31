# @yadad/core

## 0.37.0

### Minor Changes

- 313c395: A calendar can hold a chosen day and show a month grid on phones (card 110t; RFC 0013 item 19). `chosen` names a `date` param the calendar declares, the way `anchor` does: the calendar marks the day that param holds and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list on a phone, where listing every day is a very long list; `"list"` (the default) is unchanged. A day's accessible name says whether it has entries, and today and the chosen day are announced. Today moves at midnight even with no relative date in the document. A range load's `notice` is drawn beside the over-cap message. Additive: both keys are optional, so documents that validate today still validate and draw the same; no `specVersion` bump.

## 0.36.0

### Minor Changes

- 3b9a757: A board view can carry `emptyText` (card 113; RFC 0013 item 18): what the board says when it has no cards for its own filter, in place of "No cards yet." — fixed text of 1 to 200 characters, the same limit and shape as a table's `emptyText` (RFC 0013 item 10). The validator checks it like the table's: non-empty text, at most 200 characters. Additive: no `specVersion` bump; older documents stay valid.

## 0.35.0

### Minor Changes

- abe7fd8: A table view can offer a row delete (card 119): `delete` (optional) gives every row a Delete button that asks first in a dialog and then removes the record through the protocol's DELETE, sending the row's loaded version as `baseVersion`, so a record changed elsewhere is a conflict the table shows instead of deleting over it. A row the server withholds (`can.delete: false`) has no button; a refused delete shows the refusal and reads the records again, never a silent success. `confirm` gives the dialog the shape an action's confirm has (subject line included); without it the dialog uses built-in words and a danger tone.

## 0.34.0

### Minor Changes

- dfb34d7: A sort key may go through a reference field (card 116; core 0.34.0). A table's `sort` key `{ "field", "via", "dir" }` orders rows by `field` on the record the reference points to, so a table over a reference can sort by a field of the record it references — a set list ordered by its exercise's position, say. `via` names a reference field of the row's entity; `field` a declared, plain field of the record it points to (no chaining, no `tags`, the reserved id is not a field). A row whose reference is empty or dangling reads the value as empty and sorts last in both directions. Calendar and board sort keys take `via` the same way. The runtime resolves the key through a `ReferenceSortResolver` (`viaSortResolver` builds one from an entity map; the memory and key-value adapters take one via `AdapterOptions.entities`), and the conformance suite checks a server with its `viaSort` option. Additive: no `specVersion` bump; older documents stay valid.

## 0.33.0

### Minor Changes

- ae0077f: A filter can compare the record's own id with the reserved field "id": `{ "op": "eq", "field": "id", "value": "<the record id>" }` selects that one record. It is legal only while the entity declares no field of that name — a declared "id" field always wins, the same rule row-action bindings follow. The validator now allows the reserved "id" in filter positions (a table's filter and its saved filters, a calendar's or board's filter, a dashboard widget's filter) and nowhere else; the runtime injects the record's id when a filter reads it; and the renderer's setup check accepts it there too, so an id-filtered view renders instead of showing a setup error. An id that matches no record leaves the view empty, never an error.

## 0.32.0

### Minor Changes

- 6150e61: A unit that depends on the record or the viewer (RFC 0013 item 8, core 0.32.0): a number field takes `unitFrom`, exactly one of `{ "field": "<a text or select field>" }` and `{ "fact": "<a select viewer fact>" }`. It is a label only; nothing is converted. A unit that is not known for certain is not shown, typed numbers are not saved under another unit than the one they were typed in, and a sum, average, minimum or maximum over mixed units shows no number.
  
  What changes for existing documents: `stat` and `series` widgets now show a number field's plain `unit` (`min`, `max`, `sum`, `avg`), in the value, the value header and `formatValue`.
  
  For hosts: pass viewer facts through `resolveViewer`, also when they equal the default. `ResolvedViewer.facts` entries now carry `defaulted: true` when the host gave no value (and `label` for a labelled choice), so a test comparing them exactly needs updating. `aggregate` and `aggregateSeries` report `unit` and `mixedUnits` when given `entity`, and give no `value` for mixed units.

## 0.31.0

### Minor Changes

- a498ba4: `increment` on a number field's form item says how far a stepper button moves, apart from `step` (RFC 0013 item 17; core 0.31.0). It is a number above 0 that is a multiple of the field's `step`, or a `{ "param" }` of a `number` param that is optional or has a default. A number input gets it as the new `increment` prop. It changes the buttons only: what may be typed and saved is unchanged, and a component set that ignores the prop behaves as before.

## 0.30.0

### Minor Changes

- 31b9176: Rows under headings: a table view takes `groupBy: { field, orderBy?, dir? }` (RFC 0013 item 5). Additive: documents without it validate and draw as before.
  
  - core: `TableView.groupBy`, `TableGroupBy`, `TABLE_GROUP_FIELD_TYPES`, `TableRowGroup` and `TableProps.groups`.
  - runtime: `groupSort`, `rowGroups` and `RowGroupSpan`; the state grid gains a `groups` axis on grouped tables and `TableStateRender.initialPage`.
  - renderer: headings with "continued" across offset and cursor pages, and `TableRendererProps.initialPage`.
  - editor: group, order and direction in the table editor.
  - testing: the mock table draws `groups`, and the registry contract kit has a check for them.
  
  **What users have to do.** A component set must draw `TableProps.groups` (one `tbody` per group, headed by a `th scope="rowgroup"`, with "(continued)"); one that does not shows the table without headings, and fails the new contract-kit check. A server must accept a sort by any stored field, a reference included. A state-grid `render` function passes `state.render.initialPage` to `TableRenderer`.

## 0.29.0

### Minor Changes

- a867a54: A form for one known record (RFC 0013 item 4, core 0.29.0): `record: { "param": "<id>" }` on a form view names a reference param over the form's entity. `FormRenderer` and dashboards read it with `findOne`, save only changed fields under its version, and show loading, missing, refused and offline states. Typed input stays with its record. While an optional param is unset the form creates.
  
  Also changed: a form that edits a record (also one opened by `editForm`) now shows a field the server withholds (`can.fields`) as not editable and never sends it, and offers no Save for a record with `can.update: false`.
  
  New: editor `setFormRecord` and a "Edit one record" panel; testing source state `"not-found"` and check `record-not-found`. A host that switches over every `SourceState` or `StateCheck` has one more case in each.

## 0.28.0

### Minor Changes

- 91cd838: Number formats (RFC 0013 item 7). A number field may say how it is written: `"format": { "decimals": 0-6 }` or `"format": { "duration": "seconds" }` (`mm:ss`, `h:mm:ss`; needs `min` of 0 or more, a whole-number `step` and no `unit`). From core 0.28.0. The stored number does not change, and documents without the key behave as before.
  
  - core: `NumberField.format` (`NumberFieldFormat`), optional `text` and `onText` for a number `Input` (`NumberInputExtras`), `text` for its `Display` (`NumberDisplayExtras`) and `formatValue` on `SeriesWidgetProps`.
  - runtime: `formatNumberValue`, `numberInputText`, `parseNumberText`, `formatMeasureValue`; `validateRecord` says a duration's limits as times.
  - renderer: formatted numbers everywhere they are shown or typed, read in `formatting.locale`. Text that cannot be read stays in the box and the draft and blocks the save.
  - editor: the entity editor offers and keeps `format`.
  - testing: the mock registry draws `text` and a text box for `onText`.
  
  Component sets: draw `text` in the number `Display`; when `onText` is given, draw the number `Input` as a plain text box. A set that does not still works, showing the stored number.

## 0.27.0

### Minor Changes

- 12fe54c: Start a new record from the last one (RFC 0013 item 3).
  
  - A form view takes `startFrom: { view, fields }`: a new record copies those fields from the first record of a table view. What the person typed always wins, and after a save the next record starts from the one just saved. `FormRenderer` needs the table view in its `documents` prop.
  - An action's input field takes `default`, a fixed or relative value the dialog opens with.
  - With `startFrom`, a second submit within 500 ms with nothing changed between is ignored, and focus returns to the pressed button after the save.
  - `FormViewEditor` takes `tables` and edits both keys (`setStartFrom`); taking a field off a form also takes it out of `startFrom`.
  - New in `@yadad/runtime`: `copiedValues` and `actionInputDefaults`.

## 0.26.0

### Minor Changes

- 91542c8: Checklist rows can be moved up and down (RFC 0013 item 6). No `specVersion` bump; documents without `movable` draw as before.
  
  - **Document:** `"movable": true` on a form section's `subRecords`, from core 0.26.0. It needs an `orderField` that is not `readOnly` and accepts every whole number from 1 (no `max`, a `min` of 1 or less, no step that skips one).
  - **Backends:** a move is one `POST {entity}/_batch` with `update: [{ id, values, baseVersion }]`, answered with `updated`. All or nothing; every `baseVersion` is compared with the records as they were before the batch. See "Batch" in the records protocol. A server without it is told apart from one that saved, and the person reads that the move was not saved.
  - **API:** core `BatchOperations.update`, `BatchResult.updated`, `SubRecordSection.movable`, `takesRowPositions`; runtime `planRowMove`, `submitMove`. The memory, key-value and HTTP adapters implement `update`. A custom `DataAdapter` that offers moving must too.
  - **Conformance suite (`@yadad/testing/protocol`):** new `batch:` checks for `update`. A backend without it now fails them: say so with `offers: { batch: { update: false } }`. A backend that only updates in `_batch` says `offers: { batch: { create: false, delete: false } }`, and is checked to refuse the others with a `403`.

## 0.25.0

### Minor Changes

- b0a1c9c: Starting values for a new record (RFC 0013 item 3). A form view may say `initial`: fixed values, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`, for fields on the form or not (core introduces the key in this version). `FormRenderer` opens a new record with them, treats them as untouched until the person changes a field, and takes a new `now` prop. When a param that starts a hidden field changes, typed input is set aside under the old value; a custom `DraftStore` then receives a record id of the form `new:[...]`. The form editor edits starting values, and the state grid's `fill` axis gains `started`.

## 0.24.0

### Minor Changes

- 4018bf1: Calendar-tied dates, a table's empty text, network errors and three fixes (RFC 0013 items 9, 10 and 13; `specVersion` stays 10).
  
  - **`{ "startOf": "day" | "week" | "month" | "year", "offset"?: n }`** is a comparison value on `date` and `datetime` fields: the first day of that period in the viewer's zone, weeks from Monday; on a `datetime` field the first instant of that day. It is resolved before the adapter. `resolveRelativeDates` and `resolveFilter` take a `{ entity, timeZone }` context for it, and `calendarQuery`, `boardQuery`, `aggregate` and `aggregateSeries` take `entity` and `timeZone` options; without the entity such a filter matches nothing.
  - **Rollover.** Relative values, `{ "daysFromToday" }` and `{ "hoursFromNow" }` too, are now resolved again at the viewer's next midnight and when a hidden page is shown again, and a view reads again when a value changed. A host that passes `now` still owns the clock.
  - **`TableView.emptyText`**: what a table says instead of "No records yet." when it has no records for its own filter. The table editor offers it, and the condition builder offers "start of a period".
  - **Network errors.** `createHttpAdapter` throws a `NetworkError` (`AdapterError` with the new code `network`) when a request gets no answer. **A host that switches over every `AdapterErrorCode` or `ErrorCode` must add the case.** An aborted request is passed on as it was. A failed write no longer reads as "did not work": the view says it may have been saved. Failed table, figure and checklist reads offer "Retry", as calendars and boards already do.
  - The validator warns about a `pageSize` above 500, which a records-protocol server cannot answer.

## 0.23.0

### Minor Changes

- 99bb2a1: A row, calendar entry or board card can open any view (RFC 0013 item 2). No `specVersion` bump; documents that validate today still validate and draw the same.
  
  - **Documents (core 0.23.0):** `rowAction.bind` may be `{ field, param }`, which fills the target view's params; `rowAction.label` (1 to 40 characters) is the control's fixed text. `validateDocuments` checks the target, its params and their types.
  - **Renderers:** pass `onOpen={({ view, params }) => …}` to `TableRenderer`, `CalendarRenderer`, `BoardRenderer` or `DashboardRenderer` and show that view. Without it those rows are plain.
  - **TypeScript:** `RowAction["bind"]` is now `readonly RowBinding[] | readonly RowParamBinding[]`. Code that reads `bind[].to` must narrow with `isRowParamBinding` first.
  - **Component sets:** draw `ButtonProps.text` (with `label` as the accessible name), use `openLabel` as the open control's name on entries and cards, and draw no open control where `openable` is `false`. Until then a labelled button shows the full `label`, and a card with nothing to open has a button that does nothing.
  - **Testing:** `checkViewStates` passes `context.onOpen`; hand it to your renderer's `onOpen` for views with `param` bindings. New check: `open-target`.
  - **Editor:** the row action panel edits both kinds and the button text; pass `context.views` so it can open any view. Re-setting a row action now keeps its `visibleWhen`.

## 0.22.1

### Patch Changes

- 331f64f: An empty tags list counts as empty in conditions and row action bindings, as the records protocol says. The doc comment on a record's `version` now says that a version may repeat when the content returns to exactly what it was.

## 0.22.0

### Minor Changes

- 4938c59: Params (RFC 0013 item 1, contract and runtime half). Every view kind may declare `params` (`text`, `number`, `boolean`, `date`, `datetime`, `reference`; required, with a `default`, or `optional`); a filter, a saved filter or a widget filter may compare with `{ "param": "<id>" }`; a quick filter default and a new calendar `anchor` may read one. The validator checks declarations, types against fields, where an optional param may sit (top of a filter or directly inside `and`), that a `{ "param" }` is refused in every non-filter condition, and that params pass by id between a view and any view it embeds or opens. `describeContract` gains `params`. The runtime exports `resolveParams`, `applyParams`, `resolveFilter`, `applyParamsToQuickFilters`, `calendarAnchor`, `parseParams`, `formatParams`, `NO_PARAMS` and `MATCHES_NOTHING`. A `{ "param" }` that reaches a query unresolved makes that filter match nothing, never more (`aggregate` and `aggregateSeries` reject instead), and `evaluateCondition` never matches it. Renderers do not read params yet (card 110b): until then a view whose filter reads one shows no rows. Additive: no `specVersion` bump, and documents without params validate and resolve as before.

## 0.21.1

### Patch Changes

- be8b73a: A wrong value under `not` on a datetime field is reported once, not twice.

## 0.21.0

### Minor Changes

- a1a2093: Calendars and boards accept `editForm` (a form view over the same entity that is not a batch composer) and `editVisibleWhen`, with the same meaning and checks as on tables. Optional and additive, so `specVersion` stays 10.

## 0.20.0

### Minor Changes

- 366218b: A table with `editForm` can also set `editVisibleWhen`, a condition on the row's values and the viewer (record and `viewerIn` leaves, like a form item's `visibleWhen`): only rows it holds for get the Edit button. Optional and additive, so `specVersion` stays 10. It needs `editForm`, and its fields are checked against the table's entity.

## 0.19.0

### Minor Changes

- 4c12c40: Adds the optional table key `editForm` (card 99, introduced in core 0.19.0): the id of a form view over the same entity, which the renderer opens on a row's record to edit it. The validator checks that it names an existing form view over the table's own entity that is not a batch composer, and its errors list the forms that would do. `rowAction` still opens another table; a `rowAction.edit` key now says to use `editForm`. The change is additive, so `specVersion` stays 10.

## 0.18.3

### Patch Changes

- e97af54: Ships `AGENTS.consumer.md`, a guide for coding agents that build an app on yadad: the order of work, how to learn and validate the contract, what it refuses and the common mistakes.

## 0.18.2

### Patch Changes

- 9ecce12: Add the MIT licence: a `LICENSE` file ships in every package and `package.json` now declares `"license": "MIT"`.

## 0.18.1

### Patch Changes

- 1b09bda: Visual docs (card 62b): each package README gained the picture or diagram of what that package does — the five renderers drawn from the showcase over the real component set, the editor mid-reorder with numbered call-outs and a three-frame reorder, the theme's light/dark pair on one document, core's document path and the state grid's axis flow as diagrams, and the state-check run's coverage. READMEs ship in the npm tarball, so the published pages change.

## 0.18.0

### Minor Changes

- fc163eb: RFC 0004 amendment (2026-10-31), core half: `CalendarMode` widens to the rolling family — `"1day"` through `"6day"` alongside `month` and `week`. An n-day period starts at the anchor and covers n consecutive days; prev/next move by n; Today re-anchors. `0day`, `7day`, `10day` and a bare `day` are refused, each with a hint naming the family. `CalendarView.listStart` (`"period" | "today"`, default `"period"`) and `CalendarProps.listStart` arrive validated; the laptop grid ignores it. `weekdays` is now "one per grid column, in column order" — identical for month/week, correct for a rolling period. `isCalendarMode()` guards document values; `CALENDAR_MODES_DEFAULT` is the absent-key default. specVersion stays 10: additive, no migrate() step. The editor and renderer keep compiling with the smallest change (month/week behaviour unchanged); their real N-day work is cards 61b/61c.

## 0.17.1

### Patch Changes

- 38a8b74: The board's hidden empty no-value column stays reachable. The renderer now passes it as the new optional `BoardProps.hiddenColumns` (editable boards with a non-required grouping field only). A component that honours it lists it in "Move to…" and shows it as a drop target while a card is dragged; one that ignores it behaves as before. `@yadad/testing`'s mock board lists it in "Move to…".

## 0.17.0

### Minor Changes

- 3856559: `ActionConfirm` gains an optional `subjectField`: a field id of the action's entity. The dialog shows that field's display value as a subject line under the message, so a confirmation can name its record without a template. Any field type is allowed, including read-only ones; an unknown field is an `unknown-reference` error.
- ff70dc0: A `reference` field may be a quick filter (RFC 0011 item 3). The control is a picker over the target entity's records, the filter matches the stored id with `eq`, and its `default` is a record id (a non-empty string). `placeholder` stays text-only, and a reference field is still refused as a sort key. Use it for a server-backed choice list that is already an entity, instead of a `select` filled at build time.
- 4a7c283: `specVersion` is now 10. Documents stamped 0 to 9 still validate, and `migrate()` restamps them to 10 with an identity step (the shape of 8 to 9); nothing in a document has to change. The version carries the accepted items of RFC 0011 that later releases add as optional keys. `describeContract` now says what one dashboard grid row (`h`) means on screen: a fixed `--yadad-grid-row-height` (4rem by default), plus the grid gap between rows, and rows size to their content once the grid stacks.

## 0.16.0

### Minor Changes

- 616b2fb: `@yadad/core` exports `COLOR_PALETTE`, the components set's eight option colours as an ordered readonly array of `{ hex, name }` (the colour slot is the index), and `isPaletteColor(hex)`. An option colour (a select field's or a viewer select fact's `color`) outside the palette is now a validation warning that names the eight allowed values, because it paints nothing; it becomes an error in a later specVersion. The calendar's `legend` slot entries gain `color?`, the same `#RRGGBB` the entries of that slot receive. An editable board whose `groupBy` field, or an editable calendar whose `dateField`, is `readOnly` is a validation error, because a move writes that field. `describeContract()` no longer calls select `values` "unique texts"; it describes `{ value, label?, color? }` entries and the palette.
- ba3a7bd: An entity field may declare `"readOnly": true` (only `true` is accepted): the server sets it, such as an id or a created-at. A read-only field is valid in table columns, conditions and bindings, and may also be `required` (stored records carry it), but a form item, an editable column or an inline edit that names it is a validation error saying the field is read-only. `recordJsonSchema(entity, { mode: "write" })` returns the create/update body shape, which leaves read-only fields out of `properties` and `required` so a write that sends one is rejected; the default stored shape is unchanged apart from a `readOnly: true` annotation on those properties. `describeContract()` documents the flag. The runtime does not skip it on create and update yet.
- 56470ba: A list `Page` may carry an optional `notice: { tone: "info" | "warning"; text: string }`, the server's statement about one answer (for example "served without vector search"). It is protocol data, so documents and `specVersion` are unchanged. `docs/records-protocol.md` documents the `notice` key on a list response. The HTTP adapter passes a well-formed `notice` through and drops a malformed one with a console warning.
- 6a95a8d: A table quick filter takes three optional keys: `default`, the filter's initial state (a string for select, text and time fields, a boolean, a string array for tags, or `{ from?, to? }` for number, date and datetime fields); `label`, the control's own label; and `placeholder`, for text filters only. A select default must be one of the options, and range bounds are checked like the same value in a condition. Existing documents are unchanged.
- 24212d8: Add the relative instant `{ "hoursFromNow": N }` (a whole number, negative is the past) as the value of eq, neq, gt, gte, lt and lte on a `datetime` field, for windows such as "the last 24 hours". It is refused on other field types, in `in` and `contains`, and `{ "daysFromToday" }` stays refused on `datetime`. `resolveRelativeDates()` and `evaluateCondition()` resolve it against `now` to the stored `...Z` instant, so adapters and servers receive a concrete instant. `describeContract()` gains `conditions.relativeInstant`. New runtime exports: `instantFromNow()` and `resolveComparisonValue()`.
- 9c2ebdc: `TableRenderer` renders what specVersion 9 declared. A quick filter opens on its `default` (seeded by the runtime's `initialQuickFilters`, never persisted), is labelled `filter.label ?? field.label`, and a text filter passes its `placeholder` to the text input slot; `@yadad/core` adds the optional `placeholder` to the text `Input` props (`TextInputExtras`). A header is plain text, and clicking does nothing, when the view or the column sets `sortable: false`. A `readOnly` field is never an inline input, even on a column marked `editable`.
- 0945183: `specVersion` is now 9. Version 9 is the carrier for the accepted items of RFC 0010; `migrate()` upgrades version-8 documents with an identity step that only changes the stamp, so every existing document stays valid. New documents should say `specVersion: 9`.
- 939df3b: A table view and a table column may declare `"sortable": false` (only `false` is accepted; `true` is an `invalid-value` error, since sorting is the default). The view flag turns sorting off for every column, for a list the server serves in one order; the column flag opts one column out. A declared `sort` that names an unsortable column, or any field on an unsortable view, is a validation error that names the column. `describeContract()` documents both flags. The renderer does not use them yet.

### Patch Changes

- dae59e6: A row action binding may name the reserved field `id` (RFC 0008 item 1), which the validator used to reject. It binds the record's own id to a `text` field, or to a `reference` to the same entity, and is used only when the entity declares no field named `id` (a declared field wins). `@yadad/runtime` adds `bindingValues(record, entity)`, the values a row action's bindings read; the table, calendar and board renderers use it.
- 547299f: `recordJsonSchema` now emits a `text` field's `maxLength`, so a server validating with the published record schema refuses the over-long strings the runtime already refuses.
- fad57e0: The table shows a list page's `notice` in a polite status region above the rows (inside a `layout.Section`, as `<p role="status" data-yadad-page-notice data-tone>`), replaced on every load. The `datetime` input slot gets optional `minLocal` / `maxLocal` (`YYYY-MM-DDTHH:mm`, the field's `min` / `max` in the viewer's zone) beside the stored instants; core's `FieldInputExtras.datetime` is now `DatetimeInputExtras`. The calendar legend already receives each entry's `color`.

## 0.15.0

### Minor Changes

- d11aad3: `specVersion` 8 (D49): an identity `migrate()` step for everything RFC 0008 and RFC 0009 accepted, plus the `time` and `tags` field types. Every item landed optional and additive, so every version 7 document stays valid and `migrate()` only stamps the version.
  
  This commit also completes RFC 0008 item 3, which card 47a's commit left unlanded: `doneField` on `CalendarView` and `BoardView` (the id of a boolean field; the entry/card renders a completion toggle that patches just that field through the adapter's normal save, disabled without `can.update`). The board's `doneField` may not be one of its `groupBy` fields. The contract tables also gain the rows 47a omitted for `addForm`, `maxEntriesPerDay`, `columnsFrom` and `doneField`, so `describeContract()` now reports every key the validator accepts.
  
  Fixtures: a 7→8 before/after pair under `fixtures/migrate/`, a whole-set v8 document exercising the new keys (`fixtures/valid-sets/rfc-0008-9-v8.json`), and a record with a `time` value and a `tags` list (`fixtures/data/record-time-tags.json`).
- ea7fd75: RFC 0008 renderer surfaces (card 47e).
  
  Registry contract (`@yadad/core/registry`):
  
  - `CalendarEntry.done` — the completion toggle a view's `doneField` asks for:
    `checked`, `disabled` (folding editability, `can.fields` and an in-flight
    toggle), and `toggle`. The renderer owns the write; the component owns the
    checkbox.
  - `CalendarDayProps.overflow` — `{ shown, hidden }` when a day exceeds
    `maxEntriesPerDay`. The renderer decides the cap; the component discloses
    the rest behind its own "+N more" affordance. No double-capping.
  - `BoardCardProps.done` — the card twin of `CalendarEntry.done`.
  - `BoardColumn.color` — the grouping option's `#RRGGBB` swatch hint beside
    the label (RFC 0008 item 5); an option without a colour keeps the label
    alone.
  - `BoardColumn.label` / select option labels — options may carry a `label`
    that defaults to the value; columns and displays show the label.
  - `ReferenceDisplayExtras.color` — the target's own colour when the reference
    field declares `colorFrom` (item 8). A hint beside the text, never the
    only signal.
  - `PagerProps` + `Registry.layout.Pager` — the table's paging control as a
    slot (item 6). The renderer owns the cursor/offset policy; the component
    owns Previous/Next chrome.
  - Pruned dead API: `BoardProps.onAdd` and `FieldFrameProps.heading` had no
    renderer implementation sites.
  
  Runtime:
  
  - `resolveReferenceColors` — resolves `colorFrom` for a set of ids the same
    shape as `resolveReferenceLabels` (parallel `findOne`, capped); keeps only
    colour-shaped values (text `#RRGGBB`, or the chosen select option's colour).
  - `boardColumns` carries each option's `label` (defaulting to the value) and
    `color` on the column definition; the board renderer passes both through.
  
  Renderer:
  
  - Calendar and board render a `doneField` toggle per entry/card: one field
    patched through the adapter's normal `update` (not `act`), optimistic
    settled against the saved record, announced, gated by `can.update` and
    `can.fields`.
  - Calendar entries cap at `maxEntriesPerDay` and hand the overflow to the
    day component.
  - Calendar entry and board card labels compose the detail fields as
    "Label: value", so the accessible name says what each detail is.
  - Table pages through the registry's `Pager` slot.
  - Table `addForm` (item 10, table side): an "Add {entity}" control under the
    top-level table opens the named form view inline; a save closes the panel
    and reloads the rows. A broken reference fails loudly in an ErrorSummary.
  
  Testing:
  
  - Mock registry gained `MockPager`, done-checkboxes, day overflow expansion,
    option labels/colours on selects, and entry/card colour attributes.
- 9574fa8: Author the RFC 0008 and RFC 0009 contract keys (card 47g).
  
  Editor: `doneField` and `maxEntriesPerDay` rows in the calendar editor; `doneField` and a
  `columnsFrom` switch in the board editor; an `addForm` picker and named-filter rows (`filters`)
  in the table editor; option label + colour rows in the field-options editor; per-item
  `FormItem.label`, `multiline`/`maxLength`, `colorFrom`, the sub-record section builder and the
  `repeat: "batch"` toggle in the form editor; and the `fieldEqFact` leaf (field + declared-fact
  pickers, no free text) in the condition builder.
  
  Core: `TextField.multiline` and `TextField.maxLength` (validated, ceiling
  `TEXT_MAX_LENGTH_CEILING`), the keys the text-field panel writes.
- afa08dd: RFC 0008 view/field contract keys (validator side; the renderer follows in its own card).
  
  - `StaticOptions.values` entries may now be `{ value, label?, color? }` as well as plain strings (item 5): `label` defaults to `value`, `color` is a `#RRGGBB` display hint. Stored records, filters and conditions keep using `value`. Helper `optionValue()` returns the stored value of either form.
  - `FormItem.label?` relabels a field in one form view (item 6).
  - `CalendarView.maxEntriesPerDay?` replaces the fixed "+N more" cutoff of 3 (item 7); default is still 3, so no document changes meaning.
  - `ReferenceField.colorFrom?` names a colour-shaped field on the target (item 8); the renderer consumes it later.
  - `TableView.addForm?` names a form view over the same entity the table offers as "Add" (item 4); the set validator checks existence, kind and entity.
  - `BoardView.columnsFrom?: "options" | "records"` opts a reference grouping into target-derived columns (item 10); default `"records"` is today's behaviour.
  
  No `specVersion` bump: every new key is optional and old documents validate and render exactly as before.

### Patch Changes

- 8d7ffdb: RFC 0008/0009 evaluation (card 47d). Runtime: `fieldEqFact` evaluates against the record
  (mirrors `viewerIn`'s unknown-fact rule); `tags` conditions — `contains`/`notContains` are
  element membership, `in`/`notIn` match any element; `time` comparisons ride the string
  ordering with a pin that lexicographic `HH:MM` is chronological; `can.fields` narrows
  `canUpdate` per field through `canEditField`/`canMoveColumn`, malformed entries drop the
  whole `can` like malformed `actions`. Board: `columnsFrom` is real — the default
  `"records"` derives columns from the loaded page via `boardRecordColumns` (no target
  fetch), `"options"` keeps the capped target load (RFC 0008 item 10, opt-in per the owner
  decision). Renderer: board/calendar drags and table inline edits honour `can.fields`; a
  tags quick filter chips with any-element semantics; `fields.tsx` gains the `time`/`tags`
  dispatch cases so the registry entries from card 47k actually render.
- 920dffa: Add the `time` and `tags` field types (RFC 0008 items 14 and 15).
  
  - `time` stores a time of day as `"HH:MM"` — 24-hour, zero-padded, no day and no zone. It compares with eq/neq/gt/gte/lt/lte/in/empty/notEmpty (never `contains`, never a relative date), takes optional `min`/`max` bounds and a `step` in whole minutes, and can be an action input. A `time` field is never a stand-in for `date`: it cannot place a calendar entry, and `due_date` plus `due_time` stay two fields.
  - `tags` stores an array of non-empty strings in the order entered — the only field type whose value is a list. `contains` and `in` match ANY element (wrap in `not` for the negation); it has no ordering, so gt/gte/lt/lte are refused. It cannot be a sort key or a board `groupBy` (a card carries many tags and a column needs one value per card), and it declares no properties beyond label and required — no options, static or from an entity.
  - `recordJsonSchema`: `time` is a string with the `HH:MM` pattern; `tags` is an array of string with `uniqueItems`. `validateRecord` is the step gate and leaves duplicates to the input, so the two deliberate divergences are pinned in the parity table.
  - Editor: both types appear in the new-field type menu with no property panel of their own, and the input/display dispatcher routes them through the registry. The mock registry drives them with a native time box and a comma-separated text box; the real widgets (including the tags chips input) ship with the components repo's card 23a. `tags` is not an action input until that chips widget exists.
- 5d25641: RFC 0009 contract (items 1, 3, 4, 5), all additive.
  
  - `fieldEqFact` condition leaf: `{ op: "fieldEqFact", field, fact }` — the record's
    value of `field` equals the viewer's value of a fact declared in the context's
    `viewer` document. A record leaf: legal wherever `eq` is, banned in filter places
    (a filter is a server query and the server cannot resolve the viewer's value).
  - Named saved filters on a table: `filters?: [{ id, name, condition }]`, each
    condition checked by the same `checkCondition` the table's own `filter` uses.
  - `repeat?: "batch"` on a form view: the host renders the field set N times and
    the write path creates N records atomically.
  - Sub-record checklist sections: a form section holds `items` OR `subRecords`
    (`{ entity, via, titleField, doneField, orderField?, addLabel? }`) — a declared
    checklist over a child entity whose `via` reference points back at the form's
    entity. `sectionItems(section)` is the accessor for the now-optional `items`.
  
  `specVersion` stays 7; card 47c lands the 7-to-8 bump with RFC 0008's items.
- e038f8b: RFC 0009 renderer surfaces (items 3, 4, 5) — the three build items, on the contracts 47c landed.
  
  - **Sub-record checklist** (`SubRecordChecklist`, exported): a form section that declares
    `subRecords` renders an inline checklist over the child entity — rows scoped by the `via`
    reference back at the form's entity, ordered by `orderField`, added by an input + Add
    button (Enter works; the new row lands focused in edit mode), titles click-to-edit, the
    `doneField` checkbox, Remove. Rows are ordinary records of the child entity: every write
    goes through the standard adapter verbs under `baseVersion`, and `can.update`/`can.fields`
    decide what is operable. A form for a record that does not exist yet says so instead of
    writing orphans; a misdeclared section states the problem in place.
  - **`repeat: "batch"` composer**: the create form becomes a queued composer — "+ another"
    adds an unsaved row, Remove drops one, the single Add flushes all rows through
    `submitBatchCreate` (runtime, new export): validate every row first, then ONE adapter
    `batch` call — all rows land or none do. Row errors stay on their row (scoped
    `/rows/<i>/…`); drafts never apply to a batch composer.
  - **Named saved filters as chips**: `TableRenderer` gains host-owned `savedFilter` /
    `onSavedFilterChange` props; the view's `filters` render as a chip row (registry Buttons,
    `aria-pressed`) beside the quick filters. The lit chip's condition is ANDed into the base
    filter before the quick filters combine — it rides the adapter query, never post-filtering.
    The renderer stores no chip state.
  - `ButtonProps.pressed` (core, additive): a toggle control's state, so a registry component
    can draw the pressed look and set `aria-pressed`. The mock registry draws it.
  
  Renderer is minor, not patch: `FormRendererProps` gains `parent`/`reloadKey` and
  `TableRendererProps` gains the saved-filter pair (both optional), and `ButtonProps`
  gained `pressed` — implementors of the registry contract see a widened component contract.

## 0.14.0

### Minor Changes

- 78b0d67: New export `defaultTitleField(entity)` in @yadad/core: the single owner of the "an omitted view titleField falls back to the entity's first text field" rule. The validator's calendar/board title checks and both runtime `titleFieldOf` helpers now call it instead of re-encoding the rule — the four copies could drift apart silently, validator against runtime. Behaviour unchanged.
- 08db8af: `SeriesWidgetProps.aggregation` — the chart stops reading English (card 45g). The series widget told its component what the number was only as prose (`measureLabel: "Minimum weight"`), and `/git/yadad-components`' `measureFitsData()` sniffed the label's first word to decide whether the axis may start above the data — so a copy edit or a translation silently changed chart behaviour. The engine already knows (`measure.op`); the renderer now passes it as `aggregation: Measure["op"]` alongside the unchanged `measureLabel`. **Breaking for hand-implementers:** components that build `SeriesWidgetProps` by hand must add the required `aggregation` field; components that only receive it are unaffected. Consumer sets should switch `measureFitsData` to read `aggregation` (yadad-components card 19).

### Patch Changes

- 43eab04: Validator internals, behaviour frozen: the calendar and board field checkers shared a verbatim preamble (find/idsOfType/unknown/typed), a title fallback and a filter/sort/actions tail — three copies of rules that had to be edited together. Now one file-local ViewFieldChecker factory, checkViewTitle and checkViewFilterSortTail, plus entityFieldIds for the seven repeated field-id lists. Same codes, paths, messages and check order, pinned by the untouched document-fixture suites.

## 0.13.1

### Patch Changes

- e2ae6de: Ship CHANGELOG.md in every published tarball. The `files` arrays shipped `dist` and `src` only, so a consumer upgrading from the registry could not read the upgrade notes — only `@yadad/components` shipped its changelog.

## 0.13.0

### Minor Changes

- 7a1e601: series widget, specVersion 7: dashboards can group a table view's records by one field and show a measure per group as a table, bar or line chart (RFC 0001 slice 2). Documents written for version 6 stay valid; migrate() stamps them to 7.

## 0.12.1

### Patch Changes

- cb8579e: README documents the RFC 0007 contract surface: entity actions and view recordActions with a validated example, the datetime field's one stored form, compare columns, optional page totals with the opaque cursor, and the optional `layout.Dialog` and `fields.datetime` registry keys.

## 0.12.0

### Minor Changes

- d67034d: The confirm and input dialog (RFC 0007): pressing an action with `confirm` or `input` opens `layout.Dialog` — the renderer builds the content (the message, the input fields as FieldFrame plus the type's Input, an ErrorSummary, Cancel and Confirm), the component only provides the modal behaviour. Confirm validates with `validateActionInput` before the server sees anything, then calls `act` with Confirm disabled and "Working..." announced. A 400 keeps the dialog open and puts each `/input/<id>` issue on its field; 403/409/404 close it, show the view's ErrorSummary and reload (nothing merged, nothing retried); any other failure keeps it open with the message so the viewer can retry. Cancel and Escape never call `act`, and the modal returns focus to the pressed button. The 35f restriction is gone: every offered action is now pressable. `ButtonProps` gains the optional `tone: "danger"` (the mock renders `data-tone`), so a `danger` confirm reaches the Button.
- 48f10a8: Datetime fields in the viewer's zone (RFC 0007): every renderer takes an optional `formatting?: { locale?, timeZone? }` and passes it down (dashboard pass it to each embedded view). A datetime Display gets `text` from `formatDateTime` plus the stored instant for a `<time dateTime>`; the Input shows the local wall time (`instantToLocal`) and stores the instant back (`localToInstant`, DST-safe: an ambiguous local time is the earlier instant). A registry without `fields.datetime` still shows an `ErrorSummary` naming the key. `@yadad/core` gains the optional `DatetimeDisplayExtras.text`; the mock Display renders `text ?? value`. The quick filter gains a from/to range for `datetime`: the control is a text box, the typed local times convert through `instantRangeBounds` (the `to` end covers its whole minute), read in the viewer's zone.

## 0.11.0

### Minor Changes

- d13f4cb: Review screens, part one (RFC 0007). `specVersion` is now 6; older documents stay valid and `migrate()` only stamps the new version.
  
  What you change when you upgrade:
  
  - `fields.datetime` is a new **optional** registry key, so existing component sets still type-check. A document that uses a `datetime` field with a registry that lacks it shows an error naming the key. `Registry.fields` is now `RegistryFields<N>`.
  - `Page.total` is now **optional** and `Page` gains `next?: string | null`, an opaque cursor. Code that reads `page.total` as a number must handle `undefined`.
  - `Query.page` is now a **union**: `{ offset, limit }` or `{ cursor, limit }`. Code that reads `query.page.offset` must narrow first (`"cursor" in query.page`).
  - `RecordPermissions` gains `actions?: Readonly<Record<string, boolean>>` (action id to allowed; only `false` restricts).
  - `DataAdapter` gains an **optional** `act(entity, id, action, request)` method, with the `ActionRequest` type. Existing adapters need no change.
  
  What is new:
  
  - A `datetime` field type: an instant stored as `YYYY-MM-DDTHH:MM:SS.sssZ` (UTC, milliseconds, `Z`), with `min` and `max`. It cannot be a calendar `dateField` or a board `groupBy`.
  - Entity `actions` (id, label, `confirm`, typed `input`, `visibleWhen`) and view `recordActions` on tables, boards and calendars, with the validator's shape, reference and viewer-fact checks.
  - A table column `compare` (`{ to: "previousRow" | "nextRow" }` or `{ field }`) for text fields.
  - Optional registry types: `layout.Dialog` (`DialogProps`), `RecordActionItem` with `actions` on `TableRow`, `BoardCard` and `CalendarEntry`, `TableProps.actionsLabel`, and `diff` (`DiffSegment`) on the text `Display`.
  - `recordJsonSchema` emits `format: "date-time"` and a canonical pattern for `datetime` fields; `describeContract` lists all of the above.

## 0.10.1

### Patch Changes

- 869cd83: The README describes the current exports: boards, viewer facts and the state grid, with examples that type-check.

## 0.10.0

### Minor Changes

- 9ff56b5: Align the board registry types with RFC 0005. Registry implementers of `layout.Board` must change: `BoardColumn` has `id` (stable: `v:<value>`, `empty` or `other`), `count` and `droppable` instead of `value`; `BoardProps.groupedBy` is now `groupField`; `onGroupChange` is now `onGroupBy`; and `onMove` is called with `(recordId, columnId)` where `columnId` is a column `id`, not a raw value. Column order and `cards` are as before.
- 6a83b20: Add viewer facts and per-record permissions to the contract (RFC 0006, slice 1). `SPEC_VERSION` is now 5; `migrate()` stamps older documents and changes nothing else, and documents that use none of the new keys behave as before. New: the `viewer` document kind (`ViewerDocument`, `ViewerFact`, `VIEWER_FACT_TYPES`, `VIEWER_FACTS_MAX`, `VIEWER_FACT_VALUES_MAX`, `ResolvedViewer`, `ViewerFactValue`); the `viewerIn` condition op and the `ViewerCondition` subset; `conditionViewerFacts()`; optional viewer-only `visibleWhen` on table columns, `rowAction`, dashboard tabs and grid items, and `editableWhen` on table columns, calendars and boards; `DataRecord.can` (`RecordPermissions`); `describeContract()` gains `viewer` and `conditionPlaces`. A viewer leaf is rejected in any `filter`, and a record leaf in a viewer-only place.
  
  What users must change: code that switches exhaustively on `Condition["op"]`, or reads `condition.field` in a default branch, needs a `viewerIn` case (it has `fact` and `values`, no `field`; `conditionFields()` returns nothing for it). Code that switches on `Document["kind"]` needs a `"viewer"` case; `DOCUMENT_KINDS` and `Document` gain it, and `ViewerDocument` is not a `ViewDocument`. Everything else is additive and optional.

## 0.9.0

### Minor Changes

- b7012ca: Add the `board` view kind (RFC 0005) and bump `specVersion` to 4. A board groups the records of one entity into columns by a `select`, `boolean` or `reference` field (`groupBy`, 1 to 5 entries, no duplicates, never a required boolean, the first is the default grouping), with each card titled by `titleField` (a `text` or `select` field, defaulting to the entity's first text field; required when the entity has none) and optional `title`, `cardFields` (up to 3), `filter`, `sort`, `editable` and `rowAction` — all reused from the table view's patterns. A dashboard `view` widget can embed one; `count` and `stat` widgets still take table views only. `migrate()` upgrades version 3 documents by stamping version 4, and older documents stay valid. New exports: `BoardView`, `BoardGroupBy`, the board limits in `contract.ts`, and the registry types `BoardProps`, `BoardColumn`, `BoardCard` and `BoardGroupChoice`. `Registry.layout.Board` is optional for now, so existing registries keep type-checking; `describeContract()` gains `board` and a `layout.Board` entry in `optionalRegistryKeys`. `ViewDocument` and `DOCUMENT_KINDS` gain `board`, so code that switches over view kinds needs a board case (or a default).

## 0.8.0

### Minor Changes

- 524f917: Add the `calendar` view kind (RFC 0004) and bump `specVersion` to 3. A calendar places the records of one entity on the days of a month or week by one `date` field (`dateField`), with optional `titleField`, `detailFields`, `colorField`, `filter`, `sort`, `modes`, `weekStartsOn`, `editable` and `rowAction`. A dashboard `view` widget can embed one; `count` and `stat` widgets still take table views only. `migrate()` upgrades version 2 documents by stamping version 3, and older documents stay valid. New exports: `CalendarView`, `CALENDAR_MODES`, `CalendarMode`, the calendar limits in `contract.ts`, and the registry types `CalendarProps`, `CalendarDayProps` and `CalendarEntry`. `Registry.layout.Calendar` is optional for now, so existing registries keep type-checking; `describeContract()` gains `calendar` and `optionalRegistryKeys`. `ViewDocument` and `DOCUMENT_KINDS` gain `calendar`, so code that switches over view kinds needs a calendar case (or a default).

## 0.7.0

### Minor Changes

- 0d0c2d0: Add `recordJsonSchema(entity)`, which compiles an entity to a standard JSON Schema (draft 2020-12) for a record's `values`, so a backend can validate records with any JSON Schema library instead of re-implementing the field rules. `pnpm record-schema <entity.json>` prints the schema for an entity file. Nothing existing changes. Known differences from `validateRecord` are listed in `docs/records-protocol.md`.

## 0.6.0

### Minor Changes

- 6ec0fed: Add the `reference` field type (RFC 0002 slice 1): `{ type: "reference", entity, display? }` stores another entity's record id. The validator checks the target entity and display field across a set and rejects reference fields as quick filters, table sort keys and in ordering conditions. The registry gains the `reference` key, whose Input gets the picker options and whose Display gets the resolved label (`ReferenceOptions`, `ReferenceInputExtras`, `ReferenceDisplayExtras`).
- 7b3c167: Table views gain an optional `rowAction` (`{ open, bind: [{ field, to }], mode? }`, RFC 0003 slice 1): a row opens another table view filtered by the row's values. The validator checks the target is a table, both fields exist with the same type, no cycles and at most 3 hops (`MAX_ROW_ACTION_DEPTH`). `describeContract()` reports it.
- 696677d: `specVersion` is now 2. Version 0 and 1 documents stay valid, and `migrate()` stamps them as version 2.
- de5d2d3: Add the `stat` dashboard widget (RFC 0001, slice 1): a `measure` of `count`, `sum`, `avg`, `min`, `max` or `countDistinct` over a table view's records, with `product: [a, b]` for sum and avg. `describeContract()` lists the measure ops, the validator checks view, field ids and field types, and `CountWidgetProps` gains an optional preformatted `text`.

## 0.5.0

### Minor Changes

- e21c2e7: Add relative dates to conditions: a comparison on a date field may take `{ "daysFromToday": N }` as its value. The validator rejects non-integers, non-date fields, and use in `in`/`contains`. `specVersion` is now 1 (version 0 documents stay valid), `migrate()` upgrades older documents, and `describeContract()` reports the relative date.

## 0.4.0

### Minor Changes

- 3b26d75: `describeContract()`: a pure function that returns a plain JSON description of everything a document can contain (document kinds and their properties, field types and their type-specific properties, condition ops with their exact shapes, widget types, grid limits, the id pattern, the error codes). It is generated from the same constants the validator uses, so it cannot describe what the validator rejects; the new drift tests in `contract.test.ts` prove it (every listed property is accepted at its path, every unlisted one is rejected, every op shape validates). The root script `pnpm describe-registry` prints the description (readable text by default, `--json` for machines) directly from the TypeScript source, so it works from a fresh clone after `pnpm install` with no build step.

## 0.3.1

### Patch Changes

- 12bb9fa: Each package now ships a short README describing what it is and linking to the repo README and ARCHITECTURE.md, so the published packages say what they are without opening the repo.

## 0.3.0

### Minor Changes

- 4bb09dc: Breaking: table views use `quickFilters` (type `QuickFilter`) instead of `filters`; rename the key in existing documents. Validation results now carry `warnings` (code `empty`) for valid but empty documents, which the editors show; condition errors name the key each op takes and show its exact shape.

## 0.2.0

### Minor Changes

- 01ed46c: Add `validateDocuments(inputs)`, which validates a set of documents together, on top of checking each one alone: every form/table view's `entity` exists, every field id used by forms (items and conditions), tables (columns, sort, quick filters and fixed filter) and a dashboard `count` widget's filter exists on the view's entity, dashboard `view` widgets point at an existing form or table and `count` widgets at a table, and document ids are unique per kind. New closed error code `unknown-reference`; `DocumentError` gains optional `document` (the id of the document the error belongs to) and `allowed` (the ids or values that would have been accepted).
- 7ed972d: `DataRecord` now carries an opaque `version`, `WriteMeta` accepts `baseVersion`, `DataAdapter.delete` accepts write metadata, and `DataAdapter.batch` creates and deletes records atomically. Adapter failures are typed `AdapterError` subclasses (`RecordNotFoundError`, `RecordConflictError`, `RecordValidationError`, `UnauthorizedError`, `ForbiddenError`) with the records-protocol error codes.

## 0.1.0

### Minor Changes

- 2535b59: Add number, boolean, select and date fields across the engine: document validation, record validation, rendering, mock components and the contract kit. Inputs get `describedBy` and FieldFrame an `errorId` so errors are linked to their input.
- 9b53d91: Add JSON conditions: `visibleWhen`, `requiredWhen` and `clearWhenHidden` on form items; a fixed `filter` and quick `filters` on table views; `Query.filter`; `evaluateCondition`, `evaluateFormRules` and `applyFormRules` in runtime.
- 3e64a96: Add the pre-contract walking-skeleton contract: entity and form view documents (text fields only), the `{ path, code, message, hint }` error format, the `Registry` and `DataAdapter` interfaces, and `validateDocument`. Phase 1 replaces it with contract-v0.
- 804f491: Add dashboards: a `dashboard` view kind with tabs and a grid of view and count widgets; `DashboardRenderer` and `DocumentSet`; `Tabs`, `Panel` and the `count` widget in the registry, mock registry and contract kit.
- dc3605f: Add `ErrorSummary` to the registry layout; the renderer uses it for setup and save errors.
- 8f6a1b0: Add table views: a `table` document kind with columns, default sort and page size; sorting in `Query` and the memory adapter; `submitEdit`; and `TableRenderer` with sorting, paging and in-place editing. The registry's layout gains `Section`, `Button` and `Table`, and inputs accept `labelledBy`.
