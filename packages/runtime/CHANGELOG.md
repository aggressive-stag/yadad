# @yadad/runtime

## 0.39.0

### Minor Changes

- 313c395: A calendar can hold a chosen day and show a month grid on phones (card 110t; RFC 0013 item 19). `chosen` names a `date` param the calendar declares, the way `anchor` does: the calendar marks the day that param holds and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list on a phone, where listing every day is a very long list; `"list"` (the default) is unchanged. A day's accessible name says whether it has entries, and today and the chosen day are announced. Today moves at midnight even with no relative date in the document. A range load's `notice` is drawn beside the over-cap message. Additive: both keys are optional, so documents that validate today still validate and draw the same; no `specVersion` bump.

### Patch Changes

- Updated dependencies [313c395]
  - @yadad/core@0.37.0

## 0.38.2

### Patch Changes

- Updated dependencies [3b9a757]
  - @yadad/core@0.36.0

## 0.38.1

### Patch Changes

- 9c427de: A series widget over a table with a reference quick filter now counts only the series' own records against the limit, not the picker's target records. The picker's targets belong to the reference target entity and fail the series entity's validation, so counting them with the series' own records made every group value look unusable and skipped the series with reason "limit" even when it was genuinely within the limit. A series whose own records really do show no group under the view's filter is still skipped, so the testing kit is not any less strict.

## 0.38.0

### Minor Changes

- abe7fd8: A table view can offer a row delete (card 119): `delete` (optional) gives every row a Delete button that asks first in a dialog and then removes the record through the protocol's DELETE, sending the row's loaded version as `baseVersion`, so a record changed elsewhere is a conflict the table shows instead of deleting over it. A row the server withholds (`can.delete: false`) has no button; a refused delete shows the refusal and reads the records again, never a silent success. `confirm` gives the dialog the shape an action's confirm has (subject line included); without it the dialog uses built-in words and a danger tone.

### Patch Changes

- Updated dependencies [abe7fd8]
  - @yadad/core@0.35.0

## 0.37.0

### Minor Changes

- dfb34d7: A sort key may go through a reference field (card 116; core 0.34.0). A table's `sort` key `{ "field", "via", "dir" }` orders rows by `field` on the record the reference points to, so a table over a reference can sort by a field of the record it references — a set list ordered by its exercise's position, say. `via` names a reference field of the row's entity; `field` a declared, plain field of the record it points to (no chaining, no `tags`, the reserved id is not a field). A row whose reference is empty or dangling reads the value as empty and sorts last in both directions. Calendar and board sort keys take `via` the same way. The runtime resolves the key through a `ReferenceSortResolver` (`viaSortResolver` builds one from an entity map; the memory and key-value adapters take one via `AdapterOptions.entities`), and the conformance suite checks a server with its `viaSort` option. Additive: no `specVersion` bump; older documents stay valid.

### Patch Changes

- Updated dependencies [dfb34d7]
  - @yadad/core@0.34.0

## 0.36.3

### Patch Changes

- ade8871: A form's filled state now samples the longest allowed text and the widest number the field's limits allow, reusing the kit's long-sample and widest-number helpers, instead of only short samples — so a form that breaks on long text or large numbers is exercised by the filled state. A field with no `maxLength` or no numeric limit still samples a valid value and is not skipped.

## 0.36.2

### Patch Changes

- b1b2f62: The state grid keeps a picker's and a board column's display value inside the display field's own options. Before, the target record's display field was sampled with arbitrary fitted text ("Option <id>", "Column <value>", "No cards"), so when that field was a `select` the sampled record carried a value the select does not offer — a record the real UI could never show. The display value is now taken from the select's own options; a display field that is not a `select` still samples as fitted text, and a `select` with a single option samples that option.

## 0.36.1

### Patch Changes

- 3195050: The state grid keeps date param samples inside the field's min and max. Before, a date field with a min or a max could be sampled outside its range — the sample itself and the day-before and day-after variants the field axis derives from it — producing states the real UI could never produce, which the grid then skipped as limit violations. The sample and its variants are now clamped to the field's declared range: a field with no min or no max samples as before, and a field whose whole allowed range is a single day samples that day instead of being skipped.

## 0.36.0

### Minor Changes

- ae0077f: A filter can compare the record's own id with the reserved field "id": `{ "op": "eq", "field": "id", "value": "<the record id>" }` selects that one record. It is legal only while the entity declares no field of that name — a declared "id" field always wins, the same rule row-action bindings follow. The validator now allows the reserved "id" in filter positions (a table's filter and its saved filters, a calendar's or board's filter, a dashboard widget's filter) and nowhere else; the runtime injects the record's id when a filter reads it; and the renderer's setup check accepts it there too, so an id-filtered view renders instead of showing a setup error. An id that matches no record leaves the view empty, never an error.

### Patch Changes

- Updated dependencies [ae0077f]
  - @yadad/core@0.33.0

## 0.35.1

### Patch Changes

- A create or update that breaks a value which must be unique can be refused with a `409` that has no `current` and answers at `/values/<field>` (docs/records-protocol.md, "Values that must be unique"). The http adapter now reads that `409` as a validation error, so the form shows the server's message on the field as it does for a `400`. Before, every `409` was a conflict: the form said "This record was changed elsewhere", dropped the server's message, and offered to load a latest version a new record does not have. A `409` that carries `current` — the record, or `null` if it was deleted — is still a conflict, even when a taken name is also reported.

## 0.35.0

### Minor Changes

- 0ad85a2: A restored draft no longer replaces a change someone else made to the same field. Until now the edit form, the record form and the row edit restored the typed text over the record as it was then and saved it under the current version, so the other value was lost unseen. Now both values are shown and nothing is saved until "Load the latest version" is pressed. A change to another field is taken over without a word, and "The record changed elsewhere since then" is gone.
  
  A draft of a record edit now also keeps what each typed field held when it was typed over (`Draft.was`). Runtime adds `draftWas`, `unseenChanges` and `draftBasis`.
  
  What to do:
  
  - A custom `DraftStore` keeps working. To avoid asking people needlessly, store `was` as given.
  - A draft written by an earlier release on another version of the record asks about every typed field that differs from it.
  - A host that fills a store itself for an existing record (a state preview) gives `recordVersion`, or the form asks.
  - A test that matches the removed sentence needs updating.

## 0.34.0

### Minor Changes

- 6150e61: A unit that depends on the record or the viewer (RFC 0013 item 8, core 0.32.0): a number field takes `unitFrom`, exactly one of `{ "field": "<a text or select field>" }` and `{ "fact": "<a select viewer fact>" }`. It is a label only; nothing is converted. A unit that is not known for certain is not shown, typed numbers are not saved under another unit than the one they were typed in, and a sum, average, minimum or maximum over mixed units shows no number.
  
  What changes for existing documents: `stat` and `series` widgets now show a number field's plain `unit` (`min`, `max`, `sum`, `avg`), in the value, the value header and `formatValue`.
  
  For hosts: pass viewer facts through `resolveViewer`, also when they equal the default. `ResolvedViewer.facts` entries now carry `defaulted: true` when the host gave no value (and `label` for a labelled choice), so a test comparing them exactly needs updating. `aggregate` and `aggregateSeries` report `unit` and `mixedUnits` when given `entity`, and give no `value` for mixed units.

### Patch Changes

- Updated dependencies [6150e61]
  - @yadad/core@0.32.0

## 0.33.1

### Patch Changes

- a498ba4: `increment` on a number field's form item says how far a stepper button moves, apart from `step` (RFC 0013 item 17; core 0.31.0). It is a number above 0 that is a multiple of the field's `step`, or a `{ "param" }` of a `number` param that is optional or has a default. A number input gets it as the new `increment` prop. It changes the buttons only: what may be typed and saved is unchanged, and a component set that ignores the prop behaves as before.
- Updated dependencies [a498ba4]
  - @yadad/core@0.31.0

## 0.33.0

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

## 0.32.0

### Minor Changes

- a867a54: A form for one known record (RFC 0013 item 4, core 0.29.0): `record: { "param": "<id>" }` on a form view names a reference param over the form's entity. `FormRenderer` and dashboards read it with `findOne`, save only changed fields under its version, and show loading, missing, refused and offline states. Typed input stays with its record. While an optional param is unset the form creates.
  
  Also changed: a form that edits a record (also one opened by `editForm`) now shows a field the server withholds (`can.fields`) as not editable and never sends it, and offers no Save for a record with `can.update: false`.
  
  New: editor `setFormRecord` and a "Edit one record" panel; testing source state `"not-found"` and check `record-not-found`. A host that switches over every `SourceState` or `StateCheck` has one more case in each.

### Patch Changes

- Updated dependencies [a867a54]
  - @yadad/core@0.29.0

## 0.31.0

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

## 0.30.0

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

## 0.29.0

### Minor Changes

- 91542c8: Checklist rows can be moved up and down (RFC 0013 item 6). No `specVersion` bump; documents without `movable` draw as before.
  
  - **Document:** `"movable": true` on a form section's `subRecords`, from core 0.26.0. It needs an `orderField` that is not `readOnly` and accepts every whole number from 1 (no `max`, a `min` of 1 or less, no step that skips one).
  - **Backends:** a move is one `POST {entity}/_batch` with `update: [{ id, values, baseVersion }]`, answered with `updated`. All or nothing; every `baseVersion` is compared with the records as they were before the batch. See "Batch" in the records protocol. A server without it is told apart from one that saved, and the person reads that the move was not saved.
  - **API:** core `BatchOperations.update`, `BatchResult.updated`, `SubRecordSection.movable`, `takesRowPositions`; runtime `planRowMove`, `submitMove`. The memory, key-value and HTTP adapters implement `update`. A custom `DataAdapter` that offers moving must too.
  - **Conformance suite (`@yadad/testing/protocol`):** new `batch:` checks for `update`. A backend without it now fails them: say so with `offers: { batch: { update: false } }`. A backend that only updates in `_batch` says `offers: { batch: { create: false, delete: false } }`, and is checked to refuse the others with a `403`.

### Patch Changes

- Updated dependencies [91542c8]
  - @yadad/core@0.26.0

## 0.28.0

### Minor Changes

- b0a1c9c: Starting values for a new record (RFC 0013 item 3). A form view may say `initial`: fixed values, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`, for fields on the form or not (core introduces the key in this version). `FormRenderer` opens a new record with them, treats them as untouched until the person changes a field, and takes a new `now` prop. When a param that starts a hidden field changes, typed input is set aside under the old value; a custom `DraftStore` then receives a record id of the form `new:[...]`. The form editor edits starting values, and the state grid's `fill` axis gains `started`.

### Patch Changes

- b0a1c9c: Fixes: a field put back to the value it was loaded with no longer counts as typed, in edit forms, row edits and checklist rows, so saving after "Load the latest version" keeps what someone else changed. A draft holding tags loads again instead of being lost. A form only clears a draft it wrote or restored. A calendar or board that could not reach the server no longer suggests reloading the page.
- Updated dependencies [b0a1c9c]
  - @yadad/core@0.25.0

## 0.27.1

### Patch Changes

- 94c42d4: `viewStates` generates values inside each field's limits. Text is cut to `maxLength`, and the long-text record holds exactly that many characters (at most 10,000). Numbers and times find a value on `step` when no bound is one, a calendar's records stay inside its date field's `min` and `max`, and reference picker options and board columns fit the target field. A field with a limit no longer ends in a `fault` skip or a missing series state. Documents without these limits get the same states as before.

## 0.27.0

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

## 0.26.1

### Patch Changes

- 03103fb: Two writes in a row on one record no longer make the second one a conflict.
  
  - The record a write answered is shown at once, in every view that shares the adapter object, and the next write goes under its version. A record removed by an action leaves the view with the answer. While a write is out, that record's other write controls are disabled.
  - A conflict in an action dialog keeps the dialog and what was entered, and offers "Load the latest version". A refused inline or sub-record edit offers the same, and no longer goes out under a version read since the edit started (a sub-record row could overwrite another person's title).
  - Conflict and refusal messages no longer tell people to reload. The default hints changed, so a test that matches the old wording needs the new one.
  - A server's write answer must be the record as that write left it (docs/records-protocol.md).
  
  Apps need no code change. Pass the same adapter object across renders, as before.

## 0.26.0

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

## 0.25.0

### Minor Changes

- 5b5cff5: `viewStates` adds one `params` axis to a view that declares params (all given, optional unset, required missing), and each state's `render.params` holds the values to pass to the renderer. `checkViewStates` passes values that match its seeded records and adds the `params-missing` and `params-ignored` checks. A host `render` function must pass `state.render.params` on.

### Patch Changes

- 331f64f: An empty tags list counts as empty in conditions and row action bindings, as the records protocol says. The doc comment on a record's `version` now says that a version may repeat when the content returns to exactly what it was.
- Updated dependencies [331f64f]
  - @yadad/core@0.22.1

## 0.24.0

### Minor Changes

- 4938c59: Params (RFC 0013 item 1, contract and runtime half). Every view kind may declare `params` (`text`, `number`, `boolean`, `date`, `datetime`, `reference`; required, with a `default`, or `optional`); a filter, a saved filter or a widget filter may compare with `{ "param": "<id>" }`; a quick filter default and a new calendar `anchor` may read one. The validator checks declarations, types against fields, where an optional param may sit (top of a filter or directly inside `and`), that a `{ "param" }` is refused in every non-filter condition, and that params pass by id between a view and any view it embeds or opens. `describeContract` gains `params`. The runtime exports `resolveParams`, `applyParams`, `resolveFilter`, `applyParamsToQuickFilters`, `calendarAnchor`, `parseParams`, `formatParams`, `NO_PARAMS` and `MATCHES_NOTHING`. A `{ "param" }` that reaches a query unresolved makes that filter match nothing, never more (`aggregate` and `aggregateSeries` reject instead), and `evaluateCondition` never matches it. Renderers do not read params yet (card 110b): until then a view whose filter reads one shows no rows. Additive: no `specVersion` bump, and documents without params validate and resolve as before.

### Patch Changes

- Updated dependencies [4938c59]
  - @yadad/core@0.22.0

## 0.23.2

### Patch Changes

- f12b0d8: Two follow-ups to RFC 0013 fixes 2 and 3. A draft now carries the moment the person typed, not the moment an effect reran, so a render after `clearDrafts` (for example a new viewer object before unmount) cannot make a cleared draft newer than the clear and write it back. In `@yadad/runtime`, a draft stamped at the same millisecond as a clear is dropped (the safe side for a sign-out), and `clearDrafts` keeps one entry per scope instead of growing. In the renderer, the "Also changed by someone else" line after "Load the latest version" now shows the other value as the person sees it elsewhere: a reference's label, a select's, "Yes" or "No", a formatted date, the tag list. A reference whose label cannot be found names only the field, and a field the other side emptied says "now empty". What a user notices: no raw ids or "true" in that line.

## 0.23.1

### Patch Changes

- 31b4a2c: A form no longer loses input typed in the last 400 ms (RFC 0013 fix 3). The pending draft write is flushed, under the old record's key, when `FormRenderer` is handed another record, when it unmounts and when the page is hidden or closed; before, it was cancelled. What a user notices: moving to another record, or closing the tab, right after typing keeps what was typed, and it comes back with the "Restored unsaved changes" notice. A saved or discarded form writes nothing afterwards. In `@yadad/runtime`, `clearDrafts` now remembers when it ran and the store drops a draft typed before that moment, so a late flush after sign-out cannot bring a cleared draft back.

## 0.23.0

### Minor Changes

- b69dcee: Totals and charts over long data are right. `sum`, `avg`, `min`, `max` and `countDistinct` follow every page of a server that sends no `total` (they covered only the first 500 records); when the 5,000-record ceiling cuts one, `partial` is true. A date series past its cap keeps the newest buckets, also when it is sorted newest first.
  
  The HTTP adapter shows the server's own message for any status, reads 422 like 400, and rejects an answer that is not the protocol's (a sign-in page, a proxy error) instead of returning `undefined`. A list that answers 404 is still empty, with one console warning naming the address.
  
  New: `resolveReferences` reads a reference's label and `colorFrom` colour in one request per record, and tells a deleted record (`null`) from one that was not looked up (absent). An unchanged tags value is no longer sent as a change.

### Patch Changes

- Updated dependencies [be8b73a]
  - @yadad/core@0.21.1

## 0.22.0

### Minor Changes

- 893b760: `viewerLeavesRead` also reads a calendar's or board's `editVisibleWhen` and the edit form it opens. `editFormOffered` accepts any of the three views.

### Patch Changes

- Updated dependencies [a1a2093]
  - @yadad/core@0.21.0

## 0.21.0

### Minor Changes

- 74e1a9c: Add `editFormOffered(view, record, viewer)`: whether a record gets the Edit button of the view's `editForm` (`can.update` is not false and `editVisibleWhen` holds). `viewerLeavesRead` now also reads a table's `editVisibleWhen` and the edit form it opens.

### Patch Changes

- Updated dependencies [366218b]
  - @yadad/core@0.20.0

## 0.20.0

### Minor Changes

- 3875e8a: Adds `formEditPatch(entity, view, record, touched, viewer?)`, which turns what a form's viewer touched into the patch `submitEdit` saves: only touched fields, with the form's `visibleWhen`, `requiredWhen` and `clearWhenHidden` rules applied to the record as it would look after the edit. A field the form does not show is never in the patch.

### Patch Changes

- Updated dependencies [4c12c40]
  - @yadad/core@0.19.0

## 0.19.3

### Patch Changes

- Updated dependencies [e97af54]
  - @yadad/core@0.18.3

## 0.19.2

### Patch Changes

- 9ecce12: Add the MIT licence: a `LICENSE` file ships in every package and `package.json` now declares `"license": "MIT"`.
- Updated dependencies [9ecce12]
  - @yadad/core@0.18.2

## 0.19.1

### Patch Changes

- 1b09bda: Visual docs (card 62b): each package README gained the picture or diagram of what that package does — the five renderers drawn from the showcase over the real component set, the editor mid-reorder with numbered call-outs and a three-frame reorder, the theme's light/dark pair on one document, core's document path and the state grid's axis flow as diagrams, and the state-check run's coverage. READMEs ship in the npm tarball, so the published pages change.
- Updated dependencies [1b09bda]
  - @yadad/core@0.18.1

## 0.19.0

### Minor Changes

- 2b914a0: RFC 0004 amendment (2026-10-31), runtime half: the calendar period math handles the rolling family. A `"3day"` period is three consecutive days starting at the anchor — `visibleDays` returns n days all `inMonth: true`, `visibleRange` spans exactly n (month and week unchanged, byte for byte), `shiftAnchor` moves prev/next by n, `periodTitle` gives the rolling range label ("3 to 5 November 2026"; a "1day" period titles as one date). New `periodLength(mode)` is the single source for a mode's column count, and `weekdayLabels(weekStartsOn, locale, days?)` now labels one grid column each — the three labels of a Thursday-anchored 3-day grid are Thu, Fri, Sat. `loadCalendarRange` needs no change: it is range-generic.

## 0.18.2

### Patch Changes

- Updated dependencies [fc163eb]
  - @yadad/core@0.18.0

## 0.18.1

### Patch Changes

- Updated dependencies [38a8b74]
  - @yadad/core@0.17.1

## 0.18.0

### Minor Changes

- 53eddc2: Boards put the "no value" column last and hide it while it has no cards (`boardColumns` and `boardRecordColumns` return it last; the new `shownBoardColumns` drops it when empty). It was first, even when empty. The calendar scrolls today's cell into view once when it first loads. A direct press on a record action no longer loses its focus return when an unrelated render commits before the action's pending state does. The packages' READMEs now say a built yadad app makes no requests to yadad infrastructure.

## 0.17.0

### Minor Changes

- 5bfb5a5: Drafts can be scoped to a user and cleared on sign-out. `createDraftStore(storage, { prefix, scope })` keys drafts per `scope` (the old `(storage, prefix)` form still works), `clearDrafts(storage, { prefix, scope })` removes one scope's drafts or, with no scope, all of them including unscoped keys, and `DraftStore.clear()` with no arguments clears the store's scope. A store created without `scope` warns once in the console.

## 0.16.0

### Minor Changes

- 0b65de0: Skipped states are no longer silent. `SkippedState` (runtime) gains `kind: "fault" | "limit"`: a fault is a state the grid could not build a valid sample for (a generated record that fails validation, no records could be generated); a limit is a declared limit of the grid (a dashboard cannot embed a dashboard, a view not among the documents, a series over a non-table, a value the field forbids). `checkViewStates` and `checkViewStatesReport` (testing) turn every fault skip into a failing result with the new check `grid-fault`, so `problems(results)` lists it. `StateCheckReport` gains `skippedStates` (`{ id, reason, kind }`), and the new option `maxSkipped` fails the report with `too-many-skipped` when the limit-skip count exceeds it.
  
  Upgrade: expect new `grid-fault` failures in hosts whose state checks used to stay green while states were skipped. They are real grid or validator bugs, so report them rather than skipping the check. Hand-built `SkippedState` values need a `kind`.

## 0.15.0

### Minor Changes

- 8501d2a: Reference quick filters (RFC 0011 item 3). `initialQuickFilters` seeds a reference `default` as its record-id string. New `loadReferenceFilterChoices(adapter, targetEntity, referenceField, limit?)` loads the picker's choices as `{ value: id, label }` (label by the reference display rule, sorted by it, capped at `REFERENCE_OPTION_LIMIT` = 200 and flagged with `more`); choosing one filters with `{ field, op: "eq", value: id }`.

### Patch Changes

- 9543bfd: The view state grid seeds the target records of a table's reference quick filters, so the picker has options to show in every state.
- Updated dependencies [3856559]
- Updated dependencies [ff70dc0]
- Updated dependencies [4a7c283]
  - @yadad/core@0.17.0

## 0.14.1

### Patch Changes

- 43ddfc9: `validateRecord` accepts the value of a labelled select option (`{ value, label }`), and its "not a choice" hint lists the values instead of `[object Object]`. A form or inline edit over a labelled select no longer fails client validation.
- 967c63a: `validateRecord(entity, values, { mode })` takes `"write"` (the default, unchanged: a `readOnly` value is refused) or `"stored"` (a `readOnly` value is accepted and a `required` one must be present, as in `recordJsonSchema`'s stored mode). `viewStates` validates its generated records in stored mode, so a record carrying a server-set `required` + `readOnly` id is no longer reported as "not valid": its states are no longer skipped silently, and a dashboard series widget keeps its `widget:` axis. A `field:<id>` axis for a `readOnly` field is offered like any other field's (a condition on a server-set field is still exercised), with values that are valid stored values.

## 0.14.0

### Minor Changes

- 857c23d: `FormRenderer` takes `initialRows` (default 1, clamped to 1..50, the new `BATCH_ROW_CAP`) so a batch composer can start with several rows; "+ another" now stops at the cap. The runtime's state grid gives a batch form a `rows` axis (one row, three rows queued) and the form render carries `rows`; pass it to `initialRows`.
- 56470ba: A list `Page` may carry an optional `notice: { tone: "info" | "warning"; text: string }`, the server's statement about one answer (for example "served without vector search"). It is protocol data, so documents and `specVersion` are unchanged. `docs/records-protocol.md` documents the `notice` key on a list response. The HTTP adapter passes a well-formed `notice` through and drops a malformed one with a console warning.
- 24212d8: Add the relative instant `{ "hoursFromNow": N }` (a whole number, negative is the past) as the value of eq, neq, gt, gte, lt and lte on a `datetime` field, for windows such as "the last 24 hours". It is refused on other field types, in `in` and `contains`, and `{ "daysFromToday" }` stays refused on `datetime`. `resolveRelativeDates()` and `evaluateCondition()` resolve it against `now` to the stored `...Z` instant, so adapters and servers receive a concrete instant. `describeContract()` gains `conditions.relativeInstant`. New runtime exports: `instantFromNow()` and `resolveComparisonValue()`.
- 1da41e8: `initialQuickFilters(view, entity, timeZone)` returns the quick-filter state a table opens with, seeded from each filter's `default` (a boolean as "Yes"/"No", a range as `quickRangeKey("from"|"to", field)` values, a datetime bound as local time in the zone); nothing stores it. `validateRecord` skips `readOnly` fields for the required check and refuses a write that sends one ("<label> is set by the server"), agreeing with `recordJsonSchema(entity, { mode: "write" })`; `submitEdit` no longer carries a served read-only value into the merge.
- 4bc846a: The state grid reaches the RFC 0010 states. A table whose quick filter declares a `default` gains the `quick` axis ("default applied", "default cleared"; `TableStateRender.quickDefaults`), and a table gains the `notice-info` and `notice-warning` source states (the state adapter's lists carry `notice`, and the new source value is part of `SourceState`). The checks gain `sort-offered` and `sort-missing` (a header is sortable exactly when the view and the column allow it), `notice-missing` and `quick-default`. A host with a hand-written table must draw the page notice, or skip `notice-missing`. The mock registry's text input renders `placeholder`.

### Patch Changes

- dae59e6: A row action binding may name the reserved field `id` (RFC 0008 item 1), which the validator used to reject. It binds the record's own id to a `text` field, or to a `reference` to the same entity, and is used only when the entity declares no field named `id` (a declared field wins). `@yadad/runtime` adds `bindingValues(record, entity)`, the values a row action's bindings read; the table, calendar and board renderers use it.
- 59601ab: The memory and HTTP adapters now refuse a query whose filter holds a `fieldEqFact` leaf, as they already did for `viewerIn`: both read the viewer, and a filter is a server query. Before, the leaf silently matched nothing.
- Updated dependencies [616b2fb]
- Updated dependencies [ba3a7bd]
- Updated dependencies [dae59e6]
- Updated dependencies [56470ba]
- Updated dependencies [6a95a8d]
- Updated dependencies [547299f]
- Updated dependencies [24212d8]
- Updated dependencies [9c2ebdc]
- Updated dependencies [fad57e0]
- Updated dependencies [0945183]
- Updated dependencies [939df3b]
  - @yadad/core@0.16.0

## 0.13.1

### Patch Changes

- 0ff673e: `validateRecord` now enforces a text field's `maxLength` (RFC 0008 item 13c), counting code points, so record forms and action input (`validateActionInput`) refuse an over-long value before the round trip. The mock registry's text input carries `maxLength`. `recordJsonSchema` does not emit `maxLength` yet; docs/records-protocol.md lists it as a known difference.

## 0.13.0

### Minor Changes

- d4ce13b: The state grid covers saved filters and the doneField toggle. Runtime: tables with `filters` get a `filter` axis and `savedFilter` on the render, and a calendar or board with `doneField` gets the `permission` axis so a disabled toggle is rendered. Testing: new state checks `saved-filter`, `done-missing`, `done-offered`; the contract kit gains Calendar and Board checks that a done toggle renders a checkbox named "Done: <label>"; the mock registry draws that shape.

## 0.12.0

### Minor Changes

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
- f918c21: State grid and contract kit for the RFC 0008 / RFC 0009 additions (card 47h).
  
  State grid (`viewStates`, `@yadad/runtime`):
  
  - `time` fields: the grid carries the `23:59` boundary next to the empty and mid-day values.
  - `tags` fields: an empty-tags, a one-tag, a many-tags and a duplicates-tolerated state (the display must not deduplicate what the record holds).
  - `fieldEqFact` (RFC 0009 item 1): one viewer axis per fact a view compares a field against, and the compared field's axis is seeded with the fact's own values so the comparison gets a true state as well as a false one. A `repeat: "batch"` composer keeps only the viewer axis — its rows always start empty, so an injected-value comparison state could never render.
  - Board `columnsFrom: "options"`: an empty-column state — a grouping option no card references (RFC 0008 item 10).
  - `doneField` true/false pairs on calendar and board states (RFC 0008 item 12).
  
  Contract kit (`registryContractChecks`, `checkViewStates` in `@yadad/testing`):
  
  - `layout.Pager` assertions, optional like `layout.Calendar`: a registry without a Pager has no pager checks; one with a Pager must render a navigation region named by its label, disable the controls the position rules out, fire the others, and drop the total page count in cursor mode.
  - `can.fields` narrowing (RFC 0008 item 9): a table row offers Edit only when some editable column's field is open on that record (`canEditField`), and a calendar/board entry is movable only when the move field is open on it. Records without `can.fields` are untouched — fail-open, the server decides. New checks: `can-fields-offered`, `can-fields-missing`.
  
  The showcase's document set exercises the new keys at v8: tags/time/boolean task fields, a table with `addForm`, named `filters` (one `fieldEqFact` against a `me` fact) and a tags quick filter, a batch form with a sub-record checklist, `columnsFrom: "options"` plus `doneField` on the team board, and `doneField` + `maxEntriesPerDay` on the bookings calendar.

### Patch Changes

- afa08dd: RFC 0008 view/field contract keys (validator side; the renderer follows in its own card).
  
  - `StaticOptions.values` entries may now be `{ value, label?, color? }` as well as plain strings (item 5): `label` defaults to `value`, `color` is a `#RRGGBB` display hint. Stored records, filters and conditions keep using `value`. Helper `optionValue()` returns the stored value of either form.
  - `FormItem.label?` relabels a field in one form view (item 6).
  - `CalendarView.maxEntriesPerDay?` replaces the fixed "+N more" cutoff of 3 (item 7); default is still 3, so no document changes meaning.
  - `ReferenceField.colorFrom?` names a colour-shaped field on the target (item 8); the renderer consumes it later.
  - `TableView.addForm?` names a form view over the same entity the table offers as "Add" (item 4); the set validator checks existence, kind and entity.
  - `BoardView.columnsFrom?: "options" | "records"` opts a reference grouping into target-derived columns (item 10); default `"records"` is today's behaviour.
  
  No `specVersion` bump: every new key is optional and old documents validate and render exactly as before.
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
- Updated dependencies [d11aad3]
- Updated dependencies [ea7fd75]
- Updated dependencies [8d7ffdb]
- Updated dependencies [920dffa]
- Updated dependencies [5d25641]
- Updated dependencies [9574fa8]
- Updated dependencies [afa08dd]
- Updated dependencies [e038f8b]
  - @yadad/core@0.15.0

## 0.11.0

### Minor Changes

- 37ff50e: One `MovePlan` for every move: `moveDay` and `moveCard` return the same union (`none` / `blocked` / `update`, exported from `@yadad/runtime`). Board's `"rejected"` case is now `blocked` with `reason: "other"` — a breaking discriminant change for anyone switching on move plans, made deliberately so the two views' "we will not write" answers stay one design instead of two.

### Patch Changes

- 78b0d67: New export `defaultTitleField(entity)` in @yadad/core: the single owner of the "an omitted view titleField falls back to the entity's first text field" rule. The validator's calendar/board title checks and both runtime `titleFieldOf` helpers now call it instead of re-encoding the rule — the four copies could drift apart silently, validator against runtime. Behaviour unchanged.
- a13f16d: The state grid builds its table shapes through `runQuery` instead of a hand-rolled copy: `matching` now follows the view's `sort` (the copy ignored it), `next` is what the matched set actually has (one record no longer claims a second page), and a filter a real adapter would reject (viewerIn) skips the state with the adapter's message instead of silently matching nothing. `runQuery` gained an optional `now` so the grid keeps its frozen clock. Generated field names are unchanged; values are now the adapter's answer, pinned by new view-states tests.
- Updated dependencies [78b0d67]
- Updated dependencies [08db8af]
- Updated dependencies [43eab04]
  - @yadad/core@0.14.0

## 0.10.1

### Patch Changes

- 7345e6c: `restoreDraft` validates restored values against the current schema. A stale draft whose typed value no longer fits (text in a number field, a choice removed from a select) is kept AND reported in the new `invalidFields` — the renderer seeds it into `FormState.errors`, so the field frames invalid and the ErrorSummary names it — instead of restoring silently. Absent `required` values are not flagged at restore; the submit path already reports those. Fixes the fitnotes F10-era draft case: an old draft used to return with its broken value looking untouched.
- e2ae6de: Ship CHANGELOG.md in every published tarball. The `files` arrays shipped `dist` and `src` only, so a consumer upgrading from the registry could not read the upgrade notes — only `@yadad/components` shipped its changelog.
- Updated dependencies [e2ae6de]
  - @yadad/core@0.13.1

## 0.10.0

### Minor Changes

- 6a45b28: aggregateSeries(): the series widget's computation (RFC 0001 slice 2). Pages the entity like aggregate() — same 500-per-request walk, same 5000-record ceiling, same partial — and folds one slice-1 measure per group. Group values are exact (select, boolean, reference id, text) or date buckets (day, ISO-Monday week, YYYY-MM month); records without a group value are skipped and counted; a date series sorted by group has its empty buckets filled with 0 or no-value per op. Labels, formatting and charts stay out of the engine.
- d902a53: Series widgets get their own states. A `series` grid item on a dashboard adds a `widget:<itemId>` axis with `none`, `one`, `many` and a `partial` read (43a decision 7), and the state's `render.series` entry carries the records that make exactly that many groups — distinct `groupBy` values that still pass the view's filter and the entity's validation, dates spread over months when the widget buckets by month, the table padded past the aggregate cap for `partial`. A field that can show no group under the filter skips the widget with a reason instead of shipping an empty chart. The state adapter seeds those records over the collection widgets', so a series state's chart, computed through the adapter by `aggregateSeries`, shows the groups its axis picked.

### Patch Changes

- Updated dependencies [7a1e601]
  - @yadad/core@0.13.0

## 0.9.3

### Patch Changes

- 0c1d5ad: `submitEdit` no longer refuses an edit because the server served values the
  entity document does not declare. Served-but-undeclared keys are kept out of
  the merge that is validated and are never sent in the patch; a record the
  client builds is still checked strictly.
- 4a1c1bc: A refused save keeps the server's own words. When the records host
  answers 400 with the protocol's `errors[]`, every entry now becomes an
  error with its own `message`, `hint` and `path`: an entry at
  `/values/<field>` marks that field (it shows the message and gets
  `aria-invalid`), and an entry at `""` shows the server's hint at form
  level. Previously the form appended its generic "Reload and try again."
  after the server's precise message — advice that fixes nothing when the
  value itself is wrong — and a located field was never marked, because
  the protocol's pointer into the request body was not the path the form
  matches fields on. The generic line stays for failures with no protocol
  body (a network drop, a 5xx, an empty 400); conflict, not-found,
  unauthorized and forbidden keep their own mappings. `serverValidationIssues`
  is the shared mapping, used by both the form and the record-action
  failures.

## 0.9.2

### Patch Changes

- f8bad61: README documents the review-screen logic: running actions through the adapters (the `actions` handler option, `act`'s conflict semantics, cursor-paging option), the datetime functions and the one canonical instant, `availableActions` as the single answer for offer-or-withhold, and the word diff and compare helpers with the neighbour-window rule.
- Updated dependencies [cb8579e]
  - @yadad/core@0.12.1

## 0.9.1

### Patch Changes

- Updated dependencies [d67034d]
- Updated dependencies [48f10a8]
  - @yadad/core@0.12.0

## 0.9.0

### Minor Changes

- c11cfb5: `act` in the memory and key-value adapters (RFC 0007): the `AdapterOptions.actions` option carries host-supplied `ActionHandler`s keyed `<entity>.<action>`, and `act` checks, in protocol order, unknown action then unknown record (`RecordNotFoundError`), `baseVersion` (`RecordConflictError` with the current record), `can.actions[id] === false` and the `can.update` rules (`ForbiddenError`) — then runs the handler and applies its outcome: a values patch with a fresh version, or removal (returning `null`). A handler-thrown `RecordConflictError` passes through. Adapter conformance covers both paths plus the empty outcome and the permission-visible-to-the-handler case.
- 407bc6c: `act` over HTTP (RFC 0007): `POST {base}/{entity}/{id}/actions/{action}` with `{ input, entityRevision, baseVersion }`; `200` is the acted record, `204` (removed) is `null`, and `400` (paths `/input/<field>`), `401`, `403`, `404` and `409` map to the existing typed errors, the `409` carrying `current`. The HTTP adapter always offers `act` — unknown entity, record or action is the server's 404. `can.actions` is validated on read like the rest of `can`: an object of booleans passes, a malformed one is dropped as a whole (a hint, never an error).
- 317cde1: Add `availableActions`, `actionNeedsDialog` and `validateActionInput` (RFC 0007): the view's `recordActions` filtered by the action's `visibleWhen` for the record and viewer and by `record.can.actions`, in the view's order (unavailable actions are dropped, never disabled); the dialog rule (`confirm` or `input` opens one); and input checking that reuses `validateRecord` over the action's input fields with issue paths under `/input/`. Also the `ActionHandler`/`ActionOutcome` types the memory and key-value adapters consume.
- dbc6ded: Add `neighbourQuery` and `compareCells` (RFC 0007): the widened offset query that loads one row beyond the page edge for a `to` compare (`offset - 1` / `limit + 1`), and the per-row word diff of each cell against its neighbour row or another field of the same record. A row with no neighbour has no cell; an empty comparator counts as `""`, so everything is added. Cursor pages cannot be widened backwards — pass the previous page's last row as `edge` to `compareCells`.
- 0b2e595: Paging without a total (RFC 0007): the memory and key-value adapters take `paging: "cursor"` and answer like a counting-free server — no `total`, an opaque `next` (null on the last page) — while the default keeps offset paging with `total`. The HTTP adapter sends `cursor=` instead of `offset=` for a cursor page (never both) and passes `next` and an optional `total` through. A `count` whose server never counts walks the pages up to the 5,000-record ceiling and reports what it read, `partial` at the cap. The calendar and board loaders follow `next` up to their existing caps.
- 6babd0d: datetime helpers (RFC 0007): `formatDateTime`, `instantToLocal`, `localToInstant` and `instantRangeBounds`, pure Intl over the canonical instant form core checks with `isIsoDatetime`.
- bc971b7: Filter and sort the `datetime` field (RFC 0007): conditions compare canonical instants as strings (string order is time order), `null` is empty, and the in-process sort keeps empties last in both directions. The from/to quick-filter range uses 34a's `instantRangeBounds`, so a range typed as 10:00 to 10:30 includes 10:30:59.999. Adapter conformance now covers datetime order, empties-last both ways, and a range that includes the last millisecond.
- 7ca1105: `viewStates` gains the RFC 0007 axes. A table, board or calendar with `recordActions` gets one `action:<id>` axis per offered action (`available | withheld`); `withheld` sets `can: { actions: { <id>: false } }` on the first generated record, as the permission axis does with `update`, and combines with it. Tables get a `paging` axis (`total | cursor-more | cursor-end`): the render carries `total`, or an opaque `next` with more to come, or `next: null` for the last cursor page. Generated records carry a `datetime` value: a fixed instant 09:30 on `now`'s day in the new `options.timeZone` ("UTC" by default), so snapshots do not drift with the machine's zone. Old documents without actions gain no action axis.
- 878bfa3: Add `diffWords(before, after)` (RFC 0007): a word diff over runs of non-space characters and runs of whitespace, an LCS over the tokens with neighbours merged, deterministic on ties, and bounded — past 2,000 tokens on either side it returns one `removed` plus one `added` segment instead of computing.

## 0.8.3

### Patch Changes

- d13f4cb: Keep working with the RFC 0007 contract: `validateRecord` accepts a `datetime` value only in the canonical `YYYY-MM-DDTHH:MM:SS.sssZ` form, the HTTP adapter sends `cursor=` for a cursor query, and code that reads `Page.total` now copes with a page that has none (a count without a total reads zero until cursor paging lands). The state grid generates a `datetime` value.
- Updated dependencies [d13f4cb]
  - @yadad/core@0.11.0

## 0.8.2

### Patch Changes

- 869cd83: The README describes the current exports: boards, viewer facts and the state grid, with examples that type-check.
- Updated dependencies [869cd83]
  - @yadad/core@0.10.1

## 0.8.1

### Patch Changes

- 3d50d86: `viewStates` no longer lists impossible viewer combinations: "1 record locked" is left out of states with no records, a dashboard tab is only listed for viewers who can see it (a viewer who sees no tab gets one state, on the first tab), and the "viewer not provided" state sits on the first tab the default viewer sees. The permission axis value "no record locked" is now called "records open".

## 0.8.0

### Minor Changes

- 7aedd18: Viewer facts and per-record permissions (RFC 0006). `resolveViewer(document, input)` builds the `ResolvedViewer` renderers take, with `issues` for values it had to ignore. `evaluateCondition` takes an optional `viewer` (a `viewerIn` leaf reads it; with none it is false), as do `evaluateFormRules` and `applyFormRules`. New pure helpers: `findViewerDocument`, `evaluateViewerCondition`, `visibleColumns`, `columnEditable`, `viewEditable`, `rowActionVisible`, `visibleTabs`, `visibleItems`, `canUpdate`, `viewerFactsRead`, `viewerLeavesRead`. The memory and key-value adapters take `recordPermissions`, carry the result as `can` on every record they return and refuse updates and deletes with a `ForbiddenError`; the HTTP adapter passes a valid `can` through and drops a malformed one; every adapter rejects a filter containing a `viewerIn` leaf with a `RecordValidationError` at `/filter`.
  
  `viewStates` gains a `viewer:<factId>` axis per viewer fact a view reads, a `permission` axis (`unrestricted`, `record-locked`) on views with an edit surface, and one extra `viewer-not-provided` state. Every `ViewState` now has a `viewer: ResolvedViewer` (and `omitViewer: true` on the extra state); code that builds a `ViewState` by hand must add `viewer`. Views that read no fact and have no edit surface produce the same states as before.

## 0.7.0

### Minor Changes

- b6a63f6: Add `viewStates(view, documents, { now, limit })`: lists the states a view can be in, read from its documents.
  
  The conditions a view uses (form `visibleWhen` and `requiredWhen`, the `filter` of a table, calendar or board, row-action bindings) become axes with boundary values by type, and the view kind adds axes (record counts, a calendar's mode, a board's `groupBy`, a dashboard's tabs and embedded views). Axes are combined into at most `limit` states (default 24): every combination when they fit, otherwise a deterministic pairwise cover. Each state has a stable `id`, a readable `label`, the chosen value per axis and what to render (form values, or validated records and the matching ids, plus `now`). A state that cannot be built is left out and listed under `skipped`. Also exports `combineAxes(axes, limit)`, the generic combiner, and the `StateAxis`, `ViewState` and related types.

### Patch Changes

- 91a2d86: `ReferenceOptionsResult` (from `loadReferenceOptions` and `loadBoardTargets`) gains `total`, the target's full record count, so a caller can say "Showing 50 of 63". Existing fields are unchanged.
- 6a83b20: Keep up with the new `viewerIn` condition op (RFC 0006, not implemented yet in these packages). `evaluateCondition` returns false for a `viewerIn` leaf (the answer for no viewer), `viewStates` ignores one, and the editor describes one in words and treats it as not editable in the condition builder. Viewer semantics arrive in later releases.
- Updated dependencies [9ff56b5]
- Updated dependencies [6a83b20]
  - @yadad/core@0.10.0

## 0.6.2

### Patch Changes

- 8ff4e7d: Add board runtime: boardColumns, groupByColumn, boardColumnCounts, boardQuery, loadBoardCards, loadBoardTargets and moveCard, implementing RFC 0005's board view over the BoardView contract added in @yadad/core 0.9.0.

## 0.6.1

### Patch Changes

- Updated dependencies [b7012ca]
  - @yadad/core@0.9.0

## 0.6.0

### Minor Changes

- 0f5e074: Add the calendar range math and queries (RFC 0004). Pure functions over "YYYY-MM-DD" strings: `visibleDays` (a month is always 42 days, a week 7), `visibleRange`, `shiftAnchor`, `calendarToday`, `periodTitle`, `weekdayLabels` and `dayLabel`. Queries: `rangeCondition` (the view's filter AND `gte`/`lte` on the date field), `calendarQuery` and `loadCalendarRange`, which pages through `find` (500 per request, capped at `CALENDAR_MAX_RECORDS` = 2000, with `truncated` set past the cap). Also `groupByDay`, `moveDay` (plans the date-only update, or reports that nothing should be sent) and `colorSlot` (0 to 7). Invalid dates or `weekStartsOn` throw `RangeError`. The adapter conformance suite now checks that an empty date matches neither `gte` nor `lte`.
  
  Fix: `evaluateCondition` no longer lets a blank string match `gt`, `gte`, `lt` or `lte` (a blank text sorted below every value, so `lte` matched it). An empty value now matches none of the four, like a missing or null one.

## 0.5.2

### Patch Changes

- Updated dependencies [524f917]
  - @yadad/core@0.8.0

## 0.5.1

### Patch Changes

- Updated dependencies [0d0c2d0]
  - @yadad/core@0.7.0

## 0.5.0

### Minor Changes

- 6ec0fed: Validate reference values as record ids, and add `loadReferenceOptions` (picker options sorted by the display field, capped at 200 with a `more` flag) and `resolveReferenceLabels` (labels for a set of ids).
- d2cad00: Add `bindFilter(row, bindings, targetFilter?)`: the pure filter a row action's target view shows, the target's own filter AND `eq(to, row[field])` per binding.
- 2d1368b: Add `aggregate()` and `computeMeasure()`: compute a stat measure over an adapter's records, paging 500 at a time up to 5000 records and reporting `partial` past that.

### Patch Changes

- Updated dependencies [6ec0fed]
- Updated dependencies [7b3c167]
- Updated dependencies [696677d]
- Updated dependencies [de5d2d3]
  - @yadad/core@0.6.0

## 0.4.0

### Minor Changes

- 0ccfcd9: `createHttpAdapter` accepts an optional `onUnauthorized` hook, called whenever a response is 401, so a host can redirect to sign-in. The call still rejects with `UnauthorizedError`.
- e21c2e7: Add `resolveRelativeDates()`, `dateFromToday()` and `localIsoDate()`. `evaluateCondition()` takes an optional `now` and resolves relative dates, and the http adapter never sends one to the server.

### Patch Changes

- Updated dependencies [e21c2e7]
  - @yadad/core@0.5.0

## 0.3.3

### Patch Changes

- Updated dependencies [3b26d75]
  - @yadad/core@0.4.0

## 0.3.2

### Patch Changes

- 12bb9fa: Each package now ships a short README describing what it is and linking to the repo README and ARCHITECTURE.md, so the published packages say what they are without opening the repo.
- Updated dependencies [12bb9fa]
  - @yadad/core@0.3.1

## 0.3.1

### Patch Changes

- Updated dependencies [4bb09dc]
  - @yadad/core@0.3.0

## 0.3.0

### Minor Changes

- c3da156: Opt-in drafts for unsaved form input: `createDraftStore` and `restoreDraft` in runtime, and a `drafts` option on `FormRenderer` and `DashboardRenderer` that restores input after a reload with a notice and a Discard button.

## 0.2.1

### Patch Changes

- 8585146: Empty updates are now a no-op in the memory and key-value adapters (the version is kept), `submitEdit` sends only changed fields and skips the save when nothing changed, and the HTTP adapter reports a 409 without a JSON body as a `RecordConflictError` instead of throwing a `TypeError`.

## 0.2.0

### Minor Changes

- 7ed972d: Add `createHttpAdapter({ baseUrl, fetch?, credentials?, headers? })`, a `DataAdapter` client for the HTTP records protocol. The memory and key-value adapters now implement record versions, stale `baseVersion` conflicts, atomic `batch`, and unknown-field validation. Form saves pass the loaded record's version and report adapter failures through the existing form error display.

### Patch Changes

- Updated dependencies [01ed46c]
- Updated dependencies [7ed972d]
  - @yadad/core@0.2.0

## 0.1.0

### Minor Changes

- 2535b59: Add number, boolean, select and date fields across the engine: document validation, record validation, rendering, mock components and the contract kit. Inputs get `describedBy` and FieldFrame an `errorId` so errors are linked to their input.
- 9b53d91: Add JSON conditions: `visibleWhen`, `requiredWhen` and `clearWhenHidden` on form items; a fixed `filter` and quick `filters` on table views; `Query.filter`; `evaluateCondition`, `evaluateFormRules` and `applyFormRules` in runtime.
- a572431: Add `applyPatch` (JSON Patch) to runtime, and the first editor: patch-based edit sessions with undo and redo, dashboard layout and field edit helpers, `DashboardLayoutEditor` and `EntityFieldsEditor`.
- 7017f82: Add `createKeyValueAdapter` (a DataAdapter over localStorage or any getItem/setItem store) and `runQuery`, now shared with the memory adapter.
- 8f6a1b0: Add table views: a `table` document kind with columns, default sort and page size; sorting in `Query` and the memory adapter; `submitEdit`; and `TableRenderer` with sorting, paging and in-place editing. The registry's layout gains `Section`, `Button` and `Table`, and inputs accept `labelledBy`.
- dbd1cd9: Walking skeleton: the memory data adapter, record validation and headless form state in runtime; `FormRenderer` in renderer; the mock registry in testing.

### Patch Changes

- Updated dependencies [2535b59]
- Updated dependencies [9b53d91]
- Updated dependencies [3e64a96]
- Updated dependencies [804f491]
- Updated dependencies [dc3605f]
- Updated dependencies [8f6a1b0]
  - @yadad/core@0.1.0
