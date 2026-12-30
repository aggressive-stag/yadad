---
"@yadad/renderer": minor
---

A `FormRenderer` now offers a Cancel of its own. With an optional `onCancel` prop the form draws a Cancel button beside Save: pressing it clears the draft the form is about (only the values this form owns, so a second form of the same view on the page keeps what was typed there), empties the form — a batch composer's queued rows too — and calls `onCancel`, the host's cue to leave the page or close the panel. Cancel never saves, and a form with no changes still reports; a saved record is untouched. Hosts no longer draw a Cancel and clear the draft by hand. `docs/reference.md` states the behaviour under the form.