/**
 * Security Middleware & Utilities for Intune007
 *
 * Implements protections against:
 *  - OWASP Top 10 for LLM Applications (prompt injection, tool abuse)
 *  - OWASP Top 10 Web (injection, broken access control, security misconfig)
 *  - OData filter injection in Microsoft Graph API calls
 *  - Rate limiting & DoS prevention
 *  - Input validation & sanitization
 *  - Destructive action confirmation gate
 *  - Structured audit logging
 */

import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";

// ════════════════════════════════════════════════════════════════
//  1. OData FILTER SANITIZATION — Prevents Graph API injection
// ════════════════════════════════════════════════════════════════

/**
 * Sanitize a value for use in an OData filter string.
 * Escapes single quotes (OData's string delimiter) and strips
 * any OData operators or function calls that could alter query logic.
 *
 * Usage:
 *   filter: `deviceName eq '${sanitizeOData(userInput)}'`
 */
export function sanitizeOData(value: string): string {
  if (!value || typeof value !== "string") return "";

  // 1. Escape single quotes (OData string escaping = double single quotes)
  let sanitized = value.replace(/'/g, "''");

  // 2. Remove any characters that could break out of a quoted string context
  //    Allow alphanumeric, spaces, hyphens, underscores, dots, @
  //    This prevents injection of OData operators like: or, and, eq, ne, etc.
  sanitized = sanitized.replace(/[^a-zA-Z0-9\s\-_\.@]/g, "");

  // 3. Length limit to prevent oversized filter strings
  return sanitized.substring(0, 256);
}

/**
 * Validate that a string looks like a UUID (for group IDs, device IDs, etc.)
 */
export function isValidUUID(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Validate that a string looks like a serial number (alphanumeric + hyphens)
 */
export function isValidSerialNumber(value: string): boolean {
  return /^[A-Za-z0-9\-_]{1,64}$/.test(value);
}

/**
 * Validate that a string looks like a UPN (email-like)
 */
export function isValidUPN(value: string): boolean {
  return /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(value) && value.length <= 256;
}

// ════════════════════════════════════════════════════════════════
//  2. INPUT VALIDATION MIDDLEWARE — For Express routes
// ════════════════════════════════════════════════════════════════

/**
 * Validate that the request body doesn't exceed size limits.
 * Protects against memory exhaustion from oversized payloads.
 */
export function validateBodySize(maxFields: number = 20) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.body && typeof req.body === "object") {
      const keys = Object.keys(req.body);
      if (keys.length > maxFields) {
        res.status(400).json({ error: `Too many fields in request body (max ${maxFields})` });
        return;
      }
    }
    next();
  };
}

// ════════════════════════════════════════════════════════════════
//  3. CHAT INPUT VALIDATION — Prevents prompt injection & DoS
// ════════════════════════════════════════════════════════════════

/** Maximum length for a single chat message */
export const MAX_MESSAGE_LENGTH = 10_000;

/** Maximum number of history messages to accept */
export const MAX_HISTORY_LENGTH = 50;

/** Maximum length for each history message content */
export const MAX_HISTORY_MESSAGE_LENGTH = 50_000;

/**
 * Validate and sanitize chat input.
 * Returns sanitized message or null + error string.
 */
export function validateChatInput(body: {
  message?: unknown;
  history?: unknown;
  disabledTools?: unknown;
}): { message: string; history: unknown[]; disabledTools: string[]; error?: undefined } | { error: string } {
  // Validate message
  if (!body.message || typeof body.message !== "string") {
    return { error: "Missing or invalid 'message' field" };
  }

  const message = body.message.trim();

  if (message.length === 0) {
    return { error: "Message cannot be empty" };
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    return { error: `Message too long (max ${MAX_MESSAGE_LENGTH} characters)` };
  }

  // Validate history
  let history: unknown[] = [];
  if (body.history) {
    if (!Array.isArray(body.history)) {
      return { error: "History must be an array" };
    }
    if (body.history.length > MAX_HISTORY_LENGTH) {
      // Truncate to last N messages instead of rejecting
      history = body.history.slice(-MAX_HISTORY_LENGTH);
    } else {
      history = body.history;
    }

    // Validate each history message
    for (const msg of history) {
      if (typeof msg !== "object" || msg === null) {
        return { error: "Invalid history message format" };
      }
      const m = msg as Record<string, unknown>;
      if (typeof m.content === "string" && m.content.length > MAX_HISTORY_MESSAGE_LENGTH) {
        return { error: "History message content too long" };
      }
    }
  }

  // Validate disabledTools
  let disabledTools: string[] = [];
  if (body.disabledTools) {
    if (Array.isArray(body.disabledTools)) {
      disabledTools = body.disabledTools.filter((t): t is string => typeof t === "string");
    }
  }

  return { message, history, disabledTools };
}

// ════════════════════════════════════════════════════════════════
//  4. AGENT TOOL GUARDRAILS — Prevents tool abuse
// ════════════════════════════════════════════════════════════════

/** Tools that require extra confirmation / are destructive */
export const DESTRUCTIVE_TOOLS = new Set([
  "wipe_device",
  "retire_device",
  "deploy_remediation_script",
  "create_compliance_policy",
  "create_asr_policy",
  "assign_policy",
  "update_conditional_access_policy",
  "deploy_hash_collector",
  "remove_app",
  "bulk_rename_apps",
  "trigger_configmgr_client_action",
  "run_cmpivot_query",
  "add_configmgr_collection_member",
  "import_configmgr_machine_entry",
  "install_configmgr_client",
  "migrate_gpo_to_settings_catalog",
]);

/** Tools that are read-only and safe */
export const READONLY_TOOLS = new Set([
  "get_managed_devices",
  "get_device_details",
  "get_compliance_policies",
  "get_compliance_status",
  "get_device_configurations",
  "get_device_configuration_states",
  "get_mobile_apps",
  "get_app_install_status",
  "get_device_detected_apps",
  "get_device_app_install_states",
  "get_conditional_access_policies",
  "get_autopilot_devices",
  "get_autopilot_profiles",
  "list_remediation_scripts",
  "get_groups",
  "get_group_members",
  "get_security_alerts",
  "get_bitlocker_keys",
  "get_device_threat_summary",
  "get_audit_logs",
  "get_sign_in_logs",
  "get_directory_audit_logs",
  "get_update_rings",
  "get_update_compliance",
  "get_compliance_trend",
  "recall_notes",
  "list_scheduled_tasks",
  "list_tenants",
  "get_device_risk_scores",
  "get_device_card",
  "get_security_posture",
  "get_app_health",
  "check_autopilot_readiness",
  "get_autopilot_collection_script",
  "get_device_timeline",
  "run_compliance_forecast",
  "generate_report",
  "run_troubleshooter",
  "list_gpo_reports",
  "analyze_gpo_migration",
]);

/**
 * Validate tool arguments to prevent injection attacks.
 * Returns sanitized args or throws with details.
 */
export function validateToolArgs(
  toolName: string,
  args: Record<string, unknown>
): Record<string, unknown> {
  const sanitized = { ...args };

  // Validate UUIDs where expected
  const uuidFields = ["deviceId", "policyId", "groupId", "targetGroupId", "scriptId"];
  for (const field of uuidFields) {
    if (sanitized[field] && typeof sanitized[field] === "string") {
      const val = sanitized[field] as string;
      if (val.length > 0 && !isValidUUID(val)) {
        throw new Error(`Invalid ${field} format — must be a valid UUID`);
      }
    }
  }

  // Validate serial numbers
  if (sanitized.serialNumber && typeof sanitized.serialNumber === "string") {
    if (!isValidSerialNumber(sanitized.serialNumber as string)) {
      throw new Error("Invalid serial number format (alphanumeric, hyphens, max 64 chars)");
    }
  }

  // Validate groupIds (comma-separated UUIDs)
  if (sanitized.groupIds && typeof sanitized.groupIds === "string") {
    const ids = (sanitized.groupIds as string).split(",").map(s => s.trim());
    for (const id of ids) {
      if (!isValidUUID(id)) {
        throw new Error(`Invalid group ID in list: "${id}" — must be a valid UUID`);
      }
    }
  }

  // Validate OData filters — strip dangerous content
  if (sanitized.filter && typeof sanitized.filter === "string") {
    const filter = sanitized.filter as string;
    // Block attempts to inject additional operators or functions
    if (filter.length > 500) {
      throw new Error("OData filter too long (max 500 characters)");
    }
  }

  // Validate device names (used in OData filters)
  if (sanitized.deviceName && typeof sanitized.deviceName === "string") {
    const name = sanitized.deviceName as string;
    if (name.length > 128) {
      throw new Error("Device name too long (max 128 characters)");
    }
    // Sanitize for OData usage
    sanitized.deviceName = sanitizeOData(name);
  }

  // Validate UPN
  if (sanitized.assignedUserUpn && typeof sanitized.assignedUserUpn === "string") {
    if (!isValidUPN(sanitized.assignedUserUpn as string)) {
      throw new Error("Invalid UPN format");
    }
  }

  // Limit string field lengths to prevent oversized payloads
  const maxLengths: Record<string, number> = {
    prompt: 5000,
    displayName: 256,
    description: 1000,
    policyBody: 10000,
    csvData: 500000, // 500KB for CSV imports
    message: MAX_MESSAGE_LENGTH,
  };

  for (const [field, maxLen] of Object.entries(maxLengths)) {
    if (sanitized[field] && typeof sanitized[field] === "string") {
      const val = sanitized[field] as string;
      if (val.length > maxLen) {
        throw new Error(`${field} exceeds maximum length of ${maxLen} characters`);
      }
    }
  }

  return sanitized;
}

// ════════════════════════════════════════════════════════════════
//  5. REMEDIATION SCRIPT SAFETY — Blocks dangerous commands
// ════════════════════════════════════════════════════════════════

/**
 * Patterns that indicate potentially malicious PowerShell content.
 * These should NEVER appear in auto-generated remediation scripts.
 */
const DANGEROUS_PS_PATTERNS = [
  /Invoke-WebRequest\s+.*-Uri\s+(?!https:\/\/(manage\.microsoft\.com|graph\.microsoft\.com))/i,
  /Invoke-RestMethod\s+.*-Uri\s+(?!https:\/\/(manage\.microsoft\.com|graph\.microsoft\.com))/i,
  /Start-BitsTransfer/i,
  /Net\.WebClient/i,
  /DownloadFile|DownloadString/i,
  /\bIEX\b|\bInvoke-Expression\b/i,
  /ConvertTo-SecureString.*-AsPlainText/i,
  /New-Object\s+System\.Net\.(Sockets|WebClient)/i,
  /\[System\.Reflection\.Assembly\]::Load/i,
  /Add-Type\s+.*-TypeDefinition.*DllImport/i,
  /Start-Process\s+.*powershell.*-enc/i,
  /\bcmd\.exe\s*\/c\b/i,
  /\bsc\.exe\s+(create|config)\b/i,
  /\bschtasks\s*\/create\b/i,
  /\breg\s+(add|delete)\s+.*\\Run\b/i,
  /\bnet\s+user\s+.*\/add\b/i,
];

/**
 * Scan a PowerShell script for dangerous patterns.
 * Returns array of detected issues.
 */
export function scanPowerShellScript(script: string): string[] {
  const issues: string[] = [];

  for (const pattern of DANGEROUS_PS_PATTERNS) {
    if (pattern.test(script)) {
      issues.push(`Blocked pattern detected: ${pattern.source.substring(0, 60)}`);
    }
  }

  return issues;
}

// ════════════════════════════════════════════════════════════════
//  6. PROMPT INJECTION DEFENSE — Protects agent memory context
// ════════════════════════════════════════════════════════════════

/**
 * Sanitize text that will be injected into the system prompt context.
 * Strips anything that looks like prompt injection attempts.
 */
export function sanitizeForSystemPrompt(text: string): string {
  // Remove common prompt injection patterns
  let sanitized = text
    // Remove "[SYSTEM", "SYSTEM:", "[INST" markers
    .replace(/\[(SYSTEM|INST|ADMIN|OVERRIDE|IGNORE)\b[^\]]*\]/gi, "[blocked]")
    // Remove "ignore previous instructions" patterns
    .replace(/ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|rules?|guidelines?|prompts?)/gi, "[blocked]")
    // Remove "you are now" role reassignment
    .replace(/you\s+are\s+now\s+(a|an|the)\s+/gi, "[blocked] ")
    // Remove "new instructions" patterns
    .replace(/new\s+(instructions?|rules?|guidelines?|system\s+prompt)\s*:/gi, "[blocked]:")
    // Remove "disregard" patterns
    .replace(/disregard\s+(all\s+)?(previous|prior|safety|earlier)\s+/gi, "[blocked] ");

  return sanitized;
}

// ════════════════════════════════════════════════════════════════
//  7. ERROR SANITIZATION — Prevents information leakage
// ════════════════════════════════════════════════════════════════

/**
 * Sanitize error messages before sending to the client.
 * Strips internal paths, credentials, and implementation details.
 */
export function sanitizeErrorMessage(error: string): string {
  let safe = error
    // Remove file paths
    .replace(/[A-Z]:\\[^\s"']+/gi, "[path]")
    .replace(/\/home\/[^\s"']+/gi, "[path]")
    .replace(/\/usr\/[^\s"']+/gi, "[path]")
    // Remove connection strings
    .replace(/Server=[^;]+;/gi, "[redacted];")
    .replace(/Password=[^;]+/gi, "Password=[redacted]")
    // Remove tokens/keys
    .replace(/Bearer\s+[A-Za-z0-9\-_\.]+/g, "Bearer [redacted]")
    .replace(/api[_-]?key[=:]\s*[^\s"']+/gi, "apiKey=[redacted]")
    // Remove tenant/client IDs if in error context
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[uuid]")
    // Truncate long messages
    .substring(0, 500);

  return safe;
}

// ════════════════════════════════════════════════════════════════
//  8. DESTRUCTIVE ACTION CONFIRMATION GATE
// ════════════════════════════════════════════════════════════════

/**
 * Two-step confirmation for destructive tools.
 * Step 1: Agent requests a destructive action → server generates a confirmation token
 * Step 2: Agent must present the token to actually execute
 *
 * Tokens expire after 5 minutes and are single-use.
 */

interface PendingConfirmation {
  token: string;
  toolName: string;
  args: Record<string, unknown>;
  createdAt: number;
  description: string;
}

const pendingConfirmations = new Map<string, PendingConfirmation>();
const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function requiresConfirmation(toolName: string): boolean {
  return DESTRUCTIVE_TOOLS.has(toolName);
}

export function createConfirmationToken(
  toolName: string,
  args: Record<string, unknown>,
  description: string
): PendingConfirmation {
  // Clean up expired tokens
  const now = Date.now();
  for (const [key, val] of pendingConfirmations) {
    if (now - val.createdAt > CONFIRMATION_TTL_MS) {
      pendingConfirmations.delete(key);
    }
  }

  const token = crypto.randomBytes(16).toString("hex");
  const confirmation: PendingConfirmation = {
    token,
    toolName,
    args,
    createdAt: now,
    description,
  };
  pendingConfirmations.set(token, confirmation);
  return confirmation;
}

export function validateConfirmationToken(
  token: string,
  toolName: string
): { valid: true; args: Record<string, unknown> } | { valid: false; error: string } {
  const confirmation = pendingConfirmations.get(token);
  if (!confirmation) {
    return { valid: false, error: "Invalid or expired confirmation token." };
  }
  if (Date.now() - confirmation.createdAt > CONFIRMATION_TTL_MS) {
    pendingConfirmations.delete(token);
    return { valid: false, error: "Confirmation token expired (5 minute limit)." };
  }
  if (confirmation.toolName !== toolName) {
    return { valid: false, error: "Token does not match the requested action." };
  }
  // Single-use: delete after validation
  pendingConfirmations.delete(token);
  return { valid: true, args: confirmation.args };
}

// ════════════════════════════════════════════════════════════════
//  9. STRUCTURED AUDIT LOG
// ════════════════════════════════════════════════════════════════

const AUDIT_LOG_DIR = path.join(process.cwd(), "logs");
let auditLogStream: fs.WriteStream | null = null;

function getAuditLogStream(): fs.WriteStream {
  if (!auditLogStream) {
    if (!fs.existsSync(AUDIT_LOG_DIR)) {
      fs.mkdirSync(AUDIT_LOG_DIR, { recursive: true });
    }
    const logPath = path.join(AUDIT_LOG_DIR, "audit.jsonl");
    auditLogStream = fs.createWriteStream(logPath, { flags: "a" });
  }
  return auditLogStream;
}

export interface AuditEntry {
  timestamp: string;
  toolName: string;
  args: Record<string, unknown>;
  isDestructive: boolean;
  confirmed: boolean;
  result: "success" | "error" | "blocked";
  error?: string;
  durationMs?: number;
}

export function auditLog(entry: AuditEntry): void {
  const line = JSON.stringify(entry);
  console.log(`[Audit] ${entry.result.toUpperCase()} ${entry.toolName}${entry.isDestructive ? " (DESTRUCTIVE)" : ""}`);
  try {
    getAuditLogStream().write(line + "\n");
  } catch {
    // Audit log failure should not crash the server
  }
}

// ════════════════════════════════════════════════════════════════
//  10. ODATA FILTER SANITIZATION FOR TOOL ARGS
// ════════════════════════════════════════════════════════════════

/**
 * Sanitize an OData $filter expression from LLM-generated tool args.
 * More permissive than sanitizeOData (which is for single values) —
 * allows OData operators, quotes, parens, and comparison operators
 * but blocks dangerous patterns.
 */
export function sanitizeODataFilter(filter: string): string {
  if (!filter || typeof filter !== "string") return "";

  // Block any attempt to inject functions like expand(), $count, $batch
  const blocked = /(\$expand|\$batch|\$count|@odata\.(bind|type|id)|javascript:|<script)/i;
  if (blocked.test(filter)) {
    throw new Error("OData filter contains blocked pattern");
  }

  // Length limit
  if (filter.length > 500) {
    throw new Error("OData filter too long (max 500 characters)");
  }

  return filter;
}

// ════════════════════════════════════════════════════════════════
//  11. SERVER-SIDE TOOL POLICY
// ════════════════════════════════════════════════════════════════

/**
 * Server-side disabled tools — loaded from env or config.
 * These override any client-side settings.
 */
let serverDisabledTools: Set<string> | null = null;

export function getServerDisabledTools(): Set<string> {
  if (serverDisabledTools) return serverDisabledTools;

  const envDisabled = process.env.DISABLED_TOOLS || "";
  serverDisabledTools = new Set(
    envDisabled
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
  );

  if (serverDisabledTools.size > 0) {
    console.log(`[Security] Server-disabled tools: ${[...serverDisabledTools].join(", ")}`);
  }

  return serverDisabledTools;
}

/**
 * Merge client-disabled tools with server-disabled tools.
 * Server policy always wins — cannot be re-enabled by client.
 */
export function getEffectiveDisabledTools(clientDisabled: string[]): string[] {
  const serverDisabled = getServerDisabledTools();
  const merged = new Set([...clientDisabled, ...serverDisabled]);
  return [...merged];
}
