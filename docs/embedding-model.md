# Embedding Model — `bge-m3` (multilingual)

The stack uses **`BAAI/bge-m3`** for embeddings. It's the right choice because it:

- is **multilingual** (100+ languages, strong on English and the Nordic languages),
- produces **1024-dimensional** dense vectors (matches the Qdrant collection config used throughout this repo),
- is small (~568M params) — runs in well under 1 GB VRAM at Q8_0,
- is OpenAI-compatible when served by `llama.cpp` with `--embedding --pooling mean`.

> The embedding model is **not** part of the main `docker-compose.yml`. It runs as a **second `llama.cpp` container on the GPU host** alongside the chat model. The stack reaches it at the URL you configure in `EMBEDDINGS_BASE_URL`.

---

## 1. Download the GGUF on the llama.cpp host

SSH to the GPU host and pick a directory for model files (this guide uses `/opt/llm-models`):

```bash
sudo mkdir -p /opt/llm-models/bge-m3
cd /opt/llm-models/bge-m3

# Q8_0 — best quality, ~600 MB. Recommended.
sudo curl -L -o bge-m3-Q8_0.gguf \
  https://huggingface.co/gpustack/bge-m3-GGUF/resolve/main/bge-m3-Q8_0.gguf

# (Optional smaller variants)
# sudo curl -L -o bge-m3-Q4_K_M.gguf \
#   https://huggingface.co/gpustack/bge-m3-GGUF/resolve/main/bge-m3-Q4_K_M.gguf
```

Alternative via `huggingface-cli`:

```bash
pip install -U "huggingface_hub[cli]"
huggingface-cli download gpustack/bge-m3-GGUF bge-m3-Q8_0.gguf \
  --local-dir /opt/llm-models/bge-m3 --local-dir-use-symlinks False
```

Verify:

```bash
ls -lh /opt/llm-models/bge-m3/bge-m3-Q8_0.gguf
# -rw-r--r-- 1 root root ~600M ... bge-m3-Q8_0.gguf
```

---

## 2. Run the embedding server

Pick the compose snippet that matches your GPU. Save it as `docker-compose.embed.yml` next to the chat-model compose on the GPU host and bring it up with `docker compose -f docker-compose.embed.yml up -d`.

### AMD ROCm

```yaml
version: '3.9'
services:
  llama-cpp-embed:
    image: 'ghcr.io/ggml-org/llama.cpp:server-rocm'
    container_name: llama-cpp-embed
    restart: unless-stopped
    devices:
      - /dev/kfd
      - /dev/dri
    group_add:
      - video
    security_opt:
      - seccomp=unconfined
    ipc: host
    ports:
      - '8081:8080'           # chat container keeps 8080
    volumes:
      - '/opt/llm-models:/models'
    command:
      - '-m'
      - /models/bge-m3/bge-m3-Q8_0.gguf
      - '--alias'
      - bge-m3
      - '--host'
      - 0.0.0.0
      - '--port'
      - '8080'
      - '--embedding'
      - '--pooling'
      - mean
      - '--n-gpu-layers'
      - '999'
      - '--ctx-size'
      - '8192'
      - '--batch-size'
      - '8192'
      - '--ubatch-size'
      - '8192'
      - '--threads'
      - '8'
```

### NVIDIA CUDA

Requires the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host.

```yaml
version: '3.9'
services:
  llama-cpp-embed:
    image: 'ghcr.io/ggml-org/llama.cpp:server-cuda'
    container_name: llama-cpp-embed
    restart: unless-stopped
    runtime: nvidia
    environment:
      - NVIDIA_VISIBLE_DEVICES=all
    ipc: host
    ports:
      - '8081:8080'           # chat container keeps 8080
    volumes:
      - '/opt/llm-models:/models'
    command:
      - '-m'
      - /models/bge-m3/bge-m3-Q8_0.gguf
      - '--alias'
      - bge-m3
      - '--host'
      - 0.0.0.0
      - '--port'
      - '8080'
      - '--embedding'
      - '--pooling'
      - mean
      - '--n-gpu-layers'
      - '999'
      - '--ctx-size'
      - '8192'
      - '--batch-size'
      - '8192'
      - '--ubatch-size'
      - '8192'
      - '--threads'
      - '8'
```

Notes that apply to both:

- **Volume `/opt/llm-models`** must point at the same directory where the GGUF was downloaded in step 1.
- **GPU sharing** with the chat container is fine — both ROCm and CUDA allow multiple processes on one GPU. bge-m3 Q8_0 needs <1 GB VRAM.
- **Host port `8081`** is the external port (chat keeps `8080`). If the stack and the embedding server share a Docker network, you can drop `ports:` entirely and reach the container internally instead.

After starting, watch the container logs until you see `HTTP server listening` and the model-loaded summary.

> **Why a separate container?** A single `llama.cpp` server hosts only one model. The chat server is started without a pooling type, so its `/v1/embeddings` route returns `400: "Pooling type 'none' is not OAI compatible"`. Flipping pooling on would degrade the chat model. Running a second small process is the clean fix.

---

## 3. Expose the endpoint

Two common patterns:

- **Public domain via reverse proxy.** Point a DNS record at the host (e.g. `embed.example.com`), add a route in your reverse proxy (Caddy, Traefik, nginx) to `llama-cpp-embed:8080`, and set `EMBEDDINGS_BASE_URL=https://embed.example.com/v1` in `.env`.
- **LAN-only.** Skip the domain and point `EMBEDDINGS_BASE_URL` and `RAG_OPENAI_API_BASE_URL` at the host's LAN address with the published port, e.g. `http://10.0.0.10:8081/v1`.

---

## 4. Verify end-to-end

From any host that can reach the endpoint:

```bash
# 1. Model is registered
curl -s $EMBEDDINGS_BASE_URL/models | jq

# 2. English
curl -s $EMBEDDINGS_BASE_URL/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"model":"bge-m3","input":"Senior backend engineer with Kubernetes experience"}' \
  | jq '.data[0].embedding | length'
# → 1024

# 3. Swedish
curl -s $EMBEDDINGS_BASE_URL/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"model":"bge-m3","input":"Erfaren systemutvecklare med kunskap om Kubernetes och AWS"}' \
  | jq '.data[0].embedding | length'
# → 1024
```

Both must return `1024`. Embeddings of semantically similar sentences in different languages should have a high cosine similarity — that's the whole point of `bge-m3` and is what lets a CV in one language match a job ad in another.

---

## 5. Create the Qdrant collection (matches the model)

Once the stack is up, create the collection with the matching vector size:

```bash
curl -X PUT http://localhost:6333/collections/cvs \
  -H 'Content-Type: application/json' \
  -d '{ "vectors": { "size": 1024, "distance": "Cosine" } }'

curl -X PUT http://localhost:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "doc_id", "field_schema": "keyword" }'

curl -X PUT http://localhost:6333/collections/cvs/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "tags", "field_schema": "keyword" }'
```

The spreadsheet pipeline needs its own collection at the same dimensionality:

```bash
curl -X PUT http://localhost:6333/collections/spreadsheets-meta \
  -H 'Content-Type: application/json' \
  -d '{ "vectors": { "size": 1024, "distance": "Cosine" } }'

curl -X PUT http://localhost:6333/collections/spreadsheets-meta/index \
  -H 'Content-Type: application/json' \
  -d '{ "field_name": "assignment", "field_schema": "keyword" }'
```

> If you ever switch embedding models, the vector dimensionality must match. Recreate the collection and re-ingest everything — embeddings from different models are not compatible.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `400 "Pooling type 'none' is not OAI compatible"` | `--pooling mean` not set | Add the flag and restart the container. |
| `404` on `/v1/embeddings` | `--embedding` not set | Add the flag. |
| Vectors are not 1024-dim | Wrong model file loaded | Confirm `-m` path points at `bge-m3-*.gguf`. |
| Cross-language queries match poorly | Using a chat model as embedder, or wrong model | Make sure `EMBEDDINGS_MODEL=bge-m3` and the endpoint really serves bge-m3 (`/v1/models`). |
| OOM on the GPU | Other model already using all VRAM | Use the Q4_K_M variant, or pin embeddings to CPU by removing `--n-gpu-layers`. |
