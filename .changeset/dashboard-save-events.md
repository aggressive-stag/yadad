---
"@yadad/renderer": minor
---

`DashboardRenderer` takes `onSaved(itemId, record)` and `onChanged(itemId)` (RFC 0013 item 11). A form embedded in a dashboard calls both when it saves, `onSaved` first; any other embedded view that writes (an in-place edit, a record action, a board move) calls `onChanged`. A reload calls neither. Nothing changes for a host that does not pass them, and users see no difference.
