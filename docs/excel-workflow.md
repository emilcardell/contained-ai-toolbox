# Excel / XLSX Workflow — Spreadsheet Ingestion & Query via LLM

## Goal

Build a pipeline that lets an LLM query structured spreadsheet data (.xlsx files) using natural language:

1. Drop `.xlsx` files into a watch folder (organised by **assignment**).
2. Automatically parse, profile, embed, and index them into Postgres + Qdrant.
3. Query them from Open WebUI using tool calls — the model calls `discover_spreadsheets`, then `run_query` to get live SQL results.
4. Ask questions like: *"What is the total invoiced amount per customer in sample-invoices.xlsx?"*

---

## High-Level Architecture

```
   FileBrowser ──► data/spreadsheets/incoming/<assignment>/
                                │
                                │ n8n scheduler (every 1 min)
                                ▼
                 ┌──────────────────────────────────────┐
                 │                n8n                   │
                 │  1. List & atomically claim files    │
                 │     (rename → .working/)             │
                 │  2. POST /parse → spreadsheet-mcp    │
                 │  3. UPSERT → Postgres                │
                 │  4. Embed summary → bge-m3           │
                 │  5. Upsert point → Qdrant            │
                 │  6. Move → processed/                │
                 └──────────────────────────────────────┘
                       │              │              │
                       ▼              ▼              ▼
            ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
            │ spreadsheet  │  │   Postgres   │  │    Qdrant    │
            │ -mcp :8090   │  │  (metadata + │  │ spreadsheets │
            │ parse sidecar│  │   row store) │  │ -meta coll.  │
            └──────────────┘  └──────────────┘  └──────────────┘

   Browser ───►  Open WebUI  ──► (tool call) ──► spreadsheet-mcp :8000
                                                  ├─ discover_spreadsheets → Qdrant + Postgres
                                                  ├─ run_query             → Postgres (read-only)
                                                  └─ get_download_url      → FileBrowser link
```

---

## Component Roles

| Component | Role |
|---|---|
| **FileBrowser** | Drag-drop upload of `.xlsx` files into `data/spreadsheets/incoming/<assignment>/` |
| **n8n** | Orchestrates the full ingest pipeline on a 1-minute schedule |
| **spreadsheet-mcp :8090** | Parse sidecar — converts xlsx → JSON sheets + column profile + LLM-generated summary |
| **Postgres** | Stores spreadsheet metadata, full row data as JSONB, and schema profiles |
| **bge-m3** (external) | Embeds the LLM-generated summary into a 1024-dim vector |
| **Qdrant** (`spreadsheets-meta`) | Stores the embedding vector + payload for semantic search |
| **mcpo / spreadsheet-mcp :8000** | OpenAPI gateway wrapping the MCP stdio server — exposes tools to Open WebUI |
| **Open WebUI** | Chat UI; calls tools via the Spreadsheets OpenAPI server when enabled |
| **llama.cpp / Qwen3.6-35B** | Decides which tools to call and formulates SQL; requires `--jinja` flag for native tool calling |

---

## Folder Layout

```
data/spreadsheets/
  incoming/
    <assignment>/           ← drop .xlsx files here
      .working/             ← n8n moves files here atomically while processing
  processed/
    <assignment>/           ← successfully ingested files land here
  failed/
    <assignment>/           ← files that errored during ingest
```

The `.working/` rename is an `fs.renameSync` — atomic on the same filesystem — so two concurrent n8n scheduler ticks can never process the same file.

---

## Postgres Schema

```sql
-- Main table
CREATE TABLE spreadsheets (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment    TEXT NOT NULL,
    filename      TEXT NOT NULL,
    sha256        TEXT,
    byte_size     BIGINT,
    sheets        JSONB,          -- raw rows: { "Sheet1": [{col: val}, ...] }
    profile       JSONB,          -- column types, samples, row counts
    metadata      JSONB,          -- LLM-generated: summary, topics, column_descriptions
    download_path TEXT,
    uploaded_at   TIMESTAMPTZ DEFAULT now(),
    UNIQUE (assignment, filename)  -- dedup key
);

-- Convenience view (one row per spreadsheet row)
CREATE VIEW spreadsheet_rows AS
SELECT
    s.id AS spreadsheet_id,
    s.assignment,
    s.filename,
    sheet.key  AS sheet_name,
    (row_entry.ordinality - 1) AS row_index,
    row_entry.value AS row
FROM spreadsheets s,
     jsonb_each(s.sheets) AS sheet,
     jsonb_array_elements(sheet.value) WITH ORDINALITY AS row_entry(value, ordinality);
```

**Users:**
- `containedai` — read/write (n8n ingest)
- `containedai_ro` — read-only (spreadsheet-mcp query path, enforced at DB level)

---

## Qdrant Collection

Collection: `spreadsheets-meta`  
Dimensions: 1024 (bge-m3), Distance: Cosine  
Payload index: `assignment` (keyword)

**Point ID** is a deterministic UUIDv5:
```
namespace = 6ba7b810-9dad-11d1-80b4-00c04fd430c8  (DNS namespace)
name      = "<assignment>/<filename>"
```
Re-ingesting the same file overwrites the same point — no duplicates possible in Qdrant regardless of how many times the file is dropped in.

---

## Ingest Pipeline — Step by Step

### Step 1 — Lister (n8n Code node, per-all)
Scans `data/spreadsheets/incoming/<assignment>/*.xlsx` (all assignments).  
For each file: `fs.renameSync(incoming/.., incoming/.working/..)` — atomic claim.  
Emits one item per file: `{ assignment, filename, srcPath }`.

### Step 2 — Parse (n8n HTTP node)
`POST http://spreadsheet-mcp:8090/parse`  
Body: multipart with the xlsx file.  
Returns: `{ filename, sha256, byte_size, sheets, profile }` — full row data and column statistics.

### Step 3 — UPSERT to Postgres (n8n Postgres node)
```sql
INSERT INTO spreadsheets (assignment, filename, sha256, byte_size, sheets, profile, metadata, download_path)
VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8)
ON CONFLICT (assignment, filename) DO UPDATE SET
    sha256 = EXCLUDED.sha256, ...
RETURNING id
```

### Step 4 — Embed + Upsert Qdrant + Move (n8n Code node, per-item)
1. Builds a text summary from the profile (sheet names, columns, LLM metadata).
2. `POST https://embed.example.com/v1/embeddings` → 1024-dim vector.
3. `PUT http://qdrant:6333/collections/spreadsheets-meta/points?wait=true`  
   with `id = uuidv5(assignment + "/" + filename)` — deterministic, idempotent.
4. `fs.renameSync` → `data/spreadsheets/processed/<assignment>/<filename>`.

---

## MCP Tool Server

The `spreadsheet-mcp` container runs two servers:

| Port | Purpose |
|------|---------|
| **:8090** | Express REST parse sidecar — called by n8n during ingest |
| **:8000** | mcpo OpenAPI gateway — wraps the MCP stdio server for Open WebUI |

### Tools exposed to Open WebUI

#### `discover_spreadsheets`
Semantic search: embeds the user's question with bge-m3, searches `spreadsheets-meta` in Qdrant, returns matching spreadsheets with their schema, column profiles, and LLM summary.  
→ The model uses this to learn which `spreadsheet_id` to query and to understand the column names.

#### `run_query`
Executes a read-only `SELECT`/`WITH` against Postgres as `containedai_ro`.  
SQL is validated (only SELECT/WITH allowed) before execution.  
Results capped at 200 rows.

#### `get_download_url`
Returns a direct FileBrowser download URL for a spreadsheet by its UUID.

---

## Deduplication Guarantees

| Layer | Mechanism |
|---|---|
| **Concurrent ticks** | `fs.renameSync` into `.working/` is atomic — only one n8n run can claim a file |
| **Postgres** | `UNIQUE(assignment, filename)` + `ON CONFLICT DO UPDATE` |
| **Qdrant** | Deterministic UUIDv5 point id — re-ingest overwrites in place |

Dropping the same file twice into `incoming/` results in exactly one Postgres row and one Qdrant point.

---

## Open WebUI Integration

The Spreadsheets tool server is registered under **Settings → Tools**:
- **URL:** `http://spreadsheet-mcp:8000`
- **Auth:** `Authorization: Bearer <MCPO_API_KEY>`

**Model requirements for tool calling to work:**
- llama.cpp must be started with `--jinja` (enables Qwen3's native chat template including tool call format)
- OWUI → Admin → Models → Qwen → **Function Calling: Native**
- OWUI → Admin → Models → Qwen → **Extra Request Body:** `{"chat_template_kwargs": {"enable_thinking": false}}` (prevents Qwen3 thinking-mode loops)

**Example chat queries:**
- *"What spreadsheets do we have about invoices?"* → calls `discover_spreadsheets`
- *"Show me the total amount per customer in sample-invoices.xlsx"* → calls `discover_spreadsheets` then `run_query`
- *"Give me a download link for the February accounting file"* → calls `get_download_url`
