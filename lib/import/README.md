# Importing a picked file

Read the selected CSV or first XLSX sheet with `readRows(file)` from
`lib/import/browser.js`. Use a browser worker for a large file. The reader
accepts up to 20 MiB and 10,000 data rows. It returns headings and cell values.
`matchHeadings` reports ambiguity, unread headings and missing fields.

Use one server-issued review key for the entire import. Send the mapped rows
in order with `reviewParts(rows)` from the browser entry. Each part fits within
the default Server Action body limit. Store each part under its ordinal in the
person’s review so repeating an upload can acknowledge the same bytes.
On the server, bound the complete review, validate every field, reject duplicate
or missing ordinals and seal it before saving. A client-supplied status, key,
model, row count, existing-keys list or owner is never a grant to write.

## Review and save

1. Select the model on the server. Derive the actor and the allowed owner from
   the session. Map and validate the scalar fields and supply a stable,
   database-unique key for each row. Run `checkRows` over the complete review,
   including duplicates across upload parts. Check required headings. Retain the
   sealed entries and initial state from `startImport(checked)` in the person's
   review store. Expire unused reviews and cap their aggregate size.
2. Give `ImportCheck` the review key, `checked={importSample(checked)}`,
   headings, translated field labels, and `addsLeft={(await roomToday()).addsLeft}`.
   It shows the daily room before saving. The Mac and older Workers can return
   `null`. Reopening the review uses the stored `initialProgress` described below.
3. Connect `onSavePart(reviewKey)` to a server action. Authorize the person on
   each request and load that review's current state. Pass it to `saveImportPart`
   with the following server-owned options.

```js
const options = {
  model: 'Contact',
  prepare: row => ({ id: row.key, name: row.name, ownerId: review.ownerId }),
  existingKeys: keys => existingContactKeysFor(review.ownerId, keys),
  roomToday,
  readReceipt: index => readOwnedReceipt(review.id, actor.id, index),
  compareAndSet: (revision, next, receiptChange) =>
    replaceReviewAtRevision(review.id, actor.id, revision, next, receiptChange),
};
const state = await saveImportPart(review, options);
return importProgress(state, review.undoToken, review.id);
```

The model, read and review store in this example belong to the generated app.
Implement `replaceReviewAtRevision` in a transaction that conditionally updates the header by owner, review and revision.
In that same transaction append or delete the specified receipt, if present. A revision
miss must leave both untouched. Return true only after a successful commit. Store each
receipt separately by review and part index. Keep immutable entries in indexed parts
and provide `review.readEntries(cursor, count)` to read only the requested slice.
The helper persists a claim before the records write, then confirms that part's
IDs and cursor in a second conditional update. Read from the durable store on
every call. A read followed by an unconditional update is unsafe. A process-local
map cannot resume an import after restart or across online instances.

One press sends one request per part until it finishes, reaches today's room,
or meets a refusal. Each part rechecks keys against current records. The
database-unique key also protects a concurrent insertion. A confirmed part
remains saved if a later part fails. Keep the same review and receipt across
days. A lost acknowledgement after confirmation is recoverable by reopening the
review. A still-pending write or removal needs reconciliation against the store
before anyone clears its claim. Never automatically replay an unknown write.

## Undo and compatibility

Connect `onUndoPart(receipt)` to an action that loads the matching review and
reauthorizes the session. Pass the stored state, fixed model, trusted owner
filter where applicable, and the same conditional update to `undoImportPart`.
Return `importProgress(state, review.undoToken, review.id)`. Undo consumes the confirmed
receipts in reverse order. Keep receipt IDs server-side. Use stable IDs that
cannot be reassigned to another record. Give the same public progress to
`initialProgress` when reopening a saved or interrupted review.

Row preparation supports simple String, Boolean, Int, Float and Json fields.
Keep conversions explicit. Dates, Decimal, BigInt, Bytes, enums, relations
and operation objects require an app-specific mapping. The server entry still
exports `readRows`, `saveRows` and `undoRows` for existing small imports.
The original `onSave` and `onUndo` callbacks still accept their original
confirmed counts and opaque receipt.
