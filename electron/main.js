// BIOSMAN desktop shell (Electron)
// Loads the self-contained BIOSMAN index.html in its own window.
// App data (the board registry) lives in the page's localStorage, which
// Electron persists in this app's own user-data folder on the PC:
//   Windows: %APPDATA%\BIOSMAN
// Nothing is written to the registry and there is no installer.
const path = require('path');
const dns = require('dns');
const { execFile } = require('child_process');
const { app, BrowserWindow, shell, Menu, ipcMain, net, Notification } = require('electron');

app.setName('BIOSMAN');

/* ---------------- PC bridge (window.biosmanPC via preload) ----------------
   Read-only by design: the bridge never writes to USB drives or anywhere
   else. Every handler fails soft — it resolves with an empty result plus
   a reason instead of throwing, so the app can never crash on a scan. */

// PowerShell script (Windows only): enumerate removable drives
// (Win32_LogicalDisk DriveType=2) and list BIOS-like files in each
// drive's root and first level of subfolders. Outputs JSON on stdout.
// BIOS-like = known firmware extensions, Gigabyte-style ".F12" version
// extensions, or MSI/ASRock-style model file names (letter + digits,
// with no extension or a short numeric one).
const SCAN_PS = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$exts = @('.cap','.rom','.bin','.efi','.fd','.bio','.hdr','.wph','.img')
function Is-BiosFile($f) {
  $ext = $f.Extension.ToLower()
  if ($exts -contains $ext) { return $true }
  if ($ext -match '^\\.[a-z]?[0-9]{1,3}[a-z0-9]?$') { return $true }
  if (($ext -eq '' -or $ext -match '^\\.[0-9a-z]{1,4}$') -and
      $f.BaseName -match '^[A-Za-z][A-Za-z0-9_-]{4,}$' -and
      $f.BaseName -match '[0-9]') { return $true }
  return $false
}
$found = @()
$drives = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" -Property DeviceID
foreach ($d in $drives) {
  $root = $d.DeviceID + '\\'
  $files = @()
  $files += Get-ChildItem -LiteralPath $root -File -ErrorAction SilentlyContinue
  $files += Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -File -ErrorAction SilentlyContinue }
  foreach ($f in $files) {
    if (Is-BiosFile $f) {
      $found += [PSCustomObject]@{
        drive = $d.DeviceID
        path  = $f.FullName
        name  = $f.Name
        size  = $f.Length
        mtime = $f.LastWriteTimeUtc.ToString('o')
      }
    }
  }
}
$found | ConvertTo-Json -Compress
`;

/* SHA-256 of a scanned file, computed here in the main process so the
   page can verify the file actually on the drive against the hash
   recorded in the registry — the same "verify the payload" step
   fwupd/LVFS perform before a firmware file is trusted. Read-only:
   hashing never writes anywhere. Fails soft (null) on any error, and
   files above the cap are skipped so a stray huge image file cannot
   stall a scan. */
const SCAN_HASH_MAX_BYTES = 512 * 1024 * 1024;
function sha256File(filePath, sizeHint) {
  if (typeof sizeHint === 'number' && sizeHint > SCAN_HASH_MAX_BYTES) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const crypto = require('crypto');
      const fs = require('fs');
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => resolve(null));
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
    } catch (e) {
      resolve(null);
    }
  });
}
async function attachScanHashes(files) {
  for (const f of files) {
    f.sha256 = await sha256File(f.path, f.size);
  }
}

function scanUSB() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ files: [], error: 'unsupported-platform: ' + process.platform });
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCAN_PS],
      { windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve({ files: [], error: 'powershell-failed: ' + err.message });
          return;
        }
        try {
          const text = String(stdout || '').trim();
          if (!text) { resolve({ files: [], error: null }); return; }
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const files = list.map((f) => ({
            drive: String(f.drive || ''),
            path: String(f.path || ''),
            name: String(f.name || ''),
            size: Number(f.size) || 0,
            mtime: String(f.mtime || ''),
            sha256: null,
          }));
          attachScanHashes(files).then(() => resolve({ files, error: null }));
        } catch (e) {
          resolve({ files: [], error: 'parse-failed: ' + e.message });
        }
      }
    );
  });
}

// Return the same text fields as the portable collector, without writing a file.
const COLLECT_LOCAL_PS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$board = @(Get-CimInstance Win32_BaseBoard -Property Manufacturer,Product,Version)
$bios = @(Get-CimInstance Win32_BIOS -Property Manufacturer,SMBIOSBIOSVersion,ReleaseDate)
if ($board.Count -ne 1 -or $bios.Count -ne 1 -or
    [string]::IsNullOrWhiteSpace($board[0].Product) -or
    [string]::IsNullOrWhiteSpace($bios[0].SMBIOSBIOSVersion)) { exit 1 }
'BASEBOARD_MANUFACTURER=' + $board[0].Manufacturer
'BASEBOARD_PRODUCT=' + $board[0].Product
'BASEBOARD_VERSION=' + $board[0].Version
'BIOS_MANUFACTURER=' + $bios[0].Manufacturer
'BIOS_VERSION=' + $bios[0].SMBIOSBIOSVersion
if ($bios[0].ReleaseDate) {
  'BIOS_RELEASEDATE=' + $bios[0].ReleaseDate.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
}
`;

function collectLocal() {
  if (process.platform !== 'win32') return null;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', COLLECT_LOCAL_PS],
      { windowsHide: true, timeout: 10000, maxBuffer: 64 * 1024 },
      (err, stdout) => resolve(err ? null : stdout));
  });
}

/* ---------------- fetchText destination guard ----------------
   BIOS pages live on public vendor sites. A registry entry (typed or
   imported) must never make the desktop shell fetch from the user's
   own machine or LAN, so loopback, link-local (including the cloud
   metadata address), private and other non-public destinations are
   refused — for the initial URL and again at every redirect hop.
   Host names are resolved and every resulting address is checked as
   well, which narrows DNS rebinding; a name that does not resolve is
   left to fail in the request itself. */
// Returns true (blocked), false (public) or null (not an IP literal).
function ipBlocked(addr) {
  if (typeof addr !== 'string') return null;
  let a = addr.trim().toLowerCase();
  if (a.startsWith('[') && a.endsWith(']')) a = a.slice(1, -1);
  const v4 = a.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some(n => n > 255)) return null;
    const p = o[0], q = o[1], r = o[2];
    if (p === 0 || p === 10 || p === 127) return true;
    if (p === 100 && q >= 64 && q <= 127) return true;      // CGNAT / Tailscale
    if (p === 169 && q === 254) return true;                // link-local, metadata
    if (p === 172 && q >= 16 && q <= 31) return true;
    if (p === 192 && q === 0 && (r === 0 || r === 2)) return true;
    if (p === 192 && q === 168) return true;
    if (p === 192 && q === 31 && r === 196) return true;    // AS112
    if (p === 192 && q === 52 && r === 193) return true;    // AMT
    if (p === 192 && q === 88 && r === 99) return true;     // 6to4 relay anycast, deprecated
    if (p === 192 && q === 175 && r === 48) return true;    // AS112 direct delegation
    if (p === 198 && (q === 18 || q === 19)) return true;   // benchmarking
    if (p === 198 && q === 97 && r === 100) return true;    // AS112
    if (p === 198 && q === 51 && r === 100) return true;    // TEST-NET-2
    if (p === 203 && q === 0 && r === 113) return true;     // TEST-NET-3
    if (p >= 224) return true;                              // multicast + reserved
    return false;
  }
  if (a.includes(':')) {
    if (a === '::1' || a === '::') return true;
    if (a.startsWith('::ffff:')) {
      const tail = a.slice(7);
      if (tail.includes('.')) {
        const mapped = ipBlocked(tail);
        return mapped === null ? true : mapped;
      }
      const parts = tail.split(':');
      if (parts.length === 2) {
        const hi = parseInt(parts[0], 16), lo = parseInt(parts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return ipBlocked((hi >> 8) + '.' + (hi & 255) + '.' + (lo >> 8) + '.' + (lo & 255));
        }
      }
      return true;
    }
    if (a.startsWith('::')) return true;
    if (a.startsWith('64:ff9b::')) {
      // NAT64 well-known prefix: the last 32 bits embed an IPv4 address.
      const groups = a.split(':').filter(s => s.length > 0);
      const hi = parseInt(groups[groups.length - 2] || '', 16);
      const lo = parseInt(groups[groups.length - 1] || '', 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return ipBlocked((hi >> 8) + '.' + (hi & 255) + '.' + (lo >> 8) + '.' + (lo & 255));
      }
      return true;
    }
    if (a.startsWith('2002:')) {
      // 6to4: the 2nd and 3rd groups embed an IPv4 address.
      const parts = a.split(':');
      const hi = parseInt(parts[1] || '', 16), lo = parseInt(parts[2] || '', 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return ipBlocked((hi >> 8) + '.' + (hi & 255) + '.' + (lo >> 8) + '.' + (lo & 255));
      }
      return true;
    }
    const expandV6 = (text) => {
      let v = text;
      const zone = v.indexOf('%');
      if (zone !== -1) v = v.slice(0, zone);
      if (v.includes('.')) {
        const cut = v.lastIndexOf(':');
        if (cut === -1) return null;
        const rawOctets = v.slice(cut + 1).split('.');
        if (rawOctets.length !== 4 || rawOctets.some(part => !/^\d{1,3}$/.test(part))) return null;
        const octets = rawOctets.map(Number);
        if (octets.some(n => n > 255)) return null;
        v = v.slice(0, cut + 1) + ((octets[0] << 8) | octets[1]).toString(16) + ':' +
          ((octets[2] << 8) | octets[3]).toString(16);
      }
      const sides = v.split('::');
      if (sides.length > 2) return null;
      const parseSide = (side) => {
        if (!side) return [];
        const raw = side.split(':');
        if (raw.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
        return raw.map(group => parseInt(group, 16));
      };
      const left = parseSide(sides[0]);
      const right = sides.length === 2 ? parseSide(sides[1]) : [];
      if (left === null || right === null) return null;
      if (sides.length === 1) return left.length === 8 ? left : null;
      const zeros = 8 - left.length - right.length;
      if (zeros < 1) return null;
      return left.concat(Array(zeros).fill(0), right);
    };
    const groups = expandV6(a);
    if (groups) {
      const embeddedV4 = () => (groups[6] >> 8) + '.' + (groups[6] & 255) + '.' + (groups[7] >> 8) + '.' + (groups[7] & 255);
      if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) return ipBlocked(embeddedV4());
      if (groups.slice(0, 6).every(group => group === 0)) return ipBlocked(embeddedV4());
      if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every(group => group === 0)) return ipBlocked(embeddedV4());
      if (groups[0] >= 0xfec0 && groups[0] <= 0xfeff) return true;              // site-local (deprecated)
      if (groups[0] === 0x3fff && groups[1] <= 0x0fff) return true;             // documentation
      if (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0) return true;  // benchmarking
      if (groups[0] === 0x2001 && groups[1] === 0) return true;
      if (groups[0] === 0x2001 && groups[1] === 0x0003) return true;            // AMT
      if (groups[0] === 0x2001 && groups[1] === 0x0004 && groups[2] === 0x0112) return true;  // AS112
      if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) return true; // ORCHID
      if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0020) return true;
      if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0030) return true; // DET (drone remote ID tags: identifiers, not hosts)
      // IANA registers no 2001:1::/48 block; the blockable units are its three
      // anycast service addresses (PCP / TURN / DNS-SD signalling endpoints,
      // never web servers). The rest of the /48 stays unblocked.
      if (groups[0] === 0x2001 && groups[1] === 0x0001 && groups[2] === 0 && groups[3] === 0 &&
          groups[4] === 0 && groups[5] === 0 && groups[6] === 0 && groups[7] >= 1 && groups[7] <= 3) return true;
      if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;
      if (groups[0] === 0x2620 && groups[1] === 0x004f && groups[2] === 0x8000) return true;  // AS112 direct delegation (RFC 7534), the v6 sibling of 192.175.48.0/24
      if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 1) return true;  // dummy prefix
      if (groups[0] === 0x5f00) return true;                                      // SRv6 SIDs
      if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0x0001) {
        const hi = groups[6], lo = groups[7];
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return ipBlocked((hi >> 8) + '.' + (hi & 255) + '.' + (lo >> 8) + '.' + (lo & 255));
        }
        return true;
      }
    }
    if (a.startsWith('fe8') || a.startsWith('fe9') || a.startsWith('fea') || a.startsWith('feb')) return true;
    if (a.startsWith('2001:db8:') || a.startsWith('2001:0db8:')) return true;
    const head = a.split(':')[0];
    const h = head ? parseInt(head, 16) : NaN;
    if (Number.isFinite(h) && h >= 0xfc00 && h <= 0xfdff) return true;  // unique local
    if (Number.isFinite(h) && h >= 0xff00) return true;                 // multicast
    return false;
  }
  return null;
}

async function hostAllowed(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.+$/, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return false;
  // Single-label names (http://nas/) resolve through LAN-only mechanisms
  // (LLMNR / NetBIOS / mDNS), never to a public vendor site.
  if (!h.includes('.') && !h.includes(':')) return false;
  const literal = ipBlocked(h);
  if (literal !== null) return !literal;
  if (!dns || !dns.promises || typeof dns.promises.lookup !== 'function') return true;
  let records;
  try { records = await dns.promises.lookup(h, { all: true }); }
  catch (e) { return true; }
  if (!Array.isArray(records) || records.length === 0) return true;
  return records.every(rec => ipBlocked(rec.address) === false);
}

function fetchTextOnce(url) {
  return new Promise((resolve) => {
    let parsed;
    try { parsed = new URL(url); } catch (e) {
      resolve({ ok: false, status: 0, text: '', error: 'invalid-url' });
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      resolve({ ok: false, status: 0, text: '', error: 'unsupported-protocol' });
      return;
    }
    const MAX_BYTES = 4 * 1024 * 1024;
    const follow = async (currentUrl, redirects) => {
      let target;
      try { target = new URL(currentUrl); } catch (e) {
        resolve({ ok: false, status: 0, text: '', error: 'invalid-url' });
        return;
      }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        resolve({ ok: false, status: 0, text: '', error: 'unsupported-protocol' });
        return;
      }
      if (!(await hostAllowed(target.hostname))) {
        resolve({ ok: false, status: 0, text: '', error: 'blocked-address' });
        return;
      }
      const req = net.request({ method: 'GET', url: currentUrl, redirect: 'manual' });
      req.setHeader('User-Agent', 'BIOSMAN/' + app.getVersion());
      req.setHeader('Accept', 'text/html,application/xhtml+xml,*/*');
      const timer = setTimeout(() => { try { req.abort(); } catch (e) {} }, 25000);
      req.on('response', (res) => {
        const status = res.statusCode || 0;
        const location = res.headers && (res.headers.location || res.headers.Location);
        if (status >= 300 && status < 400 && location) {
          clearTimeout(timer);
          res.on('data', () => {});
          res.on('end', () => {
            if (redirects >= 5) {
              resolve({ ok: false, status, text: '', error: 'too-many-redirects' });
              return;
            }
            let next;
            try { next = new URL(location, currentUrl).toString(); }
            catch (e) { resolve({ ok: false, status, text: '', error: 'bad-redirect' }); return; }
            follow(next, redirects + 1).catch((e) => {
              resolve({ ok: false, status, text: '', error: 'fetch-failed: ' + e.message });
            });
          });
          return;
        }
        const chunks = [];
        let received = 0;
        const finish = () => {
          clearTimeout(timer);
          const text = Buffer.concat(chunks).toString('utf8');
          const result = { ok: status >= 200 && status < 300, status, text, error: status >= 200 && status < 300 ? null : 'http-' + status };
          if (received > MAX_BYTES) result.truncated = true;
          resolve(result);
        };
        res.on('data', (chunk) => {
          received += chunk.length;
          if (received <= MAX_BYTES) { chunks.push(chunk); return; }
          // Cap reached: keep exactly MAX_BYTES and stop receiving instead
          // of draining the rest of an oversized (or endless) body.
          const room = MAX_BYTES - (received - chunk.length);
          if (room > 0) chunks.push(chunk.subarray(0, room));
          try { req.abort(); } catch (e) {}
          finish();
        });
        res.on('end', finish);
        res.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, status, text: '', error: 'response-error: ' + e.message }); });
      });
      req.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, status: 0, text: '', error: 'request-error: ' + e.message }); });
      req.end();
    };
    follow(parsed.toString(), 0).catch((e) => {
      resolve({ ok: false, status: 0, text: '', error: 'fetch-failed: ' + e.message });
    });
  });
}

const FETCH_MAX_ATTEMPTS = 3;
const FETCH_RETRY_BASE_MS = 600;
function fetchRetryable(result) {
  if (!result || result.ok) return false;
  if (result.status === 408 || result.status === 429 || (result.status >= 500 && result.status <= 599)) return true;
  return result.status === 0 && typeof result.error === 'string' &&
    /^(request-error|response-error|fetch-failed):/.test(result.error);
}
async function fetchText(url) {
  let result = { ok: false, status: 0, text: '', error: 'not-started' };
  for (let attempt = 0; attempt < FETCH_MAX_ATTEMPTS; attempt++) {
    try {
      result = await fetchTextOnce(url);
    } catch (e) {
      result = { ok: false, status: 0, text: '', error: 'fetch-failed: ' + ((e && e.message) || e) };
    }
    if (!fetchRetryable(result) || attempt + 1 >= FETCH_MAX_ATTEMPTS) break;
    await new Promise((resolve) => setTimeout(resolve, FETCH_RETRY_BASE_MS * Math.pow(2, attempt)));
  }
  return result;
}

function registerBridge() {
  ipcMain.handle('biosman:collectLocal', () => collectLocal());
  ipcMain.handle('biosman:scanUSB', async () => {
    try { return await scanUSB(); }
    catch (e) { return { files: [], error: 'scan-failed: ' + e.message }; }
  });
  ipcMain.handle('biosman:fetchText', async (_event, url) => {
    try { return await fetchText(url); }
    catch (e) { return { ok: false, status: 0, text: '', error: 'fetch-failed: ' + e.message }; }
  });
  ipcMain.handle('biosman:notify', async (_event, payload) => {
    try {
      if (!Notification.isSupported()) return { ok: false, error: 'notifications-unsupported' };
      const n = new Notification({ title: (payload && payload.title) || 'BIOSMAN', body: (payload && payload.body) || '' });
      n.show();
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: 'notify-failed: ' + e.message };
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 360,
    minHeight: 560,
    title: 'BIOSMAN',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // External links (vendor support pages etc.) open in the user's
  // default browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'deny' };
  });
  // Same for in-page navigation away from the local file.
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.loadFile(path.join(__dirname, 'index.html'));
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const ja = (app.getLocale() || '').toLowerCase().startsWith('ja');
  const L = (j, e) => (ja ? j : e);
  const template = [];
  if (isMac) {
    template.push({
      label: 'BIOSMAN',
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }],
    });
  }
  template.push({
    label: L('ファイル', 'File'),
    submenu: [isMac ? { role: 'close' } : { role: 'quit' }],
  });
  template.push({
    label: L('編集', 'Edit'),
    submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ],
  });
  template.push({
    label: L('表示', 'View'),
    submenu: [
      { role: 'reload' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
    ],
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  registerBridge();
  buildMenu();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
