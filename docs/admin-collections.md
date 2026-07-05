# Admin — Collection-Centric Redesign

> **Status: planning.** Not yet implemented.

Restructure the admin app so **Collection** is the primary noun. Today the flow is "upload first, choose where it goes second"; the redesign inverts that to "create or open a collection first, then add files to it". Collections become the unit of organisation for both PDFs and spreadsheets, and a single delete-collection action wipes everything that belongs to it.

---

## Why

The current admin app has three top-level destinations that all touch the same mental model from different angles:

- **PDF Ingest** — a dropzone with a per-upload "assignment" selector backed by OWUI Knowledge collections.
- **Spreadsheets** — a dropzone with a per-upload "assignment" selector backed by a folder-name string.
- **Knowledge** — the actual Knowledge collection list, but only for PDFs.

This is confusing in three ways. (1) "Knowledge" is a PDF-only term in OWUI but the page next to it ("Spreadsheets") clearly also wants a collection concept. (2) Operators have to remember which dropzone uses which selector and what backing store each one writes to. (3) Deleting a collection means doing it in OWUI for PDFs and manually in the file system + Postgres for spreadsheets — different muscle memory for the same intent.

The redesign treats every artefact as living inside a typed collection, with one CRUD surface.

---

## Goals

| Outcome | How |
|---|---|
| One nav item: **Collections** | Replaces "PDF Ingest", "Spreadsheets", and "Knowledge" in the sidebar |
| Collection-first flow | List → click → manage. Upload is always inside an open collection. |
| First-class collection object for spreadsheets too | `assignment` (folder name) becomes `collection_id` (UUID) end-to-end |
| Delete a collection wipes everything that belongs to it | One button, one confirmation (type the collection name) |
| Existing data migrates without loss | One-time migration script converts each existing assignment / Knowledge collection into the new schema |

### Non-goals

- Mixed-type collections (PDFs and spreadsheets in the same collection). Each collection has a single type to keep the chat-side behaviour predictable: a PDF collection feeds OWUI's Knowledge RAG; a spreadsheet collection feeds the Spreadsheet MCP. Mixing is a stretch goal.
- Renaming on the chat side. OWUI Knowledge collections keep their current display name. The model still calls `discover_spreadsheets` with the same shape.
- Sharing / per-collection access control. All admin users see all collections. Per-user collection visibility is a separate feature.

---

## Data model

A collection is a small Postgres row in the admin schema:

```sql
CREATE TABLE admin.collections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  slug          text UNIQUE NOT NULL,        -- url-safe; used for filesystem paths
  description   text,
  type          text NOT NULL CHECK (type IN ('pdf', 'spreadsheet')),
  owui_id       text,                         -- OWUI Knowledge collection id (pdf type only)
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES admin.users(id),
  deleted_at    timestamptz                  -- soft delete for audit; hard delete is a separate op
);
CREATE UNIQUE INDEX collections_name_active_unique ON admin.collections(name) WHERE deleted_at IS NULL;
```

The `slug` is canonical for filesystem paths so collections can be renamed without moving files. For PDF collections, `owui_id` references the matching OWUI Knowledge collection so the existing OWUI Knowledge UI keeps working.

A new spreadsheet table tracks which Postgres data-tables belong to which collection (replacing the implicit "by assignment string" lookup):

```sql
CREATE TABLE admin.collection_files (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id    uuid NOT NULL REFERENCES admin.collections(id) ON DELETE CASCADE,
  filename         text NOT NULL,
  original_path    text NOT NULL,            -- /data/.../processed/<slug>/<filename>
  data_table_name  text,                     -- for spreadsheets: 'sheet_<uuid>'
  qdrant_point_ids text[],                   -- for PDFs: the points written to OWUI's collection
  status           text NOT NULL DEFAULT 'queued',
  uploaded_at      timestamptz NOT NULL DEFAULT now(),
  processed_at     timestamptz,
  error            text
);
```

This table is the authoritative ledger for "what belongs to this collection" and is what the delete operation walks.

---

## URL surface (admin app)

```
/collections                         List all collections (cards or table)
/collections/new                     Create-collection form (name, type, description)
/collections/[id]                    Detail page: files list + dropzone + danger zone
/collections/[id]/files/[fileId]     File detail (status, error, download, delete)
```

The previous `/pdfs`, `/spreadsheets`, and `/knowledge` routes can either redirect to `/collections?type=pdf|spreadsheet` or 410 after the migration. Recommend redirects for one release, then removal.

---

## UI layouts

### Collection list (`/collections`)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Collections                                       [ + New collection ]│
├──────────────────────────────────────────────────────────────────────┤
│  Filter: ◉ All  ○ PDF  ○ Spreadsheet                                  │
│                                                                       │
│  ┌────────────────────────────┐  ┌────────────────────────────┐     │
│  │ Example Assignment CVs     │  │ Q1 Invoices                │     │
│  │ PDF · 17 files · 2 days    │  │ Spreadsheet · 3 files · 4h │     │
│  │ Resumes for the hiring …   │  │ Monthly invoice exports    │     │
│  └────────────────────────────┘  └────────────────────────────┘     │
│  ┌────────────────────────────┐                                       │
│  │ All The CVs                │                                       │
│  │ PDF · 2 files · today      │                                       │
│  └────────────────────────────┘                                       │
└──────────────────────────────────────────────────────────────────────┘
```

Cards are clickable; clicking enters the collection detail.

### New collection form

```
┌─────────────────────────────────────────────────────────────────┐
│  Create collection                                               │
├─────────────────────────────────────────────────────────────────┤
│  Name                                                            │
│  [ Example Assignment CVs                                     ]  │
│                                                                  │
│  Type                                                            │
│  ◉ PDFs  (chunked + embedded, used as Knowledge in chats)        │
│  ○ Spreadsheets  (parsed to rows, queryable via SQL in chats)    │
│                                                                  │
│  Description (optional)                                          │
│  [ Resumes for the Acme assignment                            ]  │
│                                                                  │
│           [ Cancel ]                       [ Create collection ] │
└─────────────────────────────────────────────────────────────────┘
```

On create:
- Generate `slug` from the name (kebab-case, deduped if taken).
- For PDF type: create the OWUI Knowledge collection via OWUI's API; store the returned id in `owui_id`.
- For Spreadsheet type: just create the directory `data/spreadsheets/incoming/<slug>/` and add a Qdrant payload tag (no new Qdrant collection — they share `spreadsheets-meta`).

### Collection detail (`/collections/[id]`)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Example Assignment CVs    [ PDF ]                          [ Edit ]│
│  Resumes for the Acme assignment                                     │
├──────────────────────────────────────────────────────────────────────┤
│  Upload PDFs                                                          │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │  Drop files here or click to browse                            │ │
│  │  Accepted: .pdf                                                │ │
│  └────────────────────────────────────────────────────────────────┘ │
│                                                                       │
│  Files (17)                                                Search [ ] │
│  ───────────────────────────────────────────────────────────────────  │
│  File                          Status       Uploaded      Actions     │
│  CV-Emil Cardell v2.pdf        done         2 days ago    [download]  │
│  oskar_bernberg_resume…pdf     done         2 days ago    [download]  │
│  …                                                                    │
│                                                                       │
│  Danger zone                                                          │
│  [ Delete collection ]                                                │
└──────────────────────────────────────────────────────────────────────┘
```

Spreadsheet detail page is identical except: accepted types `.xlsx, .xls, .csv`; file rows show sheet count and a "schema" link that opens the parsed column profile; an "open in chat" link that opens OWUI pre-filtered to this collection's discover scope.

### Delete-collection confirmation

```
┌─────────────────────────────────────────────────────────────────┐
│  Delete "Example Assignment CVs"                                 │
├─────────────────────────────────────────────────────────────────┤
│  This will remove:                                               │
│    • 17 files in ./data/pdfs/processed/example-assignment/       │
│    • 17 documents in OWUI's Knowledge collection                 │
│    • 412 Qdrant points                                           │
│    • The collection itself                                       │
│                                                                  │
│  This cannot be undone.                                          │
│                                                                  │
│  Type the collection name to confirm:                            │
│  [ ___________________________________________________ ]         │
│                                                                  │
│           [ Cancel ]                          [ Delete forever ] │
└─────────────────────────────────────────────────────────────────┘
```

Same pattern as the data-purge confirmation in [admin-data-purge.md](admin-data-purge.md): exact-name match, case-sensitive, button disabled until match.

For spreadsheet collections, the line items differ:

```
This will remove:
  • 3 files in ./data/spreadsheets/processed/q1-invoices/
  • 3 Postgres tables (sheet_a1b2…, sheet_c3d4…, sheet_e5f6…)
  • 28 Qdrant points in spreadsheets-meta (filtered by collection_id)
  • The collection itself
```

---

## Backend API

| Route | Method | Action |
|---|---|---|
| `/api/collections` | GET | List collections. Filter via `?type=pdf|spreadsheet`. |
| `/api/collections` | POST | Create collection. Body: `{ name, type, description }`. |
| `/api/collections/:id` | GET | Read single, including file count and recent activity. |
| `/api/collections/:id` | PATCH | Rename / edit description. |
| `/api/collections/:id` | DELETE | Delete-everything. Body: `{ confirm: "<exact-collection-name>" }`. |
| `/api/collections/:id/files` | GET | List files in this collection (joins `collection_files` + filesystem). |
| `/api/collections/:id/files` | POST | Upload one or more files. Multipart. |
| `/api/collections/:id/files/:fileId` | DELETE | Remove a single file (deletes from filesystem + Qdrant points + OWUI document/Postgres data-table for the affected file). |

The upload route is the one that previously lived under `/api/upload/pdf` and `/api/upload/spreadsheet` — those routes redirect for one release with a 308 to the new path.

---

## Filesystem layout changes

Current:

```
data/pdfs/incoming/<assignment-name>/file.pdf
data/pdfs/processed/<assignment-name>/file.pdf
data/spreadsheets/incoming/<assignment-name>/file.xlsx
```

After:

```
data/pdfs/incoming/<collection-slug>/file.pdf       # slug is collection.slug, stable
data/pdfs/processed/<collection-slug>/file.pdf
data/spreadsheets/incoming/<collection-slug>/file.xlsx
```

The n8n flows already operate on per-subdirectory granularity; switching the directory name from "human-typed assignment string" to "stable slug" is transparent to them. The flow needs one change: the `assignment` field it writes into Qdrant payload becomes `collection_id` (or stays as `assignment` containing the slug, with `collection_id` added alongside, depending on the migration plan below).

---

## n8n flow changes

**pdf-ingest.json:**
- Add a step that looks up the collection row by slug (`SELECT id FROM admin.collections WHERE slug = $1 AND type = 'pdf'`).
- Push the chunk into OWUI's Knowledge collection using `owui_id` from the row (already what happens, just sourced from the lookup instead of an env-mapped string).
- Write a `collection_files` row with the resulting status.

**xlsx-ingest.json:**
- Same collection-row lookup.
- Continue to create a `sheet_<uuid>` table per file.
- Tag the Qdrant `spreadsheets-meta` payload with `collection_id` (in addition to or instead of `assignment`).
- Write a `collection_files` row.

The Spreadsheet MCP's `discover_spreadsheets` tool also needs an update so it filters by `collection_id` rather than `assignment` when the operator narrows scope from chat. Backward compatibility: accept both for one release.

---

## Migration

A one-shot migration script that runs idempotently:

```
1. For every directory in ./data/pdfs/processed/* that doesn't match an existing slug:
     a. Find the corresponding OWUI Knowledge collection by name (or create one if absent).
     b. INSERT INTO admin.collections (type='pdf', slug=<dirname>, name=<dirname>, owui_id=<id>).
     c. Walk the directory, INSERT INTO admin.collection_files for each file.

2. For every directory in ./data/spreadsheets/processed/* without a slug:
     a. INSERT INTO admin.collections (type='spreadsheet', slug=<dirname>, name=<dirname>).
     b. Walk the directory, look up sheet_* tables in Postgres that were created from these files, INSERT INTO admin.collection_files.

3. For every Qdrant point in spreadsheets-meta with an 'assignment' payload field:
     UPDATE the payload to also include 'collection_id' = <looked up>.

4. (n8n flows) Re-import updated flows; existing flows keep working because they look up by slug.
```

The script reports a count of rows created and any anomalies it skipped. Run from a CLI: `scripts/migrate-collections.sh` (calls into a `containedai migrate` subcommand if the TUI is installed).

---

## Backward compatibility / rollout

- **One release of double-write.** The new code paths populate `admin.collections` and `admin.collection_files` while the old "by assignment string" lookups still work. UI shows the new pages; old `/pdfs`, `/spreadsheets`, `/knowledge` URLs 308-redirect.
- **Next release: hard cutover.** Remove the old upload routes, drop the legacy assignment-string code path in n8n flows, retire the old pages.
- **Doctor check** during the transition: warn if there's a processed directory not represented in `admin.collections`.

---

## Work items checklist

- [ ] **Schema migration** — `db/init/030-collections.sh` (or numbered after WireGuard) creating `admin.collections` and `admin.collection_files` idempotently.
- [ ] **Backend — collections CRUD** — five routes under `admin/src/app/api/collections/` (list, create, read, update, delete) plus file sub-routes.
- [ ] **Backend — file upload route** — accepts multipart, writes to `data/.../incoming/<slug>/`, inserts a `collection_files` row in `queued` status.
- [ ] **Backend — file delete** — removes from filesystem + Qdrant points + OWUI document (for PDFs) + drops the per-file Postgres table (for spreadsheets) + deletes the `collection_files` row.
- [ ] **Backend — collection delete** — same as file-delete but iterated, plus the collection row itself, plus the OWUI Knowledge collection (for PDFs).
- [ ] **Frontend — `/collections` list** — type filter, search, cards.
- [ ] **Frontend — `/collections/new`** — form with type selector.
- [ ] **Frontend — `/collections/[id]` detail** — header, dropzone, files table, danger zone.
- [ ] **Frontend — delete-collection modal** — exact-name confirmation.
- [ ] **Frontend — file-detail page** — status, error, download, delete.
- [ ] **Nav update** — single "Collections" entry replacing three; legacy URLs redirect.
- [ ] **n8n — pdf-ingest update** — add collection lookup; write `collection_files` row on completion.
- [ ] **n8n — xlsx-ingest update** — add collection lookup; tag Qdrant payload with `collection_id`; write `collection_files` row.
- [ ] **Spreadsheet MCP — `discover_spreadsheets`** — accept `collection_id` filter; keep `assignment` for one release.
- [ ] **Migration script** — `scripts/migrate-collections.{sh,ps1}` walking existing data and populating the new tables.
- [ ] **Doctor check** — flag orphaned directories or rows during the transition window.
- [ ] **Tests** — create / list / detail / upload / file delete / collection delete round trip on a fixture stack.
- [ ] **Docs update** — README mention, `docs/excel-workflow.md` and `docs/pdf-work-flow.md` get a section on collections.

### Stretch / second pass

- [ ] **Rename collection** — currently the slug is immutable. Allow operators to change the display name; the slug stays. Probably trivial.
- [ ] **Mixed-type collections.** A collection that holds both PDFs and spreadsheets. Reasonable for "one investigation, multiple kinds of evidence" workflows.
- [ ] **Per-collection sharing / ACL.** Visibility per OWUI user group. Needs a real auth model first.
- [ ] **Collection-level tagging.** Free-form tags for filtering in chat (`discover_spreadsheets({tags: ["q1"]})`).
- [ ] **Move file between collections.** Useful when files land in the wrong place.
- [ ] **Bulk-import from existing folder.** "Point me at `/some/path/` and create a collection from it."
- [ ] **Per-collection chunk size / model overrides.** Right now chunking is global; some collections (e.g. legal contracts) benefit from larger chunks.

---

## Open questions

1. **What happens to OWUI Knowledge collections that already exist but have no matching admin row?** Probably: the migration creates an admin row for them so they appear in the new UI. But if the operator deliberately created an out-of-band Knowledge collection (e.g. via OWUI's UI), do they want it imported, or should we ignore unknown collections? Default to import-with-warning.
2. **Slug collisions.** Two collections named "Q1 2026" by different admins. Auto-suffix (`q1-2026-2`) or hard fail? Recommend auto-suffix with a banner in the UI.
3. **Spreadsheet collection delete and shared `spreadsheets-meta` Qdrant collection.** Deleting a spreadsheet collection means filtering-and-deleting Qdrant points by payload `collection_id`. Qdrant supports `POST /collections/{name}/points/delete` with a filter — straightforward but document the exact call so the implementer doesn't accidentally drop the whole collection.
4. **Upload during collection delete.** Race: operator clicks delete; meanwhile a colleague drags a file in. The new file lands in `data/.../incoming/<slug>/` while the deletion is mid-flight. Mitigation: take a "soft-locked" flag on the collection row at the start of delete, refuse new uploads in API + UI until done.
5. **Filesystem slug vs. display name for chat-side context.** The model currently references collections by their display name in chat ("which CVs do we have?"). If the slug differs from the display, make sure the discovery tools surface the display name in their responses, not the slug.
6. **Migration window.** How long do we keep the double-write phase? One release = one weekend? A month? Pin the answer so the cleanup doesn't drag.
