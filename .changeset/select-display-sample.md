---
"@yadad/runtime": patch
---

The state grid keeps a picker's and a board column's display value inside the display field's own options. Before, the target record's display field was sampled with arbitrary fitted text ("Option <id>", "Column <value>", "No cards"), so when that field was a `select` the sampled record carried a value the select does not offer — a record the real UI could never show. The display value is now taken from the select's own options; a display field that is not a `select` still samples as fitted text, and a `select` with a single option samples that option.