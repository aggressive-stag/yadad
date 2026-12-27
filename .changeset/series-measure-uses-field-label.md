---
"@yadad/renderer": patch
---

A series names its measure with the field's label, not its id (RFC 0013 fix 5). What a user notices: the chart's value axis reads "Maximum Estimated 1RM" where it read "Maximum est_1rm". A field with no label still shows its id. The `aggregation` prop is unchanged.
