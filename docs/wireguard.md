# WireGuard — Private Deployment (optional)

> **Status: planning.** Not yet implemented. This doc describes the design and the work needed to ship it.

For operators running containedai on a public VPS (Hetzner, Hetzner Robot, OVH, DigitalOcean, etc.) who do **not** want the chat UI, n8n, FileBrowser, or Qdrant exposed to the public internet. End users connect to a private WireGuard network, get a private DNS resolver pushed to them, and reach `chat.example.com` over that private network.

This feature is **opt-in**. The default install keeps everything behind public Caddy + Let's Encrypt as documented in the README.

---

## Goals

| Outcome | How |
|---|---|
| Stack reachable only over VPN | Caddy binds to the WireGuard interface only; firewall blocks public 80/443 |
| `chat.example.com` resolves to the server when connected | dnsmasq inside the stack network, pushed as DNS via the WireGuard config |
| Operators can add/revoke users from the admin app | New `Users` page in `admin/` calls the wg-easy REST API |
| SSH fallback when the admin app is broken | `scripts/wg-peer-*.{sh,ps1}` thin wrappers around wg-easy CLI / `wg` |
| TLS still works | Caddy uses DNS-01 challenge (preferred) or its internal CA (fallback) |

### Non-goals (initial release)

- Site-to-site mesh (each user is a client connecting back to the stack host).
- Identity-provider integration (OIDC, SAML). Users are created by the operator from the admin app.
- IPv6. Stretch goal; the design doesn't preclude it but the initial config is v4-only.
- Per-user ACLs at the network layer. All connected peers can reach all services; OWUI / n8n / FileBrowser handle their own auth as today.

---

## Architecture

```
                  Public internet
                        │
                        │  UDP 51820 (WG handshake only)
                        ▼
   ┌──────────────────────────────────────────────────────────┐
   │  VPS host (Hetzner / OVH / …)                            │
   │                                                          │
   │   ┌─────────────┐    ┌──────────────────────────────┐    │
   │   │ wireguard   │◄──►│  containedai docker network         │   │
   │   │ (wg-easy)   │    │                              │    │
   │   │ 10.13.13.1  │    │  caddy ── openwebui ── …     │    │
   │   └─────┬───────┘    │  dnsmasq (10.13.13.53)        │   │
   │         │            └──────────────────────────────┘    │
   │         │  10.13.13.0/24 (WG subnet)                     │
   │         ▼                                                │
   │   peers: laptops, phones                                 │
   └──────────────────────────────────────────────────────────┘
```

Key idea: Caddy's `0.0.0.0:80` and `0.0.0.0:443` bindings move to `10.13.13.1:80` and `10.13.13.1:443`. The only public port is **UDP 51820** for the WireGuard handshake. Everything else is unreachable from the public internet.

---

## Components to add

### 1. New compose overlay

`docker-compose.wireguard.yml` — included via `docker compose -f docker-compose.yml -f docker-compose.wireguard.yml up -d` when the operator opts in.

Adds two services:

- **`wireguard`** — `ghcr.io/wg-easy/wg-easy` (currently the active fork; previously `weejewel/wg-easy`).
  - Exposes UDP 51820 on the host.
  - Exposes the wg-easy REST API on an internal docker network port only (never the host).
  - Mounts `./data/wireguard:/etc/wireguard` so peer state survives container rebuilds.
  - Env: `WG_HOST`, `WG_PORT`, `WG_DEFAULT_DNS=10.13.13.53`, `WG_DEFAULT_ADDRESS=10.13.13.x`, `PASSWORD_HASH` for the web UI admin password (we keep the UI accessible at `vpn-admin.example.com` behind Caddy for emergencies — see CLI fallback below).

- **`dnsmasq`** — `4km3/dnsmasq` (or `jpillora/dnsmasq`, both are small and stable).
  - Listens on `10.13.13.53:53` (UDP and TCP).
  - Config file: `dnsmasq/dnsmasq.conf` (new directory).
  - Wildcard records: `address=/example.com/10.13.13.1` so every subdomain points at Caddy's WG-side IP.
  - Forwards all other queries upstream (`1.1.1.1`, `9.9.9.9`).

### 2. Modify the `caddy` service in the base `docker-compose.yml`

Today Caddy binds `80:80` and `443:443` on the host. We need to keep this exact behaviour for default deployments, so the change goes in the new overlay:

```yaml
# docker-compose.wireguard.yml — overrides caddy ports
services:
  caddy:
    ports: !reset []           # drop the public bindings
    networks:
      containedai:
        ipv4_address: 10.13.13.1  # so dnsmasq can point at a stable IP
```

The overlay also extends the `containedai` network with a `driver_opts`/`ipam` block so `10.13.13.0/24` is the assigned subnet.

Alternative: keep Caddy on a normal docker bridge and use the WireGuard container's `--network=container:caddy` trick. The chosen approach (stable IP on the containedai network) is simpler and easier to reason about.

### 3. New Caddyfile snippet

`Caddyfile/Caddyfile.wireguard` — included via Caddy's `import` directive. Two changes versus the public Caddyfile:

- All sites add `bind 10.13.13.1` so Caddy never accepts connections on the public interface.
- TLS strategy is configurable:
  - **DNS-01 challenge (recommended):** operator provides API credentials for their DNS provider (`CLOUDFLARE_API_TOKEN`, `HETZNER_API_TOKEN`, etc.); Caddy obtains real Let's Encrypt certs without needing public 80/443. This works because the challenge is DNS-based, not HTTP-based.
  - **Internal CA (fallback):** add `tls internal` to each site. Caddy generates a local root + per-site certs. Clients must install the containedai root cert once. Doc the steps for macOS, Windows, iOS, Android, Linux.

The operator picks one in the setup wizard.

### 4. Admin app — `Users` page

A new page at `admin/src/app/(main)/users/page.tsx` and API routes under `admin/src/app/api/users/`.

UI:
- Table of peers: name, email (optional), assigned IP, last handshake, transferred bytes, status (enabled/disabled).
- **Add user** button opens a modal: name, email. Submit → backend creates a peer via wg-easy API, returns the `.conf` text and a QR code for mobile import.
- **Disable** / **Enable** toggles per row.
- **Delete** with confirmation.
- **Download config** / **Show QR** for any existing peer (re-fetched from wg-easy; private key is stored only at creation time and shown once unless the operator chooses to keep an encrypted copy).
- Each action writes an entry to the existing `audit` table (`admin/src/app/api/audit/route.ts`) so the operator has a trail of who was added/removed and when.

Backend routes:

| Route | Method | Action |
|---|---|---|
| `/api/users` | GET | Proxy `GET /api/wireguard/client` from wg-easy, merge with optional metadata (email) from a new `wg_users` Postgres table |
| `/api/users` | POST | `POST /api/wireguard/client` with the name; insert email into `wg_users`; return config + QR |
| `/api/users/[id]` | DELETE | `DELETE /api/wireguard/client/:id`; soft-delete the `wg_users` row |
| `/api/users/[id]/config` | GET | Fetch the .conf from wg-easy; return text or PNG depending on `?format=` |
| `/api/users/[id]/enable` | POST | `POST /api/wireguard/client/:id/enable` |
| `/api/users/[id]/disable` | POST | `POST /api/wireguard/client/:id/disable` |

Auth: the existing admin app middleware already gates these routes behind admin login.

New env vars for the admin container:

```
WG_EASY_INTERNAL_URL=http://wireguard:51821
WG_EASY_PASSWORD=...        # used by admin app to call wg-easy's API
```

New Postgres table (in `db/init/020-wireguard.sh`, only created when the overlay is active):

```sql
CREATE TABLE IF NOT EXISTS wg_users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wg_easy_id   text UNIQUE NOT NULL,   -- the wg-easy client id, used to dereference
  name         text NOT NULL,
  email        text,
  created_by   text NOT NULL,          -- admin user that created this peer
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
```

The wg-easy server is the source of truth for keys, IPs, and last-handshake times. The `wg_users` table only holds containedai-side metadata that wg-easy doesn't track (email, who created the peer).

### 5. CLI fallback scripts

For when the admin app is broken and the operator SSHs into the host:

| Script | Purpose |
|---|---|
| `scripts/wg-peer-add.sh <name> [email]` | curl wg-easy `POST /api/wireguard/client`; print the config; insert into `wg_users` via psql |
| `scripts/wg-peer-list.sh` | curl wg-easy `GET /api/wireguard/client`; pretty-print as a table |
| `scripts/wg-peer-remove.sh <name-or-id>` | DELETE in wg-easy + soft-delete in `wg_users` |
| `scripts/wg-peer-config.sh <name-or-id> [--qr]` | Re-emit the .conf or show as QR via `qrencode -t ansiutf8` |

PowerShell mirrors (`.ps1`) for Windows hosts. All scripts read `WG_EASY_PASSWORD` from `.env`.

Each script is ~40 lines of bash/PowerShell. They call the same wg-easy API the admin app uses, so behaviour is identical.

If wg-easy itself is broken, `wg show` and `wg-quick` are still available as a last-resort recovery path. The script directory should also include `scripts/wg-recover.md` explaining what to do if wg-easy's state is corrupted — but no automation; it's a one-time manual procedure.

### 6. Setup wizard / TUI integration

Extend `docs/install-setup-doctor-tui.md`:

```
[N/5] Network mode
      ◉ Public (Caddy + Let's Encrypt, ports 80/443 open)
      ○ Private (WireGuard, only UDP 51820 open)

If Private selected:
  WireGuard endpoint hostname:  vpn.example.com
  WireGuard subnet:             10.13.13.0/24
  TLS mode:
      ◉ DNS-01 with Let's Encrypt   [needs DNS provider API token]
      ○ Caddy internal CA           [users install root cert once]
  DNS provider (if DNS-01):     Cloudflare / Hetzner / Route53 / …
  DNS provider API token:       ************
```

The TUI writes the override file, generates `WG_EASY_PASSWORD`, and runs:

```bash
docker compose -f docker-compose.yml -f docker-compose.wireguard.yml up -d
```

Doctor mode gets new checks: WireGuard interface up, dnsmasq responding, wg-easy API reachable, Caddy bound to `10.13.13.1`.

---

## DNS deep-dive

The user asked specifically how `chat.example.com → server's WG IP` works when the user is connected. Three pieces:

1. **WireGuard pushes `DNS = 10.13.13.53` to the peer.** This is part of the generated `.conf` file. When the peer connects, its OS resolver uses dnsmasq for *all* lookups (full-tunnel DNS). On split-tunnel setups (Windows, some Android configs) this gets messier — see the limitations section.

2. **dnsmasq has a wildcard for the domain:**
   ```
   # dnsmasq/dnsmasq.conf
   address=/example.com/10.13.13.1
   ```
   This resolves every `*.example.com` (and `example.com` itself) to Caddy's WG-side IP.

3. **Caddy listens on `10.13.13.1:443`** and serves the right vhost based on SNI, exactly as it does today on the public interface.

For users who want their **real public domain** (`example.com`) to also work when disconnected — i.e. browse the public marketing site while disconnected, browse the private chat UI while connected — the public DNS A-record points somewhere else (or nowhere) and dnsmasq overrides it only while connected. This is normal split-horizon DNS.

### DNS limitations to call out

- On Windows, some VPN clients only apply pushed DNS for queries the system thinks belong to the tunnel ("split DNS"). Mark `example.com` as the search domain in the `.conf` so Windows uses the pushed resolver for it.
- On Android, recent versions ignore pushed DNS unless the app explicitly applies it. The official WireGuard app does. Some third-party clients don't. Recommend the official app.
- If users have already cached a public IP for `chat.example.com`, flush DNS after first connect (`ipconfig /flushdns`, `sudo dscacheutil -flushcache`, etc.). Document this.

---

## TLS deep-dive

Caddy can't do the HTTP-01 ACME challenge if port 80 isn't publicly reachable. Two replacements:

### Option A — DNS-01 (recommended when the operator owns a real DNS zone)

```caddy
{
    acme_dns cloudflare {env.CLOUDFLARE_API_TOKEN}
}

chat.example.com {
    bind 10.13.13.1
    reverse_proxy openwebui:8080
}
```

The DNS provider plugin needs to be in the Caddy build. The official `caddy:2` image doesn't include DNS plugins, so we add a small Dockerfile:

```Dockerfile
# Caddyfile/Dockerfile (new)
FROM caddy:2-builder AS builder
RUN xcaddy build \
    --with github.com/caddy-dns/cloudflare \
    --with github.com/caddy-dns/hetzner \
    --with github.com/caddy-dns/route53

FROM caddy:2
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
```

The compose overlay points `caddy.build` at this Dockerfile.

### Option B — Internal CA (works fully offline)

```caddy
chat.example.com {
    bind 10.13.13.1
    tls internal
    reverse_proxy openwebui:8080
}
```

Caddy generates a local CA root once. Operators export it (`/data/caddy/pki/authorities/local/root.crt` inside the container) and distribute it to users. Doc the install steps per OS. This is the right choice for fully air-gapped boxes or operators who don't own a real DNS zone.

The Doctor adds a check: "Caddy TLS — is each site serving a cert that the configured client trust store accepts?" — but that's a stretch goal.

---

## .env additions

```
# WireGuard (only used when docker-compose.wireguard.yml is active)
ENABLE_WIREGUARD=false                          # documentary; the overlay file controls activation
WG_HOST=vpn.example.com                         # public DNS name peers connect to
WG_PORT=51820
WG_SUBNET=10.13.13.0/24
WG_SERVER_IP=10.13.13.1
WG_DNS_IP=10.13.13.53
WG_EASY_PASSWORD=replace-me                     # web UI + REST API password
WG_INTERNAL_DOMAIN=example.com                  # wildcard target for dnsmasq

# TLS for the private install
TLS_MODE=dns-01                                 # or "internal"
DNS_PROVIDER=cloudflare                         # cloudflare | hetzner | route53 | …
CLOUDFLARE_API_TOKEN=                           # only the one matching DNS_PROVIDER
HETZNER_API_TOKEN=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
```

Mirror these in `.env.example`.

---

## Firewall checklist (operator-side, doc only)

For the VPS provider's cloud firewall (Hetzner Cloud Firewall, AWS Security Group, …):

- **Allow inbound UDP 51820** (WireGuard handshake).
- **Allow inbound TCP 22** (SSH — optional; many operators bind SSH to the WG interface only after the first peer is connected).
- **Block inbound TCP 80, 443, and everything else.** Caddy listens only on `10.13.13.1` so even without a firewall the ports aren't open, but defence in depth.
- Outbound: unrestricted.

The doc should give one concrete example per common provider (Hetzner Cloud Console, AWS Security Group, OVH).

---

## Migration story

Operators who already run a public install and want to switch to private:

1. Add the overlay and the `.env` keys.
2. Run `docker compose -f docker-compose.yml -f docker-compose.wireguard.yml up -d` once to bring up WireGuard + dnsmasq.
3. Connect at least one peer (the operator's own laptop) and confirm `chat.example.com` resolves to `10.13.13.1`.
4. Switch the firewall to block 80/443 and SSH-only-via-WG.
5. The Doctor's "Caddy bound to private interface only" check should now pass.

Reverse direction (private → public) is symmetric: stop the overlay, restore the firewall rules, swap the Caddyfile back. Both directions should be documented as runbooks.

---

## Work items checklist

Each item is roughly bite-sized; ordering reflects dependencies.

- [ ] **Compose overlay** — `docker-compose.wireguard.yml` with `wireguard`, `dnsmasq`, and the Caddy port/IP overrides.
- [ ] **dnsmasq config** — `dnsmasq/dnsmasq.conf` with the wildcard + upstream forwarders.
- [ ] **Caddy build with DNS plugins** — `Caddyfile/Dockerfile` plus the `caddy:` service in the overlay pointing at it (only when DNS-01 mode is selected).
- [ ] **Caddyfile.wireguard** — `bind 10.13.13.1` on every vhost; pluggable `tls` stanza.
- [ ] **Postgres bootstrap** — `db/init/020-wireguard.sh` creating the `wg_users` table (idempotent so it runs on existing installs too).
- [ ] **Admin app — backend** — six routes under `admin/src/app/api/users/` proxying to wg-easy and reading/writing `wg_users`.
- [ ] **Admin app — frontend** — `admin/src/app/(main)/users/page.tsx`: list, add, disable, delete, download config, QR display.
- [ ] **Admin app — nav** — add "Users" entry to `admin/src/components/Nav.tsx`, gated behind `ENABLE_WIREGUARD=true` at build/runtime.
- [ ] **CLI scripts (bash)** — `scripts/wg-peer-{add,list,remove,config}.sh`.
- [ ] **CLI scripts (PowerShell)** — `.ps1` mirrors for Windows hosts.
- [ ] **TUI integration** — extend `docs/install-setup-doctor-tui.md`'s setup wizard with the "Network mode" step and the four follow-up prompts; add Doctor checks (WG up, dnsmasq responding, wg-easy API healthy, Caddy bound private).
- [ ] **`.env.example`** — append the WireGuard / TLS keys.
- [ ] **`docs/wireguard.md` operator guide** — separate doc that's a step-by-step runbook, not this design doc. Covers: initial install, adding the first peer, OS-specific client install (macOS, Windows, iOS, Android, Linux), firewall settings per cloud provider, internal-CA trust steps, troubleshooting (peer can't resolve, peer can resolve but can't connect, last-handshake stuck at "never").
- [ ] **README update** — add a "Private deployment" link under Documentation and one sentence under Setup pointing operators at it.
- [ ] **Backup story** — extend the README "Back up Docker volumes" line with `./data/wireguard` (peer configs) and the new `wg_users` Postgres table. The wg-easy state directory holds private keys; losing it forces a re-enrol of every peer.

### Stretch / second pass

- [ ] IPv6 inside the tunnel (`fd00::/64`).
- [ ] OIDC login for the admin app so VPN users can be enrolled with corporate identity.
- [ ] Per-peer ACLs at the network layer (split a group of peers from another via WireGuard's `AllowedIPs` and nftables in the wireguard container).
- [ ] Auto-expiry of peers after N days of no handshake.
- [ ] Email the .conf and QR to the new user on creation (needs SMTP creds in `.env`).
- [ ] Replace wg-easy with a small bespoke service if the wg-easy API changes break us repeatedly. wg-easy has had breaking changes between major versions; pin a specific image tag.

---

## Open questions

These should be answered before implementation starts:

1. **wg-easy image tag.** Pin a specific tag and decide an upgrade cadence. The project has historically renamed and re-licensed (`weejewel/wg-easy` → `ghcr.io/wg-easy/wg-easy`); confirm the licensing of the current image is compatible with our MIT redistribution.
2. **Multiple admins.** If two operators add a peer with the same name simultaneously, what happens? wg-easy's API behaviour needs to be verified (does it reject duplicates, or allow them?).
3. **Key recovery UX.** wg-easy stores the private key server-side, which makes the "show config later" flow work but is a tradeoff vs. proper key custody. Document this clearly; some operators may prefer client-side keygen with public-key-only upload (manual flow, no convenience UI).
4. **DNS rebinding protection.** dnsmasq must be configured to allow private-IP responses (`rebind-localhost-ok` / `stop-dns-rebind` settings) or browsers / OS resolvers may reject `10.13.13.x` answers for `example.com`.
5. **Search domain handling.** Should the pushed `.conf` set `Search = example.com` or leave it blank? Affects whether short hostnames (`chat` → `chat.example.com`) work transparently. Recommend yes for usability.
