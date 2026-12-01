const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const util = require('node:util');
const vm = require('node:vm');
const ts = require('typescript');

/**
 * The script validator shells out to PowerShell for the AST and Pester
 * checks. It used to call powershell.exe by name, so on a Linux server with
 * only pwsh both checks were skipped — and reported as passed. These tests
 * pin the host fallback order, that a missing host shows up as "not run"
 * rather than a pass, and (against whatever host this machine really has)
 * that syntax errors come back as the parser's own messages.
 */
function loadValidator({ platform = process.platform, execFile = childProcess.execFile } = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/remediation/scriptValidator.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });

  const modules = {
    child_process: { execFile },
    '../security.js': { scanPowerShellScript: () => [] },
  };
  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    require: (name) => (name in modules ? modules[name] : require(name)),
    process: { ...process, platform },
    console: { log() {}, warn() {} },
    Buffer,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(outputText, sandbox, { filename: 'scriptValidator.js' });
  return module.exports;
}

/** A fake execFile where only the named hosts exist; records every call. */
function fakeHosts(installed) {
  const calls = [];
  const execFile = () => {
    throw new Error('the validator should only use the promisified form');
  };
  // Like the real one, resolve to { stdout, stderr } when promisified.
  execFile[util.promisify.custom] = async (file) => {
    calls.push(file);
    if (!installed.includes(file)) {
      const err = new Error(`spawn ${file} ENOENT`);
      err.code = 'ENOENT';
      throw err;
    }
    // The AST check prints OK for a clean parse; the probe ignores output.
    return { stdout: 'OK\n', stderr: '' };
  };
  return { execFile, calls };
}

const GOOD = '$ErrorActionPreference = "Stop"\ntry { Write-Output "ok"; exit 0 } catch { exit 1 }\n';

test('falls back to pwsh when powershell.exe is missing on Windows', async () => {
  const { execFile, calls } = fakeHosts(['pwsh']);
  const v = loadValidator({ platform: 'win32', execFile });
  assert.equal(await v.findPowerShell(), 'pwsh');
  const outcome = await v.validatePowerShellSyntax(GOOD);
  assert.deepEqual({ ...outcome, value: [...outcome.value] }, { ran: true, value: [] });
  assert.deepEqual(calls, ['powershell.exe', 'pwsh', 'pwsh']);
});

test('prefers pwsh on Linux and never tries powershell.exe there', async () => {
  const { execFile, calls } = fakeHosts(['pwsh']);
  const v = loadValidator({ platform: 'linux', execFile });
  assert.equal(await v.findPowerShell(), 'pwsh');
  assert.ok(!calls.includes('powershell.exe'));
});

test('keeps Windows PowerShell first on Windows when both exist', async () => {
  const { execFile } = fakeHosts(['powershell.exe', 'pwsh']);
  const v = loadValidator({ platform: 'win32', execFile });
  assert.equal(await v.findPowerShell(), 'powershell.exe');
});

test('without any PowerShell, AST and Pester are reported as not run, not passed', async () => {
  const { execFile } = fakeHosts([]);
  const v = loadValidator({ platform: 'linux', execFile });
  const result = await v.validateScript(GOOD, GOOD, 'No shell');

  const byName = Object.fromEntries(result.phases.map((p) => [p.name, p]));
  assert.equal(byName['PowerShell AST Validation'].status, 'warning');
  assert.match(byName['PowerShell AST Validation'].details, /Not run — PowerShell not found/);
  assert.equal(byName['Pester Structural Tests'].status, 'warning');
  assert.match(byName['Pester Structural Tests'].details, /Not run — PowerShell not found/);
  // Graceful degradation: the remaining gates still decide.
  assert.equal(result.valid, true);
  assert.match(result.summary, /not run: AST validation, Pester tests/);
});

// ── Against the real host, when this machine has one (CI's ubuntu image has pwsh) ──

const real = loadValidator();
const realHost = real.findPowerShell();

test('real PowerShell: a clean script parses with no errors', async (t) => {
  if (!(await realHost)) return t.skip('no PowerShell host on this machine');
  const outcome = await real.validatePowerShellSyntax(GOOD);
  assert.equal(outcome.ran, true);
  assert.equal(outcome.value.length, 0);
});

test("real PowerShell: syntax errors come back as the parser's messages", async (t) => {
  if (!(await realHost)) return t.skip('no PowerShell host on this machine');
  const outcome = await real.validatePowerShellSyntax('if ($true) {\n  Write-Output "unclosed"\n');
  assert.equal(outcome.ran, true);
  assert.ok(outcome.value.length > 0, 'expected at least one syntax error');
  for (const line of outcome.value) assert.match(line, /^ERROR: .+\(Line \d+, Col \d+\)$/);
});

test('real PowerShell: Pester runs, or is reported as not installed', async (t) => {
  if (!(await realHost)) return t.skip('no PowerShell host on this machine');
  const outcome = await real.runPesterTests(GOOD, GOOD, 'Real host');
  if (!outcome.ran) {
    assert.match(outcome.reason, /Pester 5 is not installed/);
    return;
  }
  assert.ok(outcome.value.length > 0);
  for (const r of outcome.value) assert.equal(r.passed, true, `${r.name}: ${r.message ?? ''}`);
});
