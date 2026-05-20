# Admin Links

Make every subsystem reachable from OWUI in one click. Admins should never need to remember `IP:port` combinations. Three OWUI primitives cover the three audiences.

> **Status: implemented.** Run `scripts/deploy-admin-links.ps1` against a running stack to deploy the banner, function, and model card in one step.

---

## Friendly subdomains via Caddy

Reverse-proxy all admin services behind human-readable hostnames. Add these routes to the Caddy configuration:

| Subdomain | Backend |
|---|---|
| `chat.example.com` | `openwebui:8080` (already configured) |
| `files.example.com` | `filebrowser:80` |
| `n8n.example.com` | `n8n:5678` |
| `qdrant.example.com` | `qdrant:6333` |
| `mcp.example.com` | `spreadsheet-mcp:8000` |

FileBrowser and n8n are admin-only surfaces — wire them behind admin-only auth at the Caddy level (see Phase 1 of [unified-user-experience.md](unified-user-experience.md)).

---

## A. Admin Banner (admins only)

OWUI Admin → **General → Banners**.

Suggested content:

```
🛠 Admin Tools: [FileBrowser](https://files.example.com) · [n8n](https://n8n.example.com) · [Qdrant](https://qdrant.example.com/dashboard) · [MCP docs](https://mcp.example.com/docs)
```

Settings:
- **Dismissible:** No
- **Target audience:** Admin
- **Background colour:** use the warning/amber slot so it's distinct from user-facing banners
- **Audience:** set to Admin so regular users never see it

Result: admins see the tool strip at the top of every page; regular users never see it.

---

## B. Sidebar Function "Quick Links" (all users, role-aware)

A tiny OWUI Function (Python plugin, ~30 lines) that renders a static link list in the sidebar. It reads `user.role` at render time and shows a different list per role, all from one Function install.

### What each role sees

**All users:**
- Knowledge collections
- Spreadsheet Workspace
- Help / Docs

**Admins** (the above, plus):
- FileBrowser — `https://files.example.com`
- n8n flows — `https://n8n.example.com`
- Qdrant dashboard — `https://qdrant.example.com/dashboard`
- MCP API docs — `https://mcp.example.com/docs`

### Implementation sketch

```python
# OWUI Function: Quick Links
class Filter:
    def inlet(self, body, user):
        return body  # pass-through, this Function only renders UI

class Tools:
    pass

# Valves (configurable by admin without code changes)
class Valves(BaseModel):
    filebrowser_url: str = "https://files.example.com"
    n8n_url: str = "https://n8n.example.com"
    qdrant_url: str = "https://qdrant.example.com/dashboard"
    mcp_url: str = "https://mcp.example.com/docs"
```

Render the links as a markdown list in the Function's sidebar panel. OWUI passes `user` (with `.role`) into the render context.

---

## C. Welcome Model Card (first-time users)

Create a Model in OWUI Admin → **Models → New** called **"📊 Data Workspace"**. Set its System Prompt to:

```markdown
You are the Data Workspace assistant. When the user first opens this chat, greet them with:

Welcome! Here's where everything lives:

📁 **Your data**
- [Knowledge collections](/knowledge) — upload PDFs and chat with them
- [Spreadsheet Workspace](/functions/spreadsheets) — upload Excel files

💬 **Chat**
- This chat — ask questions, the model picks the right tools automatically

🛠 **Admin tools** *(admins only)*
- [FileBrowser](https://files.example.com)
- [n8n flows](https://n8n.example.com)
- [Qdrant dashboard](https://qdrant.example.com/dashboard)
- [MCP API docs](https://mcp.example.com/docs)

After the greeting, answer questions normally using the available tools.
```

Pin this Model to the top of the model picker so it's the default new users land on.

---

## Summary: which mechanism for which audience

| Audience | Mechanism | Where it appears |
|---|---|---|
| All users | Sidebar Function "Quick Links" | Persistent in the sidebar |
| Admins only | Banner | Top of every page for admins |
| First-time users | Welcome Model card | Inside chat on first open |

The three mechanisms are complementary — there is no overlap problem. A user clicking the sidebar link and an admin reading the banner are solving different problems.
