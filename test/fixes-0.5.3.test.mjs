// What the 0.5.3 review fixed and added in the data layer; the screens' half is in test/browser/smoke.mjs (release053).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOf, rankOf, matchRanges, textContains } from '../modules/search-pure.js';
import { splitDescription } from '../modules/classify.js';
import { compose, planAbsorb } from '../modules/compose.js';
import { migrate, pruneUnlisted, unlistedCount } from '../modules/store.js';
import { keptChatCombo, keepChatCombo, defaultVersion, namedAmong, registerChoiceCommand } from '../modules/version-link.js';
import { dropVersionFrom, duplicatePersona } from '../modules/manager-pure.js';
import { comboIsOn, comboIsVersion, comboApplicable, modifiedVersion } from '../modules/quickbar-pure.js';
import { KEEP_DESCRIPTION_KINDS } from '../modules/state.js';

test('a syllable still composing finds what it will become, and syllables mixed with initials match place by place', () => {
    // 가 then ㄴ shows 간 until the next vowel makes it 가나.
    assert.ok(scoreOf('가나다', '간') > 0);
    assert.deepEqual(matchRanges('가나다', '간'), [[0, 1]]);
    // A syllable still taking its final: 추 on its way to 출, 가 to 간.
    assert.ok(scoreOf('외출', '외추') > 0);
    assert.ok(scoreOf('간식', '가') > 0);
    // A cluster gives its second half, a double final moves whole.
    assert.ok(scoreOf('달걀', '닭') > 0);
    assert.ok(scoreOf('가까이', '갂') > 0);
    // An exact match still ranks first.
    assert.ok(rankOf('간식', '간') > rankOf('가나다', '간'));
    // 김ㅊ: 김 as itself, ㅊ as an initial; 고추 matches only by initials.
    assert.ok(rankOf('김철수', '김ㅊ') > rankOf('고추', '김ㅊ'));
    assert.equal(scoreOf('고추', '홍'), 0);
    // Bodies use the same rule.
    assert.equal(textContains('검은 머리에 안경', '멀'), true);
    assert.equal(textContains('검은 머리에 안경', '머랴'), false);
});

test('a fact naming no item, after an inline title, stays out of that item', () => {
    const names = ['기본 정보', '외모', '배경', '성격'];
    const text = '이름: 김민수\n나이: 27\n성격: 내성적이고 조용함\n키: 180cm\n외모: 검은 머리\n직업: 대학원생';
    const split = splitDescription(text, names);
    const body = title => split.parts.find(part => part.title === title)?.body;
    assert.equal(body('성격'), '내성적이고 조용함');
    assert.equal(body('외모'), '검은 머리');
    assert.match(split.preamble, /키: 180cm/);
    assert.match(split.preamble, /직업: 대학원생/);
    // A line that carries the value on (no colon of its own) stays with it.
    const carried = splitDescription('외모: 검은 머리\n안경을 씀\n성격: 조용함', names);
    assert.equal(carried.parts.find(part => part.title === '외모').body, '검은 머리\n안경을 씀');
});

test('an untitled item below a filled one prints its title, and edits in the box are divided', () => {
    const p = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '외모' }, { id: 'w', name: '전문', untitled: true }],
        variants: { a: [{ id: 'a1', text: '키 큼' }], w: [{ id: 'w1', text: '이름: 민수' }] },
        activePicks: { a: 'a1', w: 'w1' },
    };
    const text = compose(p).text;
    assert.equal(text, '## 외모\n키 큼\n\n## 전문\n이름: 민수');
    assert.equal(planAbsorb(p, text.replace('키 큼', '키 작음')).ok, true);
    // First, or under empty items only, it stays bare.
    p.variants.a[0].text = '';
    assert.equal(compose(p).text, '이름: 민수');
    p.sections.reverse();
    p.variants.a[0].text = '키 큼';
    assert.equal(compose(p).text, '이름: 민수\n\n## 외모\n키 큼');
});

test('every read repairs items, choices and snapshots a hand edit broke', () => {
    const root = migrate({
        schemaVersion: 3,
        personas: {
            a: {
                sections: [null, { id: 's1', name: '외모' }, { name: 'no id' }],
                variants: { s1: [null, { id: 'v1', text: 5 }], s2: 'broken' },
                history: { v1: [null, { at: 1, text: 'old' }], v2: 'broken' },
                versions: [{ id: 'x', picks: 'broken' }],
                log: [null, { kind: 'pick' }],
            },
        },
    });
    const p = root.personas.a;
    assert.deepEqual(p.sections.map(section => section.id), ['s1']);
    assert.deepEqual(p.variants.s1, [{ id: 'v1', text: '5' }]);
    assert.deepEqual(p.variants.s2, []);
    assert.deepEqual(p.history, { v1: [{ at: 1, text: 'old' }] });
    assert.deepEqual(p.versions[0].picks, {});
    assert.equal(p.log.length, 1);
    // Sound data is left as the same objects.
    const sections = p.sections;
    migrate(root);
    assert.equal(p.sections, sections);
});

test('a chat keeps one combination per persona, and only a change is written', () => {
    const meta = {};
    assert.equal(keptChatCombo(meta, 'a.png'), null);
    assert.equal(keepChatCombo(meta, 'a.png', { picks: { s1: 'v1' }, versionId: 'x' }), true);
    assert.deepEqual(keptChatCombo(meta, 'a.png'), { picks: { s1: 'v1' }, versionId: 'x' });
    assert.equal(keepChatCombo(meta, 'a.png', { picks: { s1: 'v1' }, versionId: 'x' }), false);
    assert.equal(keepChatCombo(meta, 'a.png', { picks: { s1: 'v2' }, versionId: null }), true);
    assert.deepEqual(keptChatCombo(meta, 'a.png'), { picks: { s1: 'v2' }, versionId: null });
    // Beside the chat's kept picture, not over it.
    meta['persona-manager'].avatarCycle = { 'a.png': 'pic' };
    keepChatCombo(meta, 'b.png', { picks: {}, versionId: null });
    assert.equal(meta['persona-manager'].avatarCycle['a.png'], 'pic');
    assert.equal(keptChatCombo({ 'persona-manager': { combo: { 'a.png': 'broken' } } }, 'a.png'), null);
    assert.equal(keepChatCombo(null, 'a.png', { picks: {} }), false);
});

test('a kept combination is on, is its version, or can go back', () => {
    const persona = {
        sections: [{ id: 's1' }, { id: 's2' }],
        variants: { s1: [{ id: 'a' }, { id: 'b' }], s2: [{ id: 'c' }] },
        versions: [{ id: 'v', name: '교복', picks: { s1: 'a', s2: 'c' } }],
        activeVersionId: 'v', activePicks: { s1: 'a', s2: 'c' },
    };
    assert.equal(comboIsOn(persona, { picks: { s1: 'a', s2: 'c' }, versionId: 'v' }), true);
    assert.equal(comboIsOn(persona, { picks: { s1: 'b', s2: 'c' }, versionId: 'v' }), false);
    assert.equal(comboIsVersion(persona, { picks: { s1: 'a', s2: 'c' }, versionId: 'v' }), true);
    assert.equal(comboIsVersion(persona, { picks: { s1: 'b', s2: 'c' }, versionId: 'v' }), false);
    assert.equal(comboApplicable(persona, { picks: { s1: 'b', s2: 'c' } }), true);
    assert.equal(comboApplicable(persona, { picks: { s1: 'gone', s2: 'c' } }), false);
    assert.equal(comboApplicable(persona, { picks: { other: 'a' } }), false);
    // The version on, moved off: offered for saving.
    assert.equal(modifiedVersion(persona), null);
    persona.activePicks = { s1: 'b', s2: 'c' };
    assert.equal(modifiedVersion(persona)?.name, '교복');
});

test('a default version is read through its id, goes with its version, and follows a persona copy', () => {
    const persona = { versions: [{ id: 'v1', picks: {} }, { id: 'v2', picks: {} }], defaultVersionId: 'v2' };
    assert.equal(defaultVersion(persona)?.id, 'v2');
    assert.equal(defaultVersion({ versions: [], defaultVersionId: 'v2' }), null);
    const copy = duplicatePersona({ ...persona, sections: [], variants: {} }, (() => { let n = 0; return () => `n${++n}`; })());
    assert.equal(copy.defaultVersionId, copy.versions[1].id);
    dropVersionFrom(persona, 'v2');
    assert.equal('defaultVersionId' in persona, false);
    assert.equal(KEEP_DESCRIPTION_KINDS.has('version-default'), true);
});

test('records of personas SillyTavern no longer lists go, with their places; never on an empty list', () => {
    const root = {
        personas: { 'a.png': {}, 'gone.png': {} },
        lastUsed: { 'a.png': 1, 'gone.png': 2 },
        labels: [{ id: 'g', members: ['a.png', 'gone.png'] }],
    };
    assert.equal(unlistedCount(root, {}), 0);
    assert.deepEqual(pruneUnlisted(root, {}), []);
    assert.deepEqual(pruneUnlisted(root, undefined), []);
    assert.equal(unlistedCount(root, { 'a.png': 'A' }), 1);
    assert.deepEqual(pruneUnlisted(root, { 'a.png': 'A' }), ['gone.png']);
    assert.deepEqual(Object.keys(root.personas), ['a.png']);
    assert.deepEqual(root.lastUsed, { 'a.png': 1 });
    assert.deepEqual(root.labels[0].members, ['a.png']);
});

test('/pm-choice names an item and a choice as /pm-version names a version', () => {
    const list = [{ name: '외모' }, { name: 'Mood' }, { name: 'mood ' }];
    assert.equal(namedAmong(list, ' 외모 ', entry => entry.name)?.name, '외모');
    assert.equal(namedAmong(list, 'Mood', entry => entry.name)?.name, 'Mood');
    // Two fit once case is ignored: neither is guessed.
    assert.equal(namedAmong(list, 'MOOD', entry => entry.name), null);
    assert.equal(namedAmong(list, '', entry => entry.name), null);
    const commands = {};
    const ctx = {
        SlashCommandParser: { commands, addCommandObject(command) { commands[command.name] = command; } },
        SlashCommand: { fromProps: props => props },
        SlashCommandArgument: { fromProps: props => props },
        SlashCommandNamedArgument: { fromProps: props => props },
    };
    const calls = [];
    assert.equal(registerChoiceCommand(ctx, { run: (item, choice) => { calls.push([item, choice]); return choice; }, items: () => [], choices: () => [] }), true);
    assert.equal(commands['pm-choice'].callback({ item: '외모' }, '둘'), '둘');
    assert.deepEqual(calls, [['외모', '둘']]);
    // A build without named arguments goes without the command.
    assert.equal(registerChoiceCommand({ ...ctx, SlashCommandNamedArgument: undefined }, { run() {}, items: () => [], choices: () => [] }), false);
});
