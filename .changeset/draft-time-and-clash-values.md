---
"@yadad/renderer": patch
"@yadad/runtime": patch
---

Two follow-ups to RFC 0013 fixes 2 and 3. A draft now carries the moment the person typed, not the moment an effect reran, so a render after `clearDrafts` (for example a new viewer object before unmount) cannot make a cleared draft newer than the clear and write it back. In `@yadad/runtime`, a draft stamped at the same millisecond as a clear is dropped (the safe side for a sign-out), and `clearDrafts` keeps one entry per scope instead of growing. In the renderer, the "Also changed by someone else" line after "Load the latest version" now shows the other value as the person sees it elsewhere: a reference's label, a select's, "Yes" or "No", a formatted date, the tag list. A reference whose label cannot be found names only the field, and a field the other side emptied says "now empty". What a user notices: no raw ids or "true" in that line.
