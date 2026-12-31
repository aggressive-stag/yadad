# HTTP records protocol

How a host's backend serves records to yadad's HTTP `DataAdapter`. The adapter (`createHttpAdapter` in `@yadad/runtime`) speaks this protocol and nothing else; a backend that implements it gets tables, forms, calendars, boards and dashboards without writing UI code.

It is in flux like the documents (no freeze is planned): a change here is a change for both sides, and ships with a release of `@yadad/runtime`.

## Basics

- **Base URL** is host configuration (e.g. `/api/records`), never part of a document. `{entity}` is an entity document's `id`.
- **Same origin.** The adapter calls `fetch` with `credentials: "same-origin"` by default, so session cookies just work. No CORS is assumed.
- **JSON** request and response bodies, `Content-Type: application/json`.
- **Ids are opaque strings.** The server picks them; the client never parses or builds one. An id is never reused for a different record, even after a delete. A server whose ids follow position (and so can shift when a record is removed) must instead require `baseVersion` on every update and delete, so a stale id conflicts rather than hitting another record.
- **Field values** are `string | number | boolean | readonly string[] | null`. Dates are `"YYYY-MM-DD"` strings, times are `"HH:MM"` strings (RFC 0008 item 14), and a `tags` field (RFC 0008 item 15) is the one type whose value is an array: a list of non-empty strings in the order entered — the server refuses a blank element (`400` at `/values/<field>`) and may trim or dedupe the rest on write; the client must tolerate that, and the display shows the list as the record holds it, repeats included. `null` means empty — for tags, so does an empty array.
- **Units.** A number is a bare number; no unit goes over the wire. A number whose entity field says [`unitFrom`](reference.md#a-unit-that-depends-on-the-record-or-the-viewer) is in the unit of the record's unit field, or of the viewer who asks. The server does any converting; the client does none.

## Record

```jsonc
{
  "id": "s12.0.2",               // opaque string
  "entityId": "set",             // entity document id
  "entityRevision": 3,           // entity revision the record was last saved under; a whole number
  "version": "2026-10-05T18:22:07.123Z", // opaque; two different contents never share one
  "values": { "weight": 100, "reps": 5 },
  "can": { "update": false }     // optional: what the current viewer may do with this record
}
```

- `can` is optional and states what the viewer making the request may do with this record: `{ "update"?: boolean, "delete"?: boolean, "actions"?: { [actionId]: boolean }, "fields"?: { [fieldId]: boolean } }`. A missing `can`, or a missing key in it, means "not stated": the client offers the action and the server decides, so servers that do not implement it change nothing. It only restricts: `"update": true` enables nothing the document does not already offer. It is a read-time snapshot for this viewer, may change without `version` changing, and is never cached across reloads or sent back: a request body never carries `can`, and a server ignores it if sent. It appears on every Record the server returns (list items, `GET`, `POST`/`PATCH`/batch responses, the `current` record of a `409`). The server still enforces: a refused write is a `403`; the client puts the edit or the moved card back, shows the response's message and reloads, which refreshes `can`. A client treats a malformed `can` (not an object, a non-boolean, an unknown key) as absent.
- `can.fields` (RFC 0008 item 9) narrows `"update"` per field: an object from field id to boolean, same rules as `actions` — only `false` restricts, a missing key means "not stated", and a malformed one drops the whole `can`. It answers "may this viewer write *this field* of this record", which is per-record data the document cannot carry (a card assignee, a row owner). The client consults it where the document offers a per-field write: inline edit of a table cell, dragging a board card across the column field, dragging a calendar entry between days. It never enables: `update: false` — or a refused write — wins whatever `fields` says. A server that never sends it changes nothing (fail-open, the server decides on write, as with the rest of `can`).
- `entityRevision` is a schema stamp, not concurrency control: the client does not convert old records on read and does not read this number. A write carries the revision the client built its `values` against, and the server stamps it on the saved record. A server never rejects a write because the request's `entityRevision` is older or newer than its own current one: it judges the `values` by its own rules, so a field it does not know is a `400` (unknown field) and everything else is accepted. The stamp is the only thing the revision changes. A server should return in a record what the write carried, but no client reads it; the conformance suite checks only that it is a whole number.
- **Records saved under an older entity revision** are served as they are. The client treats four cases like this (`packages/renderer/src/old-records.test.tsx` shows each):
  - *A value for a field the entity no longer has.* A table ignores it. An inline edit never sends it back, because an update carries only the fields that changed, so it never meets the "unknown field is a `400`" rule. The server may keep such a value in storage and may serve it; it may also strip it on read. Neither changes what the client does, and stripping is not required.
  - *A field that became required and is empty on the record.* The cell shows empty. Saving an edit of any other field of that record is refused by the client with a `required` error before any request is sent, until the person fills the field in. The server therefore never sees such a save from this client.
  - *A select value that is no longer an option.* The table shows the stored text. Saving an edit of another field is refused by the client with an `invalid-value` error, until the field is changed to a current option.
  - *A valid record with a lower `entityRevision`.* It is shown and edited like any other. A save re-stamps it with the entity's current revision (the server stamps what the request carries).

  A server needs no migration step for these, and no client reads `entityRevision`. A server that validates every write against the current entity, as this protocol asks, rejects a write that leaves such a record invalid.
- `version` is concurrency control. The client sends it back as `baseVersion` on writes; the server rejects the write if the record changed since. Two different contents of a record never share a version, so a stale `baseVersion` is always caught. A version may repeat only when the record is back to exactly the same content as when it had that version, so a content hash is allowed: a record that goes from A to B and back to A may carry A's version again. Its format is the server's business (a counter, a hash, or a timestamp fine-grained enough that two writes close together differ). Several records may share a version if the server stores them together; a write to any of them changes all of their versions.
- **The client uses what a write answers.** The `200` record of an update or an action takes the old one's place on screen at once, before anything is read again, and the next write goes under its `version`; a `204` removes the record from the view. So a write's answer is the record **as that write left it**. A client never compares versions for order: it puts an answer only in place of the version the write was sent under.

## Validating records on the server

Do not re-implement the field rules. Generate a JSON Schema (draft 2020-12) from the entity document and validate each write's `values` against it. In JavaScript, `recordJsonSchema(entity)` from `@yadad/core` returns it. Without JavaScript in the backend's runtime, generate the files at build time from the repository:

```sh
node tools/record-schema.ts entities/set.json > schemas/set.schema.json   # or: pnpm record-schema entities/set.json
```

Then, for example in Python with `jsonschema` (install `jsonschema[format]` for the `date` format check):

```python
import json
from jsonschema import Draft202012Validator, FormatChecker
validator = Draft202012Validator(json.load(open("schemas/set.schema.json")), format_checker=FormatChecker())
errors = list(validator.iter_errors(request_values))  # empty list means valid
```

Regenerate the schema whenever the entity changes revision.

What the schema says: one property per field; `additionalProperties: false` (unknown field); `required` lists required fields; optional fields also accept `null`; a required boolean must be `true`; a required text or reference field must not be blank; a select is an `enum`; a number has `minimum`/`maximum`; a date is a `YYYY-MM-DD` string within `min`/`max`; a tags field is an array of strings with `uniqueItems`, each element `pattern: "\\S"`, plus `minItems: 1` when the field is required (`minItems: 0` otherwise).

### Server-set fields (`readOnly`)

A field marked `"readOnly": true` is set by the server (an id, a created-at). Reads carry it in `values`. Writes must not send it: `validateRecord` refuses it ("<label> is set by the server"), and `recordJsonSchema(entity, { mode: "write" })` leaves it out of `properties` and `required`, so its `additionalProperties: false` rejects a write that sends one. Validate create and update bodies with the write schema; the default (stored) schema describes what a read returns. `required` together with `readOnly` is allowed: stored records must have the value, but it is never a form requirement.

### Where the schema and `validateRecord` differ

`validateRecord` (the browser check) is checked against the schema by a parity test that fails when one changes without the other. These cases are the known, deliberate differences:

- **Blank strings.** `validateRecord` treats `""` and whitespace-only strings as empty for every field type. The protocol says empty is `null`, so the schema rejects `""` for number, boolean, select and date fields (text and reference fields are strings, so an optional one accepts it). A server should reject them too.
- **Step.** JSON Schema `multipleOf` counts from zero and divides in floating point. The schema emits it only when that is exact (the step is a binary fraction such as 1, 0.5 or 0.25, and `min` is a multiple of it). Otherwise (a step like 0.1, or a `min` that is not a multiple of the step) the rule is only described in the field's `description` and the server must check it itself, counting steps from `min`. Even when emitted, `validateRecord` forgives a float error of 1e-9 that `multipleOf` does not.
- **Calendar dates.** The schema checks the `YYYY-MM-DD` shape and the `min`/`max` range exactly (as patterns), but `2026-02-30` is rejected only by a validator that asserts the `date` format (most do, when format checking is enabled).
- **Time step.** A `time` field's `step` (whole minutes, RFC 0008 item 14) has no JSON Schema keyword, so the schema checks the `HH:MM` shape and the `min`/`max` range only and `validateRecord` is the step gate. A server must check it itself.
- **Text length.** A `text` field's `maxLength` (RFC 0008 item 13c) is enforced by `validateRecord` (counting characters as code points), on record forms and on action input alike. `recordJsonSchema` carries it as `maxLength` on the property (JSON Schema also counts code points), so a server validating with the schema refuses what the client refuses.
- **Tag duplicates.** The schema says `uniqueItems`; `validateRecord` leaves repeats to the input (the chips widget prevents them), so `["a", "a"]` passes the browser check and a server should reject it.

## Endpoints

| Method and path | Body | Success |
| --- | --- | --- |
| `GET {base}/{entity}?filter=&sort=&offset=&limit=` (or `cursor=` instead of `offset=`) | — | `200 { "items": Record[], "total"?: number, "next"?: string \| null }` |
| `GET {base}/{entity}/{id}` | — | `200 Record` |
| `POST {base}/{entity}` | `{ "values", "entityRevision" }` | `201 Record` |
| `PATCH {base}/{entity}/{id}` | `{ "values", "entityRevision", "baseVersion" }` | `200 Record` |
| `DELETE {base}/{entity}/{id}?baseVersion=` | — | `204` |
| `POST {base}/{entity}/_batch` | see below | `200 { "created": Record[], "deleted": string[], "updated"?: Record[] }` |
| `POST {base}/{entity}/{id}/actions/{action}` | `{ "input"?, "entityRevision", "baseVersion" }` | `200 Record`, or `204` when the action removed the record |

`{id}` is URL-encoded. Ids never start with `_`, so `_batch` cannot collide with one.

### Listing

- `filter`: a URL-encoded JSON condition, exactly the `Condition` AST from `@yadad/core` (ops `eq neq gt gte lt lte in contains empty notEmpty and or not`). Optional. A bad filter is a `400` whose first error `path` starts with `/filter`. What each op means is what `evaluateCondition` in `@yadad/runtime` answers; the memory adapter and the conformance suite use that function, so they cannot disagree with it:
  - **Empty** is `null`, a missing value, or blank text. Zero and `false` are values, not empty, so `eq 0` and `eq false` match them and `empty` does not. For a `tags` field an empty list is empty too, and a server stores one as `null`.
  - **`eq`** compares exactly: text is case-sensitive and accents count (`"alpha"`, `"Alpha"` and `"álpha"` differ). A value of another type never equals.
  - **`neq`** is "not `eq`", so a record whose field is empty matches `neq` with any value. A SQL backend has to handle `NULL` for this.
  - **`gt gte lt lte`** compare numbers as numbers, and dates and instants as their canonical text. They never match an empty value, and never match across types (`10` is greater than `9`).
  - **`contains`** on text compares lower-cased text: `"ALPHA"` finds `"alpha"`. Accents count (`"alp"` does not find `"álpha"`), and non-ASCII letters are lower-cased too (`"ÁLP"` finds `"álpha"`). It never matches an empty value. On a `tags` field it is element membership: it matches a whole element exactly, case included, and `"re"` does not find a tag `"red"`.
  - **`in`** matches when the value is listed. On a `tags` field it matches when any element is listed.
  - **`not`** is plain negation, so `not (gt 5)` does match a record with an empty value, because `gt 5` did not. A SQL backend must not let `NULL` leak through `NOT`.
  - **`and`, `or`** are the usual all and any.
- `sort`: URL-encoded JSON array of `{ "field", "via"?, "dir": "asc" | "desc" }`, first key first. Empty values sort last in both directions. Optional; without it the order is the server's choice but stable. Records whose sort keys are all equal come in an order of the server's choice, but the same order on every request, so offset or cursor paging neither repeats nor skips a record. A bad direction, an unknown field and malformed JSON are each a `400`.
  - **A sort may name any stored field, a reference included** (by its id, as text). A table with `groupBy` sends the group keys first (`orderBy`, then the grouped field, then the viewer's sort) and draws a heading where the grouped value changes between neighbouring rows, so rows with equal values must come next to each other, on offset and on cursor pages alike. A server that orders by a looser key than equality (case-folded text, say) still orders by the next sort keys within it; the client treats texts that differ only in case, accents or leading zeros as one group.
  - **A sort key may go through a reference** (card 116): `{ "field": "<a field of the target>", "via": "<a reference field of the listed entity>", "dir": ... }` orders rows by `field` on the record the reference points to, so a list orders rows by a field of the record it references. A row whose reference is empty, or points at a missing record, reads the value as empty and sorts last in both directions. `via` must name a reference field the server knows on the listed entity, and `field` a field of the record it points to; an unknown `via` or `field`, a `via` that is not a reference, and a `field` the target does not have are each a `400`. A sort goes through one reference only: the target's own reference fields are not sort keys through it.
  - **Text order.** The order of two non-empty texts is the server's collation; any stable one follows the protocol, byte order included. The engine's own adapters use `Intl.Collator` set to numeric digits and base sensitivity (case and accents do not separate two texts, and `"item 2"` comes before `"item 10"`), so a server that collates differently orders rows differently from the memory adapter. The conformance suite holds a server to the engine's order unless told it orders by the bytes of the UTF-8 text (`textOrder: "bytes"`); a third collation is listed as known deviations. Empty values sort last whatever the collation. Numbers sort as numbers, dates and instants as their canonical text, `false` before `true`.
- `offset` (default 0, minimum 0) and `limit` (default 50, minimum 0, maximum 500). `limit=0` is legal: `items` is empty and `total` is still the real count (a count widget uses this). A `limit` above 500, a negative or non-integer `offset` or `limit` is a `400`. A server never reduces a `limit` above 500 to 500: the client asked for a page it will not get, so it is told. An `offset` past the last record is legal and gives an empty page.
- `total` counts every record matching `filter`, ignoring `offset` and `limit`. It is optional: a server that does not count leaves it out.
- `cursor` is an alternative to `offset` for servers that page without counting: the opaque `next` of the previous response, which the client passes back and never parses. Sending both `cursor` and `offset` is a `400`. A server that has no cursors answers a `cursor` with `400`: ignoring it would serve page one for ever. `next` is `null` or absent on the last page. A response with neither `total` nor `next` has no way to say "there is more", so the client treats it as the last page. `limit=0` is a count request and needs `total`.

Relative dates never reach the server. A `{ "daysFromToday": N }` value is resolved by the runtime to a concrete `YYYY-MM-DD` date on every load, before the filter goes to the `DataAdapter`, so the server receives only concrete dates. A `{ "hoursFromNow": N }` value (a `datetime` field, whole hours, negative is the past) is resolved the same way to the stored `...Z` instant, so the server receives only concrete instants. A server that also accepts the `daysFromToday` leaf directly should validate it like any other value, and answer `400` rather than `500` when it does not support it.

The server must translate conditions by whitelist: every op and field id is checked against what it knows and mapped to its storage. It never builds a query from strings in the request. An unknown op or field is a `400`. `viewerIn` is a condition op for documents, not for the wire: the client adapters refuse a filter that contains one, and a server treats it as an unknown op (`400`). Scoping records to the signed-in user belongs on the server.

There is no cross-field search box in the protocol (RFC 0009 item 6, deferred by the owner): a host that wants one keeps translating its own box into `Query.filter`, and a second consumer asking for the same box promotes it to a micro-RFC against that item.

### Union lists are read-only host entities

A view names exactly one `entity`, so a single list over two entities — tasks *and* occurrences in one paged, sorted table — is not a document feature. It is a data source feature (RFC 0009 item 2, ratified): the host exposes the combined list as a **read-only entity** whose adapter serves the union from shared storage, and the document knows nothing about it — one document, one entity, every validator unchanged. This is the production pattern already proven by the todo app's `completion` entity. Such an entity declares no write surface the host cannot honor: reads, filters and sorts are the union's; a write is the host's choice, refused (`403`) when the underlying record's own rules do not allow it. An in-contract union (a document naming N entities and a column mapping) stays closed until a second consumer proves this pattern insufficient.

### Select options that live on the server are filled at build time

A select field's `options.values` is part of the document and of its validation: `validateRecord` checks a stored value against it, `recordJsonSchema` emits it as an `enum`, and the state grid and board columns read it. A list that lives on the server (RFC 0010 item 3, ratified) is therefore filled into the document at host build time, and the filled document is validated like any other. The committed document may carry a placeholder only if the host's loader replaces it before validation runs. A dynamic option source is not part of the contract. To point at server records in-contract, use a `reference` field, which the data source already serves.

### Membership rows are records; authorization is not

Access *control* is the server's alone and stays out of documents — `can` is server output by design (RFC 0006), and no document verb says "who may see". Membership *rows* are ordinary records (RFC 0009 item 7, ratified): a `member` entity with reference fields (`list`, `person`) served like any other entity, shown as a table, edited with the verbs that already exist. "Leave this list" is a record action on the member's own row, whose server-side check enforces "only that member (or the owner)". A `403` from that check is the answer; the boundary stands for permissions and never excluded rows about people.

### Writes

- **Create:** `values` holds the fields to set. Omitted fields are empty, except that a server may **fill in** a missing `required` value (a default, the server's today) as long as the response shows it. It may not store a record with a required field empty: a create without one is either a `201` whose record holds the value, or a `400` at `/values/<field>`.
- **Update:** `values` is a partial patch. An omitted field is unchanged (a `readOnly` field the server derives from a changed one may change with it), an explicit `null` clears it. `baseVersion` is required. An empty `values` is a no-op: `200` with the current record and its version unchanged (a stale `baseVersion` is still a `409`). The client skips the request when nothing changed, but servers must accept it.
- **A field with no empty state.** A server may be unable to hold some optional field empty: a flag that is only on or off, a setting that always has a value. For such a field an explicit `null` is never ignored and never a `500`: the server either refuses it (`400` at `/values/<field>`) or stores the field's default, and the response shows that value. A field that can be empty is cleared by `null`.
- **Values that must be unique.** A server may require that no two records share a value (a name). A create or update that would break this writes nothing and answers at `/values/<field>`, with `400 invalid-value` or `409 conflict`. Such a `409` has no `current`; a stale `baseVersion` is still judged first.
- **Delete:** `baseVersion` is optional. When present, the server rejects the delete with `409` if the record changed since. Clients send it whenever they have it.
- **Records that are never deleted.** An entity may refuse every delete. Each of its records then says `can.delete: false`, a delete is a `403` (a stale `baseVersion` is still a `409`, judged first), a `_batch` that deletes is a `403` at `/delete/<index>` and writes nothing, and no action removes a record.
- **An entity that takes no create** (computed by the server, or a single record) answers every `POST {base}/{entity}` with `403` or `405`, before it judges the values. It may still allow updates, deletes and actions on the records it has.
- **Stale and invalid at once:** check `baseVersion` first. A write whose `baseVersion` is stale is a `409`, even if its `values` are also invalid: the values were built against a record that has since changed, so judging them is meaningless, and the `current` record in the `409` is what the client needs to merge and resubmit. Only a write with a current `baseVersion` gets a `400` for bad values. (The client validates before sending, so a `400` on a fresh write means the server's rules are stricter.)
- An unknown field id in `values` is a `400` at `/values/<field>`, never silently dropped. A value of the wrong type is a `400` at `/values/<field>` too. A key the body should not carry (a `can`) is ignored.
- The server validates values against its own rules and may be stricter than the entity document (for example, a date that must be near the server's today). The server is the authority on "today".

### Batch

```jsonc
// request
{
  "entityRevision": 3,
  "create": [ { "values": { ... } }, ... ],                                    // optional
  "update": [ { "id": "s1", "values": { "order": 2 }, "baseVersion": "7" } ],  // optional
  "delete": [ { "id": "s12.0.2", "baseVersion": "..." }, ... ]                 // optional; baseVersion optional per item
}
// 200 { "created": [Record], "deleted": ["s12.0.2"], "updated": [Record] }
```

All or nothing: if any item fails, nothing is written and the response is the error for the first failing item. The order is deletes, updates, creates. The answer's `deleted` lists the ids removed, and every record in `created` and `updated` is a full Record.

Its `path` is a JSON Pointer into the batch *request body* above, not into a record: the third `create` item's `reps` value is `/create/2/values/reps`, and a stale second `delete` is `/delete/1/baseVersion` (with `409` and `current`, the 0-based index in the request; it matches `/baseVersion` on a single write).

**Updates** change several records in one step, which is how a checklist row is moved (RFC 0013 item 6).

- Each item is a partial patch, judged like a `PATCH`: an omitted field is unchanged, `null` clears it, and values are checked against the server's rules (`400` at `/update/<index>/values/<field>`). An empty `values` changes nothing and keeps the version, but its `baseVersion` is still checked.
- `baseVersion` is required on every item (`400` at `/update/<index>/baseVersion`), and a stale one is a `409` there, with `current`, before the values are judged.
- **Every `baseVersion` is compared with the records as they were before the batch.** A backend that gives several records one version (they are stored together) must not refuse the second item because the first was just written.
- A record the viewer may not update is a `403` at `/update/<index>`, and one that does not exist is a `404` at `/update/<index>/id`. The path matters: a `404` that names no item is read as "this server cannot update in a batch", not as "a record is gone".
- An id appears once in `update`, and not in `delete` as well: `400` at `/update/<index>/id`.
- When `update` is sent, the answer has `updated`, listing **exactly** the ids sent. A server that does not know `update` may answer `200` without doing anything, so the client takes the batch as saved only when `updated` holds exactly those ids, and otherwise says the move was not saved.

**A backend may take only some of the three.** One it does not take in a batch is a `403` at `/<create|delete>/0`, and nothing is written: a server that only reorders takes `update` and refuses the others.

## Errors

Every non-2xx response has the same body shape as document errors in `@yadad/core`:

```jsonc
{ "errors": [ { "path": "/values/reps", "code": "invalid-value", "message": "Reps must be at least 1.", "hint": "Enter 1 or more." } ] }
```

- `path` is a JSON Pointer into the request body (`""` for the request as a whole, `/filter/...` for a bad filter in the query string).
- `code` is one of `type`, `required`, `unknown-property`, `invalid-value`, `not-found`, `conflict`, `unauthorized`, `forbidden`.
- `message` is for a person; `hint` says what to change.
- This holds for every non-2xx answer, including a route or method the server does not support (`404` or `405`) and a body that is not JSON (`400`). A framework's own `{ "detail": ... }` page is not the protocol's body.

| Status | When | Body extras |
| --- | --- | --- |
| `400` | Bad filter, sort, paging, unknown field, invalid value | — |
| `401` | Not signed in | — |
| `403` | Signed in but not allowed, e.g. a write to a record whose `can` says `false` | — |
| `404` | Unknown entity, or no such record for this user (another user's record is also a `404`) | — |
| `409` | `baseVersion` is stale | `"current": Record` (or `null` if it was deleted) so the client can show or merge it |

### Actions

`POST {base}/{entity}/{id}/actions/{action}` runs a command the entity declares (its `actions`). `{action}` is an action id.

```json
{ "input": { "reason": "duplicate of s4" }, "entityRevision": 3, "baseVersion": "7" }
```

- `input` holds the declared input fields' values; absent or `{}` when there are none. An unknown input id is a `400` at `/input/<field>`.
- `baseVersion` is required and is checked first: a stale action is a `409` with `"current"`, even if `input` is also invalid. `entityRevision` is a schema stamp, as on writes.
- `200 Record` is the record after the action, with its new `can`. `204` means the action removed the record.
- `403` the viewer may not run it (or `can.actions` said so); `404` unknown entity, record or action; `409` stale **or** no longer applicable (the message says why, `current` is the record now). A client reloads on both and does not retry.
- `can.actions` is an object from action id to boolean; only `false` restricts, and a malformed one is dropped as a whole, like the rest of `can`.
- To guard an action by more than the record's own change, make `version` cover that other state (several records may share a version when stored together).
- **Datetimes in `input`** travel in the one stored form, exactly as a `datetime` field's value does — see "Datetimes on the wire" below. An input of type `datetime` whose value is not canonical is a `400` at `/input/<field>`, like any other invalid value.

The adapter turns these into typed errors; it does not retry writes on its own.

## Datetimes on the wire

A `datetime` field's value is an instant, and it travels in exactly one form: `YYYY-MM-DDTHH:MM:SS.sssZ` — UTC, always three fractional digits, always the trailing `Z` (what `Date.prototype.toISOString` prints). One form means string order is time order, so every adapter, the in-memory sort and a SQL `ORDER BY` agree without parsing.

- A server holding finer precision truncates to milliseconds on the wire.
- An offset (`+02:00`), a missing `Z`, other precision or a calendar-invalid value (`2026-02-30T00:00:00.000Z`) is `invalid-value` with a hint that shows the form. `null` is empty.
- `min` and `max` properties are canonical instants, like a `date`'s. `recordJsonSchema` emits `format: "date-time"` plus a `pattern` for the canonical form; the exact range check and the calendar-validity check are stated in the field's `description` and enforced by `validateRecord`, as with `date` (see "Where the schema and `validateRecord` differ").
- Conditions on a `datetime` take `eq neq gt gte lt lte in empty notEmpty` — never `contains` — with a canonical instant as the value.
- Everything human-facing is the viewer's business, not the wire's: the renderer formats with `formatDateTime` in the viewer's zone and locale, and the quick filter converts a from/to range typed in the viewer's zone to instants (the from is the start of its minute, the to the last millisecond of its minute, so 10:00–10:30 includes 10:30:59.999).

## Paging without a total

`total` is optional and a continuation token is available, so a server that never counts can still page (see "Listing" for the parameters):

- `{ "items": Record[], "total"?: number, "next"?: string | null }`. A server may return `total` (as the counting adapters do), `next` alone (cursor only), or both. A response with neither has no way to say "there is more", so the client treats it as the last page.
- `next` is **opaque**: the client passes it back untouched as `cursor` and never parses it. `null` or absent means the end.
- The client's rule: no `total` and a `next` switches it to cursors, and it keeps a stack of the cursors it visited so Previous works without the server supporting backward cursors; the pager shows "Page 2" with no "of N". Changing the sort, a quick filter or the page size clears the stack.
- The table never "loads more": appending rows without bound changes where focus goes, so the client keeps Previous and Next on both paths.
- `notice` (optional): the server's statement about this one answer, `{ "tone": "info" | "warning", "text": string }`, for example `{ "tone": "warning", "text": "Served without vector search" }`. `text` is plain text, never markup, and is not empty. It is per response and never cached or sent back, and it changes no record. A client drops a malformed `notice` (wrong tone, non-string or empty text, extra keys) with a console warning and shows the page without it.
- `limit=0` is the count request and needs `total`. A count widget against a counting-free server walks pages up to the 5,000-record cap and shows what it read, or "5000+" when the cap was hit with more pending.
- `cursor` and `offset` together is a `400`.

## Checking a backend

`@yadad/testing/protocol` checks a backend against this document, over HTTP, from the backend's own CI. `runConformance(options)` returns one result per check, and `describeConformance(options)` runs it as a Vitest suite. It takes a base URL, a credential header and an entity document (options say what the document cannot: records that are never deleted, no create, unique values, fields with no empty state, what an action needs, which of create, delete and update `_batch` takes); it covers paging (offset and cursor), every condition operator, sorting, versions, the error body, `_batch`, the entity's declared actions, and `can` with `403`. The expected answer to a filter or a sort comes from `evaluateCondition` and the sort in `@yadad/runtime`.

**It writes and deletes records.** Run it against a test account, never against data you keep. It makes its own records (and a parent record if the entity needs one), and removes them at the end, also when a check throws; records of an entity that is never deleted stay. For an entity with no create it writes nothing: it reads the records that are there. It deletes only what it made, or what its own actions made. It refuses to start when the account already holds records of the entity, unless the caller sets `allowExistingRecords`. The credential goes only in the request header, never in a result or an error. A check the backend does not offer is reported as skipped, with the reason. A backend lists the checks it fails today as known deviations, each with a reason; a listed check that passes fails the run, so the list cannot go stale. See `docs/reference.md` for the options.

## Examples

Compact request and response pairs for each endpoint, for an entity `set` (fields `weight`, `reps`, `day`, `notes`; `notes` is a text field).

**List with filter and sort.** `filter` is `{"op":"gte","field":"weight","value":100}` and `sort` is `[{"field":"day","dir":"desc"}]`, URL-encoded:

```
GET /api/records/set?filter=%7B%22op%22%3A%22gte%22%2C%22field%22%3A%22weight%22%2C%22value%22%3A100%7D&sort=%5B%7B%22field%22%3A%22day%22%2C%22dir%22%3A%22desc%22%7D%5D&offset=0&limit=2

200 { "items": [ { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "7", "values": { "weight": 100, "reps": 5, "day": "2026-10-05" } } ], "total": 1 }
```

**List with per-record permissions.** The second record is locked for this user, so the server states `can` on it (the first states nothing):

```
GET /api/records/set?limit=2

200 { "items": [
  { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "7", "values": { "weight": 100, "reps": 5, "day": "2026-10-05" } },
  { "id": "s14", "entityId": "set", "entityRevision": 3, "version": "2", "values": { "weight": 90, "reps": 8, "day": "2026-10-07" }, "can": { "update": false, "delete": false } }
], "total": 2 }

PATCH /api/records/set/s14
{ "values": { "reps": 9 }, "entityRevision": 3, "baseVersion": "2" }

403 { "errors": [ { "path": "", "code": "forbidden", "message": "You are not allowed to update this record.", "hint": "Ask the owner." } ] }
```

A filter never carries a viewer: the client refuses a `viewerIn` condition in a filter before it sends a request, so the server never has to parse one. Who is asking comes from the server's own session, and `can` is how it tells the client.

**Count only** (`limit=0`): `GET /api/records/set?limit=0` returns `200 { "items": [], "total": 41 }`.

**Cursor paging** (a server that does not count; the first request has no `cursor`): `GET /api/records/set?limit=2` returns `200 { "items": [ …2 records… ], "next": "9f3a" }`, then `GET /api/records/set?limit=2&cursor=9f3a` returns the following two, and the last page answers `"next": null` (or leaves `next` out). No `total` appears anywhere; the client passes `next` back untouched as `cursor`.

**Get:**

```
GET /api/records/set/s12

200 { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "7", "values": { "weight": 100, "reps": 5, "day": "2026-10-05" } }
```

**Create:**

```
POST /api/records/set
{ "values": { "weight": 105, "reps": 3, "day": "2026-10-06" }, "entityRevision": 3 }

201 { "id": "s13", "entityId": "set", "entityRevision": 3, "version": "1", "values": { "weight": 105, "reps": 3, "day": "2026-10-06" } }
```

**Patch** (only `reps` changes):

```
PATCH /api/records/set/s12
{ "values": { "reps": 6 }, "entityRevision": 3, "baseVersion": "7" }

200 { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "8", "values": { "weight": 100, "reps": 6, "day": "2026-10-05" } }
```

**Delete:**

```
DELETE /api/records/set/s12?baseVersion=8

204
```

**Batch** (delete one, create one):

```
POST /api/records/set/_batch
{ "entityRevision": 3, "delete": [ { "id": "s12", "baseVersion": "8" } ], "create": [ { "values": { "weight": 110, "reps": 2, "day": "2026-10-07" } } ] }

200 { "created": [ { "id": "s14", "entityId": "set", "entityRevision": 3, "version": "1", "values": { "weight": 110, "reps": 2, "day": "2026-10-07" } } ], "deleted": [ "s12" ] }
```

**Action, allowed** (the entity declares `archive`, which removes the record):

```
POST /api/records/set/s12/actions/archive
{ "entityRevision": 3, "baseVersion": "8" }

204
```

**Action, kept** (the entity declares `note`, whose input is one text field; the record comes back with its new `can` — the server says the viewer may not run `note` a second time):

```
POST /api/records/set/s12/actions/note
{ "input": { "notes": "personal record" }, "entityRevision": 3, "baseVersion": "8" }

200 { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "9", "values": { "weight": 100, "reps": 6, "day": "2026-10-05", "notes": "personal record" }, "can": { "actions": { "note": false } } }
```

**Action, not allowed** (the viewer may not run it, or `can.actions` said so — this is the same request whose `200` is just above, sent after that response; the `200` carried `"can": { "actions": { "note": false } }`):

```
POST /api/records/set/s12/actions/note
{ "input": { "notes": "personal record" }, "entityRevision": 3, "baseVersion": "9" }

403 { "errors": [ { "path": "", "code": "forbidden", "message": "You are not allowed to run this action.", "hint": "Ask the owner." } ] }
```

**Action, stale** (`baseVersion` is checked before `input`, so a stale action with invalid input is still this; the `409` for "no longer applicable" looks the same and the client reloads on both):

```
POST /api/records/set/s12/actions/note
{ "input": { "notes": "personal record" }, "entityRevision": 3, "baseVersion": "8" }

409 { "errors": [ { "path": "/baseVersion", "code": "conflict", "message": "This set was changed since you loaded it.", "hint": "Reload it and try again." } ],
      "current": { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "9", "values": { "weight": 100, "reps": 6, "day": "2026-10-05", "notes": "personal record" } } }
```

**Batch of updates** (two rows exchange their positions; both hold version `7` because this server stores a list together):

```
POST /api/records/step/_batch
{ "entityRevision": 1, "update": [ { "id": "s2", "values": { "order": 1 }, "baseVersion": "7" }, { "id": "s1", "values": { "order": 2 }, "baseVersion": "7" } ] }

200 { "created": [], "deleted": [], "updated": [
  { "id": "s2", "entityId": "step", "entityRevision": 1, "version": "8", "values": { "order": 1 } },
  { "id": "s1", "entityId": "step", "entityRevision": 1, "version": "8", "values": { "order": 2 } }
] }
```

**400, invalid value** (here in a batch, so `path` points into that request body):

```
POST /api/records/set/_batch
{ "entityRevision": 3, "create": [ { "values": { "weight": 100, "reps": 5 } }, { "values": { "weight": 100, "reps": 0 } } ] }

400 { "errors": [ { "path": "/create/1/values/reps", "code": "invalid-value", "message": "Reps must be at least 1.", "hint": "Enter 1 or more." } ] }
```

**409, stale `baseVersion`** (the record is at version `8`, the client still holds `7`):

```
PATCH /api/records/set/s12
{ "values": { "reps": 7 }, "entityRevision": 3, "baseVersion": "7" }

409 { "errors": [ { "path": "/baseVersion", "code": "conflict", "message": "This set was changed since you loaded it.", "hint": "Reload it and try again." } ],
      "current": { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "8", "values": { "weight": 100, "reps": 6, "day": "2026-10-05" } } }
```

**Datetime value** (the entity also declares a `datetime` field `loggedAt`), and the same field refusing a non-canonical string:

```
PATCH /api/records/set/s12
{ "values": { "loggedAt": "2026-10-05T18:22:07.123Z" }, "entityRevision": 3, "baseVersion": "9" }

200 { "id": "s12", "entityId": "set", "entityRevision": 3, "version": "10", "values": { "weight": 100, "reps": 7, "day": "2026-10-05", "loggedAt": "2026-10-05T18:22:07.123Z" } }
```

```
PATCH /api/records/set/s12
{ "values": { "loggedAt": "2026-10-05T20:22:07+02:00" }, "entityRevision": 3, "baseVersion": "10" }

400 { "errors": [ { "path": "/values/loggedAt", "code": "invalid-value", "message": "\"loggedAt\" must be a UTC instant like 2026-10-05T18:22:07.123Z.", "hint": "Send UTC with milliseconds and a trailing Z." } ] }
```
