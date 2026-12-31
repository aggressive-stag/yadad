---
"@yadad/core": minor
"@yadad/runtime": minor
"@yadad/renderer": minor
"@yadad/editor": minor
"@yadad/testing": minor
---

A calendar can hold a chosen day and show a month grid on phones (card 110t; RFC 0013 item 19). `chosen` names a `date` param the calendar declares, the way `anchor` does: the calendar marks the day that param holds and, when the host passes `onChosen`, makes every day pressable — a press on any day, empty ones too, reports that day and the host writes the param; the mark follows the param. The calendar never writes the param and holds no selection of its own. `phoneLayout: "grid"` marks the days that have entries (and the chosen day) with a month grid and shows no day list on a phone, where listing every day is a very long list; `"list"` (the default) is unchanged. A day's accessible name says whether it has entries, and today and the chosen day are announced. Today moves at midnight even with no relative date in the document. A range load's `notice` is drawn beside the over-cap message. Additive: both keys are optional, so documents that validate today still validate and draw the same; no `specVersion` bump.