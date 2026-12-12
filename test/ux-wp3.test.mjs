// WP3: the edit tab's pure pieces (editor height, the save shortcut, what a close does about
// unsaved work) and the strings its new lines use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowsFor, editorRows, isSaveShortcut, closeKind, NARROW_WIDTH } from '../modules/manager-pure.js';
import { STRINGS } from '../modules/strings.js';

test('rowsFor: a line per newline and per 44 characters, within min and max', () => {
    assert.equal(rowsFor('', 4, 20), 4);
    assert.equal(rowsFor('a\nb\nc\nd\ne\nf', 4, 20), 6);
    assert.equal(rowsFor('가'.repeat(440), 4, 20), 11);
    assert.equal(rowsFor('x\n'.repeat(100), 4, 20), 20);
    assert.equal(rowsFor(null, 4, 20), 4);
});

test('editorRows: grows with the body from 12 rows, to 30 on a wide panel', () => {
    assert.equal(editorRows('짧은 본문', 1280), 12);
    assert.equal(editorRows('줄\n'.repeat(19), 1280), 20);
    assert.equal(editorRows('줄\n'.repeat(200), 1280), 30);
});

test('editorRows: a phone-width panel stops at 16 rows', () => {
    assert.equal(editorRows('줄\n'.repeat(200), 411), 16);
    assert.equal(editorRows('줄\n'.repeat(200), NARROW_WIDTH - 1), 16);
    assert.equal(editorRows('줄\n'.repeat(200), NARROW_WIDTH), 30);
    assert.equal(editorRows('', 411), 12);
});

test('isSaveShortcut: Ctrl+S and Cmd+S, either case', () => {
    assert.equal(isSaveShortcut({ key: 's', ctrlKey: true }), true);
    assert.equal(isSaveShortcut({ key: 'S', metaKey: true }), true);
});

test('isSaveShortcut: not a bare s, another key, AltGr, or a key inside an IME composition', () => {
    assert.equal(isSaveShortcut({ key: 's' }), false);
    assert.equal(isSaveShortcut({ key: 'a', ctrlKey: true }), false);
    assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, altKey: true }), false);
    assert.equal(isSaveShortcut({ key: 's', ctrlKey: true, isComposing: true }), false);
    assert.equal(isSaveShortcut({ key: 'Process', ctrlKey: true, keyCode: 229 }), false);
    assert.equal(isSaveShortcut(null), false);
});

test('closeKind: editor typing alone is kept as a draft without a question', () => {
    assert.equal(closeKind({ editorDirty: true, revising: 0, fullDirty: 0 }), 'keep');
    assert.equal(closeKind({ editorDirty: false }), 'plain');
    assert.equal(closeKind(), 'plain');
});

test('closeKind: revise steps or full-text copies are still asked about', () => {
    assert.equal(closeKind({ editorDirty: true, revising: 2, fullDirty: 0 }), 'ask');
    assert.equal(closeKind({ editorDirty: false, revising: 0, fullDirty: 1 }), 'ask');
});

test('strings: the saved-body toast names the item and the choice', () => {
    assert.equal(STRINGS.manager.bodySaved('외모', '기본'), '외모 · 기본 저장 완료');
});

test('strings: unsaved marks append to a size line', () => {
    assert.equal(STRINGS.manager.sizeLine(3, 9) + STRINGS.manager.dirtyMark, '글자 3 · 바이트 9 · 저장 전 변경 있음');
    assert.equal(STRINGS.manager.sizeLine(3, 9) + STRINGS.manager.fullDirtyMark(2), '글자 3 · 바이트 9 · 저장 전 변경 2건');
});

test('strings: the full-text entry and its view toggle no longer share a label', () => {
    assert.equal(STRINGS.manager.fullTextOpen, '전문 편집');
    assert.equal(STRINGS.manager.fullViewRaw, '전문');
    assert.notEqual(STRINGS.manager.copyFull, STRINGS.manager.fullViewRaw);
    assert.equal(STRINGS.manager.itemSelect, '여러 항목 삭제');
});

test('strings: the close question for an editor alone is gone, with every use of it', () => {
    assert.equal('confirmCloseDirty' in STRINGS.manager, false);
    const source = readFileSync(new URL('../modules/manager.js', import.meta.url), 'utf8');
    assert.equal(source.includes('confirmCloseDirty'), false);
});

test('manager.js: no drawer is closed without the item menu (closeRows)', () => {
    const source = readFileSync(new URL('../modules/manager.js', import.meta.url), 'utf8');
    // The only plain resets left are closeRows itself and the per-list "row is gone" checks.
    const resets = source.split(/\r?\n/).filter(line => /^\s+expandedRow = null;/.test(line));
    assert.equal(resets.length, 1, resets.join('\n'));
});
