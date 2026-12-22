---
"@yadad/editor": minor
---

A field can no longer be removed while something still names it: a calendar's or board's done field, saved filters, compare columns, row actions, checklists, the entity's own actions, or another entity's `display` or `colorFrom`. `removeField` takes the other entities as an optional fourth argument for that last case; `EntityFieldsEditor` passes its `entities`. A dashboard over another entity with the same field id no longer blocks a removal.
