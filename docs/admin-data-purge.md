# Admin — Complete Data Purge

> **Status: planning.** Not yet implemented.

A "danger zone" feature in the admin app that wipes every piece of *ingested data* (PDFs, spreadsheets, vectors, derived rows) while leaving the *operational state* (user accounts, WireGuard peers, SSO allowlist, workflow definitions, container configs) untouched. Useful for:

- Switching the box from a demo / pilot to a real deployment.
- A clean slate after testing.
- Responding to a "delete everything you have about person X" request when granularity isn't possible.

The operation is **irreversible**. Confirmation requires the operator to type the exact phrase **`Purge All Data`** and re-enter their admin password.

---

## Goals

| Outcome | How |
|---|---|
| Wipe all content data | Filesystem `./data/`, Qdrant collections, Postgres user-data tables, OWUI chat/knowledge tables, n8n execution history |
| Keep operational state | Admin users, WG peers (`wg_users` + wg-easy state), SSO allowlist, n8n workflow definitions, OWUI user accounts (without their content) |
| Make accidents nearly impossible | Two-factor confirmation: exact phrase + password re-entry; no URL-callable purge |
| Leave a paper trail | Single audit record describing what was purged, by whom, when, with byte counts and row counts |
| Re-create the empty world correctly | After wipe, re-run the same init steps the README documents (Qdrant collections with the right vector dim, default postgres schema, etc.) so the box is "fresh install" ready |

### Non-goals

- Per-collection wipe. That's covered separately by collection delete in [admin-collections.md](admin-collections.md).
- Selective purge by date or tag. Adds UI surface, increases the chance of mis-selection on a destructive op. The single purge button is intentionally blunt.
- Backup creation as part of the purge. Documented as a prerequisite step the operator should do manually; the admin app won't try to be a backup tool.

---

## What is data vs. what is state

Drawing this line clearly is the whole design.

### Wiped (data)

| Surface | What goes |
|---|---|
| Filesystem | `./data/pdfs/{incoming,processed,failed}/*` — every uploaded PDF |
| Filesystem | `./data/spreadsheets/{incoming,processed,failed}/*` — every uploaded spreadsheet |
| Filesystem | `./data/owui-uploads/*` — every file OWUI's own uploader stored |
| Qdrant | All collections AND all points in them; collections are then **recreated empty** with the correct vector size + payload indexes |
| Postgres (containedai) | All per-spreadsheet ingested-data tables and the spreadsheet metadata tables |
| Postgres (admin) | All rows in `pdf_jobs`, `spreadsheet_jobs`, and any future ingest-tracking tables |
| OWUI internal DB | `chat`, `message`, `file`, `document`, `knowledge`, `memory`, `feedback`, `tag` — every per-user content row |
| OWUI internal DB | All Knowledge collection bindings (the empty collections themselves stay or are re-created depending on the collection-redesign work) |
| n8n internal DB | `execution_entity` — every workflow run record (these can include binary attachments) |

### Preserved (state)

| Surface | What stays |
|---|---|
| Postgres (admin) | `users` (admin app logins), `audit` (the purge itself is appended), `wg_users` (when WireGuard overlay active) |
| wg-easy state | `./data/wireguard/*` — all peer keys and configs |
| SSO | `oauth2-proxy/emails.txt` — the email allowlist |
| OWUI internal DB | `user`, `auth` — accounts so users can sign back in (they'll see an empty workspace) |
| OWUI internal DB | `config`, `model`, `prompt` if system-wide, `function`, `tool` — operator-curated configuration |
| n8n internal DB | `workflow_entity`, `credentials_entity`, `tag_entity` — the workflow definitions and credentials |
| Caddy | All certs, configs |
| Container volumes | `caddy_data`, `caddy_config`, `searxng_data`, `filebrowser_db` (FileBrowser's own user/permission state) |

The OWUI line is the subtle one: a user signs back in afterwards and sees no chats, no documents, no knowledge — but their account, role, and any system-wide prompts/tools the admin curated are still there.

---

## UI

### "Danger zone" admin page

New page at `admin/src/app/(main)/danger/page.tsx`. Only visible to users with `role = 'admin'`. Three panels stacked, each its own card with red borders:

1. **Purge all data** (this doc's feature).
2. **Reset OWUI** — wipe the OWUI volume entirely (loses users too). Stretch goal; deliberately separate from the "data only" purge.
3. **Factory reset** — `docker compose down -v` + delete `./data`. Documented as a CLI-only operation; not a button.

### Purge flow

```
┌─────────────────────────────────────────────────────────────────┐
│  ⚠  Purge all data                                              │
├─────────────────────────────────────────────────────────────────┤
│  Removes every ingested PDF, spreadsheet, vector, and chat.     │
│  Keeps user accounts, WireGuard peers, SSO allowlist, and       │
│  workflow definitions.                                          │
│                                                                  │
│  Before continuing:                                              │
│    • Confirm you have a recent backup of ./data and Postgres    │
│    • Estimated data to remove: 1.4 GB across 312 files,         │
│      8 Qdrant collections (47k points), 14 postgres tables      │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  [ Show what will be deleted ]                           │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                  │
│  [ I understand — start purge ]                                  │
└─────────────────────────────────────────────────────────────────┘
```

Clicking **I understand** opens a modal:

```
┌─────────────────────────────────────────────────────────────────┐
│  Type "Purge All Data" exactly                                   │
│                                                                  │
│  [ ______________________________________________________ ]      │
│                                                                  │
│  Re-enter your admin password                                    │
│  [ ______________________________________________________ ]      │
│                                                                  │
│           [ Cancel ]      [ Purge all data ]   ← only enabled    │
│                                                  when both       │
│                                                  fields valid    │
└─────────────────────────────────────────────────────────────────┘
```

Validation:
- Phrase comparison is **case-sensitive** (`Purge All Data`, not `PURGE ALL DATA` or `purge all data`).
- Password is re-verified against the admin's stored hash before the purge runs.
- Both fields cleared on any mistake (no "type just the last word"-style shortcuts).

### Progress UI

The purge can take 30 s to several minutes depending on volume. Run it server-side as a single API call but stream progress over an SSE channel:

```
[purge] Disabling n8n workflows                            ✓
[purge] Wiping ./data/pdfs/incoming                  37 files
[purge] Wiping ./data/pdfs/processed                312 files
[purge] Wiping ./data/spreadsheets                   14 files
[purge] Wiping ./data/owui-uploads                  102 files
[purge] Dropping Qdrant collection: cvs                    ✓
[purge] Dropping Qdrant collection: spreadsheets-meta      ✓
[purge] Recreating Qdrant collection: cvs (dim=1024)       ✓
[purge] Recreating Qdrant collection: spreadsheets-meta    ✓
[purge] Truncating containedai.* tables (excluding admin)        ✓
[purge] Truncating openwebui.chat / file / document …      ✓
[purge] Truncating n8n.execution_entity                    ✓
[purge] Re-enabling n8n workflows                          ✓
[purge] Writing audit log entry                            ✓

Purge complete. 1.4 GB, 14 spreadsheet tables, 47,213 vectors removed.
```

If any step fails, the purge stops, reports the failed step, and leaves a clear partial-state warning. No automatic rollback (rollback of a delete is impossible).

---

## Backend

### API route

`POST /api/admin/purge` — admin-only.

Request body:

```json
{
  "confirm": "Purge All Data",
  "password": "..."
}
```

Server validates both. If valid, returns a `purge_id` and an SSE endpoint for progress; the actual work runs in a background task on the admin server process.

`GET /api/admin/purge/:id/events` — SSE stream of `{ step, status, evidence }` events.

`GET /api/admin/purge/preview` — admin-only. Read-only counts of what *would* be deleted (file counts, byte totals, Qdrant point counts, row counts). Used to populate the "estimated data to remove" line in the UI.

### Implementation steps (server side)

Run **sequentially**, never in parallel — the order matters for correctness:

1. **Disable n8n ingest workflows.** Hit the n8n API to deactivate `pdf-ingest` and `xlsx-ingest`. Without this, new files dropped during the purge could end up half-processed.
2. **Snapshot counts.** Record file/row/vector counts before the purge so the audit entry has hard numbers.
3. **Wipe filesystem.**
   - `./data/pdfs/{incoming,processed,failed}/`
   - `./data/spreadsheets/{incoming,processed,failed}/`
   - `./data/owui-uploads/`
   - Use `fs.rm` with `recursive: true` from inside the admin container (the relevant volumes are already mounted at `/data/...`).
   - Re-create the empty subdirectories so n8n's watch nodes don't fail when re-enabled.
4. **Wipe Qdrant.**
   - For each known collection: `DELETE /collections/{name}` then re-create with the right vector size + indexes (the same SQL as the README's step 4).
   - This is preferable to `DELETE /collections/{name}/points` because it resets the collection's internal segment state too.
   - If a collection is unknown (operator added their own), the script lists all collections, recreates a known-set, and warns about any extras left in place — never deletes anything the script doesn't recognise.
5. **Wipe Postgres data.**
   - `TRUNCATE` the spreadsheet tables in the `containedai` schema. The spreadsheet ingest creates one table per file (`sheet_<uuid>`); discover them by querying `pg_tables` and drop the ones matching the naming convention.
   - Truncate the spreadsheet metadata tables (the registry of which file maps to which table).
   - Truncate `admin.pdf_jobs`, `admin.spreadsheet_jobs`, and any tracking tables.
   - **Do not touch** `admin.users`, `admin.audit`, `admin.wg_users`.
6. **Wipe OWUI internal DB.**
   - OWUI ships with SQLite by default; in this stack we have it running with its default config (volume `openwebui_data`).
   - The admin app talks to OWUI via its REST API where possible (delete chats / knowledge by endpoint). Where the API doesn't expose a "delete all" endpoint, fall back to deleting each item one at a time (slower but safer than direct SQLite manipulation).
   - As a last resort: stop the OWUI container, mount its volume read-write from the admin container, run targeted `DELETE` SQL against the SQLite file, restart OWUI. Document this as the fallback path; only use when API isn't sufficient.
7. **Wipe n8n execution history.**
   - n8n API: `DELETE /executions` (or per-execution if the bulk endpoint is unavailable for the operator's version).
   - Workflow definitions stay.
8. **Re-enable n8n workflows.**
9. **Write a single audit row.** Schema (added to the existing `audit` table or to a new `purges` table):
   - `purged_by` (admin user id)
   - `purged_at` (timestamp)
   - `confirmation_phrase_hash` (sanity)
   - `summary_json` (byte counts, file counts, row counts, vector counts)
   - `duration_ms`
   - `errors_json` (any non-fatal warnings encountered)

The audit entry is the only thing that survives the purge and proves it happened — make it impossible to skip.

### Error handling

- Each step is wrapped in try/except. A failure raises, the loop stops, and the operator sees `[purge] FAILED at step "Wiping Qdrant: cvs"  → connection refused`. No automatic retry, no auto-skip.
- The purge is **not** transactional across systems (it can't be — different stores). If filesystem wipe succeeds and Qdrant fails halfway, the operator is left with no PDFs but live vectors. The UI must call this out: "if a step fails, the system is in an in-between state; the right recovery is usually to re-run the purge after fixing the underlying issue".
- A "force" mode (`?force=true`) lets a stuck purge resume past a step the script can't verify (e.g., a Qdrant collection that's missing because it was already gone). Off by default; emergency-only.

### CLI fallback

`scripts/purge-all-data.sh` and `.ps1` for SSH-only recovery. Identical semantics; reads the `PURGE_CONFIRM_PHRASE` env var (`Purge All Data`) and an admin password from prompt. Useful when the admin app itself is broken.

---

## Safety mechanisms summary

| Mechanism | Purpose |
|---|---|
| Two-field confirmation (phrase + password) | Defeats accidental clicks and shoulder-surfers |
| Case-sensitive phrase | Defeats muscle-memory typing |
| Admin role required | Defeats non-admin curiosity |
| Audit row always written | Forensic trail |
| Preview endpoint shows estimated impact | Defeats "I didn't realise it'd delete that much" |
| Sequential, non-rollback steps | No half-done illusions of safety |
| Backup reminder in the confirmation card | Sets the expectation: backup before purge |

---

## Work items checklist

- [ ] **Backend — `GET /api/admin/purge/preview`** — read-only counts across filesystem, Qdrant, Postgres, OWUI.
- [ ] **Backend — `POST /api/admin/purge`** — validates confirmation, kicks off background task, returns purge id.
- [ ] **Backend — `GET /api/admin/purge/:id/events`** — SSE stream.
- [ ] **Background worker** — sequential implementation of the 9 steps above, with per-step error wrapping and progress events.
- [ ] **Audit schema** — extend `admin.audit` or add `admin.purges` table; document the JSON shape.
- [ ] **Frontend — `/danger` page** — gated to `role = 'admin'`; shows the purge card and the (stub) reset-OWUI / factory-reset cards.
- [ ] **Frontend — confirmation modal** — phrase + password fields, validation, submit on both valid.
- [ ] **Frontend — progress view** — SSE-driven log line stream + success/failure summary.
- [ ] **Nav update** — add "Danger zone" entry, admin-only, visually distinct (red icon).
- [ ] **CLI scripts** — `scripts/purge-all-data.{sh,ps1}` doing the same work; share a Python core if it gets too big for shell.
- [ ] **OWUI deletion strategy doc** — short writeup on which OWUI tables are touched, whether via API or direct DB; pin the OWUI image tag used during initial validation.
- [ ] **Tests** — fixture stack with sample data; purge; assert all the "wiped" surfaces are empty and all the "preserved" surfaces are intact (byte-for-byte for files, exact-count for users).
- [ ] **README update** — link under Documentation; one sentence in "Going to production".

### Stretch / second pass

- [ ] **Selective purge by collection.** Once collections-redesign lands, "purge only this collection" is a natural follow-up. Same modal pattern but with a smaller blast radius.
- [ ] **Pre-purge auto-backup.** Trigger a `pg_dump` + `data/` tar to a configured location. Off by default; opt-in checkbox in the confirmation modal.
- [ ] **Scheduled purge.** "Purge weekly" for ephemeral demo boxes. Probably a footgun; revisit only if operators ask.
- [ ] **Two-person approval.** Requires a second admin to approve within 5 minutes. Useful for shared-tenant deployments.

---

## Open questions

1. **OWUI direct DB access vs. API-only.** OWUI's REST API doesn't yet expose all the bulk-delete endpoints we'd want. Decide upfront whether the purge accepts a less-thorough deletion via API (some orphaned rows possible) or commits to the fallback path of stopping the OWUI container and operating on its SQLite directly. The fallback works but is fragile across OWUI version upgrades.
2. **File-system path discovery.** The admin app currently knows `PDF_INCOMING_PATH` etc. from env vars. Confirm those env vars are present in every deployment mode (default / WireGuard overlay / SSO overlay) and that the admin container has the right mounts.
3. **What "user logins" includes.** Just the admin app's `users` table, or all OWUI user accounts too? The current doc preserves both. Confirm that aligns with the operator's expectation: "users sign back in after purge and see an empty workspace, but they still have their accounts."
4. **Backup linkage.** The README mentions backing up volumes but doesn't include a "containedai backup" command. Should the purge feature ship alongside a basic `containedai backup` companion command? Probably yes — a destructive op without an easy backup story is hostile.
5. **Concurrency.** What happens if a PDF is mid-processing in n8n when the purge starts? Step 1 (disable workflows) helps but doesn't catch an in-flight execution. Either (a) accept that an in-flight job's partial output gets wiped along with everything else (probably fine) or (b) wait for in-flight executions to finish first (more complex; introduces an indefinite timeout). Recommend (a) with a note in the confirmation card.
