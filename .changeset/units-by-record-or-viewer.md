---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": minor
---

A unit that depends on the record or the viewer (RFC 0013 item 8, core 0.32.0): a number field takes `unitFrom`, exactly one of `{ "field": "<a text or select field>" }` and `{ "fact": "<a select viewer fact>" }`. It is a label only; nothing is converted. A unit that is not known for certain is not shown, typed numbers are not saved under another unit than the one they were typed in, and a sum, average, minimum or maximum over mixed units shows no number.

What changes for existing documents: `stat` and `series` widgets now show a number field's plain `unit` (`min`, `max`, `sum`, `avg`), in the value, the value header and `formatValue`.

For hosts: pass viewer facts through `resolveViewer`, also when they equal the default. `ResolvedViewer.facts` entries now carry `defaulted: true` when the host gave no value (and `label` for a labelled choice), so a test comparing them exactly needs updating. `aggregate` and `aggregateSeries` report `unit` and `mixedUnits` when given `entity`, and give no `value` for mixed units.
