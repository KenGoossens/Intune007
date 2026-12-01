/**
 * PowerShell Script Quality Validator for Intune007
 *
 * Provides multi-layer validation for AI-generated PowerShell scripts:
 *
 *  1. **PowerShell AST Validation** — Invokes PowerShell's native parser via
 *     child process to catch syntax errors, missing closing braces, bad
 *     variable references, etc.  Zero false positives because it uses
 *     the same parser the runtime uses.
 *
 *  2. **Pester Test Scaffolding** — Generates a Pester v5 test that verifies
 *     structural correctness (valid PowerShell, correct exit‑code contract,
 *     presence of error handling) and executes it in a sandboxed session
 *     with -NoProfile -ExecutionPolicy Bypass.
 *
 *  3. **Combined validateScript()** — Runs both layers and returns a unified
 *     result that the deploy flow can use to gate deployment.
 *
 * Called by executor.ts before deploy_remediation_script reaches Intune.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import path from "path";
import os from "os";

const execFileAsync = promisify(execFile);

// ════════════════════════════════════════════════════════════════
//  PowerShell host discovery
// ════════════════════════════════════════════════════════════════

/**
 * PowerShell hosts to try, in order. Windows PowerShell ships with Windows,
 * so it goes first there; everywhere else only PowerShell 7 (`pwsh`) exists.
 * Both understand the parser API and Pester 5 that the checks below use.
 */
const POWERSHELL_CANDIDATES =
  process.platform === "win32" ? ["powershell.exe", "pwsh"] : ["pwsh", "powershell"];

let powerShellLookup: Promise<string | null> | undefined;

function isNotFound(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const msg = String(e?.message ?? err);
  return e?.code === "ENOENT" || msg.includes("ENOENT") || msg.includes("not recognized");
}

/**
 * The first PowerShell host that actually starts, or null when none does.
 * Probed once per process: the answer only changes when PowerShell is
 * installed or removed, which needs a restart to pick up anyway.
 */
export function findPowerShell(): Promise<string | null> {
  powerShellLookup ??= (async () => {
    for (const candidate of POWERSHELL_CANDIDATES) {
      try {
        await execFileAsync(candidate, ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], {
          timeout: 15_000,
        });
        return candidate;
      } catch (err: unknown) {
        if (!isNotFound(err)) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[ScriptValidator] ${candidate} is installed but failed to start: ${msg.substring(0, 200)}`);
        }
      }
    }
    console.warn(
      `[ScriptValidator] No PowerShell host found (tried ${POWERSHELL_CANDIDATES.join(", ")}) — AST and Pester checks will be skipped`
    );
    return null;
  })();
  return powerShellLookup;
}

const NO_POWERSHELL = `PowerShell not found on the server (tried ${POWERSHELL_CANDIDATES.join(", ")})`;

/** A check either ran and produced a value, or was skipped for a reason. */
export type CheckOutcome<T> = { ran: true; value: T } | { ran: false; reason: string };

// ════════════════════════════════════════════════════════════════
//  Types
// ════════════════════════════════════════════════════════════════

export interface ValidationPhase {
  name: string;
  status: "passed" | "failed" | "skipped" | "warning" | "pending";
  duration?: number;
  details?: string;
}

export interface ScriptValidationResult {
  valid: boolean;
  /** AST-level syntax errors found by PowerShell parser */
  syntaxErrors: string[];
  /** Pester test results (empty if Pester is unavailable) */
  pesterResults: PesterResult[];
  /** Human-readable summary */
  summary: string;
  /** Pipeline phases with individual status and timing */
  phases: ValidationPhase[];
}

export interface PesterResult {
  name: string;
  passed: boolean;
  message?: string;
}

// ════════════════════════════════════════════════════════════════
//  1. PowerShell AST Validation
// ════════════════════════════════════════════════════════════════

/**
 * Parse a PowerShell script using the native PowerShell AST parser.
 * Returns the syntax error messages (empty = valid script), or a skip
 * reason when no PowerShell host is available to parse with.
 */
export async function validatePowerShellSyntax(script: string): Promise<CheckOutcome<string[]>> {
  const shell = await findPowerShell();
  if (!shell) return { ran: false, reason: NO_POWERSHELL };

  // Write script to a temp file so we can parse it without injection risk
  const tmpDir = os.tmpdir();
  const tmpFile = path.join(tmpDir, `intune007_validate_${Date.now()}.ps1`);

  try {
    fs.writeFileSync(tmpFile, script, "utf-8");

    // Use PowerShell's parser to check for syntax errors.
    // [System.Management.Automation.Language.Parser]::ParseFile returns
    // (AST, tokens, errors). We only care about errors.
    const psCommand = `
$errors = $null
$tokens = $null
[System.Management.Automation.Language.Parser]::ParseFile(
  '${tmpFile.replace(/'/g, "''")}',
  [ref]$tokens,
  [ref]$errors
) | Out-Null
if ($errors.Count -gt 0) {
  foreach ($e in $errors) {
    Write-Output "ERROR: $($e.Message) (Line $($e.Extent.StartLineNumber), Col $($e.Extent.StartColumnNumber))"
  }
  exit 1
} else {
  Write-Output "OK"
  exit 0
}
`;

    // exit 1 (syntax errors found) rejects with stdout attached, so read it
    // from the error as well as from a clean exit.
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(shell, [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy", "Bypass",
        "-Command", psCommand,
      ], { timeout: 15_000 }));
    } catch (err: unknown) {
      const out = (err as { stdout?: unknown } | null)?.stdout;
      if (typeof out !== "string" || !out.includes("ERROR:")) throw err;
      stdout = out;
    }

    const output = stdout.trim();
    if (output === "OK") return { ran: true, value: [] };

    // Extract error lines
    return {
      ran: true,
      value: output
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("ERROR:")),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isNotFound(err)) return { ran: false, reason: NO_POWERSHELL };
    return { ran: true, value: [`AST validation failed: ${msg.substring(0, 200)}`] };
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore cleanup errors */ }
  }
}

// ════════════════════════════════════════════════════════════════
//  2. Pester Test Scaffolding & Execution
// ════════════════════════════════════════════════════════════════

/**
 * Generate a Pester v5 test for a remediation script pair and run it.
 * Tests structural correctness only — does NOT execute the actual
 * remediation logic (safe to run on any machine).
 */
export async function runPesterTests(
  detectionScript: string,
  remediationScript: string,
  displayName: string
): Promise<CheckOutcome<PesterResult[]>> {
  const shell = await findPowerShell();
  if (!shell) return { ran: false, reason: NO_POWERSHELL };

  const pesterMissing = `Pester 5 is not installed for ${shell} (Install-Module Pester -MinimumVersion 5.0)`;
  const tmpDir = path.join(os.tmpdir(), `intune007_pester_${Date.now()}`);
  const detectionFile = path.join(tmpDir, "Detection.ps1");
  const remediationFile = path.join(tmpDir, "Remediation.ps1");
  const testFile = path.join(tmpDir, "ScriptQuality.Tests.ps1");
  const resultFile = path.join(tmpDir, "results.json");

  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(detectionFile, detectionScript, "utf-8");
    fs.writeFileSync(remediationFile, remediationScript, "utf-8");

    // Build the Pester test file
    const pesterTest = generatePesterTest(
      detectionFile,
      remediationFile,
      displayName
    );
    fs.writeFileSync(testFile, pesterTest, "utf-8");

    // Run Pester with JSON output
    const psCommand = `
$ErrorActionPreference = 'Stop'
try {
  Import-Module Pester -MinimumVersion 5.0 -ErrorAction Stop
} catch {
  Write-Output '{"unavailable":true}'
  exit 0
}
$config = New-PesterConfiguration
$config.Run.Path = '${testFile.replace(/\\/g, "\\\\").replace(/'/g, "''")}'
$config.Run.PassThru = $true
$config.Output.Verbosity = 'None'
$result = Invoke-Pester -Configuration $config
$tests = @()
foreach ($t in $result.Tests) {
  $tests += @{
    Name   = $t.Name
    Passed = ($t.Result -eq 'Passed')
    Message = if ($t.Result -ne 'Passed') { $t.ErrorRecord.Exception.Message } else { '' }
  }
}
ConvertTo-Json -InputObject @($tests) -Depth 3 | Out-File -Encoding utf8 '${resultFile.replace(/\\/g, "\\\\").replace(/'/g, "''")}'
`;

    const { stdout } = await execFileAsync(shell, [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy", "Bypass",
      "-Command", psCommand,
    ], { timeout: 30_000 });

    if (stdout.includes('"unavailable":true')) return { ran: false, reason: pesterMissing };

    // Read results
    if (!fs.existsSync(resultFile)) return { ran: false, reason: pesterMissing };

    // Windows PowerShell writes UTF-8 with a BOM; pwsh writes it without.
    const raw = fs.readFileSync(resultFile, "utf-8").replace(/^﻿/, "").trim();
    const parsed = JSON.parse(raw);
    const tests = Array.isArray(parsed) ? parsed : [parsed];
    return {
      ran: true,
      value: tests.map((t: { Name: string; Passed: boolean; Message?: string }) => ({
        name: t.Name,
        passed: t.Passed,
        message: t.Message || undefined,
      })),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isNotFound(err)) return { ran: false, reason: NO_POWERSHELL };
    return { ran: true, value: [{ name: "Pester execution", passed: false, message: msg.substring(0, 200) }] };
  } finally {
    // Cleanup temp files
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Generate a Pester v5 test file for structural validation of
 * detection + remediation scripts.
 */
function generatePesterTest(
  detectionFile: string,
  remediationFile: string,
  displayName: string
): string {
  // Escape backslashes for PowerShell string literal
  const detPath = detectionFile.replace(/\\/g, "\\\\");
  const remPath = remediationFile.replace(/\\/g, "\\\\");

  return `
Describe "Script Quality: ${displayName.replace(/"/g, '`"')}" {

  Context "Detection Script" {
    It "Should have valid PowerShell syntax" {
      $errors = $null
      [System.Management.Automation.Language.Parser]::ParseFile(
        "${detPath}", [ref]$null, [ref]$errors
      ) | Out-Null
      $errors.Count | Should -Be 0 -Because "Detection script must be syntactically valid"
    }

    It "Should contain exit statements" {
      $content = Get-Content "${detPath}" -Raw
      $content | Should -Match 'exit\\s+[01]' -Because "Detection scripts must exit with 0 (compliant) or 1 (non-compliant)"
    }

    It "Should contain error handling" {
      $content = Get-Content "${detPath}" -Raw
      $content | Should -Match '(try|catch|\\$ErrorActionPreference)' -Because "Detection scripts should include error handling"
    }

    It "Should not exceed 200KB" {
      (Get-Item "${detPath}").Length | Should -BeLessOrEqual 204800 -Because "Intune has a script size limit"
    }
  }

  Context "Remediation Script" {
    It "Should have valid PowerShell syntax" {
      $errors = $null
      [System.Management.Automation.Language.Parser]::ParseFile(
        "${remPath}", [ref]$null, [ref]$errors
      ) | Out-Null
      $errors.Count | Should -Be 0 -Because "Remediation script must be syntactically valid"
    }

    It "Should contain exit statements" {
      $content = Get-Content "${remPath}" -Raw
      $content | Should -Match 'exit\\s+[01]' -Because "Remediation scripts must exit with 0 (success) or 1 (failure)"
    }

    It "Should contain error handling" {
      $content = Get-Content "${remPath}" -Raw
      $content | Should -Match '(try|catch|\\$ErrorActionPreference)' -Because "Remediation scripts should include error handling"
    }

    It "Should not exceed 200KB" {
      (Get-Item "${remPath}").Length | Should -BeLessOrEqual 204800 -Because "Intune has a script size limit"
    }
  }
}
`;
}

// ════════════════════════════════════════════════════════════════
//  3. Combined Validation Pipeline
// ════════════════════════════════════════════════════════════════

/**
 * Run the full validation pipeline on a script pair:
 *   1. Security pattern scan (16 regex patterns)
 *   2. AST syntax check (detection + remediation)
 *   3. Pester structural tests
 *
 * Returns a unified result with per-phase timing. If any hard failure
 * is found the result.valid flag is false and deployment should be blocked.
 */
export async function validateScript(
  detectionScript: string,
  remediationScript: string,
  displayName: string
): Promise<ScriptValidationResult> {
  console.log(`[ScriptValidator] Validating "${displayName}"...`);
  const startTime = Date.now();
  const phases: ValidationPhase[] = [];

  // ── Phase 1: Security Pattern Scan ──
  const secStart = Date.now();
  const { scanPowerShellScript } = await import("../security.js");
  const detectionSecurityIssues = scanPowerShellScript(detectionScript);
  const remediationSecurityIssues = scanPowerShellScript(remediationScript);
  const allSecurityIssues = [...detectionSecurityIssues, ...remediationSecurityIssues];
  const secDuration = Date.now() - secStart;

  phases.push({
    name: "Security Pattern Scan",
    status: allSecurityIssues.length > 0 ? "failed" : "passed",
    duration: secDuration,
    details: allSecurityIssues.length > 0
      ? `${allSecurityIssues.length} dangerous pattern(s) detected: ${allSecurityIssues[0]}`
      : "16 patterns checked — no threats detected",
  });

  // ── Phase 2: PowerShell AST Validation ──
  const astStart = Date.now();
  const [detectionSyntax, remediationSyntax] = await Promise.all([
    validatePowerShellSyntax(detectionScript),
    validatePowerShellSyntax(remediationScript),
  ]);
  const astDuration = Date.now() - astStart;

  // Both calls share one PowerShell lookup, so they run or skip together.
  const astSkipReason = detectionSyntax.ran === false ? detectionSyntax.reason : remediationSyntax.ran === false ? remediationSyntax.reason : null;
  const syntaxErrors = [
    ...(detectionSyntax.ran === true ? detectionSyntax.value : []).map((e) => `Detection: ${e}`),
    ...(remediationSyntax.ran === true ? remediationSyntax.value : []).map((e) => `Remediation: ${e}`),
  ];

  phases.push({
    name: "PowerShell AST Validation",
    status: syntaxErrors.length > 0 ? "failed" : astSkipReason ? "warning" : "passed",
    duration: astDuration,
    details: syntaxErrors.length > 0
      ? `${syntaxErrors.length} syntax error(s) found`
      : astSkipReason
        ? `Not run — ${astSkipReason}`
        : "Both scripts parse cleanly",
  });

  // ── Phase 3: Pester Structural Tests ──
  const pesterStart = Date.now();
  let pesterResults: PesterResult[] = [];
  let pesterSkipReason: string | null = null;
  const priorFailed = syntaxErrors.length > 0 || allSecurityIssues.length > 0;
  if (!priorFailed) {
    const outcome = await runPesterTests(detectionScript, remediationScript, displayName);
    if (outcome.ran === true) pesterResults = outcome.value;
    else pesterSkipReason = outcome.reason;
  }
  const pesterDuration = Date.now() - pesterStart;

  const pesterFailures = pesterResults.filter((r) => !r.passed);

  phases.push({
    name: "Pester Structural Tests",
    status: priorFailed
      ? "skipped"
      : pesterSkipReason
        ? "warning"
        : pesterFailures.length > 0
          ? "failed"
          : "passed",
    duration: pesterDuration,
    details: priorFailed
      ? "Skipped — prior phase failed"
      : pesterSkipReason
        ? `Not run — ${pesterSkipReason}`
        : pesterFailures.length > 0
          ? `${pesterFailures.length}/${pesterResults.length} test(s) failed`
          : `${pesterResults.length}/${pesterResults.length} test(s) passed`,
  });

  // ── Phase 4: User Approval Gate ──
  phases.push({
    name: "User Approval Gate",
    status: "pending",
    duration: 0,
    details: "Awaiting user review and approval",
  });

  const valid = syntaxErrors.length === 0 && pesterFailures.length === 0 && allSecurityIssues.length === 0;
  const elapsed = Date.now() - startTime;

  // Build summary
  const parts: string[] = [];
  if (allSecurityIssues.length > 0) {
    parts.push(`${allSecurityIssues.length} security issue(s)`);
  }
  if (syntaxErrors.length > 0) {
    parts.push(`${syntaxErrors.length} syntax error(s)`);
  }
  if (pesterFailures.length > 0) {
    parts.push(`${pesterFailures.length} structural test failure(s)`);
  }
  const notRun = [astSkipReason && "AST validation", !priorFailed && pesterSkipReason && "Pester tests"].filter(Boolean);
  if (valid) {
    parts.push(notRun.length > 0 ? `Passed the checks that ran (not run: ${notRun.join(", ")})` : "All checks passed");
  }

  const summary = `Script validation (${elapsed}ms): ${parts.join(", ")}`;
  console.log(`[ScriptValidator] ${summary}`);

  return { valid, syntaxErrors, pesterResults, summary, phases };
}
