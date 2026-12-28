---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": minor
---

Rows under headings: a table view takes `groupBy: { field, orderBy?, dir? }` (RFC 0013 item 5). Additive: documents without it validate and draw as before.

- core: `TableView.groupBy`, `TableGroupBy`, `TABLE_GROUP_FIELD_TYPES`, `TableRowGroup` and `TableProps.groups`.
- runtime: `groupSort`, `rowGroups` and `RowGroupSpan`; the state grid gains a `groups` axis on grouped tables and `TableStateRender.initialPage`.
- renderer: headings with "continued" across offset and cursor pages, and `TableRendererProps.initialPage`.
- editor: group, order and direction in the table editor.
- testing: the mock table draws `groups`, and the registry contract kit has a check for them.

**What users have to do.** A component set must draw `TableProps.groups` (one `tbody` per group, headed by a `th scope="rowgroup"`, with "(continued)"); one that does not shows the table without headings, and fails the new contract-kit check. A server must accept a sort by any stored field, a reference included. A state-grid `render` function passes `state.render.initialPage` to `TableRenderer`.
