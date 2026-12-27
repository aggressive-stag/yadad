---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/testing": minor
"@yadad/editor": minor
---

A row, calendar entry or board card can open any view (RFC 0013 item 2). No `specVersion` bump; documents that validate today still validate and draw the same.

- **Documents (core 0.23.0):** `rowAction.bind` may be `{ field, param }`, which fills the target view's params; `rowAction.label` (1 to 40 characters) is the control's fixed text. `validateDocuments` checks the target, its params and their types.
- **Renderers:** pass `onOpen={({ view, params }) => …}` to `TableRenderer`, `CalendarRenderer`, `BoardRenderer` or `DashboardRenderer` and show that view. Without it those rows are plain.
- **TypeScript:** `RowAction["bind"]` is now `readonly RowBinding[] | readonly RowParamBinding[]`. Code that reads `bind[].to` must narrow with `isRowParamBinding` first.
- **Component sets:** draw `ButtonProps.text` (with `label` as the accessible name), use `openLabel` as the open control's name on entries and cards, and draw no open control where `openable` is `false`. Until then a labelled button shows the full `label`, and a card with nothing to open has a button that does nothing.
- **Testing:** `checkViewStates` passes `context.onOpen`; hand it to your renderer's `onOpen` for views with `param` bindings. New check: `open-target`.
- **Editor:** the row action panel edits both kinds and the button text; pass `context.views` so it can open any view. Re-setting a row action now keeps its `visibleWhen`.
