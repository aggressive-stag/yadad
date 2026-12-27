---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/cli": patch
---

Calendar-tied dates, a table's empty text, network errors and three fixes (RFC 0013 items 9, 10 and 13; `specVersion` stays 10).

- **`{ "startOf": "day" | "week" | "month" | "year", "offset"?: n }`** is a comparison value on `date` and `datetime` fields: the first day of that period in the viewer's zone, weeks from Monday; on a `datetime` field the first instant of that day. It is resolved before the adapter. `resolveRelativeDates` and `resolveFilter` take a `{ entity, timeZone }` context for it, and `calendarQuery`, `boardQuery`, `aggregate` and `aggregateSeries` take `entity` and `timeZone` options; without the entity such a filter matches nothing.
- **Rollover.** Relative values, `{ "daysFromToday" }` and `{ "hoursFromNow" }` too, are now resolved again at the viewer's next midnight and when a hidden page is shown again, and a view reads again when a value changed. A host that passes `now` still owns the clock.
- **`TableView.emptyText`**: what a table says instead of "No records yet." when it has no records for its own filter. The table editor offers it, and the condition builder offers "start of a period".
- **Network errors.** `createHttpAdapter` throws a `NetworkError` (`AdapterError` with the new code `network`) when a request gets no answer. **A host that switches over every `AdapterErrorCode` or `ErrorCode` must add the case.** An aborted request is passed on as it was. A failed write no longer reads as "did not work": the view says it may have been saved. Failed table, figure and checklist reads offer "Retry", as calendars and boards already do.
- The validator warns about a `pageSize` above 500, which a records-protocol server cannot answer.
