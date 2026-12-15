// WP5: the one-step delete undo (item, choice, version) and the settings drawer's button rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    armUndo, peekUndo, clearUndo, undoShape, applyUndo,
    removeSection, removeSections, deleteVariant, dropVersionFrom,
} from '../modules/manager-pure.js';
import { STRINGS } from '../modules/strings.js';

const source = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

function persona() {
    return {
        sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
        variants: {
            s1: [{ id: 'v1', label: '기본', text: '검은 머리' }, { id: 'v1b', label: '여름', text: '짧은 머리' }],
            s2: [{ id: 'v2', label: '기본', text: '조용함' }],
        },
        activePicks: { s1: 'v1b', s2: 'v2' },
        versions: [{ id: 'ver1', name: '버전 1', picks: { s1: 'v1', s2: 'v2' } }],
        activeVersionId: 'ver1',
        history: { v1: [{ at: 1, text: '갈색 머리' }], v2: [{ at: 2, text: '시끄러움' }] },
        log: [{ at: 1, kind: 'import', detail: '' }],
        composedSig: 'sig-before',
    };
}

// What a delete handler does around its change.
function deleted(record, change) {
    const before = JSON.stringify(record);
    change(record);
    return before;
}

test('undo slot: another persona reads null, a clear empties it, a new arm replaces the old one', () => {
    clearUndo();
    assert.equal(peekUndo('a.png'), null);
    armUndo('a.png', '항목 "외모"', '{}', '{}', 'item');
    assert.equal(peekUndo('a.png').label, '항목 "외모"');
    assert.equal(peekUndo('b.png'), null);
    // Another persona's clear leaves the slot alone.
    clearUndo('b.png');
    assert.equal(peekUndo('a.png').kind, 'item');
    armUndo('b.png', '버전 "버전 1"', '{}', '{}', 'version');
    assert.equal(peekUndo('a.png'), null);
    assert.equal(peekUndo('b.png').kind, 'version');
    clearUndo('b.png');
    assert.equal(peekUndo('b.png'), null);
    armUndo('a.png', 'x', '{}', '{}');
    clearUndo();
    assert.equal(peekUndo('a.png'), null);
});

test('applyUndo: a deleted item comes back with its choices, picks and history', () => {
    const record = persona();
    const before = deleted(record, p => removeSection(p, 's1', 10));
    assert.equal(record.sections.length, 1);
    assert.equal(record.history.v1, undefined);
    const entry = armUndo('a.png', STRINGS.manager.undoLabels.item('외모'), before, undoShape(record), 'item');
    const same = record;
    assert.equal(applyUndo(entry, record), true);
    // In place: the state cache holds this object.
    assert.equal(record, same);
    assert.deepEqual(record.sections.map(section => section.name), ['외모', '성격']);
    assert.equal(record.variants.s1.length, 2);
    assert.equal(record.activePicks.s1, 'v1b');
    assert.equal(record.history.v1.length, 1);
});

test('applyUndo: several items, a choice and a version come back too', () => {
    const many = persona();
    const beforeMany = deleted(many, p => removeSections(p, ['s1', 's2'], () => 'new-id', 10));
    assert.equal(many.sections.length, 1);
    assert.equal(applyUndo(armUndo('a.png', '항목 2개', beforeMany, undoShape(many), 'item'), many), true);
    assert.deepEqual(many.sections.map(section => section.id), ['s1', 's2']);
    assert.equal(many.versions[0].picks.s1, 'v1');

    const choice = persona();
    const beforeChoice = deleted(choice, p => deleteVariant(p, 's1', 'v1b', 10));
    assert.equal(choice.activePicks.s1, 'v1');
    assert.equal(applyUndo(armUndo('a.png', '선택지 "여름"', beforeChoice, undoShape(choice), 'choice'), choice), true);
    assert.equal(choice.variants.s1[1].text, '짧은 머리');
    assert.equal(choice.activePicks.s1, 'v1b');

    const version = persona();
    const beforeVersion = deleted(version, p => dropVersionFrom(p, 'ver1'));
    assert.equal(version.activeVersionId, null);
    assert.equal(applyUndo(armUndo('a.png', '버전 "버전 1"', beforeVersion, undoShape(version), 'version'), version), true);
    assert.equal(version.versions[0].name, '버전 1');
    assert.equal(version.activeVersionId, 'ver1');
});

test('applyUndo: refused, changing nothing, once anything else changed the record', () => {
    const record = persona();
    const before = deleted(record, p => removeSection(p, 's1', 10));
    const entry = armUndo('a.png', '항목 "외모"', before, undoShape(record), 'item');
    record.variants.s2[0].text = '자동 반영된 글';
    assert.equal(applyUndo(entry, record), false);
    assert.equal(record.sections.length, 1);
    assert.equal(record.variants.s2[0].text, '자동 반영된 글');
    assert.equal(applyUndo(null, record), false);
    assert.equal(applyUndo(entry, null), false);
});

test('applyUndo: the log, the shuffle deck and the server facts neither block the undo nor go back', () => {
    const record = persona();
    const before = deleted(record, p => removeSection(p, 's1', 10));
    const entry = armUndo('a.png', '항목 "외모"', before, undoShape(record), 'item');
    // What happens behind every save's back: a sent message in shuffle mode, a log line, the
    // picture folder being claimed.
    record.avatarCycle = { mode: 'shuffle', deck: ['a', 'b'] };
    record.log.push({ at: 20, kind: 'asset-upload', detail: 'x.png' });
    record.assetFolderKey = 'alice';
    record.avatarBackup = { at: 5 };
    assert.equal(applyUndo(entry, record), true);
    assert.equal(record.sections.length, 2);
    assert.deepEqual(record.avatarCycle, { mode: 'shuffle', deck: ['a', 'b'] });
    assert.equal(record.assetFolderKey, 'alice');
    assert.deepEqual(record.avatarBackup, { at: 5 });
    // The delete's own line and the later one stay: the log says what happened.
    assert.deepEqual(record.log.map(line => line.kind), ['import', 'section-delete', 'asset-upload']);
});

test('applyUndo: the baseline of the last write is kept, so the undo is no outside edit', () => {
    const record = persona();
    const before = deleted(record, p => removeSection(p, 's1', 10));
    // The delete's save wrote the description.
    record.composedSig = 'sig-after';
    const entry = armUndo('a.png', '항목 "외모"', before, undoShape(record), 'item');
    assert.equal(applyUndo(entry, record), true);
    assert.equal(record.composedSig, 'sig-after');
});

test('strings: the five delete questions point at [삭제 취소] and stay within 60 characters', () => {
    const m = STRINGS.manager;
    const texts = [
        m.confirmDropItem('외모'), m.confirmDropItems(12), m.confirmDropAllItems(12),
        m.confirmDropChoice('여름'), m.confirmDropVersion('버전 1'),
    ];
    for (const text of texts) {
        assert.ok(text.endsWith('직후 [삭제 취소] 가능'), text);
        assert.equal(/불가/.test(text), false, text);
        assert.ok(text.length <= 60, `${text.length}: ${text}`);
    }
    assert.equal(m.undoBanner(m.undoLabels.item('외모')), '항목 "외모" 삭제 완료');
    assert.equal(m.undoLabels.items(3), '항목 3개');
    assert.equal(m.undoLabels.choice('여름'), '선택지 "여름"');
    assert.equal(m.undoLabels.version('버전 1'), '버전 "버전 1"');
    assert.equal(m.undoButton, '삭제 취소');
    assert.equal(m.logKinds['undo-delete'], '삭제 취소');
    assert.equal(STRINGS.quick.undoRow('버전 "버전 1"'), '삭제 취소: 버전 "버전 1"');
    // Deletes with no undo keep saying so.
    assert.ok(STRINGS.settings.confirmClearHistory.includes('복구 불가'));
});

test('manager.js: every save empties the slot and each delete arms it only after its commit', () => {
    const text = source('modules/manager.js');
    const commit = text.slice(text.indexOf('function commit('), text.indexOf('/* Writes: delete undo */'));
    assert.ok(commit.indexOf('clearUndo(avatar)') !== -1 && commit.indexOf('clearUndo(avatar)') < commit.indexOf('saveAndComposeFor('));
    for (const name of ['dropSection', 'dropSelectedSections', 'dropVariant', 'dropVersion']) {
        const start = text.indexOf(`function ${name}(`);
        const body = text.slice(start, text.indexOf('\n}', start));
        assert.ok(body.includes('undoMark(startAvatar'), `${name} takes no copy`);
        assert.ok(/commit\([^\n]*\)\) (armDeleteUndo|return)/.test(body), `${name} arms without an accepted commit`);
        assert.ok(body.includes('armDeleteUndo(mark, '), `${name} never arms`);
        assert.ok(body.indexOf('undoMark(') < body.search(/removeSections?\(|deleteVariant\(|dropVersionFrom\(/), `${name} copies after the change`);
    }
    // A switch of target or a close keeps the slot (the quick panel offers it too); an import drops it.
    const move = text.slice(text.indexOf('function moveTarget('), text.indexOf('function closeRows('));
    assert.equal(move.includes('clearUndo'), false);
    const invalidate = text.slice(text.indexOf('export function invalidateManagerCaches('), text.indexOf('export function mountManager('));
    assert.ok(invalidate.includes('clearUndo()'));
});

test('quickbar.js: the version delete arms the slot and the row sits above the restore row', () => {
    const text = source('modules/quickbar.js');
    const commit = text.slice(text.indexOf('function commit('), text.indexOf('export function reportCommit('));
    assert.ok(commit.includes('clearUndo(panelAvatar)'));
    const drop = text.slice(text.indexOf('function dropVersionFromPanel('), text.indexOf('function undoDeleteFromPanel('));
    assert.ok(/if \(commit\('version-delete', name\)\) armUndo\(/.test(drop));
    const group = text.slice(text.indexOf('function versionGroup('), text.indexOf('let versionToolsAt'));
    assert.ok(group.indexOf('peekUndo(s.avatar, s.persona)') !== -1 && group.indexOf('peekUndo(s.avatar, s.persona)') < group.indexOf('peekCombo(s.avatar)'));
});

test('settings drawer: three captioned rows, the deletes apart, [관리자 열기] first', () => {
    const text = source('modules/settings-ui.js');
    const build = text.slice(text.indexOf('function buildPanel('), text.indexOf('export function mountSettings('));
    assert.ok(build.indexOf('STRINGS.settings.openManager') < build.indexOf('sectionHead(sections.display)'));
    const backup = build.slice(build.indexOf('dataBackupCaption'), build.indexOf('dataDiagCaption'));
    const diag = build.slice(build.indexOf('dataDiagCaption'), build.indexOf('dataCleanCaption'));
    const clean = build.slice(build.indexOf('dataCleanCaption'));
    for (const key of ['exportSettings', 'appendImportControl', 'exportRegex', 'importHint', 'importAdvice']) assert.ok(backup.includes(key), key);
    assert.ok(diag.includes('refreshUsage'));
    for (const key of ['pruneEmpty', 'clearHistory', 'clearLogs', 'pm-manager-danger']) assert.ok(clean.includes(key), key);
    for (const key of ['pruneEmpty', 'clearHistory', 'clearLogs']) assert.equal(backup.includes(key) || diag.includes(key), false, key);
    assert.equal(STRINGS.settings.dataCleanCaption, '정리 (복구 불가)');
    assert.ok(/\.pm-settings-actions\.pm-manager-danger\s*\{[^}]*border-top: 1px solid currentColor/.test(source('style.css')));
});
