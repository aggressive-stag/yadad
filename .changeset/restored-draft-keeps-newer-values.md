---
"@yadad/runtime": minor
"@yadad/renderer": patch
---

A restored draft no longer replaces a change someone else made to the same field. Until now the edit form, the record form and the row edit restored the typed text over the record as it was then and saved it under the current version, so the other value was lost unseen. Now both values are shown and nothing is saved until "Load the latest version" is pressed. A change to another field is taken over without a word, and "The record changed elsewhere since then" is gone.

A draft of a record edit now also keeps what each typed field held when it was typed over (`Draft.was`). Runtime adds `draftWas`, `unseenChanges` and `draftBasis`.

What to do:

- A custom `DraftStore` keeps working. To avoid asking people needlessly, store `was` as given.
- A draft written by an earlier release on another version of the record asks about every typed field that differs from it.
- A host that fills a store itself for an existing record (a state preview) gives `recordVersion`, or the form asks.
- A test that matches the removed sentence needs updating.
