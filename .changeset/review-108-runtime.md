---
"@yadad/runtime": minor
---

Totals and charts over long data are right. `sum`, `avg`, `min`, `max` and `countDistinct` follow every page of a server that sends no `total` (they covered only the first 500 records); when the 5,000-record ceiling cuts one, `partial` is true. A date series past its cap keeps the newest buckets, also when it is sorted newest first.

The HTTP adapter shows the server's own message for any status, reads 422 like 400, and rejects an answer that is not the protocol's (a sign-in page, a proxy error) instead of returning `undefined`. A list that answers 404 is still empty, with one console warning naming the address.

New: `resolveReferences` reads a reference's label and `colorFrom` colour in one request per record, and tells a deleted record (`null`) from one that was not looked up (absent). An unchanged tags value is no longer sent as a change.
