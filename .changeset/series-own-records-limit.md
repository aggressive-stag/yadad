---
"@yadad/runtime": patch
---

A series widget over a table with a reference quick filter now counts only the series' own records against the limit, not the picker's target records. The picker's targets belong to the reference target entity and fail the series entity's validation, so counting them with the series' own records made every group value look unusable and skipped the series with reason "limit" even when it was genuinely within the limit. A series whose own records really do show no group under the view's filter is still skipped, so the testing kit is not any less strict.