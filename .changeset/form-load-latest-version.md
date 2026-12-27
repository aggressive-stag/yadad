---
"@yadad/renderer": minor
---

After a conflict, an edit form offers "Load the latest version" (RFC 0013 fix 2). It reads the record again, makes it the base of the form and keeps everything typed; nothing is written until the person presses Save, and that save goes under the newer version, so a second conflict is caught the same way. A field the person typed that the other change also touched is named in a status line with its value now ("Also changed by someone else: Title (now Theirs). Saving replaces it with what you typed."). What a user notices: a new button under the conflict message, and no more copying typed text out of the form before reloading. Without a conflict nothing changes.
