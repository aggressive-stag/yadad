---
"@yadad/testing": minor
---

`checkViewStates` and `checkViewStatesReport` take an optional `dataSources?: readonly string[]`: the data source keys your host provides. A view that names another key fails with the new `data-source-missing` check. Without the option nothing changes. With the runtime patch released alongside, generated values also respect `maxLength`, so a document with a short `maxLength` no longer fails with `grid-fault`.
