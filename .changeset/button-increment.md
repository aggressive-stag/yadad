---
"@yadad/core": minor
"@yadad/runtime": patch
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": patch
---

`increment` on a number field's form item says how far a stepper button moves, apart from `step` (RFC 0013 item 17; core 0.31.0). It is a number above 0 that is a multiple of the field's `step`, or a `{ "param" }` of a `number` param that is optional or has a default. A number input gets it as the new `increment` prop. It changes the buttons only: what may be typed and saved is unchanged, and a component set that ignores the prop behaves as before.
