// Manager screen fixes: the lorebook menu's source, the full-text clear and its undo, the rename
// that only has to catch name1 up, the avatar skip key after a file is replaced, and the panel
// ground under a translucent theme tint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeFrom, splitFullText } from '../modules/compose.js';
import {
    buildReplaceBlocks, clearedEntry, undoCleared, lorebookNames, nameApplyUnchanged, writtenNamesAny,
} from '../modules/manager-pure.js';
import { writtenKey } from '../modules/framing.js';
import { parseColor, contrastOf, opaqueGround } from '../modules/dom.js';

/* mgr1-1 */

const SORT_ORDER = ['Search', 'Priority', 'Custom', 'Title A-Z', 'Title Z-A', 'Tokens ↗', 'Tokens ↘', 'Depth ↗', 'Depth ↘',
    'Order ↗', 'Order ↘', 'UID ↗', 'UID ↘', 'Trigger% ↗', 'Trigger% ↘'].map((text, value) => ({ value: String(value), text }));
const bookSelect = names => [{ value: '', text: '--- Pick to Edit ---' }, ...names.map((text, value) => ({ value: String(value), text }))];

test('the lorebook menu lists the books SillyTavern reports, and nothing from the page beside them', () => {
    assert.deepEqual(lorebookNames(['세계관', 'Notes'], [SORT_ORDER]), ['세계관', 'Notes']);
    // No books: null, so the name is typed; the selects are not consulted.
    assert.equal(lorebookNames([], [SORT_ORDER, bookSelect(['x'])]), null);
    assert.deepEqual(lorebookNames(['a', '', '  ', 7, null]), ['a']);
});

test('without getWorldInfoNames only the book selects are read, placeholders dropped', () => {
    assert.deepEqual(lorebookNames(undefined, [bookSelect(['세계관', 'Notes']), bookSelect(['other'])]), ['세계관', 'Notes']);
    // The editor select is empty: the next one answers.
    assert.deepEqual(lorebookNames(undefined, [bookSelect([]), [{ value: '0', text: ' 세계관 ' }]]), ['세계관']);
    assert.equal(lorebookNames(undefined, [bookSelect([]), []]), null);
    assert.equal(lorebookNames(undefined), null);
    assert.equal(lorebookNames(null, [[{ value: '1', text: '---' }]]), null);
});

/* mgr1-2 and mgr1-3 */

function persona() {
    return {
        headingFormat: 'markdown',
        headingTemplate: null,
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }, { id: 'c', name: '말투' }],
        variants: { a: [{ id: 'a1', text: '검은 머리' }], b: [{ id: 'b1', text: '조용함' }], c: [{ id: 'c1', text: '반말' }] },
        activePicks: { a: 'a1', b: 'b1', c: 'c1' },
    };
}

function setup() {
    const p = persona();
    const blocks = buildReplaceBlocks(p, true);
    const texts = blocks.map(block => block.text);
    const join = list => composeFrom(p, blocks, list);
    const divide = (raw, fallback) => splitFullText(p, blocks, raw, fallback);
    return { texts, join, divide, tools: { join, divide } };
}

test('undoing one item\'s clear brings back that item only, keeping typing done since', () => {
    const { texts, tools } = setup();
    const entry = clearedEntry(texts, 2);
    assert.deepEqual(entry, { index: 2, text: '반말' });
    // After the clear: item 2 is empty and item 0 got a new paragraph.
    const now = ['검은 머리\n흉터', '조용함', ''];
    const plan = undoCleared(now, entry, tools);
    assert.deepEqual(plan, { texts: ['검은 머리\n흉터', '조용함', '반말'], raw: null });
    // The caller's copies are not written through.
    assert.deepEqual(now, ['검은 머리\n흉터', '조용함', '']);
});

test('undoing a clear-all refills only the bodies that are still blank', () => {
    const { texts, tools } = setup();
    const entry = clearedEntry(texts, null);
    assert.deepEqual(entry, { all: ['검은 머리', '조용함', '반말'], raw: null });
    assert.deepEqual(undoCleared(['', '새로 쓴 성격', '  '], entry, tools).texts, ['검은 머리', '새로 쓴 성격', '반말']);
    assert.deepEqual(undoCleared(['', '', ''], entry, { ...tools, joined: true }), { texts: ['검은 머리', '조용함', '반말'], raw: null });
});

test('a clear in the joined view keeps what was typed in the joined box', () => {
    const { texts, join, divide, tools } = setup();
    // Typed in the joined box and never divided: the working copies still hold the old bodies.
    const typed = join(texts).replace('조용함', '조용하고 침착함');
    const entry = clearedEntry(texts, null, typed);
    assert.equal(entry.raw, typed);
    // The emptied box divides into empty bodies, as the undo's first step needs.
    const emptied = divide('', texts.map(() => ''));
    assert.equal(emptied.ok, true);
    assert.deepEqual(emptied.texts, ['', '', '']);
    // Undone in the joined view with nothing typed since: the box shows the text as typed.
    const back = undoCleared(emptied.texts, entry, { ...tools, joined: true });
    assert.equal(back.raw, typed);
    assert.deepEqual(back.texts, texts);
    assert.notEqual(back.raw, join(back.texts), 'the typing still counts as unsaved against the working copies');
    // Undone from the per-item view: the typed text is divided into the items.
    assert.deepEqual(undoCleared(['', '', ''], entry, tools), { texts: ['검은 머리', '조용하고 침착함', '반말'], raw: null });
    // Typed since the clear: that item keeps the new text, the others take the typed joined text.
    assert.deepEqual(undoCleared(['', '', '존댓말'], entry, { ...tools, joined: true }),
        { texts: ['검은 머리', '조용하고 침착함', '존댓말'], raw: null });
});

test('a joined text that never divided comes back whole', () => {
    const { texts, join, tools } = setup();
    const stray = `머리말 없는 글\n\n${join(texts)}`;
    assert.equal(tools.divide(stray, texts).ok, false);
    const entry = clearedEntry(texts, null, stray);
    // Nothing typed since: the joined view reopens with it, whichever view the undo came from.
    assert.deepEqual(undoCleared(['', '', ''], entry, tools), { texts, raw: stray });
    // Typed since: both texts land in the box, neither is dropped.
    const both = undoCleared(['', '새 성격', ''], entry, tools);
    assert.deepEqual(both.texts, texts);
    assert.ok(both.raw.startsWith(stray) && both.raw.includes('새 성격'));
});

/* mgr2-1 */

test('a chat-scope rename still has work while name1 lags behind the list', () => {
    assert.equal(nameApplyUnchanged('Somyeong', '소명', 'Somyeong', true), false);
    assert.equal(nameApplyUnchanged('Somyeong', 'Somyeong', 'Somyeong', true), true);
    // The list scope never looks at name1.
    assert.equal(nameApplyUnchanged('Somyeong', '소명', 'Somyeong', false), true);
    assert.equal(nameApplyUnchanged('소명', '소명', 'Somyeong', false), false);
    assert.equal(nameApplyUnchanged('Somyeong', undefined, 'Somyeong', true), false);
});

/* mgr2-3 */

test('the avatar skip key is recognised by its file label, with or without a crop, in any case', () => {
    const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
    assert.equal(writtenNamesAny(writtenKey('uniform', null), ['uniform']), true);
    assert.equal(writtenNamesAny(writtenKey('uniform', crop), ['other', 'uniform']), true);
    assert.equal(writtenNamesAny(writtenKey('Uniform', crop), ['uniform']), true);
    // A longer label that merely starts the same is another file.
    assert.equal(writtenNamesAny(writtenKey('uniform2', crop), ['uniform']), false);
    assert.equal(writtenNamesAny('uniform', []), false);
    assert.equal(writtenNamesAny('uniform', ['']), false);
    assert.equal(writtenNamesAny(null, ['uniform']), false);
});

/* css-5 */

test('colour texts parse to channels and alpha', () => {
    assert.deepEqual(parseColor('rgba(255, 255, 255, 0.1)'), { r: 255, g: 255, b: 255, a: 0.1 });
    assert.deepEqual(parseColor('rgb(23 23 23 / 90%)'), { r: 23, g: 23, b: 23, a: 0.9 });
    assert.deepEqual(parseColor(' #e4e4e8 '), { r: 228, g: 228, b: 232, a: 1 });
    assert.deepEqual(parseColor('#fff8'), { r: 255, g: 255, b: 255, a: 136 / 255 });
    assert.deepEqual(parseColor('color(srgb 1 0 0 / 0.5)'), { r: 255, g: 0, b: 0, a: 0.5 });
    for (const bad of ['', 'red', 'var(--x)', 'rgb(1, 2)', 'oklch(0.5 0.1 20)', '#12345']) assert.equal(parseColor(bad), null);
});

test('a translucent light tint under light text gets a ground the text reads on', () => {
    const ink = 'rgb(220, 220, 210)';
    // At full alpha the tint is white: unreadable. Over black it is a dark grey.
    assert.equal(opaqueGround('rgba(255, 255, 255, 0.1)', ink), 'rgb(26, 26, 26)');
    // The mirror case: dark tint, dark text, composited over white.
    assert.equal(opaqueGround('rgba(0, 0, 0, 0.1)', 'rgb(20, 20, 20)'), 'rgb(230, 230, 230)');
    // A mix that still falls short gives way to the base.
    assert.equal(opaqueGround('rgba(255, 255, 255, 0.6)', ink), 'rgb(0, 0, 0)');
    for (const tint of ['rgba(255, 255, 255, 0.1)', 'rgba(255, 255, 255, 0.6)', 'rgba(128, 128, 128, 0.5)', 'rgba(255, 255, 255, 0)']) {
        const ground = opaqueGround(tint, ink);
        if (ground !== null) assert.ok(contrastOf(parseColor(ground), parseColor(ink)) >= 4.5, tint);
    }
});

test('themes that already read keep the stylesheet ground', () => {
    // Stock themes: a dark tint under light text, translucent or not.
    assert.equal(opaqueGround('rgba(23, 23, 23, 0.9)', 'rgb(220, 220, 210)'), null);
    assert.equal(opaqueGround('rgba(27, 27, 31, 0.7)', '#e4e4e8'), null);
    // Opaque, or unreadable input: left to style.css.
    assert.equal(opaqueGround('rgb(255, 255, 255)', 'rgb(250, 250, 250)'), null);
    assert.equal(opaqueGround('', 'rgb(0, 0, 0)'), null);
    assert.equal(opaqueGround('rgba(255, 255, 255, 0.1)', 'canvastext'), null);
});
