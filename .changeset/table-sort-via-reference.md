---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/testing": minor
---

A sort key may go through a reference field (card 116; core 0.34.0). A table's `sort` key `{ "field", "via", "dir" }` orders rows by `field` on the record the reference points to, so a table over a reference can sort by a field of the record it references — a set list ordered by its exercise's position, say. `via` names a reference field of the row's entity; `field` a declared, plain field of the record it points to (no chaining, no `tags`, the reserved id is not a field). A row whose reference is empty or dangling reads the value as empty and sorts last in both directions. Calendar and board sort keys take `via` the same way. The runtime resolves the key through a `ReferenceSortResolver` (`viaSortResolver` builds one from an entity map; the memory and key-value adapters take one via `AdapterOptions.entities`), and the conformance suite checks a server with its `viaSort` option. Additive: no `specVersion` bump; older documents stay valid.