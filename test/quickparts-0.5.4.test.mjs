// 0.5.4: the quick panel's parts, each switched on or off in the settings drawer (빠른 패널 구성).
// The panel and drawer half is in test/browser/smoke.mjs (release054).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, migrate, normalizeSetting } from '../modules/store.js';
import { QUICK_GROUP_KEYS, QUICK_FOOT_KEYS, quickShown, buildRosterView } from '../modules/quickbar-pure.js';
import { STRINGS } from '../modules/strings.js';

const ALL_KEYS = [...Object.values(QUICK_GROUP_KEYS), ...Object.values(QUICK_FOOT_KEYS)];

test('every part has a setting that starts on, a name in the drawer, and refuses a non-boolean', () => {
    assert.equal(ALL_KEYS.length, 12);
    assert.equal(new Set(ALL_KEYS).size, ALL_KEYS.length, 'no two parts share a setting');
    for (const key of ALL_KEYS) {
        assert.equal(DEFAULT_SETTINGS[key], true, `${key} starts on, so nothing changes on update`);
        assert.ok(STRINGS.settings.quickParts.names[key], `${key} has a name in the drawer`);
        assert.equal(normalizeSetting(key, 'no'), true);
        assert.equal(normalizeSetting(key, false), false);
    }
    // The switches are named for exactly these parts.
    assert.deepEqual(Object.keys(STRINGS.settings.quickParts.names).sort(), [...ALL_KEYS].sort());
});

test('older data gets every part on, and a stored off survives migrate', () => {
    const root = migrate({ settings: { quickShowRoster: false, quickFootAssets: 'x' } });
    assert.equal(root.settings.quickShowRoster, false);
    assert.equal(root.settings.quickFootAssets, true, 'a broken value falls back to on');
    assert.equal(root.settings.quickShowNames, true);
    assert.equal(quickShown(root.settings, QUICK_GROUP_KEYS.roster), false);
    assert.equal(quickShown(root.settings, QUICK_GROUP_KEYS.names), true);
    // A missing setting shows its part.
    assert.equal(quickShown({}, QUICK_FOOT_KEYS.edit), true);
    assert.equal(quickShown(null, QUICK_FOOT_KEYS.edit), true);
});

test('with the group chips hidden the list shows everyone, and the stored filter is kept', () => {
    const root = migrate({});
    root.labels = [{ id: 'l', name: 'L', members: ['a'] }];
    root.settings.activeLabelId = 'l';
    const personas = { a: 'A', b: 'B' };
    const filtered = buildRosterView({ personas }, root);
    assert.deepEqual(filtered.entries.map(entry => entry.avatar), ['a']);
    root.settings.quickShowGroupChips = false;
    const all = buildRosterView({ personas }, root);
    assert.deepEqual(all.entries.map(entry => entry.avatar), ['a', 'b']);
    // Not reported as dead, so the panel does not clear it: the row coming back brings the filter back.
    assert.equal(all.activeLabelId, 'l');
});

test('관리 시작 and [관리자] have no switch', () => {
    const quick = readFileSync(new URL('../modules/quickbar.js', import.meta.url), 'utf8');
    // The unmanaged step is built whatever the switches say.
    assert.match(quick, /: \[\(\) => adoptGroup\(s, writable\)\];/);
    // The manager button is outside the filtered cells.
    assert.match(quick, /\.filter\(shown\)\.map\(tab\),\r?\n\s*\[STRINGS\.quick\.openManager,/);
    assert.ok(!Object.values(QUICK_FOOT_KEYS).some(key => /manage/i.test(key)));
});
