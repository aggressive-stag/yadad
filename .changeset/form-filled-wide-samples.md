---
"@yadad/runtime": patch
---

A form's filled state now samples the longest allowed text and the widest number the field's limits allow, reusing the kit's long-sample and widest-number helpers, instead of only short samples — so a form that breaks on long text or large numbers is exercised by the filled state. A field with no `maxLength` or no numeric limit still samples a valid value and is not skipped.