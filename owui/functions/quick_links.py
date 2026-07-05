"""
title: Quick Links
author: containedai
version: 1.0
description: >
  Role-aware sidebar function. Shows links to all containedai services.
  Admins see admin tools; regular users see only the user-facing surfaces.
"""

from pydantic import BaseModel
from typing import Optional


class Valves(BaseModel):
    filebrowser_url: str = "https://files.example.com"
    n8n_url: str = "https://n8n.example.com"
    qdrant_url: str = "https://qdrant.example.com/dashboard"
    mcp_url: str = "https://mcp.example.com/docs"


class Pipe:
    class Valves(BaseModel):
        filebrowser_url: str = "https://files.example.com"
        n8n_url: str = "https://n8n.example.com"
        qdrant_url: str = "https://qdrant.example.com/dashboard"
        mcp_url: str = "https://mcp.example.com/docs"

    def __init__(self):
        self.valves = self.Valves()

    def pipe(self, body: dict, __user__: Optional[dict] = None) -> str:
        role = (__user__ or {}).get("role", "user")

        lines = [
            "## 🔗 Quick Links",
            "",
            "**Your workspace:**",
            "- [Knowledge collections](/knowledge) — upload PDFs and chat with them",
            "- [Spreadsheet Workspace](/functions/spreadsheets) — upload Excel files",
            "",
            "**Chat:** Open a chat and pick a model — tools are wired automatically.",
        ]

        if role == "admin":
            lines += [
                "",
                "**Admin tools:**",
                f"- [FileBrowser]({self.valves.filebrowser_url}) — file manager",
                f"- [n8n flows]({self.valves.n8n_url}) — workflow engine",
                f"- [Qdrant dashboard]({self.valves.qdrant_url}) — vector DB",
                f"- [MCP API docs]({self.valves.mcp_url}) — spreadsheet tool API",
            ]

        return "\n".join(lines)
