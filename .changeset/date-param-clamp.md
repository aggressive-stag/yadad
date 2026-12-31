---
"@yadad/runtime": patch
---

The state grid keeps date param samples inside the field's min and max. Before, a date field with a min or a max could be sampled outside its range — the sample itself and the day-before and day-after variants the field axis derives from it — producing states the real UI could never produce, which the grid then skipped as limit violations. The sample and its variants are now clamped to the field's declared range: a field with no min or no max samples as before, and a field whose whole allowed range is a single day samples that day instead of being skipped.