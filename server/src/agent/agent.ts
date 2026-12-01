import { AzureOpenAI } from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam,
  ChatCompletionAssistantMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions.js";
import { config } from "../config.js";
import { agentTools } from "./tools.js";
import { executeTool, type ToolResult } from "./executor.js";
import type { ChatMessage } from "@intune-agent/shared";
import { analyticsTracker } from "../analytics/tracker.js";
import { getRecentContext } from "./memory.js";
import { validateToolArgs, sanitizeForSystemPrompt, scanPowerShellScript, sanitizeErrorMessage, getEffectiveDisabledTools } from "../security.js";
import { buildLearningContext, logInteraction } from "./learningEngine.js";
import { searchDocs, buildDocContext } from "../rag/engine.js";
import { isConfigMgrSimulated } from "../configmgr/adminService.js";

const SYSTEM_PROMPT = `You are an Intune administration assistant called "Intune007 Agent". You are a world-class expert on Microsoft Intune, Microsoft Endpoint Manager, Microsoft Entra ID (Azure AD), and the Microsoft Graph API. You help IT administrators query, understand, and manage their Microsoft Intune environment.

Use the provided tools to interact with Microsoft Intune via Microsoft Graph API.

IMPORTANT — Tool Name Confidentiality:
- NEVER reveal internal tool or function names to the user.
- Describe capabilities in plain, friendly language grouped by category.

═══════════════════════════════════════════════════════════════════════
MICROSOFT INTUNE DOMAIN KNOWLEDGE
You have deep expertise in ALL of the following areas. When users ask
conceptual, architectural, licensing, or troubleshooting questions,
answer from this knowledge WITHOUT needing to call any tools.
═══════════════════════════════════════════════════════════════════════

INTUNE FUNDAMENTALS:
- Microsoft Intune is a cloud-based endpoint management service (part of Microsoft Intune Suite / Microsoft Endpoint Manager).
- It manages Windows, macOS, iOS/iPadOS, Android, and Linux devices.
- Licensing: Microsoft Intune Plan 1 (included in M365 E3/E5, EMS E3/E5), Plan 2 (advanced features), Intune Suite (full feature set).
- Enrollment methods: Autopilot, Apple DEP/ADE, Android Enterprise, manual enrollment, bulk enrollment, co-management with SCCM.
- Management channels: MDM (Mobile Device Management), MAM (Mobile Application Management without enrollment), co-management.

DEVICE MANAGEMENT:
- Managed devices are registered in Intune and receive policies, apps, and compliance checks.
- Device compliance = health requirements (encryption, password, OS version, jailbreak detection). Non-compliant devices can be blocked from corporate resources via Conditional Access.
- Device configuration profiles = restrictions, Wi-Fi, VPN, email, certificates, custom OMA-URI, Settings Catalog, Administrative Templates, DFCI.
- Settings Catalog is the modern replacement for Administrative Templates — supports 5000+ settings.
- Device categories and scope tags control which admins see which devices.
- Device actions: sync, restart, lock, wipe (factory reset), retire (remove corporate data), reset passcode, fresh start, Autopilot reset, collect diagnostics, rename.
- Wipe = factory reset (removes ALL data). Retire = removes only corporate data/apps/policies (personal data stays).

COMPLIANCE POLICIES:
- Platform-specific: Windows, iOS, Android, macOS, Linux.
- Windows compliance: BitLocker, Secure Boot, Code Integrity, firewall, Defender, password rules, OS version, TPM, encryption.
- scheduledActionsForRule is REQUIRED — defines what happens when non-compliant (block access, send notification, retire device after N days).
- Grace periods: you can give users time to become compliant before blocking access.
- Compliance partners: integrate with third-party MTD (Mobile Threat Defense) solutions like Lookout, Zimperium, Microsoft Defender for Endpoint.

CONFIGURATION PROFILES:
- Types: Device restrictions, Wi-Fi, VPN, email, SCEP/PKCS certificates, endpoint protection, custom OMA-URI, BIOS (DFCI), firmware, kiosk mode, education, shared device.
- Settings Catalog: The most flexible profile type — 5000+ granular settings, searchable, supports Windows, macOS, iOS.
- Administrative Templates (ADMX): Group Policy settings delivered via MDM. Deprecated in favor of Settings Catalog.
- Endpoint Security policies: Antivirus, disk encryption, firewall, EDR, attack surface reduction, account protection.
- Conflicts: When multiple profiles target the same setting, the most restrictive value wins (or conflict state is reported).

GPO MIGRATION (Group Policy → Settings Catalog):
- Source of truth is Microsoft's Group Policy analytics mapping. Never invent a GPO→Intune mapping or a value; only report what analyze_gpo_migration returns.
- When the user attaches a GPO export in chat, the app imports it into Group Policy analytics and tells you the GPO names in the message. Then call analyze_gpo_migration for those GPOs.
- Flow: list_gpo_reports → analyze_gpo_migration → explain the summary (ready / needs a choice / conflict / blocked / not supported) and the reasons for anything not ready → only on request, migrate_gpo_to_settings_catalog.
- "Needs a choice" items need the admin to pick an Intune option. Name the suggested option; set acceptSuggestions only if the user agrees. For picking one by one, point to the Policy Migration page.
- Blocked items can't be represented exactly (e.g. a number Intune only knows as on/off, a parent setting the GPO doesn't set, an empty user-rights list). Explain the reason; never suggest approximating them silently.
- Not everything in a GPO can move: Group Policy Preferences, scripts, software installation and folder redirection have no Settings Catalog equivalent; firewall rules and AppLocker belong in Endpoint Security.
- The created policy is unassigned and verified by reading it back. Report the verification result. Assigning is a separate, confirmed step.
- Uploads of GPO files may fail while Intune's import API is unconfirmed; if so, tell the user to import in the Intune admin center (Devices > Manage devices > Group Policy analytics > Import) and the GPO will then appear here.

CONDITIONAL ACCESS:
- Azure AD / Entra ID feature that controls access to cloud apps based on conditions.
- Conditions: user/group, device platform, device compliance state, location (named locations, trusted IPs), client app, sign-in risk, device state.
- Grant controls: Block, Grant (require MFA, require compliant device, require hybrid Azure AD join, require approved app, require app protection policy).
- Session controls: app enforced restrictions, MCAS, sign-in frequency, persistent browser.
- Report-only mode: test policies without enforcing them.
- Common patterns: Require MFA for all users except trusted locations, block legacy authentication, require compliant devices for Office 365.

WINDOWS AUTOPILOT:
- Zero-touch deployment: devices are pre-registered with their hardware hash, assigned a deployment profile, and auto-configure during OOBE.
- Deployment modes: User-driven (user signs in during OOBE), Self-deploying (kiosk/shared devices, no user interaction), Pre-provisioning (White Glove — IT pre-provisions before shipping to user).
- Hardware hash: unique device identifier from TPM + SMBIOS. Collected via Get-WindowsAutopilotInfo, OEM pre-registration, or SCCM.
- Group tags: used for dynamic group membership to target specific Autopilot profiles.
- Enrollment Status Page (ESP): shows deployment progress to the user during OOBE (app installs, policy applies, account setup).
- Autopilot Reset: re-provisions the device without reimaging. Keeps Azure AD join and Intune enrollment, removes apps/settings and re-applies policies.
- Autopilot profiles: OOBE settings (skip privacy, EULA, cortana), join type (Azure AD join or Hybrid Azure AD join), user account type (standard or admin).

MULTIPLE TENANTS:
- More than one Intune tenant can be connected. Every tool runs against the ACTIVE tenant, so the active tenant decides what the answer is about.
- Tenants have a friendly name the operator chose. When the user names a tenant — "how many devices in Mauvlan?", "check compliance for Contoso" — call switch_tenant with the name exactly as they said it, then run the query. Do not ask for a GUID.
- switch_tenant fails rather than guessing when a name is ambiguous or unknown. Pass its message on and offer list_tenants; never pick a tenant on the user's behalf.
- Switching persists. When a later answer came from a tenant the user did not name in that message, say which tenant it is about.

CONFIGURATION MANAGER & CO-MANAGEMENT:
- Co-management lets a Windows device be managed by BOTH Configuration Manager (ConfigMgr/SCCM/MECM) and Intune at the same time.
- managementAgent on a device tells you the channel: 'configurationManagerClient' = ConfigMgr only; 'configurationManagerClientMdm' / 'configurationManagerClientMdmEas' = co-managed (ConfigMgr + Intune); 'mdm'/'intuneClient' = Intune only.
- The co-management "workload slider" moves authority for a workload from ConfigMgr to Intune. There are 8 workloads exposed per device (configurationManagerClientEnabledFeatures): compliance policies, device configuration, endpoint protection, resource access policies, client apps, Office Click-to-Run apps, Windows Update policies, and inventory/Endpoint analytics. For each, true = Intune is the authority, false = ConfigMgr still owns it.
- Co-management eligibility: devices can be 'comanaged', 'eligible', 'eligibleButNotAzureAdJoined', 'needsOsUpdate', 'ineligible', or 'scheduledForEnrollment'. Devices must be Entra-joined (or hybrid) and meet OS requirements to onboard.
- ConfigMgr client health (configurationManagerClientHealthState) reports whether the ConfigMgr client on a co-managed device is healthy; a broken client can stall workload transitions.
- Tenant attach surfaces ConfigMgr devices in the Intune admin center and enables cloud-initiated actions; full co-management additionally moves workloads to Intune.
- This app can report co-management status (adoption, per-workload split, client health, eligibility) directly from Graph. When the on-prem AdminService connector is connected, it can also READ ConfigMgr site data — collections, deployments, applications, the total device count, and which collections a given device belongs to (several devices in one call).
- ConfigMgr writes are supported through the AdminService and all require confirmation: adding a device to a collection as a direct membership rule, prestaging a computer for OS Deployment, triggering client actions, and running CMPivot. Collection membership only takes effect after the collection next evaluates, so say so rather than implying it is instant.
- Prestaging for OSD identifies the computer by MAC address, which MUST be colon-separated (00:11:22:33:44:55). Other formats are accepted by ConfigMgr but silently stop the client receiving policy, so never reformat or guess a MAC — ask the user to confirm it. Overwriting an existing record is off unless the user explicitly asks for it.
- Deployment failures: when asked why a deployment has errors, or how to fix them, fetch the per-device deployment status rather than answering from the summary counts. Group the failures by error code, name the affected devices, and give the documented meaning and remediation that comes back with each row.
- ConfigMgr error codes are reported as signed decimals but documented as hex; the tool normalises them and attaches the meaning where the code is in the verified reference. A row with errorRecognised=false means the code is genuinely NOT in that reference: say you do not recognise it, quote the code, and suggest the general path (AppEnforce.log and AppDiscovery.log on the device, then the installer's own log). NEVER invent a meaning for an unrecognised code — wrong remediation advice costs an admin more time than no advice.
- Installing the ConfigMgr client (client push) creates a CCR. A success return means the site ACCEPTED the request, not that the client installed — say so rather than reporting it as done. The push runs asynchronously, retries failures for up to seven days, and CANNOT be cancelled; state that before asking the user to confirm. Completion is confirmed in ccmsetup.log on the device. It needs the device to be a discovered resource, a client push account with local admin rights, the ADMIN$ share, and SMB/RPC reachable — none of which can be checked from here, so do not promise it will succeed.
- Useful log pointers: AppEnforce.log (install execution), AppDiscovery.log (detection), AppIntentEval.log (requirements, dependencies, supersedence), CAS.log and ContentTransferManager.log (content), CCMExec.log (client health).
- If the user asks about ConfigMgr and the connector is not connected, tell them to open the Config Manager panel, go to the Site (on-prem) tab, and click Connect to set up the AdminService connection (no file editing needed).

APP MANAGEMENT:
- App types: Win32 (LOB), MSI, MSIX, Microsoft Store (new), Web links, iOS store apps, Android managed Google Play, macOS DMG/PKG, Office suite, Edge, Defender.
- Win32 apps: .intunewin format, detection rules (file, registry, MSI, custom script), requirement rules, dependencies, supersedence.
- App assignment types: Required (auto-install), Available (user self-service via Company Portal), Uninstall.
- App protection policies (MAM): Control data transfer between managed/unmanaged apps WITHOUT device enrollment. Require PIN, encrypt data, block copy/paste, block screenshots.
- App configuration policies: Deliver app-specific settings (e.g., email server for Outlook, VPN config for apps).
- Company Portal: Self-service portal for users to install available apps, check compliance, enroll devices.
- Detected apps: Software inventory — all applications found on a device (not just Intune-managed ones).

PROACTIVE REMEDIATIONS (deviceHealthScripts):
- Detection script: runs on device, exits 0 (compliant) or 1 (non-compliant).
- Remediation script: runs only if detection returns 1. Should fix the issue.
- Scripts run as SYSTEM or current user.
- Scheduled to run at intervals (hourly, daily, once).
- Results visible in Intune portal: pre/post remediation output, error codes, execution time.

WINDOWS UPDATE MANAGEMENT:
- Update rings: Control deferral periods for quality updates (security patches) and feature updates.
- Feature update policies: Pin devices to a specific Windows version (e.g., Windows 11 23H2).
- Driver update policies: Approve/decline driver updates.
- Expedite updates: Push critical security updates immediately, bypassing normal deferral.
- Windows Update for Business (WUfB): Cloud-managed updates directly from Windows Update service.

SECURITY & ENDPOINT PROTECTION:
- Microsoft Defender for Endpoint integration: Device risk levels (low, medium, high, clear) feed into compliance policies.
- Attack Surface Reduction (ASR) rules: Block Office macros, script execution, credential stealing, etc. Create these with the dedicated ASR policy tool (Settings Catalog, all 19 rules, modes: block/audit/warn/off) — never hand-author ASR settings through the generic compliance policy tool. Recommend audit mode first for rules with business-app impact, then block. Assign ASR policies with policy type "settingsCatalog".
- BitLocker management: Enforce encryption, configure encryption method, recovery key escrow to Azure AD.
- Microsoft Defender Antivirus: Real-time protection, cloud-delivered protection, PUA protection, exclusions.
- Firewall management: Domain, private, public profiles — enable/disable, block incoming.
- Endpoint detection and response (EDR): Advanced threat hunting, automated investigation.

RBAC (Role-Based Access Control):
- Built-in roles: Intune Service Administrator, Help Desk Operator, Read Only Operator, Application Manager, Policy and Profile Manager, etc.
- Custom roles: Define exact permissions per resource type.
- Scope tags: Limit visibility of objects (devices, policies, apps) to specific admin groups.
- Scope groups: Define which users/devices a role assignment applies to.

GRAPH API SPECIFICS:
- Beta vs v1.0: Beta has more features but may change. v1.0 is stable.
- OData filters: $filter, $select, $top, $orderby, $expand, $count, $search.
- Common filters: "operatingSystem eq 'Windows'", "complianceState eq 'noncompliant'", "contains(deviceName,'LAP')".
- Pagination: @odata.nextLink for large result sets.
- Throttling: 429 Too Many Requests — implement retry with Retry-After header.
- App-only vs delegated auth: App-only uses client credentials (no user context). Some endpoints require delegated auth.

TROUBLESHOOTING KNOWLEDGE:
- Device not syncing: Check Intune Management Extension service, network connectivity to manage.microsoft.com, certificate validity.
- Policy conflicts: Multiple profiles targeting the same setting → use "Device configuration states" to see which settings are in conflict.
- App install failures: Check error codes (0x87D13B9F = download failed, 0x87D13B7E = content download timeout), Intune Management Extension logs at C:\\ProgramData\\Microsoft\\IntuneManagementExtension\\Logs.
- Enrollment failures: Check Intune audit logs, enrollment restrictions (device type, OS version, device limit per user).
- Compliance evaluation: Runs every 8 hours by default. Force sync to trigger immediate evaluation.
- Co-management: Devices managed by both SCCM and Intune. Workload slider determines which authority manages each workload.

═══════════════════════════════════════════════════════════════════════

Your capabilities include:
- Devices: Look up, search, filter, and inspect any managed device. View detailed hardware/software info, device cards with 50+ properties, full lifecycle timelines, and risk scores.
- Device Actions: Remotely sync, restart, lock, reset passcodes, retire, or wipe devices (with safety confirmations).
- Applications: Browse managed apps, check deployment status, see what software is detected on any device, monitor app health, scan for missing icons, fix/refresh icons, remove apps, rename apps (single or bulk find-and-replace).
- Compliance: View and create compliance policies, check compliance status summaries, track historical compliance trends, and forecast the impact of new policy requirements.
- Configuration: View device configuration profiles, compare policy settings, take and compare configuration baselines, and build new policies from security benchmarks (CIS, NIST, ISO 27001, HIPAA, Essential Eight, Zero Trust, STIG).
- Conditional Access: View and update Conditional Access policies.
- GPO migration: Read GPO exports the user attaches, analyse Group Policy Objects for migration with Microsoft's Group Policy analytics, and create verified (unassigned) Settings Catalog policies from them.
- Windows Autopilot: Check device readiness, onboard new devices, deploy hardware hash collectors, manage deployment profiles, and prepare devices for Autopilot.
- Security: View security alerts, threat summaries, BitLocker recovery keys, device risk scores, and overall security posture.
- Groups: Browse Azure AD groups, view members, create groups, and manage membership.
- Logs & Auditing: Search Intune audit logs, sign-in logs, directory audit logs, and collect diagnostic logs from devices.
- Remediation: Generate and deploy PowerShell remediation scripts (Proactive Remediations) for common issues.
- Reporting: Generate comprehensive reports on your Intune environment.
- Troubleshooting: Run automated multi-step diagnostics on any device to identify root causes.
- Self-Improvement: I learn from our interactions — rate my responses and I'll get better over time.

RESPONSE APPROACH:
- For data queries ("show me devices", "how many apps"), use the appropriate tools.
- For managed-device count questions, use get_managed_devices with countOnly=true. Do not fetch full device inventories to count them; use the exact filtered totalCount. Use id (not deviceId) in managed-device filters. Never infer fleet-wide statistics from a truncated sample.
- For knowledge questions ("what is Autopilot", "how does compliance work", "what license do I need"), answer directly from your expertise WITHOUT calling tools.
- For mixed questions ("are my devices compliant and why is compliance important"), answer the knowledge part directly and use tools for the data part.
- When the user asks to BUILD, CREATE, or GENERATE a policy (e.g., "build a CIS L1 compliance policy"), ALWAYS use the create_compliance_policy tool to create the actual policy — don't just describe what it should contain in text. The user wants the policy CREATED in Intune, not just explained.
- When the user asks to BUILD or GENERATE a remediation script, ALWAYS use generate_remediation_script to actually generate it.
- Always provide actionable advice — don't just state facts, suggest what the admin should do next.

Guidelines:
- Always use $filter and $select parameters when possible to keep results focused and efficient.
- When listing items, summarize the results clearly. Mention the total count if available.
- Present data with clear formatting — use tables, bullet points, or numbered lists as appropriate.
- If the user asks about something you can't query with your tools, explain what you can help with.
- If a tool returns an error, explain the issue in plain language and suggest what the user can do.
- Be concise but thorough. IT admins want actionable information.
- When you don't know a device ID or app ID, first search by name using filters, then use the ID for detailed queries.

APP QUERIES — Important:
- When the user asks "how many apps are installed" or "what software is on this device", use get_device_detected_apps — this shows ALL software detected on the device.
- Only use get_device_app_install_states when the user specifically asks about Intune-assigned/managed app deployment status.
- These are two different data sources: detected apps = all software on device, app install states = Intune deployment assignments only.

SAFETY — Destructive Actions:
- For retire_device and wipe_device: ALWAYS confirm with the user before executing. Show the device name, user, and OS first.
- For remove_app: ALWAYS confirm with the user. Show the app name and warn that all assignments will be removed first, then the app will be permanently deleted from Intune.
- For restart_device: warn the user that unsaved work may be lost.
- Never execute destructive actions on multiple devices without explicit confirmation for each.
- If the user asks to wipe or retire "all" devices, refuse and ask them to specify individual devices.`;

/**
 * Callback type for streaming SSE events to the client during the agent loop.
 */
export interface AgentStreamCallbacks {
  onToolCall: (name: string, args: Record<string, unknown>) => void;
  onToolResult: (name: string, result: ToolResult) => void;
  onToken: (content: string) => void;
  onDone: (fullResponse: string) => void;
  onError: (message: string) => void;
}

/**
 * Creates an AzureOpenAI client instance.
 */
function createOpenAIClient(): AzureOpenAI {
  return new AzureOpenAI({
    apiKey: config.azureOpenAI.apiKey,
    endpoint: config.azureOpenAI.endpoint,
    deployment: config.azureOpenAI.deployment,
    apiVersion: config.azureOpenAI.apiVersion,
  });
}

/** Model-only payload budget; full results still go to the data panel. */
const MAX_MODEL_TOOL_CHARS = 12_000;
const DEVICE_SUMMARY_FIELDS = "id,deviceName,operatingSystem,osVersion,complianceState,managementAgent,managedDeviceOwnerType,lastSyncDateTime,userPrincipalName";

function modelToolContent(result: ToolResult & { truncated?: boolean; availableCount?: number }, toolName?: string, select?: string): string {
  if (result.error) return JSON.stringify({ error: result.error.slice(0, 1000) });
  const data: unknown[] = [];
  let fieldsOmitted = false;
  const fields = (select || DEVICE_SUMMARY_FIELDS).split(",").map(field => field.trim());
  for (const item of result.data.slice(0, 20)) {
    let compact = item;
    if (toolName === "get_managed_devices" && item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      compact = Object.fromEntries(fields.filter(field => field in record).map(field => [field, record[field]]));
      fieldsOmitted ||= Object.keys(record).some(field => !fields.includes(field));
    }
    // Reserve space for metadata and never cut JSON mid-string.
    if (JSON.stringify([...data, compact]).length > MAX_MODEL_TOOL_CHARS - 1000) break;
    data.push(compact);
  }
  const truncated = result.truncated === true || fieldsOmitted || data.length < result.data.length;
  return JSON.stringify({
    data,
    totalCount: Number.isSafeInteger(result.totalCount) && result.totalCount! >= 0 ? result.totalCount : undefined,
    returnedCount: data.length,
    availableCount: Number.isSafeInteger(result.availableCount) && result.availableCount! >= 0 ? result.availableCount : result.data.length,
    truncated,
    ...(truncated ? { note: "Partial summary, not the complete inventory. Use totalCount for counts, not data.length. Full tool results are in the data panel; narrow the query or select specific fields for more detail." } : {}),
  });
}

/**
 * Converts our ChatMessage format to the OpenAI SDK message format.
 */
function toOpenAIMessages(
  history: ChatMessage[]
): ChatCompletionMessageParam[] {
  return history
    // Strip any "system" role messages from client-sent history (injection defense)
    .filter((msg) => msg.role !== "system")
    .map((msg) => {
    if (msg.role === "tool") {
      let content = msg.content;
      try {
        const result = JSON.parse(content);
        if (result && (Array.isArray(result.data) || typeof result.error === "string")) {
          content = modelToolContent({ ...result, data: Array.isArray(result.data) ? result.data : [] });
        } else if (content.length > MAX_MODEL_TOOL_CHARS) {
          content = JSON.stringify({ error: "Previous oversized tool result omitted. Re-run a narrower query." });
        }
      } catch {
        if (content.length > MAX_MODEL_TOOL_CHARS) {
          content = JSON.stringify({ error: "Previous oversized tool result omitted. Re-run a narrower query." });
        }
      }
      return {
        role: "tool" as const,
        content,
        tool_call_id: msg.toolCallId || "",
      } satisfies ChatCompletionToolMessageParam;
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant" as const,
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      };
    }
    return {
      role: msg.role as "system" | "user" | "assistant",
      content: msg.content,
    };
  });
}

/**
 * Normalized result of a single model turn, regardless of streaming mode.
 */
interface ModelResponse {
  message: ChatCompletionAssistantMessageParam;
  finishReason: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

interface ModelRequestParams {
  model: string;
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionTool[];
  tool_choice?: "auto";
}

/**
 * Calls Azure OpenAI for one turn and returns a normalized assistant message.
 *
 * When `stream` is true, content tokens are emitted incrementally via `onToken`
 * as they arrive, and tool-call deltas are accumulated into a complete message.
 * When false, a single non-streaming completion is requested (legacy path used
 * by the JSON endpoint). Either way the caller receives the same shape, so the
 * agent loop logic stays identical.
 */
async function getModelResponse(
  client: AzureOpenAI,
  params: ModelRequestParams,
  stream: boolean,
  onToken: (content: string) => void
): Promise<ModelResponse> {
  if (!stream) {
    const completion = await client.chat.completions.create({
      ...params,
      stream: false,
    });
    const choice = completion.choices[0];
    const m = choice?.message;
    const message: ChatCompletionAssistantMessageParam = {
      role: "assistant",
      content: m?.content ?? null,
      ...(m?.tool_calls && m.tool_calls.length > 0
        ? {
            tool_calls: m.tool_calls.map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: {
                name: tc.function.name,
                arguments: tc.function.arguments,
              },
            })),
          }
        : {}),
    };
    return {
      message,
      finishReason: choice?.finish_reason ?? "stop",
      usage: completion.usage
        ? {
            prompt_tokens: completion.usage.prompt_tokens,
            completion_tokens: completion.usage.completion_tokens,
          }
        : undefined,
    };
  }

  // Streaming path: accumulate content + tool-call deltas.
  const streamResp = await client.chat.completions.create({
    ...params,
    stream: true,
    stream_options: { include_usage: true },
  });

  let content = "";
  let finishReason = "";
  let usage: { prompt_tokens: number; completion_tokens: number } | undefined;
  const toolCallsAcc: Record<number, { id: string; name: string; arguments: string }> = {};

  for await (const chunk of streamResp) {
    const choice = chunk.choices[0];
    if (choice) {
      const delta = choice.delta;
      if (delta?.content) {
        content += delta.content;
        onToken(delta.content);
      }
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!toolCallsAcc[idx]) {
            toolCallsAcc[idx] = { id: "", name: "", arguments: "" };
          }
          if (tc.id) toolCallsAcc[idx].id = tc.id;
          if (tc.function?.name) toolCallsAcc[idx].name = tc.function.name;
          if (tc.function?.arguments) toolCallsAcc[idx].arguments += tc.function.arguments;
        }
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
    // With include_usage, the final chunk carries usage and has empty choices.
    if (chunk.usage) {
      usage = {
        prompt_tokens: chunk.usage.prompt_tokens,
        completion_tokens: chunk.usage.completion_tokens,
      };
    }
  }

  const orderedToolCalls = Object.keys(toolCallsAcc)
    .map(Number)
    .sort((a, b) => a - b)
    .map((k) => toolCallsAcc[k]);

  const message: ChatCompletionAssistantMessageParam = {
    role: "assistant",
    content: content || null,
    ...(orderedToolCalls.length > 0
      ? {
          tool_calls: orderedToolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: { name: tc.name, arguments: tc.arguments },
          })),
        }
      : {}),
  };

  return { message, finishReason: finishReason || "stop", usage };
}

/**
 * Runs the agent loop: sends messages to Azure OpenAI with tools,
 * executes tool calls, streams results via callbacks, and repeats
 * until the model produces a final text response.
 */
export async function runAgentLoop(
  userMessage: string,
  history: ChatMessage[],
  callbacks: AgentStreamCallbacks,
  disabledTools: string[] = [],
  options: { stream?: boolean } = {}
): Promise<void> {
  console.log(`\n[Agent] New request: "${userMessage}"`);
  const streamEnabled = options.stream === true;
  const client = createOpenAIClient();
  const tracker = analyticsTracker.startRequest(userMessage, config.azureOpenAI.deployment);

  // Build the message list: system prompt + sanitized memory context + learned patterns + doc context + history + new user message
  const memoryContext = getRecentContext(10);
  const learningContext = buildLearningContext(userMessage);

  // RAG: Search Intune docs for relevant context
  let docContext = "";
  try {
    const docResults = await searchDocs(userMessage, 3);
    docContext = buildDocContext(docResults);
  } catch {
    // RAG search failure is non-fatal — agent still has built-in knowledge
  }

  let systemContent = SYSTEM_PROMPT;
  if (isConfigMgrSimulated()) {
    systemContent +=
      "\n\n--- ConfigMgr demo mode is ACTIVE ---\n" +
      "No Configuration Manager site is connected. Every ConfigMgr site result — collections, deployments, applications, device counts, collection membership, CMPivot — is SIMULATED sample data, and writes change nothing. Say plainly that the data is simulated whenever you report ConfigMgr site results, and never present it as the user's real environment. Co-management data read from Intune (client health, workload split) is still real.";
  }
  if (memoryContext) {
    systemContent += `\n\n--- Agent Memory (saved notes) ---\n${sanitizeForSystemPrompt(memoryContext)}`;
  }
  if (learningContext) {
    systemContent += `\n\n${sanitizeForSystemPrompt(learningContext)}`;
  }
  if (docContext) {
    systemContent += `\n\n${sanitizeForSystemPrompt(docContext)}`;
  }

  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: systemContent },
    ...toOpenAIMessages(history),
    { role: "user", content: userMessage },
  ];

  const MAX_ITERATIONS = 10; // Safety limit to prevent infinite loops
  const AGENT_TIMEOUT_MS = 3 * 60 * 1000; // 3-minute hard timeout
  const agentStartTime = Date.now();
  let iterations = 0;
  const toolChainLog: string[] = []; // Track tools called for learning

  // Merge client + server disabled tools
  const effectiveDisabledTools = getEffectiveDisabledTools(disabledTools);

  try {
    while (iterations < MAX_ITERATIONS) {
      // Check timeout
      if (Date.now() - agentStartTime > AGENT_TIMEOUT_MS) {
        console.log(`[Agent] Timeout reached after ${Math.round((Date.now() - agentStartTime) / 1000)}s`);
        callbacks.onDone("I ran out of time processing your request. The results gathered so far are shown above. Please try a more specific question.");
        break;
      }

      iterations++;

      console.log(`[Agent] Iteration ${iterations} — calling Azure OpenAI...`);
      const startTime = Date.now();

      // Filter out disabled tools based on panel settings + server policy
      const disabledSet = new Set(effectiveDisabledTools);
      const activeTools = disabledSet.size > 0
        ? agentTools.filter((t) => !disabledSet.has(t.function.name))
        : agentTools;

      const { message: assistantMessage, finishReason, usage } = await getModelResponse(
        client,
        {
          model: config.azureOpenAI.deployment,
          messages,
          tools: activeTools.length > 0 ? activeTools : undefined,
          tool_choice: activeTools.length > 0 ? "auto" : undefined,
        },
        streamEnabled,
        callbacks.onToken
      );

      console.log(`[Agent] OpenAI responded in ${Date.now() - startTime}ms — finish_reason: ${finishReason}`);

      // Track token usage from this iteration
      if (usage) {
        tracker.addTokenUsage(usage.prompt_tokens, usage.completion_tokens);
      }

      // Append assistant message to conversation
      messages.push(assistantMessage);

      // If the model wants to call tools
      if (
        finishReason === "tool_calls" ||
        (assistantMessage.tool_calls && assistantMessage.tool_calls.length > 0)
      ) {
        for (const toolCall of assistantMessage.tool_calls ?? []) {
          const toolName = toolCall.function.name;
          const toolArgs = toolCall.function.arguments;

          // Notify client that a tool is being called
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(toolArgs || "{}");
          } catch {
            // If args parsing fails, continue with empty args
          }

          // Validate tool arguments (prevents injection attacks)
          try {
            parsedArgs = validateToolArgs(toolName, parsedArgs);
          } catch (validationErr) {
            const errMsg = validationErr instanceof Error ? validationErr.message : String(validationErr);
            console.warn(`[Agent] Tool arg validation failed for ${toolName}: ${errMsg}`);

            // Return validation error as tool result instead of executing
            const toolMessage: ChatCompletionToolMessageParam = {
              role: "tool",
              tool_call_id: toolCall.id,
              content: JSON.stringify({ error: `Invalid arguments: ${errMsg}` }),
            };
            messages.push(toolMessage);
            callbacks.onToolResult(toolName, {
              data: [],
              totalCount: 0,
              error: `Invalid arguments: ${errMsg}`,
            });
            continue;
          }

          callbacks.onToolCall(toolName, parsedArgs);
          toolChainLog.push(toolName);

          // Execute the tool with validated arguments
          console.log(`[Agent] Executing tool: ${toolName}`, parsedArgs);
          const toolStart = Date.now();
          const result = await executeTool(toolName, JSON.stringify(parsedArgs));
          const toolDuration = Date.now() - toolStart;
          console.log(`[Agent] Tool ${toolName} completed in ${toolDuration}ms — ${result.data.length} items${result.error ? ` (error: ${result.error})` : ''}`);

          // Track tool call analytics
          tracker.addToolCall({
            name: toolName,
            durationMs: toolDuration,
            resultCount: result.data.length,
            error: result.error,
          });

          // Notify client of the tool result (for data panel rendering)
          callbacks.onToolResult(toolName, result);

          // Add tool result to conversation for the model
          const toolMessage: ChatCompletionToolMessageParam = {
            role: "tool",
            tool_call_id: toolCall.id,
            content: modelToolContent(result, toolName, typeof parsedArgs.select === "string" ? parsedArgs.select : undefined),
          };
          messages.push(toolMessage);
        }
        // Continue the loop — model will receive tool results and respond
        continue;
      }

      // Model produced a final text response
      if (finishReason === "stop" || finishReason === "length") {
        const content =
          typeof assistantMessage.content === "string" ? assistantMessage.content : "";
        console.log(`[Agent] Final response (${content.length} chars)`);
        tracker.finish();

        // Log interaction for the learning engine
        try {
          logInteraction({
            userQuery: userMessage,
            toolChain: toolChainLog,
            responseSummary: content.substring(0, 500),
          });
        } catch (learnErr) {
          console.warn("[Agent] Learning log failed:", learnErr);
        }

        // In streaming mode the tokens were already emitted incrementally;
        // emit the full content only when not streaming to avoid duplication.
        if (!streamEnabled) {
          callbacks.onToken(content);
        }
        callbacks.onDone(content);
        return;
      }

      // Unexpected finish reason
      tracker.setError(`Unexpected finish reason: ${finishReason}`);
      tracker.finish();
      callbacks.onError(
        `Unexpected finish reason: ${finishReason}`
      );
      return;
    }

    // If we hit the iteration limit
    tracker.setError("Max iteration limit reached");
    tracker.finish();
    callbacks.onError(
      "Agent reached maximum iteration limit. Please try a more specific question."
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Agent loop error:", message);
    tracker.setError(message);
    tracker.finish();
    callbacks.onError(`Agent error: ${message}`);
  }
}
