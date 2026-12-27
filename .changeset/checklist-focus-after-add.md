---
"@yadad/renderer": minor
---

A checklist's add box keeps the cursor after an add (RFC 0013 item 12, which changes RFC 0009 item 3). Before, the new step opened for editing with the cursor in it. Now the add box is emptied and focused, the new step is shown as plain text, and the add is still announced. What a user notices: type a step, press Enter, type the next, with no mouse; to change a step just added, click its text. Documents are unchanged.
