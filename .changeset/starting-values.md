---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": patch
---

Starting values for a new record (RFC 0013 item 3). A form view may say `initial`: fixed values, `{ "daysFromToday" }`, `{ "hoursFromNow" }`, `{ "startOf" }` or `{ "param" }`, for fields on the form or not (core introduces the key in this version). `FormRenderer` opens a new record with them, treats them as untouched until the person changes a field, and takes a new `now` prop. When a param that starts a hidden field changes, typed input is set aside under the old value; a custom `DraftStore` then receives a record id of the form `new:[...]`. The form editor edits starting values, and the state grid's `fill` axis gains `started`.
