---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
---

A filter can compare the record's own id with the reserved field "id": `{ "op": "eq", "field": "id", "value": "<the record id>" }` selects that one record. It is legal only while the entity declares no field of that name — a declared "id" field always wins, the same rule row-action bindings follow. The validator now allows the reserved "id" in filter positions (a table's filter and its saved filters, a calendar's or board's filter, a dashboard widget's filter) and nowhere else; the runtime injects the record's id when a filter reads it; and the renderer's setup check accepts it there too, so an id-filtered view renders instead of showing a setup error. An id that matches no record leaves the view empty, never an error.