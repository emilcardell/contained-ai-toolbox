# PDF Workflow — Self-Hosted RAG over CVs (and other PDFs)

## Goal

Build a fully open-source, self-hostable pipeline that lets me:

1. Upload a batch of PDFs (e.g. ~100 CVs) into a file store.
2. Automatically parse, chunk, embed, and index them into a vector database.
3. Query the corpus from a chat UI against a local LLM (`Qwen3.6-35B-A3B-Q5_K_M` served by `llama.cpp` at `https://chat.example.com/`).
4. Ask questions like: *"Given this job ad, which CVs match best and why? Write a recommendation for each top candidate."*

The **chat LLM** is already running externally. The **embedding model** is hosted locally as a dedicated `llama.cpp` sidecar (see *Embeddings* below for why).

---

## High-Level Architecture

```
                 ┌─────────────────────────────┐
   Browser ───►  │  filebrowser  (PDF upload)  │  ──► /data/pdfs (shared volume)
                 └─────────────────────────────┘
                                │
                                │ webhook / file-watch
                                ▼
                 ┌─────────────────────────────┐
                 │           n8n               │
                 │  - watch /data/pdfs         │
                 │  - extract text (Tika)      │
                 │  - chunk                    │
                 │  - embed via llama.cpp      │
                 │  - upsert into Qdrant       │
                 └─────────────────────────────┘
                          │              │
                          ▼              ▼
                  ┌──────────────┐  ┌──────────────┐
                  │ Apache Tika  │  │   Qdrant     │
                  │ (PDF → text) │  │ (vectors +   │
                  └──────────────┘  │   payload)   │
                                    └──────────────┘
                                            ▲
                                            │ retrieval
                                            │
                 ┌─────────────────────────────┐         ┌────────────────────────┐
   Browser ───►  │         Open WebUI          │  ────►  │  llama.cpp (external)  │
                 │  - chat                     │         │  Qwen3 35B + embed     │
                 │  - "Knowledge" → Qdrant     │         │  chat.example.com     │
                 └─────────────────────────────┘         └────────────────────────┘
```

---

## Component Choices

| Concern | Pick | Why |
|---|---|---|
| File upload / browse | **filebrowser** | Simple web UI for drag-drop PDFs into a shared volume. |
| Workflow / glue | **n8n** | Visual triggers, HTTP calls to Tika / llama.cpp / Qdrant. Good for a 100-file batch. |
| PDF text extraction | **Apache Tika** (server) | Robust, handles most PDFs incl. scanned-with-text. Single HTTP endpoint. |
| OCR fallback (optional) | **OCRmyPDF** or **tesseract** sidecar | For scanned CVs with no text layer. Can be added later. |
| Vector DB | **Qdrant** | Open source, fast, great REST/gRPC API, filtered search, payload storage. |
| Chat UI + RAG | **Open WebUI** | Built-in "Knowledge" feature can use Qdrant; speaks OpenAI API to llama.cpp. |
| Chat LLM | **llama.cpp / Qwen3.6-35B** (external) | Already running at `https://chat.example.com/v1`. |
| Embeddings | **llama.cpp / `bge-m3`** (external sidecar on the same host) | Multilingual incl. Swedish; see below. |
| TLS / auth | **Caddy** reverse proxy | Auto-HTTPS via Let's Encrypt, basic-auth in ~3 lines. |

### Recommendations / alternatives worth considering

- **Docling** (IBM, OSS) instead of Tika if you want better structure preservation (tables, headings, layout). Heavier but produces nicer chunks for CVs.
- **Unstructured.io** (OSS core) is another extraction option with good CV/résumé heuristics.
- **Paperless-ngx** if you also want long-term document management with tags/search — overkill if Qdrant is the system of record.
- **LiteLLM** in front of `llama.cpp` if you ever add more model backends — gives one OpenAI-compatible endpoint to all clients.
- **Ollama** is *not* needed here since llama.cpp already serves an OpenAI-compatible API.
- For embeddings: see the *Embeddings* section below — the external server cannot be used as-is, so a local sidecar is part of the stack.

## Embeddings

The chat server (`Qwen3.6-35B-A3B-Q5_K_M`) cannot serve embeddings: it was started without a pooling type, so `/v1/embeddings` returns `400: "Pooling type 'none' is not OAI compatible"`. Even if pooling were enabled, using a 35B chat model as an embedder is wasteful and lower-quality than a purpose-built embedding model.

**Solution:** run a **second `llama.cpp` container on the same GPU host** serving **`bge-m3`** with `--embedding --pooling mean`. Properties:

- Multilingual (100+ languages including **Swedish** and Norwegian).
- 1024-dim vectors → `vectors.size: 1024` in Qdrant.
- ~568M params; Q8_0 GGUF runs in <1 GB VRAM with room to spare.
- OpenAI-compatible endpoint (`/v1/embeddings`).

Exposed publicly as e.g. `https://embed.example.com/v1` (or kept LAN-internal). The containedai stack calls it directly — no local embedding container needed.

Swedish-only alternative: `KBLab/sentence-bert-swedish-cased` (768-dim). Stick with `bge-m3` unless the corpus is exclusively Swedish.

---

## Data Flow (per PDF)

1. **Upload**: user drops `candidate-123.pdf` into filebrowser → file lands in `/data/pdfs/incoming/`.
2. **Trigger**: n8n "Local File Trigger" (or scheduled scan) picks up new files.
3. **Extract**: n8n POSTs the PDF binary to Tika → returns plain text + metadata.
4. **Normalize**: strip boilerplate, collapse whitespace, capture filename + (optional) parsed candidate name/email.
5. **Chunk**: split into ~800–1200 token chunks with ~150 token overlap (CVs are short — often 1–5 chunks per doc).
6. **Embed**: for each chunk, POST to `https://embed.example.com/v1/embeddings` (the bge-m3 sidecar on the llama.cpp host).
7. **Upsert**: write to Qdrant collection `cvs` with payload:
   ```json
   {
     "doc_id": "candidate-123",
     "filename": "candidate-123.pdf",
     "chunk_index": 0,
     "text": "…",
     "uploaded_at": "2026-05-08T…",
     "tags": ["cv"]
   }
   ```
8. **Move**: n8n moves the processed PDF to `/data/pdfs/processed/`.

## Query Flow

1. In Open WebUI, attach the **Knowledge** collection backed by Qdrant `cvs`.
2. Select the Qwen3 model (pointed at `chat.example.com`).
3. Paste the job ad and prompt:
   > *"Here is a job ad: <…>. Search the CV knowledge base. List the top 5 candidates that match best. For each, give a recommendation explaining why, citing concrete CV evidence."*
4. Open WebUI embeds the query, retrieves top-k chunks from Qdrant (filtered `tags=cv`), and passes them as context to Qwen3.

---

## Qdrant Collection Setup

Create once. `bge-m3` produces 1024-dim vectors:

```bash
curl -X PUT http://qdrant:6333/collections/cvs \
  -H 'Content-Type: application/json' \
  -d '{
    "vectors": { "size": 1024, "distance": "Cosine" }
  }'
```

Recommended payload indexes for filtering:

```bash
curl -X PUT http://qdrant:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "doc_id", "field_schema": "keyword" }'

curl -X PUT http://qdrant:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "tags", "field_schema": "keyword" }'
```

---

## Docker Compose

`docker-compose.yml` running everything **except** the chat LLM and the embedding model (both live on the llama.cpp GPU host). Includes a Caddy reverse proxy for TLS + basic auth.

```yaml
version: "3.9"

networks:
  containedai:

volumes:
  filebrowser_db:
  qdrant_data:
  n8n_data:
  openwebui_data:
  caddy_data:
  caddy_config:

services:

  filebrowser:
    image: filebrowser/filebrowser:latest
    container_name: filebrowser
    restart: unless-stopped
    volumes:
      - ./data/pdfs:/srv
      - filebrowser_db:/database
    networks: [containedai]

  tika:
    image: apache/tika:latest-full
    container_name: tika
    restart: unless-stopped
    networks: [containedai]

  qdrant:
    image: qdrant/qdrant:latest
    container_name: qdrant
    restart: unless-stopped
    volumes:
      - qdrant_data:/qdrant/storage
    networks: [containedai]

  n8n:
    image: n8nio/n8n:latest
    container_name: n8n
    restart: unless-stopped
    environment:
      - N8N_HOST=n8n.localhost
      - N8N_PROTOCOL=https
      - GENERIC_TIMEZONE=Europe/Oslo
      # endpoints used inside workflows:
      - LLM_BASE_URL=https://chat.example.com/v1
      - LLM_MODEL=Qwen3.6-35B-A3B-Q5_K_M
      - EMBEDDINGS_BASE_URL=https://embed.example.com/v1
      - EMBEDDINGS_MODEL=bge-m3
      - QDRANT_URL=http://qdrant:6333
      - TIKA_URL=http://tika:9998
    volumes:
      - n8n_data:/home/node/.n8n
      - ./data/pdfs:/data/pdfs
    networks: [containedai]

  openwebui:
    image: ghcr.io/open-webui/open-webui:main
    container_name: openwebui
    restart: unless-stopped
    environment:
      # Chat model on external llama.cpp
      - OPENAI_API_BASE_URL=https://chat.example.com/v1
      - OPENAI_API_KEY=sk-anything
      # Vector DB for the built-in RAG / Knowledge feature
      - VECTOR_DB=qdrant
      - QDRANT_URI=http://qdrant:6333
      # Embeddings via external bge-m3 sidecar on the llama.cpp host
      - RAG_EMBEDDING_ENGINE=openai
      - RAG_OPENAI_API_BASE_URL=https://embed.example.com/v1
      - RAG_OPENAI_API_KEY=sk-anything
      - RAG_EMBEDDING_MODEL=bge-m3
    volumes:
      - openwebui_data:/app/backend/data
    networks: [containedai]

  caddy:
    image: caddy:2
    container_name: caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks: [containedai]
```

Download `bge-m3` GGUF (e.g. from HuggingFace `gpustack/bge-m3-GGUF`) into `/opt/llm-models/bge-m3/bge-m3-Q8_0.gguf` on the **llama.cpp host** and add a second `llama.cpp` container with `--embedding --pooling mean --alias bge-m3` exposed on its own port (e.g. `8081`), reverse-proxied as `embed.example.com`.

### Caddyfile (TLS + basic auth)

Simplest homelab pattern: pick subdomains under a domain you own (DNS pointing at the host) and let Caddy handle Let's Encrypt automatically. Replace `example.com` and the basic-auth hash (`caddy hash-password`).

```caddyfile
{
    email you@example.com
}

files.example.com {
    basic_auth {
        admin JDJhJDE0JC4uLi4uLi4uLi4uLi4uLi4uLi4uLg
    }
    reverse_proxy filebrowser:80
}

n8n.example.com {
    basic_auth {
        admin JDJhJDE0JC4uLi4uLi4uLi4uLi4uLi4uLi4uLg
    }
    reverse_proxy n8n:5678
}

chat-ui.example.com {
    # Open WebUI has its own login; no basic_auth needed.
    reverse_proxy openwebui:8080
}

qdrant.example.com {
    basic_auth {
        admin JDJhJDE0JC4uLi4uLi4uLi4uLi4uLi4uLi4uLg
    }
    reverse_proxy qdrant:6333
}
```

LAN-only alternative (no public DNS): use Caddy's **internal CA** by writing `tls internal` in each site block — every machine just needs to trust Caddy's root cert once. Or skip Caddy entirely and access services on `localhost:<port>` with no TLS for a true single-host homelab.

---

## n8n Workflow Outline

**Workflow: `pdf-ingest`**

1. **Trigger** — *Local File Trigger* on `/data/pdfs/incoming/*.pdf` (or *Cron* every minute scanning the folder).
2. **Read Binary File** — load the PDF.
3. **HTTP Request → Tika**
   - `PUT http://tika:9998/tika`
   - Header `Accept: text/plain`
   - Body: binary PDF
   - Response: extracted text.
4. **Function (chunker)** — split text into chunks (~1000 tokens, 150 overlap). Return array of `{chunk_index, text}`.
5. **Split In Batches** — iterate chunks.
6. **HTTP Request → Embeddings**
   - `POST {{ $env.EMBEDDINGS_BASE_URL }}/embeddings`
   - Body: `{ "model": "{{ $env.EMBEDDINGS_MODEL }}", "input": "{{ $json.text }}" }`
7. **HTTP Request → Qdrant upsert**
   - `PUT {{ $env.QDRANT_URL }}/collections/cvs/points`
   - Body:
     ```json
     {
       "points": [{
         "id": "{{ $json.point_id }}",
         "vector": {{ $json.embedding }},
         "payload": {
           "doc_id": "{{ $json.doc_id }}",
           "filename": "{{ $json.filename }}",
           "chunk_index": {{ $json.chunk_index }},
           "text": {{ JSON.stringify($json.text) }},
           "tags": ["cv"]
         }
       }]
     }
     ```
8. **Move File** — to `/data/pdfs/processed/` on success, `/data/pdfs/failed/` on error.

(Optional) Workflow: `pdf-reindex` — wipe the collection and re-run ingest over `/data/pdfs/processed/`.

---

## Open WebUI Setup

1. Visit `http://localhost:3000`, create the first admin user.
2. **Settings → Connections**: confirm the OpenAI endpoint `http://chat.example.com/v1` and pick the Qwen3 chat model as default.
3. **Workspace → Knowledge**: create a knowledge base named `CVs`.
   - Open WebUI will use the configured Qdrant + embedding model behind the scenes.
   - You can either let Open WebUI ingest files directly *or* point it at the existing `cvs` collection populated by n8n. Using the n8n-populated collection is preferred so ingestion is consistent and scriptable.
4. Start a new chat, attach the `CVs` knowledge, paste the job ad, ask for ranked recommendations.

---

## Folder Layout

```
containedai/
├── docker-compose.yml
├── data/
│   └── pdfs/
│       ├── incoming/    # filebrowser drops here
│       ├── processed/   # n8n moves successful files
│       └── failed/      # n8n moves errored files
├── docs/
│   └── pdf-work-flow.md  ← this file
└── n8n/
    └── workflows/        # exported JSON workflows (versioned)
```

---

## Open Questions / Decisions

- **OCR**: do any CVs arrive as image-only PDFs? If yes, add OCRmyPDF as a pre-Tika step.
- **Domain**: pick the public domain (or use Caddy `tls internal` for LAN-only) before bringing up Caddy.
- **Backups**: snapshot `qdrant_data`, `n8n_data`, `openwebui_data` volumes regularly; the PDFs themselves live under `./data/pdfs/`.
- **Per-document deletion**: ingest workflow should also support removing all points where `doc_id == X` when a CV is withdrawn.

---

## Milestones

1. Bring up the compose stack; verify each UI is reachable.
2. Create the Qdrant collection with the correct vector size.
3. Build and test the n8n `pdf-ingest` workflow on 1–2 PDFs.
4. Batch-process the full ~100 CVs.
5. Configure Open WebUI Knowledge against the `cvs` collection.
6. Run the job-ad query and iterate on the prompt / chunking until rankings look right.
