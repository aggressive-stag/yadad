---
"@yadad/renderer": minor
---

Views recover when their data changes. A table whose page no longer exists goes to the last one that does instead of saying "No records yet."; after a conflict, an inline edit and a checklist row reload, so trying again works; a changed `sort` or `quickFilters` in the document applies to a table already on screen.

Checklists load up to 500 rows in order (they stopped at 50 without saying so), and a row opened for editing has its title in the box. A `FormRenderer` handed another record restores that record's draft instead of erasing it. Reference colours appear on every page of a table, and take no extra requests.

New: `drafts` on `CalendarRenderer` and `BoardRenderer`, used by their edit form; `DashboardRenderer` passes its own on. Counts, stats and charts write numbers in `formatting.locale`. Word diffs are computed when rows load, not on every render.
