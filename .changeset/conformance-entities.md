---
"@yadad/testing": minor
---

`@yadad/testing/protocol` can now run entities it could not before. New optional options: `offers.delete: false` (records are never deleted), `offers.create: false` (a computed or single-record entity: reads only, writing nothing), `unique` (fields whose values no two records share), `actions` (input values and a prepared record per action), `noEmptyState` (what `null` does to a field that cannot be empty) and `textOrder: "bytes"`. Two checks are fixed: "a field left out keeps its value" no longer compares `readOnly` fields, which a server may derive, and "a can is well formed" now also sees the records from `refusals`.

The protocol document now says what a server answers for a field with no empty state, a value that must be unique, records that are never deleted and an entity with no create, and that text order is the server's collation.
