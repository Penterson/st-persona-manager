// WP4: the versions, history and assets tabs' pure pieces (which choice the history tab opens on,
// the short snapshot time) and the strings and wiring its new controls use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latestHistoryVariant, firstSnapshotIndex, shortTime } from '../modules/manager-pure.js';
import { STRINGS } from '../modules/strings.js';

const persona = history => ({
    sections: [{ id: 's1', name: '외형' }, { id: 's2', name: '성격' }],
    variants: {
        s1: [{ id: 'a', label: '기본', text: '' }, { id: 'b', label: '겨울', text: '' }],
        s2: [{ id: 'c', label: '기본', text: '' }],
    },
    activePicks: { s1: 'a', s2: 'c' },
    history,
});

test('latestHistoryVariant: null without history', () => {
    assert.equal(latestHistoryVariant(persona({})), null);
    assert.equal(latestHistoryVariant(persona(undefined)), null);
    assert.equal(latestHistoryVariant(persona({ a: [] })), null);
    assert.equal(latestHistoryVariant(null), null);
});

test('latestHistoryVariant: the choice whose newest snapshot is the most recent', () => {
    const p = persona({
        a: [{ at: 100, text: 'x' }, { at: 300, text: 'y' }],
        c: [{ at: 200, text: 'z' }, { at: 250, text: 'w' }],
    });
    assert.equal(latestHistoryVariant(p), 'a');
    p.history.c.push({ at: 400, text: 'v' });
    assert.equal(latestHistoryVariant(p), 'c');
});

test('latestHistoryVariant: the history of a deleted choice is not counted', () => {
    const p = persona({
        gone: [{ at: 900, text: 'x' }],
        b: [{ at: 100, text: 'y' }],
    });
    assert.equal(latestHistoryVariant(p), 'b');
    assert.equal(latestHistoryVariant(persona({ gone: [{ at: 900, text: 'x' }] })), null);
});

test('firstSnapshotIndex: the storage index of the newest snapshot, null without one', () => {
    const p = persona({ a: [{ at: 100, text: 'x' }, { at: 300, text: 'y' }, { at: 500, text: 'z' }] });
    assert.equal(firstSnapshotIndex(p, 'a'), 2);
    assert.equal(firstSnapshotIndex(p, 'b'), null);
    assert.equal(firstSnapshotIndex(p, 'gone'), null);
});

test('shortTime: month, day, hour and minute within the same year, no seconds', () => {
    const now = new Date(2026, 11, 12, 9, 0, 0).getTime();
    assert.equal(shortTime(new Date(2026, 11, 7, 1, 36, 59).getTime(), now), '12-07 01:36');
    assert.equal(shortTime(new Date(2026, 0, 3, 23, 5, 0).getTime(), now), '01-03 23:05');
});

test('shortTime: another year puts the year in front', () => {
    const now = new Date(2026, 0, 2, 9, 0, 0).getTime();
    assert.equal(shortTime(new Date(2025, 11, 7, 1, 36, 0).getTime(), now), '2025-12-07 01:36');
});

test('shortTime: no time or an unreadable one is empty', () => {
    const now = Date.now();
    assert.equal(shortTime(0, now), '');
    assert.equal(shortTime(NaN, now), '');
    assert.equal(shortTime(undefined, now), '');
    assert.equal(shortTime('어제', now), '');
    assert.equal(shortTime(8.64e15 + 1, now), '');
});

test('strings: the versions tab says which version is applied and what a tap did', () => {
    assert.equal(STRINGS.manager.appliedVersion('버전 1 (수정됨)'), '적용 버전: 버전 1 (수정됨)');
    assert.equal(STRINGS.manager.versionApplied('겨울'), '버전 "겨울" 적용 완료');
    assert.equal(STRINGS.manager.reviseOpen, '일부 수정 후 새 버전 저장');
    assert.ok(STRINGS.manager.reviseOpenNote.endsWith('저장'));
});

test('strings: history and asset shortcuts', () => {
    assert.equal(STRINGS.manager.historyOpen(3), '이력 (3)');
    assert.equal(STRINGS.manager.assetTagNote('<img src="a">'), '태그: <img src="a">');
    for (const key of ['copyOldBody', 'restoreDone', 'copyTag', 'divergeReverted', 'divergeAbsorbed']) {
        assert.equal(typeof STRINGS.manager[key], 'string', key);
    }
});

test('strings: in-use marks, with the banner on a noun the wording rules accept', () => {
    assert.equal(STRINGS.manager.inUse, '사용 중');
    assert.ok(STRINGS.manager.editOnly('소명').includes('사용 중: 소명'));
    assert.ok(STRINGS.manager.notInUseBanner.endsWith('불일치'));
    assert.equal(STRINGS.manager.pickerDeleteToggle, '여러 개 삭제');
    // The manager's banner now names SillyTavern, as the quick panel's does.
    assert.ok(STRINGS.manager.divergedBanner.startsWith('SillyTavern에서'));
});

const manager = readFileSync(new URL('../modules/manager.js', import.meta.url), 'utf8');
const bodyOf = name => {
    const start = manager.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
    assert.ok(start >= 0, `${name} not found`);
    const end = manager.indexOf('\n}', start);
    return manager.slice(start, end);
};

test('manager.js: commit passes outside and force on, and clears the kept combination', () => {
    const body = bodyOf('commit');
    assert.match(body, /\{ write, outside, force \}/);
    assert.match(body, /outside,/);
    assert.match(body, /force: force \?\? kind === 'version-apply'/);
    assert.match(body, /kind !== 'version-apply' && writes\) clearCombo\(avatar\)/);
});

test('manager.js: a version apply keeps an unsaved combination and says it was applied', () => {
    const body = bodyOf('applyVersion');
    assert.match(body, /selectionSaved\(after\.persona\)/);
    assert.match(body, /rememberCombo\(startAvatar, before\)/);
    assert.match(body, /clearCombo\(startAvatar\)/);
    assert.match(body, /STRINGS\.manager\.versionApplied/);
});

test('manager.js: absorbing an outside edit asks about working copies before it overwrites', () => {
    const body = bodyOf('absorbOutsideTarget');
    const asked = body.indexOf('confirmDropWorking');
    const guarded = body.indexOf('guardWrite');
    const written = body.indexOf('applyAbsorb(');
    assert.ok(asked >= 0 && asked < guarded && guarded < written);
    assert.match(body, /resetFullText\(\)/);
    assert.match(body, /outside: 'discard'/);
    assert.match(bodyOf('revertOutsideTarget'), /outside: 'keep', force: true/);
});

test('manager.js: the old locale time is gone and the save button leads the versions tab', () => {
    assert.equal(manager.includes('formatTime'), false);
    const tab = bodyOf('versionsTab');
    assert.ok(tab.indexOf('saveCurrentAsVersion') < tab.indexOf('reviseOpen'));
    assert.ok(tab.indexOf('reviseOpen') < tab.indexOf('fillVersionList'));
    // One save button: the copy under the list is gone.
    assert.equal(tab.split('saveCurrentAsVersion').length - 1, 1);
});

test('manager.js: the history tab picks its choice on entry, never in the draw', () => {
    assert.equal(bodyOf('historyTab').includes('enterHistory'), false);
    assert.equal(bodyOf('drawManager').includes('enterHistory'), false);
    assert.match(bodyOf('enterHistory'), /if \(historyVariant !== null\) return;/);
    assert.match(bodyOf('tabsRow'), /if \(key === 'history'\) enterHistory\(\)/);
});

test('style.css: the band is hidden on a phone and toasts start under the sticky rows', () => {
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    assert.match(css, /@media \(max-width: 480px\) \{\s*\.pm-manager-panel \.pm-band \{\s*display: none;/);
    assert.match(css, /#pm-manager-host #toast-container\[class\*="toast-top"\] \{\s*top: calc\(var\(--pm-sticky-h, 0px\) \+ 8px\);/);
});
