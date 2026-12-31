---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
---

A table view can offer a row delete (card 119): `delete` (optional) gives every row a Delete button that asks first in a dialog and then removes the record through the protocol's DELETE, sending the row's loaded version as `baseVersion`, so a record changed elsewhere is a conflict the table shows instead of deleting over it. A row the server withholds (`can.delete: false`) has no button; a refused delete shows the refusal and reads the records again, never a silent success. `confirm` gives the dialog the shape an action's confirm has (subject line included); without it the dialog uses built-in words and a danger tone.