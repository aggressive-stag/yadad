---
"@yadad/core": minor
---

A board view can carry `emptyText` (card 113; RFC 0013 item 18): what the board says when it has no cards for its own filter, in place of "No cards yet." — fixed text of 1 to 200 characters, the same limit and shape as a table's `emptyText` (RFC 0013 item 10). The validator checks it like the table's: non-empty text, at most 200 characters. Additive: no `specVersion` bump; older documents stay valid.