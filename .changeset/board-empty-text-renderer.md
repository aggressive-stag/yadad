---
"@yadad/renderer": minor
---

A board with no cards says why (card 113; RFC 0013 item 18), as the table does: a board whose filter leaves no cards says "No cards match the filters." when an optional param with a value narrows it — a search box outside the view, read by the view's `filter` — and `emptyText`, or "No cards yet." without one, when it is empty of its own. The view's own fixed `filter` is not the viewer's doing (card 112's rule on tables): a filter that matches nothing on its own gets `emptyText`. Loading, a failed load and a missing param keep their own words.