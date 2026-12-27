---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
---

Start a new record from the last one (RFC 0013 item 3).

- A form view takes `startFrom: { view, fields }`: a new record copies those fields from the first record of a table view. What the person typed always wins, and after a save the next record starts from the one just saved. `FormRenderer` needs the table view in its `documents` prop.
- An action's input field takes `default`, a fixed or relative value the dialog opens with.
- With `startFrom`, a second submit within 500 ms with nothing changed between is ignored, and focus returns to the pressed button after the save.
- `FormViewEditor` takes `tables` and edits both keys (`setStartFrom`); taking a field off a form also takes it out of `startFrom`.
- New in `@yadad/runtime`: `copiedValues` and `actionInputDefaults`.
