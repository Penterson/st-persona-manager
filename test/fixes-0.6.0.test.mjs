// What the 0.6.0 review fixed in the data layer; the screens' half is in test/browser/smoke.mjs (release060Sync, release060Chats).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeListing, lookupLabel, registerAssetMacros, resetAssetProbes, pinAssetSelections } from '../modules/assets.js';
import { splitFullText, fullTextSplittable, joinedText, composeFrom } from '../modules/compose.js';
import { buildReplaceBlocks, armUndo, peekUndo, clearUndo, undoShape, keepingUndo } from '../modules/manager-pure.js';
import { completeCombo } from '../modules/quickbar-pure.js';
import { pruneUnlisted, retireFolderKey } from '../modules/store.js';
import { syncGreetingUser } from '../modules/greeting.js';
import { selectedAvatarFromDom, avatarBlockReport } from '../modules/ctx.js';

const variant = (id, text = id) => ({ id, label: id, text });

test('a kept combination takes in items added since: from its version, else the choice on', () => {
    const persona = {
        sections: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        variants: { a: [variant('a1'), variant('a2')], b: [variant('b1'), variant('b2')], c: [variant('c1')] },
        activePicks: { a: 'a1', b: 'b1', c: 'c1' },
        versions: [{ id: 'v', picks: { a: 'a2', b: 'b2' } }],
    };
    assert.deepEqual(completeCombo(persona, { picks: { a: 'a2' }, versionId: 'v' }),
        { picks: { a: 'a2', b: 'b2', c: 'c1' }, versionId: 'v' });
    // Its version deleted: the choices stay, as no version.
    assert.deepEqual(completeCombo(persona, { picks: { a: 'a2', b: 'b1', c: 'c1' }, versionId: 'gone' }),
        { picks: { a: 'a2', b: 'b1', c: 'c1' }, versionId: null });
    assert.equal(completeCombo(persona, { picks: { deleted: 'x' }, versionId: 'gone' }), null);
    // A choice deleted since is not offered in its place.
    persona.activePicks.c = 'gone';
    assert.deepEqual(completeCombo(persona, { picks: { a: 'a1' }, versionId: 'v' }).picks, { a: 'a1', b: 'b2' });
});

// A % is encoded once more: SillyTavern decodes the addresses of a user's files twice (src/users.js).
test('a sprite address with # or ? already encoded by SillyTavern 1.20 is encoded once', () => {
    resetAssetProbes();
    const [older, newer, literal, percent] = normalizeListing([
        { label: 'a #2', path: '/characters/f/a #2.png?t=1' },
        { label: 'a #2', path: '/characters/f/a %232.png?t=1' },
        { label: 'b%23', path: '/characters/f/b%23.png?t=1' },
        { label: '50%', path: '/characters/f/50%.png?t=1' },
    ], 'f');
    assert.deepEqual(newer, older);
    assert.equal(newer.label, 'a #2');
    assert.equal(newer.path, '/characters/f/a%20%232.png?t=1');
    assert.equal(literal.path, '/characters/f/b%252523.png?t=1');
    assert.equal(percent.path, '/characters/f/50%2525.png?t=1');
});

test('an image tag finds a file named with separate Hangul letters', () => {
    const listing = new Map([['미소'.normalize('NFD'), '/smile']]);
    assert.equal(lookupLabel(listing, '미소'), '/smile');
    assert.equal(lookupLabel(listing, '미소.png'), '/smile');
});

test('{{persona_asset_prompt}} fills in the macros of its text, and itself only once', () => {
    const macros = {};
    const state = {
        settings: { injectAssetMacros: true, assetPromptTemplate: '{{user}}: {{persona_assets}} {{persona_asset_prompt}}' },
        assetNames: ['smile', 'a$&b'], persona: { versions: [] },
    };
    const ctx = {
        registerMacro(name, fn) { macros[name] = fn; },
        substituteParams: text => text.replace(/\{\{user\}\}/g, 'Alice')
            .replace(/\{\{(persona_\w+)\}\}/g, (_, name) => macros[name]()),
    };
    registerAssetMacros(ctx, () => state);
    assert.equal(macros.persona_asset_prompt(), 'Alice: smile, a$&b ');
    // A build without it leaves them as written.
    state.settings.assetPromptTemplate = '{{user}}: {{persona_assets}}';
    delete ctx.substituteParams;
    assert.equal(macros.persona_asset_prompt(), '{{user}}: smile, a$&b');
});

/* SillyTavern's older macro engine reads every card field, macros and all, before any text it fills in;
   two fields holding this macro then called it without end. */
test('{{persona_asset_prompt}} in two card fields is filled in once each', () => {
    const macros = {};
    const card = ['Kai. {{persona_asset_prompt}}', 'A park. {{persona_asset_prompt}}'];
    let calls = 0;
    const read = text => text.replace(/\{\{(persona_\w+)\}\}/g, (_, name) => { calls += 1; return macros[name](); });
    const substituteParams = text => { card.forEach(read); return read(text).replace(/\{\{user\}\}/g, 'Alice'); };
    registerAssetMacros({ registerMacro(name, fn) { macros[name] = fn; }, substituteParams }, () => ({
        settings: { injectAssetMacros: true, assetPromptTemplate: 'Pictures of {{user}}: {{persona_assets}}' },
        assetNames: ['smile'], persona: { versions: [] },
    }));
    assert.equal(substituteParams(card[0]), 'Kai. Pictures of Alice: smile');
    assert.ok(calls < 20, `${calls} calls`);
});

test('a save of ours behind the back of a delete leaves its way back open, any other closes it', () => {
    const persona = { sections: [], versions: [{ id: 'v', assetSelection: ['pose'] }] };
    armUndo('a.png', 'x', '{}', undoShape(persona), 'replace');
    assert.equal(keepingUndo('a.png', persona, () => pinAssetSelections(persona, ['pose-1', 'pose-2'])), 1);
    assert.ok(peekUndo('a.png', persona), 'an older selection pinned to its files');
    persona.versions[0].name = '새 이름';
    keepingUndo('a.png', persona, () => { persona.versions[0].assetSelectionExact = true; });
    assert.equal(peekUndo('a.png', persona), null);
    clearUndo();
});

test('a greeting written with spaces in its macros follows the persona', () => {
    const message = { is_user: false, mes: 'Hi Bob, I am Ann. Bob Marley played.', swipes: [] };
    assert.equal(syncGreetingUser(message, ['Bob'], 'Carol', ['Hi {{ user }}, I am {{ char }}. Bob Marley played.'], 'Ann'), true);
    assert.equal(message.mes, 'Hi Carol, I am Ann. Bob Marley played.');
});

test('a record cleared as deleted retires its picture folder, once', () => {
    const root = { personas: { 'gone.png': { assetFolderKey: 'persona_gone' }, 'a.png': {} }, retiredFolderKeys: ['persona_old'] };
    assert.deepEqual(pruneUnlisted(root, { 'a.png': 'A' }), ['gone.png']);
    assert.deepEqual(root.retiredFolderKeys, ['persona_old', 'persona_gone']);
    retireFolderKey(root, { assetFolderKey: 'persona_gone' });
    retireFolderKey(root, {});
    assert.deepEqual(root.retiredFolderKeys, ['persona_old', 'persona_gone']);
});

test('the joined view keeps an untitled item apart from the items above it, emptied or not', () => {
    const persona = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '기본 정보' }, { id: 'w', name: '전문', untitled: true }],
        variants: { a: [variant('a1', '이름: 지우')], w: [variant('w1', '검은 머리')] },
        activePicks: { a: 'a1', w: 'w1' },
    };
    const blocks = buildReplaceBlocks(persona);
    const whole = '## 기본 정보\n이름: 지우\n\n## 전문\n검은 머리';
    assert.equal(joinedText(persona, blocks, null), whole);
    // Everything cleared, then the whole text typed back.
    assert.deepEqual(splitFullText(persona, blocks, whole, ['', '']), { ok: true, texts: ['이름: 지우', '검은 머리'] });
    // The item above emptied and saved, its title and the next one still on screen.
    assert.deepEqual(splitFullText(persona, blocks, '## 기본 정보\n\n## 전문\n검은 머리 추가', ['', '검은 머리']),
        { ok: true, texts: ['', '검은 머리 추가'] });
    // The prompt has no title for it then, so opened that way the view is read only.
    assert.equal(composeFrom(persona, blocks, ['', '검은 머리']), '검은 머리');
    assert.equal(fullTextSplittable(persona, blocks, ['', '검은 머리']), false);
    assert.equal(fullTextSplittable(persona, blocks, null), true);
});

test('the persona SillyTavern marks is read once though the tile and its picture both name it', () => {
    const node = (id, on) => ({
        className: on ? 'avatar-container selected' : 'avatar-container',
        getAttribute: () => id, matches: marker => on && marker === '.selected', closest: () => null,
    });
    const doc = { getElementById: () => ({ querySelectorAll: () => [node('a.png', true), node('a.png', true), node('b.png', false), node('b.png', false)] }) };
    assert.equal(selectedAvatarFromDom(doc), 'a.png');
    assert.equal(avatarBlockReport(doc).count, 2);
});
