---
"@yadad/runtime": minor
"@yadad/testing": minor
---

`viewStates` adds one `params` axis to a view that declares params (all given, optional unset, required missing), and each state's `render.params` holds the values to pass to the renderer. `checkViewStates` passes values that match its seeded records and adds the `params-missing` and `params-ignored` checks. A host `render` function must pass `state.render.params` on.
