# Intune007 — License to Manage!

**AI-powered Microsoft Intune management platform** with a conversational agent, 103 tools, 26 interactive UI panels in two interfaces (the new **Night Ops** UI and the classic layout), GPO to Settings Catalog migration, ConfigMgr co-management, a Delivery Optimization simulator, RAG-powered documentation search, 24/7 CVE vulnerability monitoring, OWASP-hardened security with destructive action confirmation gates, and full Microsoft Graph API integration.

---

## Table of Contents

- [Screenshots](#screenshots)
- [Overview](#overview)
- [Architecture](#architecture)
- [Features](#features)
- [Prerequisites](#prerequisites)
- [Azure Setup](#azure-setup)
- [Installation](#installation)
- [Configuration](#configuration)
- [Running](#running)
- [Project Structure](#project-structure)
- [Agent Tools Reference](#agent-tools-reference)
- [API Endpoints](#api-endpoints)
- [Security](#security)
  - [Destructive Action Confirmation Gate](#destructive-action-confirmation-gate)
  - [Structured Audit Log](#structured-audit-log)
  - [Server-Side Tool Policy](#server-side-tool-policy)
  - [Per-Panel Settings](#per-panel-settings)
- [Self-Improving Agent](#self-improving-agent)
- [RAG Documentation Engine](#rag-documentation-engine)
- [Cross-Panel Interactivity](#cross-panel-interactivity)
- [Multi-Tenant Setup](#multi-tenant-setup)
- [App Icon Sources](#app-icon-sources)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Screenshots

*The screenshots use mock data: a fictional 248-device Contoso fleet.*

![Command Center: fleet readiness, KPI tiles, compliance trend and the priority queue](screenshots/command-center.png)

<table>
  <tr>
    <td width="50%"><img src="screenshots/agent-workspace.png" alt="007 Agent answering which devices are non-compliant and why"><br><b>007 Agent</b>: ask questions in plain language and get answers built from live Graph data</td>
    <td width="50%"><img src="screenshots/device-dossier.png" alt="Device dossier with health ring, security checks, hardware, timeline and apps"><br><b>Device dossier</b>: security, hardware, apps, policies and history on one page</td>
  </tr>
  <tr>
    <td><img src="screenshots/alerts-triage.png" alt="Alerts triage with a critical alert selected and its affected devices"><br><b>Alerts triage</b>: affected items, CSV export, and one click to investigate or draft a fix</td>
    <td><img src="screenshots/remediation.png" alt="Generated BitLocker remediation script with the quality validation pipeline passed"><br><b>Remediation</b>: generated scripts go through security, syntax and Pester checks before you approve them</td>
  </tr>
  <tr>
    <td><img src="screenshots/security-posture.png" alt="Security posture with compliance, encryption and stale device breakdown"><br><b>Security Posture</b>: compliance, encryption and stale devices with trends</td>
    <td><img src="screenshots/cve-monitor.png" alt="CVE Monitor listing exploited and critical CVEs with affected device counts"><br><b>CVE Monitor</b>: NVD and CISA KEV vulnerabilities matched to your fleet</td>
  </tr>
  <tr>
    <td><img src="screenshots/app-health.png" alt="App deployment health with deployment rates per app"><br><b>App Health</b>: deployment rates with real app icons</td>
    <td><img src="screenshots/do-simulator.png" alt="Delivery Optimization simulator results with bandwidth model and per-site recommendations"><br><b>DO Simulator</b>: model WAN savings and Connected Cache placement before rollout</td>
  </tr>
  <tr>
    <td colspan="2"><img src="screenshots/command-palette.png" alt="Ctrl+K command palette open over the Command Center" width="50%"><br><b>Ctrl+K</b>: jump to any page, or send a question to 007</td>
  </tr>
</table>

---

## Overview

Intune007 is a full-stack application that connects to Microsoft Intune via the Microsoft Graph API. IT administrators interact through either a **conversational AI agent** (right-docked chat panel) or **26 dedicated dashboard panels**, all fully interactive and interconnected. Two interfaces are available: **Night Ops** (the default: grouped sidebar, Command Center home page, Ctrl+K command palette) and the **classic** layout, switchable under Settings → Appearance. The agent is powered by comprehensive Intune domain knowledge and RAG-based documentation search from learn.microsoft.com.

**Key stats:**
- 103 agent tools (device management, compliance, apps, security, Autopilot, remediation, CVE monitoring, ASR policies, ConfigMgr co-management and site operations, Delivery Optimization simulation, multi-tenant switching, GPO to Settings Catalog migration)
- 26 UI panels with cross-panel navigation, drill-down, and auto-execution, plus the Night Ops Command Center and 007 Agent workspace
- 32 API routes
- 12 SQLite databases (analytics, baselines, configmgr, cve, devices, docs, history, learning, memory, simulations, tasks, tenants)
- 177 TypeScript source files
- ConfigMgr co-management: hybrid device visibility, collections, deployments, client actions, CMPivot
- Delivery Optimization simulator: model bandwidth/peer-caching impact before rolling out content policies
- AI chat follow-up suggestions: contextual next-question chips after each agent response
- 24/7 CVE vulnerability monitoring with AI auto-remediation and admin approval workflow
- RAG engine indexing 45+ Microsoft Learn documentation pages
- OWASP-hardened security (rate limiting, input validation, OData injection prevention, prompt injection defense, destructive action confirmation gate, structured audit logging)
- Server-side tool policy enforcement and 3-minute agent timeout
- Configurable per-panel settings with tool-level enforcement
- Golden sparkle particle effects during all agentic operations

---

## Architecture

```
┌──────────────┐     ┌─────────────────────────────────────────────────┐     ┌───────────────────┐
│   Browser    │────▶│              Server (Express + tsx)             │────▶│  Microsoft Graph  │
│  React 18    │     │                                                 │     │  API (beta)       │
│  Vite        │     │  ┌──────────┐  ┌───────────┐  ┌─────────────┐  │     └───────────────────┘
│  Tailwind    │◀────│  │  Agent   │  │  Alert    │  │   Task      │  │
│  Zustand     │     │  │  Loop    │  │ Scheduler │  │  Scheduler  │  │     ┌───────────────────┐
│              │     │  └────┬─────┘  └───────────┘  └─────────────┘  │────▶│  Azure OpenAI     │
│  26 Panels   │     │       │                                         │     └───────────────────┘
│  + Agent Chat│     │  ┌────▼─────┐  ┌───────────┐  ┌─────────────┐  │
│              │     │  │103 Tools │  │  SQLite   │  │  Learning   │  │     ┌───────────────────┐
│              │     │  └──────────┘  │  (12 DBs) │  │  Engine     │  │     │  SQLite (local)   │
└──────────────┘     └─────────────────┴───────────┴──┴─────────────┴──┘     │  12 DBs: analytics,│
                                                                             │  baselines,       │
    Azure Function (optional)                                                │  configmgr, cve,  │
    ┌──────────────────────────┐                                             │  devices, docs,   │
    │ Autopilot Hash Ingestion │                                             │  history, learning,│
    │ POST /api/autopilot/     │                                             │  memory,          │
    │ ingest                   │                                             │  simulations,     │
    └──────────────────────────┘                                             │  tasks, tenants   │
                                                                             └───────────────────┘
```

| Layer | Stack |
|---|---|
| **Client** | React 18, Vite, Tailwind CSS, Zustand (with localStorage persistence) |
| **Server** | Express, TypeScript (tsx watch), Azure OpenAI SDK, better-sqlite3 |
| **Shared** | TypeScript types, tool title mappings (npm workspace) |
| **AI** | Azure OpenAI (`gpt-5.3-chat`, or GPT-4o+), function calling with 103 tools |
| **Data** | Microsoft Graph API (beta), ConfigMgr AdminService, 12 SQLite databases (auto-created) |
| **Security** | Helmet, express-rate-limit, OData sanitization, prompt injection defense, PowerShell script scanning, destructive action confirmation gate, structured audit logging, server-side tool policy |
| **RAG** | Documentation search: 45+ learn.microsoft.com pages indexed with Azure OpenAI embeddings |
| **UX** | Gold 007 branding, golden sparkle particle effects during agent operations |
| **Optional** | Azure Functions for Autopilot hardware hash ingestion from bare-metal devices |

---

## Features

### Night Ops Interface (default)

Night Ops is the default UI. You can switch back to the classic layout under **Settings → Appearance → New interface (Night Ops)**. Every panel works in both modes. Night Ops applies its own palette and typography, and adds these:

| Feature | Description |
|---|---|
| **Grouped sidebar** | Pages grouped by task: Overview, Devices, Policy, Security, Insights, Operations. Groups collapse, and per-panel visibility settings still apply. |
| **Command Center** | Home page. A briefing built from the top open alert, a fleet readiness score (compliance, encryption, sync freshness), KPI tiles with sparklines, a 7/30/90-day compliance trend, a priority queue, platform mix, scheduled tasks, and CVE exposure. |
| **Alerts triage** | Severity-filtered alert list with a detail pane: affected items, CSV export, acknowledge/dismiss, **Ask 007 to investigate**, and **Draft a remediation**. |
| **007 Agent workspace** | Full-page chat with tenant context, recent results, and suggested questions. |
| **Device dossier** | Replaces the Device Card. Find-as-you-type by device name, serial number, or user, served from the device cache with no Graph calls. Recently viewed devices are listed. The header shows a health ring that averages only the signals Graph returned. Includes device actions (Restart asks for confirmation) and sections that load independently and show their own errors: security checklist, hardware and storage, enrollment, apps, compliance, configuration profiles, timeline, network and identity. |
| **Ctrl+K command palette** | Jump to any page, or send a question to 007. |
| **Ctrl+J agent side panel** | A resizable 007 side panel on any page. It opens automatically when a drill link sends 007 a query. |

The panel tables below use the classic layout's grouping.

### Core

| Panel | Description |
|---|---|
| **Alerts** | 8 automated health checks: non-compliant devices, policy conflicts, stale devices, failed app installs, CA policy issues, new enrollments, high-risk devices, update compliance. Configurable intervals. |
| **Data** | Query results from the agent render as interactive data cards. Device names → Device Card, policies → Policy view, UPNs → user device lookup, compliance states → Security Posture. Each card individually dismissible. |
| **Device Card** | Rich 50+ field device card with action bar (Sync, Restart, Troubleshoot, Timeline, Prepare Autopilot), drill-down into apps/profiles/compliance, hardware/network/security/enrollment sections. |
| **Query Builder** | Natural language → OData filter translation. Auto-executes when navigated to with a query. |
| **Report Generator** | AI-generated comprehensive reports from 15+ data sources with executive summary, risk assessment, and recommendations. |

### Operations

| Panel | Description |
|---|---|
| **Policies** | Policy Analyzer with health score (0-100), clickable severity filtering (Critical/Warning/Info/Good), affected items drill-down, action buttons (Remediate, Build Policy, Troubleshoot, View Posture). Stats link to their respective panels. |
| **Policy Builder** | Describe a policy in plain English → AI generates valid Intune policy JSON with 8 security benchmark overlays (CIS L1/L2, NIST, ISO 27001, HIPAA, Essential Eight, Zero Trust, STIG). Deploy to Intune with one click. |
| **Policy Diff** | Compare two policy configurations side-by-side. |
| **Policy Migration** | Move Group Policy Objects into **Settings Catalog** policies, using Intune's Group Policy analytics mapping as the source of truth. Choose GPOs already in Group Policy analytics, or upload GPMC XML reports (`Get-GPOReport`, including `-All` files) or zipped `Backup-GPO` folders. Each setting is classed as **Ready**, **Needs a choice** (the admin picks the Intune option, sometimes with a suggestion), **Conflict** (GPOs disagree), **Can't migrate exactly**, or **Not in Intune** (including firewall rules and AppLocker, which belong in Endpoint security). Review with filters and CSV export. The policy is created **unassigned**, then read back and checked value by value against the GPO. |
| **Remediation** | AI-generated PowerShell Proactive Remediation scripts (detection + remediation). Quick templates for common fixes. Deploy to Intune directly. Scripts scanned for 16 dangerous patterns before deployment. **Existing scripts: expand to view code, inline editing with live save back to Intune, delete from Intune with confirmation.** |
| **Troubleshooter** | 7-step automated diagnostic with SSE streaming: resolve device → compliance → config profiles → app installs → group membership → sync status → AI root cause analysis. Auto-executes when navigated to with a device name. |
| **Logs** | Intune audit logs, Azure AD sign-in logs, directory audit logs with filtering and export. |

### Insights

| Panel | Description |
|---|---|
| **Insights** | AI-generated environment summary and recommendations. |
| **Risk Scores** | Fleet-wide device risk scoring (0-100) based on compliance, sync age, encryption, OS version, config conflicts. |
| **Compliance Forecast** | Predict compliance impact of new policy requirements before deploying. |
| **Security Posture** | Overall security score with compliance rate, encryption rate, stale device rate. Trend charts, device breakdowns with clickable device names, Troubleshoot and Timeline links per device. |
| **App Health** | App deployment health with real app icons from Intune, detection rates, per-device version tracking. Inline actions: delete app (assignments removed first), find/refresh icon (7-source search with SSE progress + PNG conversion + upload to Intune), filter by All/Detected/Not Detected. **Scan for missing icons, bulk rename apps, wrong icon feedback with custom URL upload.** |
| **Autopilot Readiness** | Check readiness by serial number, auto-remediate (group tag, profile assignment), full onboarding pipeline (hash import → processing → group tag → group membership → profile verification). Three collection methods: Azure Function for bare-metal, Proactive Remediation for enrolled devices, CSV import. |
| **Config Baselines** | Snapshot current configuration state, compare against baselines, detect drift. |
| **Device Timeline** | Full lifecycle timeline: enrollment, compliance changes, config assignments, sync events. Auto-executes when navigated to with a device name. |
| **Tasks** | Recurring scheduled agent queries (hourly, daily, weekly). |
| **Analytics** | Persistent (SQLite-backed) request analytics: token usage, costs, response times, tool usage breakdown, error rates. Survives server restarts. |
| **CVE Monitor** | 24/7 vulnerability monitoring: fetches CVEs from NVD (NIST) + CISA Known Exploited Vulnerabilities, matches against tenant OS versions and apps, scores relevance (0-100), AI-generates remediation suggestions. **Full auto-remediation with admin approval**: Prepare Auto-Fix → review action → select target group → Approve & Execute → policy/script/update created and assigned via Graph API. Wrong icon feedback with custom URL upload. |
| **ConfigMgr Co-management** | Connect a Configuration Manager site (via AdminService) alongside Intune. Hybrid device visibility, collections, deployments, application list, remote client actions, and CMPivot queries — all from the same agent/UI. Connection wizard with test-before-save. |
| **Delivery Optimization Simulator** | Model bandwidth savings and peer-caching behavior for a content-distribution policy before deploying it — per-site/tenant profile, prefill from tenant data, CSV site import, saved simulation runs. |

### AI Agent

| Capability | Details |
|---|---|
| **103 Function-calling tools** | Full Intune management: devices, apps, policies, groups, security, Autopilot, remediation, reporting, GPO migration, ConfigMgr co-management, Delivery Optimization simulation |
| **RAG documentation search** | 45+ learn.microsoft.com pages indexed with embeddings, relevant docs injected into agent context per query |
| **Deep Intune expertise** | 120+ lines of domain knowledge covering 15 areas: licensing, enrollment, compliance, Autopilot, Conditional Access, troubleshooting, Graph API, error codes |
| **Auto-panel navigation** | When agent calls a tool with a visual panel (timeline, troubleshooter, device card, etc.), the UI auto-navigates to show both text AND visual output |
| **Self-improving** | Learning engine with few-shot exemplars, tool chain pattern learning, correction memory, user feedback (👍/👎) |
| **Tool name confidentiality** | Agent describes capabilities in plain language, never exposes internal function names to users |
| **Safety guardrails** | Destructive actions enforce a two-step server-side confirmation gate (time-limited tokens); PowerShell scripts scanned before deployment; all OData filters sanitized; input validation on all tool arguments; 3-minute agent timeout; structured audit logging |
| **Cross-panel navigation** | Clicking data elements triggers panel switches with auto-execution |
| **App management** | Search/fix/refresh app icons (7 sources with PNG conversion via sharp), remove apps (assignments cleared first), bulk rename apps (find-and-replace across all app names), scan for missing icons |
| **Sync-then-reboot** | Restart command sends a sync first so the device picks up the reboot immediately |
| **Follow-up suggestions** | After each agent response, contextual next-question chips are suggested so admins can drill deeper without typing |
| **GPO export attachments** | Attach GPO exports (XML or zipped `Backup-GPO`) in the chat with the paperclip, and ask 007 to analyze or migrate them. Creating the policy goes through the confirmation gate. Suggested options are used only when you explicitly accept them. |
| **Multi-tenant** | Connect additional tenants through admin consent from the sidebar tenant switcher. Ask about a tenant by name ("devices in Contoso") and the agent switches to it automatically. See [Multi-Tenant Setup](#multi-tenant-setup). |

---

## Prerequisites

| Requirement | Version |
|---|---|
| Node.js | 18.x+ (tested on v24.9.0) |
| npm | 9.x+ |
| Azure Subscription | For Azure OpenAI + Entra ID |
| Azure OpenAI | GPT-4o or newer deployment (this instance runs `gpt-5.3-chat`) |

---

## Azure Setup

### 1. Azure OpenAI Resource

1. Create an Azure OpenAI resource in the Azure portal
2. In **Azure AI Foundry**, open the resource and deploy a chat model (e.g. `gpt-4o` or a newer GPT model). When you deploy it, you give the deployment a **name**.
3. Note the **endpoint**, **API key**, and **deployment name**. All three must come from the same resource.

> **Deployment name ≠ model name.** The app calls the model by the deployment's name, as shown in the **Name** column under **Deployments**. If you named the deployment `my-chat`, set `AZURE_OPENAI_DEPLOYMENT=my-chat`, not the model name. Don't copy a deployment name from someone else's setup unless your resource has a deployment with that exact name.

### 2. App Registration (Entra ID)

1. Go to **Azure Portal → Microsoft Entra ID → App registrations → New registration**
2. Name: `Intune007`
3. Supported account types: **Single tenant** if you'll only manage one tenant. Choose **Multiple organizations (multi-tenant)** if you want to connect other tenants from the UI later (see [Multi-Tenant Setup](#multi-tenant-setup)).
4. Create a **client secret** (Certificates & secrets → New client secret), or upload a **certificate** (preferred for production)

### 3. API Permissions

Add these **Application** permissions and grant admin consent:

| Permission | Type | For |
|---|---|---|
| `DeviceManagementManagedDevices.ReadWrite.All` | Application | Device queries, actions (sync, restart, lock), diagnostic logs |
| `DeviceManagementManagedDevices.PrivilegedOperations.All` | Application | Destructive actions: retire, wipe |
| `DeviceManagementConfiguration.ReadWrite.All` | Application | Compliance policies, config profiles, Settings Catalog (ASR, GPO migration), Group Policy analytics, Proactive Remediations, update rings |
| `DeviceManagementApps.ReadWrite.All` | Application | Mobile apps, app icons, assignments, install status |
| `DeviceManagementServiceConfig.ReadWrite.All` | Application | Autopilot devices, profiles, hardware hash import, enrollment |
| `DeviceManagementRBAC.Read.All` | Application | Role-based access control |
| `Device.Read.All` | Application | Azure AD device objects (Autopilot group assignment) |
| `Group.ReadWrite.All` | Application | Create groups, list groups |
| `GroupMember.ReadWrite.All` | Application | Add/remove group members |
| `AuditLog.Read.All` | Application | Sign-in logs, directory audit logs |
| `SecurityEvents.Read.All` | Application | Microsoft Defender security alerts |
| `BitlockerKey.Read.All` | Application | BitLocker recovery key values |
| `BitlockerKey.ReadBasic.All` | Application | BitLocker recovery key metadata |
| `Policy.Read.All` | Application | Conditional Access policies (read) |
| `Policy.ReadWrite.ConditionalAccess` | Application | Conditional Access policy updates |
| `Application.Read.All` | Application | *Optional.* Lets the server check its own app registration before a multi-tenant connect (multi-tenant audience, redirect URI). Without it, those checks are skipped. |

> **Important:** After adding permissions, click **"Grant admin consent for [your tenant]"** — permissions won't work without admin consent.

---

## Installation

```bash
git clone https://github.com/KenGoossens/Intune007.git
cd Intune007
npm install
npm run build
```

`npm install` installs all three workspaces (client, server, shared) via npm workspaces. `npm run build` then builds them in dependency order (shared → server → client).

> **Important:** The `shared` package's output (`shared/dist/`) is not committed to git, so it must be built before the client can start. `npm run dev` does this automatically through a `predev` script. If you start the client another way, such as `npx vite` directly, build `shared` first. Otherwise you'll get *"Failed to resolve entry for package `@intune-agent/shared`"*.

To build the workspaces one at a time instead:

```bash
npm -w shared run build
npm -w server run build
npm -w client run build
```

If you run the server or client individually, rebuild `shared` after pulling changes that touch `shared/src/`. `npm run dev` rebuilds it on every start.

---

## Configuration

Copy the template and fill in your values:

```bash
cp server/.env.example server/.env
```

`server/.env` supports these variables:

```env
# Azure OpenAI
AZURE_OPENAI_API_KEY=your-api-key
AZURE_OPENAI_ENDPOINT=https://your-resource.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=gpt-4o   # your deployment's Name (Foundry → Deployments), not the model name
AZURE_OPENAI_API_VERSION=2024-10-01-preview

# Azure AD / Microsoft Graph (primary tenant)
AZURE_TENANT_ID=your-tenant-id
AZURE_CLIENT_ID=your-client-id
# Authenticate with EITHER a client secret OR a certificate (certificate wins if both are set)
AZURE_CLIENT_SECRET=your-client-secret
# AZURE_CLIENT_CERT_PATH=./certs/intune007.pem   # .pem or .pfx containing the private key
# AZURE_CLIENT_CERT_PASSWORD=

# Optional
CORS_ORIGIN=http://localhost:5173
PORT=3001
# Public base URL used to build the admin-consent redirect URI for multi-tenant connect
# APP_BASE_URL=http://localhost:3001

# RAG Documentation (optional — enables doc search)
AZURE_OPENAI_EMBEDDING_DEPLOYMENT=text-embedding-ada-002
AZURE_OPENAI_EMBEDDING_ENDPOINT=https://your-resource.cognitiveservices.azure.com
AZURE_OPENAI_EMBEDDING_API_KEY=your-embedding-key
AZURE_OPENAI_EMBEDDING_API_VERSION=2023-05-15

# Optional: Server-side tool policy (disable dangerous tools)
DISABLED_TOOLS=wipe_device,retire_device

# Optional: Remediation script deployment
# ENFORCE_SCRIPT_SIGNING=false    # true = Intune only runs scripts signed by a trusted publisher
# SKIP_SCRIPT_VALIDATION=false    # true = skip the AST + Pester validation pipeline (not recommended)

# Optional: reverse proxy IP to trust for X-Forwarded-For (rate limiting behind nginx etc.)
# TRUSTED_PROXY_IP=

# Optional: ConfigMgr AdminService. The ConfigMgr site tools stay inactive unless the URL is set.
# You can also set up the connection in the UI (Config Manager panel → connection wizard).
# CONFIGMGR_ADMINSERVICE_URL=https://smsprovider.contoso.com/AdminService
# CONFIGMGR_AUTH_MODE=azuread              # azuread (CMG + Entra, default) | bearer | none
# CONFIGMGR_ADMINSERVICE_RESOURCE=         # azuread: App ID URI of the CMG server app
# CONFIGMGR_TENANT_ID=                     # azuread: defaults to AZURE_TENANT_ID
# CONFIGMGR_CLIENT_ID=                     # azuread: defaults to AZURE_CLIENT_ID
# CONFIGMGR_CLIENT_SECRET=                 # azuread: defaults to AZURE_CLIENT_SECRET
# CONFIGMGR_BEARER_TOKEN=                  # bearer: static token (testing)
# CONFIGMGR_ALLOW_INSECURE_TLS=false       # allow self-signed certs on the SMS Provider
```

Connected tenants are stored in `tenants.db` and managed from the UI. See [Multi-Tenant Setup](#multi-tenant-setup).

---

## Running

```bash
# Builds the shared package, then starts both server and client
npm run dev
```

Quick start from a fresh clone:

```bash
npm install
npm run build
npm run dev
```

Or individually:

```bash
# Once, and after changes to shared/src/
npm -w shared run build

# Terminal 1: Start the server
cd server && npx tsx src/index.ts

# Terminal 2: Start the client
cd client && npx vite
```

- **Server**: http://localhost:3001
- **Client**: http://localhost:5173

---

## Project Structure

```
Intune007/
├── package.json                    # Root workspace config
├── README.md
├── azure-functions/                # Optional: Autopilot hash ingestion
│   └── src/functions/ingestHardwareHash.ts
├── client/                         # React frontend
│   └── src/
│       ├── App.tsx                 # Picks the shell (Night Ops or classic) from Settings
│       ├── components/             # 49 UI components (29 panels)
│       │   ├── nightops/           # Night Ops shell: sidebar, Command Center, Alerts triage,
│       │   │                       #   007 Agent workspace, Device dossier, Ctrl+K palette
│       │   ├── ClassicShell.tsx    # Classic layout: left nav + panels + right-docked agent
│       │   ├── ChatPanel.tsx       # AI agent chat with thumbs up/down feedback + GPO attachments
│       │   ├── DataPanel.tsx       # Interactive query result cards
│       │   ├── DeviceCardPanel.tsx # Rich device card with action bar (classic)
│       │   ├── GpoMigrationPanel.tsx # GPO → Settings Catalog: choose/upload, review, create, verify
│       │   ├── DrillLinks.tsx      # 8 reusable cross-panel navigation links
│       │   ├── SettingsPanel.tsx   # Appearance (UI mode) + per-panel toggle settings
│       │   ├── GenericTable.tsx    # Smart table: auto-detects clickable data types
│       │   ├── TenantSwitcher.tsx  # Connect, rename, switch, and disconnect tenants
│       │   └── ...more panels and components
│       ├── hooks/useAgentStream.ts
│       ├── lib/
│       │   ├── panels.tsx          # Panel registry shared by both shells
│       │   ├── deviceActions.ts    # Shared device action hook (Sync, Restart, Troubleshoot, ...)
│       │   └── followUpSuggestions.ts # Contextual next-question chips after agent replies
│       └── stores/                 # Zustand state (chatStore, navigationStore, configMgrStore, doSimulatorStore, ...)
├── server/                         # Express backend
│   └── src/
│       ├── index.ts                # Entry (helmet, rate limiting, CORS, routes)
│       ├── security.ts             # OWASP security: sanitization, validation, scanning, confirmation gate, audit log
│       ├── agent/
│       │   ├── agent.ts            # Agent loop with tool name confidentiality, 3-min timeout
│       │   ├── executor.ts         # 103-tool dispatcher with confirmation gate + audit logging
│       │   ├── tools.ts            # Tool definitions
│       │   ├── memory.ts           # Persistent agent memory (SQLite)
│       │   └── learningEngine.ts   # Self-improving learning loop (SQLite)
│       ├── graph/                  # 19 Microsoft Graph API modules (incl. tenantManager.ts)
│       │   ├── appIcons.ts         # Icon search (7 sources) + sharp PNG conversion
│       │   ├── appManagement.ts    # Remove, rename, bulk rename apps
│       │   └── ...17 more modules
│       ├── autopilot/              # Onboarding, remediation, hash collection
│       ├── configmgr/              # ConfigMgr AdminService client, co-management, connection store
│       ├── doSimulator/            # Delivery Optimization simulation engine, tenant analyzer, profile builder
│       ├── gpoMigration/           # GPO → Settings Catalog: conversion engine, GPO file reader, Graph service
│       ├── tenants/                # Connected-tenant store (tenants.db)
│       ├── routes/                 # 32 Express API routes
│       └── ...engines (analytics, alerts, forecast, baselines, troubleshooter, etc.)
└── shared/                         # Shared TypeScript types + tool title maps
```

---

## Agent Tools Reference (103 tools)

### Devices (6)
Managed devices, device details, device card (50+ fields), device timeline, threat summary, risk scores

### Device Actions (6)
Sync (forces check-in), restart (sync-then-reboot), lock, reset passcode, retire, wipe

### Applications (11)
Mobile apps, install status, detected apps, managed app states, app health, scan for missing icons, fix/refresh icon (7-source search + PNG conversion), fix all missing icons, remove app (assignments first), rename app, bulk rename apps

### Compliance (6)
Compliance policies, create policy, assign policy, compliance status, compliance trend, compliance forecast

### Configuration (5)
Device configurations, configuration states, manage config baselines, policies assigned to a device, policies assigned to a group

### Conditional Access (2)
View CA policies, update CA policies

### Autopilot (8)
Autopilot devices, profiles, readiness check, onboard device, collection script, deploy hash collector, process collected hashes, ingest CSV

### Security (4)
Security alerts, BitLocker keys, security posture, create Attack Surface Reduction (ASR) policy (Settings Catalog)

### Groups (4)
List groups, group members, create group, add member

### Logs (3)
Audit logs, sign-in logs, directory audit logs

### Remediation (4)
Generate remediation script, deploy script, list scripts, analyze policies

### Updates (2)
Update rings, update compliance

### Memory & Learning (4)
Save note, recall notes, learning stats, record learning

### Tasks (3)
Create task, list tasks, manage task

### Multi-Tenant (2)
List tenants, switch tenant

### Reporting (2)
Generate report, run troubleshooter

### CVE Monitoring (4)
Get CVE status, get CVE list (filtered), scan for new CVEs, update CVE status (reviewed/remediated/dismissed)

### ConfigMgr Co-management (15)
Co-management summary, co-managed (hybrid) devices, co-management eligibility, connection status, client health, ConfigMgr device card, collections, collection members, deployments, deployment status, applications, application detail, remote client actions, CMPivot queries, install the ConfigMgr client

### ConfigMgr Site Operations (4)
Device count, collection membership for one or more devices, add a device to a collection as a direct membership rule, prestage a computer by MAC address for OS Deployment. The two write operations require a confirmation token.

### Delivery Optimization Simulator (5)
Create simulation, list saved simulations, analyze a simulation, analyze the current tenant for DO readiness, generate an Intune DO profile from a run

### GPO Migration (3)
List GPOs in Group Policy analytics, analyze a GPO migration (per-setting plan), migrate GPOs to an unassigned Settings Catalog policy (requires a confirmation token)

---

## API Endpoints (32 routes)

| Method | Path | Description |
|---|---|---|
| POST | `/api/chat` | Send message to AI agent (rate limited: 20/min) |
| GET | `/api/alerts` | Active alerts |
| POST | `/api/alerts/refresh` | Force alert refresh |
| GET | `/api/analytics` | Analytics summary (SQLite-backed) |
| GET | `/api/app-health` | App deployment health with icons |
| POST | `/api/app-health/fix-icon` | SSE streaming icon search + upload |
| DELETE | `/api/app-health/:appId` | Remove app from Intune |
| POST | `/api/autopilot-readiness/check` | Autopilot readiness check |
| POST | `/api/autopilot-readiness/onboard` | Full onboarding pipeline |
| POST | `/api/autopilot-readiness/deploy-collector` | Deploy hash collector |
| POST | `/api/autopilot-readiness/ingest-csv` | CSV bulk import |
| GET | `/api/baselines` | Configuration baselines |
| GET | `/api/device-card/:deviceId` | Rich device card |
| GET | `/api/device-card/find?q=` | Find-as-you-type device search from the local device cache (no Graph calls) |
| POST | `/api/device-timeline` | Device lifecycle timeline |
| POST | `/api/forecast` | Compliance forecast |
| GET | `/api/insights` | AI insights |
| POST | `/api/learning/feedback` | Thumbs up/down feedback |
| GET | `/api/learning/stats` | Learning statistics |
| GET | `/api/logs` | Audit logs |
| POST | `/api/policy-builder/generate` | Generate policy from description |
| POST | `/api/policy-builder/deploy` | Deploy generated policy |
| GET | `/api/policy-analyzer` | Policy health analysis |
| POST | `/api/query-builder` | Natural language → OData |
| POST | `/api/remediation/generate` | Generate remediation scripts |
| GET | `/api/risk-scores` | Fleet risk scores |
| GET | `/api/security-posture` | Security posture dashboard |
| POST | `/api/troubleshooter/diagnose` | SSE streaming diagnostics |
| GET | `/api/docs/status` | RAG documentation index status |
| POST | `/api/docs/index` | Trigger doc indexing (SSE progress) |
| POST | `/api/docs/search` | Search indexed documentation |
| DELETE | `/api/remediation/scripts/:id` | Delete remediation script from Intune |
| PATCH | `/api/remediation/scripts/:id` | Update remediation script content |
| GET | `/api/cve/stats` | CVE monitoring statistics |
| GET | `/api/cve` | List tracked CVEs (filterable) |
| POST | `/api/cve/scan` | Trigger manual CVE scan |
| PATCH | `/api/cve/:cveId/status` | Update CVE status |
| POST | `/api/cve/:cveId/prepare` | Generate auto-remediation action |
| POST | `/api/cve/actions/:id/approve` | Approve & execute remediation |
| POST | `/api/cve/actions/:id/reject` | Reject remediation action |
| GET | `/api/cve/actions` | List remediation actions |
| POST | `/api/app-health/upload-icon-url` | Upload icon from custom URL |
| GET | `/api/configmgr/summary` | ConfigMgr site summary |
| GET | `/api/configmgr/devices` | Hybrid (ConfigMgr) device list |
| GET | `/api/configmgr/eligible` | Co-management eligibility |
| GET | `/api/configmgr/health` | AdminService connection health |
| GET/POST/DELETE | `/api/configmgr/connection` | Manage ConfigMgr connection |
| POST | `/api/configmgr/connection/test` | Test ConfigMgr connection before saving |
| GET | `/api/configmgr/collections` | ConfigMgr collections |
| GET | `/api/configmgr/deployments` | ConfigMgr deployments |
| GET | `/api/configmgr/applications` | ConfigMgr applications |
| POST | `/api/configmgr/client-action` | Trigger remote client action |
| POST | `/api/configmgr/cmpivot` | Run a CMPivot query |
| GET | `/api/configmgr/collections/:collectionId/members` | Members of a ConfigMgr collection |
| GET | `/api/configmgr/deployments/:assignmentId/status` | Deployment status |
| GET | `/api/configmgr/applications/:ciId` | Application detail |
| GET | `/api/configmgr/devices/:deviceName` | ConfigMgr device card |
| GET | `/api/configmgr/devices/:deviceName/collections` | Collections a device belongs to |
| GET | `/api/configmgr/adminservice-status` | AdminService connector state |
| GET/POST | `/api/configmgr/demo-mode` | Read or toggle simulated ConfigMgr site data |
| GET | `/api/tenants` | List connected tenants |
| GET/POST | `/api/tenants/active` | Get or switch the active tenant |
| POST | `/api/tenants` | Register a tenant that has already consented (recovery path) |
| PATCH | `/api/tenants/:tenantId` | Set or clear a tenant's friendly name |
| DELETE | `/api/tenants/:tenantId` | Disconnect a tenant |
| GET | `/api/tenants/consent-url` | Build the admin-consent URL (checks app registration readiness first) |
| GET | `/api/tenants/consent-callback` | Admin-consent redirect target |
| POST | `/api/do-simulator/run` | Run a Delivery Optimization simulation |
| GET | `/api/do-simulator` | List saved simulation runs |
| GET/DELETE | `/api/do-simulator/:id` | Fetch or delete a simulation run |
| POST | `/api/do-simulator/prefill` | Prefill simulator inputs from tenant data |
| POST | `/api/do-simulator/:id/profiles` | Generate DO profile for a run |
| POST | `/api/do-simulator/csv/sites` | Import sites from CSV |
| GET | `/api/gpo-migration/reports` | GPOs in Intune Group Policy analytics |
| POST | `/api/gpo-migration/plan` | Plan a GPO → Settings Catalog migration (per-setting status) |
| POST | `/api/gpo-migration/create` | Create the unassigned Settings Catalog policy and verify it by read-back |
| POST | `/api/gpo-migration/import` | Upload GPO exports (XML or zipped `Backup-GPO`, 21 MB limit) into Group Policy analytics |

---

## Security

### Security Headers & Middleware

| Protection | Implementation |
|---|---|
| **Security Headers** | Helmet (CSP, X-Frame-Options, HSTS, X-Content-Type-Options) |
| **Rate Limiting** | 60 req/min API, 20 req/min chat |
| **Input Validation** | Message max 10K chars, history max 50 messages |
| **OData Injection** | `sanitizeODataFilter()` on all Graph API filter strings; blocks `$expand`, `$batch`, `@odata.bind`, script injection |
| **Prompt Injection** | `sanitizeForSystemPrompt()` strips injection patterns from memory, learning context, AND RAG documentation |
| **History Role Filtering** | Client-sent `role: "system"` messages stripped server-side — prevents injected system prompts |
| **Tool Validation** | UUID format, serial number, UPN, string length checks |
| **PowerShell Scanning** | 16 dangerous patterns blocked before deployment |
| **Error Sanitization** | Paths, tokens, connection strings stripped from responses |
| **SQL Injection** | All SQLite queries use parameterized statements |

### Destructive Action Confirmation Gate

16 destructive tools are protected by a **server-side two-step confirmation flow**:

- **Devices:** `wipe_device`, `retire_device`
- **Policies:** `create_compliance_policy`, `create_asr_policy`, `assign_policy`, `update_conditional_access_policy`, `migrate_gpo_to_settings_catalog`
- **Scripts and apps:** `deploy_remediation_script`, `deploy_hash_collector`, `remove_app`, `bulk_rename_apps`
- **ConfigMgr:** `trigger_configmgr_client_action`, `run_cmpivot_query`, `add_configmgr_collection_member`, `import_configmgr_machine_entry`, `install_configmgr_client`

The flow works like this:

1. **Step 1:** Agent calls the tool → server generates a cryptographic confirmation token (valid 5 minutes, single-use)
2. **Step 2:** Agent must call the tool again with the `confirmationToken` parameter → server validates and executes

This cannot be bypassed by LLM jailbreaking — enforcement is entirely server-side.

### Structured Audit Log

Every tool execution is logged to `logs/audit.jsonl` with:
- Timestamp, tool name, arguments
- Destructive flag, confirmation status
- Result (success/error/blocked), duration

### Server-Side Tool Policy

Tools can be permanently disabled via the `DISABLED_TOOLS` environment variable:

```env
DISABLED_TOOLS=wipe_device,retire_device
```

Server policy overrides client settings — disabled tools cannot be re-enabled by clients.

### Per-Panel Settings

The Settings panel has an **Appearance** switch (Night Ops or classic) and per-panel toggles. When a panel is disabled:
- It is hidden from the navigation sidebar
- Its associated tools are blocked from the AI agent (the model literally cannot see or call them)
- Preferences persist in localStorage across sessions

---

## Self-Improving Agent

The Learning Engine (`server/src/agent/learningEngine.ts`) makes the agent smarter over time:

| Mechanism | How it works |
|---|---|
| **Interaction logging** | Every query → tool chain → response stored in `learning.db` |
| **Feedback** | 👍/👎 buttons on every agent response |
| **Few-shot exemplars** | Thumbs-up interactions become system prompt examples (max 30) |
| **Tool chain patterns** | Tracks best tool sequences per intent category |
| **Corrections** | Records lessons from mistakes — injected as "avoid" patterns |
| **Intent detection** | 12-category keyword classifier for pattern matching |

---

## Cross-Panel Interactivity

Every data element is clickable and connected:

| Data Element | Click Action |
|---|---|
| Device name | → Device Card |
| User UPN | → Query Builder (find devices) |
| Compliance state | → Security Posture |
| Policy name | → Agent searches for the policy |
| App name | → App Health |
| Group name | → Query Builder (group members) |
| Troubleshoot | → Troubleshooter (auto-executes) |
| Timeline | → Timeline (auto-loads) |

---

## RAG Documentation Engine

The agent has access to official Microsoft Intune documentation via a Retrieval-Augmented Generation pipeline:

| Step | What happens |
|---|---|
| **Index** | 45+ pages from learn.microsoft.com scraped, HTML stripped, chunked into ~500-token sections |
| **Embed** | Each chunk embedded via Azure OpenAI (`text-embedding-ada-002`) → stored in `docs.db` |
| **Search** | Per user query: embed the question → cosine similarity search → top 3 most relevant chunks |
| **Inject** | Relevant doc sections injected into the agent's system prompt as context |
| **Cache** | Index cached for 7 days, subsequent queries use cached embeddings (fast) |

**Coverage:** Intune fundamentals, licensing, enrollment (Windows/iOS/Android), device management, compliance policies, configuration profiles, Settings Catalog, endpoint security, Autopilot (all modes), app management (Win32/MAM), Conditional Access, Proactive Remediations, Windows Update, troubleshooting, Graph API.

**Setup:** Add `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` to `.env`. Falls back to keyword search if embedding model unavailable.

---

## Multi-Tenant Setup

Intune007 can manage **multiple Intune tenants** from a single instance. It uses **one multi-tenant app registration** in your primary tenant. Each additional tenant is connected by having its admin grant consent to that app. You don't need a separate app registration or secret per tenant.

### Step 1: Make the App Registration Multi-Tenant

In your primary tenant's app registration (see [Azure Setup](#azure-setup)):

1. **Authentication → Supported account types:** choose **Accounts in any organizational directory (Multiple organizations)**
2. **Authentication → Add a platform → Web:** add the redirect URI `{APP_BASE_URL}/api/tenants/consent-callback`
   - Dev: `http://localhost:3001/api/tenants/consent-callback`
   - Prod: set `APP_BASE_URL` in `server/.env` to your public HTTPS URL and register that URL instead
3. **API permissions:** add the permissions from the [API Permissions](#3-api-permissions) table. These are the permissions each connected tenant's admin will consent to.

The primary tenant itself comes from `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` plus a secret or certificate in `server/.env`. It's added to the tenant list automatically on first run.

### Step 2: Connect a Tenant

1. In the left sidebar, open the **tenant switcher** (under the Intune007 logo) and choose **Connect tenant…**
2. Optionally enter the target **tenant ID or domain** (e.g. `contoso.onmicrosoft.com`) and a **friendly name**. Leave the tenant blank to pick it at sign-in.
3. A popup opens the Entra admin-consent page. A **Global Admin of the target tenant** signs in and grants consent.
4. The popup closes and the tenant appears in the list, stored in `tenants.db`

Before opening the popup, the server checks that the app registration is multi-tenant and that the redirect URI is registered. If either is missing, it tells you what to fix. This check needs the optional `Application.Read.All` permission.

If the popup closes without reporting back (redirect blocked, window closed early, server restarted) and you entered a tenant ID or domain, the app confirms consent directly with that tenant's directory and registers it. No second consent is needed.

### Step 3: Use Multi-Tenant

**Via the UI:** use the tenant switcher to switch, rename (friendly name), or disconnect tenants.

**Via the agent:**
- *"List my tenants"* shows all connected tenants and marks the active one
- *"How many devices in Contoso?"*: the agent switches to the named tenant (by friendly name, directory name, or ID) and runs the query

**How it works:**
- All Graph API calls use the **active tenant**. The selection persists across restarts.
- Switching is instant (no restart). Each tenant's Graph client is cached after first use.
- The device cache is per tenant. Switching to a tenant for the first time warms its cache in the background.
- All tools, panels, and features work with whichever tenant is active.

> **Upgrading from the `AZURE_TENANTS` env var:** tenants listed in the legacy `AZURE_TENANTS` JSON are imported into `tenants.db` on first launch. After that, manage them in the UI. Per-tenant `clientId`/`clientSecret` values are no longer used. Every tenant authenticates through the shared multi-tenant app.

### Security Notes

- Every tenant uses the same app credentials (secret or certificate). Prefer a **certificate** (`AZURE_CLIENT_CERT_PATH`) in production.
- The consent flow uses a single-use CSRF state token that expires after 10 minutes
- `server/.env` and `tenants.db` are gitignored
- Consider Azure Key Vault for production secrets instead of environment variables
- Grant only the permissions you need. Every connected tenant consents to the same set.

---

## App Icon Sources

The icon search engine checks **8 sources** in order for each app:

| Priority | Source | Quality | Coverage |
|---|---|---|---|
| 1 | **theSVG.org** | ★★★★★ | 5,600+ brand SVGs via jsDelivr CDN |
| 2 | Google Favicon (128px) | ★★★★ | Most websites |
| 3 | Clearbit Logo | ★★★★ | Company logos |
| 4 | DuckDuckGo Icons | ★★★ | General purpose |
| 5 | Direct favicon.ico | ★★ | Any website with favicon |
| 6 | Direct favicon (www) | ★★ | www-prefixed domains |
| 7 | icon.horse | ★★★ | Aggregator fallback |
| 8 | Google Favicon (64px) | ★★ | Last resort |

All icons are auto-converted to **128×128 PNG** via sharp before uploading to Intune. Wrong icon? Use the 👎 button to provide a custom URL.

---

## Troubleshooting

| Issue | Solution |
|---|---|
| `Failed to resolve entry for package "@intune-agent/shared"` | The shared package hasn't been built. Run `npm -w shared run build` (or `npm run build`), then restart `npm run dev` |
| `404 The API deployment for this resource does not exist` (DeploymentNotFound) | The resource in `AZURE_OPENAI_ENDPOINT` has no deployment named `AZURE_OPENAI_DEPLOYMENT`. Open that resource in Azure AI Foundry → **Deployments**, deploy a chat model if the list is empty, and copy its exact **Name** into `.env`. A new deployment can take a few minutes to become available. Restart the server afterwards |
| `401 Access denied due to invalid subscription key or wrong API endpoint` | `AZURE_OPENAI_API_KEY` and `AZURE_OPENAI_ENDPOINT` come from different resources. Copy both from the same resource (**Keys and Endpoint**) |
| Changes to `server/.env` have no effect | Restart `npm run dev`, and make sure the old server has stopped (port 3001 is free). Variables already set in your shell or system environment take precedence over `.env`, so remove any `AZURE_*` ones you set there |
| `tsx watch` hangs on startup | Large `node_modules` causes file watcher stall — use `tsx` without `watch` instead |
| `temperature` not supported | Some models (gpt-5.3-chat) don't support it — remove from config |
| `max_tokens` error | Use `max_completion_tokens` instead |
| App install status returns 0 | `deviceStatuses` is deprecated — uses `detectedApps` |
| Graph API 403 errors | Add all required permissions AND grant admin consent |
| Battery showing wrong % | Stale snapshot from last check-in — hidden when charge cycles = 0 |
| Icon upload "invalid format" | Icons are auto-converted to PNG via sharp — check sharp installation |
| Device restart not working | `rebootNow` is queued — the sync-then-reboot pattern forces immediate check-in |
| GPO upload fails on the Policy Migration page | Uploading into Group Policy analytics uses calls Microsoft doesn't clearly document. If it fails, import the GPO export into Group Policy analytics in the Intune admin center. It then shows up in the tool. |
| Want the old layout back | Settings → Appearance → turn off **New interface (Night Ops)** |

---

## License

**PolyForm Noncommercial License 1.0.0** — see [LICENSE.md](LICENSE.md).

You may use, modify, and share Intune007 for **noncommercial purposes only**:
personal use, research, education, and noncommercial organizations such as
charities, schools, and government bodies.

**Commercial use requires a separate commercial license.** If you want to use
Intune007 in a business, as part of a paid product, or to deliver paid services,
contact the copyright holder to arrange licensing.

Copyright © 2026 Ken Goossens. All rights reserved.

---

Built with ❤️ by **Intune007** — *License to Manage!*
