---
"@yadad/runtime": patch
"@yadad/core": patch
---

An empty tags list counts as empty in conditions and row action bindings, as the records protocol says. The doc comment on a record's `version` now says that a version may repeat when the content returns to exactly what it was.
