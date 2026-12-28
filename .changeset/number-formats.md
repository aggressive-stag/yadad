---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": minor
---

Number formats (RFC 0013 item 7). A number field may say how it is written: `"format": { "decimals": 0-6 }` or `"format": { "duration": "seconds" }` (`mm:ss`, `h:mm:ss`; needs `min` of 0 or more, a whole-number `step` and no `unit`). From core 0.28.0. The stored number does not change, and documents without the key behave as before.

- core: `NumberField.format` (`NumberFieldFormat`), optional `text` and `onText` for a number `Input` (`NumberInputExtras`), `text` for its `Display` (`NumberDisplayExtras`) and `formatValue` on `SeriesWidgetProps`.
- runtime: `formatNumberValue`, `numberInputText`, `parseNumberText`, `formatMeasureValue`; `validateRecord` says a duration's limits as times.
- renderer: formatted numbers everywhere they are shown or typed, read in `formatting.locale`. Text that cannot be read stays in the box and the draft and blocks the save.
- editor: the entity editor offers and keeps `format`.
- testing: the mock registry draws `text` and a text box for `onText`.

Component sets: draw `text` in the number `Display`; when `onText` is given, draw the number `Input` as a plain text box. A set that does not still works, showing the stored number.
