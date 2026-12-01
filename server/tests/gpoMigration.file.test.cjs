const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');
const ts = require('typescript');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '../src/gpoMigration/gpoFile.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, Buffer, RegExp, String, Number, Set, Error, Math,
    require: (name) => {
      if (name === 'node:zlib') return zlib;
      throw new Error(`unexpected require ${name}`);
    },
  });
  return exports;
}
const f = load();

const gpoXml = (name, guid, som = 'contoso.com/Workstations') => `<?xml version="1.0" encoding="utf-16"?>
<GPO xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns="http://www.microsoft.com/GroupPolicy/Settings">
  <Identifier>
    <Identifier xmlns="http://www.microsoft.com/GroupPolicy/Types">{${guid}}</Identifier>
    <Domain xmlns="http://www.microsoft.com/GroupPolicy/Types">contoso.com</Domain>
  </Identifier>
  <Name>${name}</Name>
  <LinksTo><SOMName>Workstations</SOMName><SOMPath>${som}</SOMPath></LinksTo>
  <Computer><ExtensionData><Name>Registry</Name></ExtensionData></Computer>
</GPO>`;

const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);

/** A real ZIP (deflate) with the given files. */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('a GPMC report saved as UTF-16 is read, with name, GPO id and link', () => {
  const [r] = f.readGpoExport('baseline.xml', utf16(gpoXml('Win11 &amp; Edge baseline', '31A9D434-21A8-4B10-9FBA-67FBAF9E5A42')));
  assert.equal(r.name, 'Win11 & Edge baseline');
  assert.equal(r.gpoId, '31a9d434-21a8-4b10-9fba-67fbaf9e5a42');
  assert.equal(r.linkedTo, 'contoso.com/Workstations');
});

test('a Get-GPOReport -All file is split into one report per GPO', () => {
  const inner = (n, g) => gpoXml(n, g).replace(/^<\?xml[^>]*\?>\s*/, '');
  const all = `<?xml version="1.0" encoding="utf-16"?>\n<report xmlns="http://www.microsoft.com/GroupPolicy/Settings">${inner('A', '11111111-1111-1111-1111-111111111111')}${inner('B', '22222222-2222-2222-2222-222222222222')}</report>`;
  const reports = f.readGpoExport('all.xml', utf16(all));
  assert.deepEqual([...reports.map((r) => r.name)], ['A', 'B']);
  assert.match(reports[1].xml, /^<\?xml[^>]*\?>\s*<GPO /);
});

test('a zipped Backup-GPO folder yields its gpreport.xml files and ignores the rest', () => {
  const z = zip([
    ['{AAA}/Backup.xml', '<GroupPolicyBackupScheme/>'],
    ['{AAA}/gpreport.xml', utf16(gpoXml('Zipped one', '33333333-3333-3333-3333-333333333333'))],
    ['{AAA}/DomainSysvol/GPO/Machine/registry.pol', Buffer.from([0x50, 0x52, 0x65, 0x67])],
    ['{BBB}/gpreport.xml', gpoXml('Zipped two', '44444444-4444-4444-4444-444444444444')],
  ]);
  const reports = f.readGpoExport('backup.zip', z);
  assert.deepEqual([...reports.map((r) => r.name)], ['Zipped one', 'Zipped two']);
});

test('the same GPO twice in one upload is kept once', () => {
  const x = gpoXml('Twice', '55555555-5555-5555-5555-555555555555');
  const z = zip([['a/gpreport.xml', x], ['b/gpreport.xml', x]]);
  assert.equal(f.readGpoExport('dupes.zip', z).length, 1);
});

test('files that aren\'t GPO reports get a clear reason', () => {
  assert.throws(() => f.readGpoExport('notes.xml', Buffer.from('<notes/>')), /isn't a GPO report/);
  assert.throws(() => f.readGpoExport('registry.pol', Buffer.from('PReg\u0001')), /Registry\.pol/);
  assert.throws(() => f.readGpoExport('empty.xml', Buffer.alloc(0)), /empty/);
  assert.throws(() => f.readGpoExport('x.zip', zip([['readme.txt', 'hi']])), /No GPO reports/);
  assert.throws(() => f.readGpoExport('broken.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])), /damaged|isn't a ZIP/);
});
