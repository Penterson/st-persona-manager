// The defects fixed in 0.4.8, each by its scenario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeFrom, splitFullText, planAbsorb, compose, writeDescription } from '../modules/compose.js';

function personaOf(format, items) {
    const p = { headingFormat: format, sections: [], variants: {}, activePicks: {} };
    items.forEach(([name, text, extra], i) => {
        p.sections.push({ id: `s${i}`, name, ...extra });
        p.variants[`s${i}`] = [{ id: `v${i}`, text }];
        p.activePicks[`s${i}`] = `v${i}`;
    });
    const blocks = p.sections.map((section, i) => ({ sectionId: section.id, sectionName: section.name, variantId: `v${i}`, text: items[i][1] }));
    return { p, blocks, texts: items.map(([, text]) => text) };
}

test('joined view: a body line reading like a title does not refuse an edit made elsewhere', () => {
    const { p, blocks, texts } = personaOf('plain', [['외모', '키가 큼\n성격:\n겉모습만 차가움'], ['성격', '다정함']]);
    const edited = composeFrom(p, blocks, texts).replace('다정함', '다정하고 느긋함');
    assert.deepEqual(splitFullText(p, blocks, edited, texts),
        { ok: true, texts: ['키가 큼\n성격:\n겉모습만 차가움', '다정하고 느긋함'] });
});

test('joined view: a body line reading like an empty item\'s title keeps its place', () => {
    const { p, blocks, texts } = personaOf('markdown', [['외모', '키가 큼\n## 관계\n친구 둘'], ['성격', '다정함'], ['관계', '']]);
    const edited = composeFrom(p, blocks, texts).replace('키가 큼', '키가 아주 큼');
    assert.deepEqual(splitFullText(p, blocks, edited, texts),
        { ok: true, texts: ['키가 아주 큼\n## 관계\n친구 둘', '다정함', ''] });
});

test('joined view: with a title line added to look-alikes the division stays refused', () => {
    const { p, blocks, texts } = personaOf('markdown', [['외모', '키가 큼\n## 성격\n겉모습'], ['성격', '다정함']]);
    assert.equal(splitFullText(p, blocks, `${composeFrom(p, blocks, texts)}\n\n## 성격\n또`, texts).ok, false);
});

test('joined view: a title-like line moved on purpose is not taken for the body line it was', () => {
    // Moved to the end, where it opens the empty item.
    const a = personaOf('markdown', [['외모', '키가 큼\n## 관계\n친구 둘'], ['성격', '다정함'], ['관계', '']]);
    assert.deepEqual(splitFullText(a.p, a.blocks, '## 외모\n키가 큼\n\n## 성격\n다정함\n\n## 관계\n친구 둘', a.texts),
        { ok: true, texts: ['키가 큼', '다정함', '친구 둘'] });
    // Moved past the real title: the lines around each tell which of the two is the title.
    const b = personaOf('markdown', [['외모', '키가 큼\n## 성격\n흉터'], ['성격', '다정함\n느긋함']]);
    assert.deepEqual(splitFullText(b.p, b.blocks, '## 외모\n키가 큼\n흉터\n\n## 성격\n다정함\n## 성격\n느긋함', b.texts),
        { ok: true, texts: ['키가 큼\n흉터', '다정함\n## 성격\n느긋함'] });
    // The first line under the real title edited, nothing moved: still divided.
    assert.deepEqual(splitFullText(b.p, b.blocks, '## 외모\n키가 큼\n## 성격\n흉터\n\n## 성격\n아주 다정함\n느긋함', b.texts),
        { ok: true, texts: ['키가 큼\n## 성격\n흉터', '아주 다정함\n느긋함'] });
});

test('an item name ending in a space still finds its own title line', () => {
    const { p } = personaOf('markdown', [['외모 ', '키가 큼'], ['성격', '다정함']]);
    assert.deepEqual(planAbsorb(p, compose(p).text).writes.map(write => write.text), ['키가 큼', '다정함']);
});

test('a descriptor made for a persona not in use does not take the active persona\'s placement', () => {
    const { p } = personaOf('none', [['외모', '키가 큼']]);
    const ctx = {
        powerUserSettings: { persona_descriptions: {}, persona_description_position: 9, persona_description_depth: 2, persona_description_role: 1 },
        saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
    };
    writeDescription(ctx, 'b.png', p, 'a.png');
    assert.deepEqual(ctx.powerUserSettings.persona_descriptions['b.png'], { description: '키가 큼', lorebook: '', title: '' });
    writeDescription(ctx, 'a.png', p, 'a.png');
    assert.equal(ctx.powerUserSettings.persona_descriptions['a.png'].position, 9);
});

/* Quick panel */

import { readFileSync } from 'node:fs';
import { rememberCombo, peekCombo, clearCombo, restoreCombo, applyVersionKeepingCombo } from '../modules/quickbar-pure.js';
import { armUndo, peekUndo, clearUndo, undoShape, addTag } from '../modules/manager-pure.js';
import { setContextProvider, refresh, activeNow } from '../modules/state.js';
import { rankOf, matchRanges } from '../modules/search-pure.js';
import { tokensOf, resetTokens } from '../modules/tokens.js';
import { STRINGS } from '../modules/strings.js';

const source = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('a combination whose items are all gone (a copy or an import replaced the record) is not put back', () => {
    const { p } = personaOf('none', [['외모', '키가 큼']]);
    const combo = rememberCombo('a.png', { ...p, activePicks: { old1: 'x', old2: 'y' } });
    let writes = 0;
    assert.equal(restoreCombo(p, combo, () => { writes += 1; return true; }), 'gone');
    assert.equal(writes, 0);
    assert.deepEqual(p.activePicks, { s0: 'v0' });
    assert.equal(peekCombo('a.png'), null);
});

test('an unsaved combination is kept by a version apply, a saved or a refused one is not', () => {
    const { p } = personaOf('none', [['외모', '키가 큼']]);
    p.variants.s0.push({ id: 'v9', text: '키가 작음' });
    p.versions = [{ id: 'a', name: 'A', picks: { s0: 'v0' } }, { id: 'b', name: 'B', picks: { s0: 'v9' } }];
    clearCombo();
    assert.equal(applyVersionKeepingCombo('a.png', p, p.versions[1], () => false), false);
    assert.equal(peekCombo('a.png'), null);
    assert.equal(applyVersionKeepingCombo('a.png', p, p.versions[1], () => true), true);
    assert.deepEqual(peekCombo('a.png')?.picks, { s0: 'v0' });
    assert.equal(applyVersionKeepingCombo('a.png', p, p.versions[0], () => true), true);
    assert.equal(peekCombo('a.png'), null);
    rememberCombo('b.png', p);
    clearCombo('a.png');
    assert.ok(peekCombo('b.png'));
    clearCombo();
    assert.equal(peekCombo('b.png'), null);
});

test('the delete undo is offered only while the record is what the delete left', () => {
    const { p } = personaOf('none', [['외모', '키가 큼']]);
    armUndo('a.png', '버전 "A"', JSON.stringify(p), undoShape(p), 'version');
    assert.ok(peekUndo('a.png', p));
    addTag(p, '친구');
    assert.equal(peekUndo('a.png', p), null);
    clearUndo();
});

test('the persona in use is asked of the live context, and the doubled name in use is named first', () => {
    const personas = { 'a.png': '민수', 'b.png': '민수', 'c.png': '지우', 'd.png': '지우' };
    const ctx = { extensionSettings: {}, powerUserSettings: { personas, persona_descriptions: {} }, name1: '지우', chatMetadata: {}, saveSettingsDebounced() {} };
    setContextProvider(() => ctx);
    assert.deepEqual(refresh().duplicateNames, ['지우', '민수']);
    assert.equal(activeNow().ambiguous, true);
    ctx.powerUserSettings.personas = { 'a.png': '민수', 'c.png': '지우' };
    assert.equal(refresh().avatar, 'c.png');
    ctx.name1 = '민수';
    assert.equal(activeNow().avatar, 'a.png');
    setContextProvider();
});

test('initial consonants a Korean keyboard joined into a cluster still search', () => {
    const grade = term => Math.floor(rankOf('김서연', term) / 10000);
    assert.equal(grade('ㄳ'), grade('ㄱㅅ'));
    assert.ok(rankOf('박서준', 'ㅄ') > 0);
    assert.deepEqual(matchRanges('김서연', 'ㄳ'), [[0, 1]]);
    assert.ok(rankOf('ㄳ', 'ㄳ') >= 100000, 'typed as is still wins');
});

test('token counts are asked again once the tokenizer changed, a failed one too', async () => {
    resetTokens();
    const turn = () => new Promise(resolve => setTimeout(resolve, 5));
    const ctx = { mainApi: 'openai', onlineStatus: 'no_connection', getTokenizerModel: () => 'a', getTokenCountAsync: () => Promise.reject(new Error('down')) };
    globalThis.SillyTavern = { getContext: () => ctx };
    tokensOf('본문');
    await turn();
    assert.equal(tokensOf('본문'), null);
    ctx.onlineStatus = 'Valid';
    ctx.getTokenCountAsync = () => Promise.resolve(7);
    tokensOf('본문');
    await turn();
    assert.equal(tokensOf('본문'), 7);
    ctx.getTokenizerModel = () => 'b';
    assert.equal(tokensOf('본문'), null);
    resetTokens();
    delete globalThis.SillyTavern;
});

test('a record deleted in the panel takes its session marks along, the picture backup\'s included', () => {
    const text = source('modules/quickbar.js');
    const drop = text.slice(text.indexOf('function dropRecord('), text.indexOf('function forgetPersona('));
    for (const call of ['delete root.personas[avatar]', 'clearUndo(avatar)', 'clearCombo(avatar)', 'resetBackupSession(avatar)']) assert.ok(drop.includes(call), call);
    assert.equal(text.match(/dropRecord\((root|after), avatar\)/g).length, 3);
    assert.equal(STRINGS.common.personaChanged.includes('새로고침'), false);
});
