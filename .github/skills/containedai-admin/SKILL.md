---
name: containedai-admin
description: >
  Use when troubleshooting, updating, or modifying the containedai stack — including n8n workflows,
  Open WebUI models/tools/settings, FileBrowser contents, spreadsheet ingestion, MCP server,
  Qdrant collections, or Postgres schema. Covers how all components fit together and how to
  call each component's API to inspect or change state.
---

# containedai Stack — Architecture & Admin Reference

## Component Map

```
User browser
  └─► Caddy (TLS reverse proxy)
        ├─► Open WebUI :3001   — chat UI, RAG, tool calling
        ├─► FileBrowser :8080  — file manager for uploaded data
        ├─► n8n :5678          — workflow engine (xlsx + PDF ingest)
        └─► SearXNG :8888      — local web search backend

Open WebUI
  ├─► llama.cpp (external: chat.example.com)   — Qwen3.6-35B inference
  ├─► embed.example.com                        — bge-m3 embeddings
  ├─► Qdrant :6333                              — vector store (RAG + spreadsheets-meta)
  ├─► Tika :9998                                — PDF/Office text extraction
  └─► spreadsheet-mcp :8000                     — OpenAPI tool server (mcpo wraps stdio MCP)

n8n workflows
  ├─► Tika (PDF text)
  ├─► embed.example.com (embeddings)
  ├─► Qdrant (upsert vectors)
  ├─► Open WebUI API (create/update Knowledge collections)
  ├─► spreadsheet-mcp :8090 (xlsx parse sidecar)
  └─► Postgres :5432 (spreadsheet metadata store)

spreadsheet-mcp container
  ├─► :8000  mcpo OpenAPI gateway  (OWUI tool server — discover_spreadsheets, run_query, get_download_url)
  └─► :8090  parse-server REST     (n8n xlsx ingest — POST /parse)

Postgres db=containedai
  ├─► table: spreadsheets          (id uuid, assignment, filename, sheets jsonb, profile jsonb, metadata jsonb, download_path, uploaded_at)
  └─► view:  spreadsheet_rows      (spreadsheet_id, assignment, filename, sheet_name, row_index, row jsonb)

Qdrant collections
  └─► spreadsheets-meta  (1024-dim Cosine, payload index on assignment)
      Point id = UUIDv5(DNS-NS, "{assignment}/{filename}") — deterministic, dedup-safe
```

## Ports (localhost / dev overrides)

| Service         | Host port | Container port | Purpose                          |
|-----------------|-----------|----------------|----------------------------------|
| Open WebUI      | 3001      | 8080           | Chat UI                          |
| FileBrowser     | 8080      | 80             | File manager                     |
| n8n             | 5678      | 5678           | Workflow engine                  |
| SearXNG         | 8888      | 8080           | Web search                       |
| Qdrant HTTP     | 6333      | 6333           | Vector DB REST + gRPC            |
| Tika            | 9998      | 9998           | Document extraction              |
| Postgres        | 55432     | 5432           | Spreadsheet metadata             |
| spreadsheet-mcp | 8000      | 8000           | OpenAPI/mcpo tool gateway        |
| spreadsheet-mcp | 8090      | 8090           | xlsx parse sidecar (n8n)         |

## Environment Variables (from .env)

| Variable             | Used by                  | Notes                                      |
|----------------------|--------------------------|--------------------------------------------|
| N8N_API_KEY          | n8n REST API             | Header: `X-N8N-API-KEY`                    |
| OPENWEBUI_API_KEY    | Open WebUI REST API      | Header: `Authorization: Bearer <key>`      |
| MCPO_API_KEY         | spreadsheet-mcp / mcpo   | Header: `Authorization: Bearer <key>`      |
| POSTGRES_PASSWORD    | containedai write user         | User: containedai, host port 55432               |
| POSTGRES_RO_PASSWORD | containedai_ro read-only user  | Used by spreadsheet-mcp query path         |
| SEARXNG_SECRET       | SearXNG session signing  |                                            |

---

## API Reference

### n8n — Workflow API
Base URL: `http://localhost:5678/api/v1`  
Auth: `X-N8N-API-KEY: <N8N_API_KEY>`

```powershell
# List workflows
Invoke-RestMethod http://localhost:5678/api/v1/workflows -Headers @{'X-N8N-API-KEY'=$env:N8N}

# Get full workflow (with nodes + code)
Invoke-RestMethod http://localhost:5678/api/v1/workflows/<id> -Headers @{'X-N8N-API-KEY'=$env:N8N}

# Update workflow (PUT — replaces nodes/connections/settings)
$h = @{ 'X-N8N-API-KEY'=$env:N8N; 'Content-Type'='application/json' }
$flow = Get-Content .\flows\xlsx-ingest.json -Raw | ConvertFrom-Json
# Re-inject postgres credential id before PUT:
foreach ($n in $flow.nodes) { if ($n.type -eq 'n8n-nodes-base.postgres') { $n.credentials.postgres.id = 'c3CJavCWpVZxUaqt' } }
$payload = @{ name=$flow.name; nodes=$flow.nodes; connections=$flow.connections; settings=$flow.settings } | ConvertTo-Json -Depth 30 -Compress
Invoke-RestMethod -Method Put -Uri http://localhost:5678/api/v1/workflows/<id> -Headers $h -Body $payload

# Activate / deactivate
Invoke-RestMethod -Method Patch -Uri http://localhost:5678/api/v1/workflows/<id> -Headers $h -Body '{"active":true}'

# List recent executions
Invoke-RestMethod "http://localhost:5678/api/v1/executions?limit=10&workflowId=<id>" -Headers @{'X-N8N-API-KEY'=$env:N8N}

# Inspect execution data (include node outputs)
Invoke-RestMethod "http://localhost:5678/api/v1/executions/<execId>?includeData=true" -Headers @{'X-N8N-API-KEY'=$env:N8N}
```

**Key workflow:** `xlsx-ingest` id=`nCxerB29QmFu89d3`  
**Postgres credential id:** `c3CJavCWpVZxUaqt` (must be re-injected on every PUT)  
**n8n Code node rules:**
- Must set `"mode": "runOnceForEachItem"` for per-file processing
- Per-item mode requires `return { key: value }` (bare object), NOT `return [{ json: {...} }]`
- Cross-node access in per-item: `$('Node Name').item.json`

---

### Open WebUI — REST API
Base URL: `http://localhost:3001`  
Auth: `Authorization: Bearer <OPENWEBUI_API_KEY>`

```powershell
$h = @{ Authorization="Bearer $env:OWUI"; 'Content-Type'='application/json' }

# List models
Invoke-RestMethod http://localhost:3001/api/models -Headers $h

# List tools (OpenAPI tool servers)
Invoke-RestMethod http://localhost:3001/api/v1/tools/ -Headers $h

# List Knowledge collections
Invoke-RestMethod http://localhost:3001/api/v1/knowledge/ -Headers $h

# Create a Knowledge collection
Invoke-RestMethod -Method Post http://localhost:3001/api/v1/knowledge/create -Headers $h `
  -Body (@{ name='My Collection'; description='...' } | ConvertTo-Json)

# Add a file to a Knowledge collection
Invoke-RestMethod -Method Post http://localhost:3001/api/v1/knowledge/<collection_id>/file/add -Headers $h `
  -Body (@{ file_id='<file_id>' } | ConvertTo-Json)

# Upload a file to OWUI
# (multipart — use curl or HttpClient; file lands in data/owui-uploads/)
```

---

### FileBrowser — REST API
Base URL: `http://localhost:8080`  
Auth: POST `/api/login` → get JWT token

```powershell
# Login and get token
$token = (Invoke-RestMethod -Method Post http://localhost:8080/api/login `
  -ContentType 'application/json' `
  -Body (@{ username='admin'; password='admin' } | ConvertTo-Json)).token

$h = @{ 'X-Auth' = $token }

# List directory
Invoke-RestMethod "http://localhost:8080/api/resources/spreadsheets/incoming/" -Headers $h

# Download a file
Invoke-RestMethod "http://localhost:8080/api/raw/spreadsheets/processed/example/sample-invoices.xlsx" -Headers $h -OutFile out.xlsx

# Upload a file (PUT)
Invoke-RestMethod -Method Put "http://localhost:8080/api/resources/spreadsheets/incoming/example/myfile.xlsx" `
  -Headers $h -InFile .\myfile.xlsx
```

---

### Qdrant — Vector DB API
Base URL: `http://localhost:6333`  
No auth required (internal network only).

```powershell
# List collections
Invoke-RestMethod http://localhost:6333/collections

# Collection info (points count, status)
Invoke-RestMethod http://localhost:6333/collections/spreadsheets-meta

# Scroll all points (no vector)
Invoke-RestMethod -Method Post http://localhost:6333/collections/spreadsheets-meta/points/scroll `
  -ContentType 'application/json' `
  -Body '{"limit":100,"with_payload":true,"with_vector":false}'

# Delete a point by id
Invoke-RestMethod -Method Delete http://localhost:6333/collections/spreadsheets-meta/points `
  -ContentType 'application/json' `
  -Body '{"points":["<uuid>"]}'

# Delete all points matching a filter
Invoke-RestMethod -Method Post http://localhost:6333/collections/spreadsheets-meta/points/delete `
  -ContentType 'application/json' `
  -Body '{"filter":{"must":[{"key":"assignment","match":{"value":"example"}}]}}'
```

---

### Postgres — Direct SQL
Container: `postgres`, host port `55432`, db `containedai`.

```powershell
# Read-only query (containedai_ro)
docker exec -e PGPASSWORD=<RO_PASSWORD> postgres psql -U containedai_ro -d containedai -c "SELECT ..."

# Write query (containedai)
docker exec -e PGPASSWORD=<PASSWORD> postgres psql -U containedai -d containedai -c "SELECT ..."

# Useful queries
# All ingested spreadsheets
SELECT id, assignment, filename, uploaded_at FROM spreadsheets ORDER BY uploaded_at DESC;

# Row count per spreadsheet
SELECT filename, count(*) FROM spreadsheet_rows GROUP BY filename;

# Delete a spreadsheet (cascades to rows via FK)
DELETE FROM spreadsheets WHERE filename = 'old-file.xlsx';
```

---

### spreadsheet-mcp — OpenAPI Tool Server
Base URL: `http://localhost:8000`  
Auth: `Authorization: Bearer <MCPO_API_KEY>`

```powershell
$h = @{ Authorization="Bearer $env:MCPO"; 'Content-Type'='application/json' }

# Discover relevant spreadsheets (semantic search → qdrant + postgres)
Invoke-RestMethod -Method Post http://localhost:8000/discover_spreadsheets -Headers $h `
  -Body (@{ question='invoices for Acme'; limit=5 } | ConvertTo-Json)

# Run a read-only SQL query
Invoke-RestMethod -Method Post http://localhost:8000/run_query -Headers $h `
  -Body (@{ sql="SELECT row->>'customer', sum((row->>'amount_sek')::numeric) FROM spreadsheet_rows WHERE sheet_name='invoices' GROUP BY 1" } | ConvertTo-Json)

# Get download URL for a spreadsheet
Invoke-RestMethod -Method Post http://localhost:8000/get_download_url -Headers $h `
  -Body (@{ spreadsheet_id='<uuid>' } | ConvertTo-Json)

# View OpenAPI spec
Invoke-RestMethod http://localhost:8000/openapi.json
```

---

## Ingest Pipeline — How xlsx Files Flow

```
1. Drop .xlsx into:  data/spreadsheets/incoming/<assignment>/
2. n8n scheduler (every 1 min) lists files
3. Lister node: fs.renameSync → incoming/<assignment>/.working/<file>  (atomic claim, prevents double-processing)
4. "Ingest spreadsheet" Code node:
     POST http://spreadsheet-mcp:8090/parse  →  JSON sheets + profile
5. "UPSERT spreadsheet" Postgres node:
     INSERT INTO spreadsheets ... ON CONFLICT (assignment, filename) DO UPDATE
6. "Embed + upsert qdrant + move" Code node:
     POST embed.example.com/v1/embeddings  →  1024-dim vector
     PUT  qdrant:6333/collections/spreadsheets-meta/points  id=UUIDv5(assignment/filename)
     fs.renameSync → processed/<assignment>/<file>
```

**Dedup guarantees:**
- Postgres: `UNIQUE(assignment, filename)` + UPSERT
- Qdrant: deterministic UUIDv5 point id — re-ingest overwrites in place, never duplicates
- Concurrent ticks: atomic `.working/` rename means only one scheduler tick can process a file

---

## Common Troubleshooting

### Workflow not processing files
```powershell
# Check executions
Invoke-RestMethod "http://localhost:5678/api/v1/executions?limit=5&workflowId=nCxerB29QmFu89d3" -Headers @{'X-N8N-API-KEY'=$env:N8N}
# Check for stuck files in .working
Get-ChildItem .\data\spreadsheets\incoming -Recurse -Filter "*.xlsx" -Force | Select FullName
# Recover stuck file
Move-Item .\data\spreadsheets\incoming\<assignment>\.working\<file>.xlsx .\data\spreadsheets\incoming\<assignment>\
```

### Qdrant / Postgres state mismatch
```powershell
# Points in qdrant
(Invoke-RestMethod -Method Post http://localhost:6333/collections/spreadsheets-meta/points/scroll -ContentType 'application/json' -Body '{"limit":50,"with_payload":true,"with_vector":false}').result.points | Select id, @{n='file';e={$_.payload.filename}}
# Rows in postgres
docker exec -e PGPASSWORD=<PW> postgres psql -U containedai -d containedai -tAc "SELECT assignment, filename FROM spreadsheets ORDER BY filename;"
```

### spreadsheet-mcp tool not working in OWUI
1. Check OWUI → Settings → Tools → URL = `http://spreadsheet-mcp:8000`, auth = Bearer key
2. Check logs: `docker logs spreadsheet-mcp --tail 30`
3. Check mcpo OpenAPI: `Invoke-RestMethod http://localhost:8000/openapi.json`
4. Model function calling: OWUI → Admin → Models → Qwen → Function Calling → **Native** (requires `--jinja` on llama.cpp)
5. Thinking loop: OWUI → Admin → Models → Qwen → Advanced → Extra Request Body → `{"chat_template_kwargs":{"enable_thinking":false}}`

### Rebuild spreadsheet-mcp after code changes
```powershell
docker compose build spreadsheet-mcp
docker compose up -d --no-deps spreadsheet-mcp
docker logs spreadsheet-mcp --tail 10
```

### Push updated n8n workflow from JSON file
```powershell
$env:N8N = (Get-Content .env | Where-Object {$_ -match '^N8N_API_KEY='}) -replace 'N8N_API_KEY=',''
$h = @{ 'X-N8N-API-KEY'=$env:N8N; 'Content-Type'='application/json' }
$flow = Get-Content .\flows\xlsx-ingest.json -Raw | ConvertFrom-Json
foreach ($n in $flow.nodes) { if ($n.type -eq 'n8n-nodes-base.postgres') { $n.credentials.postgres.id = 'c3CJavCWpVZxUaqt' } }
$payload = @{ name=$flow.name; nodes=$flow.nodes; connections=$flow.connections; settings=$flow.settings } | ConvertTo-Json -Depth 30 -Compress
Invoke-RestMethod -Method Put -Uri http://localhost:5678/api/v1/workflows/nCxerB29QmFu89d3 -Headers $h -Body $payload | Select updatedAt
```
