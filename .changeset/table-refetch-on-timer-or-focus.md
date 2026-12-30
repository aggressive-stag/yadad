---
"@yadad/renderer": minor
---

A `TableRenderer` can now re-read its records on a timer or on focus, so a view notices what changed elsewhere without the host polling. Two optional props: `refetchInterval` (milliseconds) re-reads every interval, and `refetchOnFocus` re-reads when the window gains focus. A refetch keeps the rows on screen until the new ones land and never discards an open inline edit's or edit form's draft, so a poll never costs the user their typed input. Unset, both leave the table exactly as before: it reads on mount and when its query, `reloadKey` or a write changes. `docs/reference.md` states the rule under the table.