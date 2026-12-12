// 0.4.3: repeated toasts, one word for the persona in use, and the three display switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toastRepeated, TOAST_REPEAT_MS } from '../modules/quickbar-pure.js';
import { DEFAULT_SETTINGS, normalizeSetting, migrate } from '../modules/store.js';
import { STRINGS } from '../modules/strings.js';

test('a toast of the same kind and text is a repeat inside the window only', () => {
    const shown = new Map();
    assert.equal(toastRepeated(shown, 'success', '복사 완료', 1000), false);
    assert.equal(toastRepeated(shown, 'success', '복사 완료', 1100), true);
    assert.equal(toastRepeated(shown, 'success', '복사 완료', 1000 + TOAST_REPEAT_MS - 1), true);
    // The window runs from the toast that was shown, so a steady repeat is not silenced for good.
    assert.equal(toastRepeated(shown, 'success', '복사 완료', 1000 + TOAST_REPEAT_MS), false);
    assert.equal(toastRepeated(shown, 'success', '복사 완료', 1001 + TOAST_REPEAT_MS), true);
});

test('another kind or another text is not a repeat', () => {
    const shown = new Map();
    assert.equal(toastRepeated(shown, 'info', '저장 완료', 0), false);
    assert.equal(toastRepeated(shown, 'error', '저장 완료', 1), false);
    assert.equal(toastRepeated(shown, 'info', '저장 실패', 2), false);
    assert.equal(toastRepeated(shown, 'info', '저장 완료', 3), true);
});

test('the toast memory forgets what left the window and survives a clock set back', () => {
    const shown = new Map();
    for (let i = 0; i < 50; i++) toastRepeated(shown, 'info', `알림 ${i}`, i);
    toastRepeated(shown, 'info', '마지막', TOAST_REPEAT_MS + 100);
    assert.equal(shown.size, 1);
    assert.equal(toastRepeated(shown, 'info', '마지막', 0), false);
});

// Every string the user can read, formatters called with samples.
function leaves(node, path = [], out = []) {
    if (typeof node === 'string') out.push([path.join('.'), node]);
    else if (typeof node === 'function') {
        let text = null;
        try { text = node(3, '메모', '오류'); } catch { /* a formatter with other needs */ }
        if (typeof text === 'string') out.push([path.join('.'), text]);
    } else if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) leaves(value, [...path, key], out);
    }
    return out;
}

test('the persona in use is 사용 중 everywhere; 활성 names only an item\'s choice', () => {
    const all = leaves(STRINGS);
    assert.ok(all.length > 300);
    const stray = all.filter(([, text]) => /활성\s*(페르소나|대상)/.test(text));
    assert.deepEqual(stray, []);
    for (const [path, text] of all) {
        if (text.includes('활성')) assert.match(text, /활성 선택지/, path);
    }
    assert.ok(STRINGS.manager.ambiguous.includes('사용 중인 페르소나 판별 불가'));
});

test('the display switches default to today\'s behaviour and hold only booleans', () => {
    for (const key of ['quickCloseOnSwitch', 'showItemPreview']) {
        assert.equal(DEFAULT_SETTINGS[key], true, key);
        assert.equal(normalizeSetting(key, false), false, key);
        assert.equal(normalizeSetting(key, 'false'), true, key);
        assert.equal(migrate({}).settings[key], true, key);
        assert.equal(migrate({ settings: { [key]: false } }).settings[key], false, key);
        assert.equal(typeof STRINGS.settings[key], 'string', key);
        assert.equal(typeof STRINGS.settings[`${key}Hint`], 'string', key);
    }
    // 0.4.4 took the shortcut row out, and its switch with it; a stored value is left alone.
    assert.equal(Object.hasOwn(DEFAULT_SETTINGS, 'showQuickFooter'), false);
    assert.equal(migrate({ settings: { showQuickFooter: false } }).settings.showQuickFooter, false);
});
