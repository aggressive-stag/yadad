---
"@yadad/renderer": minor
---

All five renderers take `params?: ParamValues` (RFC 0013 item 1). While a required param is missing the view says "<Label>: nothing chosen yet." (once on a dashboard) and reads nothing. When a value changes, tables go back to page 1 and a late answer for the old value is ignored. An open row edit whose record drops off the list is kept and comes back with it; a form keeps what was typed.
