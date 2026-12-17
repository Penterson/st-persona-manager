// What the 0.5.1 review fixed in the data layer; the screens' half is in test/browser/smoke.mjs (release051).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyReplacement } from '../modules/manager-pure.js';
import { applyVersionKeepingCombo, peekCombo, clearCombo } from '../modules/quickbar-pure.js';

test('a word\'s end deleted on its own leaves the space after it', () => {
    const drop = (text, part) => applyReplacement(text, text.indexOf(part), text.indexOf(part) + part.length, '');
    assert.equal(drop('나는 학생이다', '는'), '나 학생이다');
    assert.equal(drop('She is tall, kind', ','), 'She is tall kind');
    assert.equal(drop('a b c', ' b'), 'a c');
    // A whole word still takes one of its two spaces with it, and a whole line its break.
    assert.equal(drop('키가 큰 사람', '큰'), '키가 사람');
    assert.equal(drop('one\ntwo\nthree', 'two'), 'one\nthree');
    assert.equal(drop('one two\nthree', 'two'), 'one \nthree');
});

test('a linked version keeps the unsaved combination an earlier one replaced; a tap lets it go', () => {
    const persona = {
        sections: [{ id: 's1', name: 'A' }, { id: 's2', name: 'B' }],
        variants: { s1: [{ id: 'a1', text: 'a' }, { id: 'a2', text: 'b' }], s2: [{ id: 'b1', text: 'c' }, { id: 'b2', text: 'd' }] },
        versions: [{ id: 'v1', name: 'one', picks: { s1: 'a1', s2: 'b1' } }, { id: 'v2', name: 'two', picks: { s1: 'a2', s2: 'b2' } }],
        activeVersionId: 'v1', activePicks: { s1: 'a2', s2: 'b1' },
    };
    clearCombo();
    const put = (index, held) => assert.equal(applyVersionKeepingCombo('x.png', persona, persona.versions[index], () => true, held), true);
    put(0, true);
    put(1, true);
    assert.deepEqual(peekCombo('x.png')?.picks, { s1: 'a2', s2: 'b1' });
    put(0);
    assert.equal(peekCombo('x.png'), null);
});
