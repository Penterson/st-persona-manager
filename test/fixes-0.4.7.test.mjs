// 0.4.7: the full review's fixes that pure code can show. Each failed on 0.4.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setContextProvider, refresh, adopt, applyAbsorb } from '../modules/state.js';
import { compose } from '../modules/compose.js';
import { detectLanguage, contextLanguage } from '../modules/search-pure.js';
import { missingDefaultSections, duplicatePersona, undoShape } from '../modules/manager-pure.js';
import { sanitizeKey, resolveFolderKey, planRender, findTags } from '../modules/assets.js';
import { carryServerFacts, DEFAULT_SETTINGS } from '../modules/store.js';
import { sortEntries } from '../modules/roster.js';

const AVATAR = 'me.png';
const bytes = text => new TextEncoder().encode(text).length;

function adoptWith(description, settings) {
    const pu = { personas: { [AVATAR]: 'Me' }, persona_descriptions: { [AVATAR]: { description } }, persona_description: description };
    const ctx = {
        name1: 'Me', powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: {}, labels: [], settings: { adoptDefault: 'whole', ...settings } } },
        saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
    };
    setContextProvider(() => ctx);
    refresh();
    const s = adopt();
    setContextProvider();
    return { s, pu };
}

test('adopting into the shipped items writes the moved text to SillyTavern at once', () => {
    const { s, pu } = adoptWith('[성격]\n밝음\n\n[외모]\n키가 큼', { adoptSplitMode: 'defaults' });
    const composed = compose(s.persona).text;
    assert.notEqual(composed, '[성격]\n밝음\n\n[외모]\n키가 큼', 'the shipped order and titles apply');
    assert.equal(pu.persona_descriptions[AVATAR].description, composed);
    assert.equal(pu.persona_description, composed, 'the prompt field follows for the persona in use');
    assert.equal(s.diverged, false);
});

test('adopting whole leaves SillyTavern\'s text exactly as written', () => {
    const description = '## 외모\n검은 머리';
    const { pu } = adoptWith(description, { adoptSplitMode: 'whole' });
    assert.equal(pu.persona_descriptions[AVATAR].description, description);
});

test('language detection weighs Korean letters as the chat detection does', () => {
    assert.equal(detectLanguage('그는 Python과 JavaScript를 좋아함'), 'ko');
    assert.equal(detectLanguage('Hello there, how are you'), 'en');
    assert.equal(contextLanguage({ user: ['그는 Python과 JavaScript를 좋아함'] }).lang !== 'en', true);
});

test('filling the shipped items sees a name that differs only by its joining mark', () => {
    const persona = { sections: [{ id: 's', name: '능력/기술' }, { id: 't', name: '외형' }] };
    const missing = missingDefaultSections(persona);
    assert.equal(missing.includes('능력 & 기술'), false);
    assert.equal(missing.includes('외모'), false, 'the old spelling still counts');
    assert.equal(missing.includes('성격'), true);
});

test('a long file name\'s second folder key keeps its suffix inside the server\'s byte limit', () => {
    const long = `${'가'.repeat(100)}.png`;
    const base = sanitizeKey(long);
    const key = resolveFolderKey({ personas: { other: { assetFolderKey: base } } }, long);
    assert.notEqual(key, base);
    assert.ok(bytes(key) <= 255, `${bytes(key)} bytes`);
    const third = resolveFolderKey({ personas: { a: { assetFolderKey: base }, b: { assetFolderKey: key } } }, long);
    assert.ok(bytes(third) <= 255 && third !== key && third !== base);
});

test('a settings import keeps the folders retired since the file was written', () => {
    const imported = { personas: {}, retiredFolderKeys: ['persona_old'] };
    carryServerFacts(imported, { personas: {}, retiredFolderKeys: ['persona_gone', 'persona_old'] });
    assert.deepEqual([...imported.retiredFolderKeys].sort(), ['persona_gone', 'persona_old']);
});

test('a copied persona\'s versions keep no placement for a picture they no longer name', () => {
    const source = {
        sections: [], variants: {}, activePicks: {},
        versions: [{ id: 'v', name: 'v', picks: {}, avatarAsset: 'pose', avatarAssetExact: true,
            avatarCrop: { x: 0, y: 0, w: 0.5, h: 0.5 }, assetSelection: ['a'], assetSelectionExact: true }],
    };
    const [version] = duplicatePersona(source, () => 'id').versions;
    assert.equal(version.avatarAsset, null);
    assert.equal(version.assetSelection, null);
    assert.equal('avatarCrop' in version, false);
    assert.equal('avatarAssetExact' in version, false);
    assert.equal('assetSelectionExact' in version, false);
});

test('the picture written to the avatar after an upload does not make a delete undo stale', () => {
    const persona = { sections: [], avatarWritten: null };
    const before = undoShape(persona);
    persona.avatarWritten = 'pose';
    assert.equal(undoShape(persona), before);
});

test('the automatic pass measures the history caps only when the history grew', () => {
    const persona = {
        sections: [{ id: 's', name: '외모' }], variants: { s: [{ id: 'v', label: '기본', text: 'a' }] },
        activePicks: { s: 'v' }, history: {},
    };
    // A root whose history could not be measured: reached only if the caps ran.
    const root = { personas: new Proxy({ me: persona }, { ownKeys() { throw new Error('caps ran'); } }), settings: { ...DEFAULT_SETTINGS, historyPerVariant: 0 } };
    assert.deepEqual(applyAbsorb(root, persona, { writes: [{ sectionId: 's', text: 'b' }] }, 1000), ['외모']);
    assert.equal(persona.variants.s[0].text, 'b');
});

test('a render plan from the hits already found is the plan from the text', () => {
    const text = 'a {{pimg::x}} b {{pimg::y}}';
    const resolve = parsed => `/p/${parsed.filename}`;
    assert.deepEqual(planRender(text, resolve, findTags(text)), planRender(text, resolve));
});

test('sorting by size still orders by description length, missing last', () => {
    const entries = [{ avatar: 'a', name: 'A' }, { avatar: 'b', name: 'B' }, { avatar: 'c', name: 'C' }];
    const descriptions = { a: { description: 'xx' }, b: { description: 'xxxx' } };
    assert.deepEqual(sortEntries(entries, 'size', { descriptions }).map(e => e.avatar), ['b', 'a', 'c']);
});

test('a record made on the way to a bulk tag keeps the description whole, whatever the adopt mode', async () => {
    const { adoptFor } = await import('../modules/state.js');
    const description = '[성격]\n밝음\n\n[외모]\n키가 큼';
    const pu = { personas: { [AVATAR]: 'Me' }, persona_descriptions: { [AVATAR]: { description } }, persona_description: description };
    const ctx = {
        name1: 'Me', powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: {}, labels: [], settings: { adoptDefault: 'whole', adoptSplitMode: 'defaults' } } },
        saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
    };
    setContextProvider(() => ctx);
    refresh();
    const persona = adoptFor(AVATAR, { mode: 'whole' });
    setContextProvider();
    assert.equal(compose(persona).text, description);
    assert.equal(pu.persona_descriptions[AVATAR].description, description);
});
