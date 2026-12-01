const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(relative, modules) {
  const source = fs.readFileSync(path.join(__dirname, '../src', relative), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, console: { log() {}, warn() {}, error() {} }, Date, setTimeout, clearTimeout,
    require(name) { return modules[name] ?? new Proxy({}, { get(_target, key) { return () => { throw new Error(`Unexpected dependency ${name}:${String(key)}`); }; } }); } });
  return exports;
}

const PLAN = {
  summary: { total: 3, ready: 1, choose: 1, conflict: 0, blocked: 1, unsupported: 0, included: 1 },
  settings: [],
  reports: [{ id: 'r1', displayName: 'Baseline' }],
  items: [
    { key: 'r1:a', gpoName: 'Baseline', settingName: 'Camera', status: 'ready', gpoValue: 'Enabled', intuneName: 'Camera', intuneValue: 'Enabled', reason: null, options: null, suggestion: null },
    { key: 'r1:b', gpoName: 'Baseline', settingName: 'DMA policy', status: 'choose', gpoValue: 'Enabled (Block all)', intuneName: 'DMA', intuneValue: null, reason: 'No exact match', options: [{ itemId: 'dma_0', label: 'Block all (Most restrictive)' }], suggestion: 'dma_0' },
    { key: 'r1:c', gpoName: 'Baseline', settingName: 'Inactivity limit', status: 'blocked', gpoValue: '900', intuneName: 'Inactivity', intuneValue: null, reason: 'Would be lost', options: null, suggestion: null },
  ],
};

function executor(service) {
  return load('agent/executor.ts', {
    '../gpoMigration/service.js': service,
    '../security.js': { requiresConfirmation: () => false, sanitizeODataFilter: (v) => v, sanitizeErrorMessage: (v) => v, auditLog() {} },
  });
}

function fakeService(calls) {
  return {
    async resolveReports(refs) {
      const known = { baseline: 'r1', r1: 'r1' };
      return { ids: refs.map((r) => known[r.toLowerCase()]).filter(Boolean), unknown: refs.filter((r) => !known[r.toLowerCase()]) };
    },
    async planMigration() { return PLAN; },
    async listGpoReports() { return [{ id: 'r1', displayName: 'Baseline', supportedSettingsCount: 2, totalSettingsCount: 3, migrationReadiness: 'partial', groupPolicyLastModifiedDateTime: null }]; },
    async createPolicyFromGpos(opts) {
      calls.push(opts);
      return { policyId: 'p1', name: opts.name, settingCount: 1, verification: { ok: true, checked: 1, missing: [], unexpected: [] }, plan: PLAN.summary };
    },
  };
}

test('analysis puts a summary first, then what needs the admin, then ready items', async () => {
  const api = executor(fakeService([]));
  const result = await api.executeTool('analyze_gpo_migration', JSON.stringify({ gpos: ['Baseline'] }));
  assert.equal(result.error, undefined);
  assert.equal(result.data[0].status, 'summary');
  assert.match(result.data[0].intune, /1 ready to migrate, 1 need a choice/);
  assert.deepEqual([...result.data.slice(1).map((r) => r.status)], ['needs a choice', 'blocked', 'ready']);
  assert.match(result.data[1].note, /Suggested: "Block all \(Most restrictive\)"/);
});

test('migration leaves "needs a choice" items out unless suggestions are explicitly accepted', async () => {
  const calls = [];
  const api = executor(fakeService(calls));
  await api.executeTool('migrate_gpo_to_settings_catalog', JSON.stringify({ gpos: ['Baseline'], policyName: 'Win11 baseline' }));
  assert.equal(JSON.stringify(calls[0].decisions), '{}');

  await api.executeTool('migrate_gpo_to_settings_catalog', JSON.stringify({ gpos: ['Baseline'], policyName: 'Win11 baseline', acceptSuggestions: true }));
  assert.equal(JSON.stringify(calls[1].decisions), JSON.stringify({ 'r1:b': { option: 'dma_0' } }));
});

test('excluded settings are matched by name, case-insensitively', async () => {
  const calls = [];
  const api = executor(fakeService(calls));
  const result = await api.executeTool('migrate_gpo_to_settings_catalog', JSON.stringify({ gpos: ['Baseline'], policyName: 'X', excludeSettings: ['camera'] }));
  assert.equal(JSON.stringify(calls[0].decisions), JSON.stringify({ 'r1:a': { include: false } }));
  assert.match(result.data[0].verified, /All 1 values match/);
  assert.match(result.data[0].assigned, /^No/);
});

test('an unknown GPO is refused before anything is created', async () => {
  const calls = [];
  const api = executor(fakeService(calls));
  const result = await api.executeTool('migrate_gpo_to_settings_catalog', JSON.stringify({ gpos: ['Baseline', 'Nope'], policyName: 'X' }));
  assert.match(result.error, /Unknown GPO: Nope/);
  assert.equal(calls.length, 0);
});

test('the migration tool requires confirmation; analysis tools are read-only', () => {
  const security = fs.readFileSync(path.join(__dirname, '../src/security.ts'), 'utf8');
  const set = (name) => security.slice(security.indexOf(`export const ${name}`), security.indexOf(']);', security.indexOf(`export const ${name}`)));
  assert.match(set('DESTRUCTIVE_TOOLS'), /"migrate_gpo_to_settings_catalog"/);
  assert.match(set('READONLY_TOOLS'), /"list_gpo_reports"/);
  assert.match(set('READONLY_TOOLS'), /"analyze_gpo_migration"/);
});
