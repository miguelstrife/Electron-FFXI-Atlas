'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PANELS, ZONES, TOOLBAR_GROUPS, defaultLayout, sanitizeLayout, movePanel, zoneOf,
} = require('../src/layout');

test('defaultLayout puts every panel on the right, in order', () => {
  const layout = defaultLayout();
  assert.deepEqual(layout.zones.right, [...PANELS]);
  assert.deepEqual(layout.zones.left, []);
  assert.deepEqual(layout.zones.bottom, []);
  assert.deepEqual(layout.collapsed, {});
});

test('sanitizeLayout returns the default for unusable input', () => {
  for (const bad of [null, undefined, 42, 'layout', []]) {
    assert.deepEqual(sanitizeLayout(bad), defaultLayout());
  }
});

test('sanitizeLayout drops unknown panels and duplicates', () => {
  const layout = sanitizeLayout({
    zones: {
      left: ['treasure', 'treasure', 'not-a-panel'],
      right: ['nm'],
      bottom: [],
    },
  });
  assert.deepEqual(layout.zones.left, ['treasure']);
  assert.equal(zoneOf(layout, 'treasure'), 'left');
  assert.equal(zoneOf(layout, 'nm'), 'right');
});

test('sanitizeLayout appends missing panels to the default zone in order', () => {
  const layout = sanitizeLayout({ zones: { bottom: ['nm'] } });
  assert.deepEqual(layout.zones.bottom, ['nm']);
  assert.deepEqual(
    layout.zones.right,
    PANELS.filter((panel) => panel !== 'nm'),
  );
  // Every panel appears exactly once across all zones.
  const all = ZONES.flatMap((zone) => layout.zones[zone]);
  assert.deepEqual([...all].sort(), [...PANELS].sort());
});

test('sanitizeLayout keeps only boolean collapsed states of known panels', () => {
  const layout = sanitizeLayout({
    collapsed: { nm: true, treasure: 'yes', bogus: true },
  });
  assert.deepEqual(layout.collapsed, { nm: true });
});

test('movePanel reorders within a zone', () => {
  const layout = movePanel(defaultLayout(), 'nm', 'right', 0);
  assert.equal(layout.zones.right[0], 'nm');
  assert.equal(layout.zones.right.length, PANELS.length);
});

test('movePanel moves across zones and clamps the index', () => {
  const layout = movePanel(defaultLayout(), 'treasure', 'bottom', 99);
  assert.deepEqual(layout.zones.bottom, ['treasure']);
  assert.ok(!layout.zones.right.includes('treasure'));
  const front = movePanel(layout, 'nm', 'bottom', -5);
  assert.deepEqual(front.zones.bottom, ['nm', 'treasure']);
});

test('movePanel ignores unknown panels and zones', () => {
  const base = defaultLayout();
  assert.deepEqual(movePanel(base, 'nope', 'left', 0), base);
  assert.deepEqual(movePanel(base, 'nm', 'ceiling', 0), base);
});

test('movePanel does not mutate its input', () => {
  const base = defaultLayout();
  movePanel(base, 'nm', 'left', 0);
  assert.deepEqual(base, defaultLayout());
});

test('defaultLayout carries the toolbar groups in their default order', () => {
  assert.deepEqual(defaultLayout().toolbar, [...TOOLBAR_GROUPS]);
});

test('sanitizeLayout keeps a saved toolbar order and repairs it', () => {
  const layout = sanitizeLayout({ toolbar: ['zoom', 'tracking', 'zoom', 'bogus'] });
  // Unknown ids dropped, duplicates removed, missing groups
  // appended in their default order.
  assert.deepEqual(
    layout.toolbar,
    ['zoom', 'tracking', 'view', 'layers', 'nav', 'window'],
  );
  // A non-array toolbar falls back to the default order.
  assert.deepEqual(sanitizeLayout({ toolbar: 'zoom' }).toolbar, [...TOOLBAR_GROUPS]);
});

test('movePanel preserves the toolbar order', () => {
  const base = sanitizeLayout({ toolbar: ['window', 'tracking', 'view', 'layers', 'nav', 'zoom'] });
  const moved = movePanel(base, 'nm', 'left', 0);
  assert.deepEqual(moved.toolbar, base.toolbar);
});
