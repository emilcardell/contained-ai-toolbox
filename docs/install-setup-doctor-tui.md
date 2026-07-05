# Install / Setup / Doctor TUI

A terminal-based interactive tool that installs the containedai stack, configures it for the detected hardware, and verifies that every component is healthy. Operators run this instead of reading documentation.

---

## Goals

| Mode | What it does |
|---|---|
| **Install** | Pull images, write `.env`, create volumes, start the stack |
| **Setup** | Interactive wizard — domain names, GPU choice, model selection, first admin account |
| **Doctor** | Check every component is reachable and healthy; print a pass/fail report |

All three modes run from the same TUI entry point:

```
containedai-tui
  ├─ Install
  ├─ Setup
  └─ Doctor
```

---

## Supported Platforms (initial)

| Platform | GPU | Runtime |
|---|---|---|
| AMD Strix Halo (Ryzen AI 395+) | RDNA 3.5 iGPU | ROCm |
| NVIDIA GB10 (e.g. DGX Spark) | Blackwell | CUDA |

Cloud providers will be added in a later phase. On unsupported hardware the TUI falls back to CPU-only mode with a warning.

---

## GPU Detection

The TUI probes the host before showing any options:

```
1. Check for /dev/kfd and /dev/dri/renderD* → AMD GPU present (ROCm)
   - Confirm rocm-smi is available and returns a device
   - Verify ROCm version ≥ 6.2 (required for Strix Halo support)

2. Check for nvidia-smi → NVIDIA GPU present (CUDA)
   - Read GPU name and VRAM
   - Confirm Docker nvidia runtime is installed (nvidia-container-toolkit)

3. Neither found → CPU-only mode
```

Detection result is shown at the top of the TUI before any action:

```
┌─────────────────────────────────────────────────────┐
│  Hardware detected: AMD Strix Halo (Ryzen AI 395+)  │
│  GPU runtime: ROCm 6.3                              │
│  VRAM: 32 GB shared                                 │
└─────────────────────────────────────────────────────┘
```

---

## Install Mode

Runs in order, showing a spinner per step:

1. **Check prerequisites** — Docker ≥ 26, Docker Compose v2, available ports (80, 443, 5432, 6333, 8080, …)
2. **Generate `.env`** — prompts for domain, admin email, generates secrets (Postgres password, n8n encryption key, SearXNG secret, MCP API key, OWUI API key)
3. **Select GPU runtime** — shown based on detection result; user confirms or overrides
4. **Pull models** — pulls Qwen3.235B-A22B (or 30B-A3B for lower VRAM) and bge-m3 embedding model into the llama.cpp container
5. **Start stack** — `docker compose up -d` with the right override file for the detected GPU
6. **Wait for healthy** — polls each service until healthy or times out (60 s per service)
7. **Print Doctor report** — runs Doctor mode automatically after install

### Model selection by platform

| Platform | Inference model | Embedding model | Why |
|---|---|---|---|
| AMD Strix Halo 395+ | Qwen3.235B-A22B (MoE, ~26 GB at Q4) | bge-m3 | Fits in 32 GB shared VRAM with ROCm |
| NVIDIA GB10 | Qwen3.30B-A3B or 235B-A22B depending on VRAM | bge-m3 | GB10 has 128 GB unified; either fits |
| CPU fallback | Qwen3.8B (Q4) | bge-m3 | Keeps response times tolerable |

The TUI shows an estimated VRAM budget and warns if the selected model won't fit.

---

## Setup Mode

Interactive wizard for operators who have already run Install or who need to reconfigure:

```
[1/5] Domain configuration
      Chat URL:      chat.example.com
      Files URL:     files.example.com
      n8n URL:       n8n.example.com
      Qdrant URL:    qdrant.example.com
      MCP URL:       mcp.example.com

[2/5] TLS
      ○ Caddy automatic HTTPS (requires ports 80 + 443 open)
      ● Self-signed (local / air-gapped)
      ○ Bring your own certificate

[3/5] Admin account
      Email:    admin@example.com
      Password: ••••••••

[4/5] GPU runtime
      ◉ AMD ROCm (detected)
      ○ NVIDIA CUDA
      ○ CPU only

[5/5] Model selection
      Inference:   Qwen3.235B-A22B  [recommended for this hardware]
      Embedding:   bge-m3           [fixed]
```

Each answer updates `.env` and the relevant compose override. At the end, the TUI asks: **"Apply and restart affected containers? [Y/n]"**

---

## Doctor Mode

Checks every component and prints a pass/fail table. Runs without changing any state.

```
containedai doctor
```

### Checks performed

| Component | Check | Pass condition |
|---|---|---|
| Docker | `docker info` | Exit 0 |
| Postgres | `pg_isready -h localhost -p 55432` | Returns "accepting connections" |
| Qdrant | `GET /healthz` on port 6333 | HTTP 200 |
| n8n | `GET /healthz` on port 5678 | HTTP 200 |
| Open WebUI | `GET /health` on port 8080 | HTTP 200, `{"status":"ok"}` |
| FileBrowser | `GET /api/health` on port 8085 | HTTP 200 |
| SearXNG | `GET /search?q=test&format=json` on port 8888 | HTTP 200 with JSON body |
| Tika | `GET /tika` on port 9998 | HTTP 200 |
| spreadsheet-mcp | `GET /docs` on port 8000 | HTTP 200 |
| Caddy | TLS cert validity for each configured domain | Not expired, ≥ 7 days remaining |
| GPU (AMD) | `rocm-smi` | Returns device list |
| GPU (NVIDIA) | `nvidia-smi` | Returns device list |
| Inference model | `POST /v1/completions` with 1-token prompt | HTTP 200, latency < 10 s |
| Embedding model | `POST /v1/embeddings` with test string | HTTP 200, vector dimension = 1024 |
| Qdrant collection | `GET /collections/spreadsheets-meta` | `status: green` |
| n8n workflow | List active workflows | ≥ 1 active |
| MCP tools | `GET /openapi.json` | Contains `discover_spreadsheets` and `run_query` |

### Sample output

```
containedai doctor  ─────────────────────────────────────────
 ✓ Docker             26.1.4
 ✓ Postgres           accepting connections (55432)
 ✓ Qdrant             healthy (6333)
 ✓ n8n                healthy (5678)
 ✓ Open WebUI         ok (8080)
 ✓ FileBrowser        ok (8085)
 ✓ SearXNG            json search ok (8888)
 ✓ Tika               ok (9998)
 ✓ spreadsheet-mcp    /docs ok (8000)
 ✓ Caddy TLS          chat.example.com — 87 days remaining
 ✓ GPU (AMD ROCm)     Radeon 890M — rocm 6.3
 ✓ Inference model    Qwen3.235B-A22B — 843 ms/tok
 ✓ Embedding model    bge-m3 — dim=1024 — ok
 ✓ Qdrant collection  spreadsheets-meta — green — 412 points
 ✓ n8n workflows      2 active
 ✓ MCP tools          discover_spreadsheets, run_query — ok

All checks passed. Stack is healthy.
────────────────────────────────────────────────────────
```

Failures print in red with a one-line remediation hint:

```
 ✗ Qdrant             connection refused (6333)
   → Run: docker compose up -d qdrant
```

---

## Implementation Notes

### Language and library choices

- **Language:** Python 3.11+ (matches the OWUI Function ecosystem; operators already have it)
- **TUI library:** [Textual](https://github.com/Textualize/textual) — full-screen, mouse-optional, ships as a pip package
- **Packaging:** single `pip install containedai-tui` or `pipx install containedai-tui`; exposes the `containedai` CLI entry point

### Docker compose override per GPU

```
docker-compose.yml              # base — no GPU assumptions
docker-compose.rocm.yml         # AMD: adds --device=/dev/kfd, --device=/dev/dri, HSA_OVERRIDE_GFX_VERSION
docker-compose.cuda.yml         # NVIDIA: adds deploy.resources.reservations.devices (nvidia runtime)
docker-compose.override.yml     # local dev overrides (port forwards, etc.)
```

The TUI writes a `docker-compose.gpu.yml` symlink pointing to the correct override and passes `-f docker-compose.yml -f docker-compose.gpu.yml` to all compose commands.

### ROCm specifics for Strix Halo (RDNA 3.5)

Strix Halo uses RDNA 3.5 (`gfx1151`). ROCm < 6.2 does not include this target. Required env vars for the llama.cpp container:

```
HSA_OVERRIDE_GFX_VERSION=11.0.2
ROCR_VISIBLE_DEVICES=0
```

The TUI sets these in the GPU override file automatically when AMD + Strix Halo is detected.

### File layout

```
tools/
  containedai-tui/
    pyproject.toml
    src/
      containedai_tui/
        __init__.py
        cli.py          # entry point — routes to install / setup / doctor
        detect.py       # GPU detection logic
        doctor.py       # all health checks
        install.py      # install flow
        setup.py        # setup wizard
        compose.py      # helpers for docker compose commands
        ui/
          screens.py    # Textual Screen subclasses
          widgets.py    # check-row, spinner, progress bar
```

---

## Future: Cloud Providers

When cloud support is added, the GPU detection step will be extended:

| Provider | Detection | Runtime |
|---|---|---|
| AWS (p/g instances) | IMDSv2 instance type + nvidia-smi | CUDA |
| Azure (NC/ND series) | IMDS + nvidia-smi | CUDA |
| GCP (A/T series) | Metadata server + nvidia-smi | CUDA |
| AMD Instinct (MI300X) | Cloud metadata + rocm-smi | ROCm |

Cloud installs will also need object-storage options (S3, Azure Blob, GCS) for the FileBrowser / ingest volume, which local installs skip.
