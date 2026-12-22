// One persona as a file, and the gate both imports share. The buttons are driven in
// test/browser/smoke.mjs (release060Manager).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseImportedRoot, serializePersona, parsePersonaFile, importPersonaOnto, copyPersonaOnto,
    armUndo, peekUndo, applyUndo, undoShape,
} from '../modules/manager-pure.js';
import { compose } from '../modules/compose.js';
import { SCHEMA_VERSION, migrate } from '../modules/store.js';

let n = 0;
const uuid = () => `id-${++n}`;
const record = (text = '검은 머리') => ({
    sections: [{ id: 's1', name: '외모' }],
    variants: { s1: [{ id: 'a1', label: '기본', text, updatedAt: 1 }, { id: 'a2', label: '둘', text: '금발', updatedAt: 1 }] },
    activePicks: { s1: 'a1' }, activeVersionId: 'v1', defaultVersionId: 'v1',
    versions: [{ id: 'v1', name: '평소', picks: { s1: 'a1' }, tags: [], characters: ['char.png'], assetSelection: null, avatarAsset: 'smile', avatarCrop: { x: 0, y: 0, width: 1, height: 1 } }],
    history: { a1: [{ at: 1, text: '옛 본문' }] }, log: [{ at: 1, kind: 'pick', detail: 'x' }],
    headingFormat: 'markdown', assetFolderKey: 'persona_a', avatarBackup: { label: 'pm-backup-1' }, names: { en: 'Alice' }, tags: ['t'],
});
const rootOf = personas => migrate({ schemaVersion: SCHEMA_VERSION, personas });

test('the settings import refuses a JSON file that holds no personas instead of emptying everything', () => {
    // A character card, a chat export, SillyTavern's own settings.json, a trimmed file.
    for (const wrong of [{}, { name: 'Seraphina', spec: 'chara_card_v2', data: {} }, { settings: { showToasts: true } }, { power_user: {} }]) {
        const { ok, message } = parseImportedRoot(JSON.stringify(wrong));
        assert.equal(ok, false, JSON.stringify(wrong));
        assert.ok(message);
    }
    assert.equal(parseImportedRoot('{"personas":{}}').ok, true, 'a real export with no persona managed yet');
});

test('the settings import refuses a single persona file, which would replace every persona with none', () => {
    assert.equal(parseImportedRoot(serializePersona(record(), 'a.png', 'Alice')).ok, false);
});

test('a persona file holds the composition and leaves out history, log and what is on the server', () => {
    const source = record();
    const file = JSON.parse(serializePersona(source, 'a.png', 'Alice'));
    assert.equal(file.name, 'Alice');
    assert.equal(file.avatar, 'a.png');
    for (const key of ['history', 'log', 'assetFolderKey', 'avatarBackup', 'composedSig', 'avatarCycle', 'avatarWritten']) {
        assert.ok(!Object.hasOwn(file.persona, key), key);
    }
    assert.deepEqual(source, record(), 'the record itself is untouched');
});

test('onto another persona: new ids, no pictures bound, its own names, folder and backup kept', () => {
    const root = rootOf({ 'b.png': { ...record('Bob'), assetFolderKey: 'persona_b', avatarBackup: { label: 'b' }, names: { en: 'Bob' }, log: [{ at: 2, kind: 'pick', detail: 'old' }] } });
    const read = parsePersonaFile(serializePersona(record(), 'a.png', 'Alice'), 'b.png');
    assert.equal(read.ok, true);
    assert.equal(read.own, false);
    const copy = importPersonaOnto(root, 'b.png', read, uuid, 9, 'Alice');
    assert.equal(root.personas['b.png'], copy);
    assert.equal(compose(copy).text, '## 외모\n검은 머리');
    assert.notEqual(copy.sections[0].id, 's1');
    assert.equal(copy.versions[0].avatarAsset, null);
    assert.ok(!copy.versions[0].avatarCrop);
    assert.equal(copy.defaultVersionId, copy.versions[0].id);
    assert.deepEqual([copy.assetFolderKey, copy.avatarBackup, copy.names], ['persona_b', { label: 'b' }, { en: 'Bob' }]);
    assert.deepEqual(copy.log.map(entry => entry.kind), ['pick', 'persona-import'], 'the persona\'s own log goes on');
});

test('back onto the persona it was exported from: ids and bound pictures as they were', () => {
    const root = rootOf({ 'a.png': record('고친 본문') });
    const copy = importPersonaOnto(root, 'a.png', parsePersonaFile(serializePersona(record(), 'a.png', 'Alice'), 'a.png'), uuid, 9, 'Alice');
    assert.equal(copy.sections[0].id, 's1');
    assert.equal(copy.versions[0].avatarAsset, 'smile');
    assert.equal(copy.assetFolderKey, 'persona_a');
    assert.equal(compose(copy).text, '## 외모\n검은 머리');
});

test('a full settings export gives back this one persona, its history included', () => {
    const backup = JSON.stringify({ schemaVersion: SCHEMA_VERSION, personas: { 'a.png': record(), 'b.png': record('Bob') }, settings: {} });
    const read = parsePersonaFile(backup, 'a.png');
    assert.equal(read.ok && read.own, true);
    const root = rootOf({ 'a.png': record('고친 본문'), 'b.png': record('그대로') });
    const copy = importPersonaOnto(root, 'a.png', read, uuid, 9, '');
    assert.equal(copy.history.a1.length, 1);
    assert.equal(compose(root.personas['b.png']).text, '## 외모\n그대로', 'nobody else changes');
    assert.equal(parsePersonaFile(backup, 'c.png').ok, false, 'a backup without this persona');
});

test('which picture the avatar file holds is never taken from a file, nor are message avatars onto a record', () => {
    const written = { ...record(), avatarWritten: 'smile', avatarCycle: { mode: 'random', files: ['smile'] } };
    const read = () => parsePersonaFile(JSON.stringify({ schemaVersion: SCHEMA_VERSION, personas: { 'a.png': written }, settings: {} }), 'a.png');
    const fresh = importPersonaOnto(rootOf({}), 'a.png', read(), uuid, 9, '');
    assert.equal(fresh.avatarWritten, null);
    assert.deepEqual(fresh.avatarCycle, written.avatarCycle, 'a persona without a record gets its own back');
    const over = importPersonaOnto(rootOf({ 'a.png': record() }), 'a.png', read(), uuid, 9, '');
    assert.equal(over.avatarWritten, null);
    assert.equal(over.avatarCycle, undefined);
});

test('the persona every SillyTavern has is known by its items, not by its file name', () => {
    const file = serializePersona(record(), 'user-default.png', 'User');
    const own = live => parsePersonaFile(file, 'user-default.png', live).own;
    assert.equal(own(record('고친 본문')), true);
    assert.equal(own({ sections: [{ id: 'other' }] }), false);
    assert.equal(own(null), false);
});

test('a file that is neither, is newer, or has no item is refused with a message', () => {
    const good = JSON.parse(serializePersona(record(), 'a.png', 'Alice'));
    for (const bad of ['nope', '[]', '{}', JSON.stringify({ name: 'x' }), JSON.stringify({ ...good, persona: 'x' }),
        JSON.stringify({ ...good, persona: { sections: [] } }), JSON.stringify({ ...good, schemaVersion: SCHEMA_VERSION + 1 })]) {
        const { ok, message } = parsePersonaFile(bad, 'a.png');
        assert.equal(ok, false, bad.slice(0, 40));
        assert.ok(message);
    }
});

test('the undo brings the replaced record back with its history, and the log keeps both lines', () => {
    for (const replace of [
        root => importPersonaOnto(root, 'a.png', parsePersonaFile(serializePersona(record('새 글'), 'z.png', 'Z'), 'a.png'), uuid, 9, 'Z'),
        root => copyPersonaOnto(root, 'src.png', 'a.png', uuid, 9, 'Z에서 복사'),
    ]) {
        const root = rootOf({ 'a.png': record('원래'), 'src.png': record('새 글') });
        const before = JSON.stringify(root.personas['a.png']);
        const copy = replace(root);
        assert.equal(compose(copy).text, '## 외모\n새 글');
        armUndo('a.png', '', before, undoShape(copy), 'replace');
        assert.equal(applyUndo(peekUndo('a.png', copy), copy), true);
        assert.equal(compose(copy).text, '## 외모\n원래');
        assert.equal(copy.history.a1.length, 1);
        assert.equal(copy.log.length, 2);
    }
});
