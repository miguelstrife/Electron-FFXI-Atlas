'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  keyFor, sanitizeTodMap, createTodStore, windowStatus, formatDuration, formatClock,
} = require('../src/tod');

const MIN = 60000;
const HOUR = 60 * MIN;

test('keyFor joins zone and name', () => {
  assert.equal(keyFor(100, 'Valkurm Emperor'), '100:Valkurm Emperor');
});

test('sanitizeTodMap keeps only plausible epoch values', () => {
  assert.deepEqual(
    sanitizeTodMap({ '1:A': 1700000000000, '2:B': -5, '3:C': 'soon', '4:D': NaN, '5:E': 0 }),
    { '1:A': 1700000000000 }
  );
  assert.deepEqual(sanitizeTodMap(null), {});
  assert.deepEqual(sanitizeTodMap([1, 2]), {});
  assert.deepEqual(sanitizeTodMap('nope'), {});
});

test('tod store set/get/clear round-trips through toJSON', () => {
  const store = createTodStore({ '100:Serket': 123 });
  assert.equal(store.get('100:Serket'), 123);
  assert.equal(store.get('100:Missing'), null);
  store.set('100:Serket', 456);
  assert.equal(store.get('100:Serket'), 456);
  store.set('100:Bad', -1);
  assert.equal(store.has('100:Bad'), false);
  const restored = createTodStore(JSON.parse(JSON.stringify(store.toJSON())));
  assert.equal(restored.get('100:Serket'), 456);
  store.clear('100:Serket');
  assert.equal(store.get('100:Serket'), null);
});

test('windowStatus is null without a TOD', () => {
  assert.equal(windowStatus({ window: { min: 10, max: 15 } }, null, 1000), null);
  assert.equal(windowStatus({}, 0, 1000), null);
});

test('windowless and lottery NMs report elapsed time only', () => {
  const tod = 10 * HOUR;
  const status = windowStatus({ kind: 'lottery' }, tod, tod + 2 * HOUR);
  assert.equal(status.state, 'elapsed');
  assert.equal(status.elapsedMs, 2 * HOUR);
});

test('windowed NM walks waiting -> open -> passed', () => {
  const nm = { window: { min: 10, max: 15 } };
  const tod = 100 * MIN;
  const waiting = windowStatus(nm, tod, tod + 5 * MIN);
  assert.equal(waiting.state, 'waiting');
  assert.equal(waiting.opensInMs, 5 * MIN);
  const open = windowStatus(nm, tod, tod + 12 * MIN);
  assert.equal(open.state, 'open');
  assert.equal(open.closesInMs, 3 * MIN);
  const passed = windowStatus(nm, tod, tod + 16 * MIN);
  assert.equal(passed.state, 'passed');
});

test('interval windows report the sub-window index (kings pattern)', () => {
  // 21-24 h, a new window every 30 min: 7 windows in total.
  const nm = { window: { min: 1260, max: 1440, interval: 30 } };
  const tod = 1700000000000;
  const first = windowStatus(nm, tod, tod + 1260 * MIN);
  assert.equal(first.state, 'open');
  assert.equal(first.windowIndex, 1);
  assert.equal(first.windowCount, 7);
  const third = windowStatus(nm, tod, tod + (1260 + 65) * MIN);
  assert.equal(third.windowIndex, 3);
  const last = windowStatus(nm, tod, tod + 1440 * MIN);
  assert.equal(last.state, 'open');
  assert.equal(last.windowIndex, 7);
});

test('open-ended lottery windows open at the minimum and never pass', () => {
  const nm = { kind: 'lottery', window: { min: 480, max: null } }; // Charybdis
  const tod = 1700000000000;
  const waiting = windowStatus(nm, tod, tod + 7 * HOUR);
  assert.equal(waiting.state, 'waiting');
  assert.equal(waiting.openEnded, true);
  assert.equal(waiting.opensInMs, 1 * HOUR);
  const open = windowStatus(nm, tod, tod + 8 * HOUR);
  assert.equal(open.state, 'open');
  assert.equal(open.openEnded, true);
  assert.equal(open.closesAt, null);
  const stillOpen = windowStatus(nm, tod, tod + 72 * HOUR);
  assert.equal(stillOpen.state, 'open'); // no 'passed' for an open-ended window
});

test('a malformed window falls back to elapsed-only', () => {
  const status = windowStatus({ window: { min: 50, max: 10 } }, 1000, 2000);
  assert.equal(status.state, 'elapsed');
});

test('formatDuration renders HH:MM:SS with unbounded hours', () => {
  assert.equal(formatDuration(0), '00:00:00');
  assert.equal(formatDuration(61 * 1000), '00:01:01');
  assert.equal(formatDuration(2 * HOUR + 41 * MIN + 7 * 1000), '02:41:07');
  assert.equal(formatDuration(73 * HOUR), '73:00:00');
  assert.equal(formatDuration(-5000), '00:00:00');
});

test('formatClock renders local HH:MM', () => {
  const d = new Date(2026, 11, 28, 13, 2, 0);
  assert.equal(formatClock(d.getTime()), '13:02');
});
