// The version tools both screens share (quickbar.js versionActions), run on a record with a screen
// that only keeps what it was told. SillyTavern's popup is a queue of answers.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { versionActions } from '../modules/quickbar.js';
import { peekUndo, clearUndo, applyUndo } from '../modules/manager-pure.js';
import { takeBackDelete } from '../modules/quickbar.js';
import { peekCombo, clearCombo } from '../modules/quickbar-pure.js';
import { compose, markComposed } from '../modules/compose.js';
import { STRINGS } from '../modules/strings.js';

const AVATAR = 'a.png';
let persona;
let answers;
let asked;
let saves;
let toasts;
let accepts;
let versions;
let descriptions;
// Each test starts well past the last one's toasts, or a repeat of one would be held back.
let clock = Date.now();
Date.now = () => clock;

beforeEach(() => {
    clock += 60000;
    persona = {
        headingFormat: 'none',
        sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
        variants: {
            s1: [{ id: 'a1', label: '기본', text: '검은 머리' }, { id: 'a2', label: '여름', text: '붉은 머리' }],
            s2: [{ id: 'b1', label: '기본', text: '조용함' }, { id: 'b2', label: '축제', text: '활발함' }],
        },
        activePicks: { s1: 'a1', s2: 'b1' },
        activeVersionId: 'v1',
        versions: [
            { id: 'v1', name: '평소', picks: { s1: 'a1', s2: 'b1' }, tags: [] },
            { id: 'v2', name: '여름', picks: { s1: 'a2', s2: 'b2' }, tags: [] },
        ],
        log: [],
        avatarWritten: null,
    };
    markComposed(persona, compose(persona).text);
    descriptions = { [AVATAR]: { description: compose(persona).text } };
    answers = [];
    asked = [];
    saves = [];
    toasts = [];
    accepts = true;
    clearUndo();
    clearCombo();
    let made = 0;
    globalThis.SillyTavern = {
        getContext: () => ({
            powerUserSettings: { personas: { [AVATAR]: 'A' }, persona_descriptions: descriptions },
            POPUP_TYPE: { CONFIRM: 1, INPUT: 2 },
            callGenericPopup: async message => { asked.push(message); return answers.shift(); },
            uuidv4: () => `made-${++made}`,
        }),
    };
    globalThis.toastr = Object.fromEntries(['info', 'success', 'warning', 'error'].map(kind => [kind, message => toasts.push(message)]));
    const state = () => ({ avatar: AVATAR, persona });
    versions = versionActions({
        guard: state,
        ask: async (question, act) => {
            const answer = await question(state());
            if (answer !== null && answer !== false) act(persona, answer, state());
        },
        // As both screens' commits: a save moves on from the last delete, a write from the kept picks.
        commit: (kind, detail) => {
            clearUndo(AVATAR);
            if (!accepts) return false;
            saves.push([kind, detail]);
            return true;
        },
        redraw() {},
    });
});

const names = () => persona.versions.map(version => version.name);

test('apply: the picks move, an unsaved combination is kept, and comes back', () => {
    persona.activePicks = { s1: 'a1', s2: 'b2' };
    assert.equal(versions.apply('v2'), true);
    assert.deepEqual(persona.activePicks, { s1: 'a2', s2: 'b2' });
    assert.equal(persona.activeVersionId, 'v2');
    assert.deepEqual(peekCombo(AVATAR)?.picks, { s1: 'a1', s2: 'b2' });
    versions.restorePrevious();
    assert.deepEqual(persona.activePicks, { s1: 'a1', s2: 'b2' });
    assert.equal(peekCombo(AVATAR), null);
    assert.deepEqual(saves.map(([kind]) => kind), ['version-apply', 'version-apply']);
    assert.equal(toasts.at(-1), STRINGS.common.restoreDone);
});

test('apply: the applied version again writes nothing, unless SillyTavern\'s text was edited since', () => {
    assert.equal(versions.apply('v1'), false);
    assert.equal(saves.length, 0);
    descriptions[AVATAR].description = '직접 고친 글';
    assert.equal(versions.apply('v1'), true);
    assert.deepEqual(saves, [['version-apply', '평소']]);
});

test('apply: a version naming a deleted choice is refused, and a refused save changes nothing', () => {
    persona.variants.s1.pop();
    assert.equal(versions.apply('v2'), false);
    assert.deepEqual(toasts, [STRINGS.common.versionNotApplicable]);
    assert.deepEqual(persona.activePicks, { s1: 'a1', s2: 'b1' });
    persona.versions.push({ id: 'v3', name: '축제', picks: { s1: 'a1', s2: 'b2' }, tags: [] });
    accepts = false;
    assert.equal(versions.apply('v3'), false);
    assert.deepEqual(persona.activePicks, { s1: 'a1', s2: 'b1' });
    assert.equal(persona.activeVersionId, 'v1');
});

test('add and rename ask for the name and save what was answered', async () => {
    answers = ['겨울', '한겨울'];
    await versions.add();
    assert.deepEqual(names(), ['평소', '여름', '겨울']);
    const added = persona.versions[2];
    assert.equal(persona.activeVersionId, added.id);
    await versions.rename(added.id);
    assert.equal(added.name, '한겨울');
    assert.deepEqual(saves, [['version-create', '겨울'], ['version-rename', '한겨울']]);
    // Answered with nothing: nothing is saved.
    answers = [null];
    await versions.rename(added.id);
    assert.equal(saves.length, 2);
});

test('overwrite: done without a question, and taken back whole until the next save', () => {
    persona.activePicks = { s1: 'a2', s2: 'b1' };
    const before = JSON.stringify(persona);
    versions.overwrite('v1');
    assert.deepEqual(asked, []);
    assert.deepEqual(persona.versions[0].picks, { s1: 'a2', s2: 'b1' });
    assert.deepEqual(saves, [['version-overwrite', '평소']]);
    assert.deepEqual([peekUndo(AVATAR, persona).kind, peekUndo(AVATAR, persona).label], ['overwrite', STRINGS.manager.undoLabels.version('평소')]);
    // Taken back: the version as it was, the combination in use untouched, the description not written.
    const written = [];
    takeBackDelete(AVATAR, persona, (kind, detail, options) => { written.push([kind, detail, options]); return true; });
    assert.equal(JSON.stringify(persona), before);
    assert.deepEqual(written, [['undo-overwrite', STRINGS.manager.undoLabels.version('평소'), { write: false }]]);
    assert.equal(toasts.at(-1), STRINGS.manager.overwriteBackDone);
    // Anything else saved since: refused, and nothing changes.
    versions.overwrite('v1');
    persona.sections[0].name = '머리';
    takeBackDelete(AVATAR, persona, () => assert.fail('nothing to write'));
    assert.deepEqual(persona.versions[0].picks, { s1: 'a2', s2: 'b1' });
    assert.equal(toasts.at(-1), STRINGS.manager.overwriteBackStale);
    // A refused save leaves no way back, and a version gone meanwhile is said.
    clearUndo();
    accepts = false;
    versions.overwrite('v1');
    assert.equal(peekUndo(AVATAR), null);
    versions.overwrite('gone');
    assert.equal(toasts.at(-1), STRINGS.manager.versionGone);
});

test('duplicate and move: the copy follows its original, and a step past the end saves nothing', () => {
    const copy = versions.duplicate('v1');
    assert.deepEqual(names(), ['평소', STRINGS.common.copySuffix('평소'), '여름']);
    assert.notEqual(copy.picks, persona.versions[0].picks);
    versions.move('v2', -1);
    assert.deepEqual(names(), ['평소', '여름', STRINGS.common.copySuffix('평소')]);
    versions.move('v1', -1);
    assert.deepEqual(saves.map(([kind]) => kind), ['version-duplicate', 'version-move']);
    assert.equal(versions.duplicate('gone'), null);
    assert.equal(toasts.at(-1), STRINGS.manager.versionGone);
});

test('remove: the undo is offered only after an accepted save, and brings the version back', async () => {
    answers = [true, true];
    accepts = false;
    await versions.remove('v2');
    assert.equal(peekUndo(AVATAR), null);
    persona.versions.push({ id: 'v2', name: '여름', picks: { s1: 'a2', s2: 'b2' }, tags: [] });
    accepts = true;
    await versions.remove('v2');
    assert.deepEqual(names(), ['평소']);
    assert.deepEqual(saves, [['version-delete', '여름']]);
    const entry = peekUndo(AVATAR, persona);
    assert.equal(entry?.label, STRINGS.manager.undoLabels.version('여름'));
    assert.equal(applyUndo(entry, persona), true);
    assert.deepEqual(names(), ['평소', '여름']);
});

test('a version gone while its question was up is said so, and nothing is saved', async () => {
    answers = ['새 이름', true, true];
    const drop = () => { persona.versions = persona.versions.filter(version => version.id !== 'v2'); };
    for (const run of [() => versions.rename('v2'), () => versions.overwrite('v2'), () => versions.remove('v2')]) {
        const pending = run();
        drop();
        await pending;
    }
    assert.equal(saves.length, 0);
    assert.ok(toasts.includes(STRINGS.manager.versionGone));
});
