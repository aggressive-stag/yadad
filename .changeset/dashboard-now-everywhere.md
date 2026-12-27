---
"@yadad/renderer": patch
---

A dashboard's `now` now reaches tables, counts, stats and series, not only calendars and boards (RFC 0013 fix 4). `TableRenderer` takes an optional `now` for the same purpose. What a user notices: only a host that pins `now` (a preview, a test) sees a change, because relative dates in those widgets' filters ("today") now use the pinned moment instead of the real clock. With no `now`, nothing changes.
