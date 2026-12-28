# @yadad/editor

Visual editors for yadad documents. Every change is a JSON Patch against an entity or view document, with undo and redo from the patch log; saving hands back the edited document with its `revision` bumped. The editor writes documents, never records.

A built yadad app makes no requests to yadad infrastructure: all data comes from the `DataAdapter` the host supplies.

```sh
npm install @yadad/editor @yadad/core @yadad/runtime react
```

Peer dependency: React 19.

## Components

Each takes the document, an injected `Registry<ReactNode>`, and `onSave` / `onCancel`. Every editor also takes `onChange`, which reports the in-progress document after every edit, undo or redo — that is what feeds a live preview or an unsaved-JSON panel; `onSave` alone only fires on the Save press.

- `EntityFieldsEditor`: add a field, change its label, options or required flag, or remove one no view uses. Ids and types of existing fields are fixed because saved records depend on them. Takes `views` so it can refuse removing a field still in use. Its **Actions** section declares what a record can do (RFC 0007): add, rename, reorder and remove record actions, set each one's confirm (title, message, confirm label, tone, and a "Name the record with" field whose value the dialog shows as a subject line), author its input fields (up to 5, of the types with a plain input — no `reference`) and its `visibleWhen`. Removal is refused while a view still offers the action, naming the views. Ids of existing actions are fixed, because views offer them by id.
- `FormViewEditor`: place entity fields in sections, reorder, and add, rename or remove sections. Conditions on fields are kept and shown. Each item takes a `FormItem.label` that overrides the field's own label. A **sub-record checklist** section is authored in place (RFC 0009 item 3): pick the child entity, its back-reference field, title/done/order fields and add label — one patch per edit, one Undo for the whole section. A **batch composer** toggle sets `repeat: "batch"` (RFC 0009 item 4), with a plain-language note on what it means at run time. It also lists, sets and removes the form's [starting values](../../docs/reference.md#starting-values).
- `TableViewEditor`: choose and order columns, which are editable in place, the title, sorting, page size, and quick filters (select, boolean, reference, text, number, date and datetime fields; a reference filter's default is a record id typed into a text box, since a picker over live records is not offered in the editor). A text column can be set to **compare** — against the previous or next row, or another text field (mutually exclusive with editable in place). Offers actions per record with the "Offer actions" pick. An **Add form** picker names a form view over the same entity (RFC 0008's `addForm`), and a **Row Edit button opens** picker names the one that edits a row's record (`editForm`; once it is set, an **Edit button shows when** rule limits it to rows matching a condition, `editVisibleWhen`), and **saved filters** rows author the view's named `filters` — id, name, and a condition built with the shared condition builder (RFC 0009 item 5).
- `CalendarViewEditor`: title, title and detail fields, colour field, modes, week start, whether moving an entry changes its date, a fixed filter, the row action, and the actions offered on each entry. RFC 0008 added the **done field** pick (boolean fields only, "none" default) and the busy-day cap (`maxEntriesPerDay`). An **Entry Edit control opens** picker names the form that edits an entry (`editForm`), with an **Edit control shows when** rule (`editVisibleWhen`).
- `BoardViewEditor`: title, title field, card fields, the `groupBy` fields the viewer may choose among (select, boolean or reference fields; the first is the default), whether dragging a card moves it, card order within a column, a fixed filter, the row action, and the actions offered on each card. RFC 0008 added the **done field** pick and the **columns from** switch — `columnsFrom: "options"` builds reference columns from the target entity's options, shown only when the first grouping is a reference. Groupings and card fields reorder by grip, arrow keys or Move buttons, and each move is announced. A **Card Edit control opens** picker names the form that edits a card (`editForm`), with an **Edit control shows when** rule (`editVisibleWhen`).
- `ViewerPanel`: declare the facts of a `viewer` document: add, remove, reorder and relabel facts, edit a select fact's values and each default. A fact's id and type are fixed once created, and a value is removed and re-added rather than renamed. Given `documents`, removing a fact or value that a condition still reads is refused and the places that read it are listed.
- `DashboardLayoutEditor`: tabs and a 12-column grid of form, table, calendar, board, count, stat and series widgets. Drag and resize are hand-written over CSS grid with pointer and full keyboard support. A series widget is added and edited with pickers the validator itself feeds — table view, groupBy field (only the groupable types), date bucket, display, measure (the stat's picker, shared), sort and limit — so no pick can leave an invalid widget. Optional `views`, `entities` and `describeView` supply the widget palette and readable names.

## The editor at work

The table editor at 1280 px, opened on the logged-sets table — what an author sees between "Save" presses:

![The table editor: a columns list with grips on the left, the table settings panel, and the states preview as an inspector on the right](../../docs/assets/screens/editor-table-1280-light.png)

1. **The columns list**, each row led by a grip (`⠿`): drag to reorder, or focus a grip and press the arrow keys; a drop indicator marks where it lands and every move is one patch (one Undo).
2. **Table settings**: title, rows per page, initial sort and direction, applied as one patch through **Apply settings**.
3. **Undo / Redo**, walking the session's patch log. **Save** stays disabled while the document would not validate; refusals land in the problem list with the validator's `path`, `message` and `hint`.
4. **The states preview** as an inspector (below): every state the view can be in, beside the editor, marked new-or-changed against the saved revision.

The board editor, same machinery over a different document — grouping pick, card fields with grips, and the shared condition builder for filters:

![The board editor: group-by fields, card fields, and the settings panel](../../docs/assets/screens/editor-board-1280-light.png)

A reorder, three frames (keyboard on the grip; the pointer drag is identical for a human):

| Before | One step | Two steps |
| --- | --- | --- |
| ![Day is the first column](../../docs/assets/screens/editor-drag-1-before-1280-light.png) | ![Day has moved right past Exercise](../../docs/assets/screens/editor-drag-2-mid-1280-light.png) | ![Day now sits third](../../docs/assets/screens/editor-drag-3-after-1280-light.png) |

*The Day column moves right one column per keypress; each frame is a separate patch in the undo log.*

```tsx
import { FormViewEditor } from "@yadad/editor";

<FormViewEditor view={form} entity={entity} registry={registry} onSave={(next) => save(next)} onCancel={close} />;
```

### Who is viewing

Pass the set's viewer document as the `viewer` prop of any view editor (`FormViewEditor`, `TableViewEditor`, `CalendarViewEditor`, `BoardViewEditor`, `DashboardLayoutEditor`) and the editor offers viewer rules where the contract allows them: `visibleWhen` on columns, tabs, widgets and row actions, `editableWhen` on columns, calendars and boards, and a "The viewer" source in the condition builder for form items. Without `viewer`, nothing changes. Turning editing off also drops `editableWhen`.

```tsx
<BoardViewEditor view={board} entity={task} registry={registry} viewer={viewerDocument} onSave={save} onCancel={close} />
```

### Authoring a review screen

The pieces RFC 0007 needs are all editable: the entity's Actions section declares the actions (`apply`, `reject`, `restore`, ...), and the table, calendar and board editors' "Offer actions" panel picks, per view, the actions it offers on each record — an ordered pick of the entity's actions (1 to 6, each once), shown in this order. The candidate goes through the validator, so an action removed from the entity since the panel opened is refused, not saved. The patch helpers are exported for your own UI: `addAction`, `updateAction`, `moveAction`, `removeAction`, `actionReferences` (which views offer an action), plus the input-field and visibility helpers. Property panels are built from an exhaustive per-field-type map, so a new field type — `datetime` included — cannot ship without an editor; a datetime property panel edits its bounds like a date's.

### Preview every state

`StatesPreview` sits next to a view editor and shows the view in each state it can be in (from `viewStates` in `@yadad/runtime`), marking the ones that are new or look different from the saved revision and naming the product axes it varies — the viewer facts the view reads, which actions it offers, how its page is described. Offer a record action or add a `datetime` field and new states appear marked; take it away and the grid settles back. Feed it from an editor's `onChange`, which reports the document after every edit, undo or redo. The preview also runs the core set validators (`validateDocuments` from `@yadad/core`) on the draft and the documents around it, so a broken reference — a field a view still names after the entity dropped it — shows up in the status line before the host ever runs `npm test`. The editor cannot import renderers or the test kit, so the host passes `renderState` and, optionally, `checkStates` (for example `checkViewStates` from `@yadad/testing/state-checks`) which adds host checks on top.

```tsx
const [edited, setEdited] = useState(board);

<BoardViewEditor view={board} entity={task} registry={registry} onChange={setEdited} onSave={save} onCancel={close} />
<StatesPreview view={edited} saved={board} documents={documents} now={new Date()}
  renderState={(state, docs) => renderPreviewState(state, docs, registry, new Date())} />
```

`renderState` is the ~40 lines every host writes — the same switch the showcase's states page runs, reproduced here so you do not have to read that app to find it. One fresh `createStateAdapter(state)` (`@yadad/testing`) per state, mapped under **every** `dataSource` key the set names: tables, boards and calendars name one each, and dashboard widgets name keys too, so collect them from all documents, dashboards included. The state seeds the renderer — `initialMode`/`initialAnchor` for a calendar, `initialGroupBy` for a board, `initialTab` for a dashboard — and `key={state.id}` remounts the renderer per state so the seed applies. A form state's values arrive through the draft store; pass `drafts` or the form renders blank. `documentSet(documents)` gives the entities/views/viewer lookup the renderers want, and the "viewer not provided" state (`state.omitViewer`) renders with the `viewer` prop left out.

```tsx
import { createStateAdapter } from "@yadad/testing"; // a host may keep its own seeded adapter; the test kit's is what previews use
import { BoardRenderer, CalendarRenderer, DashboardRenderer, FormRenderer, TableRenderer, documentSet } from "@yadad/renderer";
import { createDraftStore, formDraftId } from "@yadad/runtime";
import type { DraftStore, ViewState } from "@yadad/runtime";
import type { DataAdapter, Document, Registry } from "@yadad/core";
import type { ReactNode } from "react";

function renderPreviewState(state: ViewState, documents: readonly Document[], registry: Registry<ReactNode>, now: Date): ReactNode {
  const set = documentSet(documents); // entities + views + viewer by id
  const view = set.views.get(state.render.view);
  if (!view) return null;
  const entity = "entity" in view ? set.entities.get(view.entity) : undefined;
  // One fresh adapter per state, mapped under every data-source key the set
  // names — dashboard widgets name keys too, so dashboards are included.
  const adapter = createStateAdapter(state);
  const keys = new Set(documents.flatMap((d) => (d.kind !== "entity" && d.kind !== "viewer" && "dataSource" in d ? [d.dataSource] : [])));
  const dataSources = new Map<string, DataAdapter>([...keys].map((k) => [k, adapter]));
  // The state's viewer goes to the renderer; the "viewer not provided" state omits the prop.
  const viewer = state.omitViewer ? {} : { viewer: state.viewer };
  // The values the state gives the view's params (a view without params has none).
  const params = state.render.params ? { params: state.render.params } : {};
  switch (view.kind) {
    case "form": {
      // A form state's values arrive through the draft store, or the form renders blank.
      let drafts: { readonly store: DraftStore } | undefined;
      if (state.render.kind === "form" && entity && Object.keys(state.render.values).length > 0) {
        const data = new Map<string, string>();
        const store = createDraftStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) });
        store.save(state.render.view, formDraftId(entity, view, state.render.params, { now: state.render.now, viewer: state.viewer }), { values: state.render.values, entityRevision: entity.revision, savedAt: now.getTime() });
        drafts = { store };
      }
      return entity ? <FormRenderer {...params} {...(state.render.kind === "form" ? { now: state.render.now } : {})} entity={entity} view={view} registry={registry} dataSources={dataSources} entities={set.entities} {...(drafts ? { drafts } : {})} {...viewer} /> : null;
    }
    case "table":
      return entity ? <TableRenderer {...params} initialPage={state.render.kind === "table" ? state.render.initialPage : undefined} entity={entity} view={view} registry={registry} dataSources={dataSources} entities={set.entities} documents={set} {...viewer} /> : null;
    case "calendar":
      // The state names the mode and the day it opens on; key remounts it per state so the seed applies.
      return entity && state.render.kind === "calendar" ? <CalendarRenderer {...params} key={state.id} initialMode={state.render.mode} initialAnchor={state.render.anchor} entity={entity} view={view} registry={registry} dataSources={dataSources} entities={set.entities} documents={set} now={now} {...viewer} /> : null;
    case "board":
      // The state names the field the board is grouped by; the viewer may still switch after.
      return entity && state.render.kind === "board" ? <BoardRenderer {...params} key={state.id} initialGroupBy={state.render.groupBy} entity={entity} view={view} registry={registry} dataSources={dataSources} entities={set.entities} documents={set} {...viewer} /> : null;
    case "dashboard":
      // The state names the tab it sits on; initialTab opens it on mount.
      return state.render.kind === "dashboard" ? <DashboardRenderer {...params} key={state.id} dashboard={view} documents={set} registry={registry} dataSources={dataSources} initialTab={state.render.tab} {...viewer} /> : null;
  }
}
```

This exact function is compiled and run by `apps/showcase/src/readme-preview-sample.test.tsx` — if the renderers' props change, that test fails and this sample is fixed with it.

`checkStates` is optional and adds the host's checks next to each tile: pass `checkViewStates` from `@yadad/testing/state-checks`, wrapped so it returns `{ id, problems }` per state. Its `render` is the same switch as `renderPreviewState`, except that it reads the adapter, data sources, drafts and viewer from the `context` the checks hand it (the checks inspect that adapter) instead of building its own; `renderFromContext` below stands for that function. Run one check at a time, because a check replaces `console.error` and `console.warn` while it runs. See "In a page, next to the editor" in the `@yadad/testing` README. It puts `@yadad/testing` and its test libraries into your app bundle, so you may want to load the editor page on demand.

```tsx
import { checkViewStates } from "@yadad/testing/state-checks";
import type { StatesPreviewProps } from "@yadad/editor";

const CHECKED_AT = new Date("2026-01-01T12:00:00Z"); // fixed, so every run sees the same states
let running: Promise<unknown> = Promise.resolve(); // one check at a time

const checkStates: NonNullable<StatesPreviewProps["checkStates"]> = ({ view, documents }) => {
  const run = running.then(() => checkViewStates({ view, documents, registry, now: CHECKED_AT, render: (state, context) => renderFromContext(state, context, documents) }));
  running = run.catch(() => undefined);
  return run.then((results) => results.map((r) => ({ id: r.id, problems: r.problems })));
};

<StatesPreview view={edited} saved={board} documents={documents} now={CHECKED_AT} renderState={renderState} checkStates={checkStates} />
```

Two facts about the host side, learned the hard way by more than one consumer:

- **Save bumps `revision`, so do not key the editor on the document.** `<BoardViewEditor key={view.id + view.revision} …>` remounts the editor after every save and the undo stack resets — Undo stops working right after the first Save. Key it on the id only, or not at all. The editors follow `view` by prop, not by remount: when you store what `onSave` gave you and pass it back, the editor is clean again (Save is disabled until the next edit) and the next Save is one revision above the stored one. Undo still steps back past the Save; that makes the editor dirty again, and saving then gives the earlier content at one revision above the stored document. A document with another id, or at a revision the editor did not produce, starts a new session with an empty undo log. If your save fails, keep passing the old document: the editor keeps its edits and Save stays enabled.
- **`STATES_PREVIEW_DEFAULT_LIMIT` (12) caps the preview.** A wide view — a dashboard with several tabs, a board with several groupings — has more states than that, and the grid quietly shows the first twelve. Pass `limit` to raise it (exported from `@yadad/editor`).


Property panels are built from an exhaustive per-field-type map, so a new field type cannot ship without an editor.

## Helpers

- `blankEntity(id)`, `blankForm(entity, id, dataSource)`, `blankTable(entity, id, dataSource)`, `blankCalendar(...)` and `blankBoard(...)` (the last three null while the entity has nothing to show, such as no date field for a calendar or no groupable field for a board), `blankDashboard(id, title?)` and `blankViewer(id?)` create starting documents.
- `startSession`, `edit`, `undo`, `redo`, `isDirty` and `finish` drive an `EditSession` directly if you build your own UI.
- `idFromTitle(title, used, fallback)` turns a title into a valid id that is unique among `used`.

## How it fits

`editor` imports `core` and `runtime` and emits JSON Patch against documents; it never imports `renderer` or `testing`, so the host passes in anything that renders (see the [dependency graph](../../ARCHITECTURE.md#4-dependency-rules)).

See the [repo README](../../README.md) and [ARCHITECTURE.md](../../ARCHITECTURE.md).
