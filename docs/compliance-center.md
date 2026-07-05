# Compliance Center — Host Monitoring and Audit Evidence (planned)

> **Status: planning.** Not yet implemented. This doc describes the compliance evidence the single-machine containedai server should keep, plus the host-level network monitor an operator can install today on Ubuntu or Fedora.

Compliance Center is the operator view for evidence about a containedai deployment: what software is running, who accessed the server, what data changed, what model and tools were used, and what network activity the machine saw. Because containedai is designed to run on a single machine, the first release should collect evidence locally from the host, Docker, Caddy, Open WebUI, n8n, FileBrowser, Postgres, Qdrant, the admin app, and the network monitor.

The first implementation should use **Suricata** on the host as the packet monitor. Suricata is packaged for both Ubuntu and Fedora, can watch Linux interfaces directly, emits structured JSON events, and can detect suspicious inbound and outbound traffic without putting a proxy in front of every service.

---

## Goals

| Outcome | How |
|---|---|
| Keep a software version inventory | Snapshot OS, kernel, Docker, compose files, image digests, app versions, model IDs, and workflow versions |
| Record user access to the server | Collect Caddy, admin app, OWUI, n8n, FileBrowser, SSO, WireGuard, and SSH access events |
| Monitor incoming and outgoing host traffic | Run Suricata on the stack host in AF_PACKET mode |
| Detect suspicious traffic patterns | Use Suricata rules and EVE JSON events |
| Show compliance evidence to admins | Ingest `/var/log/suricata/eve.json` into the admin app |
| Work on Ubuntu and Fedora | Use distro packages: `apt install suricata` or `dnf install suricata` |
| Avoid changing application traffic paths | Passive network monitoring first; no inline firewall requirement |
| Fit private and public deployments | Monitor public NIC, WireGuard interface, and Docker bridge as configured |

### Non-goals (initial release)

- Full packet capture retention. Store metadata and alerts by default, not every packet payload.
- Decrypting HTTPS traffic. Suricata can see IPs, ports, TLS metadata, SNI when available, certificate details, and flow volume; encrypted payloads remain encrypted.
- Replacing a SIEM. Compliance Center should export events to a SIEM later, but the local admin UI remains the operator starting point.
- Blocking traffic inline. The first version is detection and evidence. Firewall enforcement can be a later phase using nftables or firewalld.
- Recording full prompt, response, document, spreadsheet, or packet contents by default. Compliance logs should prove activity happened without becoming a second copy of sensitive data.

---

## Compliance evidence to collect

Use the same basic shape for every event so evidence is easy to search and export:

| Field | Purpose |
|---|---|
| `occurred_at` | When the event happened, in UTC |
| `source` | Component that produced the event, such as `caddy`, `openwebui`, `admin`, `suricata`, `docker`, `systemd` |
| `event_type` | Stable category, such as `auth.login`, `data.upload`, `model.request`, `network.alert` |
| `actor_type` | `user`, `admin`, `system`, `service`, `peer`, or `unknown` |
| `actor_id` | User id, email, service name, WireGuard peer id, or null |
| `client_ip` | Remote IP when applicable |
| `user_agent` | Browser or API client when applicable |
| `target_type` | `server`, `service`, `collection`, `file`, `model`, `workflow`, `config`, `network_flow`, etc. |
| `target_id` | Stable id of the affected object |
| `action` | Verb such as `login`, `read`, `create`, `upload`, `delete`, `query`, `export`, `start`, `stop` |
| `result` | `success`, `failure`, `denied`, `warning`, or `error` |
| `reason` | Short failure or denial reason, without secrets |
| `request_id` | Correlation id across Caddy, app, and collector logs when available |
| `details` | JSON metadata specific to the source |

The existing `audit_log` table already has `action`, `user_id`, `details`, and `created_at`. Compliance Center can either extend it with the common fields above or add specialised tables that roll up into an evidence view. The important part is consistency: every event should answer **when, where, who, what, and result**.

### 1. Software and configuration inventory

This is the evidence operators need when asked, "what exactly was running on this server at the time?"

| Evidence | Examples |
|---|---|
| Host OS | Ubuntu/Fedora version, kernel version, architecture, hostname |
| Runtime | Docker Engine version, Docker Compose version, container runtime, GPU runtime, ROCm/CUDA version |
| Compose state | Hash of `docker-compose.yml`, active override files, selected network mode, published ports |
| Container images | Image name, tag, immutable image digest, container id, created time |
| Application versions | Open WebUI, n8n, Qdrant, Postgres, Caddy, Tika, FileBrowser, SearXNG, admin app build version |
| Model versions | Chat model id/path, embedding model id/path, quantization, model file hash when local, llama.cpp server version |
| Workflow versions | n8n workflow ids, names, active flags, updated timestamps, workflow JSON hash |
| Security config | TLS mode, cert issuer/expiry, SSO enabled, WireGuard enabled, Suricata ruleset version |
| Secret posture | Presence checks only: required env vars set, not their values |

Capture a snapshot on startup, after `docker compose up -d`, after setup changes, after model changes, and on demand from the admin UI. Store both the current snapshot and historical snapshots so an operator can compare "before" and "after" during an incident.

Suggested events:

| Event type | Trigger |
|---|---|
| `inventory.snapshot` | Scheduled daily and on demand |
| `inventory.container_changed` | Container image, digest, health, or restart count changes |
| `inventory.model_changed` | Chat or embedding model configuration changes |
| `inventory.workflow_changed` | n8n workflow is created, edited, activated, or deactivated |
| `inventory.config_changed` | `.env`, compose, Caddy, SSO, WireGuard, or Compliance Center settings change |

### 2. Access and authentication logs

At minimum, the server should record every successful and failed attempt to access the externally reachable surfaces.

| Source | Events to collect |
|---|---|
| Caddy access logs | Request time, host, path template or route, method, status, bytes, duration, client IP, user agent, request id |
| Admin app | Login success/failure, logout, session expiry, password change, admin-only page access, denied access |
| Open WebUI | Login success/failure, logout, user created/deleted, role changed, API key created/revoked, model/tool access |
| SSO / oauth2-proxy | IdP redirect, login callback success/failure, denied email/domain, session refresh, logout |
| FileBrowser | Login success/failure, file read/download/upload/delete/rename, permission changes |
| n8n | Owner/admin login, credential changes, workflow changes, manual execution, webhook access |
| WireGuard | Peer created/disabled/deleted, last handshake, endpoint IP, bytes received/sent |
| SSH/systemd journal | SSH login success/failure, sudo usage, service start/stop/restart |

Access logs should avoid storing full query strings by default because prompts, filenames, or tokens can leak into URLs. Store a normalised route such as `/api/collections/:id/files` where possible, plus selected safe parameters.

### 3. Data lifecycle logs

These events prove what content entered the box, how it was processed, and when it was removed.

| Event type | Examples |
|---|---|
| `data.upload` | User, collection, original filename, size, content hash, MIME type, upload source |
| `data.ingest_started` | Job id, collection, file hash, workflow id |
| `data.ingest_completed` | Chunks created, rows parsed, Qdrant points written, Postgres table id, duration |
| `data.ingest_failed` | Error class, stage, retry count, failed folder path |
| `data.query` | User, collection ids, spreadsheet ids, query type, row count returned, duration |
| `data.download` | User, file id, collection, size, result |
| `data.export` | User, export type, scope, row/file count, destination |
| `data.delete` | User, target, file/vector/row counts, confirmation metadata |
| `data.purge` | Full purge summary from [admin-data-purge.md](admin-data-purge.md) |

Store hashes and object ids instead of copying full document text into logs. For spreadsheets, log table ids, row counts, and column names only when the operator allows it; column names can themselves contain sensitive information.

### 4. AI, model, and tool usage logs

For a contained AI system, compliance evidence should show how the model was used without turning the log store into a transcript database.

| Evidence | Recommended default |
|---|---|
| Chat request | User id, model id, timestamp, conversation id, token counts, latency, result |
| Retrieval | Collection ids searched, document ids/chunk ids returned, score range |
| Tool calls | Tool name, arguments schema hash, target collection/spreadsheet, result status, duration |
| SQL generation | Spreadsheet id, generated SQL hash, selected table ids, row count, denied/allowed status |
| Safety/config | System prompt version hash, tool allowlist version, model settings hash |
| Errors | Timeout, model unavailable, tool failure, SQL guard rejection, context too large |

Do not log full prompts and responses by default. Make transcript retention an explicit operator setting with a short retention period and clear warning, because prompts can contain personal data, trade secrets, or uploaded document excerpts.

### 5. Administrative and policy logs

Admin actions are high-value evidence and should always be logged.

| Event type | Examples |
|---|---|
| `admin.user_changed` | User added, disabled, deleted, role changed |
| `admin.collection_changed` | Collection created, renamed, deleted, access changed |
| `admin.network_changed` | WireGuard peer change, SSO allowlist change, Caddy route change |
| `admin.secret_rotated` | API key or credential rotated; record key id/fingerprint, never value |
| `admin.retention_changed` | Log retention, transcript retention, purge policy changed |
| `admin.audit_read` | User viewed, filtered, or exported compliance logs |
| `admin.break_glass` | Emergency local login or SSO bypass used |

Reading compliance logs should itself be logged. The audit store is sensitive and should have a trail of who viewed or exported it.

### 6. Host health and service availability logs

These events help prove the server was operating correctly and that monitoring was alive.

| Evidence | Examples |
|---|---|
| Service lifecycle | Docker container start/stop/restart, systemd service changes, health check failures |
| Resource pressure | Disk usage thresholds, log partition pressure, memory pressure, GPU unavailable, CPU load |
| Backup/restore | Backup started/completed/failed, restore started/completed/failed, backup id, size, checksum |
| Time sync | NTP status, clock drift warnings |
| Monitoring health | Suricata stopped, collector stopped, no events received, log rotation failure |
| Update checks | Available image updates, applied updates, failed updates |

Disk pressure matters for compliance because a full disk can silently stop evidence collection. Doctor mode should warn before logs or databases can fill the machine.

### 7. Network security logs

Network monitoring remains a core Compliance Center feature. Suricata should feed alert, flow, DNS, TLS, HTTP, and SSH metadata into the same evidence model as the application logs.

---

## Recommended host monitor: Suricata

Suricata gives the project a practical default because it covers three needs at once:

- **Network IDS alerts** from community or commercial rules.
- **Flow records** for inbound and outbound connections.
- **Structured logs** in EVE JSON that are straightforward to parse and ingest.

Install it on the host that runs Docker Compose, not inside the containedai compose stack. Host installation is intentional: it can see the public network interface, WireGuard interface, and Docker bridge traffic from one place.

### Ubuntu install

```bash
sudo apt update
sudo apt install -y suricata suricata-update jq
sudo suricata-update
```

Find the primary outbound interface:

```bash
ip route get 1.1.1.1 | awk '{print $5; exit}'
```

Set that interface for the service. Replace `eth0` with the interface returned above:

```bash
sudo sed -i 's/^LISTENMODE=.*/LISTENMODE=af-packet/' /etc/default/suricata
sudo sed -i 's/^IFACE=.*/IFACE=eth0/' /etc/default/suricata
sudo systemctl enable --now suricata
```

### Fedora install

```bash
sudo dnf install -y suricata suricata-update jq
sudo suricata-update
```

Find the primary outbound interface:

```bash
ip route get 1.1.1.1 | awk '{print $5; exit}'
```

Set that interface for the service. Replace `enp1s0` with the interface returned above:

```bash
sudo sed -i 's|^OPTIONS=.*|OPTIONS="-i enp1s0"|' /etc/sysconfig/suricata
sudo systemctl enable --now suricata
```

### Smoke test

Generate a small amount of outbound traffic and confirm Suricata writes events:

```bash
curl -I https://example.com
sudo tail -n 20 /var/log/suricata/eve.json | jq '{timestamp, event_type, src_ip, dest_ip, proto, alert}'
```

If the log is empty, check the service and interface name:

```bash
sudo systemctl status suricata --no-pager
ip -br link
```

---

## Interfaces to monitor

Compliance Center should make interface selection explicit. The right set depends on the deployment mode.

| Interface | When to monitor | Why |
|---|---|---|
| Public NIC, for example `eth0` or `enp1s0` | Always | Sees traffic entering and leaving the server |
| `docker0` or the compose bridge | Optional | Sees container-to-container and host-to-container traffic that never reaches the public NIC |
| WireGuard interface, for example `wg0` | WireGuard deployments | Sees private user traffic after it enters the VPN |
| Loopback `lo` | Usually no | Noisy; useful only for debugging local-only services |

Suricata can monitor multiple interfaces, but packaging defaults vary. The first release should support one primary interface in the setup wizard and document advanced multi-interface configuration for operators who need it.

For Docker-heavy deployments, the useful minimum is:

1. Monitor the public NIC for all inbound and outbound host traffic.
2. Add the WireGuard interface when private deployment is enabled.
3. Add the Docker bridge only when the operator needs east-west container visibility.

---

## Data flow into Compliance Center

```text
Host + Docker + Caddy + apps + Suricata + systemd journal
          |        |        |       |          |
          v        v        v       v          v
          Compliance Center collectors / adapters
                         |
                         v
          Postgres compliance tables + audit_log
                         |
                         v
                    Admin UI + exports
```

Collectors should run with the least access needed for each source. The Suricata collector tails `eve.json`, the inventory collector reads Docker and host metadata, the access collector ingests Caddy/app logs, and app code writes high-confidence audit events directly when it knows the authenticated user and target object.

Suricata-specific event fields remain useful inside `details`:

| Field | Purpose |
|---|---|
| `timestamp` | Event time |
| `event_type` | `alert`, `flow`, `dns`, `tls`, `http`, `ssh`, etc. |
| `src_ip`, `src_port` | Source endpoint |
| `dest_ip`, `dest_port` | Destination endpoint |
| `proto` | TCP / UDP / ICMP |
| `app_proto` | HTTP, TLS, DNS, SSH, unknown |
| `direction` | `inbound`, `outbound`, `internal`, or `unknown` |
| `alert.signature` | Rule name for alert events |
| `alert.severity` | Severity from Suricata |
| `flow.bytes_toserver`, `flow.bytes_toclient` | Traffic volume |
| `tls.sni`, `tls.subject`, `tls.issuerdn` | TLS metadata when available |
| `http.hostname`, `http.url`, `http.http_user_agent` | HTTP metadata when traffic is not encrypted |

---

## Admin UI views

Compliance Center should be a new admin app section with evidence grouped by operator question.

| View | Shows |
|---|---|
| Overview | Current compliance posture, latest software snapshot, access count, alert count, data changes, collector health |
| Software | OS, Docker, image digests, app versions, model versions, workflow hashes, config snapshot history |
| Access | User/server access events across Caddy, admin app, OWUI, n8n, FileBrowser, SSO, WireGuard, and SSH |
| Data | Uploads, ingest jobs, queries, downloads, exports, deletes, purges |
| AI activity | Model requests, retrievals, tool calls, SQL guard decisions, model/tool errors |
| Admin actions | User, role, collection, network, retention, credential, and policy changes |
| Network | Suricata alerts and flow records grouped by source, destination, port, protocol, direction, and interface |
| Health | Service lifecycle, backup status, disk pressure, time sync, collector freshness |
| Evidence export | Signed or checksummed report for a time range, including inventory snapshot and event summaries |

Useful filters:

- Time range.
- Source component.
- Event type.
- Actor / user.
- Target object.
- Result: success, failure, denied, warning, error.
- Direction: inbound, outbound, internal.
- Interface.
- Source or destination IP.
- Port and protocol.
- Alert severity.
- Known containedai services, such as Open WebUI, n8n, Qdrant, Postgres, FileBrowser, Caddy, and MCP.

---

## Setup wizard integration

Add a setup step after network mode selection:

```text
[N/5] Compliance Center
    Collect compliance evidence on this server?
    ◉ Yes, collect inventory, access, audit, health, and network logs
      ○ No, configure later

    Access logs:       [x] Caddy  [x] Admin  [x] OWUI  [x] n8n  [x] FileBrowser
    Inventory:         Daily snapshot + snapshot after setup changes
    AI activity:       Metadata only; do not store full prompts/responses
    Retention:         90 days for audit events, 30 days for network flow metadata

    Install Suricata network monitor?
    ◉ Yes
    ○ No

      Primary interface: enp1s0  [detected]
      Extra interfaces:  [ ] docker0  [ ] wg0
      Rule source:       Emerging Threats Open
```

Doctor mode should verify:

| Check | Pass condition |
|---|---|
| Inventory snapshot | Current host, Docker, image digest, app version, model, workflow, and config snapshot exists |
| Caddy access logs | Access log is enabled and recent requests are visible |
| App audit writes | Admin app can append a test audit event and read it back |
| Auth events | Login success/failure events are being recorded for configured auth surfaces |
| Data lifecycle events | Upload/ingest/delete audit hooks are enabled |
| AI metadata events | Model/tool usage metadata hooks are enabled, with transcript retention disabled unless explicitly configured |
| Suricata installed | `suricata --build-info` exits 0 |
| Service running | `systemctl is-active suricata` returns `active` |
| Interface exists | Configured interface appears in `ip -br link` |
| Events flowing | `eve.json` updated within the last 5 minutes after a probe |
| Rules current | `suricata-update list-sources` and last update timestamp are available |
| Collector healthy | Compliance collector can read `eve.json` and write to Postgres |
| Log retention | Logrotate/database retention policy exists and matches the configured policy |
| Disk headroom | Log and database storage have enough free space for the retention period |
| Time sync | NTP/systemd-timesyncd/chrony is active and clock drift is within tolerance |

---

## Operational notes

- Do not log passwords, API keys, session cookies, bearer tokens, private keys, database connection strings, or raw `.env` values.
- Prefer object ids, hashes, counts, and route templates over full prompts, responses, document text, spreadsheet rows, query strings, or packet payloads.
- Treat all compliance logs as sensitive. They can reveal user identities, IP addresses, filenames, business activity, model usage, and internal architecture.
- Record access to the Compliance Center itself, including views, filters, and exports.
- Keep event timestamps in UTC and ensure host time sync is healthy.
- Run Suricata with enough disk headroom. Even metadata-only logs can grow quickly on busy hosts.
- Rotate `/var/log/suricata/*.json` with logrotate and match retention to the compliance policy.
- Treat `eve.json` as sensitive. It can contain IPs, hostnames, URLs for unencrypted HTTP, and user-agent strings.
- Keep rules updated with `suricata-update`, ideally from a systemd timer.
- Expect some false positives after enabling new rules. Compliance Center should let admins mark an alert as reviewed without deleting the original event.
- Combine this with the external security scanner in [security-scan.md](security-scan.md): the scanner verifies what is exposed from outside, while Compliance Center records what the server actually sees over time.

---

## Future enforcement phase

Once passive monitoring is stable, Compliance Center can add optional enforcement:

| Feature | Implementation option |
|---|---|
| Block known bad outbound destinations | nftables set managed by the admin app |
| Alert on new listening ports | Compare Suricata flow events with expected ports from compose config |
| Require WireGuard for admin surfaces | Cross-check with WireGuard deployment mode and Caddy bindings |
| Export to external SIEM | JSON webhook or syslog forwarder |
| Packet capture on demand | Short, bounded `tcpdump` capture started from the admin app |
| Tamper-evident audit chain | Hash each event with the previous event hash and export daily checkpoints |

The enforcement phase should remain opt-in. The default Compliance Center behaviour should observe, report, and preserve evidence without changing live traffic.