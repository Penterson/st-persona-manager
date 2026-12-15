// 0.3.17: every setting goes through one write and is held to the values the screens offer, on
// each write and on each read; the send-row mark knows when the automatic pass refused an edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, migrate, normalizeSetting, SCHEMA_VERSION } from '../modules/store.js';
import {
    setContextProvider, getRoot, refresh, writeSetting, setAdoptMode, autoAbsorbOutside, autoAbsorbRefused, autoAbsorbAnnounced,
    resetState,
} from '../modules/state.js';
import { compose, markComposed } from '../modules/compose.js';

test('a setting takes only the values the screens offer', () => {
    assert.equal(normalizeSetting('historyMaxBytes', '0'), 65536);
    assert.equal(normalizeSetting('pageSizeRoster', 'abc'), DEFAULT_SETTINGS.pageSizeRoster);
    assert.equal(normalizeSetting('warnBytes', -5), 65536);
    assert.equal(normalizeSetting('rosterTileColumns', '3'), 3);
    assert.equal(normalizeSetting('rosterTileColumns', 7), 7);
    assert.equal(normalizeSetting('rosterTileColumns', 40), 12);
    assert.equal(normalizeSetting('rosterTileColumns', 'abc'), DEFAULT_SETTINGS.rosterTileColumns);
    assert.equal(normalizeSetting('sortBy', 'created'), 'created');
    assert.equal(normalizeSetting('sortBy', 'bogus'), DEFAULT_SETTINGS.sortBy);
    assert.equal(normalizeSetting('adoptSplitMode', 'own'), 'own');
    assert.equal(normalizeSetting('adoptSplitMode', 'split'), DEFAULT_SETTINGS.adoptSplitMode);
    assert.equal(normalizeSetting('showQuickBar', 'false'), DEFAULT_SETTINGS.showQuickBar);
    assert.equal(normalizeSetting('showQuickBar', false), false);
    assert.equal(normalizeSetting('assetPromptTemplate', 42), DEFAULT_SETTINGS.assetPromptTemplate);
    assert.equal(normalizeSetting('assetPromptTemplate', ''), '');
    assert.equal(normalizeSetting('activeLabelId', 'g1'), 'g1');
    assert.equal(normalizeSetting('activeLabelId', 5), null);
    assert.equal(normalizeSetting('activeLabelId', ''), null);
    // A key the defaults do not name (a marker, a newer build's setting) passes as given.
    assert.equal(normalizeSetting('adoptDefault', 'whole'), 'whole');
});

test('reading a root fixes stored settings an older build or a hand edit left out of range', () => {
    const root = migrate({
        schemaVersion: SCHEMA_VERSION,
        personas: {},
        labels: [],
        settings: {
            historyMaxBytes: '0', historyPerVariant: 999, sortBy: 'bogus', rosterViewMode: 'grid',
            rosterTileColumns: '4', showQuickBar: 'yes', activeLabelId: 3, warnBytes: 'lots', assetStyle: 'fancy',
        },
    });
    const s = root.settings;
    assert.equal(s.historyMaxBytes, 65536);
    assert.equal(s.historyPerVariant, 50);
    assert.equal(s.sortBy, DEFAULT_SETTINGS.sortBy);
    assert.equal(s.rosterViewMode, DEFAULT_SETTINGS.rosterViewMode);
    assert.equal(s.rosterTileColumns, 4);
    assert.equal(s.showQuickBar, DEFAULT_SETTINGS.showQuickBar);
    assert.equal(s.activeLabelId, null);
    assert.equal(s.warnBytes, DEFAULT_SETTINGS.warnBytes);
    assert.equal(s.assetStyle, DEFAULT_SETTINGS.assetStyle);
    // A second read finds nothing more to fix.
    const once = JSON.stringify(root);
    assert.equal(JSON.stringify(migrate(root)), once);
});

function world(stored = {}) {
    let saves = 0;
    const ctx = {
        name1: 'Me',
        powerUserSettings: { personas: { 'me.png': 'Me' }, persona_descriptions: {} },
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: {}, labels: [], settings: { ...stored } } },
        saveSettingsDebounced() { saves++; },
        eventSource: { emit() {} },
        event_types: {},
    };
    setContextProvider(() => ctx);
    return { ctx, saves: () => saves };
}

test('writeSetting stores the allowed value, saves once and answers whether it changed', () => {
    const w = world();
    assert.equal(writeSetting('pageSizeRoster', '35'), true);
    assert.equal(getRoot().settings.pageSizeRoster, 35);
    assert.equal(w.saves(), 1);
    // The same value again: nothing stored, nothing saved.
    assert.equal(writeSetting('pageSizeRoster', 35), false);
    assert.equal(w.saves(), 1);
    // Held to the offered values: a stray view falls back to the default.
    assert.equal(writeSetting('rosterViewMode', 'tiles'), true);
    assert.equal(writeSetting('rosterViewMode', 'grid'), true);
    assert.equal(getRoot().settings.rosterViewMode, DEFAULT_SETTINGS.rosterViewMode);
    // A key the defaults do not name is refused.
    assert.equal(writeSetting('somethingElse', 1), false);
    assert.equal(Object.hasOwn(getRoot().settings, 'somethingElse'), false);
    setContextProvider();
});

test('a quiet write stores a preference without a save of its own', () => {
    const w = world();
    assert.equal(writeSetting('quickVersionOpen', true, { quiet: true }), true);
    assert.equal(getRoot().settings.quickVersionOpen, true);
    assert.equal(w.saves(), 0);
    setContextProvider();
});

test('a read-only root takes no setting, and an unknown adopt mode is refused, not defaulted', () => {
    const w = world();
    w.ctx.extensionSettings['persona-manager'].schemaVersion = SCHEMA_VERSION + 1;
    assert.equal(writeSetting('pageSizeRoster', 10), false);
    assert.equal(w.saves(), 0);

    // adoptDefault marks a root past 0.3.9, whose stored 'own' is the user's own choice.
    world({ adoptSplitMode: 'own', adoptDefault: 'whole' });
    assert.equal(setAdoptMode('split'), false);
    assert.equal(getRoot().settings.adoptSplitMode, 'own');
    assert.equal(setAdoptMode('defaults'), true);
    assert.equal(getRoot().settings.adoptSplitMode, 'defaults');
    setContextProvider();
});

test('the send-row mark knows when the automatic pass refused an outside edit, until one is taken in', () => {
    const persona = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }],
        variants: { a: [{ id: 'a1', label: '기본', text: '검은 머리' }], b: [{ id: 'b1', label: '기본', text: '조용함' }] },
        activePicks: { a: 'a1', b: 'b1' },
        versions: [],
    };
    markComposed(persona, compose(persona).text);
    const pu = {
        personas: { 'me.png': 'Me' },
        persona_descriptions: { 'me.png': { description: compose(persona).text } },
        persona_description: compose(persona).text,
    };
    const ctx = {
        name1: 'Me',
        powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { 'me.png': persona }, labels: [], settings: {} } },
        saveSettingsDebounced() {},
        eventSource: { emit() {} },
        event_types: {},
    };
    setContextProvider(() => ctx);
    refresh();
    const typeInST = text => { pu.persona_descriptions['me.png'].description = text; pu.persona_description = text; };
    const refusedText = '## 외모\n검은 머리\n\n성격 제목이 지워진 글';
    typeInST(refusedText);
    assert.equal(autoAbsorbOutside().ok, false);
    assert.equal(autoAbsorbRefused('me.png'), true);
    assert.equal(autoAbsorbRefused('other.png'), false);
    // Only while that text stays: a new edit is not marked before the pass has looked at it.
    typeInST('## 외모\n검은 머리\n\n## 성격\n조용하고 다정함');
    assert.equal(autoAbsorbRefused('me.png'), false);
    assert.equal(autoAbsorbOutside().ok, true);
    assert.equal(autoAbsorbRefused('me.png'), false);
    // A reset forgets it too.
    typeInST('## 외모\nx\n\n제목 없음');
    autoAbsorbOutside();
    resetState();
    assert.equal(autoAbsorbRefused('me.png'), false);
    setContextProvider();
});

test('the pass is announced when a refusal begins or ends, not each time it repeats', () => {
    const persona = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }],
        variants: { a: [{ id: 'a1', label: '기본', text: '검은 머리' }], b: [{ id: 'b1', label: '기본', text: '조용함' }] },
        activePicks: { a: 'a1', b: 'b1' },
        versions: [],
    };
    markComposed(persona, compose(persona).text);
    const pu = {
        personas: { 'me.png': 'Me' },
        persona_descriptions: { 'me.png': { description: compose(persona).text } },
        persona_description: compose(persona).text,
    };
    setContextProvider(() => ({
        name1: 'Me',
        powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { 'me.png': persona }, labels: [], settings: {} } },
        saveSettingsDebounced() {},
        eventSource: { emit() {} },
        event_types: {},
    }));
    resetState();
    refresh();
    const typeInST = text => { pu.persona_descriptions['me.png'].description = text; pu.persona_description = text; };
    typeInST('## 외모\n검은 머리\n\n성격 제목이 지워진 글');
    assert.equal(autoAbsorbAnnounced(), true);
    // Every save echo runs the pass again while the edit waits.
    assert.equal(autoAbsorbAnnounced(), false);
    typeInST('## 외모\n검은 머리\n\n## 성격\n조용하고 다정함');
    assert.equal(autoAbsorbAnnounced(), true);
    // Nothing waits any more.
    assert.equal(autoAbsorbAnnounced(), false);
    setContextProvider();
});
