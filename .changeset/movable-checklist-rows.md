---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": minor
---

Checklist rows can be moved up and down (RFC 0013 item 6). No `specVersion` bump; documents without `movable` draw as before.

- **Document:** `"movable": true` on a form section's `subRecords`, from core 0.26.0. It needs an `orderField` that is not `readOnly` and accepts every whole number from 1 (no `max`, a `min` of 1 or less, no step that skips one).
- **Backends:** a move is one `POST {entity}/_batch` with `update: [{ id, values, baseVersion }]`, answered with `updated`. All or nothing; every `baseVersion` is compared with the records as they were before the batch. See "Batch" in the records protocol. A server without it is told apart from one that saved, and the person reads that the move was not saved.
- **API:** core `BatchOperations.update`, `BatchResult.updated`, `SubRecordSection.movable`, `takesRowPositions`; runtime `planRowMove`, `submitMove`. The memory, key-value and HTTP adapters implement `update`. A custom `DataAdapter` that offers moving must too.
- **Conformance suite (`@yadad/testing/protocol`):** new `batch:` checks for `update`. A backend without it now fails them: say so with `offers: { batch: { update: false } }`. A backend that only updates in `_batch` says `offers: { batch: { create: false, delete: false } }`, and is checked to refuse the others with a `403`.
