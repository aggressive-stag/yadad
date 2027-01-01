# RFC 0013: The one-UI round

- Status: Implemented (2026-12-31). Accepted 2026-12-27; every item is implemented or declined (G13, declined as an in-calendar control, is written up in item 19); see `## Decisions`.
- Touches: `core` (view `params`, a `{ "param" }` and a `{ "startOf" }` comparison value, `rowAction` targets and `label`, `FormView.initial`/`startFrom`/`record`, `ActionInputField.default`, `TableView.groupBy`/`emptyText`, `SubRecordSection.movable`, `NumberField.format`/`unitFrom`, `BatchOperations.update`, a `network` adapter error code; the validators, `describeContract`), `runtime` (resolving params, formatting and parsing numbers, batch updates, the state grid), `renderer` (one `params` prop, one `onOpen` callback, dashboard save events, form behaviour), `testing` (state checks, a protocol conformance suite), `editor` (the matching editors), `docs/records-protocol.md`, and the components repo (table headings, a text mode for number inputs, a layout probe).
- No `specVersion` bump. Every contract key here is optional and additive (D52), so each item ships alone.

## Summary

Two consumers, a workout log and a task app, are each replacing a hand-written UI with one built only from yadad documents, keeping everything the old UI does. Each walked its whole UI and listed what yadad cannot express. This RFC takes those gaps, plus the open proposals that bear on them, and decides each one. Every claim that yadad cannot do something was checked against `main` at `0be0937` on 2026-12-26; the ones that turned out wrong are listed near the end.

Most of the gaps come from one missing idea: **a value chosen while the app runs** (a day, an exercise, a list, a search text) that several documents follow. Items 1 to 4 are that idea and its three uses:

1. A view declares typed **params**. Its filters, starting values and calendar position read them. The host passes one object.
2. A row opens **any view**, by handing the host a view id and that view's params.
3. A new record **starts from** constants, params, or the latest record of a view.
4. A form edits **the record a param names**.

The rest are smaller and independent: grouped rows (5), moving checklist rows (6), number formats (7), units (8), calendar-tied dates (9), empty text (10), dashboard events (11), focus after an add (12), network errors (13), a protocol conformance suite (14), protocol wording (15), the layout probe (16) and stepper increments (17).

Nothing here moves authority: the server stays the only one, documents decide what the screen offers, and `can` and conditions only narrow it (RFC 0006). There are no string expressions, no templates, no free-form props and no component names in documents.

### 1. Params: a value chosen while the app runs

**Implemented** (cards 110a and 110b): the contract and runtime in `@yadad/core` 0.22.0 and `@yadad/runtime` 0.24.0; the renderer prop in `@yadad/renderer` 0.25.0, the state grid axis in `@yadad/runtime` 0.25.0 and `@yadad/testing` 0.18.0, and the editor in `@yadad/editor` 0.23.0.

**Source.** Both apps and a third consumer, a review UI.

- The workout log has a chosen day and a chosen exercise. The day's sets, the exercise's charts, its records table, its history and the form that logs a set must all follow them. Seventeen of its inventory rows wait on this.
- The task app has a page per list and a search box in the page header that filters whichever view is open.
- The review UI opens tables already filtered from a link.

All three get there today by copying a document in host code and writing the value into the copy. The review UI has about 138 lines for it, and the task app plans about 20 more for its list page.

**Problem.** A condition can compare a field with a constant or a relative date, and nothing else. A cloned document does work: `count`, `stat` and `series` read their table's `filter`, so a cloned set narrows charts too. But a clone is invisible to the validator, the editor and the state grid. A table built to show one exercise looks, on paper, like a table of every exercise.

**Options.**

- (a) **Declared params.** A view lists the values it needs. The host passes them by id.
- (b) **Separate renderer props**: `filterValues` for tables, `initialValues` for forms, `anchor` for calendars, and a map of all three per dashboard item.
- (c) **Viewer facts.** Add facts such as `day` to the viewer document.
- (d) Keep cloning, and document the pattern.

| | (a) params | (b) props | (c) facts |
| --- | --- | --- | --- |
| Contract keys | one list, one value shape | none | none new, but facts change meaning |
| Renderer props | one, the same on all five renderers | at least three, plus per-item maps on dashboards | none |
| Several documents follow one value | same id, checked | the host repeats the value for each | yes |
| The validator sees that a view needs a value | yes | no | yes |
| A forgotten value | "Exercise: nothing chosen yet.", no query | silently shows every record | silently uses the default |
| Open values (a date, a record id, typed text) | yes | yes | no: facts are closed lists of 2 to 8 values so that the grid can list them (D27), and filters refuse them |

**Recommendation.** (a). (b) is less contract, and for one table it would be enough. It loses on the row that matters most: with props, a missing value *widens* what is shown, and nothing can detect it. (c) is the wrong tool: a fact says who is viewing, is a closed list, and is deliberately refused in filters.

RFC 0010 decision 4 said no host-controlled `filterValues` "for now". The new evidence is that three consumers now clone documents for this, and that most of the uses are not quick filters. This item still adds no `filterValues`.

**The contract.**

```json
{
  "kind": "table", "specVersion": 10, "id": "exercise_sets", "entity": "set", "revision": 1, "dataSource": "default",
  "params": [
    { "id": "exercise", "label": "Exercise", "type": "reference", "entity": "exercise" },
    { "id": "day", "label": "Day", "type": "date", "default": { "daysFromToday": 0 } },
    { "id": "search", "label": "Search", "type": "text", "optional": true }
  ],
  "columns": [{ "field": "weight" }, { "field": "reps" }],
  "filter": { "op": "and", "conditions": [
    { "op": "eq", "field": "exercise", "value": { "param": "exercise" } },
    { "op": "eq", "field": "date", "value": { "param": "day" } },
    { "op": "contains", "field": "notes", "value": { "param": "search" } }
  ] }
}
```

- `params` is allowed on all five view kinds. Each has an `id`, a `label` and a `type`: `text`, `number`, `boolean`, `date`, `datetime` or `reference` (with `entity`). A `text` param may also be compared with a select field. `time` and `tags` are left out until someone asks.
- A param is in one of three states. **Required** is the default. **With a `default`**, it is never missing. **`"optional": true`** means it may be unset. `default` and `optional` together are refused.
- `{ "param": "<id>" }` is a comparison value beside `{ "daysFromToday" }`. It works in `eq neq gt gte lt lte contains`, in a view's `filter`, in named `filters` and in a widget's `filter`. The runtime replaces it before any query, exactly as it does relative dates, so **no adapter or server ever sees one**.
- A quick filter's `default` may be `{ "param" }`, or have one in `from` or `to`. The param sets where the filter starts, and the viewer can still change or clear it. This is what a link to a filtered table needs.
- A calendar may say `"anchor": { "param": "day" }`. It opens on the period holding that day and moves there when the param changes. Previous and Next stay the viewer's and do not write the param.

**The host side.** One prop, the same on every renderer:

```ts
readonly params?: Readonly<Record<string, string | number | boolean | undefined>>;
```

A view reads the ids it declares and ignores the rest, so a host can keep one object for the whole page and pass it everywhere. There is no `onParamsChange`, because in this round nothing inside a renderer changes a param. A param control on a dashboard would add it (see "Not in this round").

**Where they are declared.** On each view, not in one document for the whole set. Whether a param is required differs by view, a view stays readable and previewable alone, and the validator already works per view. The cost is that `day` is declared several times. The set check covers the places where declarations meet: when one view embeds or opens another (a dashboard widget, `addForm`, `editForm`, `startFrom`, `rowAction`), **values pass by id**. The outer view must declare every param the inner one requires, with the same type.

**A missing value.**

- *Required and missing:* the view sends no query and shows "Exercise: nothing chosen yet." (the param's `label`). A dashboard shows it once, not per tile.
- *Optional and unset:* the comparison is dropped. So that dropping only ever has one meaning, an optional param is legal only at the top of a filter or directly inside `and` conditions from the top. Inside `or` or `not` it is an error, because there "drop it" could mean everything or nothing.
- *Wrong type* (a mangled link): treated as missing, with a console warning. It never reaches a filter.
- An empty text counts as unset.

**When a value changes.** Tables go back to page 1 and drop their cursor stack, as they do for a quick filter. The viewer's sort and other quick filters stay. A form with unsaved input is covered in item 3.

**The URL.** The host owns it, as it does for `drill` and `tab`. The runtime exports `parseParams(view, text)`, which turns a map of strings into typed values and lists the ones it refused, and `formatParams(values)` for the way back. Where they sit in the address is up to the host.

**Checked statically.** An undeclared param; a type that does not match the field (a reference must have the same target); a param nothing reads (a warning, like an unused viewer fact); an optional param inside `or` or `not`; a required param an outer view does not supply. **Not checkable:** whether the host really passes a value. That is why missing is a visible state.

**State grid.** One axis, `params`, however many a view declares: all given; optional ones unset; a required one missing. One axis keeps the pairwise grid inside its 24 states. `checkViewStates` passes sample values that match its seeded records.

**Editor.** A params panel on each view. The condition builder offers the params of the matching type beside a fixed value.

**Components.** None.

**Host code.** Review UI: about 138 lines. Task app: about 20 (the list page), and it gets its header search back. Workout log: the document-cloning half of its day navigator; the buttons themselves stay in the shell.

**Size.** Two cards: core and runtime, then renderer, testing and editor.

**Decided while building the contract and runtime half (card 110a).** Where the text above is silent, this is what shipped:

- *Limits.* A view declares at most 12 params, a label is 1 to 80 characters, a `text` value is at most 500 characters and a `reference` id at most 200. They keep a link from carrying a megabyte into a filter, a draft key or a query string. A longer value is refused, never cut.
- *Wrong type* is missing even when the param has a `default` or is `optional`, not only when it is required. Falling back to the default, or dropping an optional comparison, would show other data than the link asked for. `resolveParams` lists such ids in `rejected` so a renderer can warn once.
- *Where a param is read.* Only the filters above, quick filter defaults and a calendar's `anchor`. A form item's `visibleWhen`/`requiredWhen`, an action's or a table's `editVisibleWhen`, and every viewer condition refuse a `{ "param" }`, and `evaluateCondition` never matches a condition that still holds one (not even an `or` with a true branch).
- *Dropping.* "From the top" means through nested `and`s: `and` inside `and` is still droppable, an `and` under an `or` or `not` is not. An `and` whose every comparison was dropped is dropped itself, so it can leave no filter.
- *A quick filter default* may be `{ "param" }` as a whole for text, select, boolean and reference fields; number, date and datetime ranges read a param only in `from` or `to`; time and tags fields take none.
- *Passing by id* also covers the table behind a `count`, `stat` or `series` widget, and `rowAction.open`. An inner param with a `default` or `optional` needs no declaration outside; one the outer view does declare must have the same type (and the same entity for a reference) even then.
- *Unresolved is never wider.* Every query path that has not been given resolved params (the renderers until card 110b) turns a filter that still holds a `{ "param" }` into one that matches nothing (a `count`, `stat` or `series` figure is refused with an error instead, since 0 would read as a real number), warns once on the console, and an unset quick filter default or anchor is left at its usual start.
- *`parseParams(view, text)`* takes a plain object, `URLSearchParams` or a `Map`, reads only declared ids (so `__proto__` and `constructor` in the address are ignored, and a declared id named like one is a plain own value), and lists each refused id as `repeated`, `too-long` or `invalid`. Numbers must be plain decimals (no hex, spaces or `+`); dates must exist; instants must be in the stored form. `formatParams(values)` is its inverse.
- *The unused-param warning* is raised by `validateDocuments`, not `validateDocument`, because passing a param down to another view counts as reading it.

**Decided while building the renderers, the state grid and the editor (card 110b).**

- *Typed text when a value changes.* It is never dropped without a word and never written to another record. An open inline row edit stays if its record is still listed. If it is not, the edit closes, the values are set aside for that record (and saved to the draft store, if the host gave one), a status line says so with a "Discard changes" button, and the edit comes back when the record is listed again. A form keeps its input, also while a param is missing (it is hidden, not thrown away); it is a new record, so there is no wrong one to write to. An open edit form and an open record-action dialog stay open and write to their own record.
- *A required param goes missing after the view was shown.* The view stays mounted but hidden, with its effects stopped, so what the viewer had (sort, quick filters, an open drill level, typed text) is there when the value returns. A view that was never ready mounts nothing.
- *Relative defaults* are worked out when the view opens, and again when a given value or `now` changes, so a render can not move "today" and re-read by itself.
- *An optional param that is set* counts as a filter for the empty text ("No records match the filters.").
- *A dashboard* passes the values it resolved (its defaults included) to the views it places, and each resolves its own.
- *State grid.* A param's sample value is today for a date, the grid's instant for a datetime, the default or a fixed sample for the rest. Embedded views use the samples; only the outer view has the `params` axis.
- *Editor.* A param's id and type are fixed once added. A dashboard will not remove a param a placed view requires.

### 2. A row opens any view

**Implemented** (card 110e): `@yadad/core` 0.23.0, `@yadad/runtime` 0.26.0, `@yadad/renderer` 0.26.0, `@yadad/testing` 0.19.0 and `@yadad/editor` 0.24.0.

**Source.** The workout log: pressing an exercise opens its logging screen for the current day; pressing a calendar entry opens that day. The task app: pressing a list opens its page. Separately, the review UI has 33 lines of CSS that hide the generated "Open … — …" button text and paint its own word, and the workout log reported the same text reading badly.

**Problem.** `rowAction.open` accepts table views only. Hosts listen to `onDrillChange` and reroute it.

**Options.**

- (a) `rowAction` may open any view by filling that view's **params**. The renderer reports the target and the host shows it.
- (b) The renderer shows forms, dashboards and calendars in place, as it does tables today.
- (c) `rowAction.route`, a string the host understands.
- (d) A general `onRowPress(record)` callback.

**Recommendation.** (a). (b) turns the table renderer into a router with a stack of unlike things. (c) puts a name in the document that nothing can check. (d) hides from the document what a press does. In (a) the target is a view id, which the validator can look up, along with every param it needs.

**The contract.**

```json
"rowAction": { "open": "track", "label": "Log sets", "bind": [{ "field": "exercise", "param": "exercise" }] }
```

- A binding is `{ field, to }` as today, or `{ field, param }`. One action uses one kind.
- **`to`**: unchanged. The target is a table, and it opens in place with Back.
- **`param`**: the target may be any view, and the host shows it. The renderer calls `onOpen?: (target: { view: string; params: ParamValues }) => void`, a new prop on the table, calendar, board and dashboard renderers. `params` holds the bound values plus any param the two views share by id, so `day` carries over without being bound.
- The pseudo-field `"id"` binds to a reference param on the row's own entity.
- `mode` is refused with `param` bindings, and these opens do not count towards the drill-chain limit.
- With no `onOpen`, rows are plain and the console says why. A button that does nothing is worse than none.
- A row whose bound field is empty has no button if the target param is required.
- `label` is fixed text, 1 to 40 characters, for both kinds. The accessible name still names the record: `Log sets — Squat`. Without `label` the text is what it is today. Record values inside the label are refused, as they were for `confirm.message`.

This also covers opening one known record: bind `id` to the reference param that a form's `record` reads (item 4).

**Running an action from a row press** is declined. The workout log has it today (tap anywhere on a set to tick it), so this is a small loss there: the same tick takes a press on a button. A row that writes when touched is easy to trigger by accident, one-press `recordActions` already do the job with a visible control, and only one consumer asks. If the button proves too fiddly in real use, that is the evidence to reopen this.

**State grid.** None new. The checks pass an `onOpen` and assert that it receives every param the target requires.

**Components.** None; the row button exists.

**Host code.** Review UI: 33 lines of CSS. Both apps: the `onDrillChange` rerouting they would otherwise write.

**Size.** One card, after item 1.

**Decided while building (card 110e).**

- *Components are not quite "none".* A button's name and its visible text were one string, so `ButtonProps` gains `text`: `label` stays the accessible name ("Log sets — Squat") and `text` is what is drawn ("Log sets"). A component set that ignores it draws the whole name. `CalendarEntry` and `BoardCard` gain `openable: false` (this record has nothing to pass, so draw no open control) and `openLabel` (the control's name when the action has a `label`). There the whole entry is the control, so no fixed text is drawn.
- *Which record a labelled button names.* The first shown column as a person reads it (a reference by its label), else the entity id.
- *A value of the wrong type* for its param, bound or shared, means no control on that row, optional param or not, with one console warning per param. Leaving it out would let the target's default stand in and show other data.
- *A required param an outer view declares `optional`* does not count as supplied for a `param` action: a row press has no other source, so `validateDocuments` refuses it.
- *`"id"`* fills only a reference param on the row's own entity, not a text param.
- *Forms* read no params until items 3 and 4, so a form param that a row action binds is not reported as unused.
- *The console warning* for a missing `onOpen` is given once per mounted view.
- *The state checks* pass `context.onOpen`, press one offered row and report `open-target`.
- *Editor.* The row action panel is one component for all three views; setting an action keeps its `label` and `visibleWhen`.

### 3. What a new record starts with

**Source.** The workout log: the form starts from the last set's weight and reps, and keeps them after a save, so the next set is one press. The task app: a task added on a list's page belongs to that list. The workout log also has an action whose date input should start at today.

**Problem.** A create form always starts empty and returns to empty after a save. An action's inputs do too.

**Options.**

- (a) `initial` on the form: fields and their starting values, which may be constants, relative dates or params.
- (b) An `initialValues` prop on `FormRenderer`. It does not reach a form inside a table's `addForm` or a dashboard.
- (c) `default` on the entity's field. The same field needs different values on different screens, and it would raise the question of whether servers must apply it.
- For keeping values after a save: (d) `"afterSave": "keep"`; or (e) `startFrom`, which copies fields from the first record of a table view.

**Recommendation.** (a) and (e). `startFrom` closes both halves of the workout log's need with one key. The form starts from the last set, and after a save *the record just saved is the last set*, so the values stay. (d) would keep them after a save but leave the first set of the day, and the seeding code in the host.

**The contract.**

```json
{
  "kind": "form", "specVersion": 10, "id": "log_set", "entity": "set", "revision": 1, "dataSource": "default",
  "params": [
    { "id": "exercise", "label": "Exercise", "type": "reference", "entity": "exercise" },
    { "id": "day", "label": "Day", "type": "date", "default": { "daysFromToday": 0 } }
  ],
  "initial": [
    { "field": "exercise", "value": { "param": "exercise" } },
    { "field": "date", "value": { "param": "day" } }
  ],
  "startFrom": { "view": "last_sets", "fields": ["weight", "reps"] },
  "sections": [{ "id": "main", "items": [{ "field": "weight" }, { "field": "reps" }] }]
}
```

- Both apply to **creating only**. A form editing a record ignores them.
- `initial[].value` is a constant, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` (item 9) or `{ "param" }`, and must fit the field.
- `initial` may name a field **the form does not show**. It is then saved with the record. That is how a set gets its exercise without a picker.
- `startFrom.view` is a table view over the same entity. The form reads its first record, using the view's own filter, params and sort, and copies `fields`, all of which the form must show. No record means nothing is copied. A failed read leaves the fields empty and does not block the form.
- Starting values the person leaves alone are saved like typed ones. After a save the next record starts from the record just saved; see "Decided while building `startFrom`" below.
- `initial` wins over `startFrom` for the same field. In a batch composer both apply to every new row.
- An action's input field gets `default`: a constant or a relative value. Params are not allowed there, because actions belong to the entity and an entity has no params.

**A param that changes while the form has unsaved input.** Two rules, depending on whether the person can see the field:

1. **The field is on the form.** Its starting value is a suggestion. It follows the param, or a late `startFrom` answer, until the person changes the field. After that nothing overwrites it.
2. **The field is not on the form.** Its value is part of *what the form is about*. If it changed underneath, a weight typed for one exercise would be saved for another. So a change makes it a different form, as handing `FormRenderer` a different `record` does today. The unsaved input is set aside under its old values and returns when the person goes back. With a draft store it goes there. Without one the form keeps it in memory while mounted. Nothing typed is dropped silently, and nothing is saved to the wrong place.

Only a new value from the host counts as a change. A relative value is worked out when the form opens and after each save, so a form left open over midnight does not change under the person typing.

For rule 2 the draft key gains the hidden starting values. A form without hidden starting values keeps today's key, so existing drafts still load.

**State grid.** The `fill` axis gains "started": the form as it opens with its starting values.

**Components.** None.

**Host code.** Workout log: about 30 of the 50 lines in its seeding and copy row. The rest is a button on an empty day, where there is no record for an action to run on; that stays in the host. Task app: the list picker the form would otherwise need. No lines, but one fewer choice for each task added.

**Size.** One card for `initial` and the unsaved-input rules, one for `startFrom` and the action default.

**`initial` is implemented** (card 110g): `@yadad/core` 0.25.0, `@yadad/runtime` 0.28.0, `@yadad/renderer` 0.29.0, `@yadad/editor` 0.26.0, `@yadad/testing` 0.21.1.

**Decided while building `initial`.** Where the text above is silent or wrong, this is what shipped:

- *Values.* A tags field takes a list of strings. The validator refuses a read-only field, a value the field could never be saved with (type, options, limits, step, an unticked required box the form does not show), an empty value and a param of the wrong type. A relative value against a field's `min` or `max` is not checked: it may fit on one day and not on another.
- *Not on the form.* For rule 2 this means: no item, or an item with a `visibleWhen`, since the person may not be seeing it. Only values from a `{ "param" }` count: a constant or a relative value is the document's own, and putting it in the key would hide a draft whenever it changed, or the next morning. A relative param `default` the host does not give is such a value too, also when a dashboard or table passes it down, and it is held from when the form opened or last saved. An unset optional param adds nothing to the key.
- *The key* is the store's record id `new:[["<field>",<value>],...]`; without such values it stays `new`. A form that gains a hidden starting value does not load its old `new` draft while the param is set: nobody knows which value it was typed for. It loads where the param is unset.
- *Emptied.* A starting value the person empties stays empty, and nothing is sent for the field.
- *The viewer.* A field whose `visibleWhen` can never hold for this viewer gets no starting value. A field hidden by the record's values keeps it unless `clearWhenHidden`.
- *Editing.* A record form needs no param that only `initial` reads, and a table with only an `editForm` need not declare it.
- *Put back.* A field put back to the value it was loaded with (or to its starting value) stops counting as typed, in edit forms, row edits and checklist rows. Empty text, an empty list and no value are one; for a checkbox so is unchecked; datetimes are compared to the minute. In a row or checklist edit an untouched field shows the value the edit holds, not one read since.
- *Two forms of one view* share a draft when their keys are equal, and the last to type wins. A form clears only a draft it wrote or restored itself.
- *A save still out* when the value changes clears or reports the old value's input, not what is on screen. What is typed while a save is out stays.
- *State grid.* The `fill` axis gains `started` for a form with `initial`; in `empty` the fields with a starting value are emptied. A state's `values` are what was typed.

**`startFrom` and the action default are implemented** (card 110h): `@yadad/core` 0.27.0, `@yadad/runtime` 0.30.0, `@yadad/renderer` 0.31.0, `@yadad/editor` 0.28.0.

**Decided while building `startFrom`.**

- *After a save* there is no second read. The write answers with the record, so the form starts from that: it cannot flash empty, a slow or failed read changes nothing, and a record another person saved in between does not replace what was just saved. Only when the saved record does not match the view's filter (another choice in a picker the view reads by param) does the form keep what it showed and read again.
- *Reading again.* A new value of a param the view reads, and a new `reloadKey`, read again. A dashboard changes a form's `reloadKey` for writes in other widgets only.
- *A late answer* changes only fields the person has not changed and is not in. A field typed in and emptied before the answer stays empty.
- *A param change* drops what was copied for the old value at once, so it is never shown, or saved, under the new one.
- *`initial` wins* where it has a value; with an unset optional param the copied value is used.
- *Values.* Only what the field would take today: a removed choice, a number outside the limits or step, a reference that resolves to nothing and an empty value are not copied; nor is a field the viewer can never see. A copied value in a field the record's rules hide is not sent. The server's `can` on the record read is not consulted: it is about writing that record, not a new one.
- *Double press.* With `startFrom` the next form is ready to save, so a second submit within 500 ms with nothing changed between is ignored, and focus returns to the pressed button after the write (a browser drops it while the button is disabled).
- *Action defaults* take `startOf` too. A default left alone is sent; an emptied one is sent as `null`, as any emptied input is.

### 4. A form for one known record

**Implemented** (card 110i): `@yadad/core` 0.29.0, `@yadad/runtime` 0.32.0, `@yadad/renderer` 0.33.0, `@yadad/editor` 0.30.0 and `@yadad/testing` 0.24.0.

**Source.** The workout log: a settings form (one record per person), and one exercise's details on a tab. Any detail page has the same need.

**Problem.** `FormRenderer` edits only a record the host has already loaded, and a dashboard cannot pass one at all. The workout log writes about 25 lines to load a record, handle failure and reload it.

**Options.** (a) `FormView.record: { "param": "<id>" }`, naming a reference param. (b) A `recordId` prop on `FormRenderer`: smaller, but it does not work inside a dashboard. (c) A table with one row and `editForm`: works today, and is a table where there should be a form.

**Recommendation.** (a). It is item 1 used once more.

```json
"params": [{ "id": "exercise", "label": "Exercise", "type": "reference", "entity": "exercise" }],
"record": { "param": "exercise" }
```

- The param must be a reference to the form's own entity. The form loads it with `findOne`, which every adapter has.
- Required and missing: "Exercise: nothing chosen yet." Optional and unset: the form creates, so one form can serve "new" and "edit".
- Not found: "This record no longer exists.", with no form.
- Refused with `"repeat": "batch"`. A `record` prop from the host still wins.
- For settings, the server serves one record under an id the host knows, and the param's `default` can carry that id.

**State grid.** The `params` axis covers given and missing. `checkViewStates` gains a "record not found" source state.

**Components.** None. **Host code.** Workout log: about 25 lines. **Size.** One small card, after item 1.

**Decided while building (card 110i).** Where the text above is silent, this is what shipped:

- *What else a form may say.* `initial` and `startFrom` are allowed only with an optional record param, the only case in which the form creates; an `initial` value that reads the record param is refused. `visibleWhen`, `requiredWhen` and `subRecords` combine with `record`. A form has no record actions.
- *Opened from a table.* `editForm` may name a form with `record`: the row is the record and the table need not declare the param. `addForm` may only when the param is optional, and the renderer leaves it unset, so Add creates whatever the page has chosen.
- *Typed input.* One form is kept per record. A form with unsaved input, checklist text included, is hidden when the param names another record and shown again with its own.
- *Read again* (`reloadKey`, Retry, a form shown again, another widget's write on a dashboard): a change to a field the person has typed in is never adopted unseen. The form keeps the version it held, so a save is a conflict, and offers the latest.
- *Gone while typed in.* The form stays so the text can be copied, offers no save, and can be discarded.
- *`can`.* A withheld field is shown as not editable and never sent, and `can.update: false` offers no Save. This holds for every form that edits a record, `editForm` included, which did not read `can` before.
- *State grid.* Besides "record not found", a form with `record` has the loading, failed and conflict source states, and the record-locked permission state.

**Follow-up, implemented (card 110u).** A *restored* draft keeps the same guarantee as an open form. Beside each typed field of an existing record a draft keeps what the field held when it was typed over (`Draft.was`), and on restore a field someone else changed shows both values, with nothing saved until "Load the latest version" is pressed. A change to another field is taken over quietly, and someone else setting exactly what was typed is no conflict. A draft written before this release holds no such values: when the record's version differs, every typed field that differs from the record asks the same question, saying it cannot be told whether someone changed it. `@yadad/runtime` 0.35.0 and `@yadad/renderer` 0.36.1.

### 5. Rows under headings

**Implemented** (card 110j): `@yadad/core` 0.30.0, `@yadad/runtime` 0.33.0, `@yadad/renderer` 0.34.0, `@yadad/editor` 0.31.0 and `@yadad/testing` 0.25.0. The components release that draws it (yadad-components card 52) is `@yadad/components` 0.54.1.

**Source.** The workout log: a day's sets under each exercise, and an exercise's history under each day. The task app does not need it.

**Problem.** A table is flat. A board groups, but puts groups side by side, and only by select, boolean or reference fields.

**Options.** (a) `groupBy` on a table: rows stay one paged query, sorted so that groups are together, with a heading where the value changes. (b) Load every row and group on the client: headings could show counts, but paging is gone. (c) A list of small tables, one per group: a query per group.

**Recommendation.** (a).

```json
"groupBy": { "field": "exercise", "orderBy": "exercise_order", "dir": "asc" }
```

- `field` may be a text, select, boolean, date, number or reference field. Its value is the heading, drawn by the field's own display.
- `orderBy` (default: `field` itself) is what the groups are sorted by, and `dir` is its direction. The query's sort is `orderBy`, then `field`, then the viewer's or the document's sort. So **column headers sort within groups**.
- A reference cannot be a sort key, so grouping by one needs an `orderBy`. `field` is then left out of the sort.
- Refused with `sortable: false`, because the server then has one order and cannot promise that groups are together.
- Empty values form the last group, headed "None".

**What a heading means across pages.** A heading says "the rows below have this value". It does not say "this is the whole group". When a group runs over a page break, the next page opens with the same heading marked "(continued)". To know that, an offset page reads one extra row before it, which `compare` columns already do, and a cursor page remembers the last value of the page it came from.

For the same reason **headings carry no counts or totals**: a page cannot know them. A server field or a `stat` can.

Headings are drawn from the rows as they arrive. If a server returns groups split apart, the heading appears twice. That is ugly but never false.

**State grid.** A `groups` axis: one group; several; a page that starts with a continued group.

**Components.** Yes. `TableProps` gains `groups?: readonly { id, heading, firstRow, continued }[]`. The table draws one `tbody` per group with a `th scope="rowgroup"`. A components version that ignores the prop shows a flat table **without** the headings, so an app needs the matching components release before it uses the key.

**Host code.** None exists yet; without this the workout log would build both screens by hand. **Size.** One engine card, one components card.

### 6. Moving a checklist row

**Implemented** in core 0.26.0, runtime 0.29.0, renderer 0.30.0, editor 0.27.0 and testing 0.22.0 (card 110m). The bullets below say what was built; "Decided while building" says where it goes beyond the first text.

**Source.** The task app: move a step up or down.

**Problem.** `orderField` sorts a checklist and nothing writes it. New rows are created without an order value, so they sort last only because empties do.

**Options for the write.**

- (a) **Two updates**, swapping the two values. If the second fails, two rows share a value and the order is undefined. It is worse where records share a version, which the protocol allows: the first write makes the second one stale *every time*.
- (b) **One update**, to a value between the neighbours. One write cannot half-fail, but it needs fractions. The task app stores a whole number, and repeated moves into one gap run out of precision.
- (c) **`update` in the batch request**, all or nothing like the rest of `_batch`.
- (d) A server action per move. It works, but each server invents its own.

**Recommendation.** (c). It is the only one with no half-way state, and it is a general hole: `_batch` can create and delete but not update.

**The contract.** `"movable": true` on `subRecords`. It needs `orderField`, which must not be `readOnly` and must accept whole numbers from 1. In the protocol:

```jsonc
{ "entityRevision": 3, "update": [ { "id": "s1", "values": { "order": 2 }, "baseVersion": "7" },
                                   { "id": "s2", "values": { "order": 1 }, "baseVersion": "4" } ] }
// 200 { "created": [], "deleted": [], "updated": [Record, Record] }
```

- `baseVersion` is required on each update. Every `baseVersion` is compared with the records **as they were before the batch**, so records that share a version do not conflict with each other.
- The order is deletes, updates, creates. An id that appears twice is a `400`. Error paths are `/update/1/baseVersion` and `/update/1/values/order`.
- An older server may ignore `update` and answer `200`. So the client requires `updated` to list exactly the ids it sent, and otherwise reports that the server cannot reorder.
- `DataAdapter.batch` gains optional `update` and `updated`. The built-in adapters implement them.

**On screen.** Each row has Move up and Move down. There is no dragging in this round.

- If the rows have distinct order values, the move exchanges the two. If some are empty or equal, the rows are numbered from 1 and only the changed ones are sent.
- Focus stays on the button pressed, or goes to the other one at either end. The new position is announced.
- With `movable`, a new row is created with the highest order plus one.
- **On a conflict nothing was written.** The list reloads and says so: "This list was changed elsewhere, so nothing was moved."
- The buttons are not drawn for a row whose `can.fields` refuses the order field, or on a list cut off at 500 rows.

**Decided while building.**

- The field must not have a `max`, a `min` above 1 or a `step` that skips a whole number. "Appears twice" covers an id twice in `update`, or in `update` and `delete`; two deletes of one id are left as they were.
- The moved row and the row it passes are always part of the write, the one whose value already fits with empty `values`, so a change or a delete of either is a conflict and not a half-true move. A passed row the viewer may not write is left out when its value does not change.
- A server that does not know `update` can also answer `404` (no `_batch`) or `405`. The HTTP adapter reads a `404` that names no item as "cannot update", and protocol backends name the item (`/update/<index>/id`) for a record that is gone.
- The list is read again after every move, saved or not: it brings what others did, and new versions where records share one. Nothing is shown as moved before the answer, and no second move starts before the read.
- No answer at all is not a refusal: the message says the move may not have been saved.
- A new row gets no position while some row has none, since "highest plus one" would put it above the empty ones.
- A backend may take only some of create, delete and update in `_batch`, and refuses the others with a `403`.

**State grid.** None new; the checks add a refused move. **Components.** None; the checklist uses the registry's buttons. **Host code.** None yet; without this the task app keeps its hand-written step list. **Size.** One card, about eight commits.

### 7. How a number is written

**Implemented** (card 110k): `@yadad/core` 0.28.0, `@yadad/runtime` 0.31.0, `@yadad/renderer` 0.32.0, `@yadad/editor` 0.29.0 and `@yadad/testing` 0.23.0. The components release that draws it (yadad-components card 53) is `@yadad/components` 0.55.0.

**Source.** The workout log: times as `22:15`, weights as `150.0`, distances as `2.40`. Its server sends extra text fields for display, which cannot be edited.

**Options.** (a) `format` on the number field, formatted and parsed by yadad. (b) A `duration` field type: a new type in every switch, for what is still a number. (c) Server text fields: display only.

**Recommendation.** (a).

```json
{ "id": "duration_s", "type": "number", "label": "Time", "min": 0, "step": 1, "format": { "duration": "seconds" } }
{ "id": "weight", "type": "number", "label": "Weight", "step": 0.5, "format": { "decimals": 1 } }
```

- `format` has exactly one key. `decimals` is 0 to 6. `duration` names the **stored** unit, and `"seconds"` is the only value for now.
- The stored value and the wire do not change: a number, checked by the same `min`, `max` and `step`.
- It applies wherever the field is drawn: cells, forms, row edits, quick filters, action inputs, calendar entries and board cards with their names, conflict messages, and stats and series using `min`, `max`, `sum` or `avg` of the field. Not to counts or products.

**`decimals` is display only.** It never rounds what is stored, and a stored value is never shown rounded either: it is the fewest digits after the decimal mark, and a value with more (`1.005` with 1) is shown in full, so that what is read is what is stored and reading it back gives the same number. A `sum` or `avg` is computed, not stored, and is rounded to `decimals`. An input shows the full stored value, so opening and saving a form cannot change a number.

**Locales.** A number is written and read in the viewer's locale: its decimal mark, grouping and digits. The box shows no grouping; typed grouping must be where the locale puts it, so that `1,5` in `en-US` is refused and not read as 15. Spaces count as grouping, and any minus sign and the digits of any script are read. Text that would not be kept exactly (too many digits) is refused.

**`duration`, exactly.** Displayed as `mm:ss`, or `h:mm:ss` from an hour up: `00:05`, `22:15`, `1:02:05`. The parser accepts, after trimming spaces:

| Typed | Meaning |
| --- | --- |
| `m:ss`, one or more digits before the colon | minutes and seconds; `90:00` is 5400 |
| `h:mm:ss`, one or more digits before the first colon | hours, minutes, seconds |
| nothing | empty |
| anything else | an error: "Write minutes and seconds, like 1:30." |

- After a colon there are exactly two digits, 00 to 59. `1:5` is refused, because it could be 1:05 or 1:50.
- **A bare `90` is refused.** Some people mean seconds and some mean minutes, and a silent guess stores a wrong number. The workout log reads it as seconds today, so this is a small loss for its users in exchange for never being wrong.
- Everything the display prints for a valid value is accepted back and gives the same number. To make that hold, `duration` needs `min` of 0 or more and a whole-number `step`.
- An average is shown to the nearest second. A stored value that breaks the rules, such as 90.5, is shown as the plain number, not rounded.

**Refused text.** A number input today reports only a number or nothing. For a field with a `format`, `decimals` too (a locale's decimal comma needs a text box), the renderer passes the component `text` and `onText`, reads the text itself, and keeps refused text on screen with the error under the field. The form holds that text where the number would be, so it lives in the draft, no save can take it, and it is never read as "empty", which would clear the value. Half-typed text (`1:`, `90`) is reported only when the person leaves the field or saves.

**Checked statically.** `duration` with `unit` or `unitFrom`, without a `min` of 0 or more, or without a whole-number `step` is refused.

**State grid.** The field axis, and the record with long values, gain a value at or over an hour for durations, and one with more decimals than shown. **Components.** Yes: when given `onText`, the number input is a plain text box, since `type="number"` cannot hold a colon; the display shows `text`; a chart writes its value axis with the series' `formatValue`. An older components version shows the stored number, which is correct but unformatted. **Host code.** Workout log: three server text fields, and its parser and formatters for these fields. **Size.** One engine card, one components card.

### 8. A unit that depends on the viewer or the record

**Implemented** (card 110l): `@yadad/core` 0.32.0, `@yadad/runtime` 0.34.0, `@yadad/renderer` 0.36.0, `@yadad/editor` 0.33.0 and `@yadad/testing` 0.26.0.

**Source.** The workout log: kilograms or pounds, kilometres or miles, by person, with an override per exercise. It has been on the feedback list since before this round.

**Options.** (a) `unitFrom` on the number field. (b) Two columns, each hidden for half the viewers: works today, doubles every document, and cannot label a stat. (c) yadad converts units: declined, that is the server's job.

**Recommendation.** (a).

```json
{ "id": "weight", "type": "number", "label": "Weight", "unitFrom": { "field": "unit" } }
{ "id": "volume", "type": "number", "label": "Volume", "unitFrom": { "fact": "weight_unit" } }
```

- Exactly one of `field` (a text or select field on the same entity) and `fact` (a select viewer fact). The text shown is the option's label, or the value.
- It is **a label only**. The server has already sent the number in that unit.
- `unit` may stand beside it as the fallback when the source is empty.
- A stat or series using `field` shows the unit if every record it read agrees. Where two records differ it shows **no number either**: a sum of mixed units means nothing.
- Stats and series show a field's plain `unit` too, which they do not do today.

**Decided while building.** The rules are in [docs/reference.md](../docs/reference.md#a-unit-that-depends-on-the-record-or-the-viewer). Beyond the first text:

- `unit` is refused beside `fact`. A fact the host did not give names no unit (a resolved viewer marks such facts `defaulted`), so a fallback there could only guess.
- A unit is shown only when it is certain: none for an unknown fact, a new record whose unit field is not on the form, a partial read, or a quick filter over records.
- Typed numbers remember their unit, also in drafts, and are not saved under another until the person has looked. `startFrom` copies a number only into the unit it was in.
- A product has no unit. A series whose groups are in different units is drawn as a table.
- A series cannot group by a number. A table that groups by a number with `unitFrom.field` is refused.
- The unit text is at most 16 characters; a longer one is left out.

**State grid.** Facts already have an axis; a fact that only names units gets one too. **Components.** None: the renderer passes the resolved text as the field's `unit`. A chart writes it on its value axis through `formatValue`. **Host code.** Workout log: the doubled columns. **Size.** One card. It touches the same code as item 7, so it follows it.

### 9. Dates tied to the calendar

**Implemented** (card 110f): `@yadad/core` 0.24.0, `@yadad/runtime` 0.27.0, `@yadad/renderer` 0.28.0 and `@yadad/editor` 0.25.0. Settled while building it:

- `{ "startOf" }` is accepted in conditions only. A param or quick filter default refuses it with a message saying why.
- `offset` is at most 36500 days, 5200 weeks, 1200 months or 100 years, either way.
- It uses the host's `formatting.timeZone`. `daysFromToday` still counts from the day of the environment's zone, as before.
- A query builder or runtime call without the entity cannot tell a `date` from a `datetime`: the filter matches nothing and a figure is refused.
- A record on screen is compared as a day or an instant by the shape of its own value.
- A host that passes `now` owns the clock: nothing rolls over by itself.
- On a rollover a cursor-paged table goes back to page 1, and an open row edit that left the page is set aside with what was typed.

**Source.** The task app: "done since Monday". It computes Monday midnight in the host, refreshes it every minute and writes it into a cloned dashboard: about 60 lines.

**Options.** (a) `{ "startOf": "week" }`, a third relative value. (b) A param the host computes (item 1): it would work, but every app would repeat the time-zone arithmetic. (c) Names such as `"thisWeek"`: one name per case.

**Recommendation.** (a).

```json
{ "op": "gte", "field": "completed_at", "value": { "startOf": "week" } }
{ "op": "gte", "field": "date", "value": { "startOf": "month", "offset": -1 } }
```

- `startOf` is `day`, `week`, `month` or `year`. `offset` is a whole number of those units; 0 is the current one.
- On a `date` field it is a day. On a `datetime` field it is the first instant of that day in the viewer's zone. The runtime resolves it, so servers never see it.
- Weeks start on Monday, as `series` buckets already do.
- **Rollover.** All relative values are resolved again at the viewer's next midnight and when a hidden page is shown again. The view reloads only if a value changed. This helps `daysFromToday` as well.

**State grid.** None new; filter probes learn the value. **Components.** None. **Host code.** Task app: about 60 lines. **Size.** Half a card, with item 10.

### 10. What an empty table says

**Implemented** (card 110f): `@yadad/core` 0.24.0, `@yadad/renderer` 0.28.0 and `@yadad/editor` 0.25.0.

**Source.** Both apps: "Workout log empty", "All clear". The renderer always says "No records yet."

**Options.** (a) `emptyText` on the table view. (b) A way to replace all of the renderer's words. That is a translation feature, a larger question with its own open proposal.

**Recommendation.** (a): `"emptyText": "Nothing logged on this day."`, fixed text of 1 to 200 characters. It replaces "No records yet." only. "No records match the filters." stays, because it tells the viewer what to do.

**State grid.** None new; the empty state exists. **Components.** None. **Host code.** None. **Size.** Half a card.

### 11. A dashboard that says something was saved

**Implemented** in `@yadad/renderer` 0.24.0. A batch composer calls `onSaved` once per record.

**Source.** The workout log: saving a set starts a rest timer, and the form sits in a dashboard.

**Problem.** Tables, calendars and boards have `onChanged` and forms have `onSaved`. A dashboard uses both internally and passes neither on.

**Recommendation.** Two props in the shape of `onDrillChange(itemId, …)`. There was no serious second option.

```ts
readonly onSaved?: (itemId: string, record: DataRecord) => void;   // an embedded form saved
readonly onChanged?: (itemId: string) => void;                     // any embedded view wrote something
```

A form's save calls both, `onSaved` first. A reload calls neither. **Contract, state grid, components.** None. **Host code.** It lets the workout log use one dashboard instead of a form beside one. **Size.** One or two commits.

### 12. Typing several checklist rows in a row

**Implemented** in `@yadad/renderer` 0.24.0. RFC 0009 item 3 carries a pointer to this change.

**Source.** The task app: type a step, press Enter, type the next.

**This reopens a settled point.** RFC 0009 item 3 decided that "added steps land focused": the new row opens for editing with the cursor in it. The new evidence is the first real use of the checklist for entry. Each further step needs the open row closed and the add box found again, while the text just typed rarely needs a change.

**Options.** (a) After an add, the cursor returns to the emptied add box, and the row is not opened. (b) A document key to choose. (c) Leave it.

**Recommendation.** (a). The addition is still announced. A key would make every author decide something with one good answer. This changes behaviour without changing the contract, so the changeset must name it.

**Size.** One commit and its focus test.

### 13. When the server cannot be reached

**Implemented** (card 110f): `@yadad/core` 0.24.0, `@yadad/runtime` 0.27.0 and `@yadad/renderer` 0.28.0. Settled while building it: only a `fetch` that rejects with a `TypeError`, `TimeoutError` or `NetworkError`, or a successful answer whose body is cut off the same way, is `network`; an `AbortError` and a host wrapper's own errors pass through; the adapter sets no timeout of its own. A write with no answer adds "It may have been saved all the same, so check before you try again." A failed table, figure or checklist read offers "Retry"; calendars and boards already did.

**Source.** The workout log on a phone with no signal shows the browser's own "Failed to fetch". It wraps `fetch` to fix that, in about 10 lines.

**Problem.** `createHttpAdapter` does not catch a rejected `fetch`.

**Recommendation.** The adapter throws an `AdapterError` with a new code, `network`, and the message "Can't reach the server. Check your connection and try again." A cancelled request is left alone. The code is the client's; no server sends it. A host that switches over every `AdapterErrorCode` gets a compile error for the new case, which the changeset should say. Typed values already stay after a failed save. **Host code.** About 10 lines. **Size.** One or two commits.

### 14. A conformance suite for records-protocol backends

**Implemented** in `@yadad/testing` 0.17.0, as `@yadad/testing/protocol`. Beyond the text below: each result also has a `status` (`passed`, `failed`, `skipped`, `deviation`) and `ok` is true only for `passed`; `baseUrl` and `credential` may be functions, because a test server's port and a fresh account exist only once the run starts; `can` and `403` need records the backend makes itself (`refusals`), and are skipped without them; the order of text is checked against the runtime's collation in two checks of their own, so a backend can list them; a run refuses to start on an account that already holds records of the entity.

**Source.** The protocol has two independent Python backends. Each found its own protocol bugs through its UI. The contract kit in `@yadad/testing` checks a `DataAdapter` in process and never a server. A prototype run against both found seven deviations, one of them destructive: an action with an unknown input ran anyway and deleted a record.

**Options.** (a) A subpath, `@yadad/testing/protocol`. (b) A package with its own command: more to release, and neither consumer needs it. (c) A script in each app: two copies that drift.

**Recommendation.** (a).

- `runConformance(options)` returns `{ name, ok, detail }[]`. `describeConformance(options)` wraps it for Vitest, one test per check.
- It takes a base URL, a credential header and an entity document. It checks paging, every condition operator, sorting, versions, the error body, `_batch`, and the actions the document declares.
- The expected answer to a filter or sort comes from the runtime's own `evaluateCondition`, so the suite and the memory adapter cannot disagree.
- It runs as a fresh account, creates its own records and removes them. A backend needs no reset hook, which a production server should not have.
- A `parent` fixture covers entities that need another record, and a `today` option covers servers that limit dates.
- A backend lists its known deviations with reasons. **A listed deviation that starts passing fails the run**, so the list cannot go stale.

The prototype did not cover cursor paging, `datetime` and `tags` filters, or `can` and `403`. The suite must, or must say which it skipped.

**Contract.** None. **Size.** One card, with item 15.

### 15. Protocol wording

**Implemented** in `@yadad/testing` 0.17.0 (documentation: `docs/records-protocol.md`). Also stated there, because the suite needed it: a filter error path starts with `/filter`; an `offset` past the end is an empty page; a server never reduces `limit`; records with equal sort keys keep one order across pages; an empty `tags` list is empty and stored as `null`; a wrong-typed or unknown value is a `400` at `/values/<field>`; an unsupported method or a body that is not JSON still answers with the protocol's error body.

The suite needs answers the protocol document does not give. These are the proposed ones. Each is testable.

| Question | Answer |
| --- | --- |
| The path of a stale batch delete | `/delete/<index>/baseVersion`, with the 0-based index in the request. It matches `/baseVersion` on a single write, and both backends already do it. The document's `/delete/1` is corrected. |
| Does `contains` ignore case? | Yes on text, comparing lower-cased text. Accents count. On `tags` it matches a whole element exactly, including case. |
| Does `neq` match an empty value? | Yes. `neq` is "not `eq`", so an empty field is not equal to anything given. Ordering operators and `contains` never match an empty value. `not` is plain negation, so `not (gt 5)` does match one. A SQL backend has to handle `NULL` for this. |
| May a server accept less than the entity's `required`? | It may **fill in** a missing required value, and the response must show it. It may not store the record with that field empty. So a create without it is either a `201` whose record has the value, or a `400` at `/values/<field>`. |
| May a version repeat? | Only when the record is back to the same content. Two different contents never share one, so a content hash is allowed. "Must change on every write that changes the record" is reworded to say this. |
| What does a server without cursors do with `cursor`? | `400`. Ignoring it would serve page one for ever. |
| `limit` above 500 | `400`, as already written. Reducing it silently is a deviation. |
| `entityRevision` in a response | A whole number. A server should return what the write carried, but no client reads it, so the suite checks only its type. |

**Contract.** Documentation only. The runtime already behaves as the `contains` and `neq` rows say.

### 16. A published layout probe

**Source.** Three apps each compiled the components repo's layout check by hand into their own repo, because the package does not ship it. The three copies have since been edited in different ways.

**Options.** (a) Export it from `@yadad/components`. (b) From `@yadad/testing`: jsdom has no layout, and the probe names component parts, which engine packages must not do. (c) Leave the copies.

**Recommendation.** (a): `@yadad/components/layout-probe`, the same code as a plain script, and `splitFindings` for accepted findings, where an entry needs a reason and an unused entry fails. A page or part the probe cannot find becomes a finding of its own; today it passes silently. The apps' four local edits are merged first.

**Engine.** None. **Host code.** One vendored file of about 38 kB in each of the three. **Size.** One components card.

**Implemented** in `@yadad/components` 0.52.0: `@yadad/components/layout-probe` (`auditLayout`, `splitFindings`, `PROBE_PARTS`) and `dist/probe/layout-probe.script.js`. Settled while building it: what the probe cannot find is a `V0` finding (no rendered yadad part, unless `allowNoRoots`; a `scope`, a `require` selector or a seed's target that matches nothing), and `V0` cannot be accepted; an unused accept entry is listed in `unused` and is also a `V0` failure, so call `splitFindings` once over a whole run; an entry needs a narrowing field besides its widths, and an unknown field throws; the two text and overlap exemptions of the copies are narrower here (a word broken over two lines and two pinned bars on each other are still findings).

### 17. How far a stepper button moves

**Implemented** (card 110n): `@yadad/core` 0.31.0, `@yadad/runtime` 0.33.1, `@yadad/renderer` 0.35.0, `@yadad/editor` 0.32.0 and `@yadad/testing` 0.25.1. The components release that draws it (yadad-components card 53) is `@yadad/components` 0.55.0.

**Source.** The workout log. Its number buttons move a weight by the exercise's own increment, or by 5 lb or 2.5 kg when it has none. Added on 2026-12-27, when the components' new steppers were read against it.

**Problem.** The buttons move by the field's `step`. But `step` also says which values are valid. That field has a `step` of 0.5 because 102.5 is a real weight, so going from 100 to 105 takes ten presses. Raising `step` to 5 would refuse 102.5. And one fixed number cannot differ by exercise.

**Options.** (a) `increment` on a form item: a number or a param. (b) `increment` on the entity's field: one value for every screen and every record, which is the problem again. (c) `incrementFrom` a field of the record: a new record has no such value yet.

**Recommendation.** (a).

```json
{ "field": "weight", "increment": { "param": "weight_increment" } }
```

- Allowed on a number field's form item. It is a positive number, or a `number` param. Without it, or with the param unset, the buttons move by `step`, as today.
- It changes the **buttons only**. What may be typed and saved is still `step`, `min` and `max`.
- A fixed `increment` must be a multiple of `step` when both are set, or a press could make a value that cannot be saved. A param's value is checked when the form opens; one that does not fit is ignored with a console warning.
- A number field with an `increment` and no `step` gets the buttons too.

**State grid.** None new. **Components.** Yes: `InputProps` for a number gains `increment`. **Host code.** Workout log: none of its own; it passes the increment with the exercise. **Size.** Half a card.

**Decided while building (card 110n).**

- *A param must be `optional` or have a `default`.* A required one would replace the form with "nothing chosen yet" when a record has no increment of its own, against "with the param unset, the buttons move by `step`".
- *A value of the wrong type is ignored like one that does not fit*, not treated as missing as item 1 does for other params, unless the form also reads that param in `initial`, `record` or for `startFrom`. It shows no data, so there is nothing to show wrongly.
- *`null` and empty text are unset*, without a warning.
- *An unusable value goes to `step`, not to the param's default.* A default that can never be used is refused by the validator.
- *Larger than the range* is passed on; the component holds a press inside the limits.
- *Multiples* are compared with a tolerance of a few rounding errors, and the increment is handed on as a whole number of steps, so `0.1 + 0.2` arrives as `0.3`.
- *Where.* Form items only: not inline cells, checklist rows, quick filters or action inputs.
- *With no `step`* any number above 0 is taken. The component rules (first press on an empty box, a value off the step, the limits) are in the reference, "How far a button moves".

### 18. What an empty board says

**Implemented** (card 113): `@yadad/core` 0.36.0 and `@yadad/renderer` 0.44.0.

Added on 2026-12-31 for card 113, after this round's verdicts: a to-do app found that a board has no empty text. Item 10 gave the table its words; the board draws empty columns and no sentence.

**Source.** todo-app: a board whose header search matches nothing draws empty columns and no sentence. The table has "No records match the filters." and item 10's `emptyText`; the board has neither.

**Options.** (a) `emptyText` on the board view, with the same two sentences as the table. (b) Nothing: the columns' own "No cards" is enough.

**Recommendation.** (a): `"emptyText": "Nothing to do today."`, fixed text of 1 to 200 characters, replacing "No cards yet." only, as item 10 does for tables. The rule for when the board instead says "No cards match the filters." follows card 112's rule for tables: the view's own fixed `filter` is not the viewer's doing, so a filter that matches nothing on its own gets `emptyText` (or "No cards yet." without one). A board has no quick filters and no saved filters, and a drill opens it with params, so the one thing that makes "match the filters" true is an optional param with a value that the view's `filter` reads — a search box outside the view. Loading, a failed load and a missing param keep their own words.

**State grid.** None new. **Components.** None: the renderer draws the sentence above the columns. **Host code.** None. **Size.** Half a card.

### 19. A chosen day, and a month grid on phones

**Implemented** (card 110t): `@yadad/core` 0.37.0, `@yadad/runtime` 0.39.0, `@yadad/renderer` 0.45.0, `@yadad/editor` 0.34.0 and `@yadad/testing` 0.28.0. The components release that draws it (yadad-components card 58) is `@yadad/components` 0.56.0.

**Source.** The first app to build a calendar page with the chosen day's records below it had to catch presses on `data-part` names — which are not a contract — and paint the chosen day itself. On a phone the month became a list of every day of the period, about 1,900 px high, so the chosen day's records were far down the page. Added 2026-12-31, from that app's feedback.

**Problem.** A calendar page that shows the chosen day's records is a common need, and yadad cannot do it: a press on a day — an empty one too — has no way to reach the host, and there is no mark for the day a value holds. On a phone the month is a list of every day, so the records are far below the fold.

**Options.** For the chosen day: (a) a `date` param the host holds, `chosen` naming it, and a press channel on the renderer; (b) the host holds the value and catches presses on `data-part` names itself — what the first app did; the names are not a contract, and the host paints the mark; (c) yadad holds the selection internally — the host cannot read it, sync it with the URL, or show the records. For the phone grid: (a) a `phoneLayout` key, `"grid"` marking days instead of listing them; (b) the component decides on its own — then "existing calendars stay as they are" cannot be guaranteed per view; (c) a new mode — but it is not a period, it is a rendering option, like `listStart`.

**Recommendation.** (a) for both.

```json
{
  "kind": "calendar", "specVersion": 10, "id": "bookings_calendar", "entity": "booking", "revision": 1, "dataSource": "default",
  "dateField": "day", "titleField": "title",
  "params": [{ "id": "day", "label": "Day", "type": "date", "optional": true }],
  "chosen": { "param": "day" },
  "phoneLayout": "grid"
}
```

- `chosen` names a `date` param this calendar declares, the way `anchor` does. The day the param holds is the chosen day: the calendar marks it and passes it to the component.
- A press on any day — empty ones too — calls the renderer's `onChosen` with that day ("YYYY-MM-DD"). The host writes it into the param (its own state, the URL) and passes it back; the mark follows the param. The calendar does not move to the chosen day's period — that is `anchor`'s job; the two may name the same param.
- The calendar never writes the param itself and holds no selection of its own: documents stay the only source of what the screen offers, and the host stays the only source of the value.
- `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list; the host shows the chosen day's records below. Absent — or `"list"` — the phone lists every day, as today. The laptop grid ignores it.
- Existing calendars stay as they are: both keys are optional, and a document without them validates and draws exactly as before.

**"Previous and next day that has a record".** Declined as an in-calendar control: it needs a new document key, a component draw, a keyboard and announcement design and state grid axes of its own, well beyond this card. With the chosen day a param, a host composes it from two buttons and one records read: `adapter.find` with `lt`/`gt` on the date field under the view's filter, sorted, limited to 1, then set the param. The pattern is written into the reference.

**State grid.** None new: the params axis (item 1) already varies a chosen day given and unset. **Components.** Yes: `CalendarProps` gains `chosenDay`, `onDayChosen` and `phoneLayout`; the components card says what to draw. **Host code.** The showcase gains a page that shows a month and the chosen day's records. **Size.** One card.

**Decided while building (card 110t).**

- *The mark follows the param, not the press.* A press only reports the day; the host decides what the chosen day becomes, and the mark moves when the param does. A calendar that declares `chosen` but is given no `onChosen` marks the day the param holds and offers no press.
- *A press on an entry is not a press on the day.* The entry's own control (open, move, action) wins; only a press on the day itself chooses it.
- *The day's name carries the state.* While a calendar chooses a day, a day's accessible name says whether it has entries, whether it is today, and whether it is the chosen day, so keyboard movement announces all of it.
- *"today" moves at midnight.* A calendar always follows the clock, even with no relative date in its document: at midnight the today mark moves without a reload, and a day chosen just before midnight keeps its mark on the day it was chosen.
- *A list `notice` is drawn.* A range load answers with a `notice` on its first page; the calendar draws it beside the over-cap message, as a table draws one.

## Fix without a contract change

Found while checking the claims. Each is a bug or a wrong sentence, and none waits for a decision.

**Fixes 1 to 5 are implemented** in `@yadad/renderer` 0.24.0 (fix 3 also in `@yadad/runtime` 0.23.1). Each was confirmed with a failing test first. Fix 2 reads the record again with `findOne` instead of using the conflict's `current`, which the form's error list does not carry. Fix 3 needed `clearDrafts` to remember when it ran, so a flush after sign-out cannot bring a cleared draft back. Fix 1: a field the entity requires but the form hides from the viewer blocks the save with a message naming the field, as the form does on its own.

**Fixes 6 to 8 are implemented** (card 110f) in `@yadad/core` 0.24.0 and `docs/reference.md`.

1. A table's `addForm` does not receive `viewer` or `drafts`. It falls back to the viewer document's defaults, so it can show a field the viewer should not see.
2. After a conflict in an edit form there is no way to take the newer version from the form itself. The conflict already carries the current record. Offer "Load the latest version": it replaces the record under the form and keeps what was typed.
3. `FormRenderer` drops input typed in the last 400 ms when it is handed another record, because the pending draft write is cancelled, not flushed. Item 3 depends on this.
4. A dashboard passes `now` to calendars and boards but not to tables, counts, stats or series.
5. A series names its measure with the field's id, not its label ("Maximum est_1rm").
6. `pageSize` may be up to 1,000 but the protocol caps `limit` at 500, so a larger page over HTTP is a `400` from a correct server. Warn in the validator above 500.
7. The comment on `fieldEqFact` in `condition.ts` says it is legal in a filter. The validator refuses it there.
8. `docs/reference.md` does not say that a table's Add button is offered at the top level only, that tables have no delete of their own, how a conflict is shown, or that a checklist always has an add box.

## Claims that turned out wrong

- *"Cloning a document narrows tables but not charts and stats."* It narrows all of them. `count`, `stat` and `series` combine their table's `filter` with their own.
- *"Quick filters are read once."* A mounted table starts them again when the document's `quickFilters` or `sort` change. What is missing is a value from the host.
- *"A checklist cannot hide Remove."* It is hidden when the server sends `can.fields` as false for the title field. Only the add box is unconditional.
- *"Both backends answer `/delete/0` where the document says `/delete/1`."* The document's example is about the second item, so the index agrees. The difference is the `/baseVersion` at the end.

## Not in this round

| Asked for | Why not |
| --- | --- |
| More than eight category colours | Settled in RFC 0010 item 12: the palette is where contrast is checked. One consumer asks, and its server can map to the nearest. |
| A checklist that can only be ticked | One consumer, and it does not block: it uses a table with an action. |
| Pressing a row to run an action | Item 2 says why. |
| Param controls on a dashboard | The one case, a time range, is covered by tabs today. Item 1 leaves room: a control would add `onParamsChange`. |
| Params in titles | It needs templates, which documents do not have. The host that sets the param can write the heading. |
| Add on a table opened by a drill | Item 2 opens a proper page with an Add button. Showing Add on existing drilled tables would change documents that work today. |
| An `app` document for navigation and routes | Items 1 and 2 remove the parts that repeated. What is left is a short, documented shell pattern. Look again once two apps have written one. |
| Search across fields, union lists | Settled in RFC 0009. A server field and a read-only entity do them, and item 1 lets a header box drive the first. |
| Saving an old record that breaks a newer rule | The save stays blocked with a message naming the field. Letting it through would have the client send what the protocol says a server must refuse. |
| Replacing all of the renderer's words; a display name for an entity | Separate open proposals. Items 2 and 10 cover the two cases this round needs. |
| Dragging to reorder; reordering tables and boards | Nobody has asked. Item 6's batch update is what they would use. |
| The validate command, the starter, the guide | No gap in either inventory. |
| Best weight by reps, sharing a workout as text, undo after delete | The first two are server fields. Neither old UI has the third. |

## Decisions

The owner delegated this round on 2026-12-26. These are the verdicts, reviewed and accepted on 2026-12-27; the owner can overturn any of them.

| Item | Verdict |
| --- | --- |
| 1. Params | Accept (a): declared per view, no `onParamsChange` yet |
| 2. A row opens any view | Accept (a), with `label`; running an action from a row press is declined |
| 3. Starting values | Accept (a) and (e): `initial`, `startFrom`, action input `default` |
| 4. A form for one known record | Accept (a) |
| 5. Rows under headings | Accept (a), without counts in headings |
| 6. Moving a checklist row | Accept (c): buttons, and `update` in `_batch` |
| 7. Number formats | Accept (a); a bare number is not a duration |
| 8. `unitFrom` | Accept (a), as a label only |
| 9. `startOf` | Accept (a), weeks from Monday |
| 10. `emptyText` | Accept (a), on tables |
| 11. Dashboard events | Accept |
| 12. Focus after an add | Accept (a); this changes RFC 0009 item 3 |
| 13. Network errors | Accept |
| 14. Conformance suite | Accept (a) |
| 15. Protocol wording | Accept as in the table |
| 16. Layout probe | Accept (a), built in the components repo |
| 17. Stepper increments | Accept (a): on the form item, for the buttons only |
| 18. Board empty text | Accept (a), as on tables — added for card 113 on 2026-12-31, after the verdicts above |
| 19. Chosen day and phone grid | Accept (a) for both — added for card 110t on 2026-12-31, after the verdicts above |

## Build order

Each card is at most about eight commits and releases alone, with fixtures, a `describeContract` entry, its docs section and a changeset.

| Card | Items | Packages | After | Unblocks |
| --- | --- | --- | --- | --- |
| 110a | 1: contract, resolving, `parseParams` | core, runtime | none | 110b |
| 110b | 1: renderers, state grid, editor | runtime, renderer, testing, editor | 110a | Task app: list pages, search. Workout log: charts |
| 110c | 11, 12, fixes 1 to 5 | renderer | none | Workout log: rest timer. Task app: typing steps |
| 110d | 14, 15 | testing, docs | none | Both: protocol checks in CI |
| 110e | 2 | core, runtime, renderer, testing, editor | 110b | Workout log: day view, add exercise, calendar |
| 110f | 9, 10, 13, fixes 6 to 8 | core, runtime, renderer, editor | 110b | Task app: completed page |
| 110g | 3: `initial`, unsaved input | core, runtime, renderer, editor | 110b, 110c | Task app: adding to a list |
| 110h | 3: `startFrom`, action `default` | core, runtime, renderer, editor | 110g | Workout log: logging a set |
| 110i | 4 | core, renderer, testing, editor | 110b | Workout log: settings, exercise details |
| 110j | 5 | core, runtime, renderer, editor | 110b | Workout log: day view, history (with C1) |
| 110k | 7 | core, runtime, renderer, editor | none | Workout log: set rows, logging (with C2) |
| 110l | 8 | core, runtime, renderer, editor | 110k | Workout log: charts, settings |
| 110m | 6, and its suite checks | core, runtime, renderer, testing, editor | 110d | Task app: task panel |
| 110n | 17 | core, renderer, testing, editor | 110b | Workout log: logging a set (with C2) |
| C1 | 5: table headings | components | 110j | |
| C2 | 7: number text mode; 17: `increment` | components | 110k, 110n | |
| C3 | 16 | components | none | Both: layout checks |

**What can run at the same time.** 110a, 110c and 110d share no package, so they can start together, and so can C3. 110b shares `renderer` with 110c and `testing` with 110d, so it waits for both to land. From 110e to 110n every card touches `core` and `renderer`, so they run one at a time. "After" lists only real dependencies, so that part of the order can change: 110f is small and frees a whole screen, which is why it is early.
