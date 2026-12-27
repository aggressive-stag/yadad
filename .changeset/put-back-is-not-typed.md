---
"@yadad/renderer": patch
"@yadad/runtime": patch
---

Fixes: a field put back to the value it was loaded with no longer counts as typed, in edit forms, row edits and checklist rows, so saving after "Load the latest version" keeps what someone else changed. A draft holding tags loads again instead of being lost. A form only clears a draft it wrote or restored. A calendar or board that could not reach the server no longer suggests reloading the page.
