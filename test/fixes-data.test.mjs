// Regression tests for the data-side audit fixes (state-1..4, assets-1..4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setContextProvider, resetState, getRoot, refresh, autoAbsorbOutside, autoAbsorbRefused } from '../modules/state.js';
import { compose, markComposed, holdImportedAbsorb, splitFullText, composeFrom } from '../modules/compose.js';
import { carryServerFacts, makeDefaultPersona } from '../modules/store.js';
import { splitDescription, planResplit, applyResplit, seedFromSplit } from '../modules/classify.js';
import { normalizeListing, assetNameFromPath, uploadAsset, resetAssetProbes } from '../modules/assets.js';
import { scoreOf } from '../modules/search-pure.js';

const AVATAR = 'me.png';

function personaOf(bodies) {
    const persona = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }],
        variants: { a: [{ id: 'a1', label: '기본', text: bodies[0] }], b: [{ id: 'b1', label: '기본', text: bodies[1] }] },
        activePicks: { a: 'a1', b: 'b1' },
        versions: [],
    };
    markComposed(persona, compose(persona).text);
    return persona;
}

function world(bodies = ['검은 머리', '조용함']) {
    resetState();
    const persona = personaOf(bodies);
    const pu = {
        personas: { [AVATAR]: 'Me' },
        persona_descriptions: { [AVATAR]: { description: compose(persona).text } },
        persona_description: compose(persona).text,
    };
    const ctx = {
        name1: 'Me',
        powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { [AVATAR]: persona }, labels: [], settings: {} } },
        saveSettingsDebounced() {},
        eventSource: { emit() {} },
        event_types: {},
    };
    setContextProvider(() => ctx);
    refresh();
    const typeInST = text => { pu.persona_descriptions[AVATAR].description = text; pu.persona_description = text; };
    const live = () => {
        const p = getRoot().personas[AVATAR];
        return p.sections.map(s => p.variants[s.id].find(v => v.id === p.activePicks[s.id]).text);
    };
    return { ctx, pu, typeInST, live };
}

// What settings-ui.js doImportSettings does with a parsed file.
function importInto(w, bodies) {
    const root = { schemaVersion: 3, personas: { [AVATAR]: personaOf(bodies) }, labels: [], settings: {} };
    holdImportedAbsorb(root, w.pu.persona_descriptions);
    w.ctx.extensionSettings['persona-manager'] = root;
    refresh();
}

/* state-1 */

test('imported bodies are not overwritten by the automatic pass, also after a reload', () => {
    const w = world(['새 외모', '새 성격']);
    importInto(w, ['옛 외모', '옛 성격']);
    assert.equal(refresh().diverged, true);
    assert.deepEqual(autoAbsorbOutside(), { ok: false, reason: 'imported' });
    assert.deepEqual(w.live(), ['옛 외모', '옛 성격']);
    // The send-row mark shows the open choice.
    assert.equal(autoAbsorbRefused(AVATAR), true);
    // The hold is on the record, so module state lost on reload does not end it.
    resetState();
    setContextProvider(() => w.ctx);
    refresh();
    assert.deepEqual(autoAbsorbOutside(), { ok: false, reason: 'imported' });
    assert.deepEqual(w.live(), ['옛 외모', '옛 성격']);
});

test('after an import, a new edit in the box is taken in again and ends the hold', () => {
    const w = world(['새 외모', '새 성격']);
    importInto(w, ['옛 외모', '옛 성격']);
    w.typeInST('## 외모\n고친 외모\n\n## 성격\n새 성격');
    assert.deepEqual(autoAbsorbOutside(), { ok: true, changed: ['외모', '성격'] });
    assert.deepEqual(w.live(), ['고친 외모', '새 성격']);
    const persona = getRoot().personas[AVATAR];
    assert.equal(Object.hasOwn(persona, 'absorbHoldSig'), false);
    // The imported text is in history.
    assert.equal(persona.history.a1.at(-1).text, '옛 외모');
});

test('the hold marks only records that differ, drops a stale mark, and any write clears it', () => {
    const same = personaOf(['a', 'b']);
    const other = personaOf(['c', 'd']);
    same.absorbHoldSig = 'stale';
    const root = { personas: { 's.png': same, 'o.png': other, 'gone.png': personaOf(['e', 'f']) } };
    const held = holdImportedAbsorb(root, {
        's.png': { description: compose(same).text },
        'o.png': { description: 'something else' },
    });
    assert.equal(held, 1);
    assert.equal(Object.hasOwn(same, 'absorbHoldSig'), false);
    assert.equal(typeof other.absorbHoldSig, 'string');
    assert.equal(Object.hasOwn(root.personas['gone.png'], 'absorbHoldSig'), false);
    markComposed(other, compose(other).text);
    assert.equal(Object.hasOwn(other, 'absorbHoldSig'), false);
});

/* state-2 */

test('the first automatic absorb keeps the replaced body even inside the merge window', () => {
    const w = world(['B 본문', '조용함']);
    const persona = getRoot().personas[AVATAR];
    // Saved in the manager two minutes ago: A went to history, B is live.
    persona.history = { a1: [{ at: Date.now() - 120_000, text: 'A 본문' }] };
    w.typeInST('## 외모\nC 본문\n\n## 성격\n조용함');
    assert.deepEqual(autoAbsorbOutside(), { ok: true, changed: ['외모'] });
    assert.deepEqual(persona.history.a1.map(entry => entry.text), ['A 본문', 'B 본문']);
    // The rest of the typing run merges: no entry per keystroke.
    w.typeInST('## 외모\nC 본문 더\n\n## 성격\n조용함');
    assert.deepEqual(autoAbsorbOutside(), { ok: true, changed: ['외모'] });
    assert.deepEqual(persona.history.a1.map(entry => entry.text), ['A 본문', 'B 본문']);
    // Another item's first absorb is forced on its own account.
    persona.history.b1 = [{ at: Date.now() - 60_000, text: '옛 성격' }];
    w.typeInST('## 외모\nC 본문 더\n\n## 성격\n다정함');
    assert.deepEqual(autoAbsorbOutside(), { ok: true, changed: ['성격'] });
    assert.deepEqual(persona.history.b1.map(entry => entry.text), ['옛 성격', '조용함']);
});

/* state-3 */

function twins(format, first, second) {
    const persona = { headingFormat: format, sections: [{ id: 'a', name: '메모' }, { id: 'b', name: '메모' }] };
    const blocks = [{ sectionId: 'a', sectionName: '메모', text: first }, { sectionId: 'b', sectionName: '메모', text: second }];
    return { persona, blocks, texts: [first, second] };
}

test('the joined view saves when two items share a name and the first is empty', () => {
    for (const [format, head] of [['markdown', '## 메모'], ['plain', '메모:']]) {
        const { persona, blocks, texts } = twins(format, '', '본문');
        const joined = composeFrom(persona, blocks, texts);
        assert.equal(joined, `${head}\n본문`);
        assert.deepEqual(splitFullText(persona, blocks, `${joined}\n추가`, texts), { ok: true, texts: ['', '본문\n추가'] });
        // A second typed title fills the empty one, in item order.
        assert.deepEqual(splitFullText(persona, blocks, `${head}\n첫째\n\n${head}\n본문`, texts), { ok: true, texts: ['첫째', '본문'] });
    }
});

test('same-named items keep the earlier rules: both filled, filled first, title removed', () => {
    const both = twins('markdown', '하나', '둘');
    assert.deepEqual(splitFullText(both.persona, both.blocks, '## 메모\n하나!\n\n## 메모\n둘!', both.texts), { ok: true, texts: ['하나!', '둘!'] });
    assert.equal(splitFullText(both.persona, both.blocks, '## 메모\n하나 둘', both.texts).ok, false);
    const lead = twins('markdown', '하나', '');
    assert.deepEqual(splitFullText(lead.persona, lead.blocks, '## 메모\n하나!', lead.texts), { ok: true, texts: ['하나!', ''] });
    const tail = twins('markdown', '', '본문');
    assert.deepEqual(splitFullText(tail.persona, tail.blocks, '본문', tail.texts), { ok: false, reason: 'missing', name: '메모' });
});

/* state-4 */

function skills(text) {
    return {
        headingFormat: 'plain',
        sections: [{ id: 'a', name: '능력 & 기술' }, { id: 'b', name: '성격' }],
        variants: { a: [{ id: 'a1', label: '기본', text }], b: [{ id: 'b1', label: '기본', text: '' }] },
        activePicks: { a: 'a1', b: 'b1' },
        versions: [],
    };
}

test('split by title keeps the labels of several parts that stay in one item', () => {
    const persona = skills('능력: 불을 다룸\n기술: 검술\n성격: 온화함');
    applyResplit(persona, planResplit(persona), null, 1, 'plain', null);
    assert.equal(persona.variants.a[0].text, '능력: 불을 다룸\n\n기술: 검술');
    assert.equal(persona.variants.b[0].text, '온화함');
});

test('a single part under a part-name or alias stays bare, and the whole name never repeats', () => {
    const one = skills('능력: 불을 다룸\n성격: 온화함');
    applyResplit(one, planResplit(one), null, 1, 'plain', null);
    assert.equal(one.variants.a[0].text, '불을 다룸');
    const whole = skills('능력 & 기술: 여러 가지\n기술: 검술\n성격: 온화함');
    applyResplit(whole, planResplit(whole), null, 1, 'plain', null);
    assert.equal(whole.variants.a[0].text, '여러 가지\n\n기술: 검술');
});

test('adopting by the shipped items keeps labels only where two titles share an item', () => {
    const names = persona => persona.sections.map(section => section.name);
    const bodyOf = (persona, name) => persona.variants[persona.sections.find(section => section.name === name).id][0].text;
    const two = makeDefaultPersona(null, 'plain');
    const target = names(two).find(name => name.includes('&') && name.includes('능력'));
    assert.ok(target, 'a shipped item joins 능력 with another word');
    const other = names(two).find(name => name !== target);
    const [left, right] = target.split('&').map(part => part.trim());
    const split = splitDescription(`${left}: 불\n${right}: 검술\n${other}: 그 밖`, names(two), -1);
    seedFromSplit(two, split, null, 'plain');
    assert.equal(bodyOf(two, target), `${left}: 불\n\n${right}: 검술`);
    assert.equal(bodyOf(two, other), '그 밖');
    // Standalone titles keep theirs on a line of its own.
    const tall = makeDefaultPersona(null, 'markdown');
    seedFromSplit(tall, splitDescription(`## ${left}\n불\n\n## ${right}\n검술\n\n## ${other}\n그 밖`, names(tall), -1), null, 'markdown');
    assert.equal(bodyOf(tall, target), `${left}:\n불\n\n${right}:\n검술`);
    // One part only: bare, as before.
    const single = makeDefaultPersona(null, 'plain');
    seedFromSplit(single, splitDescription(`${left}: 불\n${other}: 그 밖`, names(single), -1), null, 'plain');
    assert.equal(bodyOf(single, target), '불');
});

/* assets-1 */

test('a listing encodes the address and reads the label off the name as written', () => {
    resetAssetProbes();
    const listing = normalizeListing([
        { label: 'pose #2', path: '/characters/persona_x/pose #2.png?t=2026' },
        { label: '50%', path: '/characters/persona_x/50%.png' },
        { label: '50%25off', path: '/characters/persona_x/50%25off.png?t=1' },
        { label: '포즈', path: '/characters/persona_x/포즈.png' },
        { label: 'plain', path: '/characters/persona_x/plain-1.png?t=3' },
    ], 'persona_x');
    assert.deepEqual(listing.map(asset => asset.label), ['pose #2', '50%', '50%25off', '포즈', 'plain-1']);
    assert.deepEqual(listing.map(asset => asset.path), [
        '/characters/persona_x/pose%20%232.png?t=2026',
        '/characters/persona_x/50%2525.png',
        '/characters/persona_x/50%252525off.png?t=1',
        `/characters/persona_x/${encodeURIComponent('포즈')}.png`,
        '/characters/persona_x/plain-1.png?t=3',
    ]);
    // The address reads back to the same name (chat pictures, the regex export).
    for (const asset of listing) assert.equal(assetNameFromPath(asset.path), asset.label);
    assert.equal(assetNameFromPath('/characters/k/a%20%232.png#frag'.split('#')[0]), 'a #2');
});

/* assets-4 */

test('an upload goes out once, under the field SillyTavern reads', async () => {
    resetAssetProbes();
    const realFetch = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, options) => {
        sent.push([...options.body.keys()]);
        return { ok: options.body.has('avatar'), status: options.body.has('avatar') ? 200 : 500, text: async () => '{"ok":true}' };
    };
    try {
        const ctx = { getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) };
        const file = new File(['x'], 'pose.png', { type: 'image/png' });
        assert.equal(await uploadAsset(ctx, 'persona_x', file), 'avatar');
        assert.deepEqual(sent, [['name', 'label', 'avatar']]);
    } finally {
        globalThis.fetch = realFetch;
        resetAssetProbes();
    }
});

/* assets-2 */

test('a two-character query has no typo tier', () => {
    assert.equal(scoreOf('소명', '소명'), 100);
    for (const name of ['소라', '명', '지명', '민소희', '명수', '소']) assert.equal(scoreOf(name, '소명'), 0, name);
    assert.equal(scoreOf('민소희', '소ㅁ'), 0);
    assert.equal(scoreOf('소라', '소ㅁ'), 0);
    assert.ok(scoreOf('소명', '소ㅁ') > 0);
    // Three characters on, one typo still matches.
    assert.ok(scoreOf('kim', 'kin') > 0);
    assert.ok(scoreOf('소명', '소명이') > 0);
});

/* assets-3 */

test('an import keeps the avatar backup record and folder key of personas in both roots', () => {
    const backup = { label: 'pm-backup-1', at: 1 };
    const live = { personas: {
        'a.png': { avatarBackup: backup, assetFolderKey: 'persona_hash', avatarWritten: 'now' },
        'b.png': { avatarBackup: { label: 'pm-backup-2', at: 2 }, assetFolderKey: 'live_b' },
        'c.png': { avatarBackup: { label: 'pm-backup-3', at: 3 }, assetFolderKey: null },
    } };
    const imported = { personas: {
        'a.png': { avatarBackup: null, assetFolderKey: null, avatarWritten: 'then' },
        'b.png': { avatarBackup: { label: 'pm-backup-0', at: 0 }, assetFolderKey: 'file_b', avatarWritten: 'then' },
        'new.png': { avatarBackup: null, assetFolderKey: null, avatarWritten: 'then' },
    } };
    carryServerFacts(imported, live);
    // Which picture is on the avatar is never the file's to say.
    assert.deepEqual(imported.personas['a.png'], { avatarBackup: backup, assetFolderKey: 'persona_hash', avatarWritten: 'now' });
    assert.notEqual(imported.personas['a.png'].avatarBackup, backup);
    // The file's own values win, and a persona it leaves out is not brought back.
    assert.deepEqual(imported.personas['b.png'], { avatarBackup: { label: 'pm-backup-0', at: 0 }, assetFolderKey: 'file_b', avatarWritten: null });
    assert.deepEqual(imported.personas['new.png'], { avatarBackup: null, assetFolderKey: null, avatarWritten: null });
    assert.equal(Object.hasOwn(imported.personas, 'c.png'), false);
});
