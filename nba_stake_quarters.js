'use strict';
/* =====================================================================
   Stake NBA 單節大小盤蒐集（2026-12-20 使用者：「明天開始蒐集STAKE的單節大小分盤口」）
   · 2026-12-20 使用者：「抓開賽前的第四節盤口就好，不要高頻率抓」→ 只抓還沒開賽的場次（每 15 分鐘一輪），開賽後不抓盤口
   · 盤口：odds-data.stake.com（賽前開第 1～3 節；第 4 節有開就一起記）
   · 開賽時間、完賽後各節得分：ESPN scoreboard
   · 存檔：data/archive/nba_stake_quarters/<台灣日期>.json，永不刪除；盤口只加不改，有變才加一列
   每列：t 時間、line 盤口、o 大賠率、u 小賠率、act 可否下注
   完賽後 summary：每節以「開賽前最後一盤」判大小；沒開過就留 null，不用別的盤代替。
   · 2026-12-21 使用者：電腦斷線要改由 GitHub 雲端抓（同專案 Stake 的一貫做法）。電腦（SBP-Local-Stake-Quarters）與
     GitHub 備援（fallback-stake.yml）都把日檔送到主機 ops/oracle/merge_quarters.js 用 mergeDay 合併，不直接覆蓋；
     GitHub 抓的列帶 src:"github"（環境變數 QUARTERS_SRC）。
   ===================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const { translateNbaTeam } = require('./nba_odds_core.js');
const { SCHEDULES, flattenSchedule, requestJson } = require('./nba_stake_odds.js');

const DIR = path.join(__dirname, 'data', 'archive', 'nba_stake_quarters');
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const PLAYSPORT_CODE = Object.freeze({ PHX: 'PHO', UTAH: 'UTA', WSH: 'WAS' });   // 其餘縮寫 ESPN 與玩運彩相同
const HOUR = 3600e3;
const SRC = process.env.QUARTERS_SRC || '';   // 'github'＝雲端備援抓的

const iso = (ms) => new Date(ms).toISOString();
const twDate = (ms) => iso(ms + 8 * HOUR).slice(0, 10);
const usDate = (ms) => iso(ms - 5 * HOUR).slice(0, 10).replace(/-/g, '');

function parseQuarterTotals(body) {
  const group = ((body && body.groups) || []).find((g) => g && g.name === 'quarters');
  const byQuarter = {};
  for (const market of group ? (group.markets || []).flat() : []) {
    if (!/Quarter - Total$/.test(market.name || '')) continue;
    const spec = /quarternr=([1-4])\|total=([\d.]+)/.exec(market.specifiers || '');
    if (!spec) continue;
    const price = (word) => (market.outcomes || []).find((o) => new RegExp(`^${word}\\b`, 'i').test(o.name || ''));
    const over = price('Over'), under = price('Under');
    if (!over || !under) continue;
    (byQuarter[spec[1]] = byQuarter[spec[1]] || []).push({
      line: Number(spec[2]), o: Number(over.odds), u: Number(under.odds),
      act: market.status === 'active' && over.active !== false && under.active !== false,
    });
  }
  // 同一節有好幾條線時取兩邊賠率最接近的主盤（可下注的優先）
  for (const q of Object.keys(byQuarter)) {
    byQuarter[q] = byQuarter[q].sort((a, b) => (b.act - a.act) || Math.abs(a.o - a.u) - Math.abs(b.o - b.u))[0];
  }
  return byQuarter;
}

function parseEspn(payload) {
  return ((payload && payload.events) || []).map((event) => {
    const comp = event.competitions[0];
    const side = (which) => comp.competitors.find((c) => c.homeAway === which);
    const away = side('away'), home = side('home');
    const start = Date.parse(event.date);
    const code = (t) => PLAYSPORT_CODE[t.team.abbreviation] || t.team.abbreviation;
    let names;
    try { names = [translateNbaTeam(away.team.displayName), translateNbaTeam(home.team.displayName)]; } catch (_) { return null; }
    const scores = (t) => (t.linescores || []).map((x) => Number(x.value));
    const type = (comp.status || event.status).type || {};
    return {
      officialId: `NBA_${twDate(start).replace(/-/g, '')}_${code(away)}@${code(home)}`,
      start, away: names[0], home: names[1], qAway: scores(away), qHome: scores(home),
      period: Number((comp.status || event.status).period) || 0,
      clock: String((comp.status || event.status).displayClock || ''),
      state: type.state || 'pre', statusName: type.name || '',
    };
  }).filter(Boolean);
}

function quarterPoints(game, q) {
  const a = game.qAway[q - 1], h = game.qHome[q - 1];
  return Number.isFinite(a) && Number.isFinite(h) ? a + h : null;
}

function addObservation(entry, quarters, now) {
  let added = 0;
  entry.quarters = entry.quarters || {};
  for (const [q, m] of Object.entries(quarters)) {
    const rows = entry.quarters[`q${q}`] = entry.quarters[`q${q}`] || [];
    const last = rows[rows.length - 1];
    if (last && last.line === m.line && last.o === m.o && last.u === m.u && last.act === m.act) continue;
    rows.push({ t: iso(now), ...m, ...(SRC ? { src: SRC } : {}) });
    added++;
  }
  return added;
}

function summarize(entry) {
  const out = { rule: '開賽前最後一個可下注的盤', quarters: {} };
  let pattern = '';
  for (let q = 1; q <= 4; q++) {
    const pts = quarterPoints(entry, q);
    const before = ((entry.quarters || {})[`q${q}`] || []).filter((r) => r.act).pop() || null;
    const result = before && pts != null ? (pts > before.line ? '大' : pts < before.line ? '小' : '走') : null;
    out.quarters[`q${q}`] = { pts, line: before ? before.line : null, o: before ? before.o : null, u: before ? before.u : null, at: before ? before.t : null, result };
    pattern += result || '？';
  }
  out.pattern = pattern;
  return out;
}

// 合併兩份同一天的檔（電腦、GitHub 各自接著不同時間點的檔抓）：盤口列取聯集、照時間排、連續相同的只留第一列；
// 有完賽比分就用合併後的盤重新判定。只增不減。
const sameOdds = (a, b) => a.line === b.line && a.o === b.o && a.u === b.u && a.act === b.act;
function mergeRows(a = [], b = []) {
  const all = [...new Map([...a, ...b].map((r) => [`${r.t}|${r.line}|${r.o}|${r.u}|${r.act}`, r])).values()]
    .sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : 0));
  const out = [];
  for (const r of all) if (!out.length || !sameOdds(out[out.length - 1], r)) out.push(r);
  return out;
}
function mergeEntry(a, b) {
  if (!a || !b) return a || b;
  const out = { ...a, ...b, quarters: {} };
  for (const q of new Set([...Object.keys(a.quarters || {}), ...Object.keys(b.quarters || {})])) out.quarters[q] = mergeRows((a.quarters || {})[q], (b.quarters || {})[q]);
  const fin = [b, a].find((e) => e.status === 'finished' && Array.isArray(e.qAway));
  if (fin) { Object.assign(out, { qAway: fin.qAway, qHome: fin.qHome, status: 'finished' }); out.summary = summarize(out); }
  return out;
}
function mergeDay(a, b) {
  if (!a || !b) return a || b;
  const entries = { ...(a.entries || {}) };
  for (const [id, e] of Object.entries(b.entries || {})) entries[id] = mergeEntry(entries[id], e);
  return { ...a, ...b, entries, updated: [a.updated, b.updated].filter(Boolean).sort().pop() };
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
function saveDay(day, doc) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${day}.json`), temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc)}\n`);
  fs.renameSync(temp, file);
}

async function fetchEspn(now) {
  const days = [...new Set([usDate(now - 6 * HOUR), usDate(now + 18 * HOUR)])];
  const games = [];
  for (const d of days) {
    const r = await fetch(`${ESPN}?dates=${d}&limit=100`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`ESPN HTTP ${r.status}`);
    games.push(...parseEspn(await r.json()));
  }
  return [...new Map(games.map((g) => [g.officialId, g])).values()];
}

// 一輪：未開賽的抓盤口、已完賽的補比分與判定、進行中的不動
async function collectOnce({ now = Date.now(), request = requestJson, espn = fetchEspn } = {}) {
  const games = await espn(now);
  const payloads = [];
  for (const endpoint of Object.values(SCHEDULES)) {
    try { payloads.push(await request(endpoint)); } catch (e) { if (endpoint === SCHEDULES.regular) throw e; }
  }
  const fixtures = flattenSchedule(payloads).map((f) => {
    try { const [home, away] = String(f.name).split(' - '); return { slug: f.slug, start: Number(f.date || f.startTime), home: translateNbaTeam(home), away: translateNbaTeam(away) }; } catch (_) { return null; }
  }).filter(Boolean);
  const docs = new Map();
  const stats = { games: 0, rows: 0, unmatched: 0, failed: [], changed: [] };
  for (const game of games) {
    const day = twDate(game.start);
    if (game.state === 'in' || (game.state === 'pre' && (game.start <= now || game.start - now > 24 * HOUR))) continue;
    if (!docs.has(day)) docs.set(day, { doc: readJson(path.join(DIR, `${day}.json`)) || { source: 'nba_stake_quarters', date: day, entries: {} }, dirty: false });
    const slot = docs.get(day);
    const old = slot.doc.entries[game.officialId];
    if (game.state === 'post') {
      if (!old || old.summary) continue;
      if (!/FINAL/.test(game.statusName)) { if (old.status !== game.statusName) { old.status = game.statusName; slot.dirty = true; } continue; }   // 延賽／取消不判
      Object.assign(old, { qAway: game.qAway, qHome: game.qHome, status: 'finished' });
      old.summary = summarize(old);
      slot.dirty = true;
      continue;
    }
    const fixture = fixtures.find((f) => f.home === game.home && f.away === game.away && Math.abs(f.start - game.start) <= 3 * HOUR);
    const slug = (fixture && fixture.slug) || (old && old.slug);
    if (!slug) { stats.unmatched++; continue; }
    try {
      const body = await request(`/odds/${encodeURIComponent(slug)}`);
      if (String(body && body.fixture && body.fixture.status || '').toLowerCase() === 'live') continue;   // 提早開打：場中盤不收
      const quarters = parseQuarterTotals(body);
      const entry = old || { officialId: game.officialId, away: game.away, home: game.home, slug, scheduledStart: iso(game.start), quarters: {} };
      const added = addObservation(entry, quarters, Date.now());
      stats.games++; stats.rows += added;
      if (added || !old) { slot.doc.entries[game.officialId] = entry; slot.dirty = true; }
    } catch (e) { stats.failed.push(`${game.officialId} ${String(e.message).slice(0, 80)}`); }
  }
  for (const [day, { doc, dirty }] of docs) if (dirty) { doc.updated = iso(Date.now()); saveDay(day, doc); stats.changed.push(day); }
  return stats;
}

module.exports = { DIR, parseQuarterTotals, parseEspn, addObservation, summarize, mergeDay, collectOnce };

if (require.main === module) collectOnce().then((s) => console.log(JSON.stringify(s))).catch((e) => { console.error(`單節盤蒐集失敗：${e.message}`); process.exitCode = 1; });
