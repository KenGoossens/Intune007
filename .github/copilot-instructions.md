# Intune007 — Project Instructions

## Project Overview

Intune007 is an AI-powered Microsoft Intune management platform. It uses a conversational AI agent with 103 tools to manage Intune via the Microsoft Graph API. The codebase is a TypeScript monorepo with three npm workspaces: `shared`, `server`, and `client`.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Client | React 18, Vite, Tailwind CSS, Zustand (with localStorage persist) |
| Server | Express, TypeScript (tsx), Azure OpenAI SDK, better-sqlite3 |
| Shared | TypeScript types, tool-to-panel mappings, panel-to-tools mappings |
| AI | Azure OpenAI (gpt-5.3-chat deployment — does NOT support `temperature` or `max_tokens`, use `max_completion_tokens`) |
| Embedding | text-embedding-ada-002 at cognitiveservices.azure.com endpoint, API version 2023-05-15 |
| Graph API | Primarily beta endpoints, 15 required application permissions (+ optional Application.Read.All for multi-tenant consent checks) |
| Icons | Lucide React icons, gold 007 brand theme |

## Architecture

- **Monorepo**: npm workspaces — `shared/`, `server/`, `client/`
- **Server port**: 3001, **Client port**: 5173
- **Build order**: shared → server → client (`npm -w shared run build` first)
- **Dev command**: `npm run dev` (a `predev` script builds `shared` first, then server + client run concurrently)
- **Server dev**: `tsx src/index.ts` (not `tsx watch` — watch hangs with large node_modules)

## Key Files

| File | Purpose |
|------|---------|
| `server/src/agent/agent.ts` | Agent loop with system prompt, RAG injection, learning context, 10-iteration max, 3-min timeout |
| `server/src/agent/executor.ts` | 103-tool dispatcher with confirmation gate, OData sanitization, audit logging |
| `server/src/agent/tools.ts` | OpenAI function-calling tool definitions (all 103) |
| `server/src/security.ts` | OWASP security: OData sanitization, prompt injection defense, confirmation tokens, audit log, tool policy |
| `server/src/config.ts` | Environment validation (dotenv) |
| `server/src/graph/client.ts` | Returns the Graph client for the active tenant |
| `server/src/graph/tenantManager.ts` | Multi-tenant Graph client factory (secret or certificate auth), tenant switching, admin-consent URL + readiness checks |
| `server/src/routes/tenants.ts` | Tenants API: list, switch, rename, disconnect, admin-consent flow |
| `server/src/remediation/scriptValidator.ts` | PowerShell quality pipeline: AST validation + Pester tests |
| `server/src/remediation/deployer.ts` | Deploys scripts to Intune with validation gate and configurable signing |
| `server/docs/SCRIPT_QUALITY_PIPELINE.md` | Full documentation of the 6-layer script quality pipeline |
| `client/src/App.tsx` | Picks the shell from `settingsStore.uiMode`: Night Ops (default) or classic; sets `<html data-ui>` for the palette |
| `client/src/components/nightops/` | Night Ops shell: grouped sidebar (`nav.ts`), Command Center, Alerts triage, 007 Agent workspace, Device dossier, Ctrl+K palette |
| `client/src/components/ClassicShell.tsx` | Classic layout: nav sidebar, panel routing, settings gear |
| `client/src/lib/panels.tsx` | Panel registry (`PanelId`, `renderPanel`) shared by both shells |
| `server/src/gpoMigration/` | GPO → Settings Catalog: `convert.ts` (pure conversion rules), `gpoFile.ts` (GPMC XML / Backup-GPO zip reader), `service.ts` (Group Policy analytics, create + verify) |
| `client/src/hooks/useAgentStream.ts` | Chat hook — sends messages, receives results, auto-navigates panels, sends disabledTools |
| `client/src/stores/settingsStore.ts` | Per-panel visibility toggles (persisted to localStorage) |
| `client/src/stores/navigationStore.ts` | Cross-panel navigation with context |
| `client/src/components/ScriptApprovalCard.tsx` | User approval UI for script deployment with validation results |
| `shared/src/types.ts` | SSE events, ChatMessage, TOOL_TO_PANEL_TYPE, PANEL_TO_TOOLS mappings |

## Databases (12 SQLite, auto-created, gitignored)

analytics.db, baselines.db, configmgr.db, cve.db, devices.db, docs.db, history.db, learning.db, memory.db, simulations.db, tasks.db, tenants.db

## Scaling Architecture

- **Device Cache** (`server/src/cache/deviceCache.ts`): SQLite-backed device inventory with delta sync
  - `devices.db` stores all managed devices locally
  - Delta queries (`/managedDevices/delta`) fetch only changes — reduces 1,000 API calls to 1-10 per cycle
  - Background sync scheduler runs every 2 minutes
  - `getManagedDevices()` reads from cache (zero API calls) when cache is warm
  - `forceRefreshDevice()` for post-action fresh data
  - OData → SQL translation handles common filter patterns (eq, ne, contains, startsWith)
- **Rate Queue** (`server/src/cache/rateQueue.ts`): Priority-based request scheduling
  - P0 IMMEDIATE: user actions bypass queue
  - P1 AGENT: agent tool calls
  - P2 BACKGROUND: sync, alerts
  - P3 BULK: icon scans, app health
  - Tracks sliding-window rate budget (9K/10min), handles 429 with backoff + jitter
- **Batch API** (`server/src/graph/batch.ts`): `POST /$batch` combines up to 20 requests per call
  - `batchGetDetectedApps()` — detected apps for N devices in N/20 calls
  - `batchGetDevices()` — device details in bulk
  - App Health route uses batch instead of per-device fetch

## Coding Conventions

- All Graph API calls go through `getGraphClient()` from `graph/client.ts`
- OData filters from LLM args MUST pass through `sanitizeODataFilter()` before reaching Graph API
- Destructive tools (wipe, retire, deploy, assign, remove) require server-side confirmation tokens
- Every tool execution is audit-logged to `logs/audit.jsonl`
- RAG doc context and memory context are sanitized via `sanitizeForSystemPrompt()` before injection
- Client-sent history has `role: "system"` stripped server-side
- Tool results map to UI panels via `TOOL_TO_PANEL_TYPE` in shared/types.ts
- Panel toggles in settings disable both nav visibility AND agent tool access via `PANEL_TO_TOOLS`
- Server-side tool policy (`DISABLED_TOOLS` env var) always overrides client settings

## Security Rules

- Never bypass the confirmation gate for destructive tools
- Never pass raw `args.filter` to Graph API — always sanitize
- Never inject unsanitized external content into the system prompt
- All SQLite queries use parameterized statements
- Error messages are sanitized before returning to clients
- PowerShell scripts are validated through a 6-layer quality pipeline before deployment (see `server/docs/SCRIPT_QUALITY_PIPELINE.md`)

## Script Quality Pipeline

PowerShell remediation scripts pass through 6 layers before reaching Intune:
1. **Structured Generation Prompt** — LLM generates scripts with enforced conventions (exit codes, error handling, idempotent)
2. **Security Pattern Scan** — 16 regex patterns block network exfiltration, code injection, persistence (security.ts)
3. **PowerShell AST Validation** — Native parser catches syntax errors (scriptValidator.ts)
4. **Pester v5 Structural Tests** — Auto-generated tests verify exit statements, error handling, size limits (scriptValidator.ts)
5. **User Approval Gate** — Scripts shown in UI with validation results; user must click "Approve & Deploy" (ScriptApprovalCard.tsx)
6. **Script Signing** — Optional: `ENFORCE_SCRIPT_SIGNING=true` env var requires code-signed scripts in Intune (deployer.ts)

## Common Gotchas

- Azure OpenAI gpt-5.3-chat does NOT support `temperature` parameter — omit it
- Use `max_completion_tokens` instead of `max_tokens`
- Graph API `deviceStatuses` is deprecated — use `detectedApps` for app install status
- Graph API `largeIcon` binary is NOT returned in list queries — requires per-app individual GET
- MAA properties (12 specific ones) cause compliance policy deploy failures — must be stripped
- `@odata.type` cannot be in `$select` — it's a system annotation returned automatically
- When adding a new tool: add to `tools.ts`, `executor.ts` switch, `TOOL_TO_PANEL_TYPE` in shared/types.ts, `PANEL_TO_TOOLS`, and `TOOL_PANEL_MAP` in useAgentStream.ts
- When adding a new panel: add its id to `PanelId` + `renderPanel` in `client/src/lib/panels.tsx`, the Night Ops nav in `nightops/nav.ts`, and the classic nav in `ClassicShell.tsx`. Style with the gray scale so both UI modes pick up their palette.
- After changing shared/src/types.ts, rebuild shared: `npm -w shared run build`

## Brand

- Gold theme: brand color `#D4A017`, dark background `#0F172A`
- Serif font (Georgia) for headings, "007" branding
- SparkleOverlay component shows golden particles during agent activity
- Tagline: "Your license to manage."

## GitHub

- Origin: https://github.com/KenGoossens/Intune007
- AlphaV1: https://github.com/KenGoossens/Intune007_AlphaV1
- Push to both: `git push origin main && git push alphav1 main`
