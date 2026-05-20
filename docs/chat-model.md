# Chat Model — `Qwen3.6-35B-A3B`

The stack uses **`Qwen3.6-35B-A3B`** (a Mixture-of-Experts model with ~35B total / ~3B active parameters) for chat and tool calling. It's the right choice because it:

- has **native tool calling** via its Jinja chat template (`--jinja`), which the spreadsheet MCP and OWUI rely on,
- runs the active 3B parameters at low latency on a single consumer/prosumer GPU,
- is **multimodal** when paired with the matching `mmproj` projector (vision input from OWUI works out of the box),
- is OpenAI-compatible when served by `llama.cpp` (`/v1/chat/completions`, `/v1/models`).

> The chat model is **not** part of the main `docker-compose.yml`. It runs as its own `llama.cpp` container on a GPU host. The stack reaches it at the URL you configure in `LLM_BASE_URL`. See [embedding-model.md](./embedding-model.md) for the second sidecar that handles `/v1/embeddings`.

---

## 1. Download the GGUF on the llama.cpp host

The model ships as two pieces: the **main weights** (sharded GGUF) and the **mmproj projector** (vision encoder). You need both for full functionality.

Pick a directory for model files (this guide uses `/opt/llm-models`) and download with `huggingface-cli`:

```bash
sudo apt-get install -y python3-pip
pip install -U "huggingface_hub[cli]"

# Main weights — Q5_K_M shards (good quality/size trade-off, ~24 GB total)
huggingface-cli download unsloth/Qwen3.6-35B-A3B-Instruct-GGUF \
  --include "Qwen3.6-35B-A3B-Q5_K_M*.gguf" \
  --local-dir /opt/llm-models/Qwen3.6-35B-A3B-Q5_K_M \
  --local-dir-use-symlinks False

# Vision projector (mmproj)
huggingface-cli download unsloth/Qwen3.6-35B-A3B-Instruct-GGUF \
  --include "mmproj-*.gguf" \
  --local-dir /opt/llm-models/mmproj-Qwen3.6-35B-A3B-F16 \
  --local-dir-use-symlinks False
```

> **Repo name may vary.** Check [huggingface.co](https://huggingface.co/) for the publisher you trust — `unsloth`, `bartowski`, `lmstudio-community`, and `gpustack` all publish GGUF conversions of the Qwen3.6 family. Pick the one whose file naming matches your `command:` below.

Other useful quants:

| Quant | Approx. size | When to use |
|---|---|---|
| `Q4_K_M` | ~21 GB | Tight VRAM (24 GB cards), small quality drop |
| `Q5_K_M` | ~24 GB | Recommended default |
| `Q6_K` | ~28 GB | Higher quality, needs 32 GB+ |
| `Q8_0` | ~37 GB | Near-lossless, needs 48 GB+ |

Verify the files landed:

```bash
ls -lh /opt/llm-models/Qwen3.6-35B-A3B-Q5_K_M/
# Qwen3.6-35B-A3B-Q5_K_M-00001-of-00002.gguf
# Qwen3.6-35B-A3B-Q5_K_M-00002-of-00002.gguf

ls -lh /opt/llm-models/mmproj-Qwen3.6-35B-A3B-F16/
# mmproj-Qwen3.6-35B-A3B-F16.gguf
```

llama.cpp only needs the **first shard** path (`-00001-of-*.gguf`); it discovers and loads the rest automatically.

---

## 2. Run the chat server

Pick the compose snippet that matches your GPU. Save it as `docker-compose.chat.yml` on the GPU host and bring it up with `docker compose -f docker-compose.chat.yml up -d`.

### AMD ROCm

```yaml
version: '3.9'
services:
  llama-cpp-chat:
    image: 'ghcr.io/ggml-org/llama.cpp:server-rocm'
    container_name: llama-cpp-chat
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
      - '8080:8080'
    volumes:
      - '/opt/llm-models:/models'
    command:
      - '-m'
      - /models/Qwen3.6-35B-A3B-Q5_K_M/Qwen3.6-35B-A3B-Q5_K_M-00001-of-00002.gguf
      - '--alias'
      - Qwen3.6-35B-A3B-Q5_K_M
      - '--host'
      - 0.0.0.0
      - '--port'
      - '8080'
      - '--jinja'
      - '--n-gpu-layers'
      - '999'
      - '--ctx-size'
      - '65536'
      - '--batch-size'
      - '4096'
      - '--ubatch-size'
      - '1024'
      - '--flash-attn'
      - '1'
      - '--mmproj'
      - /models/mmproj-Qwen3.6-35B-A3B-F16/mmproj-Qwen3.6-35B-A3B-F16.gguf
      - '--cache-type-k'
      - q8_0
      - '--cache-type-v'
      - q8_0
      - '--threads'
      - '16'
```

### NVIDIA CUDA

Requires the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host.

```yaml
version: '3.9'
services:
  llama-cpp-chat:
    image: 'ghcr.io/ggml-org/llama.cpp:server-cuda'
    container_name: llama-cpp-chat
    restart: unless-stopped
    runtime: nvidia
    environment:
      - NVIDIA_VISIBLE_DEVICES=all
    ipc: host
    ports:
      - '8080:8080'
    volumes:
      - '/opt/llm-models:/models'
    command:
      - '-m'
      - /models/Qwen3.6-35B-A3B-Q5_K_M/Qwen3.6-35B-A3B-Q5_K_M-00001-of-00002.gguf
      - '--alias'
      - Qwen3.6-35B-A3B-Q5_K_M
      - '--host'
      - 0.0.0.0
      - '--port'
      - '8080'
      - '--jinja'
      - '--n-gpu-layers'
      - '999'
      - '--ctx-size'
      - '65536'
      - '--batch-size'
      - '4096'
      - '--ubatch-size'
      - '1024'
      - '--flash-attn'
      - '1'
      - '--mmproj'
      - /models/mmproj-Qwen3.6-35B-A3B-F16/mmproj-Qwen3.6-35B-A3B-F16.gguf
      - '--cache-type-k'
      - q8_0
      - '--cache-type-v'
      - q8_0
      - '--threads'
      - '16'
```

### Flag reference

| Flag | What it does |
|---|---|
| `--jinja` | Enables Qwen's native chat template, including the tool-call format. **Required** for OWUI tool calling and the spreadsheet MCP to work. |
| `--mmproj` | Loads the vision projector. Required for image input from OWUI. |
| `--ctx-size 65536` | 64K-token context window. Lower this to fit smaller GPUs. |
| `--n-gpu-layers 999` | Offload everything to GPU. |
| `--flash-attn 1` | Flash attention. Big speedup on supported GPUs. |
| `--cache-type-k q8_0` / `--cache-type-v q8_0` | Quantised KV cache — large memory savings at long context, small quality cost. |
| `--batch-size 4096` / `--ubatch-size 1024` | Prompt-processing batch sizes. Lower if you OOM. |
| `--threads 16` | CPU threads for the parts that don't run on GPU (sampling, tokenisation). Set to your physical core count. |

After starting, watch the container logs until you see `HTTP server listening` and the model-loaded summary.

---

## 3. Expose the endpoint

Two common patterns:

- **Public domain via reverse proxy.** Point a DNS record at the host (e.g. `chat.example.com`), add a route in your reverse proxy (Caddy, Traefik, nginx) to `llama-cpp-chat:8080`, and set `LLM_BASE_URL=https://chat.example.com/v1` and `OPENAI_API_BASE_URL=https://chat.example.com/v1` in `.env`.
- **LAN-only.** Skip the domain and point the stack at the host's LAN address with the published port, e.g. `http://10.0.0.10:8080/v1`.

---

## 4. Verify end-to-end

From any host that can reach the endpoint:

```bash
# 1. Model is registered
curl -s $LLM_BASE_URL/models | jq

# 2. Chat completion
curl -s $LLM_BASE_URL/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "Qwen3.6-35B-A3B-Q5_K_M",
    "messages": [{"role":"user","content":"Reply with the single word: ready"}]
  }' | jq -r '.choices[0].message.content'
# → ready

# 3. Tool calling — confirms --jinja is active
curl -s $LLM_BASE_URL/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "Qwen3.6-35B-A3B-Q5_K_M",
    "messages": [{"role":"user","content":"What time is it in Tokyo?"}],
    "tools": [{
      "type":"function",
      "function":{
        "name":"get_time",
        "description":"Get current time in a city",
        "parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}
      }
    }]
  }' | jq '.choices[0].message.tool_calls'
# → should return a tool_call with name="get_time"
```

If the tool-call test returns an empty `tool_calls` array or hallucinates a textual answer, `--jinja` is missing — restart the container with the flag set.

---

## 5. Wire it into the stack

Set these in `.env`:

```env
LLM_BASE_URL=https://chat.example.com/v1
LLM_MODEL=Qwen3.6-35B-A3B-Q5_K_M
```

In OWUI Admin → **Models → Qwen** confirm:

- **Function Calling: Native**
- **Extra Request Body:** `{"chat_template_kwargs": {"enable_thinking": false}}` (prevents the thinking-mode token stream from leaking into tool-call output)

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `failed to load model` | First shard path wrong, or shards in different directories | Point `-m` at the `-00001-of-*.gguf` shard. Keep all shards in the same dir. |
| Tool calls never fire | `--jinja` not set, or OWUI model's Function Calling isn't set to Native | Add `--jinja` and restart; flip OWUI to Native. |
| Vision input ignored | `--mmproj` missing or mmproj file mismatched | Re-download the matching mmproj GGUF and point `--mmproj` at it. |
| OOM at startup | Model + KV cache larger than VRAM | Drop to a smaller quant (`Q4_K_M`), shrink `--ctx-size`, or keep KV cache quantised (`q8_0` already on). |
| Tool calls return thinking-mode tokens | `enable_thinking` is on | Set OWUI's Extra Request Body to `{"chat_template_kwargs": {"enable_thinking": false}}`. |
| Slow prompt processing | `--ubatch-size`/`--batch-size` too small for your GPU | Try doubling them; back off if you OOM. |
