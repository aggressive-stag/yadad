---
"@yadad/renderer": patch
---

A table's `emptyText` is no longer lost when a quick filter starts from a param. A quick filter still at its starting value — its `default`, which may read a param — is the view's own starting point, not the viewer's doing, so an address that sets a param a quick filter starts from (fitnotes' `#add/<day>/c/<id>` category) now shows `emptyText` instead of "No records match the filters." Only a quick filter the viewer moved away from its start, a lit saved filter, a drill, or an optional param with a value that is not a quick filter's starting point (a search box outside the view, read by the view's `filter` — todo-app's typed `search`) makes "match the filters" true. `docs/reference.md` states the rule under the table's `emptyText`.