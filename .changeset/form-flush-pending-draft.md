---
"@yadad/renderer": patch
"@yadad/runtime": patch
---

A form no longer loses input typed in the last 400 ms (RFC 0013 fix 3). The pending draft write is flushed, under the old record's key, when `FormRenderer` is handed another record, when it unmounts and when the page is hidden or closed; before, it was cancelled. What a user notices: moving to another record, or closing the tab, right after typing keeps what was typed, and it comes back with the "Restored unsaved changes" notice. A saved or discarded form writes nothing afterwards. In `@yadad/runtime`, `clearDrafts` now remembers when it ran and the store drops a draft typed before that moment, so a late flush after sign-out cannot bring a cleared draft back.
