---
"@yadad/renderer": minor
---

A table's `addForm` now hands the record it made to the host. `TableRenderer` gains an optional `onAdded(record)` prop, called after a successful add-form save, beside the panel closing and the rows reloading, so a host can go on to the new record (for example a "Track for the new record" step with Back and reload working). An `editForm`'s save never calls it, and a table without the prop behaves exactly as before. `docs/reference.md` states the behaviour under the table's `addForm`.
