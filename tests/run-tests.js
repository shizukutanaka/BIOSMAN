// BIOSMAN logic tests — node tests/run-tests.js [path-to-index.html]
// Zero dependencies. Exercises version logic and the collector flow
// in vm sandboxes, with stubs for the DOM and Electron.
//
// Sections tagged [baseline] cover behaviour that predates the ASUS
// auto-fetch feature; they must pass against any version of the file.
// Sections tagged [asus] cover the new feature; when run against an
// older index.html the functions are absent and the tests report
// SKIP-ABSENT instead of failing, so a before/after comparison shows
// exactly what the feature added.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const htmlPath = process.argv[2] || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptBlocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const scripts = scriptBlocks.join('\n');

function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  let i = src.indexOf('{', start);
  if (i < 0) return null;
  let depth = 0;
  const begin = i;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return null;
}

const sandbox = { console };
vm.createContext(sandbox);
// Top-level constants the extracted functions close over.
for (const m of scripts.matchAll(/var (ASUS_API_BASE) = "[^"]*";/g)) {
  vm.runInContext(m[0], sandbox);
}
const FN_NAMES = ['normVer', 'tokenizeVer', 'cmpVer', 'extractVersionCandidates', 'asusApiUrl', 'parseAsusBiosResponse',
  'detectVendor', 'parseCollectedDate', 'parseCollected'];
const present = {};
for (const name of FN_NAMES) {
  const src = extractFn(scripts, name);
  present[name] = !!src;
  if (src) vm.runInContext(src, sandbox);
}
const L = sandbox;

let pass = 0, fail = 0, skip = 0;
function ok(cond, name) { if (cond) { pass++; } else { fail++; console.error('FAIL:', name); } }
function section(tag, needs, fn) {
  const missing = needs.filter(n => !present[n]);
  if (missing.length) {
    skip++;
    console.log(`SKIP-ABSENT [${tag}] needs ${missing.join(', ')}`);
    return;
  }
  fn();
}

/* ---------------- [baseline] version comparison ---------------- */
section('baseline', ['cmpVer', 'normVer'], () => {
  const s = (a, b) => Math.sign(L.cmpVer(a, b));
  ok(s('1.9', '1.10') === -1, 'cmpVer: 1.9 < 1.10 (numeric tokens, not string order)');
  ok(s('3886', '4004') === -1, 'cmpVer: 3886 < 4004');
  ok(s('5055', '4004') === 1, 'cmpVer: 5055 > 4004');
  ok(s('4004', '4004') === 0, 'cmpVer: equal');
  ok(s('F12', 'F13') === -1, 'cmpVer: F12 < F13 (letter+number tokens)');
  ok(s('v4004', '4004') === 0, 'cmpVer: leading v is normalised away');
  ok(s('2.0', '10.0') === -1, 'cmpVer: 2.0 < 10.0');
  ok(s('1.0a', '1.0b') === -1, 'cmpVer: 1.0a < 1.0b');
  ok(s('', '1') === -1, 'cmpVer: empty < 1');
  ok(L.normVer(' V1.2 ') === '1.2', 'normVer trims and strips leading v');
});

/* ---------------- [baseline] heuristic page extraction ---------------- */
section('baseline', ['extractVersionCandidates'], () => {
  const sample = '<html><body><div>BIOS</div><div>Version 4004</div>' +
    '<a href="x">ROG-STRIX-B650E-F-GAMING-WIFI-ASUS-3881.CAP</a></body></html>';
  const cands = L.extractVersionCandidates(sample);
  ok(cands.includes('4004'), 'extractVersionCandidates finds labelled version');
  ok(cands.includes('3881'), 'extractVersionCandidates finds .CAP file version');
});

/* ---------------- [asus] API URL builder ---------------- */
section('asus', ['asusApiUrl'], () => {
  const u = L.asusApiUrl('ROG STRIX B650E-F GAMING WIFI');
  ok(u.startsWith('https://www.asus.com/support/api/product.asmx/GetPDBIOS?'), 'asusApiUrl: official asus.com endpoint');
  ok(u.includes('website=global'), 'asusApiUrl: website=global');
  ok(u.includes('model=ROG%20STRIX%20B650E-F%20GAMING%20WIFI'), 'asusApiUrl: model is URL-encoded');
  ok(u.includes('sitelang=en'), 'asusApiUrl: sitelang=en');
});

/* ---------------- [asus] response parser ---------------- */
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'asus-b650ef.json'), 'utf8'));
const fixtureText = JSON.stringify(fixture);
const failText = fs.readFileSync(path.join(__dirname, 'fixtures', 'asus-fail.json'), 'utf8');

section('asus', ['parseAsusBiosResponse'], () => {
  const r = L.parseAsusBiosResponse(fixtureText);
  ok(r.ok === true, 'parse: real capture parses');
  ok(r.version === '4004', 'parse: latest version from real capture is 4004 (got ' + (r && r.version) + ')');
  ok(r.releaseDate === '2026/09/21', 'parse: release date of latest is 2026/09/21');

  const f = L.parseAsusBiosResponse(failText);
  ok(f.ok === false, 'parse: FAIL response (unknown model) is not ok');

  ok(L.parseAsusBiosResponse('not json at all').ok === false, 'parse: garbage is not ok');
  ok(L.parseAsusBiosResponse('').ok === false, 'parse: empty is not ok');
  ok(L.parseAsusBiosResponse('{"Status":"SUCCESS","Result":{"Obj":[]}}').ok === false,
    'parse: SUCCESS but no BIOS list is not ok');

  // Order independence: the parser must pick the maximum by version
  // order, not trust the row order of the response.
  const shuffled = JSON.parse(fixtureText);
  shuffled.Result.Obj[0].Files.reverse();
  const rs = L.parseAsusBiosResponse(JSON.stringify(shuffled));
  ok(rs.ok && rs.version === '4004', 'parse: reversed file order still yields 4004');

  // The "Firmware" object (Version "-") must never win.
  const fwOnly = JSON.stringify({ Status: 'SUCCESS', Result: { Obj: [fixture.Result.Obj[1]] } });
  ok(L.parseAsusBiosResponse(fwOnly).ok === false, 'parse: Firmware-only response is not ok');

  // Same version twice: the later release date wins.
  const tie = JSON.stringify({ Status: 'SUCCESS', Result: { Obj: [{ Name: 'BIOS', Files: [
    { Version: '3001', ReleaseDate: '2025/01/10' },
    { Version: '3001', ReleaseDate: '2025/03/02' },
    { Version: '2999', ReleaseDate: '2025/06/01' },
  ] }] } });
  const rt = L.parseAsusBiosResponse(tie);
  ok(rt.ok && rt.version === '3001' && rt.releaseDate === '2025/03/02',
    'parse: version tie broken by release date; older version with newer date does not win');

  // A beta-only list still yields its newest version (it is presented
  // as a candidate; a human confirms before anything is recorded).
  const beta = JSON.stringify({ Status: 'SUCCESS', Result: { Obj: [{ Name: 'BIOS', Files: [
    { Version: '3901', ReleaseDate: '2026/08/01', IsRelease: '0' },
  ] }] } });
  const rb = L.parseAsusBiosResponse(beta);
  ok(rb.ok && rb.version === '3901', 'parse: beta-only list yields the beta version as a candidate');
});

/* ---------------- truncation note in version checks ---------------- */
{
  const jaPos = scripts.indexOf('ja: {');
  const enPos = scripts.indexOf('en: {');
  const truncPositions = [...scripts.matchAll(/checkTruncated:/g)].map(m => m.index);
  const truncTexts = [...scripts.matchAll(/checkTruncated:\s*"([^"]+)"/g)].map(m => m[1]);
  ok(jaPos >= 0 && enPos > jaPos && truncPositions.length === 2 &&
    truncPositions[0] > jaPos && truncPositions[0] < enPos && truncPositions[1] > enPos &&
    truncTexts.every(text => text.includes('{board}')),
    'truncation note: ja/en messages exist and name the board like existing check failures');
  ok(/function addTruncationNote\(res, b\)\s*\{[\s\S]*?errors\.push\(t\("checkTruncated"\)/.test(scripts),
    'truncation note: notes are added to the checkMeta warning list without becoming failures');
  ok(/addTruncationNote\(res, b\);\s*var parsed = parseAsusBiosResponse\(res\.text\);/.test(scripts),
    'truncation note: ASUS API checks annotate a truncated successful response before parsing it');
  ok(/addTruncationNote\(res, b\);\s*var base = normVer\(b\.latestVer\)/.test(scripts),
    'truncation note: registered-page checks annotate a truncated successful response before extracting candidates');
}

/* ---------------- USB scan coverage ---------------- */
{
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const rf = scripts.match(/ruleFile:\s*\{[\s\S]*?"ASRock"\s*:\s*"([^"]+)"/);
  const scanExts = mainSrc.match(/\$exts\s*=\s*@\(([^)]*)\)/);
  const ext = rf ? rf[1].split('.').pop().toLowerCase() : '';
  ok(!!(scanExts && ext && scanExts[1].includes("'." + ext + "'")),
    'usb scan: scanner covers the ASRock Flashback file extension taught by the guide');
}

/* ---------------- SHA-256 file verification ---------------- */
{
  const hashSandbox = { console };
  vm.createContext(hashSandbox);
  let hashReady = true;
  for (const name of ['normSha256', 'hashStatusFor', 'flashVendorFor', 'matchScanFile', 'sanitizeImportData']) {
    const src = extractFn(scripts, name);
    if (!src) { hashReady = false; break; }
    vm.runInContext(src, hashSandbox);
  }
  if (!hashReady) {
    skip++;
    console.log('SKIP-ABSENT [hash] needs normSha256, hashStatusFor, flashVendorFor, matchScanFile, sanitizeImportData');
  } else {
    const H = hashSandbox;
    const HASH_A = 'a'.repeat(64);
    const HASH_B = 'b'.repeat(64);
    ok(H.normSha256(HASH_A) === HASH_A, 'sha256: lowercase hex passes through');
    ok(H.normSha256('A'.repeat(64)) === HASH_A, 'sha256: uppercase is normalised to lowercase');
    ok(H.normSha256(' ' + HASH_A.slice(0, 32) + ' ' + HASH_A.slice(32) + ' ') === HASH_A, 'sha256: embedded spaces are stripped');
    ok(H.normSha256('xyz') === '', 'sha256: short non-hex input is rejected');
    ok(H.normSha256('g'.repeat(64)) === '', 'sha256: non-hex 64-char input is rejected');
    ok(H.normSha256('a'.repeat(63)) === '', 'sha256: 63-char input is rejected');
    ok(H.normSha256(null) === '' && H.normSha256(undefined) === '', 'sha256: null/undefined become empty');
    ok(H.hashStatusFor({ fileHash: HASH_A }, { sha256: HASH_A }) === 'match', 'sha256 status: equal hashes match');
    ok(H.hashStatusFor({ fileHash: HASH_A }, { sha256: HASH_B }) === 'mismatch', 'sha256 status: different hashes mismatch');
    ok(H.hashStatusFor({}, { sha256: HASH_A }) === 'unrecorded', 'sha256 status: legacy entry without a hash is unrecorded');
    ok(H.hashStatusFor({ fileHash: 'not-a-hash' }, { sha256: HASH_A }) === 'unrecorded', 'sha256 status: invalid recorded hash counts as unrecorded');
    ok(H.hashStatusFor({ fileHash: HASH_A }, {}) === 'unknown', 'sha256 status: missing scan hash is unknown, not a mismatch');
    ok(H.hashStatusFor({ fileHash: HASH_A.toUpperCase() }, { sha256: HASH_A }) === 'match', 'sha256 status: recorded uppercase hash still matches');
    H.state = { usbs: [{ id: 'u1', fileName: 'TEST.CAP', fileHash: HASH_A, boardId: '' }], boards: [] };
    H.findBoard = () => null;
    H.t = () => ({});
    const m1 = H.matchScanFile({ name: 'test.cap', sha256: HASH_A });
    ok(m1.type === 'recorded' && m1.hashStatus === 'match', 'sha256 match: scan match exposes a matching hash status');
    const m2 = H.matchScanFile({ name: 'test.cap', sha256: HASH_B });
    ok(m2.type === 'recorded' && m2.hashStatus === 'mismatch', 'sha256 match: scan match exposes a mismatching hash status');
    H.state.usbs[0] = { id: 'u1', fileName: 'TEST.CAP', boardId: '' };
    const m3 = H.matchScanFile({ name: 'test.cap', sha256: HASH_A });
    ok(m3.type === 'recorded' && m3.hashStatus === 'unrecorded', 'sha256 match: legacy entry reports unrecorded, keeping old data valid');
    H.uid = () => 'bx';
    const imp = H.sanitizeImportData({ boards: [], usbs: [{ id: 'u9', fileName: 'A.CAP', fileHash: HASH_A }, { id: 'u8', fileName: 'B.CAP' }] });
    ok(imp && imp.usbs[0].fileHash === HASH_A && !('fileHash' in imp.usbs[1]),
      'sha256 import: recorded hashes are preserved, hash-less entries stay hash-less');
  }
}
{
  // Script blocks run in order at page load, and the first render happens
  // before the PC-bridge block is parsed: a helper used by the registry
  // cards or the USB form must not be defined only in a later block.
  const blockOf = (needle) => scriptBlocks.findIndex(s => s.includes(needle));
  const hashBlock = blockOf('function normSha256(');
  ok(hashBlock >= 0 && hashBlock <= blockOf('function renderUsbCard(') && hashBlock <= blockOf('function submitUsbForm('),
    'sha256 order: normSha256 is defined no later than the blocks that call it during initial render');
}

/* ---------------- CIM property scoping ---------------- */
{
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  ok(mainSrc.includes('Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" -Property DeviceID'),
    'cim scope: USB scan fetches only the DeviceID property it uses');
  ok(mainSrc.includes('Get-CimInstance Win32_BaseBoard -Property Manufacturer,Product,Version') &&
    mainSrc.includes('Get-CimInstance Win32_BIOS -Property Manufacturer,SMBIOSBIOSVersion,ReleaseDate'),
    'cim scope: local collector fetches only the board/BIOS properties it uses');
  ok(html.includes('Get-CimInstance Win32_BaseBoard -Property Manufacturer,Product,Version') &&
    html.includes('Get-CimInstance Win32_BIOS -Property Manufacturer,SMBIOSBIOSVersion,ReleaseDate'),
    'cim scope: collector batch fetches only the board/BIOS properties it uses');
  // The two collectors must stay in sync: same -Property list per shared
  // class and the same emitted field names, so a change on one side that
  // is not mirrored on the other fails here.
  const cimProps = (src) => {
    const out = {};
    const re = /Get-CimInstance\s+(Win32_\w+)(?:\s+-Filter\s+"[^"]*")?\s+-Property\s+([A-Za-z,]+)/g;
    let m;
    while ((m = re.exec(src)) !== null) out[m[1]] = m[2];
    return out;
  };
  const batProps = cimProps(html), localProps = cimProps(mainSrc);
  for (const cls of ['Win32_BaseBoard', 'Win32_BIOS']) {
    ok(batProps[cls] && batProps[cls] === localProps[cls],
      'cim sync: ' + cls + ' property list matches between collector batch and local collector');
  }
  const emittedKeys = (src) => {
    const keys = [];
    const re = /'([A-Z_]+)='\s*\+/g;
    let m;
    while ((m = re.exec(src)) !== null) keys.push(m[1]);
    return keys;
  };
  ok(JSON.stringify(emittedKeys(html).filter(k => /^(BASEBOARD|BIOS)_/.test(k))) ===
    JSON.stringify(emittedKeys(mainSrc).filter(k => /^(BASEBOARD|BIOS)_/.test(k))),
    'cim sync: collector batch and local collector emit the same field names in the same order');
}

/* ---------------- storage failure handling ---------------- */
function makeStorageTestSandbox(initial, failSet) {
  const data = Object.assign({}, initial || {});
  const alerts = [];
  const sandbox = {
    console,
    STORAGE_KEY: 'biosman-v1',
    storageLoadFailed: false,
    storageSaveWarned: false,
    state: { lang: 'ja', boards: [], usbs: [] },
    alerts,
    storageData: data,
    alert: msg => alerts.push(msg),
    t: key => key,
    localStorage: {
      getItem(key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
      setItem(key, value) {
        if (failSet) throw new Error('storage unavailable');
        data[key] = String(value);
      }
    }
  };
  vm.createContext(sandbox);
  for (const name of ['loadState', 'saveState']) {
    const src = extractFn(scripts, name);
    if (!src) throw new Error('missing function: ' + name);
    vm.runInContext(src, sandbox);
  }
  return sandbox;
}

{
  const corrupt = '{"boards":[broken';
  const corruptSandbox = makeStorageTestSandbox({ 'biosman-v1': corrupt });
  const loadedCorrupt = corruptSandbox.loadState();
  ok(Array.isArray(loadedCorrupt.boards) && loadedCorrupt.boards.length === 0,
    'storage: corrupt stored JSON falls back to empty boards');
  ok(corruptSandbox.storageData['biosman-v1.backup'] === corrupt,
    'storage: corrupt stored string is preserved under biosman-v1.backup');
  ok(corruptSandbox.storageLoadFailed === true, 'storage: corrupt load sets the warning flag');
  corruptSandbox.saveState();
  ok(corruptSandbox.storageData['biosman-v1.backup'] === corrupt && corruptSandbox.storageData['biosman-v1'] !== corrupt,
    'storage: later save does not overwrite the preserved backup');

  const invalidShape = '{"boards":{},"usbs":[]}';
  const shapeSandbox = makeStorageTestSandbox({ 'biosman-v1': invalidShape });
  const loadedShape = shapeSandbox.loadState();
  ok(Array.isArray(loadedShape.boards) && loadedShape.boards.length === 0 &&
    shapeSandbox.storageData['biosman-v1.backup'] === invalidShape,
    'storage: invalid stored shape falls back cleanly and is backed up');

  const saveSandbox = makeStorageTestSandbox({}, true);
  let saveThrew = false;
  try { saveSandbox.saveState(); } catch (e) { saveThrew = true; }
  ok(!saveThrew, 'storage: saveState does not throw when localStorage.setItem throws');
  ok(saveSandbox.storageSaveWarned === true && saveSandbox.alerts.length === 1 &&
    saveSandbox.alerts[0] === 'storageSaveFailed',
    'storage: save failure sets the warned flag and alerts once');
  saveSandbox.saveState();
  ok(saveSandbox.alerts.length === 1, 'storage: save failure alert is throttled to once per session');

  const boardA = { id: 'board-a', vendor: 'MSI', model: 'Valid Board A', curVer: '1.0' };
  const boardB = { id: 'board-b', vendor: 'ASUS', model: 'Valid Board B', curVer: '2.0' };
  const usbA = { id: 'usb-a', label: 'Valid USB', files: [] };

  const nullBoardRaw = JSON.stringify({ lang: 'en', boards: [boardA, null, boardB], usbs: [] });
  const nullBoardSandbox = makeStorageTestSandbox({ 'biosman-v1': nullBoardRaw });
  const loadedNullBoards = nullBoardSandbox.loadState();
  ok(JSON.stringify(loadedNullBoards.boards) === JSON.stringify([boardA, boardB]),
    'storage: null board entry is dropped and valid boards are kept');
  ok(nullBoardSandbox.storageLoadFailed === true,
    'storage: null board entry sets the warning flag');
  ok(nullBoardSandbox.storageData['biosman-v1.backup'] === nullBoardRaw,
    'storage: original string is backed up when a board entry is dropped');

  const scalarBoardRaw = JSON.stringify({ boards: [boardA, 7, 'bad entry', [], boardB], usbs: [] });
  const scalarBoardSandbox = makeStorageTestSandbox({ 'biosman-v1': scalarBoardRaw });
  const loadedScalarBoards = scalarBoardSandbox.loadState();
  ok(JSON.stringify(loadedScalarBoards.boards) === JSON.stringify([boardA, boardB]) &&
    scalarBoardSandbox.storageLoadFailed === true &&
    scalarBoardSandbox.storageData['biosman-v1.backup'] === scalarBoardRaw,
    'storage: number, string, and array board entries are dropped without discarding valid boards');

  const malformedUsbRaw = JSON.stringify({ boards: [boardA], usbs: [usbA, null, 7, 'bad usb'] });
  const malformedUsbSandbox = makeStorageTestSandbox({ 'biosman-v1': malformedUsbRaw });
  const loadedMalformedUsbs = malformedUsbSandbox.loadState();
  ok(JSON.stringify(loadedMalformedUsbs.boards) === JSON.stringify([boardA]) &&
    JSON.stringify(loadedMalformedUsbs.usbs) === JSON.stringify([usbA]) &&
    malformedUsbSandbox.storageLoadFailed === true &&
    malformedUsbSandbox.storageData['biosman-v1.backup'] === malformedUsbRaw,
    'storage: malformed usb entries are dropped and valid entries are kept');

  const duplicateStorageRaw = JSON.stringify({
    lang: 'en',
    boards: [
      { id: 'dup-board', vendor: 'MSI', model: 'Duplicate Board One' },
      { id: 'dup-board', vendor: 'MSI', model: 'Duplicate Board Two' },
      { id: 'load-board-1', vendor: 'ASUS', model: 'Collision Board' }
    ],
    usbs: [
      { id: 'dup-usb', label: 'Duplicate USB One' },
      { id: 'dup-usb', label: 'Duplicate USB Two' },
      { id: 'load-usb-1', label: 'Collision USB' }
    ]
  });
  const duplicateStorageSandbox = makeStorageTestSandbox({ 'biosman-v1': duplicateStorageRaw });
  const loadedDuplicateStorage = duplicateStorageSandbox.loadState();
  const loadedDuplicateBoardIds = loadedDuplicateStorage.boards.map(b => b.id);
  const loadedDuplicateUsbIds = loadedDuplicateStorage.usbs.map(u => u.id);
  ok(loadedDuplicateBoardIds[0] === 'dup-board' && loadedDuplicateBoardIds[2] === 'load-board-1' &&
    loadedDuplicateBoardIds[1] !== 'dup-board' && new Set(loadedDuplicateBoardIds).size === 3,
    'storage: first duplicate board id is kept and later duplicates receive unique ids');
  ok(loadedDuplicateUsbIds[0] === 'dup-usb' && loadedDuplicateUsbIds[2] === 'load-usb-1' &&
    loadedDuplicateUsbIds[1] !== 'dup-usb' && new Set(loadedDuplicateUsbIds).size === 3,
    'storage: first duplicate usb id is kept and later duplicates receive unique ids');
  const duplicateStorageSandboxAgain = makeStorageTestSandbox({ 'biosman-v1': duplicateStorageRaw });
  const loadedDuplicateStorageAgain = duplicateStorageSandboxAgain.loadState();
  ok(JSON.stringify(loadedDuplicateStorageAgain.boards.map(b => b.id)) === JSON.stringify(loadedDuplicateBoardIds) &&
    JSON.stringify(loadedDuplicateStorageAgain.usbs.map(u => u.id)) === JSON.stringify(loadedDuplicateUsbIds),
    'storage: generated replacement ids are deterministic');
  ok(duplicateStorageSandbox.storageLoadFailed === true &&
    duplicateStorageSandbox.storageData['biosman-v1.backup'] === duplicateStorageRaw,
    'storage: duplicate id repair sets the warning flag and preserves the original string');

  const missingIdRaw = JSON.stringify({
    boards: [{ vendor: 'MSI', model: 'Missing Id Board' }, { id: '', vendor: 'ASUS', model: 'Empty Id Board' }],
    usbs: [{ label: 'Missing Id USB' }, { id: '', label: 'Empty Id USB' }]
  });
  const missingIdSandbox = makeStorageTestSandbox({ 'biosman-v1': missingIdRaw });
  const loadedMissingIds = missingIdSandbox.loadState();
  ok(loadedMissingIds.boards.every(b => typeof b.id === 'string' && b.id.length > 0) &&
    new Set(loadedMissingIds.boards.map(b => b.id)).size === 2,
    'storage: missing and empty board ids are assigned unique ids');
  ok(loadedMissingIds.usbs.every(u => typeof u.id === 'string' && u.id.length > 0) &&
    new Set(loadedMissingIds.usbs.map(u => u.id)).size === 2,
    'storage: missing and empty usb ids are assigned unique ids');
  ok(missingIdSandbox.storageLoadFailed === true &&
    missingIdSandbox.storageData['biosman-v1.backup'] === missingIdRaw,
    'storage: missing id repair sets the warning flag and preserves the original string');

  const badHistoryRaw = JSON.stringify({
    boards: [{ id: 'history-board', vendor: 'MSI', model: 'Bad History Board', history: 'not an array' }],
    usbs: []
  });
  const badHistorySandbox = makeStorageTestSandbox({ 'biosman-v1': badHistoryRaw });
  const loadedBadHistory = badHistorySandbox.loadState();
  ok(Array.isArray(loadedBadHistory.boards[0].history) && loadedBadHistory.boards[0].history.length === 0,
    'storage: non-array board history is normalised to an empty array');
  ok(badHistorySandbox.storageLoadFailed === true &&
    badHistorySandbox.storageData['biosman-v1.backup'] === badHistoryRaw,
    'storage: history normalisation sets the warning flag and preserves the original string');

  const validHistoryEntry = { date: '2026-01-01', from: '1.0', to: '2.0', method: 'usb', note: 'kept' };
  const mixedHistoryRaw = JSON.stringify({
    boards: [{ id: 'mixed-history-board', vendor: 'MSI', model: 'Mixed History Board',
      history: [validHistoryEntry, null, 7, 'bad entry', []] }],
    usbs: []
  });
  const mixedHistorySandbox = makeStorageTestSandbox({ 'biosman-v1': mixedHistoryRaw });
  const loadedMixedHistory = mixedHistorySandbox.loadState();
  ok(JSON.stringify(loadedMixedHistory.boards[0].history) === JSON.stringify([validHistoryEntry]),
    'storage: malformed history entries are dropped and valid history entries are kept');
  ok(mixedHistorySandbox.storageLoadFailed === true &&
    mixedHistorySandbox.storageData['biosman-v1.backup'] === mixedHistoryRaw,
    'storage: malformed history entry repair sets the warning flag and preserves the original string');

  const sparseHistoryRaw = JSON.stringify({
    boards: [{ id: 'sparse-history-board', vendor: 'MSI', model: 'Sparse History Board', history: [{ ver: '1.0' }] }],
    usbs: []
  });
  const sparseHistorySandbox = makeStorageTestSandbox({ 'biosman-v1': sparseHistoryRaw });
  const loadedSparseHistory = sparseHistorySandbox.loadState();
  ok(JSON.stringify(loadedSparseHistory.boards[0].history) === JSON.stringify([{ ver: '1.0' }]) &&
    sparseHistorySandbox.storageLoadFailed === false,
    'storage: sparse object history entries from older data remain unchanged');

  const validRaw = JSON.stringify({ lang: 'en', boards: [boardA, boardB], usbs: [usbA] });
  const validSandbox = makeStorageTestSandbox({ 'biosman-v1': validRaw });
  const loadedValid = validSandbox.loadState();
  ok(JSON.stringify(loadedValid) === validRaw,
    'storage: fully valid stored state loads unchanged');
  ok(validSandbox.storageLoadFailed === false &&
    !Object.prototype.hasOwnProperty.call(validSandbox.storageData, 'biosman-v1.backup'),
    'storage: fully valid stored state does not set the warning flag or write a backup');
}

/* ---------------- JSON import sanitizing ---------------- */
function makeImportTestSandbox() {
  const sandbox = { console };
  vm.createContext(sandbox);
  for (const name of ['uid', 'sanitizeImportData']) {
    const src = extractFn(scripts, name);
    if (!src) throw new Error('missing function: ' + name);
    vm.runInContext(src, sandbox);
  }
  return sandbox;
}

{
  const importSandbox = makeImportTestSandbox();
  const validBoardA = { id: 'board-a', machine: 'Machine A', history: [] };
  const validBoardB = { id: 'board-b', machine: 'Machine B', history: [{ ver: '1.0' }] };
  const validUsbA = { id: 'usb-a', label: 'USB A' };
  const validUsbB = { id: 'usb-b', label: 'USB B' };
  const malformed = {
    boards: [validBoardA, null, 7, 'bad entry', [], validBoardB],
    usbs: [validUsbA, null, 7, 'bad usb', [], validUsbB]
  };
  const sanitizedMalformed = importSandbox.sanitizeImportData(malformed);
  ok(JSON.stringify(sanitizedMalformed.boards) === JSON.stringify([validBoardA, validBoardB]),
    'import: malformed board entries are dropped and valid boards are kept');
  ok(JSON.stringify(sanitizedMalformed.usbs) === JSON.stringify([validUsbA, validUsbB]),
    'import: malformed usb entries are dropped and valid usbs are kept');

  const duplicated = importSandbox.sanitizeImportData({
    boards: [{ id: 'dup-board', history: [] }, { id: 'dup-board', history: [] }, { id: 'other-board', history: [] }],
    usbs: [{ id: 'dup-usb' }, { id: 'dup-usb' }, { id: 'other-usb' }]
  });
  const dupBoardIds = duplicated.boards.map(b => b.id);
  const dupUsbIds = duplicated.usbs.map(u => u.id);
  ok(dupBoardIds[0] === 'dup-board' && dupBoardIds[2] === 'other-board' &&
    dupBoardIds[1] !== 'dup-board' && new Set(dupBoardIds).size === 3,
    'import: first duplicate board id is kept and later duplicates receive unique ids');
  ok(dupUsbIds[0] === 'dup-usb' && dupUsbIds[2] === 'other-usb' &&
    dupUsbIds[1] !== 'dup-usb' && new Set(dupUsbIds).size === 3,
    'import: first duplicate usb id is kept and later duplicates receive unique ids');

  const missingInput = { boards: [{ history: [] }, { id: '', history: [] }], usbs: [{}, { id: '' }] };
  const missing = importSandbox.sanitizeImportData(missingInput);
  ok(missing.boards.every(b => typeof b.id === 'string' && b.id.length > 0) &&
    new Set(missing.boards.map(b => b.id)).size === 2,
    'import: missing and empty board ids are assigned unique ids');
  ok(missing.usbs.every(u => typeof u.id === 'string' && u.id.startsWith('u')) &&
    new Set(missing.usbs.map(u => u.id)).size === 2,
    'import: missing and empty usb ids are assigned unique usb-format ids');
  ok(!Object.prototype.hasOwnProperty.call(missingInput.boards[0], 'id') &&
    !Object.prototype.hasOwnProperty.call(missingInput.usbs[0], 'id'),
    'import: sanitizing does not mutate source entries');

  const history = importSandbox.sanitizeImportData({ boards: [{ id: 'history-board', history: 'not an array' }], usbs: [] });
  ok(Array.isArray(history.boards[0].history) && history.boards[0].history.length === 0,
    'import: non-array board history is normalised to an empty array');

  const validHistoryEntry = { date: '2026-01-01', from: '1.0', to: '2.0', method: 'usb', note: 'kept' };
  const mixedHistory = importSandbox.sanitizeImportData({
    boards: [{ id: 'mixed-history-board', history: [validHistoryEntry, null, 7, 'bad entry', []] }],
    usbs: []
  });
  ok(JSON.stringify(mixedHistory.boards[0].history) === JSON.stringify([validHistoryEntry]),
    'import: malformed history entries are dropped and valid history entries are kept');
  const sparseHistoryInput = { boards: [{ id: 'sparse-history-board', history: [{ ver: '1.0' }] }], usbs: [] };
  const sparseHistoryOutput = importSandbox.sanitizeImportData(sparseHistoryInput);
  ok(JSON.stringify(sparseHistoryOutput.boards[0].history) === JSON.stringify([{ ver: '1.0' }]),
    'import: sparse object history entries from older data remain unchanged');

  const validInput = {
    boards: [{ id: 'valid-board', machine: 'Machine', model: 'Board', history: [{ ver: '1.0', date: '2026-01-01' }] }],
    usbs: [{ id: 'valid-usb', label: 'USB', files: ['bios.cap'] }]
  };
  const validOutput = importSandbox.sanitizeImportData(validInput);
  ok(JSON.stringify(validOutput) === JSON.stringify(validInput),
    'import: fully valid data is unchanged');

  ok(importSandbox.sanitizeImportData({ boards: {} }) === null &&
    importSandbox.sanitizeImportData({ boards: null }) === null &&
    importSandbox.sanitizeImportData({}) === null &&
    importSandbox.sanitizeImportData(null) === null,
    'import: input without an array boards property is rejected');

  const collisionSandbox = makeImportTestSandbox();
  const boardGenerated = ['dup-board', 'replacement-board'];
  collisionSandbox.uid = function(){ return boardGenerated.shift(); };
  const collisionBoards = collisionSandbox.sanitizeImportData({
    boards: [{ id: 'dup-board', history: [] }, { id: 'dup-board', history: [] }],
    usbs: []
  });
  ok(collisionBoards.boards[1].id === 'replacement-board',
    'import: generated board ids that collide with an existing id are regenerated');

  const usbCollisionSandbox = makeImportTestSandbox();
  const usbGenerated = ['bdup-usb', 'breplacement-usb'];
  usbCollisionSandbox.uid = function(){ return usbGenerated.shift(); };
  const collisionUsbs = usbCollisionSandbox.sanitizeImportData({
    boards: [],
    usbs: [{ id: 'udup-usb' }, { id: 'udup-usb' }]
  });
  ok(collisionUsbs.usbs[1].id === 'ureplacement-usb',
    'import: generated usb ids that collide with an existing id are regenerated');
}


/* ---------------- minimum-version guard ---------------- */
{
  const guardSandbox = { console };
  vm.createContext(guardSandbox);
  let guardReady = true;
  for (const name of ['normVer', 'tokenizeVer', 'cmpVer', 'updateTargetAllowed', 'usbTargetRegression', 'usbStatus']) {
    const src = extractFn(scripts, name);
    if (!src) { guardReady = false; break; }
    vm.runInContext(src, guardSandbox);
  }
  if (!guardReady) {
    skip++;
    console.log('SKIP-ABSENT [version-guard] needs normVer, tokenizeVer, cmpVer, updateTargetAllowed, usbTargetRegression, usbStatus');
  } else {
    const G = guardSandbox;
    ok(G.updateTargetAllowed({ curVer: '3001', latestVer: '4004' }) === true,
      'version guard: a newer target is allowed');
    ok(G.updateTargetAllowed({ curVer: '4004', latestVer: '4004' }) === false,
      'version guard: the same version is not an update target');
    ok(G.updateTargetAllowed({ curVer: '4004', latestVer: '3001' }) === false,
      'version guard: an older target is blocked');
    ok(G.updateTargetAllowed({ curVer: '', latestVer: '4004' }) === true,
      'version guard: an unrecorded current version cannot prove regression');
    ok(G.updateTargetAllowed({ curVer: '4004', latestVer: '' }) === false,
      'version guard: an empty target is blocked');
    ok(G.usbTargetRegression({ curVer: '4004', latestVer: '3001' }) === true,
      'version guard: USB preparation with an older target is a regression');
    ok(G.usbTargetRegression({ curVer: '4004', latestVer: '4004' }) === false,
      'version guard: USB preparation with the same version is not a regression');
    ok(G.usbTargetRegression({ curVer: '', latestVer: '3001' }) === false,
      'version guard: USB preparation is not a regression when current is unrecorded');
    G.state = { boards: [{ id: 'b-regression', curVer: '4004', latestVer: '3001' }] };
    G.findBoard = id => G.state.boards.find(b => b.id === id);
    ok(G.usbStatus({ boardId: 'b-regression', biosVer: '3001' }) === 'stale',
      'version guard: a USB matching only an older recorded latest version is not ready');
    const guideRecordSrc = extractFn(scripts, 'guideRecord') || '';
    const renderGuideSrc = extractFn(scripts, 'renderGuide') || '';
    ok(guideRecordSrc.includes('usbTargetRegression') && renderGuideSrc.includes('usbTargetRegression'),
      'version guard: USB preparation UI and recording both consult the regression guard');
  }
}

/* ---------------- SHA-256 mismatch blocks the newer-file path ---------------- */
{
  const scanNotifications = [];
  const scanSandbox = {
    console,
    document: { querySelector: () => null },
    scanResults: [],
    newVerFindings: [],
    pcNotify: function(key, title, body) { scanNotifications.push({ key, title, body }); },
    t: key => key
  };
  vm.createContext(scanSandbox);
  let scanGuardReady = true;
  for (const name of ['normVer', 'tokenizeVer', 'cmpVer', 'rowVersion', 'checkUsbNewer']) {
    const src = extractFn(scripts, name);
    if (!src) { scanGuardReady = false; break; }
    vm.runInContext(src, scanSandbox);
  }
  if (!scanGuardReady) {
    skip++;
    console.log('SKIP-ABSENT [scan-guard] needs normVer, tokenizeVer, cmpVer, rowVersion, checkUsbNewer');
  } else {
    const S = scanSandbox;
    const mismatchBoard = { id: 'b-mismatch', curVer: '3001', machine: 'Mismatch PC', model: 'Board M' };
    const matchBoard = { id: 'b-match', curVer: '3001', machine: 'Match PC', model: 'Board N' };
    const staleBoard = { id: 'b-stale', curVer: '4004', machine: 'Stale PC', model: 'Board O' };
    const unknownBoard = { id: 'b-unknown', curVer: '3001', machine: 'Unknown PC', model: 'Board P' };
    S.scanResults = [
      { file: { name: 'BAD.CAP' }, est: '4004', match: { type: 'recorded', board: mismatchBoard,
        usb: { biosVer: '4004' }, candidates: [], hashStatus: 'mismatch' } },
      { file: { name: 'GOOD.CAP' }, est: '4004', match: { type: 'recorded', board: matchBoard,
        usb: { biosVer: '4004' }, candidates: [], hashStatus: 'match' } },
      { file: { name: 'OLD.CAP' }, est: '3001', match: { type: 'recorded', board: staleBoard,
        usb: { biosVer: '3001' }, candidates: [], hashStatus: 'match' } },
      { file: { name: 'UNREADABLE.CAP' }, est: '4004', match: { type: 'recorded', board: unknownBoard,
        usb: { biosVer: '4004' }, candidates: [], hashStatus: 'unknown' } }
    ];
    S.checkUsbNewer(true);
    ok(S.newVerFindings.length === 1 && S.newVerFindings[0].boardId === 'b-match',
      'scan guard: a hash mismatch does not become a newer-version finding');
    ok(scanNotifications.length === 1 && scanNotifications[0].key.indexOf('usb|b-match|') === 0,
      'scan guard: a hash mismatch is not notified as a usable newer file');
    ok(!S.newVerFindings.some(f => f.boardId === 'b-stale'),
      'scan guard: an older-or-equal USB version is not a newer-version finding');
    ok(!S.newVerFindings.some(f => f.boardId === 'b-unknown'),
      'scan guard: a recorded hash that cannot be verified does not become a newer-version finding');
  }
}


/* ---------------- SHA-256 mismatch confirmation before recording ---------------- */
{
  const gateMessages = [];
  let gateAnswer = false;
  const gateSandbox = {
    console,
    window: {
      confirm(msg) { gateMessages.push(msg); return gateAnswer; }
    },
    t: key => '[' + key + '] {file}'
  };
  vm.createContext(gateSandbox);
  const gateSrc = extractFn(scripts, 'confirmHashMismatchRecording');
  if (!gateSrc) {
    skip++;
    console.log('SKIP-ABSENT [hash-record-gate] needs confirmHashMismatchRecording');
  } else {
    vm.runInContext(gateSrc, gateSandbox);
    const mismatch = { file: { name: 'BAD.CAP' }, match: { type: 'recorded', hashStatus: 'mismatch' } };
    gateAnswer = false;
    ok(gateSandbox.confirmHashMismatchRecording(mismatch) === false,
      'sha256 record gate: cancelling the mismatch confirmation stops scan-to-record');
    ok(gateMessages.length === 1 && gateMessages[0].indexOf('[hashMismatchRecordConfirm]') === 0 &&
      gateMessages[0].indexOf('BAD.CAP') >= 0,
      'sha256 record gate: mismatch confirmation names the mismatched file');
    gateAnswer = true;
    ok(gateSandbox.confirmHashMismatchRecording(mismatch) === true,
      'sha256 record gate: an explicit human confirmation can still adopt a verified replacement');
    const callsAfterMismatch = gateMessages.length;
    ok(gateSandbox.confirmHashMismatchRecording({ file: { name: 'GOOD.CAP' }, match: { type: 'recorded', hashStatus: 'match' } }) === true &&
      gateMessages.length === callsAfterMismatch,
      'sha256 record gate: matching files do not prompt again');
    ok(gateSandbox.confirmHashMismatchRecording({ file: { name: 'NEW.CAP' }, match: { type: 'candidates', hashStatus: 'mismatch' } }) === true &&
      gateMessages.length === callsAfterMismatch,
      'sha256 record gate: files without a recorded registry hash do not prompt');

    const scanClickPos = scripts.indexOf('document.getElementById("scanList").addEventListener');
    const gatePos = scripts.indexOf('if(!confirmHashMismatchRecording(r)) return;', scanClickPos);
    const openPos = scripts.indexOf('openUsbForm(prefill);', scanClickPos);
    ok(scanClickPos >= 0 && gatePos > scanClickPos && openPos > gatePos,
      'sha256 record gate: scan-to-record consults the mismatch confirmation before opening the form');
  }
  ok(/SHA-256:\s*'\s*\+\s*esc\(scanHash\)/.test(scripts),
    'sha256 display: scan results show the actual file hash for human verification');
}

/* ---------------- collected BIOS date validation ---------------- */
section('baseline', ['detectVendor', 'parseCollectedDate', 'parseCollected'], () => {
  const invalid = [
    '2026-13-45',
    '2026-00-00',
    '2026-01-00',
    '2026-02-31',
    '20261345',
    '20260015',
    '20260100',
    '20260231',
    '20260431',
    '2100-02-29',
    '13/45/2026',
    '0/15/2026',
    '1/0/2026',
    '2/30/2026',
    '2/29/2026'
  ];
  for (const input of invalid) {
    ok(L.parseCollectedDate(input) === '', 'collected date: rejects impossible date ' + input);
  }

  const valid = [
    ['2026-12-20', '2026-12-20'],
    ['2024-02-29', '2024-02-29'],
    ['2000-02-29', '2000-02-29'],
    ['20260228', '2026-02-28'],
    ['20240229', '2024-02-29'],
    ['2/29/2024', '2024-02-29'],
    ['12/31/2026', '2026-12-31'],
    ['1/31/2026', '2026-01-31']
  ];
  for (const [input, expected] of valid) {
    ok(L.parseCollectedDate(input) === expected, 'collected date: keeps valid date ' + input);
  }

  const parsed = L.parseCollected('BASEBOARD_MANUFACTURER=Micro-Star International\n' +
    'BASEBOARD_PRODUCT=Test Board\nBIOS_VERSION=1.09\nBIOS_RELEASEDATE=2026-02-31\n');
  ok(parsed && parsed.curDate === '', 'collected date: impossible BIOS date is empty in the prefilled form');
  ok(parsed && parsed.vendor === 'MSI' && parsed.model === 'Test Board' && parsed.curVer === '1.09',
    'collected date: invalid BIOS date does not discard the rest of the board');
});

/* ---------------- same-PC collector ---------------- */
async function testLocalCollector() {
  const sample = 'BASEBOARD_MANUFACTURER=Micro-Star International\r\nBASEBOARD_PRODUCT=Test Board\r\n' +
    'BASEBOARD_VERSION=1.1\r\nBIOS_VERSION=1.09\r\nBIOS_RELEASEDATE=2026-04-06\r\n';
  const handlers = new Map();
  const window = {};
  const electron = {
    app: { setName() {}, on() {}, whenReady: () => ({ then() {} }) },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    contextBridge: { exposeInMainWorld: (name, api) => { window[name] = api; } },
    ipcRenderer: { invoke: async (name) => handlers.get(name)() }
  };
  const process = { platform: 'win32' };
  let reply;
  let command;
  const electronContext = vm.createContext({
    process,
    require: (name) => ({
      path, electron, child_process: {
        execFile(file, args, options, cb) {
          command = { file, args, options };
          reply = cb;
        }
      }
    })[name]
  });
  for (const file of ['main.js', 'preload.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'electron', file), 'utf8'), electronContext);
  }
  vm.runInContext('registerBridge()', electronContext);

  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const events = {};
      elements.set(id, {
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
        isOpen: () => classes.has('open'),
        value: '',
        addEventListener: (name, handler) => { events[name] = handler; },
        click: (event) => events.click(event)
      });
    }
    return elements.get(id);
  }
  const forms = [];
  const alerts = [];
  vm.runInNewContext(scriptBlocks.find(s => s.includes('function parseCollected(')), {
    window, document: { getElementById: el },
    t: key => key, alert: key => alerts.push(key), openBoardForm: data => forms.push(data),
    closeBoardForm() {}, submitBoardForm() {}, closeUpdate() {}, confirmUpdate() {},
    buildChecklist() {}, applyI18n() {}, render() {}
  });
  const modal = el('importModal');
  const button = el('btnCollectLocal');
  const bridge = window.biosmanPC;
  delete window.biosmanPC;
  el('btnImportFirst').click();
  ok(button.hidden, 'local collector: browser hides the desktop action');
  window.biosmanPC = bridge;
  el('btnImportOpen').click();
  ok(!button.hidden, 'local collector: Windows bridge makes action available');
  el('importMachine').value = ' Test PC ';
  const success = button.click();
  ok(button.disabled && command.file === 'powershell.exe' && command.options.timeout === 10000 &&
    command.args[3].includes('Get-CimInstance Win32_BaseBoard') &&
    command.args[3].includes('Get-CimInstance Win32_BIOS'), 'local collector: read uses the bounded Windows command');
  reply(null, sample);
  await success;
  ok(JSON.stringify(forms[0]) === JSON.stringify({
    vendor: 'MSI', model: 'Test Board', revision: '1.1', curVer: '1.09', curDate: '2026-04-06', machine: 'Test PC'
  }), 'local collector: opens a prefilled form for review');
  ok(!button.disabled && !modal.isOpen(), 'local collector: closes import on success and restores the action');

  el('btnImportOpen').click();
  const failure = button.click();
  reply(new Error('CIM unavailable'), sample);
  await failure;
  ok(alerts[0] === 'iCollectFail' && forms.length === 1 && modal.isOpen() && !button.disabled,
    'local collector: command failure discards output and leaves paste available');

  const cancelled = button.click();
  modal.click({ target: modal, currentTarget: modal });
  el('btnImportOpen').click();
  reply(null, sample);
  await cancelled;
  ok(forms.length === 1 && alerts.length === 1 && modal.isOpen(),
    'local collector: result from a closed import does not affect a reopened import');
  el('importText').value = sample;
  el('btnImportParse').click();
  ok(forms.length === 2 && JSON.stringify(forms[1]) === JSON.stringify(forms[0]),
    'local collector: the paste route still uses the same form and fields');

  process.platform = 'darwin';
  ok(await bridge.collectLocal() === null, 'local collector: main process rejects reads on other platforms');
}

/* ---------------- fetchText destination guard ---------------- */
async function testFetchTextGuard() {
  const handlers = new Map();
  const requested = [];
  const aborted = [];
  const routes = new Map([
    ['https://example.com/bios', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['https://example.com/jump-local', { status: 302, headers: { location: 'http://127.0.0.1:8765/admin' }, body: '' }],
    ['https://example.com/jump-public', { status: 302, headers: { location: 'https://example.com/bios' }, body: '' }],
    ['http://[64:ff9b:1::808:808]/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://[2001:1::4]/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://[5f01::]/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://[100:0:0:2::]/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://192.31.197.1/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://192.88.100.1/', { status: 200, headers: {}, body: 'BIOS PAGE' }],
    ['http://198.97.101.1/', { status: 200, headers: {}, body: 'BIOS PAGE' }]
  ]);
  const dnsTable = {
    'example.com': [{ address: '93.184.216.34', family: 4 }],
    'evil.example': [{ address: '10.0.0.5', family: 4 }],
    'mixed.example': [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.9', family: 4 }],
    'v6sneak.example': [{ address: 'fd00::9', family: 6 }],
    'mappedfull-private.example': [{ address: '0:0:0:0:0:ffff:10.0.0.1', family: 6 }],
    'nat64full-private.example': [{ address: '64:ff9b:0000:0000:0000:0000:0a00:0001', family: 6 }],
    'mappedfull-public.example': [{ address: '0:0:0:0:0:ffff:8.8.8.8', family: 6 }]
  };
  const netStub = {
    request(opts) {
      requested.push(opts.url);
      const req = {
        setHeader() {},
        on(ev, cb) { this['on_' + ev] = cb; },
        end() {
          const route = routes.get(opts.url) || { status: 404, headers: {}, body: '' };
          const res = { statusCode: route.status, headers: route.headers || {},
            on(ev, cb) { this['on_' + ev] = cb; } };
          setImmediate(() => {
            if (req.on_response) req.on_response(res);
            setImmediate(() => {
              const chunks = route.chunks || (route.body ? [Buffer.from(route.body)] : []);
              chunks.forEach((chunk) => {
                if (res.on_data) res.on_data(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              });
              if (res.on_end) res.on_end();
            });
          });
        },
        abort() { aborted.push(opts.url); }
      };
      return req;
    }
  };
  const electron = {
    app: { setName() {}, getVersion: () => '0', getLocale: () => 'en', on() {}, whenReady: () => ({ then() {} }) },
    BrowserWindow: function () {},
    shell: {},
    Menu: { setApplicationMenu() {}, buildFromTemplate: () => ({}) },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    net: netStub,
    Notification: { isSupported: () => false }
  };
  const guardContext = vm.createContext({
    process: { platform: 'win32' },
    require: (name) => ({
      path, electron,
      child_process: { execFile: () => {} },
      dns: { promises: { lookup: async (host) => {
        const found = dnsTable[host];
        if (!found) { const e = new Error('getaddrinfo ENOTFOUND ' + host); e.code = 'ENOTFOUND'; throw e; }
        return found;
      } } }
    })[name],
    console, Buffer, setTimeout, clearTimeout, setImmediate, URL
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8'), guardContext);
  vm.runInContext('registerBridge()', guardContext);
  const fetchText = handlers.get('biosman:fetchText');
  ok(typeof fetchText === 'function', 'fetch guard: bridge handler is registered');

  const blocked = [
    'http://127.0.0.1:8765/admin',
    'http://169.254.169.254/latest/meta-data/',
    'https://192.168.1.1/router',
    'https://10.0.0.8/panel',
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]/',
    'http://localhost:8080/x',
    'http://foo.localhost/',
    'http://printer.local/',
    'http://0x7f.1/',
    'https://evil.example/',
    'https://mixed.example/',
    'https://v6sneak.example/',
    'https://mappedfull-private.example/',
    'https://nat64full-private.example/',
    'http://[fd00::9]/',
    'http://[fe80::1]/',
    'http://[fec0::1]/',
    'http://[3fff::1]/',
    'http://[2001:2::1]/',
    'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/',
    'http://[2001:20::1]/',
    'http://[2001:2f:ffff::1]/',
    'http://[2001:3::1]/',
    'http://[2001:4:112::1]/',
    'http://[2620:4f:8000::1]/',
    'http://[2001:10::1]/',
    'http://[2001:1f:ffff::1]/',
    'http://[2001:30::1]/',
    'http://[2001:3f:ffff::1]/',
    'http://[2001:1::1]/',
    'http://[2001:1::2]/',
    'http://[2001:1::3]/',
    'http://[100::1]/',
    'http://[100:0:0:1::]/',
    'http://[100:0:0:1:ffff:ffff:ffff:ffff]/',
    'http://[5f00::]/',
    'http://[5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff]/',
    'http://[64:ff9b::a9fe:a9fe]/',
    'http://[64:ff9b:1::a9fe:a9fe]/',
    'http://[2002:7f00:1::]/',
    'http://[2002:c058:6301::]/',
    'http://192.31.196.1/',
    'http://192.52.193.1/',
    'http://192.88.99.1/',
    'http://192.175.48.1/',
    'http://198.97.100.1/',
    'https://100.64.3.4/',
    'https://172.16.5.4/',
    'http://localhost../',
    'http://nas/'
  ];
  for (const url of blocked) {
    requested.length = 0;
    const res = await fetchText(null, url);
    ok(res && res.error === 'blocked-address' && requested.length === 0,
      'fetch guard: refuses ' + url);
  }

  requested.length = 0;
  const good = await fetchText(null, 'https://example.com/bios');
  ok(good && good.ok === true && good.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: public vendor page still loads');

  routes.set('https://mappedfull-public.example/', { status: 200, headers: {}, body: 'BIOS PAGE' });
  requested.length = 0;
  const mappedFullPublic = await fetchText(null, 'https://mappedfull-public.example/');
  ok(mappedFullPublic && mappedFullPublic.ok === true && mappedFullPublic.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: full-form IPv4-mapped public embedded IPv4 still loads');

  requested.length = 0;
  const nat64Public = await fetchText(null, 'http://[64:ff9b:0001:0000:0000:0000:0808:0808]/');
  ok(nat64Public && nat64Public.ok === true && nat64Public.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: NAT64 local-use prefix with public embedded IPv4 still loads');

  requested.length = 0;
  const afterSrv6 = await fetchText(null, 'http://[5f01::]/');
  ok(afterSrv6 && afterSrv6.ok === true && afterSrv6.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: addresses adjacent above the SRv6 SID /16 are not blanket-blocked');

  requested.length = 0;
  const afterDummy = await fetchText(null, 'http://[100:0:0:2::]/');
  ok(afterDummy && afterDummy.ok === true && afterDummy.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: addresses adjacent above the dummy IPv6 /64 are not blanket-blocked');

  requested.length = 0;
  const afterAnycast = await fetchText(null, 'http://[2001:1::4]/');
  ok(afterAnycast && afterAnycast.ok === true && afterAnycast.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: 2001:1::/48 is not blanket-blocked beyond its registered anycast addresses');

  requested.length = 0;
  const adjacent = await fetchText(null, 'http://192.31.197.1/');
  ok(adjacent && adjacent.ok === true && adjacent.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: addresses adjacent to the AS112 /24 are not blanket-blocked');

  requested.length = 0;
  const adjacent6to4 = await fetchText(null, 'http://192.88.100.1/');
  ok(adjacent6to4 && adjacent6to4.ok === true && adjacent6to4.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: addresses adjacent to the deprecated 6to4 relay anycast /24 are not blanket-blocked');

  requested.length = 0;
  const adjacentAs112 = await fetchText(null, 'http://198.97.101.1/');
  ok(adjacentAs112 && adjacentAs112.ok === true && adjacentAs112.text === 'BIOS PAGE' && requested.length === 1,
    'fetch guard: addresses adjacent to the AS112 198.97.100.0/24 range are not blanket-blocked');

  requested.length = 0;
  const hopBlocked = await fetchText(null, 'https://example.com/jump-local');
  ok(hopBlocked && hopBlocked.error === 'blocked-address' && requested.length === 1,
    'fetch guard: redirect into loopback is refused at the hop');

  requested.length = 0;
  const hopOk = await fetchText(null, 'https://example.com/jump-public');
  ok(hopOk && hopOk.ok === true && hopOk.text === 'BIOS PAGE' && requested.length === 2,
    'fetch guard: redirect between public pages still works');

  const flakyUrl = 'https://example.com/flaky';
  routes.set(flakyUrl, { status: 503, headers: {}, body: '' });
  requested.length = 0;
  const flakyStarted = Date.now();
  const flakyPending = fetchText(null, flakyUrl);
  setTimeout(() => routes.set(flakyUrl, { status: 200, headers: {}, body: 'BIOS PAGE' }), 20);
  const recovered = await flakyPending;
  const flakyElapsed = Date.now() - flakyStarted;
  ok(recovered && recovered.ok === true && recovered.text === 'BIOS PAGE' && requested.length === 2,
    'fetch retry: a transient 503 is retried after an interval and can recover');
  ok(flakyElapsed >= 500,
    'fetch retry: the retry is separated by an interval rather than immediate repetition');

  const downUrl = 'https://example.com/down';
  routes.set(downUrl, { status: 503, headers: {}, body: '' });
  requested.length = 0;
  const down = await fetchText(null, downUrl);
  ok(down && down.ok === false && down.error === 'http-503' && requested.length === 3,
    'fetch retry: retries stop at the bounded attempt count');

  const missingUrl = 'https://example.com/missing';
  routes.set(missingUrl, { status: 404, headers: {}, body: '' });
  requested.length = 0;
  const missing = await fetchText(null, missingUrl);
  ok(missing && missing.ok === false && missing.error === 'http-404' && requested.length === 1,
    'fetch retry: a permanent 404 is not retried');

  const mib = Buffer.alloc(1024 * 1024, 'x');
  const exactUrl = 'https://example.com/exactly-four-mib';
  routes.set(exactUrl, { status: 200, headers: {}, chunks: [mib, mib, mib, mib] });
  requested.length = 0;
  const exact = await fetchText(null, exactUrl);
  ok(exact && exact.ok === true && exact.text.length === 4 * 1024 * 1024 && !('truncated' in exact),
    'fetch truncation: a response exactly at the byte cap keeps the conventional result shape');

  const overUrl = 'https://example.com/over-four-mib';
  routes.set(overUrl, { status: 200, headers: {}, chunks: [mib, mib, mib, mib, Buffer.from('version 9999')] });
  requested.length = 0;
  const over = await fetchText(null, overUrl);
  ok(over && over.ok === true && over.truncated === true && over.text.length <= 4 * 1024 * 1024,
    'fetch truncation: split chunks beyond the byte cap are marked as truncated');

  const straddlingUrl = 'https://example.com/straddling-four-mib';
  routes.set(straddlingUrl, { status: 200, headers: {}, chunks: [Buffer.alloc(3 * 1024 * 1024, 'x'), Buffer.alloc(2 * 1024 * 1024, 'y')] });
  requested.length = 0;
  const straddling = await fetchText(null, straddlingUrl);
  ok(straddling && straddling.ok === true && straddling.truncated === true &&
    straddling.text.length <= 4 * 1024 * 1024,
    'fetch truncation: a chunk straddling the byte cap is marked as truncated');

  ok(aborted.includes(overUrl) && aborted.includes(straddlingUrl),
    'fetch truncation: receiving stops at the byte cap instead of draining the body');
  ok(!aborted.includes(exactUrl),
    'fetch truncation: a response exactly at the byte cap is not aborted');
  ok(straddling.text.length === 4 * 1024 * 1024 && straddling.text.endsWith('y'),
    'fetch truncation: the kept body fills exactly up to the byte cap');
}

async function testSha256File() {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  const src = extractFn(mainSrc, 'sha256File');
  ok(!!src, 'sha256 main: sha256File is defined in the desktop shell');
  if (!src) return;
  const ctx = vm.createContext({ require, Promise, console });
  vm.runInContext('const SCAN_HASH_MAX_BYTES = 512 * 1024 * 1024;', ctx);
  vm.runInContext(src, ctx);
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biosman-hash-'));
  try {
    const f1 = path.join(dir, 'a.bin');
    fs.writeFileSync(f1, 'abc');
    ok(await ctx.sha256File(f1, 3) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      'sha256 main: hashes file contents (known vector for "abc")');
    const f2 = path.join(dir, 'empty.bin');
    fs.writeFileSync(f2, '');
    ok(await ctx.sha256File(f2, 0) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      'sha256 main: empty file hashes to the well-known empty digest');
    ok(await ctx.sha256File(path.join(dir, 'missing.bin'), 10) === null,
      'sha256 main: unreadable file fails soft to null');
    ok(await ctx.sha256File(f1, 513 * 1024 * 1024) === null,
      'sha256 main: files above the scan cap are skipped');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  ok(/attachScanHashes\(files\)/.test(mainSrc) && /f\.sha256 = await sha256File/.test(mainSrc),
    'sha256 main: scan results carry the computed hash');
}

Promise.resolve()
  .then(() => testLocalCollector())
  .catch(error => ok(false, 'local collector: ' + error.stack))
  .then(() => testFetchTextGuard())
  .catch(error => ok(false, 'fetch guard: ' + error.stack))
  .then(() => testSha256File())
  .catch(error => ok(false, 'sha256 main: ' + error.stack))
  .finally(() => {
    console.log(`${pass} pass / ${fail} fail / ${skip} skipped-absent`);
    process.exitCode = fail ? 1 : 0;
  });
