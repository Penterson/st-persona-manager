// WP2: the outside-edit banner's buttons, whether the live picks are a saved version, the
// combination a version apply replaced (remember, peek, clear, restore), and the strings the
// quick panel's new lines use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    divergedActions, selectionSaved, describeSelection, rememberCombo, peekCombo, clearCombo, restoreCombo,
} from '../modules/quickbar-pure.js';
import { ADOPT_MODES } from '../modules/store.js';
import { STRINGS } from '../modules/strings.js';

const { iconModifiedSuffix: MODIFIED_SUFFIX, iconNoVersion: NO_VERSION_LABEL } = STRINGS.quick;

// Two items with two choices each, and one version on the first choice of both.
function persona() {
    return {
        sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
        variants: {
            s1: [{ id: 'a1', text: '검은 머리' }, { id: 'a2', text: '붉은 머리' }],
            s2: [{ id: 'b1', text: '조용함' }, { id: 'b2', text: '활발함' }],
        },
        activePicks: { s1: 'a1', s2: 'b1' },
        activeVersionId: 'v1',
        versions: [
            { id: 'v1', name: 'V1', picks: { s1: 'a1', s2: 'b1' } },
            { id: 'v2', name: 'V2', picks: { s1: 'a2', s2: 'b2' } },
        ],
    };
}

test('divergedActions: an undividable outside text turns off absorb only', () => {
    const byKey = list => Object.fromEntries(list.map(action => [action.key, action.enabled]));
    assert.deepEqual(byKey(divergedActions(true, false)), { revert: true, absorb: false, later: true });
    assert.deepEqual(byKey(divergedActions(true, true)), { revert: true, absorb: true, later: true });
    // The second argument defaults on, as every earlier caller expects.
    assert.deepEqual(byKey(divergedActions(true)), { revert: true, absorb: true, later: true });
    assert.deepEqual(byKey(divergedActions(false, true)), { revert: false, absorb: false, later: true });
    assert.deepEqual(divergedActions(true).map(action => action.label),
        [STRINGS.quick.divergeRevert, STRINGS.quick.divergeAbsorb, STRINGS.quick.divergeLater]);
});

test('selectionSaved: only the active version, unmodified, counts as saved', () => {
    const p = persona();
    assert.equal(selectionSaved(p), true);
    p.activePicks.s2 = 'b2';
    assert.equal(selectionSaved(p), false, 'one choice off the version');
    assert.equal(describeSelection(p), 'V1' + MODIFIED_SUFFIX, 'describeSelection reads the same answer');
    p.activePicks.s2 = 'b1';
    p.activeVersionId = null;
    assert.equal(selectionSaved(p), false, 'no version applied');
    p.activeVersionId = 'gone';
    assert.equal(selectionSaved(p), false, 'a version deleted since');
    assert.equal(selectionSaved(null), false);
    // A pick left behind by a deleted item does not count as a change.
    const q = persona();
    q.activePicks.dead = 'x';
    assert.equal(selectionSaved(q), true);
});

test('rememberCombo, peekCombo, clearCombo: one entry, kept per avatar', () => {
    clearCombo('a.png');
    clearCombo('b.png');
    assert.equal(peekCombo('a.png'), null);
    const p = persona();
    p.activePicks.s2 = 'b2';
    const kept = rememberCombo('a.png', p);
    assert.deepEqual(kept, { avatar: 'a.png', versionId: 'v1', picks: { s1: 'a1', s2: 'b2' }, label: 'V1' + MODIFIED_SUFFIX });
    // A copy: the picks moving on afterwards do not change what was remembered.
    p.activePicks.s1 = 'a2';
    assert.deepEqual(peekCombo('a.png').picks, { s1: 'a1', s2: 'b2' });
    assert.equal(peekCombo('b.png'), null, 'another persona sees nothing');
    clearCombo('b.png');
    assert.ok(peekCombo('a.png'), 'clearing another persona leaves it');
    // One entry in all: the next persona's replaces it.
    const other = persona();
    other.activeVersionId = null;
    rememberCombo('b.png', other);
    assert.equal(peekCombo('a.png'), null);
    assert.equal(peekCombo('b.png').label, NO_VERSION_LABEL);
    clearCombo('b.png');
    assert.equal(peekCombo('b.png'), null);
    assert.equal(rememberCombo('', p), null);
    assert.equal(rememberCombo('a.png', null), null);
    assert.equal(peekCombo('a.png'), null);
});

test('restoreCombo: puts the picks and the version back once the write is accepted', () => {
    const p = persona();
    p.activePicks.s2 = 'b2';
    const combo = rememberCombo('a.png', p);
    // The apply that replaced it.
    p.activeVersionId = 'v2';
    p.activePicks = { s1: 'a2', s2: 'b2' };
    let writes = 0;
    assert.equal(restoreCombo(p, combo, () => { writes += 1; return true; }), true);
    assert.equal(writes, 1);
    assert.equal(p.activeVersionId, 'v1');
    assert.deepEqual(p.activePicks, { s1: 'a1', s2: 'b2' });
    assert.notEqual(p.activePicks, combo.picks, 'the record gets its own copy');
    assert.equal(describeSelection(p), combo.label);
    clearCombo('a.png');
});

test('restoreCombo: a deleted choice answers gone and touches nothing', () => {
    const p = persona();
    p.activePicks.s2 = 'b2';
    const combo = rememberCombo('a.png', p);
    p.activeVersionId = 'v2';
    p.activePicks = { s1: 'a2', s2: 'b2' };
    p.variants.s1 = p.variants.s1.filter(variant => variant.id !== 'a1');
    const before = JSON.stringify(p);
    let writes = 0;
    assert.equal(restoreCombo(p, combo, () => { writes += 1; return true; }), 'gone');
    assert.equal(writes, 0, 'nothing is written');
    assert.equal(JSON.stringify(p), before);
    assert.equal(restoreCombo(p, null, () => true), 'gone');
    assert.equal(restoreCombo(null, combo, () => true), 'gone');
    clearCombo('a.png');
});

test('restoreCombo: a refused write leaves the picks as they were', () => {
    const p = persona();
    p.activePicks.s2 = 'b2';
    const combo = rememberCombo('a.png', p);
    p.activeVersionId = 'v2';
    const applied = { s1: 'a2', s2: 'b2' };
    p.activePicks = applied;
    assert.equal(restoreCombo(p, combo, () => false), false);
    assert.equal(p.activeVersionId, 'v2');
    assert.equal(p.activePicks, applied);
    clearCombo('a.png');
});

test('restoreCombo: a deleted item is skipped and a deleted version leaves no version', () => {
    const p = persona();
    p.activePicks = { s1: 'a1', s2: 'b2', dead: 'x' };
    const combo = rememberCombo('a.png', p);
    p.activeVersionId = 'v2';
    p.activePicks = { s1: 'a2', s2: 'b2' };
    p.versions = p.versions.filter(version => version.id !== 'v1');
    assert.equal(restoreCombo(p, combo, () => true), true);
    assert.equal(p.activeVersionId, null);
    assert.deepEqual(p.activePicks, { s1: 'a1', s2: 'b2', dead: 'x' });
    assert.equal(describeSelection(p), NO_VERSION_LABEL);
    clearCombo('a.png');
});

test('the quick panel strings: lock notice by name, a result line per adopt mode, counts', () => {
    assert.equal(typeof STRINGS.quick.ambiguous, 'function');
    assert.ok(STRINGS.quick.ambiguous('Alice').includes('"Alice"'));
    assert.ok(STRINGS.quick.ambiguous('Alice').includes('편집 잠금'));
    assert.ok(STRINGS.quick.ambiguous('').includes('편집 잠금'), 'a name is not required');
    assert.ok(!STRINGS.quick.ambiguous('').includes('""'));
    for (const mode of ADOPT_MODES) assert.ok(STRINGS.common.adoptModeResults[mode], mode);
    assert.equal(Object.keys(STRINGS.common.adoptModeResults).length, ADOPT_MODES.length);
    assert.equal(STRINGS.common.restorePrevious('V1'), '직전 구성 복원: V1');
    assert.equal(STRINGS.quick.foldCount(3), '3개');
    // The panel's one way into the manager says where it goes; the roster toggle is not the tab's word.
    assert.equal(STRINGS.quick.openManagerAria, '관리자 화면 열기');
    assert.notEqual(STRINGS.quick.groupEditToggle, STRINGS.manager.tabs.labels);
    // The two banner buttons name their direction, and the refusals name the button as it reads now.
    assert.notEqual(STRINGS.quick.divergeRevert, STRINGS.quick.divergeAbsorb);
    for (const key of ['absorbNoMatch', 'absorbNoTitles', 'absorbDoubled']) {
        assert.ok(STRINGS.quick[key].endsWith('복원 또는 직접 편집'), key);
    }
});
