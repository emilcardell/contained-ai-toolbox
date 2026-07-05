# SSO — Google / Microsoft Login at the Edge (optional)

> **Status: planning.** Not yet implemented. This doc describes the design and the work needed to ship it.

For operators who want the stack reachable on the public internet, but only to authenticated users from a specific Microsoft Entra tenant, a specific Google Workspace domain, or a static email allowlist. Every request to `chat.example.com`, `files.example.com`, `n8n.example.com`, etc. is gated by Caddy before it ever reaches the upstream service.

This feature is **opt-in**. It is an alternative to the WireGuard overlay in [docs/wireguard.md](wireguard.md):

| Layer | Public ports open | User experience | Best for |
|---|---|---|---|
| Default | 80, 443 | Open WebUI's own login | Trusted networks, internal demos |
| WireGuard overlay | UDP 51820 only | Connect VPN, then use as normal | Strong network-level isolation |
| **SSO overlay (this doc)** | 80, 443 | "Sign in with Google / Microsoft" before reaching any app | Public VPS, identity-based access |

The two overlays can be combined for defence-in-depth (VPN + SSO), but most operators will pick one.

---

## Goals

| Outcome | How |
|---|---|
| Block unauthenticated users at the edge | Caddy `forward_auth` to an oauth2-proxy sidecar |
| Restrict to a Microsoft Entra tenant | oauth2-proxy with tenant-specific OIDC issuer URL |
| Restrict to a Google Workspace domain | oauth2-proxy `--google-hosted-domain=` |
| Restrict to a static email allowlist | oauth2-proxy `--authenticated-emails-file=` |
| One session across all subdomains | Cookie scoped to `.example.com` |
| True SSO into Open WebUI (no second login) | Forward `X-Auth-Request-Email` to OWUI, OWUI trusts the header |
| Operators can manage the allowlist from the admin app | New `Allowlist` page; writes the file oauth2-proxy reads |

### Non-goals (initial release)

- Per-service ACLs (e.g. "users in this group can reach n8n, others can't"). Once SSO passes, every service is reachable; each app's own RBAC takes over.
- Multi-factor enforcement at the proxy. Delegate to the IdP — both Microsoft and Google do MFA much better than we can.
- Service accounts / API tokens. The admin app and n8n already talk over the docker network, never through Caddy, so service-to-service traffic is unaffected.
- Replacing each app's user database. OWUI keeps its accounts; SSO either pre-fills them via trusted-header auth, or the user signs in to OWUI a second time. Either is fine for v1.

---

## Architecture

```
                ┌─────────────────────────────────────────┐
                │  public internet                        │
                └───────────────────┬─────────────────────┘
                                    │ 443
                                    ▼
   ┌────────────────────────────────────────────────────────┐
   │ caddy                                                  │
   │                                                        │
   │ chat.example.com {                                     │
   │   forward_auth oauth2-proxy:4180 {                     │
   │     uri /oauth2/auth                                   │
   │     copy_headers X-Auth-Request-Email,                 │
   │                  X-Auth-Request-Preferred-Username     │
   │   }                                                    │
   │   reverse_proxy openwebui:8080                         │
   │ }                                                      │
   └────────────────┬─────────────────────────────┬─────────┘
                    │ subrequest to /oauth2/auth  │ after pass
                    ▼                             ▼
   ┌──────────────────────────┐       ┌────────────────────────┐
   │ oauth2-proxy             │       │ openwebui              │
   │ (auth.example.com)       │       │ files browser, n8n,    │
   │                          │       │ qdrant, mcp, admin     │
   │  ↕ OIDC dance with       │       └────────────────────────┘
   │  login.microsoftonline   │
   │  /accounts.google.com    │
   └──────────────────────────┘
```

Flow for an unauthenticated request:

1. Browser → `https://chat.example.com/`.
2. Caddy sends a subrequest to `oauth2-proxy:4180/oauth2/auth`.
3. No valid session cookie → oauth2-proxy returns 401.
4. Caddy 302s the user to `https://auth.example.com/oauth2/start?rd=https://chat.example.com/`.
5. oauth2-proxy initiates OIDC with Google/Microsoft; user authenticates; callback to `https://auth.example.com/oauth2/callback`.
6. oauth2-proxy validates the email against tenant/domain/allowlist. If allowed, sets a session cookie on `.example.com`.
7. Redirect back to `https://chat.example.com/`. Caddy's next subrequest now returns 200 with `X-Auth-Request-Email` populated. Caddy proxies to OWUI with that header copied through.
8. OWUI (configured with `WEBUI_AUTH_TRUSTED_EMAIL_HEADER`) either signs the user into an existing account or auto-creates one.

For subsequent requests: cookie present → oauth2-proxy returns 200 immediately → Caddy proxies straight through. The auth check is a single in-cluster HTTP call (~1 ms).

---

## Why oauth2-proxy specifically

Considered:

- **oauth2-proxy** — mature, MIT, supports Google, Microsoft (Entra/Azure AD), generic OIDC, GitHub, GitLab, others. Built specifically for the `forward_auth` pattern. Per-tenant restriction and email allowlists are first-class. **Chosen.**
- **Authelia** — fuller platform with 2FA, password DB, ACLs, session backends. Heavier; overlaps with what the IdP already provides. Right answer if we wanted self-hosted auth without an external IdP, but here the IdP is the whole point.
- **Pomerium** — replaces Caddy with its own reverse proxy. We'd be swapping our entire edge layer; too invasive for an optional overlay.
- **caddy-security plugin** — OIDC inside a custom Caddy build. Avoids the sidecar, but ties us to a less-maintained plugin and forces a custom Caddy image. Marginal value, real cost.
- **Tinyauth** — newer, lighter alternative. Smaller community; revisit in 12 months if oauth2-proxy maintenance falters.

If the WireGuard overlay is also active, oauth2-proxy still works — Caddy binds to `10.13.13.1` and the OIDC dance happens through the VPN. The IdP callback URL still has to be reachable from the *user's browser*, but the user is already on the VPN, so this works.

---

## Components to add

### 1. New compose overlay

`docker-compose.oidc.yml` — included via `docker compose -f docker-compose.yml -f docker-compose.oidc.yml up -d` when the operator opts in.

Adds one service:

```yaml
services:
  oauth2-proxy:
    image: quay.io/oauth2-proxy/oauth2-proxy:v7.6.0   # pin a known-good tag
    container_name: oauth2-proxy
    restart: unless-stopped
    command:
      - --http-address=0.0.0.0:4180
      - --reverse-proxy=true                       # trust X-Forwarded-* from Caddy
      - --cookie-domain=.example.com
      - --cookie-secure=true
      - --cookie-samesite=lax
      - --whitelist-domain=.example.com            # allow redirects back to any subdomain
      - --set-xauthrequest=true                    # surface X-Auth-Request-* headers
      - --pass-access-token=false
      - --skip-provider-button=true                # single IdP, no chooser UI
      - --provider=$OIDC_PROVIDER                  # oidc | google | azure
      - --email-domain=$OIDC_EMAIL_DOMAIN          # "*" to use the file instead
      - --authenticated-emails-file=/etc/oauth2-proxy/emails.txt
    environment:
      - OAUTH2_PROXY_CLIENT_ID=${OIDC_CLIENT_ID}
      - OAUTH2_PROXY_CLIENT_SECRET=${OIDC_CLIENT_SECRET}
      - OAUTH2_PROXY_COOKIE_SECRET=${OIDC_COOKIE_SECRET}
      - OAUTH2_PROXY_OIDC_ISSUER_URL=${OIDC_ISSUER_URL}
      - OAUTH2_PROXY_REDIRECT_URL=https://auth.example.com/oauth2/callback
      # Microsoft-specific:
      - OAUTH2_PROXY_AZURE_TENANT=${OIDC_AZURE_TENANT}
      # Google-specific:
      - OAUTH2_PROXY_GOOGLE_HOSTED_DOMAIN=${OIDC_GOOGLE_HOSTED_DOMAIN}
    volumes:
      - ./oauth2-proxy/emails.txt:/etc/oauth2-proxy/emails.txt:ro
    networks: [containedai]
```

### 2. Modify `Caddyfile`

The overlay swaps in `Caddyfile/Caddyfile.oidc`, which adds:

```caddy
# Auth subdomain — oauth2-proxy serves all /oauth2/* endpoints here.
auth.example.com {
    reverse_proxy oauth2-proxy:4180
}

# Reusable snippet — applied to every protected vhost.
(protected) {
    forward_auth oauth2-proxy:4180 {
        uri /oauth2/auth
        copy_headers X-Auth-Request-Email X-Auth-Request-Preferred-Username X-Auth-Request-User
        @bad status 401 403
        handle_response @bad {
            redir https://auth.example.com/oauth2/start?rd={scheme}://{host}{uri} 302
        }
    }
}

chat.example.com {
    import protected
    reverse_proxy openwebui:8080
}

files.example.com {
    import protected
    reverse_proxy filebrowser:80
}

n8n.example.com {
    import protected
    reverse_proxy n8n:5678
}

qdrant.example.com {
    import protected
    reverse_proxy qdrant:6333
}

mcp.example.com {
    import protected
    reverse_proxy spreadsheet-mcp:8000
}

admin.example.com {
    import protected
    reverse_proxy admin:3000
}
```

Caddy's `forward_auth` matcher requires Caddy 2.5+; the image we already use (`caddy:2`) ships with it.

### 3. Open WebUI — header-trust auth

Add to the `openwebui` service environment, only when the overlay is active:

```
WEBUI_AUTH_TRUSTED_EMAIL_HEADER=X-Auth-Request-Email
WEBUI_AUTH_TRUSTED_NAME_HEADER=X-Auth-Request-Preferred-Username
ENABLE_SIGNUP=false
```

Effect: a user landing on chat.example.com is auto-signed-in to OWUI under their email. If the email doesn't exist as an OWUI account yet, OWUI creates one (default role: regular user). The first user the operator wants as admin is bootstrapped the usual way — sign in once, then `docker exec` to promote them, or use the OWUI admin API.

Disable signup so nobody can self-promote via OWUI's own form: only header-trusted users can get in, and they're already vetted by SSO.

### 4. Admin app — `Allowlist` page

A new page at `admin/src/app/(main)/allowlist/page.tsx` and API routes under `admin/src/app/api/allowlist/`.

UI:

- Show the current contents of `oauth2-proxy/emails.txt` and the configured domain/tenant restriction.
- Add an email: validate format, append to the file.
- Remove an email: confirm, rewrite the file.
- Banner at the top showing whether the IdP is tenant-restricted (`microsoft: tenant abcd-…`) or domain-restricted (`google: example.com`) or wide-open (`*` — the allowlist is the only gate).

Backend routes:

| Route | Method | Action |
|---|---|---|
| `/api/allowlist` | GET | Read `oauth2-proxy/emails.txt`; return as JSON array |
| `/api/allowlist` | POST | Append `{ email }`; rewrite atomically (write to `.tmp`, fsync, rename) |
| `/api/allowlist/[email]` | DELETE | Remove that email; rewrite atomically |
| `/api/allowlist/config` | GET | Read effective `OIDC_*` env values for the banner |

oauth2-proxy reloads `--authenticated-emails-file` on each request (no restart needed), so a deletion takes effect immediately. Existing sessions for removed users persist until the cookie expires — document this and add a "kick" link that calls oauth2-proxy's session revoke if/when that API stabilises (currently not first-class).

Each change writes an entry to the existing `audit` table for traceability.

Auth on these routes is the existing admin login. The admin app must be reachable to allow operators in even if oauth2-proxy is misconfigured — see the "lockout recovery" section below.

### 5. CLI fallback

For "the admin app is broken and we need to fix the allowlist now" cases:

| Script | Purpose |
|---|---|
| `scripts/sso-allow.sh <email>` | Append to `oauth2-proxy/emails.txt` |
| `scripts/sso-revoke.sh <email>` | Remove from the file |
| `scripts/sso-list.sh` | Print the file |
| `scripts/sso-bypass.sh` | Temporarily swap in `Caddyfile.public` and reload Caddy — emergency-only escape hatch when SSO itself is broken |

PowerShell mirrors for Windows hosts. Each script is a thin wrapper around standard file ops + `docker compose exec caddy caddy reload` where relevant.

### 6. Lockout recovery

The biggest risk with edge SSO: if the IdP, oauth2-proxy, or its config is broken, **nobody can reach the admin app to fix it**. Mitigations, in order of preference:

1. **Always keep SSH working.** Document that the operator must have working SSH access to the host before enabling SSO. From SSH they can run `scripts/sso-bypass.sh` to disable the SSO overlay and bring the stack back without it.
2. **Bypass path for the admin app via WireGuard.** If both overlays are active, the admin app on `10.13.13.1` is reachable from VPN-connected peers regardless of SSO state. Document this combination as the "belt and braces" config.
3. **`SSO_BYPASS_LOCAL=true` flag.** When set, the Caddy snippet for `admin.example.com` adds a matcher: requests from `127.0.0.1` or the internal docker network skip `forward_auth`. SSH-tunnelled requests (`ssh -L 8443:localhost:443`) then reach admin without SSO. Off by default; documented as the recommended setting for solo operators.

The TUI's Doctor mode adds: "If SSO is enabled, can the admin app be reached via at least one bypass path? (warn if not)".

### 7. Setup wizard / TUI integration

Extend `docs/install-setup-doctor-tui.md`:

```
[N/5] Edge security
      ◉ None (public, app-level auth only)
      ○ WireGuard private network
      ○ SSO at the edge (Google / Microsoft)
      ○ Both (WireGuard + SSO)

If SSO selected:
  Provider:       ◉ Microsoft Entra  ○ Google Workspace  ○ Generic OIDC
  Tenant ID:      00000000-0000-0000-0000-000000000000     [Microsoft only]
  Hosted domain:  example.com                              [Google only]
  Issuer URL:     https://login.microsoftonline.com/{tenant}/v2.0
  Client ID:      ************
  Client secret:  ************
  Email allowlist source:
                  ◉ Tenant/domain only
                  ○ Static list (file managed in admin app)
                  ○ Both
```

The TUI also prints the **exact redirect URL** the operator needs to register in the IdP (`https://auth.example.com/oauth2/callback`) — copy-pasteable. Wrong redirect URLs are the #1 source of OIDC pain.

Doctor checks added:
- oauth2-proxy reachable on port 4180.
- The configured issuer URL returns a valid OIDC discovery document.
- `auth.example.com` serves a valid TLS cert.
- A test `GET /oauth2/auth` with no cookie returns 401 (not 5xx).
- The first line of the allowlist file resolves correctly (catches stray BOMs or CRLFs).

### 8. `.env` additions

```
# SSO / OIDC (only used when docker-compose.oidc.yml is active)
ENABLE_SSO=false                                # documentary; the overlay file controls activation

# Provider: oidc (Microsoft Entra, generic), google, or azure (legacy)
OIDC_PROVIDER=oidc

# Microsoft Entra
OIDC_AZURE_TENANT=                              # tenant UUID
OIDC_ISSUER_URL=https://login.microsoftonline.com/${OIDC_AZURE_TENANT}/v2.0

# Google Workspace (set instead of the Microsoft block)
# OIDC_PROVIDER=google
# OIDC_GOOGLE_HOSTED_DOMAIN=example.com
# OIDC_ISSUER_URL=https://accounts.google.com

# Common
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OIDC_COOKIE_SECRET=                             # 32 random bytes, base64 (openssl rand -base64 32 | tr -- '+/' '-_')
OIDC_EMAIL_DOMAIN=*                             # "*" → use the allowlist file; or "example.com"

# Bypass for admin recovery (optional)
SSO_BYPASS_LOCAL=false                          # allow loopback / docker-network requests to skip SSO on admin.example.com
```

Mirror in `.env.example`.

### 9. Per-provider setup notes

The operator-facing runbook (separate from this design doc) needs concrete steps for each provider:

**Microsoft Entra (Azure AD):**
1. Entra admin centre → App registrations → New registration.
2. Redirect URI: Web → `https://auth.example.com/oauth2/callback`.
3. Supported account types: "Accounts in this organisational directory only" (single tenant).
4. After creation: copy the **Application (client) ID** and **Directory (tenant) ID**.
5. Certificates & secrets → New client secret → copy the value (shown once).
6. API permissions: `openid`, `profile`, `email` (Microsoft Graph delegated). Grant admin consent.
7. Token configuration → optionally add `email` as an optional claim if the tenant doesn't issue it by default.

**Google Workspace:**
1. Google Cloud Console → APIs & Services → OAuth consent screen → "Internal" (Workspace only) or "External".
2. Credentials → Create OAuth client ID → Web application.
3. Authorised redirect URI: `https://auth.example.com/oauth2/callback`.
4. Copy client ID and secret.
5. For tenant restriction: set `--google-hosted-domain=example.com` so even users who guess the URL can't sign in from gmail.com.

Generic OIDC (Keycloak, Authentik, Okta, Auth0): point `OIDC_ISSUER_URL` at the issuer; everything else is the same.

---

## Webhooks and machine traffic

Some upstream services have endpoints that are normally called by machines, not browsers:

- **n8n webhook URLs** (`/webhook/...`). External services posting to these can't do an interactive OIDC sign-in.
- **MCP tool calls from OWUI**. These happen container-to-container on the docker network, never touching Caddy — fine.
- **OAuth callback for OWUI's own integrations** (if any).

Strategy: add a per-host exemption matcher in the Caddyfile snippet, e.g.

```caddy
n8n.example.com {
    @webhook path /webhook/*
    handle @webhook {
        reverse_proxy n8n:5678
    }
    handle {
        import protected
        reverse_proxy n8n:5678
    }
}
```

Document the exact path prefixes that need exemption per service. n8n's `/webhook/*` and `/webhook-test/*` are the main ones; webhook endpoints have their own per-workflow auth tokens (n8n's webhook node has a Header Auth credential option) and that's what authenticates external callers.

---

## Logout

oauth2-proxy serves `/oauth2/sign_out` which clears the containedai-side session cookie. Two things to document:

1. **Single sign-out is not implemented at the IdP side.** A user who signs out of containedai is still signed in at Google/Microsoft. Hitting the IdP's logout URL (`https://login.microsoftonline.com/{tenant}/oauth2/v2.0/logout?...`) is possible but optional; most operators leave it as "containedai sign-out only".
2. **Open WebUI's own sign-out clears OWUI's session but not the edge SSO cookie.** With header-trust auth, refreshing the page just re-creates the OWUI session from the SSO cookie. Tell users the canonical sign-out URL is `https://auth.example.com/oauth2/sign_out?rd=...`.

A small OWUI Function ("Sign out" link in the sidebar) that points at the full logout URL is a nice-to-have.

---

## Migration story

**Default → SSO:**
1. Register the OAuth app at the IdP, get client_id/secret.
2. Add the `.env` keys and run the TUI's Setup wizard (or hand-edit `.env`).
3. `docker compose -f docker-compose.yml -f docker-compose.oidc.yml up -d`.
4. Verify the Doctor checks pass.
5. Visit `https://chat.example.com` — should redirect to the IdP, then back, then into OWUI with the user pre-signed-in.
6. Disable OWUI signup (`ENABLE_SIGNUP=false`) once the operator's account is set up.

**SSO → default:** stop the overlay, optionally re-enable OWUI signup. No data migration needed.

**Default → WireGuard + SSO (defence in depth):** apply both overlays. WireGuard moves Caddy to `10.13.13.1`; SSO adds the auth gate on top. The IdP callback still works because the user's browser is on the VPN. Document this combo as "maximum security" for sensitive deployments.

---

## Work items checklist

- [ ] **Compose overlay** — `docker-compose.oidc.yml` with the `oauth2-proxy` service and OWUI env additions.
- [ ] **Caddy overlay** — `Caddyfile/Caddyfile.oidc` with the `(protected)` snippet and per-vhost `import`s.
- [ ] **Webhook exemptions** — per-service path matchers for n8n webhook endpoints (and any others identified).
- [ ] **Cookie secret bootstrap** — TUI generates `OIDC_COOKIE_SECRET`; document the manual command for non-TUI users (`openssl rand -base64 32 | tr -- '+/' '-_'`).
- [ ] **Allowlist file** — `oauth2-proxy/emails.txt` empty placeholder + `.gitkeep`; mounted read-only into oauth2-proxy.
- [ ] **Admin app — backend** — four routes under `admin/src/app/api/allowlist/` for CRUD on the file + config read.
- [ ] **Admin app — frontend** — `admin/src/app/(main)/allowlist/page.tsx`: list, add, remove, banner showing IdP restriction.
- [ ] **Admin app — nav** — add "Allowlist" entry to `admin/src/components/Nav.tsx`, gated behind `ENABLE_SSO=true`.
- [ ] **Lockout-bypass matcher** — Caddyfile snippet for `admin.example.com` honouring `SSO_BYPASS_LOCAL=true`.
- [ ] **CLI scripts (bash + PowerShell)** — `scripts/sso-allow.*`, `sso-revoke.*`, `sso-list.*`, `sso-bypass.*`.
- [ ] **TUI integration** — extend `docs/install-setup-doctor-tui.md` setup wizard with "Edge security" step and the IdP-specific follow-ups; add Doctor checks.
- [ ] **`.env.example`** — append all `OIDC_*` and `SSO_BYPASS_LOCAL` keys with inline comments.
- [ ] **`docs/sso.md` operator runbook** — separate from this design doc. Step-by-step for both IdPs, screenshots of the registration screens, troubleshooting (wrong redirect URL, missing claims, expired secret, `state` mismatch behind a load balancer).
- [ ] **README update** — add a "SSO" link under Documentation; one sentence under "Going to production" pointing at the two edge-security options.
- [ ] **OWUI trusted-header docs** — note in `docs/sso.md` that OWUI's `WEBUI_AUTH_TRUSTED_EMAIL_HEADER` skips its login form; the operator must guard the headers properly (only set them when oauth2-proxy succeeded — Caddy's `copy_headers` already does this, but be explicit).
- [ ] **Combine-with-WireGuard test plan** — manual run-through of the dual overlay, captured as a runbook section.

### Stretch / second pass

- [ ] **Group-based access** — read `groups` claim from the IdP, restrict by group ID (e.g. only `containedai-users` group from Entra). oauth2-proxy supports this via `--allowed-group=`.
- [ ] **Per-service ACLs** — different forward_auth matchers per vhost (e.g. n8n only for the `containedai-admins` group). Currently the design is binary: pass SSO, reach everything.
- [ ] **Session revocation API** — admin app "kick this user out now" button. Needs a Redis or in-memory store oauth2-proxy can check against; currently not first-class in oauth2-proxy.
- [ ] **OWUI SSO via OWUI's own OIDC** — instead of trusted-header auth, configure OWUI to be its own OIDC RP against the same IdP. More moving parts; only worth it if trusted-header proves fragile.
- [ ] **Audit log integration with the IdP.** Stream sign-in events to Entra/Workspace audit logs.

---

## Open questions

1. **Multiple Microsoft tenants.** Some operators want to allow users from tenant A *and* tenant B. oauth2-proxy with `--provider=oidc` and a common multitenant issuer (`https://login.microsoftonline.com/common/v2.0`) is possible, but loses tenant restriction. The clean answer is "use the allowlist file as the gate, keep the issuer multi-tenant"; confirm the security trade-off is acceptable before documenting.
2. **Service Workers / WebSockets.** Open WebUI uses WebSockets for streaming. Confirm Caddy's `forward_auth` + WebSocket interaction works (it should — the upgrade happens after auth) but test it explicitly.
3. **Logout completeness.** Should the containedai sign-out URL also propagate to OWUI? OWUI exposes `/auth/signout` but the user's session is already gone client-side after the cookie clear; revisit if users report stale state.
4. **Refresh token handling.** Cookie expiry vs. IdP token expiry. Default cookie lifetime in oauth2-proxy is 168 h; sessions silently re-authenticate when the IdP still has a valid SSO session. Document expected behaviour so users don't think they're "permanently signed in".
5. **GDPR / data residency.** Documenting that user emails reach a third party (Google/Microsoft) is obvious, but operators in EU regulated industries may need a DPA. Out of scope, but call it out in the runbook.
6. **Bot user-agents for synthetic monitoring.** External uptime monitors can't do OIDC. Pattern: expose a `/health` path on a separate unprotected vhost (`health.example.com`) that checks each backend's health endpoint server-side. Less convenient but the right answer.
