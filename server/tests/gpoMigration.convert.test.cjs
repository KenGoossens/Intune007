const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

/**
 * Each case below reproduces something the live Graph API showed during the
 * GPO migration spike (Windows 11 baseline, Defender and WSUS GPOs). The
 * converter is pure, so these pin its decisions without a tenant.
 */
function load() {
  const source = fs.readFileSync(path.join(__dirname, '../src/gpoMigration/convert.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, JSON, Map, Set, Number, String, Error, Array, Object });
  return exports;
}
const c = load();
/** Values from the sandbox have its own prototypes; compare by content. */
const plain = (v) => JSON.parse(JSON.stringify(v));

const T = '#microsoft.graph.deviceManagementConfiguration';
const choice = (id, options, extra = {}) => ({
  id, '@odata.type': `${T}ChoiceSettingDefinition`, displayName: extra.displayName ?? id,
  options: options.map(([suffix, label, value, more = {}]) => ({ itemId: `${id}_${suffix}`, displayName: label, optionValue: { value }, ...more })),
  ...extra,
});
const onOff = (id, extra) => choice(id, [['0', 'Disabled', 0], ['1', 'Enabled', 1]], extra);
const row = (id, settingName, settingValue, extra = {}) => ({
  id, settingName, settingValue, mdmSupportedState: 'supported', settingScope: 'device', ...extra,
});
const gpo = (mappings, reportId = 'r1', gpoName = 'Baseline') => ({ reportId, gpoName, mappings });
const plan = (inputs, defs, decisions) => c.buildPlan(Array.isArray(inputs) ? inputs : [inputs], defs, decisions);
const item = (p, id) => p.items.find((i) => i.key.endsWith(`:${id}`));

test('Microsoft\'s definition id wins; the OMA-URI derivation is only a fallback', () => {
  assert.equal(c.definitionIdFor({ intuneSettingDefinitionId: 'vendor_msft_firewall_x', mdmSettingUri: './Device/Vendor/MSFT/Firewall/X' }), 'vendor_msft_firewall_x');
  assert.equal(
    c.definitionIdFor({ mdmSettingUri: './Device/Vendor/MSFT/Policy/Config/MSSecurityGuide/NetBTNodeTypeConfiguration' }),
    'device_vendor_msft_policy_config_mssecurityguide_netbtnodetypeconfiguration'
  );
  assert.equal(c.definitionIdFor({}), null);
});

test('an on/off GPO setting converts exactly', () => {
  const d = onOff('cam');
  const p = plan(gpo([row('a', 'Prevent enabling lock screen camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })]), [d]);
  assert.equal(item(p, 'a').status, 'ready');
  assert.equal(p.settings.length, 1);
  assert.equal(p.settings[0].settingInstance.choiceSettingValue.value, 'cam_1');
});

test('"Enabled" never lands on a third option that happens to have value 1 (Kernel DMA Protection)', () => {
  const d = choice('dma', [['0', 'Block all (Most restrictive)', 0], ['1', 'Only after log in/screen unlock', 1], ['2', 'Allow all (Least restrictive)', 2]]);
  const p = plan(gpo([row('a', 'Enumeration policy', 'Enabled', { intuneSettingDefinitionId: 'dma' })]), [d]);
  assert.equal(item(p, 'a').status, 'choose');
  assert.equal(p.settings.length, 0, 'nothing is written until the admin chooses');
});

test('opposite wording never inverts silently: "Turn off consumer experiences = Enabled" asks, suggesting Block', () => {
  const d = choice('consumer', [['0', 'Block', 0], ['1', 'Allow', 1]], { displayName: 'Allow Windows Consumer Features' });
  const p = plan(gpo([row('a', 'Turn off Microsoft consumer experiences', 'Enabled', { intuneSettingDefinitionId: 'consumer' })]), [d]);
  const it = item(p, 'a');
  assert.equal(it.status, 'choose');
  assert.equal(it.suggestion, 'consumer_0');
  assert.match(it.reason, /opposite way/);
  assert.equal(p.settings.length, 0);
});

test('same wording maps directly, including camelCase GPO names (firewall DisableNotifications)', () => {
  const allow = choice('wifi', [['0', 'Block', 0], ['1', 'Allow', 1]], { displayName: 'Allow Auto Connect To Wi Fi Sense Hotspots' });
  const notif = choice('notif', [['false', 'False', 'false'], ['true', 'True', 'true']], { displayName: 'Disable Inbound Notifications' });
  const p = plan(gpo([
    row('a', 'Allow Windows to automatically connect to suggested open hotspots', 'Disabled', { intuneSettingDefinitionId: 'wifi' }),
    row('b', 'DomainProfile/DisableNotifications', 'True', { intuneSettingDefinitionId: 'notif' }),
  ]), [allow, notif]);
  assert.equal(item(p, 'a').status, 'ready');
  assert.equal(p.settings[0].settingInstance.choiceSettingValue.value, 'wifi_0');
  assert.equal(item(p, 'b').status, 'ready');
  assert.equal(p.settings[1].settingInstance.choiceSettingValue.value, 'notif_true');
});

test('ADMX-backed Enabled/Disabled carries over whatever the wording', () => {
  const d = onOff('cam', { displayName: 'Prevent enabling lock screen camera' });
  const p = plan(gpo([row('a', 'Prevent enabling lock screen camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })]), [d]);
  assert.equal(item(p, 'a').status, 'ready');
});

test('string on/off options ("true"/"false") accept Enabled', () => {
  const d = choice('spoof', [['false', 'false', 'false'], ['true', 'true', 'true']]);
  const p = plan(gpo([row('a', 'Configure enhanced anti-spoofing', 'Enabled', { intuneSettingDefinitionId: 'spoof' })]), [d]);
  assert.equal(item(p, 'a').status, 'ready');
  assert.equal(p.settings[0].settingInstance.choiceSettingValue.value, 'spoof_true');
});

test('a folded ADMX dropdown label becomes a suggestion, not an automatic answer', () => {
  const d = choice('dma', [['0', 'Block all (Most restrictive)', 0], ['1', 'Only after log in/screen unlock', 1], ['2', 'Allow all (Least restrictive)', 2]]);
  const rows = [
    row('p', 'Enumeration policy for external devices', 'Enabled', { intuneSettingDefinitionId: 'dma', childIdList: ['k'] }),
    row('k', 'Enumeration policy for external devices/Enumeration policy', 'Block all', { parentId: 'p' }),
  ];
  const p = plan(gpo(rows), [d]);
  const it = item(p, 'p');
  assert.equal(it.status, 'choose');
  assert.equal(it.suggestion, 'dma_0');
  assert.equal(it.options.length, 3);
  assert.equal(p.items.length, 1, 'the child row is part of its parent, not a separate item');

  const decided = plan(gpo(rows), [d], { 'r1:p': { option: 'dma_0' } });
  assert.equal(item(decided, 'p').status, 'ready');
  assert.equal(item(decided, 'p').chosenOption, 'dma_0');
  assert.equal(decided.settings[0].settingInstance.choiceSettingValue.value, 'dma_0');
});

test('a decision can\'t override a setting that converts exactly', () => {
  const d = onOff('cam');
  const p = plan(gpo([row('a', 'Camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })]), [d], { 'r1:a': { option: 'cam_0' } });
  assert.equal(p.settings[0].settingInstance.choiceSettingValue.value, 'cam_1');
});

test('a number that Intune only knows as on/off is blocked, never collapsed (Machine inactivity limit = 900)', () => {
  const d = onOff('inactivity');
  const p = plan(gpo([row('a', 'Interactive logon: Machine inactivity limit', '900', { intuneSettingDefinitionId: 'inactivity', settingValueType: 'UInt32' })]), [d]);
  assert.equal(item(p, 'a').status, 'blocked');
  assert.match(item(p, 'a').reason, /900/);
  assert.equal(p.settings.length, 0);
});

test('ADMX parent with a matching child is nested under the chosen option (SMB v1 driver)', () => {
  const parent = choice('smb', [['0', 'Disabled', 0], ['1', 'Enabled', 1, { dependedOnBy: [{ dependedOnBy: 'smb_drv' }] }]]);
  const child = choice('smb_drv', [['4', 'Disable driver (recommended)', '4'], ['3', 'Manual start', '3']]);
  const rows = [
    row('p', 'Configure SMB v1 client driver', 'Enabled', { intuneSettingDefinitionId: 'smb', childIdList: ['k'] }),
    row('k', 'Configure SMB v1 client driver/Configure MrxSmb10 driver', '4', { intuneSettingDefinitionId: 'smb_drv', parentId: 'p' }),
  ];
  const p = plan(gpo(rows), [parent, child]);
  assert.equal(item(p, 'p').status, 'ready');
  const inst = p.settings[0].settingInstance;
  assert.equal(inst.choiceSettingValue.value, 'smb_1');
  assert.equal(inst.choiceSettingValue.children[0].choiceSettingValue.value, 'smb_drv_4');
});

test('a child that doesn\'t belong under the chosen option blocks the setting', () => {
  const parent = choice('ss', [['0', 'Disabled', 0], ['1', 'Enabled', 1, { dependedOnBy: [{ dependedOnBy: 'ss_other' }] }]]);
  const rows = [
    row('p', 'Configure SmartScreen', 'Enabled', { intuneSettingDefinitionId: 'ss', childIdList: ['k'] }),
    row('k', 'Configure SmartScreen/Pick one', 'Warn', { intuneSettingDefinitionId: 'ss_pick', parentId: 'p' }),
  ];
  const p = plan(gpo(rows), [parent]);
  assert.equal(item(p, 'p').status, 'blocked');
});

test('a setting Intune nests under a parent the GPO sets is nested there (firewall profiles)', () => {
  const enable = choice('fw_enable', [['false', 'false', 'false'], ['true', 'true', 'true']]);
  const inbound = choice('fw_inbound', [['0', 'Allow', 0], ['1', 'Block', 1]], {
    rootDefinitionId: 'fw_enable',
  });
  inbound.options.forEach((o) => { o.dependentOn = [{ dependentOn: 'fw_enable_true', parentSettingId: 'fw_enable' }]; });
  const rows = [
    row('e', 'DomainProfile/EnableFirewall', 'True', { intuneSettingDefinitionId: 'fw_enable' }),
    row('i', 'DomainProfile/DefaultInboundAction', '1', { intuneSettingDefinitionId: 'fw_inbound' }),
  ];
  const p = plan(gpo(rows), [enable, inbound]);
  assert.equal(item(p, 'i').status, 'ready');
  assert.equal(p.settings.length, 1, 'nested, not a second top-level setting');
  assert.equal(p.settings[0].settingInstance.choiceSettingValue.children[0].settingDefinitionId, 'fw_inbound');
});

test('a setting whose required parent the GPO doesn\'t set is blocked, not given an invented parent (consumer experiences)', () => {
  const consumer = choice('consumer', [['0', 'Block', 0], ['1', 'Allow', 1]], { rootDefinitionId: 'user_spotlight' });
  consumer.options.forEach((o) => { o.dependentOn = [{ dependentOn: 'user_spotlight_1', parentSettingId: 'user_spotlight' }]; });
  const p = plan(gpo([row('a', 'Turn off Microsoft consumer experiences', '0', { intuneSettingDefinitionId: 'consumer' })]), [consumer]);
  assert.equal(item(p, 'a').status, 'blocked');
  assert.match(item(p, 'a').reason, /doesn't set/);
  assert.equal(p.settings.length, 0);
});

test('an empty user-rights list is blocked (Intune rejects it)', () => {
  const d = { id: 'right', '@odata.type': `${T}SimpleSettingCollectionDefinition`, valueDefinition: { '@odata.type': `${T}StringSettingValueDefinition` } };
  const p = plan(gpo([
    row('a', 'SeCreatePermanentPrivilege', '[]', { intuneSettingDefinitionId: 'right' }),
    row('b', 'SeBackupPrivilege', '["BUILTIN\\\\Administrators"]', { intuneSettingDefinitionId: 'right2' }),
  ]), [d, { ...d, id: 'right2' }]);
  assert.equal(item(p, 'a').status, 'blocked');
  assert.equal(item(p, 'b').status, 'ready');
  assert.deepEqual(p.settings[0].settingInstance.simpleSettingCollectionValue.map((v) => v.value), ['BUILTIN\\Administrators']);
});

test('quoted strings are unquoted and integers are range-checked', () => {
  const sddl = { id: 'sam', '@odata.type': `${T}SimpleSettingDefinition`, valueDefinition: { '@odata.type': `${T}StringSettingValueDefinition` } };
  const port = { id: 'port', '@odata.type': `${T}SimpleSettingDefinition`, valueDefinition: { '@odata.type': `${T}IntegerSettingValueDefinition`, minimumValue: 0, maximumValue: 65535 } };
  const p = plan(gpo([
    row('a', 'Restrict clients allowed to make remote calls to SAM', '"O:BAG:BAD:(A;;RC;;;BA)"', { intuneSettingDefinitionId: 'sam' }),
    row('b', 'RPC over TCP port', '70000', { intuneSettingDefinitionId: 'port' }),
  ]), [sddl, port]);
  assert.equal(p.settings[0].settingInstance.simpleSettingValue.value, 'O:BAG:BAD:(A;;RC;;;BA)');
  assert.equal(item(p, 'b').status, 'blocked');
});

test('unsupported and deprecated settings are listed, never written', () => {
  const p = plan(gpo([
    row('a', 'Old thing', '1', { mdmSupportedState: 'unsupported' }),
    row('b', 'Older thing', '1', { mdmSupportedState: 'deprecated' }),
  ]), []);
  assert.deepEqual(plain(p.items.map((i) => i.status)), ['unsupported', 'unsupported']);
  assert.match(item(p, 'b').reason, /Deprecated/);
  assert.equal(p.settings.length, 0);
});

test('a setting with several sub-options Intune splits differently is blocked (WSUS automatic updates)', () => {
  const d = choice('au', [['0', 'Notify', 0], ['1', 'Auto install', 1], ['2', 'Auto install and restart', 2]]);
  const rows = [
    row('p', 'Configure Automatic Updates', 'Enabled', { intuneSettingDefinitionId: 'au', childIdList: ['k1', 'k2'] }),
    row('k1', 'Configure Automatic Updates/Configure automatic updating:', '4', { parentId: 'p' }),
    row('k2', 'Configure Automatic Updates/Scheduled install day:', '0', { parentId: 'p' }),
  ];
  const p = plan(gpo(rows), [d]);
  assert.equal(item(p, 'p').status, 'blocked');
  assert.match(item(p, 'p').gpoValue, /Scheduled install day/);
});

test('two GPOs with the same value: one is kept, no conflict', () => {
  const d = onOff('cam');
  const p = plan([
    gpo([row('a', 'Camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })], 'r1', 'GPO A'),
    gpo([row('a', 'Camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })], 'r2', 'GPO B'),
  ], [d]);
  assert.equal(p.settings.length, 1);
  assert.equal(p.summary.conflict, 0);
  assert.equal(p.items.find((i) => i.reportId === 'r2').included, false);
});

test('two GPOs with different values conflict until one is left out', () => {
  const d = onOff('cam');
  const inputs = [
    gpo([row('a', 'Camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })], 'r1', 'GPO A'),
    gpo([row('a', 'Camera', 'Disabled', { intuneSettingDefinitionId: 'cam' })], 'r2', 'GPO B'),
  ];
  const p = plan(inputs, [d]);
  assert.equal(p.summary.conflict, 2);
  assert.equal(p.settings.length, 0, 'a conflicted setting is never written');

  const resolved = plan(inputs, [d], { 'r2:a': { include: false } });
  assert.equal(resolved.summary.conflict, 0);
  assert.equal(resolved.settings.length, 1);
  assert.equal(resolved.settings[0].settingInstance.choiceSettingValue.value, 'cam_1');
});

test('the admin can leave a ready setting out', () => {
  const d = onOff('cam');
  const p = plan(gpo([row('a', 'Camera', 'Enabled', { intuneSettingDefinitionId: 'cam' })]), [d], { 'r1:a': { include: false } });
  assert.equal(p.settings.length, 0);
  assert.equal(p.summary.included, 0);
});

test('firewall rules and AppLocker are sent to Endpoint security, not treated as conflicting settings', () => {
  const name = { id: 'vendor_msft_firewall_mdmstore_firewallrules_{firewallrulename}_name', '@odata.type': `${T}SimpleSettingDefinition`, valueDefinition: {} };
  const p = plan(gpo([
    row('a', 'FirewallRules/1/Name', 'Cisco AnyConnect', { intuneSettingDefinitionId: name.id }),
    row('b', 'FirewallRules/2/Name', 'DHCP', { intuneSettingDefinitionId: name.id }),
    row('c', 'Executable rules', '...', { mdmSettingUri: './Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/Grouping/EXE/Policy' }),
  ]), [name]);
  assert.equal(p.summary.conflict, 0);
  assert.equal(p.summary.unsupported, 3);
  assert.match(item(p, 'a').reason, /Endpoint security > Firewall/);
  assert.match(item(p, 'c').reason, /AppLocker/);
  assert.equal(p.settings.length, 0);
  assert.equal(c.definitionIdsNeeded([gpo([row('a', 'FirewallRules/1/Name', 'x', { intuneSettingDefinitionId: name.id })])]).length, 0, 'their definitions aren\'t even fetched');
});

test('a multi-select bitmask splits into its options exactly (firewall IPsec exemptions = 9)', () => {
  const d = {
    id: 'ipsec', '@odata.type': `${T}ChoiceSettingCollectionDefinition`, displayName: 'IPsec Exempt',
    options: [['1', 'Neighbor discovery', 1], ['2', 'ICMP', 2], ['4', 'Router discovery', 4], ['8', 'DHCP', 8]]
      .map(([s, l, v]) => ({ itemId: `ipsec_${s}`, displayName: l, optionValue: { value: v } })),
  };
  const ok = plan(gpo([row('a', 'Global/IPSecExempt', '9', { intuneSettingDefinitionId: 'ipsec' })]), [d]);
  assert.equal(item(ok, 'a').status, 'ready');
  assert.deepEqual([...ok.settings[0].settingInstance.choiceSettingCollectionValue.map((v) => v.value)], ['ipsec_1', 'ipsec_8']);
  assert.equal(item(ok, 'a').intuneValue, 'Neighbor discovery, DHCP');

  const extra = plan(gpo([row('a', 'Global/IPSecExempt', '25', { intuneSettingDefinitionId: 'ipsec' })]), [d]);
  assert.equal(item(extra, 'a').status, 'blocked', '16 is a flag Intune doesn\'t offer');
});

test('verification compares every value, nested ones included', () => {
  const sent = [{ settingInstance: { settingDefinitionId: 'p', choiceSettingValue: { value: 'p_1', children: [{ settingDefinitionId: 'k', simpleSettingValue: { value: 5 } }] } } }];
  assert.deepEqual(plain(c.compareSettings(sent, sent)), { checked: 2, missing: [], unexpected: [] });
  const stored = [{ settingInstance: { settingDefinitionId: 'p', choiceSettingValue: { value: 'p_1', children: [{ settingDefinitionId: 'k', simpleSettingValue: { value: 6 } }] } } }];
  const diff = c.compareSettings(sent, stored);
  assert.equal(diff.missing.length, 1);
  assert.equal(diff.unexpected.length, 1);
});
