// The defects fixed in 0.4.9, each by its scenario.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { compose, composePicked, composeFrom, markComposed, hasDiverged, holdImportedAbsorb, planAbsorb, saysTheSame, splitFullText } from '../modules/compose.js';
import { setContextProvider, resetState, getRoot, refresh, autoAbsorbOutside, saveAndComposeFor } from '../modules/state.js';
import { planResplit, applyResplit, sameText } from '../modules/classify.js';
import { snapshot } from '../modules/history.js';
import { armUndo, peekUndo, applyUndo, clearUndo, undoShape, withKeptOutside, removeSection, parseImportedRoot } from '../modules/manager-pure.js';
import { applyPersonaName } from '../modules/quickbar.js';
import { applyBoundImage } from '../modules/assets.js';

const AVATAR = 'me.png';

function personaOf(items, format = 'markdown', template) {
    const persona = {
        headingFormat: format, ...(template ? { headingTemplate: template } : {}),
        sections: [], variants: {}, activePicks: {}, versions: [], history: {}, log: [], tags: [],
    };
    items.forEach(([name, text, extra], i) => {
        persona.sections.push({ id: `s${i}`, name, ...extra });
        persona.variants[`s${i}`] = [{ id: `v${i}`, label: '기본', text, updatedAt: 0 }];
        persona.activePicks[`s${i}`] = `v${i}`;
    });
    return persona;
}

const bodiesOf = persona => persona.sections.map(section => persona.variants[section.id].find(v => v.id === persona.activePicks[section.id])?.text);

// SillyTavern with one persona of ours; type() is an edit in its own persona box.
function world(persona, text = compose(persona).text) {
    resetState();
    markComposed(persona, text);
    const pu = { personas: { [AVATAR]: 'Me' }, persona_descriptions: { [AVATAR]: { description: text } }, persona_description: text };
    const ctx = {
        name1: 'Me', powerUserSettings: pu,
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { [AVATAR]: persona }, labels: [], settings: {} } },
        saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
    };
    setContextProvider(() => ctx);
    refresh();
    return {
        ctx,
        live: () => getRoot().personas[AVATAR],
        box: () => pu.persona_descriptions[AVATAR].description,
        type(next) {
            pu.persona_descriptions[AVATAR].description = next;
            pu.persona_description = next;
            refresh();
            return autoAbsorbOutside();
        },
    };
}

/* Dividing an edited description */

test('an item emptied in SillyTavern\'s box takes what is typed under its title next', () => {
    const cases = [
        ['markdown', undefined, name => `## ${name}`, () => ''],
        ['plain', undefined, name => `${name}:`, () => ''],
        ['own', { open: '<{name}>', close: '</{name}>' }, name => `<${name}>`, name => `\n</${name}>`],
    ];
    for (const [format, template, head, close] of cases) {
        for (const gone of [0, 1, 2]) {
            const texts = ['검은 머리', '다정함', '친구 둘'];
            const w = world(personaOf([['외모', texts[0]], ['성격', texts[1]], ['관계', texts[2]]], format, template));
            const text = bodies => ['외모', '성격', '관계'].map((name, i) => `${head(name)}\n${bodies[i]}${close(name)}`).join('\n\n');
            const emptied = texts.map((body, i) => (i === gone ? '' : body));
            assert.equal(w.type(text(emptied)).ok, true);
            assert.deepEqual(bodiesOf(w.live()), emptied, `${format} ${gone}: emptied`);
            const retyped = texts.map((body, i) => (i === gone ? '새 글' : body));
            assert.equal(w.type(text(retyped)).ok, true);
            assert.deepEqual(bodiesOf(w.live()), retyped, `${format} ${gone}: retyped`);
        }
    }
});

test('an edit beside an emptied item\'s title does not swallow the title', () => {
    const w = world(personaOf([['외모', '검은 머리'], ['성격', '다정함']]));
    w.type('## 외모\n\n\n## 성격\n다정함');
    w.type('## 외모\n\n\n## 성격\n아주 다정함');
    assert.deepEqual(bodiesOf(w.live()), ['', '아주 다정함']);
});

test('a save that has nothing to do with the text leaves a typed description as typed', () => {
    for (const [other, typed] of [['다정함', '## 외모\n\n\n## 성격\n다정함'], ['', '이름은 소명.\n\n## 외모\n검은 머리']]) {
        const w = world(personaOf([['외모', '검은 머리'], ['성격', other]]));
        assert.equal(w.type(typed).ok, true);
        w.live().tags.push('친구');
        saveAndComposeFor(AVATAR, { write: false });
        assert.equal(w.box(), typed);
        assert.ok(saysTheSame(w.live(), typed));
    }
});

test('a line typed above the only title joins that item without doubling the title', () => {
    const w = world(personaOf([['외모', '검은 머리'], ['성격', '']]));
    w.type('이름은 소명.\n\n## 외모\n검은 머리');
    assert.deepEqual(bodiesOf(w.live()), ['이름은 소명.\n\n검은 머리', '']);
});

test('the title of an empty item typed in the box fills that item', () => {
    const w = world(personaOf([['외모', '검은 머리'], ['성격', ''], ['관계', '']]));
    w.type('## 외모\n검은 머리\n\n## 관계\n친구 둘');
    assert.deepEqual(bodiesOf(w.live()), ['검은 머리', '', '친구 둘']);
    // The only filled item's whole block replaced by another item's.
    const one = world(personaOf([['외모', '검은 머리'], ['성격', '']]));
    one.type('## 성격\n다정함');
    assert.deepEqual(bodiesOf(one.live()), ['', '다정함']);
});

test('a whole-text item keeps its own title-like lines when an empty item is filled below it', () => {
    const whole = '소개 글.\n\n## 외모\n검은 머리\n\n## 성격\n다정함';
    const p = personaOf([['전문', whole, { untitled: true }], ['외모', ''], ['성격', ''], ['말투', '']]);
    assert.deepEqual(planAbsorb(p, `${whole}\n\n## 말투\n반말`).writes.filter(w => w.text !== whole), [{ sectionId: 's3', text: '반말' }]);
});

test('a title typed inside a body hands the lines under it to that empty item', () => {
    const p = personaOf([['외모', '검은 머리\n다정함\n느긋함'], ['성격', '']]);
    const blocks = p.sections.map((section, i) => ({ sectionId: section.id, sectionName: section.name, variantId: `v${i}`, text: p.variants[section.id][0].text }));
    assert.deepEqual(splitFullText(p, blocks, '## 외모\n검은 머리\n\n## 성격\n다정함\n느긋함', blocks.map(b => b.text)),
        { ok: true, texts: ['검은 머리', '다정함\n느긋함'] });
});

test('text typed after a closing line joins the item, and the closing line stays single', () => {
    const p = personaOf([['외모', '검은 머리'], ['성격', '다정함']], 'own', { open: '<{name}>', close: '</{name}>' });
    const typed = `${compose(p).text}\n\n고양이를 키움.`;
    assert.deepEqual(planAbsorb(p, typed).writes.map(w => w.text), ['검은 머리', '다정함\n\n고양이를 키움.']);
});

test('a body back as it was keeps its stored text, line ends included', () => {
    const p = personaOf([['외모', ' 검은 머리\r\n큰 키 \n'], ['성격', '다정함']]);
    const blocks = p.sections.map((section, i) => ({ sectionId: section.id, sectionName: section.name, variantId: `v${i}`, text: p.variants[section.id][0].text }));
    const texts = blocks.map(block => block.text);
    const shown = composeFrom(p, blocks, texts).replace(/\r\n/g, '\n').replace('다정함', '느긋함');
    assert.deepEqual(splitFullText(p, blocks, shown, texts).texts, [texts[0], '느긋함']);
});

test('a long run of spaces does not hold the division up', () => {
    const p = personaOf([['외모', `a${' '.repeat(40000)}b`], ['성격', '다정함']]);
    const began = performance.now();
    assert.equal(planAbsorb(p, `${compose(p).text}!`).ok, true);
    assert.equal(sameText(compose(p).text, `${compose(p).text}!`), false);
    assert.ok(performance.now() - began < 1000);
});

test('a text taken in can be taken in again, and keeps every line', () => {
    // [items, the texts of one typing session, the bodies it ends with]
    const sessions = [
        // Another item's section above the only title: no title line may go.
        ['markdown', [['외모', '은발'], ['성격', '']], ['## 성격\n조용함\n\n## 외모\n은발', '## 성격\n조용함!\n\n## 외모\n은발'],
            ['## 성격\n조용함!\n\n## 외모\n은발', '']],
        // Text without a title, then a title of another item under it.
        ['markdown', [['외모', ''], ['성격', '']], ['키 170', '키 170\n\n## 성격\n조용', '키 170\n\n## 성격\n조용함'],
            ['키 170\n\n## 성격\n조용함', '']],
        // A title that was only half of a line.
        ['plain', [['외모', '은발\n큰 키'], ['성격', ''], ['관계', '친구']],
            ['외모:\n은발\n성격:\n큰 키\n\n관계:\n친구', '외모:\n은발\n성격: 조용함\n큰 키\n\n관계:\n친구', '외모:\n은발\n성격: 조용함\n아주 큰 키\n\n관계:\n친구'],
            ['은발\n성격: 조용함\n아주 큰 키', '', '친구']],
        // Lines moved up into a body that holds a line like the title they came from.
        ['markdown', [['외모', '## 성격\n은발'], ['성격', '조용함\n낯가림\n다정함']], ['## 외모\n## 성격\n은발\n조용함\n낯가림\n\n## 성격\n다정함'],
            ['## 성격\n은발\n조용함\n낯가림', '다정함']],
        // An emptied item under a whole text that is not the first item, and beside a misplaced title.
        ['markdown', [['외모', ''], ['전문', '본문글', { untitled: true }], ['성격', '조용함'], ['말투', '반말']],
            ['본문글\n\n## 성격\n\n\n## 말투\n반말', '본문글\n\n## 성격\n활발함\n\n## 말투\n반말'], ['', '본문글', '활발함', '반말']],
        ['markdown', [['외모', '은발'], ['성격', '조용함'], ['말투', '반말'], ['관계', '']],
            ['## 외모\n은발\n\n## 성격\n\n\n## 말투\n반말', '## 외모\n은발\n## 관계\n\n## 성격\n활발함\n\n## 말투\n반말'],
            ['은발\n## 관계', '활발함', '반말', '']],
    ];
    for (const [format, items, texts, want] of sessions) {
        const w = world(personaOf(items, format));
        for (const text of texts) {
            assert.equal(w.type(text).ok, true, text);
            assert.ok(saysTheSame(w.live(), text), `again: ${text}`);
        }
        assert.deepEqual(bodiesOf(w.live()), want);
        saveAndComposeFor(AVATAR, { write: false });
        assert.equal(w.box(), texts.at(-1));
    }
});

/* History */

test('a body saved in the manager between two edits in the box stays in history', () => {
    const real = Date.now;
    let now = 1_800_000_000_000;
    Date.now = () => now;
    try {
        const w = world(personaOf([['외모', '처음 글']], 'none'));
        now += 3_600_000;
        w.type('상자에서 고친 글');
        now += 60_000;
        const p = w.live();
        snapshot(p, 'v0', p.variants.s0[0].text, now, getRoot().settings);
        p.variants.s0[0].text = '관리자에서 새로 쓴 글';
        saveAndComposeFor(AVATAR);
        now += 60_000;
        w.type('상자에서 또 고친 글');
        // What was typed in the box is kept as well: saved over in the manager, it stood nowhere (0.6.1).
        assert.deepEqual(p.history.v0.map(entry => entry.text), ['처음 글', '상자에서 고친 글', '관리자에서 새로 쓴 글']);
        // The run itself still merges.
        now += 60_000;
        w.type('상자에서 또 고친 글!');
        assert.equal(p.history.v0.length, 3);
    } finally { Date.now = real; }
});

/* Importing settings */

test('an import is held only where its bodies differ from SillyTavern\'s text', () => {
    // A body changed by hand in the file: the record still says it wrote the old text.
    const edited = personaOf([['외모', '검은 머리'], ['성격', '다정함']]);
    const was = compose(edited).text;
    markComposed(edited, was);
    edited.variants.s0[0].text = '은발';
    // Nothing differs but the record's note of what it wrote.
    const same = personaOf([['외모', '검은 머리']]);
    same.composedSig = 'elsewhere';
    const descriptions = { 'e.png': { description: was }, 's.png': { description: compose(same).text } };
    const root = { personas: { 'e.png': edited, 's.png': same } };
    assert.equal(holdImportedAbsorb(root, descriptions), 1);
    const ctx = { powerUserSettings: { persona_descriptions: descriptions } };
    assert.equal(typeof edited.absorbHoldSig, 'string');
    assert.equal(hasDiverged(ctx, 'e.png', edited), true);
    assert.equal(same.absorbHoldSig, undefined);
    assert.equal(hasDiverged(ctx, 's.png', same), false);
    // Two filled items without titles cannot be divided, but the same text is the same text.
    const bare = personaOf([['외모', '은발'], ['성격', '조용함']], 'none');
    assert.equal(holdImportedAbsorb({ personas: { 'b.png': bare } }, { 'b.png': { description: compose(bare).text } }), 0);
});

test('an imported change log keeps only what reads as a line', () => {
    const text = JSON.stringify({ schemaVersion: 3, settings: {}, labels: [], personas: { 'a.png': { ...personaOf([['외모', '은발']]), log: [null, { at: 1, kind: 'import', detail: '' }, 'x'] } } });
    assert.deepEqual(parseImportedRoot(text).root.personas['a.png'].log, [{ at: 1, kind: 'import', detail: '' }]);
});

/* Split by title */

test('a split by title leaves every saved version with the text it had', () => {
    const p = personaOf([['전문', '## 외모\n은색 머리\n\n## 성격\n차가움', { untitled: true }]], 'none');
    p.variants.s0.unshift({ id: 'old', label: '평소', text: '소개\n\n## 외모\n검은 머리', updatedAt: 0 });
    p.versions = [{ id: 'a', name: '평소', picks: { s0: 'old' } }, { id: 'b', name: '겨울', picks: { s0: 'v0' } }];
    const before = p.versions.map(version => composePicked(p, version.picks).text);
    let n = 0;
    applyResplit(p, planResplit(p), () => `i${++n}`, 1, 'markdown', () => {});
    assert.equal(compose(p).text, '## 외모\n은색 머리\n\n## 성격\n차가움');
    assert.ok(p.versions.every((version, i) => sameText(composePicked(p, version.picks).text, before[i])));
});

/* Taking a delete back */

test('a delete can be taken back while an outside edit waits, and the edit\'s copy stays', () => {
    clearUndo();
    const p = personaOf([['외모', '검은 머리'], ['성격', '다정함']]);
    const before = JSON.stringify(p);
    removeSection(p, 's0', 1);
    // What the save does with the waiting edit (state.js keepOutsideText).
    p.variants.s1.push({ id: 'kept', label: '외부 수정', text: 'SillyTavern에서 고친 글', updatedAt: 1 });
    armUndo(AVATAR, '항목', withKeptOutside(before, p), undoShape(p));
    assert.ok(applyUndo(peekUndo(AVATAR, p), p));
    assert.deepEqual(bodiesOf(p), ['검은 머리', '다정함']);
    assert.ok(p.variants.s1.some(variant => variant.id === 'kept'));
    // An item a trimmed file left without a choice list gets one for the copy.
    const trimmed = { sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }], variants: { b: [{ id: 'b1', text: '다정함' }] } };
    const after = { sections: [trimmed.sections[0]], variants: { a: [{ id: 'kept', text: '고친 글' }] } };
    assert.deepEqual(JSON.parse(withKeptOutside(JSON.stringify(trimmed), after)).variants.a, [{ id: 'kept', text: '고친 글' }]);
});

/* Names and pictures while SillyTavern moves on */

let commands;
beforeEach(() => { commands = []; });

function stage({ personas, inUse, name1 }) {
    resetState();
    const ctx = {
        name1, powerUserSettings: { personas, persona_descriptions: {} }, chatMetadata: { persona: inUse },
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: {}, labels: [], settings: {} } },
        saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
        SlashCommandParser: { commands: { 'persona-set': {}, persona: {} } },
        executeSlashCommandsWithOptions: async text => { commands.push(text); },
    };
    globalThis.SillyTavern = { getContext: () => ctx };
    setContextProvider(() => ctx);
    refresh();
    return ctx;
}

test('a rename of a persona the user has just left does not select it again', async () => {
    const ctx = stage({ personas: { 'a.png': 'Alice', 'b.png': 'Bob' }, inUse: 'a.png', name1: 'Alice' });
    // The user taps Bob: SillyTavern has moved, our state has not heard yet.
    ctx.name1 = 'Bob';
    ctx.chatMetadata.persona = 'b.png';
    const result = await applyPersonaName('a.png', '앨리스');
    assert.equal(ctx.powerUserSettings.personas['a.png'], '앨리스');
    assert.deepEqual([result.ok, result.reason, commands], [true, 'listed', []]);
    // Still in use: the chat follows, by a switch.
    stage({ personas: { 'a.png': 'Alice', 'b.png': 'Bob' }, inUse: 'a.png', name1: 'Alice' });
    await applyPersonaName('a.png', '앨리스');
    assert.ok(commands.length > 0 && commands[0].includes('앨리스'), commands.join());
});

test('a picture is not written for a persona deleted while it was fetched', async () => {
    const sent = [];
    const ctx = { powerUserSettings: { personas: { 'a.png': 'A' } }, getRequestHeaders: () => ({}), saveSettingsDebounced() {} };
    const real = globalThis.fetch;
    globalThis.fetch = async url => {
        sent.push(String(url));
        if (String(url).includes('smile')) delete ctx.powerUserSettings.personas['a.png'];
        return new Response(new Blob(['x'], { type: 'image/png' }), { status: 200 });
    };
    try {
        const persona = { avatarBackup: { label: 'x' }, avatarWritten: null };
        const result = await applyBoundImage({
            ctx, root: { personas: { 'a.png': persona } }, persona, avatarId: 'a.png', label: 'smile', exact: true,
            known: [{ label: 'smile', path: '/img/smile.png' }], now: 1,
        });
        assert.equal(result.ok, undefined);
        assert.ok(!sent.some(url => url.includes('/api/avatars/upload')));
    } finally { globalThis.fetch = real; }
});
