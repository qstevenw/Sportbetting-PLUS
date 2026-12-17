// Shared helpers for the Windows local runner (2026-11-22).
// Why this exists: GitHub account suspended -> Actions dead; Oracle host not yet obtained.
// This PC runs the same steps as ops/oracle/round.sh / picks.sh every 5 minutes via Task Scheduler.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const APP = process.env.SBPLUS_APP || 'D:/sbplus-local/app';
const LOGDIR = 'D:/sbplus-local/logs';
fs.mkdirSync(LOGDIR, { recursive: true });

function tw() {
  return new Date(Date.now() + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19);
}

function logger(name) {
  const file = path.join(LOGDIR, name + '.log');
  try { if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + '.1'); } catch (_) {}
  return (msg) => {
    const line = `[${tw()} TW] ${msg}`;
    fs.appendFileSync(file, line + '\n');
    process.stdout.write(line + '\n');
  };
}

const NOISE = /WARNING|INFO: |Patchright|═|║|╔|╚|^\s*$/;

// Run one project script. On timeout kill the whole process tree (taskkill /T): scrapers start a
// Python stealth-browser sidecar, and killing only node leaves those running forever on Windows.
function runNode(log, script, limitSec, extraEnv = {}, args = []) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let stdout = '', stderr = '', timedOut = false;
    const child = spawn(process.execPath, [script, ...args], {
      cwd: APP, windowsHide: true,
      env: { ...process.env, PYTHON_BIN: process.env.PYTHON_BIN || 'python', ...extraEnv },
    });
    child.stdout.on('data', (d) => { stdout += d; if (stdout.length > 8e6) stdout = stdout.slice(-4e6); });
    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > 8e6) stderr = stderr.slice(-4e6); });
    const timer = setTimeout(() => {
      timedOut = true;
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    }, limitSec * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const out = `${stdout}\n${stderr}`.split(/\r?\n/).filter((l) => !NOISE.test(l));
      const secs = Math.round((Date.now() - t0) / 1000);
      const ok = code === 0 && !timedOut;
      log(`${ok ? 'OK  ' : 'FAIL'} ${script} ${args.join(' ')} (${secs}s${timedOut ? ', TIMEOUT' : ''})`);
      for (const l of out.slice(-3)) log('     ' + l.slice(0, 300));
      resolve({ ok, stdout });
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// SSH to the Oracle host.
// 2026-12-18 (user: 「好，加重試」, then 「修連線問題」「我只要確保能抓到資料就好」): since 12/16 about 1 in 10 new SSH
// connections from this PC to the host times out. Measured 12/18 01:4x TW with the same TCP test, 40 tries each:
// host:22 37/40, but google:443, github:22 and Oracle Osaka object storage:443 all 40/40, and the host's sshd shows no
// MaxStartups throttling / fail2ban / listen overflow. So the loss is on the way to this one host, not this PC's line.
// The runner used to open ~20 separate connections per round and skip a whole step on the first failure. Now:
//   · each step moves all its files in ONE connection (pullFiles / pushFiles: a tar stream; uploads are unpacked into
//     a temp dir on the host and moved into place only after every sha1 matches),
//   · ssh's own failures (exit 255: connect timeout, network down, connection dropped) are retried 3 times after
//     3 / 8 / 15 s. Every remote command here is safe to run again (cat/tar, touch, verified upload, flock'd publish.sh).
//     No retry when the remote command itself failed (exit != 255) or spawnSync hit its time limit (status null).
//   · retries per process are capped (budget) so a dead network cannot push stake_push past its 10-min task limit.
// Host address and key path come from runner.local.json next to this file (or env SBPLUS_HOST / SBPLUS_SSH_KEY).
// That file is NOT in version control: the GitHub copy of this runner is public.
let LOCAL = null;
function sshBase() {
  if (!LOCAL) {
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'runner.local.json'), 'utf8')); } catch (_) {}
    const host = process.env.SBPLUS_HOST || cfg.host;
    const key = process.env.SBPLUS_SSH_KEY || cfg.key;
    if (!host || !key) throw new Error('runner.local.json needs {"host": "user@address", "key": "path/to/private_key"}');
    LOCAL = { host, key };
  }
  return ['-i', LOCAL.key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10',
    '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3', LOCAL.host];
}

let sshRetryBudget = Number(process.env.SBPLUS_SSH_RETRY_BUDGET || 8);
const RETRY_WAIT_MS = [3000, 8000, 15000];
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const maskIp = (s) => String(s).replace(/\d+\.\d+\.\d+\.\d+/g, 'host');
const errText = (r) => maskIp(String(r.stderr || r.error || '').trim()).slice(0, 200);

function sshRetry(sshArgs, cmd, opts, log, tries = RETRY_WAIT_MS.length + 1, waits = RETRY_WAIT_MS) {
  for (let i = 1; ; i++) {
    const r = spawnSync('ssh', [...sshArgs, cmd], opts);
    if (r.status !== 255 || i >= tries || sshRetryBudget <= 0) return r;
    sshRetryBudget--;
    const why = maskIp(String(r.stderr || '').trim().split(/\r?\n/).pop()).slice(0, 120);
    if (log) log(`     ssh retry ${i}/${tries - 1} (${why})`);
    sleepSync(Array.isArray(waits) ? waits[Math.min(i - 1, waits.length - 1)] : waits);
  }
}

// Run one command on the host. stdout/stderr are Buffers.
function ssh(cmd, { input, timeoutMs = 120e3, log } = {}) {
  return sshRetry(sshBase(), cmd, { input, timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 * 1024 }, log);
}

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
// File names go into shell commands: plain relative paths only.
function safeRel(rel) {
  if (!/^[A-Za-z0-9._-][A-Za-z0-9._/-]*$/.test(rel) || rel.split('/').includes('..') || rel.length > 99) {
    throw new Error(`unsafe file name: ${rel}`);
  }
  return rel;
}

// Minimal POSIX ustar writer/reader (regular files only), so no tar.exe is needed on this PC.
function tarPack(entries) {
  const parts = [];
  const now = Math.floor(Date.now() / 1000).toString(8).padStart(11, '0');
  for (const { name, data } of entries) {
    const h = Buffer.alloc(512);
    h.write(safeRel(name), 0, 100, 'ascii');
    h.write('0000664\0', 100, 'ascii');            // same mode `cat > file` gave with the host's umask 002
    h.write('0000000\0', 108, 'ascii');
    h.write('0000000\0', 116, 'ascii');
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
    h.write(now + '\0', 136, 'ascii');
    h.write('        ', 148, 'ascii');
    h.write('0', 156, 'ascii');
    h.write('ustar\0', 257, 'ascii');
    h.write('00', 263, 'ascii');
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

function tarUnpack(buf) {
  const out = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) return out;
    const str = (at, len) => { const s = h.subarray(at, at + len); const z = s.indexOf(0); return s.subarray(0, z < 0 ? len : z).toString('utf8'); };
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== parseInt(str(148, 8).trim(), 8)) throw new Error('download damaged (tar header checksum)');
    const prefix = str(345, 155);
    const name = (prefix ? prefix + '/' : '') + str(0, 100);
    const size = parseInt(str(124, 12).trim(), 8);
    const start = off + 512;
    if (!Number.isFinite(size) || start + size > buf.length) throw new Error(`download cut off in ${name}`);
    if (h[156] === 48 || h[156] === 0) out.set(name, buf.subarray(start, start + size));
    off = start + Math.ceil(size / 512) * 512;
  }
  throw new Error('download cut off (no end of archive)');
}

// ONE connection: download files under `base` on the host. `names` must all exist; `optional` may be missing.
// Returns Map name -> Buffer (missing optional files are absent). Throws on any failure.
function pullFiles(base, names, { optional = [], log, timeoutMs = 180e3 } = {}) {
  const list = (a) => a.map(safeRel).join(' ');
  const cmd = `cd ${base} || exit 4; set --; `
    + `for f in ${list(names)}; do [ -f "$f" ] || { echo "missing on host: $f" >&2; exit 3; }; set -- "$@" "$f"; done; `
    + (optional.length ? `for f in ${list(optional)}; do [ -f "$f" ] && set -- "$@" "$f"; done; ` : '')
    + 'exec tar -cf - --format=ustar -- "$@"';
  const r = ssh(cmd, { timeoutMs, log });
  if (r.status !== 0) throw new Error(errText(r) || `ssh exit ${r.status}`);
  const files = tarUnpack(r.stdout);
  for (const n of names) if (!files.has(n)) throw new Error(`${n} missing from download`);
  return files;
}

// ONE connection: upload files ([{ rel, data }]) to `base` on the host. The host unpacks them into a temp dir, checks
// every sha1, and only then moves each into place (each mv is atomic); then runs `after` (e.g. touch a heartbeat).
// Nothing is installed if any byte is missing. Returns true when everything (including `after`) succeeded.
function pushFiles(base, files, { after = '', log, timeoutMs = 180e3 } = {}) {
  const rels = files.map((f) => safeRel(f.rel));
  const dirs = [...new Set(rels.map((r) => path.posix.dirname(r)))];
  const sums = files.map((f) => `'${sha1(f.data)}  ${f.rel}'`).join(' ');
  const cmd = `cd ${base} || exit 4; `
    + `for d in ${dirs.join(' ')}; do mkdir -p "$d" && find "$d" -maxdepth 1 -name '.*.tmp' -type f -mmin +60 -delete; done; `
    + `find . -maxdepth 1 -name '.up.*.tmp' -type d -mmin +60 -exec rm -rf {} +; `
    + `T=$(mktemp -d ./.up.XXXXXX.tmp) || exit 4; trap 'rm -rf "$T"' EXIT; `
    + 'tar -xmf - -C "$T" || exit 5; '
    + `(cd "$T" && printf '%s\\n' ${sums} | sha1sum -c --status) || { echo 'upload incomplete (sha1 mismatch or cut off), host files kept' >&2; exit 6; }; `
    + `for f in ${rels.join(' ')}; do mv -f "$T/$f" "$f" || exit 7; done; `
    + (after ? `{ ${after}; } || { echo 'files installed, but this failed: ${after.replace(/'/g, '')}' >&2; exit 8; }` : 'true');
  const label = files.map((f) => `${path.posix.basename(f.rel)} (${f.data.length} B)`).join(', ');
  const r = ssh(cmd, { input: tarPack(files.map((f) => ({ name: f.rel, data: f.data }))), timeoutMs, log });
  if (log) log(r.status === 0 ? `uploaded ${label}` : `upload FAILED ${label}: ${errText(r) || 'ssh exit ' + r.status}`);
  return r.status === 0;
}

module.exports = { APP, LOGDIR, tw, logger, runNode, sshRetry, ssh, sshBase, pullFiles, pushFiles, tarPack, tarUnpack, sha1, errText };
