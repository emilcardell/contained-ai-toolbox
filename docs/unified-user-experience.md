# Unified User Experience — Plan

## Goal

Make Open WebUI the single front door for end-users. Everything they need — uploading PDFs and Excel files, creating/deleting collections, watching ingest progress, querying — happens inside one UI with one login. FileBrowser, n8n, Qdrant, and Postgres become admin-only maintenance surfaces.

---

## Guiding Principles

1. **Open WebUI is the only thing end-users touch.** All other components are hidden behind admin auth.
2. **Reuse OWUI's primitives wherever possible** — Knowledge collections, Tools, Functions, Models. Build custom UI only where OWUI can't be bent to fit.
3. **One auth, one session.** OWUI is the identity provider. Anything custom we build authenticates against it.
4. **Status is a first-class concept** — every uploaded file has a visible state: queued → parsing → embedding → ready (or failed).
5. **Discoverability matters** — links to every subsystem are one click away, scoped to the user's role.

---

## What OWUI Already Does vs What We Need to Build

| User need | OWUI native? | Plan |
|---|---|---|
| Login | ✅ Built-in (email/pass, OAuth, LDAP) | Use OWUI as IdP for everything |
| Upload PDF | ✅ Knowledge UI for upload, n8n for processing | Keep n8n flow (lets customers insert custom processing steps) |
| Create PDF collection | ✅ Knowledge → New | Native |
| Query PDFs | ✅ Reference `#collection` in chat | Native |
| Delete collection | ✅ Knowledge → Delete (with confirm) | Native + verify Qdrant cleanup |
| Upload Excel | ❌ (treated as plain doc) | OWUI **Function** that posts to a new ingest endpoint |
| See xlsx ingest progress | ❌ | New `/status` endpoint on spreadsheet-mcp + Function panel that polls it |
| Query Excel | ✅ Tool already wired | Native (the Spreadsheets tool) |
| Per-user assignments / scoping | ❌ | Add `user_id` to spreadsheet payload + filter in MCP tool |
| Find admin tools (FileBrowser/n8n/Qdrant) | ❌ | OWUI banner + sidebar Function with role-aware links |

---

## Phase 1 — Keep n8n in the PDF Path

**Why keep n8n:** the PDF pipeline must remain customizable — customers will want to insert their own processing steps (PII redaction, classification, OCR variants, custom chunkers, etc.) before chunking and embedding. OWUI Knowledge's built-in pipeline can't insert custom steps, so n8n stays as the orchestrator and integration point.

**Architecture:** OWUI Knowledge UI is still the user-facing surface for collection management and uploads. Uploads are forwarded to n8n via webhook, which runs the configured pipeline (extract → [customer steps] → chunk → embed → upsert) and writes points back to the same Qdrant collection that OWUI Knowledge reads from. Customer-specific processing steps (redaction, etc.) are out of scope for the unified UX work — they're added per deployment.

**Tasks:**
- Configure OWUI Knowledge to forward new uploads to an n8n webhook (or use an OWUI Function as the upload handler that posts to n8n)
- Verify OWUI's collection-delete also removes the corresponding Qdrant points (n8n-written points must be deletable from the OWUI UI)
- Hide FileBrowser from non-admin users (see Phase 4)

**Outcome:** Users see a single Knowledge UI in OWUI for uploading and managing PDF collections. n8n remains as the customizable processing layer behind it.

---

## Phase 2 — Excel Upload as an OWUI Function

OWUI **Functions** are Python plugins that get rendered in the chat sidebar / model picker. Build one called **"Spreadsheet Workspace"** that gives users an upload widget + assignment list + status.

### Architecture

```
OWUI Function (Python, runs in OWUI process)
  ├─ POST   /api/spreadsheet/upload  → spreadsheet-mcp /upload
  ├─ GET    /api/spreadsheet/list    → spreadsheet-mcp /assignments
  ├─ GET    /api/spreadsheet/status  → spreadsheet-mcp /status
  └─ DELETE /api/spreadsheet/{id}    → spreadsheet-mcp /spreadsheet/{id}
```

### New endpoints on spreadsheet-mcp

These run alongside the existing `:8000` (mcpo OpenAPI) and `:8090` (parser) servers:

| Endpoint | Purpose |
|---|---|
| `POST /upload` | Accepts multipart file + `assignment` + `user_id`; writes to `incoming/<assignment>/`; returns `{file_id, status: "queued"}` |
| `GET /status?user_id=` | Returns array of files with state: `queued / parsing / embedding / ready / failed` and progress counters |
| `GET /assignments?user_id=` | Lists user's assignments and per-assignment file counts |
| `DELETE /spreadsheet/{id}` | Removes from Postgres + Qdrant + filesystem; auth-checked |
| `DELETE /assignment/{name}` | Bulk delete an entire assignment |

### Status tracking

- Add `status` column to `spreadsheets` table: `queued | parsing | embedding | ready | failed`
- n8n flow updates the status at each step (already implicit — make it explicit)
- New `ingest_jobs` table for in-flight files not yet in `spreadsheets`:

```sql
CREATE TABLE ingest_jobs (
    id UUID PRIMARY KEY,
    user_id TEXT,
    assignment TEXT,
    filename TEXT,
    status TEXT,
    error TEXT,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
);
```

**Outcome:** Users open OWUI → click "Spreadsheet Workspace" in the sidebar → drag-drop xlsx → see live progress → query when ready.

---

## Phase 3 — Single Sign-On Across Everything

OWUI becomes the IdP. Every other component validates OWUI session tokens.

**spreadsheet-mcp upload endpoints** validate the OWUI JWT on each request:

```python
# Verify the bearer token against OWUI
GET http://openwebui:8080/api/v1/auths/  with  Authorization: Bearer <user_token>
→ returns user info if valid, 401 otherwise
```

The Function already runs inside OWUI, so it has the user's session token natively — it just forwards it.

### Per-user data attribution (cross-user queries for now)

- `assignment` becomes namespaced internally: `<user_id>/<assignment>`, displayed as `<assignment>` to the user
- Every upload records `user_id` in Postgres and Qdrant payload
- `discover_spreadsheets` and `run_query` do **not** filter by `user_id` initially — all logged-in users can query all data
- Qdrant payload index on `user_id` added now so the future per-user filter is one config change

### FileBrowser & n8n

- Move behind Caddy with separate auth (basic-auth or admin-only OAuth scope)
- Not exposed in user-facing nav — they're for the operator only

---

## Phase 4 — Discoverability & Admin Links

Links to every subsystem should be collected and easy to find. Use a combination of three OWUI primitives based on audience.

### A. Sidebar Function "Quick Links" (everyone)

Tiny OWUI Function that renders a static list in the sidebar. Reads `user.role` to render different lists per role from a single Function:

- **For users:** Knowledge, Spreadsheet Workspace, Help / Docs
- **For admins:** the above plus FileBrowser, n8n, Qdrant dashboard, MCP `/docs`

### B. Admin Banner (admins only)

OWUI Admin → **General → Banners**:

```
🛠 Admin Tools: [FileBrowser](https://files.example.com) · [n8n](https://n8n.example.com) · [Qdrant](https://qdrant.example.com/dashboard) · [MCP docs](https://mcp.example.com/docs)
```

Set **dismissible: false**, **target audience: admin**. Shown at the top of every page for admins.

### C. Welcome Model Card (first-time users)

Make a Model in OWUI called e.g. **"📊 Data Workspace"** whose initial message is a markdown link list:

```markdown
Welcome! Here's where everything lives:

📁 **Your data**
- [Knowledge collections](/knowledge) — upload PDFs and chat with them
- [Spreadsheet Workspace](/functions/spreadsheets) — upload Excel files

💬 **Chat**
- This chat — ask questions, the model picks the right tools

🛠 **Admin** (admins only)
- [FileBrowser](https://files.example.com)
- [n8n flows](https://n8n.example.com)
- [Qdrant dashboard](https://qdrant.example.com/dashboard)
- [MCP API docs](https://mcp.example.com/docs)
```

### Friendly subdomains via Caddy

Reverse-proxy admin services so the user never sees IP:port:

| Subdomain | Backend |
|---|---|
| `files.example.com` | filebrowser:80 |
| `n8n.example.com` | n8n:5678 |
| `qdrant.example.com` | qdrant:6333 |
| `mcp.example.com` | spreadsheet-mcp:8000 |
| `chat.example.com` | openwebui:8080 (already configured) |

### Combo recommendation

| Audience | Mechanism | Where it shows |
|---|---|---|
| All users | Sidebar Function "Quick Links" | Persistent in sidebar, always visible |
| Admin only | Banner | Top of every page for admins |
| First-time users | Welcome model card | Inside chat |

---

## Build vs Customize — Recommendation

**Don't write a separate UI.** OWUI Functions are powerful enough to:

- Render forms, file pickers, status tables in the chat sidebar
- Run Python code with full access to OWUI's auth/user context
- Persist UI state per user
- Get auto-styling from OWUI's theme

A custom UI would mean duplicating auth, theming, and navigation; users flipping between two windows; and a second frontend codebase to maintain.

**Use a custom side app only if** OWUI Functions can't render rich enough UI for the upload widget — and even then, embed it as an iframe inside an OWUI Function so the user never leaves OWUI.

---

## Suggested Order of Work

| Order | Task | Effort | Impact |
|---|---|---|---|
| 1 | Install/Setup/Doctor TUI — install stack, detect GPU, verify everything is running | M | Operators can install and self-diagnose |
| 2 | Admin Links — Caddy subdomains + admin banner + Quick Links sidebar Function | S | Admins can reach all systems from OWUI |
| 3 | Wire OWUI Knowledge uploads to the n8n PDF webhook (keep n8n as the customizable processing layer) | M | One upload UX, customization preserved |
| 4 | Add `status` column + `ingest_jobs` table + `audit_log` table | S | Foundation for progress UI + delete auditing |
| 5 | Add `/upload`, `/status`, `/list`, `DELETE` to spreadsheet-mcp (with hard-delete semantics) | M | Backend ready |
| 6 | Build OWUI Function "Spreadsheet Workspace" (with delete-confirm modals) | M | User-facing |
| 7 | Forward OWUI JWT for auth on spreadsheet-mcp + record `user_id` on every upload | S | Multi-user attribution |
| 8 | Add Qdrant payload index on `user_id` (no filter yet — cross-user queries allowed) | XS | Future-proof for per-user scoping |
| 9 | Hide FileBrowser/n8n behind admin-only auth | XS | Cleanup |

---

## Decisions

1. **Multi-user.** All phases assume multiple users. Phase 3 (per-user scoping) is required, not optional.
2. **Cross-user querying for now.** `discover_spreadsheets` and `run_query` do **not** filter by `user_id` initially — any logged-in user can see and query any uploaded spreadsheet. The `user_id` is still recorded on every upload (for ownership, deletion permissions, and future scoping). Tightening this to per-user is a one-line filter change later.
3. **Keep n8n in the PDF path.** Do not migrate PDF ingest to OWUI Knowledge. n8n remains the orchestrator so customers can insert their own pre-processing steps (PII redaction, classification, OCR variants, etc.) before chunking and embedding. The OWUI Knowledge UI is still the user-facing surface (collection management, file upload), but uploads are handed off to n8n via webhook for processing. Customer-specific steps themselves are out of scope for this plan.
4. **Hard deletes with confirmation.** Delete operations remove rows from Postgres, points from Qdrant, and files from disk. The OWUI Function shows a confirm dialog *("Delete `<filename>`? This cannot be undone.")* before calling the DELETE endpoint. Backend logs every delete with `user_id`, target, and timestamp for audit.

---

## Implications of These Decisions

### Multi-user + cross-user querying
- Every uploaded file has `user_id`, `assignment`, `filename` recorded.
- Tools see all data, but the UI shows the owner of each spreadsheet so users know who uploaded what.
- Add `owner_email` to `discover_spreadsheets` results so the model can mention provenance: *"That data came from a file uploaded by alice@example.com."*
- Add a Qdrant payload index on `user_id` now so the future per-user filter is just `filter: { must: [{ key: 'user_id', match: { value: callerId }}] }`.

### Keep n8n for PDFs
- Phase 1 keeps the n8n PDF flow intact and wires the OWUI Knowledge UI in front of it.
- OWUI Knowledge is the upload surface, but configure OWUI to **not auto-process** uploads — instead, an OWUI Function or webhook hands the file to n8n.
- The n8n flow becomes the customer-extensible layer: redaction, classification, custom chunking, etc. are all added there per deployment and are out of scope for this plan.

### Hard delete with confirmation
- New endpoints `DELETE /spreadsheet/{id}` and `DELETE /assignment/{name}` perform:
  1. `DELETE FROM spreadsheets WHERE id = $1` (Postgres cascades to `spreadsheet_rows` view)
  2. Qdrant `POST /collections/spreadsheets-meta/points/delete` with id filter
  3. `fs.unlink` on the processed file
  4. Append to `audit_log` table: `{user_id, action: 'delete', target_type, target_id, timestamp}`
- Function-side confirmation: a modal with the file/assignment name typed back by the user (like GitHub's repo deletion).
- For PDF Knowledge collections, OWUI's native delete already does the same — just confirm it removes Qdrant points (it does).
