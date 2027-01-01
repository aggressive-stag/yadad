# @yadad/testing

> **Upgrade notes (0.12 and 0.13.1).** Hand-written `checkViewStates` drivers must pass `state.render.savedFilter` to `TableRenderer`'s `savedFilter` (and the other `state.render` keys the README lists), or the `saved-filter` check fails. Since runtime 0.14.1, states skipped silently before (labelled select values, entities with a `readOnly` value) are generated and checked, so expect new failures that are real. A `readOnly` field keeps its `field:<id>` axis only when a view condition references it. The calendar `done-missing` check respects `maxEntriesPerDay`. See "Upgrading hand-written drivers" in the README.

## 0.29.0

### Minor Changes

- waitForSettled now waits for a table view that is still reading its rows. A table reports nothing as busy while it reads: during a read it draws no rows and its empty cell says "Loading…", so waitForSettled returned before the rows were there and tests asserted into the race — green on a fast adapter, red on a slow one. It now also waits for those rows. A table that already has rows is never "still reading", and one that reads to empty settles as soon as its empty words replace "Loading…", so a genuinely-empty table still settles. A new `timeout` option bounds the wait: it gives up after that many milliseconds instead of Testing Library's default of 1000, so a test that deliberately holds a read or gates a save can assert the loading state without hanging — the caller swallows the timeout when the loading state is the thing under test. The option is optional and the row wait only extends a wait that was already incomplete, so existing calls keep working.

## 0.28.0

### Minor Changes

- 313c395: A calendar can hold a chosen day and show a month grid on phones (card 110t; RFC 0013 item 19). `chosen` names a `date` param the calendar declares, the way `anchor` does: the calendar marks the day that param holds and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list on a phone, where listing every day is a very long list; `"list"` (the default) is unchanged. A day's accessible name says whether it has entries, and today and the chosen day are announced. Today moves at midnight even with no relative date in the document. A range load's `notice` is drawn beside the over-cap message. Additive: both keys are optional, so documents that validate today still validate and draw the same; no `specVersion` bump.

### Patch Changes

- Updated dependencies [313c395]
  - @yadad/core@0.37.0
  - @yadad/runtime@0.39.0

## 0.27.3

### Patch Changes

- Updated dependencies [3b9a757]
  - @yadad/core@0.36.0
  - @yadad/runtime@0.38.2

## 0.27.2

### Patch Changes

- Updated dependencies [9c427de]
  - @yadad/runtime@0.38.1

## 0.27.1

### Patch Changes

- Updated dependencies [abe7fd8]
  - @yadad/core@0.35.0
  - @yadad/runtime@0.38.0

## 0.27.0

### Minor Changes

- dfb34d7: A sort key may go through a reference field (card 116; core 0.34.0). A table's `sort` key `{ "field", "via", "dir" }` orders rows by `field` on the record the reference points to, so a table over a reference can sort by a field of the record it references — a set list ordered by its exercise's position, say. `via` names a reference field of the row's entity; `field` a declared, plain field of the record it points to (no chaining, no `tags`, the reserved id is not a field). A row whose reference is empty or dangling reads the value as empty and sorts last in both directions. Calendar and board sort keys take `via` the same way. The runtime resolves the key through a `ReferenceSortResolver` (`viaSortResolver` builds one from an entity map; the memory and key-value adapters take one via `AdapterOptions.entities`), and the conformance suite checks a server with its `viaSort` option. Additive: no `specVersion` bump; older documents stay valid.

### Patch Changes

- Updated dependencies [dfb34d7]
  - @yadad/core@0.34.0
  - @yadad/runtime@0.37.0

## 0.26.7

### Patch Changes

- Updated dependencies [ade8871]
  - @yadad/runtime@0.36.3

## 0.26.6

### Patch Changes

- Updated dependencies [b1b2f62]
  - @yadad/runtime@0.36.2

## 0.26.5

### Patch Changes

- Updated dependencies [3195050]
  - @yadad/runtime@0.36.1

## 0.26.4

### Patch Changes

- Updated dependencies [ae0077f]
  - @yadad/core@0.33.0
  - @yadad/runtime@0.36.0

## 0.26.3

### Patch Changes

- 80321eb: The conformance seeder now reaches the first value of a field that offers more values than the suite seeds. Before, with `unique` on a text field and more than about 14 `values`, the seed window started at index 3 and never wrapped to index 0, so `values[0]` was never written and "total counts only the matching records" failed on a correct server. The offset is now conditional on the value count: a field with SEED_COUNT or fewer values keeps the historic offset, so the default fixtures' coverage the fault-detection tests depend on is unchanged; one with more values starts the window at the first value.

## 0.26.2

### Patch Changes

- Updated dependencies
  - @yadad/runtime@0.35.1

## 0.26.1

### Patch Changes

- Updated dependencies [0ad85a2]
  - @yadad/runtime@0.35.0

## 0.26.0

### Minor Changes

- 6150e61: A unit that depends on the record or the viewer (RFC 0013 item 8, core 0.32.0): a number field takes `unitFrom`, exactly one of `{ "field": "<a text or select field>" }` and `{ "fact": "<a select viewer fact>" }`. It is a label only; nothing is converted. A unit that is not known for certain is not shown, typed numbers are not saved under another unit than the one they were typed in, and a sum, average, minimum or maximum over mixed units shows no number.
  
  What changes for existing documents: `stat` and `series` widgets now show a number field's plain `unit` (`min`, `max`, `sum`, `avg`), in the value, the value header and `formatValue`.
  
  For hosts: pass viewer facts through `resolveViewer`, also when they equal the default. `ResolvedViewer.facts` entries now carry `defaulted: true` when the host gave no value (and `label` for a labelled choice), so a test comparing them exactly needs updating. `aggregate` and `aggregateSeries` report `unit` and `mixedUnits` when given `entity`, and give no `value` for mixed units.

### Patch Changes

- Updated dependencies [6150e61]
  - @yadad/core@0.32.0
  - @yadad/runtime@0.34.0

## 0.25.1

### Patch Changes

- a498ba4: `increment` on a number field's form item says how far a stepper button moves, apart from `step` (RFC 0013 item 17; core 0.31.0). It is a number above 0 that is a multiple of the field's `step`, or a `{ "param" }` of a `number` param that is optional or has a default. A number input gets it as the new `increment` prop. It changes the buttons only: what may be typed and saved is unchanged, and a component set that ignores the prop behaves as before.
- Updated dependencies [a498ba4]
  - @yadad/core@0.31.0
  - @yadad/runtime@0.33.1

## 0.25.0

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

## 0.24.0

### Minor Changes

- a867a54: A form for one known record (RFC 0013 item 4, core 0.29.0): `record: { "param": "<id>" }` on a form view names a reference param over the form's entity. `FormRenderer` and dashboards read it with `findOne`, save only changed fields under its version, and show loading, missing, refused and offline states. Typed input stays with its record. While an optional param is unset the form creates.
  
  Also changed: a form that edits a record (also one opened by `editForm`) now shows a field the server withholds (`can.fields`) as not editable and never sends it, and offers no Save for a record with `can.update: false`.
  
  New: editor `setFormRecord` and a "Edit one record" panel; testing source state `"not-found"` and check `record-not-found`. A host that switches over every `SourceState` or `StateCheck` has one more case in each.

### Patch Changes

- Updated dependencies [a867a54]
  - @yadad/core@0.29.0
  - @yadad/runtime@0.32.0

## 0.23.0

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

## 0.22.1

### Patch Changes

- Updated dependencies [12fe54c]
  - @yadad/core@0.27.0
  - @yadad/runtime@0.30.0

## 0.22.0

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

## 0.21.1

### Patch Changes

- b0a1c9c: Starting values for a new record (RFC 0013 item 3). A form view may say `initial`: fixed values, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`, for fields on the form or not (core introduces the key in this version). `FormRenderer` opens a new record with them, treats them as untouched until the person changes a field, and takes a new `now` prop. When a param that starts a hidden field changes, typed input is set aside under the old value; a custom `DraftStore` then receives a record id of the form `new:[...]`. The form editor edits starting values, and the state grid's `fill` axis gains `started`.
- Updated dependencies [b0a1c9c]
- Updated dependencies [b0a1c9c]
  - @yadad/runtime@0.28.0
  - @yadad/core@0.25.0

## 0.21.0

### Minor Changes

- 0e81979: `checkViewStates` and `checkViewStatesReport` take an optional `dataSources?: readonly string[]`: the data source keys your host provides. A view that names another key fails with the new `data-source-missing` check. Without the option nothing changes. With the runtime patch released alongside, generated values also respect `maxLength`, so a document with a short `maxLength` no longer fails with `grid-fault`.

### Patch Changes

- Updated dependencies [94c42d4]
  - @yadad/runtime@0.27.1

## 0.20.2

### Patch Changes

- Updated dependencies [4018bf1]
  - @yadad/core@0.24.0
  - @yadad/runtime@0.27.0

## 0.20.1

### Patch Changes

- 1fc54d1: `@yadad/testing/protocol`: when `noEmptyState` leaves "null clears" with no field to try, the skip reason now names the option.

## 0.20.0

### Minor Changes

- 058dd4e: `@yadad/testing/protocol` can now run entities it could not before. New optional options: `offers.delete: false` (records are never deleted), `offers.create: false` (a computed or single-record entity: reads only, writing nothing), `unique` (fields whose values no two records share), `actions` (input values and a prepared record per action), `noEmptyState` (what `null` does to a field that cannot be empty) and `textOrder: "bytes"`. Two checks are fixed: "a field left out keeps its value" no longer compares `readOnly` fields, which a server may derive, and "a can is well formed" now also sees the records from `refusals`.
  
  The protocol document now says what a server answers for a field with no empty state, a value that must be unique, records that are never deleted and an entity with no create, and that text order is the server's collation.

## 0.19.1

### Patch Changes

- Updated dependencies [03103fb]
  - @yadad/runtime@0.26.1

## 0.19.0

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

## 0.18.0

### Minor Changes

- 5b5cff5: `viewStates` adds one `params` axis to a view that declares params (all given, optional unset, required missing), and each state's `render.params` holds the values to pass to the renderer. `checkViewStates` passes values that match its seeded records and adds the `params-missing` and `params-ignored` checks. A host `render` function must pass `state.render.params` on.

### Patch Changes

- Updated dependencies [331f64f]
- Updated dependencies [5b5cff5]
  - @yadad/runtime@0.25.0
  - @yadad/core@0.22.1

## 0.17.0

### Minor Changes

- 2b90fb2: A conformance suite for records-protocol backends, `@yadad/testing/protocol` (RFC 0013 items 14 and 15). `runConformance(options)` sends HTTP requests to a backend and returns `{ name, ok, status, detail }[]`; `describeConformance(options)` runs it as a Vitest suite, one test per check. It takes a base URL, a credential header and an entity document, and checks paging (offset and cursor), every condition operator, `datetime` and `tags` filters, sorting, versions, the error body, `_batch`, the entity's declared actions and `can` with `403`. The expected answer to a filter or a sort comes from `@yadad/runtime`'s `evaluateCondition` and sort. It writes and deletes records on the server it is pointed at, so use a test account: it deletes only what it made or its own actions made, cleans up when a check throws, and refuses to start when the account already holds records of the entity unless `allowExistingRecords` is set. The credential is never printed. A check the backend does not offer is reported as skipped with its reason, and a backend lists known deviations with reasons: a listed deviation that starts to pass fails the run. The subpath needs no React or jsdom, adds no dependency, and the package's React, `react-dom` and `jsdom` peers are now optional. `docs/records-protocol.md` now answers what the suite needs: the path of a stale batch delete (`/delete/<index>/baseVersion`), what `contains`, `neq` and `not` do with case, accents and empty values, a create without a required field, when a version may repeat, `cursor` on a server without cursors, and `entityRevision` in a response.

## 0.16.14

### Patch Changes

- Updated dependencies [4938c59]
  - @yadad/core@0.22.0
  - @yadad/runtime@0.24.0

## 0.16.13

### Patch Changes

- Updated dependencies [f12b0d8]
  - @yadad/runtime@0.23.2

## 0.16.12

### Patch Changes

- Updated dependencies [31b4a2c]
  - @yadad/runtime@0.23.1

## 0.16.11

### Patch Changes

- Updated dependencies [be8b73a]
- Updated dependencies [b69dcee]
  - @yadad/core@0.21.1
  - @yadad/runtime@0.23.0

## 0.16.10

### Patch Changes

- Updated dependencies [a1a2093]
- Updated dependencies [893b760]
  - @yadad/core@0.21.0
  - @yadad/runtime@0.22.0

## 0.16.9

### Patch Changes

- Updated dependencies [366218b]
- Updated dependencies [74e1a9c]
  - @yadad/core@0.20.0
  - @yadad/runtime@0.21.0

## 0.16.8

### Patch Changes

- Updated dependencies [3875e8a]
- Updated dependencies [4c12c40]
  - @yadad/runtime@0.20.0
  - @yadad/core@0.19.0

## 0.16.7

### Patch Changes

- 252d1f6: `checkViewStates` (`@yadad/testing/state-checks`) no longer imports Vitest: it swaps `console.error` by hand, as it already did `console.warn`, and puts back whatever was there (a host's own spy included). A host can now run the checks in a page and pass them as `StatesPreview`'s `checkStates`; the README shows how.

## 0.16.6

### Patch Changes

- Updated dependencies [e97af54]
  - @yadad/core@0.18.3
  - @yadad/runtime@0.19.3

## 0.16.5

### Patch Changes

- 1c1cafc: The README now explains every state check, the notice source states and the action scenarios, and the package description names the state checks and the focus kit. No behaviour change.

## 0.16.4

### Patch Changes

- 9ecce12: Add the MIT licence: a `LICENSE` file ships in every package and `package.json` now declares `"license": "MIT"`.
- Updated dependencies [9ecce12]
  - @yadad/core@0.18.2
  - @yadad/runtime@0.19.2

## 0.16.3

### Patch Changes

- 1b09bda: Visual docs (card 62b): each package README gained the picture or diagram of what that package does — the five renderers drawn from the showcase over the real component set, the editor mid-reorder with numbered call-outs and a three-frame reorder, the theme's light/dark pair on one document, core's document path and the state grid's axis flow as diagrams, and the state-check run's coverage. READMEs ship in the npm tarball, so the published pages change.
- Updated dependencies [1b09bda]
  - @yadad/core@0.18.1
  - @yadad/runtime@0.19.1

## 0.16.2

### Patch Changes

- Updated dependencies [2b914a0]
  - @yadad/runtime@0.19.0

## 0.16.1

### Patch Changes

- Updated dependencies [fc163eb]
  - @yadad/core@0.18.0
  - @yadad/runtime@0.18.2

## 0.16.0

### Minor Changes

- 22fc799: New published surface: `@yadad/testing/focus-kit` — the record-action focus contract the harness never had. Five interaction shapes (direct action, panel action, dialog-from-panel, view-scoped lookup, id-changing move) plus the armed-until-data-lands / no-steal timing pair, each a `ContractCheck` whose problems read like `focus shape 2 (panel action): …`, mirroring `contract-kit`'s two-layer shape (`describeFocusContract` for vitest, `focusContractChecks` for any runner). Capability-gated like the registry contract: no panel in the registry yields zero panel checks, no `layout.Dialog` yields zero dialog checks — never a false failure. Host-injected `mount` keeps `testing` renderer-blind (depcruise-enforced); `withJsdomRemovalShim` ships the drop-to-body truth jsdom lacks so hosts never paste the shim themselves. The renderer's `focus-contract.test.tsx` is the first host (mock + two stub registries + an inert negative-control host that fails every shape it can). F18's ask, verbatim: "even a documented 'render, press, wait, read activeElement' helper in @yadad/testing would move most of this round's cost from adopter to vendor."

## 0.15.3

### Patch Changes

- 38a8b74: The board's hidden empty no-value column stays reachable. The renderer now passes it as the new optional `BoardProps.hiddenColumns` (editable boards with a non-required grouping field only). A component that honours it lists it in "Move to…" and shows it as a drop target while a card is dragged; one that ignores it behaves as before. `@yadad/testing`'s mock board lists it in "Move to…".
- Updated dependencies [38a8b74]
  - @yadad/core@0.17.1
  - @yadad/runtime@0.18.1

## 0.15.2

### Patch Changes

- Updated dependencies [53eddc2]
  - @yadad/runtime@0.18.0

## 0.15.1

### Patch Changes

- Updated dependencies [5bfb5a5]
  - @yadad/runtime@0.17.0

## 0.15.0

### Minor Changes

- 0b65de0: Skipped states are no longer silent. `SkippedState` (runtime) gains `kind: "fault" | "limit"`: a fault is a state the grid could not build a valid sample for (a generated record that fails validation, no records could be generated); a limit is a declared limit of the grid (a dashboard cannot embed a dashboard, a view not among the documents, a series over a non-table, a value the field forbids). `checkViewStates` and `checkViewStatesReport` (testing) turn every fault skip into a failing result with the new check `grid-fault`, so `problems(results)` lists it. `StateCheckReport` gains `skippedStates` (`{ id, reason, kind }`), and the new option `maxSkipped` fails the report with `too-many-skipped` when the limit-skip count exceeds it.
  
  Upgrade: expect new `grid-fault` failures in hosts whose state checks used to stay green while states were skipped. They are real grid or validator bugs, so report them rather than skipping the check. Hand-built `SkippedState` values need a `kind`.
- 3feb34a: New test helpers `waitForRows(container, { view?, count?, rowSelector? })` and `waitForSettled(container)`. They wait (Testing Library `waitFor`, no timeouts) until nothing under the container reports busy (`aria-busy`, a loading quick filter, the series loading marker) and, for rows, until the view's rows are drawn. Use them instead of asserting right after a render or an action that loads.

### Patch Changes

- Updated dependencies [0b65de0]
  - @yadad/runtime@0.16.0

## 0.14.0

### Minor Changes

- 9543bfd: The state grid and the contract kit reach the RFC 0011 surfaces. A table with a reference quick filter now gets the `quick` axis (default applied or cleared), and the state's record set carries target records for the picker (one per reference value the generated rows hold, plus the filter's default), so the `quick-default` check covers it. A reference picker is not checked while the source is loading or failed. The action scenarios gain a check that a confirm with `subjectField` shows the record's subject line (`data-yadad-confirm-subject`); a component set or host that drops it is reported.

### Patch Changes

- Updated dependencies [3856559]
- Updated dependencies [ff70dc0]
- Updated dependencies [4a7c283]
- Updated dependencies [8501d2a]
- Updated dependencies [9543bfd]
  - @yadad/core@0.17.0
  - @yadad/runtime@0.15.0

## 0.13.1

### Patch Changes

- 53fa1d6: The calendar `done-missing` check counts only the entries a day cell draws: entries behind a day's "+N more" (`maxEntriesPerDay`) need no completion checkbox. Fixing labelled select validation made the state grid reach states it used to skip, which surfaced this false positive.
- 967c63a: `validateRecord(entity, values, { mode })` takes `"write"` (the default, unchanged: a `readOnly` value is refused) or `"stored"` (a `readOnly` value is accepted and a `required` one must be present, as in `recordJsonSchema`'s stored mode). `viewStates` validates its generated records in stored mode, so a record carrying a server-set `required` + `readOnly` id is no longer reported as "not valid": its states are no longer skipped silently, and a dashboard series widget keeps its `widget:` axis. A `field:<id>` axis for a `readOnly` field is offered like any other field's (a condition on a server-set field is still exercised), with values that are valid stored values.
- Updated dependencies [43ddfc9]
- Updated dependencies [967c63a]
  - @yadad/runtime@0.14.1

## 0.13.0

### Minor Changes

- 857c23d: `FormRenderer` takes `initialRows` (default 1, clamped to 1..50, the new `BATCH_ROW_CAP`) so a batch composer can start with several rows; "+ another" now stops at the cap. The runtime's state grid gives a batch form a `rows` axis (one row, three rows queued) and the form render carries `rows`; pass it to `initialRows`.
- 4bc846a: The state grid reaches the RFC 0010 states. A table whose quick filter declares a `default` gains the `quick` axis ("default applied", "default cleared"; `TableStateRender.quickDefaults`), and a table gains the `notice-info` and `notice-warning` source states (the state adapter's lists carry `notice`, and the new source value is part of `SourceState`). The checks gain `sort-offered` and `sort-missing` (a header is sortable exactly when the view and the column allow it), `notice-missing` and `quick-default`. A host with a hand-written table must draw the page notice, or skip `notice-missing`. The mock registry's text input renders `placeholder`.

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

## 0.12.1

### Patch Changes

- 0ff673e: `validateRecord` now enforces a text field's `maxLength` (RFC 0008 item 13c), counting code points, so record forms and action input (`validateActionInput`) refuse an over-long value before the round trip. The mock registry's text input carries `maxLength`. `recordJsonSchema` does not emit `maxLength` yet; docs/records-protocol.md lists it as a known difference.
- Updated dependencies [0ff673e]
  - @yadad/runtime@0.13.1

## 0.12.0

### Minor Changes

- d4ce13b: The state grid covers saved filters and the doneField toggle. Runtime: tables with `filters` get a `filter` axis and `savedFilter` on the render, and a calendar or board with `doneField` gets the `permission` axis so a disabled toggle is rendered. Testing: new state checks `saved-filter`, `done-missing`, `done-offered`; the contract kit gains Calendar and Board checks that a done toggle renders a checkbox named "Done: <label>"; the mock registry draws that shape.

### Patch Changes

- Updated dependencies [d4ce13b]
  - @yadad/runtime@0.13.0

## 0.11.0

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
- Updated dependencies [f918c21]
- Updated dependencies [afa08dd]
- Updated dependencies [e038f8b]
  - @yadad/core@0.15.0
  - @yadad/runtime@0.12.0

## 0.10.2

### Patch Changes

- 08db8af: `SeriesWidgetProps.aggregation` — the chart stops reading English (card 45g). The series widget told its component what the number was only as prose (`measureLabel: "Minimum weight"`), and `/git/yadad-components`' `measureFitsData()` sniffed the label's first word to decide whether the axis may start above the data — so a copy edit or a translation silently changed chart behaviour. The engine already knows (`measure.op`); the renderer now passes it as `aggregation: Measure["op"]` alongside the unchanged `measureLabel`. **Breaking for hand-implementers:** components that build `SeriesWidgetProps` by hand must add the required `aggregation` field; components that only receive it are unaffected. Consumer sets should switch `measureFitsData` to read `aggregation` (yadad-components card 19).
- Updated dependencies [78b0d67]
- Updated dependencies [37ff50e]
- Updated dependencies [08db8af]
- Updated dependencies [a13f16d]
- Updated dependencies [43eab04]
  - @yadad/core@0.14.0
  - @yadad/runtime@0.11.0

## 0.10.1

### Patch Changes

- e2ae6de: Ship CHANGELOG.md in every published tarball. The `files` arrays shipped `dist` and `src` only, so a consumer upgrading from the registry could not read the upgrade notes — only `@yadad/components` shipped its changelog.
- Updated dependencies [7345e6c]
- Updated dependencies [e2ae6de]
  - @yadad/runtime@0.10.1
  - @yadad/core@0.13.1

## 0.10.0

### Minor Changes

- d902a53: Series widgets get their own states. A `series` grid item on a dashboard adds a `widget:<itemId>` axis with `none`, `one`, `many` and a `partial` read (43a decision 7), and the state's `render.series` entry carries the records that make exactly that many groups — distinct `groupBy` values that still pass the view's filter and the entity's validation, dates spread over months when the widget buckets by month, the table padded past the aggregate cap for `partial`. A field that can show no group under the filter skips the widget with a reason instead of shipping an empty chart. The state adapter seeds those records over the collection widgets', so a series state's chart, computed through the adapter by `aggregateSeries`, shows the groups its axis picked.
- 9cad9a4: Series widgets get a mock and a contract. `mockRegistry.widgets.series` draws a group as a plain table — one row per group with its label and formatted text, notes for skipped records and a partial read — so engine tests and the state sweep can check `widgets.series` without the components repo. The contract kit gained `seriesChecks`: a registry that ships `widgets.series` must name it by its label, carry every group's label and text in the accessible tree (a chart of bars alone is decoration, not data), show its `measureLabel`, and survive `groups: []` and a gap bucket with no value without throwing or unmounting itself. A registry without the key is skipped, as every optional key is.

### Patch Changes

- Updated dependencies [6a45b28]
- Updated dependencies [d902a53]
- Updated dependencies [7a1e601]
  - @yadad/runtime@0.10.0
  - @yadad/core@0.13.0

## 0.9.0

### Minor Changes

- 7cb8c4a: `checkViewStatesReport(options)` reports what the state grid actually
  covered: `{ results, states, strategy, complete, axes, skipped }`. A green
  `checkViewStates` on a view with thousands of combinations may prove only
  a pairwise cover — above `limit` the grid is not every combination, and
  the results used to read like it was. `checkViewStates` keeps its
  signature and returns the report's `results`; `states` sizes test
  timeouts honestly.
- 7778f4b: `checkViewStates` / `checkViewStatesReport` gain `expectAxes`. A table
  whose last editable column disappears in a refactor loses its
  `permission` axis — and every locked-record state with it — and stays
  green with fewer states. Name the axes a view must cover and each
  missing id now fails as an `axis-missing` problem on the first result.
  A consumer pins its critical axes and the grid can no longer shrink
  silently.
- c0b470a: `console.warn` is now collected beside `console.error`: a warning whose
  message starts with `yadad:` — the renderer's own signal for wiring
  mistakes, like a reference column whose target entity was never passed —
  becomes a `yadad-warning` problem instead of scrolling past a green run.
  Other code's warnings reach the console untouched. A consumer's state
  checks now catch a page wired that way.

### Patch Changes

- 8c3051d: Testing README: the `checkViewStates` example now carries a complete
  `render` case for every view kind — form drafts, the calendar's
  `initialMode`/`initialAnchor` with `key`, the board's `initialGroupBy`,
  the dashboard's `initialTab` — builds its set with `documentSet`, and
  validates the page's slice with `validateDocuments`. Plus a "what state
  checks don't check" list. A consumer used to find these recipes by
  failing; the sample is a test in the renderer package, so it cannot rot.

## 0.8.2

### Patch Changes

- dca431a: `checkViewStates` no longer hunts for a tab button that cannot exist:
  when the viewer sees exactly one tab the dashboard renders no strip, so
  the state opener returns instead of failing with `no tab named … to
  open`. The case it guards is a viewer whose only visible tab is not the
  document's first — no current fixture has that shape; the guard is
  defensive. Sweeps of one-tab dashboards stay green either way.
- Updated dependencies [0c1d5ad]
- Updated dependencies [4a1c1bc]
  - @yadad/runtime@0.9.3

## 0.8.1

### Patch Changes

- 27b07f1: README documents the RFC 0007 test surface: the `action-offered` / `action-missing` and `diff-offered` / `diff-missing` state checks, `checkViewStates`' `timeZone` for generated datetime values, `act` on the state adapter, and the contract kit's optional `layout.Dialog` and `fields.datetime` checks.
- Updated dependencies [cb8579e]
- Updated dependencies [f8bad61]
  - @yadad/core@0.12.1
  - @yadad/runtime@0.9.2

## 0.8.0

### Minor Changes

- f34f54e: `checkViewStates` takes a `timeZone`, passed through to `viewStates` so generated `datetime` values render in a chosen zone instead of only the default UTC.

## 0.7.0

### Minor Changes

- d67034d: The confirm and input dialog (RFC 0007): pressing an action with `confirm` or `input` opens `layout.Dialog` — the renderer builds the content (the message, the input fields as FieldFrame plus the type's Input, an ErrorSummary, Cancel and Confirm), the component only provides the modal behaviour. Confirm validates with `validateActionInput` before the server sees anything, then calls `act` with Confirm disabled and "Working..." announced. A 400 keeps the dialog open and puts each `/input/<id>` issue on its field; 403/409/404 close it, show the view's ErrorSummary and reload (nothing merged, nothing retried); any other failure keeps it open with the message so the viewer can retry. Cancel and Escape never call `act`, and the modal returns focus to the pressed button. The 35f restriction is gone: every offered action is now pressable. `ButtonProps` gains the optional `tone: "danger"` (the mock renders `data-tone`), so a `danger` confirm reaches the Button.
- 1bec34b: The contract kit now checks the RFC 0007 components: a datetime Display must show the given text on an element carrying the stored instant, a text Display must mark a diff's additions and removals with `ins` and `del`, a Table must draw each row's actions as buttons named by their labels, disabled while pending, under an `actionsLabel`, and the Dialog must be modal, named by its label, and take focus on open and return it on close. Checks are only registered for the keys a registry provides. `describeActionScenarios` drives the dialog flows through one line of host wiring — press an action, answer the confirm and the input, and make the source refuse with 403 or go stale with 409 — found by role and accessible name, with no renderer import in the kit.
- 4f24577: The mock registry gains the RFC 0007 keys: `fields.datetime` (`<input type="datetime-local">`, a `<time>` Display), `layout.Dialog` (modal, focus in and back to the opener, Escape closes), action buttons on table rows (an `actionsLabel` column when any row has `actions`), board cards and calendar entries, and `<ins>`/`<del>` with hidden "added:"/"removed:" text on the text Display when it gets a `diff`.
- 3b15482: Record actions on tables (RFC 0007): a view's `recordActions` now reach the table on their own — no host prop. `useRecordActions` builds each row's `RecordActionItem`s with `availableActions`, presses run `adapter.act` with the record's last-read version as the guard, the row's buttons go gray while its record is in flight, a success announces "<label> done" and reloads the page, and a 403/409/404 shows the view's ErrorSummary and reloads. A data source that cannot run actions (`act` absent) or an action that needs a dialog the registry does not provide replaces the view with an ErrorSummary (`/dataSource`, `/layout/Dialog`). Until the action dialog lands, an action with `confirm` or `input` is not offered — it must never run without its confirmation. Boards and calendars reuse the same hook in their next cards. `@yadad/testing`: the state adapter now answers `act` like the working source it pretends to be (guard order as the memory adapter; writes obey the refused/conflict matrix), so views with `recordActions` state-check like every other view.
- d0853c2: `checkViewStates` now checks record actions and compare cells in every view state. A table, calendar entry or board card that offers an action the state withholds (`can.actions`, `lockedTo`, `visibleWhen`) — or hides one the state allows — is reported against `availableActions`. A compare column whose Display was handed no `diff` despite a neighbour, or a `diff` compared against nothing, is reported against `compareCells`. The fixture sweep covers `fixtures/valid` and `fixtures/valid-sets`, including the review and action sets.

### Patch Changes

- 48f10a8: Datetime fields in the viewer's zone (RFC 0007): every renderer takes an optional `formatting?: { locale?, timeZone? }` and passes it down (dashboard pass it to each embedded view). A datetime Display gets `text` from `formatDateTime` plus the stored instant for a `<time dateTime>`; the Input shows the local wall time (`instantToLocal`) and stores the instant back (`localToInstant`, DST-safe: an ambiguous local time is the earlier instant). A registry without `fields.datetime` still shows an `ErrorSummary` naming the key. `@yadad/core` gains the optional `DatetimeDisplayExtras.text`; the mock Display renders `text ?? value`. The quick filter gains a from/to range for `datetime`: the control is a text box, the typed local times convert through `instantRangeBounds` (the `to` end covers its whole minute), read in the viewer's zone.
- Updated dependencies [d67034d]
- Updated dependencies [48f10a8]
  - @yadad/core@0.12.0
  - @yadad/runtime@0.9.1

## 0.6.6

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

## 0.6.5

### Patch Changes

- d13f4cb: The mock registry gains a `datetime` field, so documents with datetime fields render in tests. The contract kit leaves the optional `fields.datetime` entry unchecked for now.
- Updated dependencies [d13f4cb]
- Updated dependencies [d13f4cb]
  - @yadad/core@0.11.0
  - @yadad/runtime@0.8.3

## 0.6.4

### Patch Changes

- 153018d: The contract kit's board checks now find the board and its columns by role and accessible name, as RFC 0005 describes them (a group named by the board label; each column a group or region named "<label>, <count> cards"; cards as list items inside their column), instead of looking for `data-testid="board"` and `data-testid^="column-"`. A component set no longer needs those test ids to pass.

## 0.6.3

### Patch Changes

- 869cd83: The README describes the current exports: boards, viewer facts and the state grid, with examples that type-check.
- Updated dependencies [869cd83]
- Updated dependencies [869cd83]
  - @yadad/core@0.10.1
  - @yadad/runtime@0.8.2

## 0.6.2

### Patch Changes

- b69d9e0: `checkViewStates` reports `mode-ignored` and `anchor-ignored` when a calendar state is in one mode or on one range but the rendered calendar shows another.
- 347d075: `checkViewStates` reports `group-by-ignored` when a board state is grouped by one field but the rendered board uses another.

## 0.6.1

### Patch Changes

- Updated dependencies [3d50d86]
  - @yadad/runtime@0.8.1

## 0.6.0

### Minor Changes

- a788d3d: `checkViewStates` checks the viewer axes of RFC 0006. It passes the state's viewer to form rules, and adds three checks found by wrapping the registry: `viewer-visibility` (tabs and table columns shown or missing against what the state's viewer may see), `editable-offered` (an inline edit, `onMove`, `movable: true` or an open handler offered where the viewer condition is false or the record is locked) and `editable-missing` (the reverse). A dashboard state on a tab the viewer may not see no longer fails with "no tab to open". The mock registry and contract kit are unchanged: components are not told about the viewer.

## 0.5.0

### Minor Changes

- 668fee0: Add `checkViewStates` and `problems`, exported from `@yadad/testing/state-checks`. They render every data and source state of a view with a `render` function the host passes in, and report states that throw, log a console error, show or lack a field against its `visibleWhen`, disagree with `requiredWhen` on the required marker, have an interactive element without an accessible name, or fail to load without a visible message.

### Patch Changes

- Updated dependencies [7aedd18]
  - @yadad/runtime@0.8.0

## 0.4.0

### Minor Changes

- 088510c: Add `BoardRenderer` (RFC 0005) and render `board` views in the dashboard `view` widget. It takes the same props as `CalendarRenderer` plus `groupBy` and `onGroupByChange` for host-controlled grouping (uncontrolled by default), loads cards and reference columns through the runtime, moves cards optimistically with `baseVersion` and reverts with an error and a live-region message on 400, 403 or 409. A registry without `layout.Board` gets an error summary. `@yadad/testing` gains a plain mock board (no drag) and board contract checks.
- 4017e95: Add `createStateAdapter(seed, options)`: a `DataAdapter` seeded with a view state's records (or a record list) that can load forever, fail every read with a message, refuse writes with a 400 (field error) or 403, or conflict on writes with a 409, and be switched while a test runs. Add `sourceStates(viewStates(...), documents)`, which adds a `source` axis (`ready`, `loading`, `error`, `refused`, `conflict`; only the ones that make sense for the view) to the data states from `@yadad/runtime`. `@yadad/testing` now depends on `@yadad/runtime`.

### Patch Changes

- ef2cfdb: The mock registry's board puts focus back on a moved card's "Move to…" action after the card is rebuilt in its new column, or put back by a refused move, so keyboard focus is no longer lost to the page.
- Updated dependencies [91a2d86]
- Updated dependencies [9ff56b5]
- Updated dependencies [b6a63f6]
- Updated dependencies [6a83b20]
- Updated dependencies [6a83b20]
  - @yadad/runtime@0.7.0
  - @yadad/core@0.10.0

## 0.3.1

### Patch Changes

- Updated dependencies [b7012ca]
  - @yadad/core@0.9.0

## 0.3.0

### Minor Changes

- ff5da2e: The mock registry now has a `layout.Calendar`: a plain, semantic month or week grid (day cells named by their full date, entries as buttons, a "Move to day…" control per movable entry, a polite live region), with no drag. The contract kit gains `layout.Calendar` checks (grid and day names, week, navigation and mode switcher, entries and `onOpenEntry`, "Move to day…" and `onMove`, live region and `aria-busy`, axe). The checks run only when the registry has a calendar, because the key is optional.

## 0.2.2

### Patch Changes

- Updated dependencies [524f917]
  - @yadad/core@0.8.0

## 0.2.1

### Patch Changes

- Updated dependencies [0d0c2d0]
  - @yadad/core@0.7.0

## 0.2.0

### Minor Changes

- 6ec0fed: The mock registry and the contract kit cover the `reference` field. `FieldSample` gains `inputExtras`, `displayExtras` and an optional `shown` text; custom samples must provide the first two.
- 624dcb6: The mock count widget shows the optional `text` prop, and the contract kit checks that a count component does.

### Patch Changes

- Updated dependencies [6ec0fed]
- Updated dependencies [7b3c167]
- Updated dependencies [696677d]
- Updated dependencies [de5d2d3]
  - @yadad/core@0.6.0

## 0.1.5

### Patch Changes

- Updated dependencies [e21c2e7]
  - @yadad/core@0.5.0

## 0.1.4

### Patch Changes

- Updated dependencies [3b26d75]
  - @yadad/core@0.4.0

## 0.1.3

### Patch Changes

- 12bb9fa: Each package now ships a short README describing what it is and linking to the repo README and ARCHITECTURE.md, so the published packages say what they are without opening the repo.
- Updated dependencies [12bb9fa]
  - @yadad/core@0.3.1

## 0.1.2

### Patch Changes

- Updated dependencies [4bb09dc]
  - @yadad/core@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [01ed46c]
- Updated dependencies [7ed972d]
  - @yadad/core@0.2.0

## 0.1.0

### Minor Changes

- 2535b59: Add number, boolean, select and date fields across the engine: document validation, record validation, rendering, mock components and the contract kit. Inputs get `describedBy` and FieldFrame an `errorId` so errors are linked to their input.
- 4e14c41: Add the contract test kit: `describeRegistryContract()` and `registryContractChecks()` check a registry's text field and FieldFrame (labelling, value round-trip, JSON type on change, clearing, aria-invalid, errors, Display, axe).
- 804f491: Add dashboards: a `dashboard` view kind with tabs and a grid of view and count widgets; `DashboardRenderer` and `DocumentSet`; `Tabs`, `Panel` and the `count` widget in the registry, mock registry and contract kit.
- dc3605f: Add `ErrorSummary` to the registry layout; the renderer uses it for setup and save errors.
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
