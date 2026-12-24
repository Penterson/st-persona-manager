// 항목 제외: an item left out of the prompt by a pick of a choice with no text. No new stored shape:
// the choice is one like any other, so versions, history and the quick panel's selects carry it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankChoice, isLeftOut } from '../modules/manager-pure.js';
import { compose } from '../modules/compose.js';
import { migrate } from '../modules/store.js';

function personaOf() {
    return {
        sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '말투' }],
        variants: {
            s1: [{ id: 'a1', label: '기본', text: '검은 머리', updatedAt: 1 }],
            s2: [{ id: 'b1', label: '기본', text: '존댓말', updatedAt: 1 }, { id: 'b2', label: '빈칸', text: ' \n', updatedAt: 1 }],
        },
        activePicks: { s1: 'a1', s2: 'b1' }, versions: [], headingFormat: 'markdown',
    };
}
let n = 0;
const uuid = () => `new-${++n}`;

test('an item with no blank choice gets one, and picking it drops the item, title included', () => {
    const persona = personaOf();
    assert.equal(isLeftOut(persona, 's1'), false);
    const { id, created } = blankChoice(persona, 's1', '미사용', uuid, 5);
    assert.equal(created, true);
    assert.deepEqual(persona.variants.s1.at(-1), { id, label: '미사용', text: '', updatedAt: 5 });
    assert.equal(persona.activePicks.s1, 'a1', 'the pick is the caller\'s to move');
    persona.activePicks.s1 = id;
    assert.equal(isLeftOut(persona, 's1'), true);
    assert.equal(compose(persona).text, '## 말투\n존댓말');
    assert.deepEqual(compose(persona).missing, [], 'left out on purpose is not a missing pick');
});

test('its own blank choice is used again, so none pile up, and one still to be written is left alone', () => {
    const persona = personaOf();
    const own = blankChoice(persona, 's2', '미사용', uuid, 5);
    assert.equal(own.created, true);
    assert.deepEqual(blankChoice(persona, 's2', '미사용', uuid, 5), { id: own.id, created: false });
    assert.deepEqual(persona.variants.s2.map(choice => choice.label), ['기본', '빈칸', '미사용']);
    const { id } = blankChoice(persona, 's1', '미사용', uuid, 5);
    assert.deepEqual(blankChoice(persona, 's1', '미사용', uuid, 6), { id, created: false });
});

test('an item that is gone answers null, and one with a dead pick is not left out', () => {
    const persona = personaOf();
    assert.equal(blankChoice(persona, 'nope', '미사용', uuid, 5), null);
    persona.activePicks.s1 = 'deleted';
    assert.equal(isLeftOut(persona, 's1'), false);
});

test('the blank choice survives the load-time repair', () => {
    const persona = personaOf();
    const { id } = blankChoice(persona, 's1', '미사용', uuid, 5);
    persona.activePicks.s1 = id;
    const root = migrate({ schemaVersion: 3, personas: { 'a.png': persona } });
    assert.equal(root.personas['a.png'].activePicks.s1, id);
    assert.equal(root.personas['a.png'].variants.s1.length, 2);
});
