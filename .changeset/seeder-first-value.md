---
"@yadad/testing": patch
---

The conformance seeder now reaches the first value of a field that offers more values than the suite seeds. Before, with `unique` on a text field and more than about 14 `values`, the seed window started at index 3 and never wrapped to index 0, so `values[0]` was never written and "total counts only the matching records" failed on a correct server. The offset is now conditional on the value count: a field with SEED_COUNT or fewer values keeps the historic offset, so the default fixtures' coverage the fault-detection tests depend on is unchanged; one with more values starts the window at the first value.