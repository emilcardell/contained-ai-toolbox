# Research Collections — Markdown + Quartz

> **Status: planning.** Not yet implemented.

A third collection type alongside PDFs and Spreadsheets (see [admin-collections.md](admin-collections.md)): a **research collection** is a folder of markdown files that the chat model can read, create, and edit through a new MCP server, and that's simultaneously published as a live, browsable [Quartz](https://quartz.jzhao.xyz/) site at `https://research.example.com/<slug>/`. Edits made by the model — or by an operator dropping a file into the folder — appear on the published site within a second or two.

Use cases:

- The model maintains an ongoing investigation: notes per source, summaries, open questions, all interlinked with wikilinks.
- Hand-off notes between operators that everyone in the org can browse, search, and watch grow over time.
- A "second brain" per project that humans and the model build together.

---

## Why Quartz

The standout features for this use case:

- **Wikilinks** — `[[other-note]]` resolves automatically; the model writes them and they Just Work.
- **Backlinks panel** — every note shows who links to it; great for navigation in a model-built corpus.
- **Graph view** — instant visual map of the whole collection.
- **Search** — full-text out of the box, no extra service needed.
- **Hot reload in dev mode** — `npx quartz build --serve` rebuilds incrementally on file change and pushes a reload over WebSocket. Exactly what we need.
- **MIT-licensed**, actively maintained, single dependency tree (Node).

Alternatives considered: MkDocs Material (simpler to host, less "garden" feel; chosen as the fallback if Quartz Node ops become painful); Docusaurus (overkill); Bookstack / Outline (wiki DBs, not markdown-file-based — breaks the "MCP edits files" requirement); mdBook / Hugo (no native wikilinks or backlinks).

---

## Goals

| Outcome | How |
|---|---|
| Operators create research collections from the admin app | Extend `admin.collections.type` to include `'research'` |
| The chat model can list / read / write / edit / delete .md files in a collection | New `research-mcp` server with five tools |
| Each collection is published as a live site | Per-collection Quartz dev-server container, reverse-proxied by Caddy |
| Edits show up in the browser within a second | Quartz's `--serve` mode + WebSocket reload, proxied through Caddy |
| Path-based URLs: `research.example.com/<slug>/` | Quartz's `--baseUrl` flag + Caddy path routing |
| New collections come with starter content | A `starter/` template directory copied at creation time |
| The collection delete flow already designed in admin-collections still applies | Research type is just a third branch in the existing delete machinery |

### Non-goals (initial release)

- Multi-user concurrent editing with merge / locking. The chat model is one editor; the operator dragging files in via FileBrowser is the other. Last-write-wins is acceptable; document it.
- Versioning. Stretch goal — a git-backed mode where every save commits and the history is browsable.
- Comments / annotations on the published site. Stretch goal; can layer on later.
- Authoring UI in the admin app. The admin app shows the collection metadata and the published URL; editing is done by the model (via MCP) or by direct file edit through FileBrowser. A built-in editor is a stretch goal.
- Inbound public traffic to the published site. The site is reachable only via the same security perimeter as the rest of the stack (WireGuard / SSO overlays apply).

---

## Architecture

```
                    ┌────────────────────┐
                    │     openwebui      │
                    │ (chat + MCP tools) │
                    └────────┬───────────┘
                             │ tool calls over MCP
                             ▼
                ┌────────────────────────────┐
                │       research-mcp         │       ┌────────────────────┐
                │  list / read / write /     │──────►│  ./data/research/  │
                │  delete / create_folder    │       │   <slug-a>/        │
                └────────────────────────────┘       │     index.md       │
                                                     │     notes/...      │
                                                     │   <slug-b>/        │
                                                     │     ...            │
                                                     └─────────┬──────────┘
                                                               │  watched by
                                                               ▼
                  ┌─────────────────────────────────────────────────┐
                  │  research-orchestrator                          │
                  │  (admin row → container per collection)         │
                  └────┬─────────────────────────────┬──────────────┘
                       │ docker socket               │ docker socket
                       ▼                             ▼
            ┌──────────────────────┐      ┌──────────────────────┐
            │ quartz-<slug-a>      │      │ quartz-<slug-b>      │
            │ npx quartz build     │      │ npx quartz build     │
            │   --serve            │      │   --serve            │
            │ /content → mount of  │      │ /content → mount of  │
            │ /data/research/      │      │ /data/research/      │
            │   <slug-a>           │      │   <slug-b>           │
            └─────────┬────────────┘      └─────────┬────────────┘
                      │                              │
                      └──────────────┬───────────────┘
                                     │ HTTP + WebSocket
                                     ▼
                          ┌────────────────────────┐
                          │         caddy          │
                          │ research.example.com/  │
                          │   /<slug>/ → proxy      │
                          └────────┬───────────────┘
                                   ▼
                              browser
```

Key points:

- **One Quartz container per collection.** Spawned by the orchestrator the moment a research collection is created. Lifetime = lifetime of the collection.
- **`research-mcp` is a normal stack service.** Long-running, talks to OWUI like the spreadsheet MCP does. No special access to the Quartz containers — it just edits files, and the running Quartz containers pick up the change via their own file watcher.
- **`research-orchestrator` is the only service that talks to the Docker socket.** Everything else runs with no special privileges. Keeps the blast radius of a compromised MCP small.
- **Caddy does path-based routing.** `research.example.com/<slug>/*` → `quartz-<slug>:8080`. Discovery is via Docker labels (the orchestrator writes a Caddyfile snippet, or — cleaner — we add `caddy-docker-proxy` which auto-routes based on container labels).

---

## Data model

Extending the schema from [admin-collections.md](admin-collections.md):

```sql
-- admin.collections.type now accepts 'pdf' | 'spreadsheet' | 'research'

CREATE TABLE admin.research_collections (
  collection_id   uuid PRIMARY KEY REFERENCES admin.collections(id) ON DELETE CASCADE,
  quartz_url      text NOT NULL,                -- https://research.example.com/<slug>/
  container_name  text,                          -- 'quartz-<slug>', so the orchestrator can find it
  container_state text NOT NULL DEFAULT 'pending', -- pending | running | failed | stopping | stopped
  starter_applied boolean NOT NULL DEFAULT false,
  last_built_at   timestamptz,
  last_error      text
);
```

This is a satellite table for the research-specific fields. The collection row in `admin.collections` carries name / slug / description / created_by / deleted_at exactly like the other types.

`collection_files` from the admin-collections redesign **doesn't** apply cleanly here — markdown files in a research collection are too small to be worth per-file rows, they're created/edited in bursts, and the source of truth is the filesystem. Skip per-file tracking for this type; use `find data/research/<slug> -name '*.md'` when the UI needs a listing.

---

## Filesystem layout

```
data/research/
  <slug-a>/                       # this directory IS the Quartz content folder
    index.md
    welcome.md
    sources/
      acme-corp-2025-10.md
    investigations/
      hiring-data-pipeline.md
  <slug-b>/
    index.md
    ...
```

Quartz containers mount their respective subdirectory as `/quartz/content`. The rest of the Quartz tree (configs, themes) lives in the container image.

`.gitignore` adds `data/research/` (matching `data/pdfs/` and `data/spreadsheets/`).

The MCP server has a single mount: `./data/research:/data/research`. All path manipulation is sandboxed to subdirectories of `/data/research/<slug>/` (path-traversal checks below).

---

## MCP server (`research-mcp`)

A new container, structured the same way as `mcp/spreadsheet-mcp`:

```
mcp/research-mcp/
  Dockerfile
  package.json
  tsconfig.json
  entrypoint.sh
  src/
    mcp.ts          # MCP tool registrations
    lib/
      fs.ts         # path-sandbox + file ops
      slug.ts       # slug validation
```

Tools exposed to the model:

| Tool | Args | Returns | Behaviour |
|---|---|---|---|
| `list_research_collections` | — | `[{ slug, name, description, quartz_url }]` | Reads from admin Postgres |
| `list_files` | `{ collection_slug, path? }` | `[{ path, type: 'file' \| 'dir', size, modified }]` | Lists immediate children of `data/research/<slug>/<path>/`; recursive flag optional |
| `read_file` | `{ collection_slug, path }` | `{ content, modified }` | Returns the markdown as a UTF-8 string. Refuses files > 1 MiB. |
| `write_file` | `{ collection_slug, path, content, mode: 'create' \| 'overwrite' \| 'append' }` | `{ written_bytes, path }` | Creates parent dirs if missing. Refuses paths outside the slug root, refuses non-`.md` extensions unless `allow_non_markdown=true`. |
| `delete_file` | `{ collection_slug, path }` | `{ deleted: true }` | One file at a time. |
| `create_folder` | `{ collection_slug, path }` | `{ created: true }` | Idempotent. |
| `move` | `{ collection_slug, from, to }` | `{ moved: true }` | Stretch — also updates wikilinks across the collection to point at the new path. |

Path-sandboxing rules (these matter — the MCP is talking to an LLM):

1. The argument `collection_slug` must match `^[a-z0-9][a-z0-9-]{0,62}$` (same regex the admin app uses to generate slugs).
2. The resolved real path (after `realpath`-equivalent) must start with `/data/research/<slug>/`. Any `..`, symlink, or absolute path that escapes the slug root is rejected.
3. Filename and intermediate directory names are validated against a denylist (`.`, `..`, names starting with `.git`, hidden files, names with NULs or path separators).
4. Total size of a single write is capped (default 256 KiB). The model can chunk if it needs more.
5. Total files per collection are soft-capped (default 10 000) to keep Quartz build times reasonable; the cap surfaces as an MCP error so the model can ask the operator to raise it.

Auth: same `MCPO_API_KEY` Bearer scheme as the spreadsheet MCP.

The MCP server **does not** touch the Quartz containers. Quartz's own file watcher (chokidar under the hood) sees the change and rebuilds; the orchestrator only intervenes for create / delete / restart-on-failure.

---

## `research-orchestrator`

A small service responsible for the lifecycle of per-collection Quartz containers. Single-purpose, ~200 lines of TypeScript (or Python — match whatever the admin app uses for shelling out to docker).

Inputs:
- Postgres: watch `admin.research_collections` and `admin.collections` (poll every 5 s; no fancy LISTEN/NOTIFY needed).
- Docker socket: list containers labelled `containedai.research=true`.

Reconciliation loop (idempotent, like a tiny controller):

```
for each research collection in DB:
    if collection.deleted_at != NULL and container exists:
        docker stop + docker rm
        set container_state = stopped
    elif not container exists and collection.deleted_at == NULL:
        ensure data/research/<slug>/ exists
        if not starter_applied: copy starter template
        docker run --name quartz-<slug> \
                   --label containedai.research=true \
                   --label containedai.research.slug=<slug> \
                   --network containedai \
                   --restart unless-stopped \
                   -v ./data/research/<slug>:/quartz/content:rw \
                   -e QUARTZ_BASE_URL=https://research.example.com/<slug>/ \
                   containedai/quartz-runner:latest
        wait for HTTP 200 on http://quartz-<slug>:8080/ (timeout 60s)
        set container_state = running

for each container labelled containedai.research=true:
    if no matching DB row: docker stop + rm (orphan cleanup)
```

If a container crashes, Docker's `--restart unless-stopped` brings it back; if it fails its health check three times in a row, the orchestrator marks the row as `failed` with the last log lines in `last_error`, surfacing the failure in the admin UI.

The orchestrator runs the docker socket mount (`/var/run/docker.sock:/var/run/docker.sock`). This is a privileged hole; document it as a deliberate tradeoff and make sure the orchestrator's own container image is minimal and pinned by digest.

### Alternative — `caddy-docker-proxy`

Instead of writing Caddy config from the orchestrator, swap Caddy for [caddy-docker-proxy](https://github.com/lucaslorentz/caddy-docker-proxy). It reads container labels and generates Caddy routes automatically:

```yaml
labels:
  caddy: research.example.com
  caddy.handle_path: /<slug>/*
  caddy.handle_path.0_reverse_proxy: "{{upstreams 8080}}"
```

This removes the "orchestrator writes Caddyfile" step entirely. Recommended; only downside is replacing the base Caddy image with the custom build.

---

## `quartz-runner` image

A pinned Quartz build:

```dockerfile
FROM node:20-alpine
WORKDIR /quartz
RUN apk add --no-cache git \
 && git clone --depth 1 --branch v4.3.0 https://github.com/jackyzha0/quartz.git . \
 && npm ci
EXPOSE 8080
ENV QUARTZ_HOST=0.0.0.0
CMD ["npx","quartz","build","--serve","--port","8080","--host","0.0.0.0", \
     "--baseDir","${QUARTZ_BASE_URL}"]
```

Pin the Quartz version (`v4.3.0` placeholder — picked deliberately, not "latest") so upgrades are explicit. Re-pull and rebuild after testing against a known-good collection.

The image bundles a default `quartz.config.ts` and `quartz.layout.ts`. Per-collection overrides aren't supported in v1 — every research collection looks the same. A stretch goal is per-collection theme overrides, dropped into the content directory as `_quartz/config.ts` and copied in by the runner at boot.

---

## Caddy

With caddy-docker-proxy, no manual config needed.

Without it (manual mode), the orchestrator writes a snippet per collection into a directory imported by the main Caddyfile, and reloads Caddy:

```caddy
# Caddyfile imports this directory
import /etc/caddy/research/*.caddy

# /etc/caddy/research/<slug>.caddy (one per collection)
research.example.com {
    handle_path /<slug>/* {
        reverse_proxy quartz-<slug>:8080
    }
}
```

The `handle_path` directive strips the path prefix so Quartz sees clean URLs internally.

WebSocket: Caddy proxies upgrades automatically, no extra config — Quartz's live-reload channel works through it.

Combined with the security overlays:

- **SSO overlay active:** add `import protected` inside `research.example.com { … }` so the published site is gated by the same SSO. Each Quartz container is unreachable except through Caddy, so this is the only auth check needed.
- **WireGuard overlay active:** Caddy is already on `10.13.13.1`; the published site is automatically only reachable from VPN peers. No extra config.

---

## Live reload, end to end

1. The model invokes `write_file` on `research-mcp`.
2. `research-mcp` writes `data/research/<slug>/foo.md`.
3. The Quartz container for that slug has `chokidar` watching `/quartz/content`. It sees the change, rebuilds the affected pages incrementally (~50–300 ms for a small change).
4. Quartz emits a `wsReload` event on its WebSocket endpoint.
5. Any browser open at `https://research.example.com/<slug>/foo` has the live-reload client script. It receives the event and reloads.

If WebSocket isn't usable (some operator's reverse-proxy chain strips upgrades), Quartz falls back to long-polling. The fallback is built in; we just need to make sure Caddy's `reverse_proxy` (which preserves connections by default) isn't accidentally blocking it.

---

## Starter content

When a research collection is created, the orchestrator copies a template before starting the container:

```
mcp/research-mcp/starter/
  index.md                  # landing page
  about.md                  # what this collection is for; expected workflow
  conventions.md            # naming, tagging, link style; the model reads this for guidance
  sources/.gitkeep
  investigations/.gitkeep
```

Sample `index.md`:

```markdown
---
title: <collection-name>
---

# Welcome

This is a research collection. The chat model can add and edit notes here through
its file tools; you can also edit any file via FileBrowser at
https://files.example.com.

## Where things live

- [[about]] — what this collection tracks
- [[conventions]] — naming and linking conventions
- `sources/` — one file per primary source
- `investigations/` — analysis and synthesis notes

## Recent

The chat model maintains a recents list here as it works.
```

`<collection-name>` is templated by the orchestrator at copy time.

`conventions.md` exists specifically so the chat model has explicit guidance to read before writing — gives operators a single file to customise how the model behaves in that collection (file naming, tag style, wikilink preferences). Surface this to the model in the MCP tool description ("Before creating files, read `conventions.md` to follow this collection's conventions").

---

## Admin UI integration

This is a third branch of the collections work from [admin-collections.md](admin-collections.md). The list, create, and delete pages already exist — we add `type = 'research'` to them.

### Collection list

The card shows the type chip ("Research"), file count (from a directory walk), and the published URL:

```
┌────────────────────────────┐
│ Acme Hiring Investigation  │
│ Research · 42 files        │
│ Notes & sources for the    │
│ Acme assignment            │
│ ↗ research.example.com/    │
│   acme-hiring-…/           │
└────────────────────────────┘
```

### Create form

```
Type
○ PDFs
○ Spreadsheets
◉ Research   (markdown notes published as a Quartz site)

Name        [ Acme Hiring Investigation                 ]
Description [ Notes & sources for the Acme assignment   ]
```

After submission: the admin app inserts the rows, the orchestrator picks them up on its next reconcile, and within 10 s the card shows `container_state = running` and a live URL link.

### Detail page

```
Acme Hiring Investigation                          [ Research ]
Notes & sources for the Acme assignment

Quartz site:  https://research.example.com/acme-hiring-investigation/   [ open ↗ ]
Status:       running (rebuilt 14s ago)
Files:        42 markdown files across 5 folders

How to use this collection
  • The chat model can add and edit notes here through its research tools.
  • Drop additional .md files via FileBrowser:
    https://files.example.com/research/acme-hiring-investigation/
  • Customise conventions by editing conventions.md.

Recent activity
  ✏  modified  investigations/timeline.md           2 min ago
  +  created   sources/2026-05-q1-report.md         12 min ago
  ✏  modified  index.md                              25 min ago

Danger zone
  [ Delete collection ]
```

The recent-activity list comes from a stat walk of the directory, sorted by mtime. Cheap.

### Delete

Same modal pattern from [admin-collections.md](admin-collections.md): type the collection name. For research type the impact panel becomes:

```
This will remove:
  • The Quartz container (quartz-acme-hiring-investigation)
  • 42 markdown files in ./data/research/acme-hiring-investigation/
  • The collection itself

This cannot be undone.
```

Hard-deletes the directory; the orchestrator's next reconcile tears down the container.

---

## Backup story

`./data/research/` is just a tree of `.md` files. Backups are `tar -czf research-backup.tar.gz data/research` — boring and correct. The README's "back up the data tree" line already covers it; add a one-line mention that research collections are inside `data/research/`.

Git is a natural fit; a stretch goal is auto-committing every change so the operator gets a free history. Not in v1.

---

## Security boundary checklist

This feature introduces three new surfaces. For each:

| Surface | Risk | Mitigation |
|---|---|---|
| MCP path traversal | Model crafts `../../../etc/passwd` | Strict regex on slug + `realpath` check on every operation; tests for `..`, symlinks, NUL bytes, Windows-style separators |
| MCP file-size DoS | Model writes 10 GB | Per-write cap (256 KiB), per-collection file cap (10 000), per-collection total-size cap (configurable, default 1 GiB) |
| Quartz container escape via crafted markdown | Quartz CVE in HTML/JS rendering | Pin Quartz version; subscribe to Quartz security advisories; mount content read-only from the runner's perspective (Quartz only reads markdown, the MCP writes — the runner doesn't need write access) |
| Docker socket on orchestrator | Compromised orchestrator → host root | Orchestrator container image is minimal and digest-pinned; orchestrator only accepts inputs from the containedai network; no public endpoint |
| Inbound to research.example.com | Same as the rest of the stack | Inherits whichever security overlay is active (SSO / WireGuard) |

Add to `docs/security-scan.md`'s check catalogue: probe `research.example.com/<some-slug>/` anonymously when SSO is active — must 302. And probe direct access to `quartz-<slug>:8080` from outside — must be unreachable (it's an internal-network-only container).

---

## Work items checklist

- [ ] **Schema** — extend `admin.collections.type` enum to include `'research'`; create `admin.research_collections` satellite table.
- [ ] **`quartz-runner` image** — Dockerfile cloning a pinned Quartz tag; bundled `quartz.config.ts` / `quartz.layout.ts`; runs `quartz build --serve` on port 8080.
- [ ] **`research-mcp` service** — new directory under `mcp/`; six tools; strict path sandbox; auth via `MCPO_API_KEY`.
- [ ] **`research-orchestrator` service** — reconciler against the DB + docker socket; container labels for discovery; health check + failure surfacing.
- [ ] **Caddy integration** — decide between `caddy-docker-proxy` (recommended) and orchestrator-written snippets. Either way, path-based routing on `research.example.com`.
- [ ] **Starter template** — `mcp/research-mcp/starter/` with `index.md`, `about.md`, `conventions.md`, and two empty subdirectories.
- [ ] **Admin app — backend** — extend `/api/collections` to accept `type: 'research'`; new `/api/collections/:id/research/files` for the recent-activity feed.
- [ ] **Admin app — frontend** — research type in create form; URL + status + file count on the card; detail page with activity feed.
- [ ] **OWUI integration** — register `research-mcp` in OWUI's Tool Servers (document the URL and auth header, same as spreadsheet-mcp).
- [ ] **docker-compose** — add `research-mcp` and `research-orchestrator` as standard services; `quartz-runner` is built but not started by compose (orchestrator manages it).
- [ ] **Security scan extension** — add the two new checks listed above to `docs/security-scan.md` and `checks.yaml`.
- [ ] **Data-purge integration** — extend the purge to wipe `data/research/` and tear down all per-collection Quartz containers via the orchestrator's "stop all" mode. Update [admin-data-purge.md](admin-data-purge.md)'s "what is wiped" table.
- [ ] **Doctor checks** — orchestrator running; for each `running` collection, can the URL be fetched and returns 200; no orphaned `quartz-*` containers.
- [ ] **README update** — mention research collections in the "What can you ask" section (with sample questions like "summarise the open questions in the acme-hiring research collection").
- [ ] **Operator runbook section in this doc** — once implemented, add a "First-time setup" walkthrough section showing the create-collection-to-published-URL flow with screenshots.

### Stretch / second pass

- [ ] **Git-backed history.** Auto-commit every MCP write; `git log` becomes the activity feed; expose blame in the admin detail page.
- [ ] **`move` MCP tool with link rewrite.** Rename a file and update every `[[link]]` to it across the collection.
- [ ] **Per-collection theme.** Operator drops a `_quartz/` directory in the collection root; the runner picks it up.
- [ ] **Built-in markdown editor in admin.** Cheap to add with a CodeMirror-based editor; nice for fixing typos without leaving the admin app.
- [ ] **MkDocs Material runner** as a swap-in. Same orchestrator, different image. Useful if Quartz proves fragile.
- [ ] **Public read-only collections.** A specific collection can be flagged "public"; Caddy bypasses SSO for it. Useful for org-wide announcements.
- [ ] **Inbound chat from the published site.** A "discuss this note" button on each Quartz page deep-links into OWUI with a pre-filled question and the note's path as context.
- [ ] **Search across collections.** A meta endpoint that grep+ranks across all research collections — useful when the model isn't sure which collection a fact lives in.

---

## Open questions

1. **Quartz upgrade cadence.** Quartz v4 evolves quickly. Decide a quarterly review: pull the latest release, test against a sample collection, bump the pin if happy. Surface the current pin in the admin detail page so operators know what they're running.
2. **`caddy-docker-proxy` vs. stock Caddy.** The whole stack uses the official `caddy:2` image today. Switching to `lucaslorentz/caddy-docker-proxy:2-alpine` is a small image change but adds a third-party dependency on the critical edge service. Worth it for the label-driven routing convenience? Lean yes, but document the upgrade path back to stock Caddy if needed.
3. **Resource ceiling.** N research collections = N Node processes ≈ N × ~100 MB RAM. On a 32 GB box this is fine for 50-ish collections; on a 4 GB VPS it's a footgun. Add a soft cap (configurable; default 20) and a clear error in the admin UI when exceeded.
4. **Concurrent edit conflicts.** Operator edits `foo.md` in FileBrowser at the same moment the chat model writes it via MCP. Last-write-wins. Mitigation: the MCP `write_file` returns the previous content's mtime; the model can be prompted to re-read before overwriting (similar to ETag). Document this as a known behaviour, not a bug.
5. **Wikilink resolution and slug renames.** If a collection is renamed (the display name; the slug stays), nothing breaks. If we ever support slug-rename, every wikilink across all collections breaks. Recommendation: lock the slug at creation; renames affect display name only. Already aligned with the admin-collections plan.
6. **Quartz's WebSocket reload through the SSO overlay.** oauth2-proxy's forward_auth doesn't typically interfere with WebSocket upgrades, but confirm it during implementation — a broken live-reload would be the silent failure mode most likely to confuse new operators.
7. **What happens to a running Quartz container when the orchestrator is restarted?** Containers persist (they're not children of the orchestrator process). The reconciler picks them up by label on next loop. Confirm this on an actual `docker compose restart research-orchestrator`.
