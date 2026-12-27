---
"@yadad/renderer": minor
"@yadad/runtime": patch
---

Two writes in a row on one record no longer make the second one a conflict.

- The record a write answered is shown at once, in every view that shares the adapter object, and the next write goes under its version. A record removed by an action leaves the view with the answer. While a write is out, that record's other write controls are disabled.
- A conflict in an action dialog keeps the dialog and what was entered, and offers "Load the latest version". A refused inline or sub-record edit offers the same, and no longer goes out under a version read since the edit started (a sub-record row could overwrite another person's title).
- Conflict and refusal messages no longer tell people to reload. The default hints changed, so a test that matches the old wording needs the new one.
- A server's write answer must be the record as that write left it (docs/records-protocol.md).

Apps need no code change. Pass the same adapter object across renders, as before.
