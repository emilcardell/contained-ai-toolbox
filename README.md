# contained-ai-toolbox

> **Work in progress.** This project is functional but still being documented and cleaned up for general use. Expect rough edges, missing steps, and breaking changes as things stabilise. Feedback and issues are welcome.

A self-hostable, fully open-source AI workspace. Drop PDFs and Excel files into a folder, get a chat UI that can search them, summarise them, and answer questions in SQL — all running on your own hardware, against your own LLM.

The stack is the glue around a `llama.cpp` chat server. It gives you:

- **Open WebUI** as a single front door for end users (chat, knowledge bases, tool calls, web search).
- **n8n** as the customisable processing layer for ingest pipelines (PDF and XLSX).
- **Qdrant** for vector search.
- **Postgres** as the row-level store for spreadsheets.
- **Apache Tika** for PDF text extraction.
- **SearXNG** for private web search inside chats.
- **FileBrowser** as a thin admin UI over the watch folders.
- **Caddy** for automatic TLS in front of all of the above.
- A custom **Spreadsheet MCP server** that exposes `discover_spreadsheets` / `run_query` / `get_download_url` tools to the chat model.
- A custom **Admin app** for non-OWUI maintenance tasks.

> **You bring the GPU.** This repo runs everything *except* the LLMs themselves. The chat model and the embedding model run as two `llama.cpp` containers on a GPU host that the stack talks to over the network. See [docs/chat-model.md](docs/chat-model.md) and [docs/embedding-model.md](docs/embedding-model.md) for both AMD ROCm and NVIDIA CUDA setups.

---

## Architecture at a glance

```
                                ┌──────────────────────────────┐
                                │       Open WebUI             │
                  ┌──────────►  │   (chat + Knowledge + Tools) │  ◄──── user
                  │             └───────────────┬──────────────┘
                  │                             │
                  │                             │ /v1/chat/completions
                  │                             │ /v1/embeddings
                  │                             ▼
                  │             ┌──────────────────────────────┐
                  │             │  llama.cpp (chat)            │
                  │             │  Qwen3.6-35B-A3B + mmproj    │  ── GPU host
                  │             │  llama.cpp (embed: bge-m3)   │
                  │             └──────────────────────────────┘
                  │
   ┌──────────────┴───────────────┐
   │                              │
┌──┴───────────┐         ┌────────┴──────────┐
│  n8n flows   │         │  Spreadsheet MCP  │
│  pdf-ingest  │         │  discover_/run_   │ ──► Postgres (RO)
│  xlsx-ingest │         │  query / get_url  │ ──► Qdrant
└──────┬───────┘         └───────────────────┘
       │
       ▼
┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│ Apache Tika  │   │   Qdrant     │   │  Postgres    │   │  FileBrowser │
│ (PDF → text) │   │ (vectors)    │   │ (rows + meta)│   │ (admin UI)   │
└──────────────┘   └──────────────┘   └──────────────┘   └──────────────┘

  All of the above are reverse-proxied by Caddy with automatic Let's Encrypt TLS.
```

End-user flow:
1. User drops PDFs into a Knowledge collection, or Excel files into an assignment folder.
2. n8n picks them up, extracts text or parses rows, embeds with `bge-m3`, and writes to Qdrant / Postgres.
3. User asks a question in Open WebUI. The chat model retrieves matching chunks and answers — or calls the Spreadsheet MCP to run SQL.

---

## What you can ask

Once the stack is running and files are ingested, you talk to it through the Open WebUI chat. Here are representative questions for each data type.

### PDFs and documents

The PDF pipeline chunks, embeds, and stores documents in Qdrant. Open WebUI retrieves the relevant chunks and passes them as context to the model.

> *"Summarise the key points from the Q1 report."*

> *"Which documents mention the supplier Acme Corp?"*

> *"Compare the risk sections across the three project proposals."*

> *"What qualifications does candidate Jane Smith have? How does she compare to the job description I'll paste below?"*

The model reads only the chunks that are semantically relevant to your question — so even across hundreds of PDFs it stays focused.

### Spreadsheets

The spreadsheet pipeline parses every `.xlsx` file into Postgres and builds a semantic index of each file's schema and content. The model uses two tools automatically:

1. **`discover_spreadsheets`** — finds which files are relevant to your question by searching the semantic index.
2. **`run_query`** — writes and runs a SQL `SELECT` against the actual row data in Postgres, then returns the results.

Questions follow a natural pattern from broad to specific:

> *"What spreadsheets do we have about invoices?"*
— model calls `discover_spreadsheets`, lists matching files with a short description of each.

> *"What is the total invoiced amount per customer in sample-invoices.xlsx?"*
— model calls `discover_spreadsheets` to learn the schema, then `run_query` with a `GROUP BY` query.

> *"Show me all rows where the invoice amount is over €5 000 and the status is unpaid."*
— direct filtered query once the model knows the column names.

> *"Which month had the highest total sales across all the accounting files?"*
— model discovers multiple files, writes a `UNION` query across them.

> *"Give me a download link for the February accounting file."*
— model calls `get_download_url` and returns a direct FileBrowser link.

The model generates the SQL itself, so you never need to write queries — but if you want to, you can paste SQL directly and ask it to run it.

**What the model can and can't do with spreadsheets:**
- It can answer any question answerable by a read-only `SELECT` on the stored rows (aggregations, filters, joins across files in the same assignment, window functions, etc.).
- It cannot modify data, and queries are capped at 200 rows returned — ask for summaries or aggregations rather than raw dumps of large files.
- Column names and types come from the parsed profile, so messy Excel headers may need a quick follow-up if the model misidentifies a column.

---

## Prerequisites

On the **stack host** (where Docker Compose runs):

- Docker Engine ≥ 24 and Docker Compose v2.
- ~30 GB free disk for images and volumes.
- Ports 80 and 443 available if you want Caddy to provision public TLS certs. Otherwise the override file publishes everything on `localhost`.

On the **GPU host** (can be the same machine):

- Either an AMD GPU with ROCm ≥ 6.2 *or* an NVIDIA GPU with the NVIDIA Container Toolkit installed.
- ~30 GB free disk for model weights (`/opt/llm-models` by convention).
- Network reachability from the stack host on the chat (`8080`) and embed (`8081`) ports — directly, over a reverse proxy, or via a VPN.

---

## Setup

### 1. Clone and configure

```bash
git clone https://github.com/<your-org>/contained-ai-toolbox.git
cd contained-ai-toolbox
cp .env.example .env
```

Edit `.env`:

- Set `LLM_BASE_URL` and `EMBEDDINGS_BASE_URL` to wherever your `llama.cpp` containers will be reachable from inside the Docker network.
- Generate strong values for `POSTGRES_PASSWORD`, `POSTGRES_RO_PASSWORD`, `MCPO_API_KEY`, and `SEARXNG_SECRET` (e.g. `openssl rand -hex 32`).
- Leave `N8N_API_KEY` and `OPENWEBUI_API_KEY` as `replace-me` for now — you'll generate them inside each app after the first start, then come back and fill these in.

### 2. Start the LLM containers (GPU host)

Follow the standalone guides — each has matching ROCm and CUDA compose snippets and exact `huggingface-cli` commands:

- [docs/chat-model.md](docs/chat-model.md) — Qwen3.6-35B-A3B, runs on port `8080`.
- [docs/embedding-model.md](docs/embedding-model.md) — bge-m3, runs on port `8081`.

When both are up, smoke-test them from anywhere on the network:

```bash
curl -s $LLM_BASE_URL/models | jq '.data[].id'
curl -s $EMBEDDINGS_BASE_URL/models | jq '.data[].id'
```

### 3. Start the stack

```bash
docker compose up -d
```

This brings up Open WebUI, n8n, Qdrant, Postgres, Tika, SearXNG, FileBrowser, the spreadsheet MCP, the admin app, and Caddy. `docker-compose.override.yml` publishes everything on `localhost` for local development — delete or git-ignore it in production.

Wait for health checks:

```bash
docker compose ps
```

### 4. Create the Qdrant collections

Vector size **must** match the embedding model (1024 for bge-m3). Run once:

```bash
# Knowledge / PDF collection
curl -X PUT http://localhost:6333/collections/cvs \
  -H 'Content-Type: application/json' \
  -d '{ "vectors": { "size": 1024, "distance": "Cosine" } }'
curl -X PUT http://localhost:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "doc_id", "field_schema": "keyword" }'
curl -X PUT http://localhost:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "tags",   "field_schema": "keyword" }'

# Spreadsheet metadata collection
curl -X PUT http://localhost:6333/collections/spreadsheets-meta \
  -H 'Content-Type: application/json' \
  -d '{ "vectors": { "size": 1024, "distance": "Cosine" } }'
curl -X PUT http://localhost:6333/collections/spreadsheets-meta/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "assignment", "field_schema": "keyword" }'
```

### 5. First-time Open WebUI setup

Open `http://localhost:3001` (or `https://chat.example.com` if Caddy is fronting it):

1. Create the first admin account.
2. Confirm the chat model loaded automatically (it picks up `OPENAI_API_BASE_URL` from `docker-compose.yml`).
3. **Settings → Account → API Keys → Create new secret key.** Copy it into `.env` as `OPENWEBUI_API_KEY` and `docker compose up -d` to restart n8n with the new key.
4. **Admin → Models → Qwen3.6-…**:
   - Set **Function Calling: Native**.
   - Set **Extra Request Body:** `{"chat_template_kwargs": {"enable_thinking": false}}`.

### 6. Register the Spreadsheet MCP in Open WebUI

The MCP server is already running inside the stack. Tell OWUI about it:

1. Open WebUI → **Settings → Tools → Add Tool Server**.
2. **URL:** `http://spreadsheet-mcp:8000` (or `https://mcp.example.com` if exposed via Caddy).
3. **Auth:** `Authorization: Bearer <MCPO_API_KEY>` — same value as in `.env`.
4. Save. The three tools (`discover_spreadsheets`, `run_query`, `get_download_url`) should appear.
5. Enable them on the Qwen model card.

Test it: in a new chat, ask *"What spreadsheets do we have?"* — the model should call `discover_spreadsheets`.

### 7. Import the n8n flows

Open `http://localhost:5678` (or `https://n8n.example.com`):

1. Create the n8n owner account on first login.
2. **Settings → n8n API → Create an API key.** Copy into `.env` as `N8N_API_KEY` and restart the admin app: `docker compose up -d admin`.
3. **Workflows → Import from File:**
   - `flows/pdf-ingest.json`
   - `flows/xlsx-ingest.json`
4. Open each imported workflow and **Activate** it (top-right toggle). The schedule triggers will start polling the watch folders every minute.

### 8. Try it

PDFs:

```bash
mkdir -p data/pdfs/incoming
cp ~/Documents/*.pdf data/pdfs/incoming/
```

Within a minute the `pdf-ingest` flow extracts text via Tika, embeds with bge-m3, upserts into Qdrant, and moves the file into `data/pdfs/processed/`. In Open WebUI, attach the **CVs** knowledge collection in a chat and ask away.

Spreadsheets:

```bash
mkdir -p data/spreadsheets/incoming/example
cp ~/Documents/sample-invoices.xlsx data/spreadsheets/incoming/example/
```

The `xlsx-ingest` flow parses, profiles, and indexes the file. In a chat, ask *"What's in sample-invoices.xlsx?"* — the model will call `discover_spreadsheets`, then `run_query` to give you a real answer from Postgres.

---

## Going to production

- Move `docker-compose.override.yml` out of the way (or delete it). The override publishes raw ports; in production you want everything behind Caddy.
- Set real DNS for the subdomains in `Caddyfile/Caddyfile`. Caddy will provision Let's Encrypt certs automatically as long as ports 80/443 are reachable from the public internet.
- Put FileBrowser, n8n, and the Qdrant dashboard behind admin-only auth at the Caddy layer (see [docs/unified-user-experience.md](docs/unified-user-experience.md)).
- Back up Docker volumes: `qdrant_data`, `n8n_data`, `openwebui_data`, `postgres_data`, and the `./data/` tree.

---

## Documentation

| Topic | Doc |
|---|---|
| Chat model setup (Qwen3.6, ROCm/CUDA) | [docs/chat-model.md](docs/chat-model.md) |
| Embedding model setup (bge-m3, ROCm/CUDA) | [docs/embedding-model.md](docs/embedding-model.md) |
| PDF ingest pipeline | [docs/pdf-work-flow.md](docs/pdf-work-flow.md) |
| Spreadsheet ingest + query pipeline | [docs/excel-workflow.md](docs/excel-workflow.md) |
| Admin links / friendly subdomains | [docs/admin-links.md](docs/admin-links.md) |
| Unified user experience plan | [docs/unified-user-experience.md](docs/unified-user-experience.md) |
| Install / Setup / Doctor TUI (planned) | [docs/install-setup-doctor-tui.md](docs/install-setup-doctor-tui.md) |
| Private deployment via WireGuard (planned) | [docs/wireguard.md](docs/wireguard.md) |
| Edge SSO via Google / Microsoft (planned) | [docs/sso.md](docs/sso.md) |
| External security scanner (planned) | [docs/security-scan.md](docs/security-scan.md) |
| Compliance Center audit evidence + network monitoring (planned) | [docs/compliance-center.md](docs/compliance-center.md) |
| Complete data purge (planned) | [docs/admin-data-purge.md](docs/admin-data-purge.md) |
| Collection-centric admin redesign (planned) | [docs/admin-collections.md](docs/admin-collections.md) |
| Research collections (Markdown + Quartz) (planned) | [docs/research-collections.md](docs/research-collections.md) |

---

## Repo layout

```
contained-ai-toolbox/
├── admin/             # Next.js admin app
├── Caddyfile/         # Caddy reverse proxy config
├── data/              # Watch folders for PDFs and spreadsheets (gitignored)
├── db/init/           # Postgres bootstrap SQL (runs on first volume creation)
├── docs/              # All documentation
├── flows/             # n8n workflow JSON exports
├── mcp/
│   └── spreadsheet-mcp/   # Custom MCP server for Excel querying
├── owui/
│   └── functions/         # Open WebUI Function plugins
├── scripts/           # One-shot deployment helpers
├── searxng/           # SearXNG config
├── docker-compose.yml
├── docker-compose.override.yml   # Local dev port forwards — delete in prod
├── .env.example
└── LICENSE
```

---

## License

[MIT](LICENSE) © 2026 Emil Cardell.
