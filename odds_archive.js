'use strict';
/* =====================================================================
   永久盤口存檔（2026-12-07 使用者要求：「所有資料都保存，可以長期看見」）

   即時檔都只留幾天（Stake 冰球 3 天、NBA Stake／BET365 7 天、賽程與台彩序列約 8 天），
   舊日期的卡片就看不到盤口。這支程式每輪（round.sh，發布前）把每個即時檔裡的每一場
   合併進 data/archive/<來源>/<台灣日期>.json，永不刪除：
     · 變盤歷史（history、events…有時間戳的列）取聯集：舊列保留、新列加入；同一時間的同一列以較新的版本為準
     · 其餘欄位以「最後觀察時間較新」的那份為準；開盤欄位（名稱含 open）以「最早開始觀察」的那份為準
     · 賽程比分這類沒有歷史的資料：新值覆蓋，但空值不蓋掉舊值
   所以即使即時檔被弄壞、被從空檔重來（12/03、12/06 事故），存檔裡的紀錄也不會少。
   頁面（nhl.html、nba.html）打開舊日期時讀這些日檔，卡片和當天看到的一樣。

   用法：node odds_archive.js                 → 把即時檔併進存檔（round.sh 每輪）
         node odds_archive.js --import <資料夾>  → 把另一份存檔（同樣 <來源>/<日期>.json 結構）併進來（補歷史用）
   ===================================================================== */
const fs = require('fs');
const path = require('path');

const ARCHIVE_DIR = 'data/archive';
// coll：場次所在欄位（null＝最上層就是 {場次: 資料}）；array：場次是陣列，用 keyField 當鍵；identity：同一場可能換鍵時的辨識欄位
const SOURCES = {
  stake_api_odds:     { file: 'data/stake_api_odds.json',     coll: 'games', identity: 'fixtureId' },
  nhl_bet365_odds:    { file: 'data/nhl_bet365_odds.json',    coll: 'games',
                        identity: (e) => (e && e.startTime && e.away && e.home ? `${toMs(e.startTime)}|${e.away}|${e.home}` : null) },
  nhl_pregame:        { file: 'data/nhl_pregame.json',        coll: 'games', array: true, keyField: 'officialId' },
  nhl_lottery_series: { file: 'data/nhl_lottery_series.json', coll: 'games' },
  nba_stake_odds:     { file: 'data/nba_stake_odds.json',     coll: 'matches' },
  nba_bet365_odds:    { file: 'data/nba_bet365_odds.json',    coll: 'matches' },
  nba_pregame:        { file: 'data/nba_pregame.json',        coll: 'games', array: true, keyField: 'officialId' },
  nba_lottery_series: { file: 'data/nba_lottery_series.json', coll: null },
};

const TS_FIELDS = ['at', 'observedAt', 't', 'time'];
function toMs(v) {
  if (v == null || v === '') return null;
  const ms = typeof v === 'number' ? v : (/^\d{12,}$/.test(String(v)) ? Number(v) : Date.parse(v));
  return Number.isFinite(ms) ? ms : null;
}
function rowTs(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  for (const k of TS_FIELDS) { const ms = toMs(r[k]); if (ms != null) return ms; }
  return null;
}
function isRowArray(a) { return Array.isArray(a) && a.length > 0 && a.every((r) => rowTs(r) != null); }
function isRowMap(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const vals = Object.values(o);
  return vals.length > 0 && vals.every(isRowArray);
}
function rowKey(r) { return `${rowTs(r)}|${r.provider || ''}|${r.kind || ''}|${r.market || ''}|${r.side || ''}`; }

// 兩份歷史取聯集；維持原本的排列方向（冰球新→舊、籃球舊→新）。同鍵（同時間同來源）以 b（較新的那份）為準。
function unionRows(a, b) {
  const map = new Map();
  for (const r of a || []) map.set(rowKey(r), r);
  for (const r of b || []) map.set(rowKey(r), r);
  const ref = [a, b].find((x) => Array.isArray(x) && x.length > 1 && rowTs(x[0]) !== rowTs(x[x.length - 1]));
  const desc = ref ? rowTs(ref[0]) > rowTs(ref[ref.length - 1]) : false;
  const order = new Map();
  [...(a || []), ...(b || [])].forEach((r, i) => { const k = rowKey(r); if (!order.has(k)) order.set(k, i); });
  return [...map.entries()]
    .sort(([ka, ra], [kb, rb]) => (desc ? rowTs(rb) - rowTs(ra) : rowTs(ra) - rowTs(rb)) || (order.get(ka) - order.get(kb)))
    .map(([, r]) => r);
}

function obsRange(e) {
  let lo = Infinity, hi = -Infinity;
  const see = (ms) => { if (ms != null) { if (ms < lo) lo = ms; if (ms > hi) hi = ms; } };
  if (Array.isArray(e)) e.forEach((r) => see(rowTs(r)));
  else if (e && typeof e === 'object') {
    for (const [k, v] of Object.entries(e)) {
      if (isRowArray(v)) v.forEach((r) => see(rowTs(r)));
      else if (isRowMap(v)) Object.values(v).forEach((arr) => arr.forEach((r) => see(rowTs(r))));
      else if (/^(lastPregameAt|observedAt|frozenAt|updated|updatedAt)$/.test(k)) see(toMs(v));
    }
  }
  return { lo, hi };
}

// 同一場的兩份資料合併（old＝存檔裡的、cur＝這次看到的）
function mergeEntry(old, cur) {
  if (old == null) return cur;
  if (cur == null) return old;
  if (Array.isArray(old) || Array.isArray(cur)) return unionRows(Array.isArray(old) ? old : [], Array.isArray(cur) ? cur : []);
  const ro = obsRange(old), rc = obsRange(cur);
  const hasObs = Number.isFinite(ro.hi) || Number.isFinite(rc.hi);
  if (!hasObs) {                                   // 賽程比分：新值覆蓋，空值不蓋舊值
    const out = { ...old };
    for (const [k, v] of Object.entries(cur)) if (v != null && v !== '') out[k] = v;
    return out;
  }
  const [base, other] = rc.hi >= ro.hi ? [cur, old] : [old, cur];
  const earliest = rc.lo < ro.lo ? cur : old;
  const out = {};
  for (const k of new Set([...Object.keys(old), ...Object.keys(cur)])) {
    const a = old[k], b = cur[k];
    if (isRowArray(a) || isRowArray(b)) {
      const older = base === cur ? a : b, newer = base === cur ? b : a;   // 同時間同來源的列：取「整份較新」那份的版本
      out[k] = unionRows(Array.isArray(older) ? older : [], Array.isArray(newer) ? newer : []);
    } else if (isRowMap(a) || isRowMap(b)) {
      const m = {};
      for (const sk of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
        const older = base === cur ? (a || {})[sk] : (b || {})[sk], newer = base === cur ? (b || {})[sk] : (a || {})[sk];
        m[sk] = unionRows(older || [], newer || []);
      }
      out[k] = m;
    } else if (/open/i.test(k) && earliest[k] !== undefined) {
      out[k] = earliest[k];
    } else {
      out[k] = base[k] !== undefined ? base[k] : other[k];
    }
  }
  return out;
}

function twDate(ms) { return new Date(ms + 8 * 3600e3).toISOString().slice(0, 10); }
// 這場歸哪一天（台灣日期）：場次編號裡的日期 → date 欄位 → 開賽時間
function dayOf(key, e) {
  const id = String((e && !Array.isArray(e) && e.officialId) || key || '');
  const m = /_(\d{4})(\d{2})(\d{2})(?:_|$)/.exec(id);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (e && !Array.isArray(e)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) return e.date;
    for (const f of ['startTime', 'startISO', 'scheduledStart', 'commence_time']) { const ms = toMs(e[f]); if (ms != null) return twDate(ms); }
  }
  const km = /^(\d{12,})[-|]/.exec(String(key || ''));
  if (km) return twDate(Number(km[1]));
  return null;
}

function entriesOf(src, json) {
  if (!json || typeof json !== 'object') return [];
  const coll = src.coll ? json[src.coll] : json;
  if (!coll || typeof coll !== 'object') return [];
  if (src.array) return (Array.isArray(coll) ? coll : []).filter((g) => g && g[src.keyField]).map((g) => [String(g[src.keyField]), g]);
  if (Array.isArray(coll)) return [];
  const skip = src.coll ? null : /^(updated|updatedAt|version|schemaVersion|provider)$/;
  return Object.entries(coll).filter(([k, v]) => v && typeof v === 'object' && !(skip && skip.test(k)));
}

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } }
function serializeDay(name, day, entries, updated) {
  const keys = Object.keys(entries).sort();
  const rows = keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(entries[k])}`);
  return `{"source":${JSON.stringify(name)},"date":${JSON.stringify(day)},"updated":${JSON.stringify(updated)},"entries":{\n${rows.join(',\n')}\n}}\n`;
}

// pairs：[[鍵, 資料]…]；把它們按日期併進 root/data/archive/<name>/，只寫有變的日檔。回傳 { days, changed, added, skipped }
function mergeIntoArchive(root, name, pairs, nowIso) {
  const src = SOURCES[name] || {};
  const byDay = new Map();
  let skipped = 0;
  for (const [k, e] of pairs) {
    const d = dayOf(k, e);
    if (!d) { skipped++; continue; }
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push([k, e]);
  }
  let changed = 0, added = 0;
  const idOf = typeof src.identity === 'function' ? src.identity
    : src.identity ? (e) => (e && !Array.isArray(e) && e[src.identity] != null ? String(e[src.identity]) : null) : null;
  const dir = path.join(root, ARCHIVE_DIR, name);
  for (const [d, list] of byDay) {
    const file = path.join(dir, `${d}.json`);
    const prev = readJson(file, null);
    const entries = prev && prev.entries ? { ...prev.entries } : {};
    const before = JSON.stringify(entries);
    for (const [k, e] of list) {
      let key = k;
      if (!(key in entries) && idOf) {                                             // 同一場換了鍵（例：補回時的 -restored- 鍵）→ 併進原本那筆
        const want = idOf(e);
        const hit = want != null && Object.keys(entries).find((x) => idOf(entries[x]) === want);
        if (hit) key = hit;
      }
      if (!(key in entries)) added++;
      entries[key] = mergeEntry(entries[key], e);
    }
    if (JSON.stringify(entries) === before && prev) continue;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, serializeDay(name, d, entries, nowIso));
    JSON.parse(fs.readFileSync(tmp, 'utf8'));
    fs.renameSync(tmp, file);
    changed++;
  }
  return { days: byDay.size, changed, added, skipped };
}

function runLive(root, nowIso = new Date().toISOString()) {
  const out = {};
  for (const [name, src] of Object.entries(SOURCES)) {
    const json = readJson(path.join(root, src.file), null);
    if (!json) { out[name] = 'unreadable (skipped)'; continue; }      // 壞檔／缺檔：這輪不動存檔
    out[name] = mergeIntoArchive(root, name, entriesOf(src, json), nowIso);
  }
  return out;
}

function runImport(root, fromDir, nowIso = new Date().toISOString()) {
  const out = {};
  for (const name of Object.keys(SOURCES)) {
    const dir = path.join(fromDir, name);
    if (!fs.existsSync(dir)) continue;
    const pairs = [];
    for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()) {
      const j = readJson(path.join(dir, f), null);
      if (j && j.entries) for (const [k, e] of Object.entries(j.entries)) pairs.push([k, e]);
    }
    out[name] = mergeIntoArchive(root, name, pairs, nowIso);
  }
  return out;
}

module.exports = { SOURCES, ARCHIVE_DIR, rowTs, unionRows, mergeEntry, dayOf, entriesOf, mergeIntoArchive, runLive, runImport, serializeDay };

if (require.main === module) {
  const i = process.argv.indexOf('--import');
  const res = i > 0 ? runImport(process.cwd(), process.argv[i + 1]) : runLive(process.cwd());
  const parts = Object.entries(res).map(([k, v]) => (typeof v === 'string' ? `${k}:${v}` : `${k}:${v.changed}/${v.days}日+${v.added}${v.skipped ? `(略${v.skipped})` : ''}`));
  console.log(`[odds-archive] ${parts.join(' ')}`);
}
