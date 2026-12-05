// Regression tests for 0.3.15 (performance and SillyTavern events): each pins a cost or an
// ordering that 0.3.14 got wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoNameMayApply } from '../modules/quickbar-pure.js';
import { previewText } from '../modules/manager-pure.js';
import { uploadAsset, deleteAsset } from '../modules/assets.js';
import { setContextProvider, refresh, refreshAssets, getState, resetState } from '../modules/state.js';
import { MODULE_NAME } from '../modules/store.js';

/* auto-naming reads the chat only when a name could change */

test('auto-naming is skipped without a registered name that differs from the one in use', () => {
    assert.equal(autoNameMayApply(null, 'Alice'), false);
    assert.equal(autoNameMayApply({}, 'Alice'), false);
    assert.equal(autoNameMayApply({ names: { ko: '', en: '  ' } }, 'Alice'), false);
    assert.equal(autoNameMayApply({ names: { en: 'Alice' } }, 'Alice'), false);
    assert.equal(autoNameMayApply({ names: { en: 'Alice', ko: '앨리스' } }, 'Alice'), true);
});

/* history previews fold only the start of a long snapshot */

test('a preview of a long snapshot is the start, marked as cut', () => {
    const long = `${'가나다 '.repeat(20)}${'x'.repeat(50000)}`;
    const preview = previewText(long, 10);
    assert.equal(preview, '가나다 가나다 가나...');
    assert.equal(previewText('짧은 글', 10), '짧은 글');
    assert.equal(previewText(`${' '.repeat(2000)}끝`, 10), '끝');
    // Exactly as before for anything short.
    assert.equal(previewText('a  b\n\nc', 40), 'a b c');
});

/* asset requests carry a time limit */

test('asset uploads and deletions carry a time limit', async () => {
    const realFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url, options = {}) => {
        seen.push({ url: String(url), timed: options.signal instanceof AbortSignal });
        return new Response('{}', { status: 200 });
    };
    try {
        const ctx = { getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) };
        await uploadAsset(ctx, 'persona_x', new File(['png'], 'a.png', { type: 'image/png' }));
        await deleteAsset(ctx, 'persona_x', 'a');
        assert.deepEqual(seen.map(entry => entry.timed), [true, true]);
    } finally { globalThis.fetch = realFetch; }
});

/* listings that cross publish the latest one */

test('of two crossing asset listings, the later one is what the state keeps', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
        calls += 1;
        // The first listing answers last, with the folder as it was before an upload.
        const first = calls === 1;
        await new Promise(resolve => setTimeout(resolve, first ? 40 : 5));
        const files = first ? ['old'] : ['old', 'new'];
        return new Response(JSON.stringify(files.map(name => ({ label: name, path: `/characters/persona_a/${name}.png` }))), { status: 200 });
    };
    const ctx = {
        extensionSettings: { [MODULE_NAME]: { personas: { 'a.png': { sections: [], variants: {}, versions: [], activePicks: {} } } } },
        powerUserSettings: { personas: { 'a.png': 'Alice' }, persona_descriptions: {} },
        name1: 'Alice',
        chatMetadata: {},
        getRequestHeaders: () => ({}),
        saveSettingsDebounced() {},
    };
    setContextProvider(() => ctx);
    try {
        refresh();
        assert.equal(getState().avatar, 'a.png');
        await Promise.all([refreshAssets(), refreshAssets()]);
        assert.deepEqual(getState().assetNames, ['old', 'new']);
    } finally {
        globalThis.fetch = realFetch;
        setContextProvider();
        resetState();
    }
});

test('a long text that starts mostly blank previews as before, with no half character', () => {
    assert.equal(previewText(`제목\n${' '.repeat(700)}끝`, 40), '제목 끝');
    const emoji = previewText(`${' '.repeat(571)}${'😀'.repeat(300)}`, 40);
    assert.equal(emoji, `${'😀'.repeat(40)}...`);
    assert.doesNotMatch(emoji, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});
