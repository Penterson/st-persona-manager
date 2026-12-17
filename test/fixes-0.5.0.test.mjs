// What the 0.5.0 review fixed in the data layer; the screens' half is in test/browser/smoke.mjs (release050).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restore, snapshot } from '../modules/history.js';
import { buildReplaceBlocks, makeReplaceVersion, replaceVersionUndo, undoReplaceVersion } from '../modules/manager-pure.js';
import { composePicked } from '../modules/compose.js';

const persona = () => ({
    sections: [{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }],
    variants: {
        s1: [{ id: 'a1', label: 'x', text: 'a-old' }],
        s2: [{ id: 'b1', label: 'x', text: 'b-old' }, { id: 'b2', label: 'y', text: 'b-new' }],
    },
    versions: [], activeVersionId: null, activePicks: { s1: 'a1', s2: 'b1' }, headingFormat: 'none', history: {}, log: [],
});

test('restore at the cap: the text brought back survives the next save', () => {
    const p = persona();
    const settings = { historyPerVariant: 3, historyCoalesceMinutes: 5 };
    const now = 1_000_000_000;
    p.history.a1 = ['first', 'second', 'third'].map((text, i) => ({ at: i, text }));
    restore(p, 'a1', 0, now, settings);
    assert.equal(p.variants.s1[0].text, 'first');
    assert.equal(snapshot(p, 'a1', 'first', now + 60_000, settings), true);
    assert.deepEqual(p.history.a1.map(entry => entry.text), ['third', 'a-old', 'first']);
    // From there the merge window counts as before.
    assert.equal(snapshot(p, 'a1', 'typed', now + 120_000, settings), false);
});

test('a revised version saves what its screen showed, whatever was picked meanwhile', () => {
    const p = persona();
    const blocks = buildReplaceBlocks(p);
    const texts = ['a-old edited', 'b-old'];
    p.activePicks = { ...p.activePicks, s2: 'b2' };
    const undo = replaceVersionUndo(p);
    const result = makeReplaceVersion(p, blocks, texts, 'v', undefined, 1);
    assert.equal(composePicked(p, result.version.picks).text, 'a-old edited\n\nb-old');
    undoReplaceVersion(p, result, undo);
    assert.equal(p.activePicks.s2, 'b2');
    assert.equal(p.versions.length, 0);

    // An item blank when the screen opened stays blank in the version.
    const q = persona();
    q.variants.s2[0].text = '';
    const all = buildReplaceBlocks(q, true);
    q.activePicks = { ...q.activePicks, s2: 'b2' };
    const blank = makeReplaceVersion(q, all, ['a-old edited', ''], 'v', undefined, 1);
    assert.equal(composePicked(q, blank.version.picks).text, 'a-old edited');
});
