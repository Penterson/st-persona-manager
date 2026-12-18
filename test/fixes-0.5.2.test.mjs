// What the 0.5.2 review fixed and added in the data layer; the screens' half is in test/browser/smoke.mjs (release052).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetCharacterLinks, linkedVersion } from '../modules/version-link.js';
import { moveVariant, snapshotAsVariant } from '../modules/manager-pure.js';
import { setContextProvider, adoptFor, KEEP_DESCRIPTION_KINDS } from '../modules/state.js';
import { STRINGS } from '../modules/strings.js';

test('a deleted character leaves every persona\'s links, and no other key', () => {
    const root = {
        personas: {
            a: { versions: [{ id: 'v1', characters: ['Alice.png', 'group:g1'] }, { id: 'v2', characters: ['Bob.png'] }] },
            b: { versions: [{ id: 'v3', characters: ['Alice.png'] }] },
            c: null,
            d: { versions: 'broken' },
        },
    };
    assert.equal(forgetCharacterLinks(root, 'Alice.png'), 2);
    assert.deepEqual(root.personas.a.versions[0].characters, ['group:g1']);
    assert.deepEqual(root.personas.a.versions[1].characters, ['Bob.png']);
    // The last key gone, the field goes too.
    assert.equal('characters' in root.personas.b.versions[0], false);
    assert.equal(linkedVersion(root.personas.b, 'Alice.png'), null);
    assert.equal(forgetCharacterLinks(root, 'Alice.png'), 0);
    assert.equal(forgetCharacterLinks(root, undefined), 0);
    assert.equal(forgetCharacterLinks(null, 'Bob.png'), 0);
});

test('a choice moves within its item only, and stops at either end', () => {
    const persona = { variants: { s1: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], s2: [{ id: 'x' }] } };
    const order = () => persona.variants.s1.map(variant => variant.id).join('');
    assert.equal(moveVariant(persona, 's1', 'a', 1), true);
    assert.equal(order(), 'bac');
    assert.equal(moveVariant(persona, 's1', 'c', -2), true);
    assert.equal(order(), 'cba');
    assert.equal(moveVariant(persona, 's1', 'c', -1), false);
    assert.equal(moveVariant(persona, 's1', 'a', 1), false);
    assert.equal(moveVariant(persona, 's2', 'a', 1), false);
    assert.equal(moveVariant(persona, 'gone', 'a', 1), false);
    assert.equal(order(), 'cba');
    // The order of choices is no part of the text.
    assert.equal(KEEP_DESCRIPTION_KINDS.has('variant-move'), true);
    assert.equal(typeof STRINGS.manager.logKinds['variant-move'], 'string');
});

test('a snapshot becomes a choice after its own and leaves that choice and its history alone', () => {
    const entry = { at: 5, text: '예전' };
    const persona = {
        variants: { s1: [{ id: 'a', label: '하나', text: '지금' }, { id: 'b', label: '둘', text: '다른 것' }] },
        history: { a: [entry] },
    };
    const copy = snapshotAsVariant(persona, 's1', 'a', entry, '하나 이전 내용', 'new', 9);
    assert.deepEqual(copy, { id: 'new', label: '하나 이전 내용', text: '예전', updatedAt: 9 });
    assert.deepEqual(persona.variants.s1.map(variant => variant.id), ['a', 'new', 'b']);
    assert.equal(persona.variants.s1[0].text, '지금');
    assert.deepEqual(persona.history, { a: [entry] });
    // A snapshot dropped meanwhile, or one of another choice, makes nothing.
    assert.equal(snapshotAsVariant(persona, 's1', 'a', { at: 5, text: '예전' }, 'x', 'n2', 9), null);
    assert.equal(snapshotAsVariant(persona, 's1', 'b', entry, 'x', 'n2', 9), null);
    assert.equal(snapshotAsVariant(persona, 's1', 'gone', entry, 'x', 'n2', 9), null);
    assert.equal(persona.variants.s1.length, 3);
});

function fakeContext(description) {
    let n = 0;
    return {
        name1: 'Mina',
        extensionSettings: {},
        powerUserSettings: {
            personas: { 'mina.png': 'Mina' },
            persona_descriptions: { 'mina.png': { description } },
            persona_description: description,
        },
        chatMetadata: {},
        saveSettingsDebounced() {},
        eventSource: { emit() { return Promise.resolve(); } },
        event_types: { PERSONA_UPDATED: 'persona_updated' },
        uuidv4: () => `id-${++n}`,
    };
}

test('a persona with no description keeps the shipped items when taken in whole', () => {
    for (const mode of ['whole', 'own']) {
        const blank = fakeContext('  ');
        blank.extensionSettings['persona-manager'] = { settings: { adoptSplitMode: mode } };
        setContextProvider(() => blank);
        try {
            const p = adoptFor('mina.png');
            assert.ok(p.sections.length > 1, `${mode}: the shipped items stay`);
            assert.equal(p.sections.some(section => section.untitled), false);
        } finally {
            setContextProvider();
        }
    }
    // With text, the whole description still goes into one untitled item.
    const filled = fakeContext('그냥 쓴 글');
    filled.extensionSettings['persona-manager'] = { settings: { adoptSplitMode: 'whole' } };
    setContextProvider(() => filled);
    try {
        const p = adoptFor('mina.png');
        assert.equal(p.sections.length, 1);
        assert.equal(p.sections[0].untitled, true);
    } finally {
        setContextProvider();
    }
});
