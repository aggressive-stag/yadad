---
"@yadad/runtime": patch
---

`viewStates` generates values inside each field's limits. Text is cut to `maxLength`, and the long-text record holds exactly that many characters (at most 10,000). Numbers and times find a value on `step` when no bound is one, a calendar's records stay inside its date field's `min` and `max`, and reference picker options and board columns fit the target field. A field with a limit no longer ends in a `fault` skip or a missing series state. Documents without these limits get the same states as before.
