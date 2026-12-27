---
"@yadad/renderer": patch
---

A table's `addForm` now receives the table's `viewer` and `drafts` (RFC 0013 fix 1). Before, the form fell back to the viewer document's defaults and kept no draft. What a user notices: the add form shows and hides fields (and applies `requiredWhen`) for the signed-in viewer, the same as the form view does on its own. A field the viewer may not see no longer appears, and one it may see appears even when the defaults hid it. A field that is `required` on the entity but hidden from the viewer blocks the save with the message `"<field>" is required.`, as that form does on its own. With a draft store, unsaved input in the add form is kept and restored.
