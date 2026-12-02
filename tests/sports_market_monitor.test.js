'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const { renderPlatformMonitor, timeText } = require('../sports-market-monitor.js');

test('三平台收合列只顯示目前方向與是否對調，時間與來源只在明細', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const monitor = renderPlatformMonitor({
    documentRef: dom.window.document,
    sources: [
      {
        key: 'stake', label: 'STAKE', current: '暴龍讓3.5', changed: true,
        details: [['獨贏', '客 熱火 2.25／主 暴龍 1.58']],
        events: [{ at: '2026-10-03T15:57:05.999Z', text: '熱火 → 暴龍' }],
        sourceLabel: 'Stake 官網',
      },
      { key: 'bet365', label: 'BET365', current: '暴龍讓3.5', changed: false, details: [], events: [], sourceLabel: 'BET365 官網' },
      { key: 'taiwan', label: '台彩', current: '暴龍讓3.5', changed: false, details: [], events: [], sourceLabel: '玩運彩開盤' },
    ],
  });

  assert.ok(monitor.classList.contains('source-count-3'));
  const head = monitor.querySelector('.market-monitor-head');
  assert.match(head.textContent, /STAKE暴龍讓3\.5曾對調/);
  assert.doesNotMatch(head.textContent, /23:57|官網|2\.25/);
  assert.equal(monitor.querySelector('.market-monitor-details').hidden, true);

  head.click();
  assert.equal(head.getAttribute('aria-expanded'), 'true');
  assert.equal(monitor.querySelector('.market-monitor-details').hidden, false);
  assert.match(monitor.querySelector('.market-monitor-details').textContent, /23:57熱火 → 暴龍/);
  assert.match(monitor.querySelector('.market-monitor-details').textContent, /Stake 官網/);
});

test('NHL 兩平台版維持兩欄且缺盤顯示待資料', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const monitor = renderPlatformMonitor({
    documentRef: dom.window.document,
    sources: [
      { key: 'stake', label: 'STAKE', current: '企鵝讓1.5', changed: false, details: [], events: [] },
      { key: 'bet365', label: 'BET365', current: '未取得方向', available: false, details: [], events: [] },
    ],
  });

  assert.ok(monitor.classList.contains('source-count-2'));
  assert.equal(monitor.querySelectorAll('.market-platform').length, 2);
  assert.match(monitor.querySelector('.market-platform.bet365').textContent, /未取得方向待資料/);
});

test('籃球讓分級距：格子顯示開盤→現在＋級距與該級距歷史，樣本少淡化', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const monitor = renderPlatformMonitor({
    documentRef: dom.window.document,
    sources: [
      { key: 'stake', label: 'STAKE', current: '熱火讓6.5', move: { text: '7.5→6.5', group: '微調', tone: '' },
        stats: { n: 20, pills: [{ text: '熱門 55%' }, { text: '受讓 65%', hot: true }, { text: '大 60%', hot: true }] } },
      { key: 'bet365', label: 'BET365', current: '熱火讓9.5', move: { text: '7.5→9.5', group: '加深', tone: 'hot' },
        stats: { n: 4, few: true, pills: [{ text: '熱門 75%' }] } },
      { key: 'taiwan', label: '台彩', current: '熱火讓6.5', move: { text: '沒變', group: '微調' }, stats: { n: 0 } },
    ],
  });
  const cells = monitor.querySelectorAll('.market-platform');
  assert.ok(cells[0].classList.contains('has-move'));
  assert.match(cells[0].textContent, /熱火讓6\.5.*7\.5→6\.5微調.*受讓 65%.*20場/);
  assert.equal(cells[0].querySelectorAll('.market-stat.hot').length, 2);
  assert.ok(cells[1].querySelector('.market-move.hot'));
  assert.ok(cells[1].querySelector('.market-stats.few'));
  assert.match(cells[2].textContent, /此級距尚無紀錄/);
});

test('顯示時間固定轉成台灣時間', () => {
  assert.equal(timeText('2026-10-03T15:57:05.999Z'), '23:57');
});

test('籃球大小分基準一行＋三平台下方多平台組合（2026-12-03）', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const monitor = renderPlatformMonitor({
    documentRef: dom.window.document,
    combo: [
      { label: '3家加深', n: 15, pills: [{ text: '熱門 93%', hot: true }, { text: '受讓 60%', hot: true }], base: '熱門常態 80%', title: 't' },
      { label: '1家縮小', n: 3, few: true, pills: [{ text: '熱門 67%' }] },
    ],
    sources: [
      { key: 'stake', label: 'STAKE', current: '灰狼讓5.5', move: { text: '沒變', group: '微調' }, stats: { n: 182, pills: [{ text: '熱門 66%' }] },
        tot: { move: { text: '228.5→230.5', group: '上調', tone: 'hot' }, stats: { n: 40, pills: [{ text: '大 55%' }], title: 'NBA「Stake 大小上調」' } } },
      { key: 'bet365', label: 'BET365', current: '灰狼讓5.5', move: { text: '4.5→5.5', group: '微調' }, stats: { n: 205, pills: [] } },
      { key: 'taiwan', label: '台彩', current: '灰狼讓5.5', move: { text: '4.5→5.5', group: '微調' }, stats: { n: 207, pills: [] },
        tot: { move: { text: '229.5 沒變', group: '微調', tone: '' }, stats: { n: 0, emptyText: '此組尚無紀錄' } } },
    ],
  });
  const cells = monitor.querySelectorAll('.market-platform');
  assert.match(cells[0].querySelector('.market-tot').textContent, /大小228\.5→230\.5上調大 55%40場/);
  assert.ok(cells[0].querySelector('.market-tot-grp.hot'));
  assert.equal(cells[1].querySelector('.market-tot'), null);
  assert.match(cells[2].querySelector('.market-tot').textContent, /229\.5 沒變微調此組尚無紀錄/);
  const combo = monitor.querySelector('.market-combo');
  assert.ok(combo && combo.parentNode === monitor);                       // 在三平台列下面、不在可點的標頭裡
  assert.match(combo.textContent, /3家加深熱門 93%受讓 60%熱門常態 80%15場/);
  assert.ok(combo.querySelectorAll('.market-combo-item')[1].classList.contains('few'));
  assert.equal(monitor.querySelector('.market-platform:last-child'), cells[2]);  // 最後一欄的右框線規則不受影響
});

test('沒有組合與大小資料時，版面和以前一樣', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const monitor = renderPlatformMonitor({ documentRef: dom.window.document,
    sources: [{ key: 'stake', label: 'STAKE', current: '企鵝讓1.5', details: [], events: [] }] });
  assert.equal(monitor.querySelector('.market-combo'), null);
  assert.equal(monitor.querySelector('.market-tot'), null);
});
