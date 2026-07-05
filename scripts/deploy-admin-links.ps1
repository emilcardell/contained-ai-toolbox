# deploy-admin-links.ps1
# Deploys the three Admin Links primitives to a running OWUI instance:
#   A) Admin banner (admin-only, non-dismissible)
#   B) Quick Links pipe function (role-aware sidebar)
#   C) Data Workspace welcome model card
#
# Requires: $env:OWUI set to your OWUI API key.
# Adjust $owuiBase if OWUI is not on localhost:3001.

param(
    [string]$owuiBase = "http://localhost:3001"
)

$key = $env:OWUI
if (-not $key) { throw "Set `$env:OWUI to your Open WebUI API key before running." }

$h = @{ Authorization = "Bearer $key"; 'Content-Type' = 'application/json' }

# ---------------------------------------------------------------------------
# A) Admin banner
# ---------------------------------------------------------------------------
Write-Host "Setting admin banner..."

# U+1F6E0 🛠 requires a surrogate pair in .NET (char is 16-bit)
$emoji = [char]0xD83D + [char]0xDEE0
$bannerContent = $emoji + ' Admin Tools: [FileBrowser](https://files.example.com) · [n8n](https://n8n.example.com) · [Qdrant](https://qdrant.example.com/dashboard) · [MCP docs](https://mcp.example.com/docs)'
$ts = [int][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
# Build JSON as string and send as UTF8 bytes to preserve emoji correctly
$configBody = "{`"banners`":[{`"id`":`"admin-tools`",`"type`":`"info`",`"title`":`"`",`"content`":`"$bannerContent`",`"dismissible`":false,`"timestamp`":$ts}]}"
$bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($configBody)
try {
    $hBytes = @{ Authorization = "Bearer $key" }
    $resp = Invoke-WebRequest -Method Post "$owuiBase/api/v1/configs/banners" -Headers $hBytes -Body $bodyBytes -ContentType 'application/json' -ErrorAction Stop
    Write-Host "  Banner set ($($resp.StatusCode)). Set Audience to 'Admin' in OWUI Admin > General > Banners."
}
catch {
    Write-Warning "  Banner API call failed: $($_.Exception.Message)"
    Write-Host "  Fallback: go to OWUI Admin > General > Banners and add it manually."
    Write-Host "  Content: $bannerContent"
}

# ---------------------------------------------------------------------------
# B) Quick Links pipe function
# ---------------------------------------------------------------------------
Write-Host "Uploading Quick Links function..."

$functionCode = Get-Content "$PSScriptRoot\..\owui\functions\quick_links.py" -Raw

$functionBody = @{
    id      = "quick_links"
    name    = "🔗 Quick Links"
    content = $functionCode
    meta    = @{
        description = "Role-aware links to all containedai services. Admins also see FileBrowser, n8n, Qdrant, and MCP."
    }
} | ConvertTo-Json -Depth 5 -Compress

try {
    # Try to create; if it already exists, update instead.
    try {
        Invoke-RestMethod -Method Post "$owuiBase/api/v1/functions/create" -Headers $h -Body $functionBody | Out-Null
        Write-Host "  Function created."
    }
    catch {
        Invoke-RestMethod -Method Post "$owuiBase/api/v1/functions/id/quick_links/update" -Headers $h -Body $functionBody | Out-Null
        Write-Host "  Function updated (already existed)."
    }
}
catch {
    Write-Warning "  Function upload failed: $($_.Exception.Message)"
}

# ---------------------------------------------------------------------------
# C) Data Workspace welcome model card
# ---------------------------------------------------------------------------
Write-Host "Creating Data Workspace model card..."

$systemPrompt = @"
You are the Data Workspace assistant for containedai.

When a user opens a new chat, greet them with exactly this markdown (fill in admin section only if they are an admin):

---

Welcome to your data workspace! Here's where everything lives:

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

---

After the greeting, answer questions normally using the available tools.
"@

# Discover the first available base model to attach to the model card
$baseModels = Invoke-RestMethod -Method Get "$owuiBase/api/v1/models/base" -Headers $h
$baseModelId = ($baseModels | Where-Object { $_.id -ne "data-workspace" } | Select-Object -First 1).id
if (-not $baseModelId) { Write-Warning "  No base models found — model card will have no base model set." }

$modelBody = @{
    id            = "data-workspace"
    name          = "📊 Data Workspace"
    base_model_id = $baseModelId
    params        = @{
        system = $systemPrompt
    }
    meta          = @{
        description       = "Start here. Shows all available services and tools."
        profile_image_url = ""
    }
} | ConvertTo-Json -Depth 10 -Compress

try {
    try {
        Invoke-RestMethod -Method Post "$owuiBase/api/v1/models/create" -Headers $h -Body $modelBody | Out-Null
        Write-Host "  Model card created."
    }
    catch {
        Invoke-RestMethod -Method Post "$owuiBase/api/v1/models/model/update" -Headers $h -Body $modelBody | Out-Null
        Write-Host "  Model card updated (already existed)."
    }
}
catch {
    Write-Warning "  Model card creation failed: $($_.Exception.Message)"
}

Write-Host ""
Write-Host "Done. Next steps:"
Write-Host "  1. In OWUI Admin > General > Banners: set the admin-tools banner Audience to 'Admin' if not already scoped."
Write-Host "  2. In OWUI Admin > Functions: enable 'Quick Links' and set it as a global function."
Write-Host "  3. In OWUI Admin > Models: pin 'Data Workspace' to the top of the model picker."
