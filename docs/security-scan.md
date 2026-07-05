# Security Scanner — External Attack-Surface Verification (optional tool)

> **Status: planning.** Not yet implemented. This doc describes the design and the work needed to ship it.

A single command an operator runs from **outside** the deployment to confirm the security posture is actually what the configuration claims. It scans the public DNS name or IP and validates that nothing leaks beyond what the active mode (default / WireGuard / SSO / both) is supposed to expose.

Example usage:

```
containedai scan --target chat.example.com --mode sso
containedai scan --target 203.0.113.42 --mode wireguard
containedai scan --target chat.example.com --mode sso+wireguard --strict
```

Output is a coloured pass/fail report plus an exit code suitable for CI:

```
containedai scan ─────────────────────────────────────────────
 Target:     chat.example.com → 203.0.113.42
 Mode:       sso (Google / Microsoft at the edge)

 [pass] DNS resolves to expected single IPv4
 [pass] TCP 80 open, redirects to 443
 [pass] TCP 443 open, valid Let's Encrypt cert (87 d remaining)
 [pass] TCP 22 filtered (no SSH banner)
 [pass] TCP 5432/6333/5678/8080/9998 closed (Postgres/Qdrant/n8n/OWUI/Tika not exposed)
 [pass] UDP 51820 closed (no WireGuard listener as expected)
 [pass] GET https://chat.example.com/ → 302 to login.microsoftonline.com
 [pass] GET https://chat.example.com/api/version → 302 (no anonymous version leak)
 [pass] WSS upgrade rejected without auth cookie
 [warn] HTTP/3 enabled on UDP 443 — confirm intentional
 [pass] Host-header smuggling: spoofing chat→ returns 421 on direct IP
 [pass] No /.git, /.env, /backup, /actuator, /metrics
 [pass] No internal hostnames (openwebui:8080, qdrant:6333, …) in response bodies
 [pass] HSTS, X-Frame-Options, X-Content-Type-Options present
 [pass] Caddy admin API (2019) not reachable
 [pass] Docker daemon (2375/2376) not reachable

 16 pass · 1 warn · 0 fail
─────────────────────────────────────────────────────────
```

---

## Goals

| Outcome | How |
|---|---|
| Catch misconfigurations before users do | Run after every deploy; gate CI on a clean report |
| Encode "what should be open" per mode | Mode-aware allowlist of expected open ports / endpoints |
| Detect leaks the operator didn't think of | Common-paths bruteforce + response-body grep for internal names |
| Stay vendor-neutral and runnable from anywhere | Pure Python + `cryptography` + `dnspython`; no `nmap` requirement |
| Be safe to run against production | Read-only probes; rate-limited; respects `robots.txt` is **off** (this is the operator's own box) |
| Fit the existing TUI shape | New `containedai scan` subcommand, also callable from Doctor as a deeper check |

### Non-goals (initial release)

- Authenticated fuzzing of the apps (that's a job for ZAP / Burp / Caido — out of scope).
- CVE scanning of container images (Trivy / grype handle this; add as a sibling tool later).
- Continuous monitoring. The script is one-shot; cron / CI invokes it on a schedule if desired.
- Replacing a real pentest. The script catches the obvious; it does not promise full coverage.

---

## Modes

The operator passes `--mode` so the script knows what should be reachable. Each mode has a different expected-open-port set and a different set of endpoint expectations.

| Mode | Public TCP open | Public UDP open | HTTPS behaviour |
|---|---|---|---|
| `default` | 80, 443 | — | Apps respond normally; each app's own login gates access |
| `wireguard` | — | 51820 | All HTTP/S should be **unreachable** from outside the VPN |
| `sso` | 80, 443 | — | All HTTP/S should redirect anonymous users to the IdP |
| `wireguard+sso` | — | 51820 | All HTTP/S should be **unreachable**; SSO is belt-and-braces |
| `auto` | — | — | Probe and infer; print "looks like mode X" and run the checks for that mode |

`auto` is useful for the "did somebody change config and forget to tell me" case.

Optional flags:

- `--ssh-port 22` — declare SSH is intentionally exposed; otherwise SSH being open is a warning.
- `--strict` — warnings become failures (suitable for CI).
- `--ipv6` — also probe AAAA records and v6 addresses if present (default: on if the target has AAAA).
- `--from <ip>` — declare the scanner's own egress IP for log-correlation purposes (no functional effect).
- `--json` — emit machine-readable output.
- `--report markdown` — emit a markdown report suitable for archiving in the runbook.

---

## Check catalogue

Each check has: a name, a category, a severity (`info`, `warn`, `fail`), the modes it applies to, and a one-line remediation hint shown on failure.

### 1. DNS

| Check | Expectation | Severity |
|---|---|---|
| Apex / each known subdomain resolves | Each of `chat.`, `files.`, `n8n.`, `qdrant.`, `mcp.`, `admin.`, `auth.` (where applicable) has an A (and optional AAAA) record | warn if missing |
| All subdomains point to the **same** IP | Catches stray records pointing at old hosts | fail |
| AAAA presence is consistent | Don't have AAAA on `chat.` but not on `n8n.` — split-brain v6 makes leak hunting harder | warn |
| No leftover dev subdomains | Bruteforce a short list: `dev.`, `staging.`, `test.`, `old.`, `backup.`, `internal.`, `vpn.`, `wg.`, `prod.`, `demo.`, `pgadmin.`, `grafana.`, `prometheus.` | warn for any hit |
| CAA records present (optional) | If present, must allow `letsencrypt.org` or whatever issuer Caddy uses | info |
| DNSSEC validation | If the zone is signed, validate the chain | info |

### 2. TCP port surface

Probe a fixed list **per mode**. Anything **open** that's not in the expected set is a fail. Probe by attempting a TCP connect with a 2 s timeout (no full nmap dependency).

Ports the script always probes (and what they would mean):

| Port | Service | Should be reachable from outside? |
|---|---|---|
| 22 | SSH | Operator's call (`--ssh-port` to declare) |
| 80 | HTTP (Caddy) | Yes in default/sso; no in wireguard |
| 443 | HTTPS (Caddy) | Yes in default/sso; no in wireguard |
| 2019 | Caddy admin API | **Never** |
| 2375 / 2376 | Docker daemon | **Never** |
| 3001 | OWUI direct | **Never** (Caddy is the only entry) |
| 5432 | Postgres | **Never** |
| 5678 | n8n direct | **Never** |
| 6333 | Qdrant HTTP | **Never** |
| 6334 | Qdrant gRPC | **Never** |
| 8000 | spreadsheet-mcp direct | **Never** |
| 8080 | OWUI direct (alt) / llama.cpp chat | **Never** unless the operator declares the LLM host is the same machine — should be a separate host |
| 8081 | llama.cpp embed | Same as 8080 |
| 8085 | FileBrowser direct | **Never** |
| 9998 | Tika direct | **Never** |
| 51820 | WireGuard (UDP — separate scan) | Yes in wireguard mode; no otherwise |
| 51821 | wg-easy web UI | **Never** from outside (should only be reachable on docker network) |

The "never" ports are the heart of the scan. `docker-compose.override.yml` in production is the #1 source of accidental exposure — this script catches it instantly.

The script also does a **wide scan** (`--full`) covering 1–10000 + a curated list above 10000 (common high-port services). Default is the curated list; `--full` is for the paranoid.

### 3. UDP

UDP scanning is unreliable (no SYN-ACK to confirm), but two checks are tractable:

| Check | How |
|---|---|
| UDP 51820 reachability matches mode | Send a WireGuard handshake initiation packet with a random pubkey; expect timeout in non-WG modes, expect either timeout (silent drop) or no response (correct — WG only responds to known peers) in WG mode. Either way, no banner leak. |
| UDP 443 (HTTP/3 / QUIC) | Caddy enables h3 by default. If 443 TCP is closed (WG mode), 443 UDP must be too. |
| DNS (UDP 53) | Should not be open externally — containedai's dnsmasq listens only on the WG interface. |

### 4. TLS

Run per detected HTTPS port. Use Python's `ssl` + `cryptography`, no openssl shell-out.

| Check | Expectation |
|---|---|
| Cert chain validates | Trusted root, no expiration, no name mismatch |
| Cert covers exactly the expected SANs | No stray SAN like `*.internal.example.com` leaking the internal naming scheme |
| Cert not expiring soon | ≥ 14 days remaining (warn), ≥ 7 days (fail) |
| TLS ≥ 1.2 enforced | TLS 1.0 / 1.1 must reject |
| No weak ciphers | RC4, 3DES, CBC-mode with TLS 1.0, NULL ciphers — all fail |
| HSTS header present on every vhost | `max-age` ≥ 31536000, `includeSubDomains` recommended |
| OCSP must-staple, if configured | Validate the staple |
| Renegotiation | Secure renegotiation only; client-initiated reneg rejected |

### 5. HTTP behaviour per mode

The script tries each known vhost (`chat.`, `files.`, `n8n.`, `qdrant.`, `mcp.`, `admin.`, `auth.`).

| Mode | Expected response to `GET /` |
|---|---|
| default | 200 from the app, possibly a login page |
| wireguard | Connection refused / timeout (the IP/port isn't open externally at all) |
| sso | 302 to the IdP authorize endpoint |
| wireguard+sso | Same as wireguard — nothing's reachable |

Additional response-level checks (any mode):

- **Default Caddy host fallback** — request `https://<ip>/` with no SNI or an unknown SNI. Caddy should return a generic 421/404, not a real app. If it returns a real app, the operator has a default-vhost misconfiguration.
- **Host-header smuggling** — `curl -H 'Host: chat.example.com' https://<ip>/` and `curl --resolve chat.example.com:443:<wrong-ip> ...`. Each should be either consistent with the policy or rejected.
- **HTTP → HTTPS redirect** — port 80 should 301/308 to 443 for all known hosts.
- **No app-version leak before auth** — request a list of known version endpoints; each must be either gated or 404 in the target mode:
  - OWUI: `/api/version`, `/api/config`, `/openapi.json`
  - n8n: `/healthz`, `/metrics`, `/rest/login`
  - Qdrant: `/`, `/collections`, `/metrics`, `/dashboard`
  - spreadsheet-mcp: `/docs`, `/openapi.json`, `/redoc`
  - FileBrowser: `/api/health`, `/api/settings`
  - Caddy: `/metrics` (if admin endpoint is exposed)
- **Trace / debug methods** — `OPTIONS`, `TRACE`, `PROPFIND`, `PUT`, `DELETE` against `/` — should all be 405 or rejected.
- **Common admin paths** — bruteforce a list across each vhost: `/admin`, `/wp-admin`, `/phpmyadmin`, `/adminer`, `/console`, `/actuator`, `/server-status`, `/server-info`, `/.git/config`, `/.env`, `/backup.zip`, `/dump.sql`, `/database.sql`. Any 200 with content is a failure.
- **Robots.txt and sitemap.xml** — informational; surface their content so the operator sees what's announced publicly.
- **WebSocket without auth** — try `wss://chat.example.com/ws` (or whatever OWUI uses) with no cookie; should reject in SSO mode, fail to connect in WG mode.

### 6. Information disclosure in response bodies

Pull the body of the first 200/302 response on each vhost and grep for:

- Internal hostnames: `openwebui`, `qdrant`, `tika`, `spreadsheet-mcp`, `filebrowser`, `dnsmasq`, `wireguard`, `oauth2-proxy`, `postgres`, `n8n`
- Internal docker ports: `:8080`, `:6333`, `:5678`, `:9998`, `:8000`, `:5432`, `:51820`, `:51821`
- Docker network IPs: `172.16-31.x.x`, `10.13.13.x` (WG subnet)
- Common secret markers: `Bearer eyJ`, `api_key=`, `password=`, `BEGIN PRIVATE KEY`, `client_secret=` (unlikely but cheap to check)
- Stack trace artefacts: `Traceback (most recent call last)`, `at java.lang.`, `Error: ENOENT`
- Versions: `X-Powered-By`, `Server: ` with detailed version strings beyond just "Caddy"

Anything matching is a warning (most are informational, but several are real findings).

### 7. SSO-specific checks

Only run when `--mode` is `sso` or `wireguard+sso`.

| Check | What it confirms |
|---|---|
| Anonymous `GET /` on each protected vhost returns 302 to the IdP | forward_auth is wired up |
| The 302 location contains the expected `tenant=` or `hd=` parameter | Tenant restriction is actually in the request, not bypassed |
| Anonymous `GET /api/...` on each vhost gets the same 302 | API paths aren't accidentally exempted |
| Direct request to `oauth2-proxy:4180` (using docker DNS, only meaningful if scan is run from same network) | Should not be reachable; if `--internal-probe` is passed, this is checked from inside |
| `/oauth2/auth` returns 401 unauthenticated, 202 with valid cookie | Sanity check on the auth subdomain itself |
| `auth.example.com` cert is valid and covers the right SAN | Catches a common Caddy misconfig where `auth.` isn't in the cert |
| `admin.example.com` honours `SSO_BYPASS_LOCAL=false` from external IPs | The bypass must not work from outside |
| Webhook exemptions limited to declared paths | Request `/webhook/nonexistent` on n8n.example.com — should get 404 (exempt and forwarded) but no SSR'd leak; request `/api/anything` — should redirect to IdP, not bypass |

### 8. WireGuard-specific checks

Only run when `--mode` is `wireguard` or `wireguard+sso`.

| Check | What it confirms |
|---|---|
| TCP 80, 443 connection refused / timeout from outside | Caddy is bound to the WG interface, not the public one |
| UDP 51820 responds to a malformed WG init with silence | Correct WG behaviour; no port-scanner banner |
| `wg show` is **not** reachable as a service on any port externally | Sanity |
| DNS records still resolve (this is normal) | Operators sometimes panic; document that DNS resolving while ports are closed is the intended state |
| Optional: with `--peer-config <file>`, bring up WireGuard on the scanner host and re-run all SSO/HTTP checks from inside the tunnel | The "two-pass" mode confirms the stack works for legitimate users and is invisible to illegitimate ones |

### 9. Headers

For every 200 / 302 response across all vhosts:

| Header | Required value |
|---|---|
| `Strict-Transport-Security` | Present with `max-age ≥ 31536000` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` or `SAMEORIGIN`, or a matching `frame-ancestors` CSP |
| `Referrer-Policy` | Any non-empty value |
| `Content-Security-Policy` | Present (warn if absent; CSP is hard, so don't fail) |
| `Permissions-Policy` | Present (info) |
| `Server` | Should be `Caddy` only; no version |
| `X-Powered-By` | Should not be present |

These are configurable in Caddy with the `header` directive. The runbook for SSO / WireGuard should include a `header` snippet to add.

### 10. Operator-environment checks

Cheap to add, often-missed:

| Check | How | Why |
|---|---|---|
| Public IP of target matches scanner's resolved IP | dig from a public resolver (1.1.1.1) and compare to the scanner's connect target | Detects a CDN or proxy in the path that would hide the real origin from a scan |
| Origin IP scan if CDN detected | If `Server: cloudflare` or similar, warn that the real origin needs a direct scan | Operators often think the CDN hides them; it doesn't if the origin IP is guessable |
| Reverse DNS | Look up PTR; warn if it reveals the hosting provider or internal naming | Information disclosure |
| Open ports on the LLM host | If the operator passes `--llm-host <ip>` , probe 8080/8081 from outside — they should NOT be reachable publicly (LLM host should only accept connections from the containedai host) | The LLM host is often a separate machine and forgotten |

### 11. Two-pass mode (highly recommended)

With `--peer-config /path/to/peer.conf`, the script:

1. Runs the full external scan first.
2. Brings up `wg-quick` against the supplied config on the scanner host (or uses `userspace-wg` to avoid needing root).
3. Re-runs the HTTP / SSO subset **from inside the tunnel**.
4. Compares the two reports: the inside report should show the apps working normally, the outside report should show them unreachable.
5. Brings the tunnel down.

This is the only way to fully prove "looks open from inside, looks closed from outside" — which is what the operator actually wants to verify.

---

## Suggested additional checks (asked-for extras)

Things worth including beyond what the user listed:

1. **Subdomain takeover detection.** For every DNS record found, check if it points to a service that returns "no such app" (S3 bucket not found, GitHub Pages 404, Heroku no-app). Common containedai operators won't be affected, but cheap.
2. **CAA / DMARC / SPF for the apex.** Not strictly containedai's problem, but a free finding while the script already has DNS-querying code.
3. **TLS for the IdP callback.** If SSO mode, check `auth.example.com`'s cert separately and confirm it covers the SAN. A surprisingly common breakage.
4. **OIDC discovery document leak.** The IdP issuer URL is public, but check that containedai doesn't expose `OIDC_CLIENT_SECRET` anywhere (grep responses, grep any exposed `.env` path).
5. **Default error pages.** Force a 500 (e.g., POST to an endpoint expecting GET); inspect the body. Caddy's defaults are bland; n8n's leak version info.
6. **Time skew.** Compare server time (from `Date:` header) to local. Skew > 60 s breaks TLS validation on clients and OIDC token validation; users will see strange failures.
7. **`/.well-known/` enumeration.** Probe `/.well-known/openid-configuration`, `/.well-known/security.txt`, `/.well-known/change-password`. Each is informational; `security.txt` is good hygiene to add.
8. **CORS misconfig.** Request `Origin: https://evil.example.com` against `/api/*`; check the response for `Access-Control-Allow-Origin: *` or echoes of the origin. Especially relevant on OWUI's `/api/*`.
9. **Cookie scope sanity.** Inspect any `Set-Cookie` returned by the auth flow. `Domain=.example.com` is correct; `Domain=.com` (overly broad) is a critical fail; missing `Secure` / `HttpOnly` / `SameSite` are warnings.
10. **HTTP method overrides.** Send `X-HTTP-Method-Override: DELETE` headers; some frameworks honour them and bypass per-method auth.
11. **Path normalisation.** Request `//api`, `/api/.`, `/api/%2e%2e/`, `/api;jsessionid=x` — confirm Caddy and the upstream normalise consistently (auth bypass via path is a classic forward_auth hole).
12. **WebSocket origin enforcement.** Open a WSS with a wrong `Origin` header and confirm it's rejected. OWUI's chat stream is a WSS.
13. **n8n webhook hardening.** For each webhook exempted from SSO, check that the operator has set per-webhook authentication (Header Auth or JWT) — heuristic: hit the webhook with random JSON and confirm it's 401, not 200/202.
14. **Caddy admin API by docker-network spoofing.** Some misconfigs leave the admin API on `0.0.0.0:2019`. Already covered by port scan, but also try the `localhost` Host header trick.
15. **IPv6 specifics.** If AAAA is set, repeat every TCP/UDP check against the v6 address. Operators frequently firewall IPv4 and forget v6.
16. **Postgres SSL exposure.** If Postgres ever ends up exposed (it shouldn't), confirm it at least requires SSL and rejects `trust` auth.
17. **Brute-force resistance smoke test.** Send 50 rapid `POST /api/v1/auths/signin` with invalid creds; expect rate-limiting (429) or at least no different latency on the 50th vs the 1st. Pure smoke test.
18. **Outdated images.** Optional integration with `trivy image` or `docker scout` — runs locally on the host (separate mode `containedai scan --images`); not part of the external scan but mentioned in the same runbook.
19. **DNS rebinding.** Confirm dnsmasq's `stop-dns-rebind` setting is on, by querying it for `chat.example.com` from outside (it shouldn't answer to non-WG queries at all — but if accidentally exposed, this catches it).
20. **Email channel leaks.** If the IdP sends invite emails referencing the install (e.g., "Sign in to containedai at chat.example.com"), confirm the operator is happy with that disclosure. Operator-driven check, not automated.

---

## Implementation sketch

### Language and dependencies

- **Python 3.11+**, matching the existing TUI plan.
- Standard library: `socket`, `ssl`, `http.client`, `urllib`, `ipaddress`, `concurrent.futures`.
- Third-party (small, well-known): `dnspython`, `cryptography`, `httpx` (HTTP/2 support, async), `websockets`.
- No `nmap` requirement; pure-Python port probing is fast enough for the curated port list.
- Optional: `pyroute2` for `--peer-config` mode (bring up WG in userspace).

### File layout

Extend the existing `tools/containedai-tui` package from the install/setup/doctor plan:

```
tools/containedai-tui/
  src/containedai_tui/
    cli.py              # add `scan` subcommand
    scan/
      __init__.py
      orchestrator.py   # mode → check list → run → report
      dns.py            # DNS-related checks
      ports.py          # TCP/UDP probing
      tls.py            # cert + cipher checks
      http_probes.py    # vhost behaviour, header checks, common-path bruteforce
      sso_probes.py     # forward_auth, IdP redirect validation
      wg_probes.py      # WG handshake probe, two-pass mode
      report.py         # tty / json / markdown emitters
      checks.yaml       # data-driven check definitions (paths, ports, expected statuses per mode)
```

`checks.yaml` keeps the heuristics editable without touching code. Example:

```yaml
- id: owui-version-leak
  category: http
  modes: [sso, wireguard, wireguard+sso]
  vhost: chat
  request: GET /api/version
  expect:
    status: [302, 401, 404]   # any of these is fine
    body_excludes: ["version", "OpenWebUI"]
  severity: fail
  fix: "Move OWUI behind forward_auth; do not exempt /api/* from SSO."
```

### Output

Default: TTY with colour and a summary line.

`--json`: emit a JSON document with all check results, machine-friendly.

```json
{
  "target": "chat.example.com",
  "resolved_ips": ["203.0.113.42"],
  "mode": "sso",
  "summary": {"pass": 16, "warn": 1, "fail": 0},
  "checks": [
    { "id": "tcp-5432-closed", "status": "pass", "evidence": "connection refused after 2.0s" },
    ...
  ]
}
```

`--report markdown`: emit a markdown report for archiving in `docs/security-scans/` (operator's runbook).

### Exit codes

- `0` — all pass.
- `1` — at least one warn, no fails.
- `2` — at least one fail.
- `3` — scanner couldn't reach the target at all (DNS failure, all probes timeout).

CI gates on `0` for production deploys; `≤ 1` for staging.

### Safety

- Read-only probes only. The script never `POST`s anything that could change state (signin attempts use throwaway credentials, no write endpoints touched).
- Total wall-clock budget of 60 s by default (`--timeout` to override). Each individual check has its own short timeout so a single hang can't stall the whole run.
- Concurrency: capped at 16 in-flight TCP probes by default; `--concurrency N` to override. Doesn't accidentally DoS the target.
- Outbound only from the scanner. No agents on the target side.

### Integration with the existing Doctor TUI

The TUI's Doctor mode (planned in `docs/install-setup-doctor-tui.md`) currently checks *internal* health. Add a new section:

```
[F] External attack-surface scan (requires DNS name / IP and active mode)
```

Selecting it prompts for the target and mode, then runs the same code as `containedai scan` and pretty-prints inline. Useful for the "I just changed config, did I break anything?" loop.

---

## Work items checklist

- [ ] **Subcommand wiring** — add `scan` to `cli.py` with all flags.
- [ ] **DNS module** — apex + subdomain + leftover-dev-name + DNSSEC + CAA.
- [ ] **Port module** — curated TCP list + UDP/51820 WG probe + UDP/443 QUIC probe + UDP/53 probe. Mode-aware allowlist.
- [ ] **TLS module** — chain validation, SAN inspection, version + cipher negotiation, HSTS header.
- [ ] **HTTP module** — per-vhost GET, common-paths bruteforce, body-grep for internal-name leaks, header checks, method probes.
- [ ] **SSO module** — anonymous-302, IdP-param check, exempt-path enumeration, admin-bypass test.
- [ ] **WireGuard module** — WG handshake probe (non-responsive expectation), two-pass mode with `--peer-config`.
- [ ] **Operator-environment module** — origin-IP-vs-CDN, reverse DNS, optional `--llm-host` scan.
- [ ] **Report module** — TTY, JSON, markdown emitters. Sortable by severity.
- [ ] **`checks.yaml`** — data-driven catalogue covering every check above; documented schema.
- [ ] **Two-pass mode** — userspace WireGuard bring-up + re-run, with `--peer-config`.
- [ ] **Doctor integration** — add the `[F] External attack-surface scan` option to the TUI menu.
- [ ] **`docs/security-scan.md` operator runbook** — separate from this design doc. How to read the report, common fixes per finding, list of CI snippets (GitHub Actions, GitLab CI) that gate deploys on the scan.
- [ ] **CI examples** — add `.github/workflows/security-scan.yml` snippet (manual-trigger workflow) calling the scanner against a deployed environment.
- [ ] **README update** — link under Documentation; one sentence under "Going to production".

### Stretch / second pass

- [ ] **Distributed scan** — run the scan from multiple geographic vantage points (via a small set of cloud functions) so DNS or routing tricks are caught.
- [ ] **Diff mode** — `containedai scan --baseline previous.json --target …` shows only what changed since the last scan.
- [ ] **Continuous monitoring** — small cron-able variant that posts a JSON report to a webhook (Slack, Discord, Teams) on regression.
- [ ] **Image / CVE scan** — separate `containedai scan --images` mode wrapping `trivy` / `grype`.
- [ ] **Authenticated checks** — once a valid SSO session can be obtained programmatically, do a second-pass scan logged in, looking for IDOR and over-broad RBAC.
- [ ] **TLS history** — track Caddy's certificate-renewal log and warn if the same cert has been re-issued more than N times in M days (suggests a renewal loop bug).
- [ ] **`security.txt` generator** — emit a recommended `/.well-known/security.txt` for the operator to publish.

---

## Open questions

1. **Where does the scanner run?** From the operator's laptop is fine for ad-hoc; for CI we need a runner that can reach the public endpoint. Document both: "run anywhere with internet egress; do not run from inside the same VPS — the localhost path lies."
2. **How does the script learn the list of subdomains?** Options: (a) operator passes them as args (`--subdomains chat,files,n8n,...`); (b) the script reads `Caddyfile` (only works when scanner is on the same host); (c) reverse-DNS / certificate-transparency lookup of the apex to discover sub-names. Recommend (a) with sensible defaults from the known containedai subdomain list, plus (c) as an enrichment step that flags surprises.
3. **What about apps the operator added themselves?** containedai is extensible. The script should accept `--vhost foo.example.com:upstream_port_class=app` so custom vhosts get the right battery of checks.
4. **False positives in body-grep.** `:8080` could appear in a legitimate response body (a tutorial linking to a third-party). Heuristic: warn (not fail) on body-grep matches; let the operator triage.
5. **Two-pass mode and IP conflicts.** Bringing up WG on the scanner host can clash with existing routes. Document the risk; prefer `--peer-config` only on a clean throwaway VM.
6. **Rate-limited IdPs.** Google/Microsoft might throttle a scanner doing 302-follow checks repeatedly. The script only probes the IdP indirectly (it doesn't follow the redirect) — confirm this stays within IdP terms of service.
7. **Air-gapped / no-DNS deployments.** Some operators use IP-only deployments. The script needs an `--ip` mode where the SAN-validation check is "match `203.0.113.42`" rather than a hostname; not all checks make sense without DNS.
