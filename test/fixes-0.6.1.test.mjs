// What the 0.6.1 review fixed in the data layer; the screens' half is in test/browser/smoke.mjs (release061).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    setContextProvider, resetState, getRoot, refresh, autoAbsorbOutside, applyAbsorb, saveAndComposeFor, putOnMatchingVersion,
} from '../modules/state.js';
import { compose, composePicked, markComposed, headingLine, planAbsorb } from '../modules/compose.js';
import { appendSection, oneLine, keepLeftOut } from '../modules/store.js';
import { addLog, snapshot } from '../modules/history.js';
import {
    withToken, cropImageFile, normalizeListing, assetNameFromPath, fileNameOfPath, selectedNames, applyBoundImage, resetAssetProbes, resetBackupSession,
} from '../modules/assets.js';
import { keepChatCombo, keptChatCombo } from '../modules/version-link.js';
import { completeCombo, comboIsVersion, buildRosterView } from '../modules/quickbar-pure.js';
import {
    versionChoices, versionSummaryLine, importPersonaOnto, parsePersonaFile, serializePersona, clearedEntry, undoCleared,
} from '../modules/manager-pure.js';
import { LOCK_TYPES, lockTypesOf, locksOf, usualPersona } from '../modules/persona-lock.js';
import { personaMatch, rankOf } from '../modules/search-pure.js';
import { planResplit, applyResplit } from '../modules/classify.js';
import { saveChatNow, settingsSaved } from '../modules/ctx.js';

const AVATAR = 'me.png';
const variant = (id, text = id) => ({ id, label: id, text });

function world(items, format = 'markdown') {
    resetState();
    const persona = {
        headingFormat: format,
        sections: items.map(([name], i) => ({ id: `s${i}`, name })),
        variants: Object.fromEntries(items.map(([, text], i) => [`s${i}`, [variant(`v${i}`, text)]])),
        activePicks: Object.fromEntries(items.map((_, i) => [`s${i}`, `v${i}`])),
        versions: [], history: {}, log: [],
    };
    markComposed(persona, compose(persona).text);
    const text = compose(persona).text;
    const pu = { personas: { [AVATAR]: 'Me' }, persona_descriptions: { [AVATAR]: { description: text } }, persona_description: text };
    const ctx = {
        name1: 'Me', powerUserSettings: pu, saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { [AVATAR]: persona }, labels: [], settings: {} } },
    };
    setContextProvider(() => ctx);
    refresh();
    return {
        box: () => pu.persona_descriptions[AVATAR].description,
        type(value) { pu.persona_descriptions[AVATAR].description = value; pu.persona_description = value; refresh(); return autoAbsorbOutside(); },
        put(value) { pu.persona_descriptions[AVATAR].description = value; pu.persona_description = value; refresh(); },
        live: () => getRoot().personas[AVATAR],
    };
}

function atClock(run) {
    const real = Date.now;
    let now = 1_800_000_000_000;
    Date.now = () => now;
    try { run(ms => { now += ms; return now; }); } finally { Date.now = real; }
}

/* Outside edits */

test('a save that changes no item leaves an outside edit waiting, also after one taken in as typed', () => {
    const w = world([['외모', '검은 머리'], ['성격', '조용함']]);
    // Taken in: a line break at the end is no change of an item, and stays in the box.
    assert.equal(w.type('## 외모\n검은 머리\n\n## 성격\n조용함\n').ok, true);
    const waiting = '## 외모\n검은 머리, 큰 키\n\n조용함. 새로 쓴 글';
    assert.equal(w.type(waiting).ok, false, 'a title is gone: it cannot be divided');
    // An empty item changes nothing in the prompt.
    appendSection(w.live(), { name: '버릇' }, null, '', 1);
    const result = saveAndComposeFor(AVATAR);
    assert.equal(result.kept, true);
    assert.equal(w.box(), waiting);
    assert.equal(w.live().variants.s0.length, 1, 'no copy was needed');
    // A change of an item still goes through, with the waiting text kept as a choice.
    w.live().variants.s1[0].text = '다정함';
    assert.ok(saveAndComposeFor(AVATAR).keptOutside);
    assert.equal(w.box(), '## 외모\n검은 머리\n\n## 성격\n다정함');
});

test('a text taken in from the box is kept when a draft from before is saved over it', () => atClock(step => {
    for (const taken of ['pass', 'button']) {
        const w = world([['외모', '검은 머리'], ['성격', '조용함']]);
        const persona = w.live();
        const root = getRoot();
        step(60_000);
        const typed = '## 외모\n검은 머리\n\n## 성격\n밖에서 고친 글';
        if (taken === 'pass') assert.equal(w.type(typed).ok, true);
        else {
            w.put(typed);
            applyAbsorb(root, persona, planAbsorb(persona, typed), Date.now(), true);
        }
        assert.equal(persona.variants.s1[0].text, '밖에서 고친 글');
        // The save of the manager's editor, a minute later (manager.js saveVariantText).
        snapshot(persona, 'v1', persona.variants.s1[0].text, step(60_000), root.settings);
        persona.variants.s1[0].text = '안에서 쓴 글';
        assert.deepEqual(persona.history.v1.map(entry => entry.text), ['조용함', '밖에서 고친 글'], taken);
        // The manager's own next save merges as before.
        assert.equal(snapshot(persona, 'v1', '안에서 쓴 글', step(60_000), root.settings), false);
    }
}));

test('typing in the box with pauses still keeps one snapshot', () => atClock(step => {
    const w = world([['외모', '검은 머리'], ['성격', '조용함']]);
    for (const text of ['조용함.', '조용함. 말수가', '조용함. 말수가 적음']) {
        step(2_000);
        assert.equal(w.type(`## 외모\n검은 머리\n\n## 성격\n${text}`).ok, true);
    }
    assert.deepEqual(w.live().history.v1.map(entry => entry.text), ['조용함']);
}));

/* Names */

test('an item name stored with a line break prints one title line, and edits in the box divide along it', () => {
    assert.equal(oneLine(' 외모\r\n (겉모습) \n'), '외모 (겉모습)');
    assert.equal(headingLine('markdown', '외모\n(겉모습)'), '## 외모 (겉모습)');
    assert.equal(headingLine('own', '외모\n(겉모습)', { open: '[{name}]' }), '[외모 (겉모습)]');
    const w = world([['외모\n(겉모습)', '검은 머리'], ['성격', '조용함']]);
    assert.equal(w.box(), '## 외모 (겉모습)\n검은 머리\n\n## 성격\n조용함');
    assert.equal(w.type('## 외모 (겉모습)\n검은 머리, 큰 키\n\n## 성격\n조용함').ok, true);
    assert.equal(w.live().variants.s0[0].text, '검은 머리, 큰 키');
});

/* A version kept in a chat */

const twoVersions = () => ({
    headingFormat: 'markdown',
    sections: [{ id: 'w', name: '전문', untitled: true }, { id: 'a', name: '외모' }],
    variants: { w: [variant('w1', '## 외모\n검은 머리, 교복\n\n조용한 학생'), variant('w2', '빨간 드레스')], a: [variant('a1', '')] },
    activePicks: { w: 'w1', a: 'a1' },
    versions: [{ id: 'A', picks: { w: 'w1', a: 'a1' } }, { id: 'B', picks: { w: 'w2', a: 'a1' } }],
    activeVersionId: 'A',
});

test('a chat that kept a version follows it: changed later, or split by title in another chat', () => {
    const persona = twoVersions();
    const chat = {};
    assert.equal(keepChatCombo(chat, AVATAR, { picks: { w: 'w2', a: 'a1' }, versionId: 'B', saved: true }), true);
    assert.equal(keepChatCombo(chat, AVATAR, { picks: { w: 'w2', a: 'a1' }, versionId: 'B', saved: true }), false, 'no second write');
    const plan = planResplit(persona);
    let n = 0;
    applyResplit(persona, plan, () => `new${++n}`, 1, 'markdown');
    const kept = keptChatCombo(chat, AVATAR);
    const whole = completeCombo(persona, kept);
    assert.deepEqual(whole.picks, persona.versions[1].picks);
    assert.equal(comboIsVersion(persona, whole), true);
    // Choices changed on top of a version are the chat's own, and stay as they were.
    assert.equal(keepChatCombo(chat, AVATAR, { picks: { w: 'w2', a: 'a1' }, versionId: 'B', saved: false }), true);
    assert.equal(completeCombo(persona, keptChatCombo(chat, AVATAR)).picks.a, 'a1');
    // A version deleted since: its choices, as no version.
    keepChatCombo(chat, AVATAR, { picks: { w: 'w2', a: 'a1' }, versionId: 'B', saved: true });
    persona.versions.pop();
    assert.deepEqual(completeCombo(persona, keptChatCombo(chat, AVATAR)), { picks: { w: 'w2', a: 'a1' }, versionId: null });
});

/* Pictures */

test('our cache token never stands last in an address with a query', () => {
    // SillyTavern reads the file of a tapped avatar after the last = (script.js, .mes .avatar).
    const url = withToken('/thumbnail?type=persona&file=a.png', 7);
    assert.equal(url, '/thumbnail?pmv=7&type=persona&file=a.png');
    assert.equal(url.slice(url.lastIndexOf('=') + 1), 'a.png');
    assert.equal(withToken('/characters/f/a.png', 7), '/characters/f/a.png?pmv=7');
});

test('a picture is cut from the picture shown, so a photo stored turned keeps the part chosen', async () => {
    const calls = [];
    const saved = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
    globalThis.createImageBitmap = async (...args) => { calls.push(args.length); return { close() {} }; };
    globalThis.document = {
        createElement: () => ({
            getContext: () => ({ drawImage: (_, ...rest) => calls.push(rest) }),
            toBlob: done => done(new Blob(['x'], { type: 'image/png' })),
        }),
    };
    try {
        const file = await cropImageFile(new Blob(['p']), { x: 20, y: 60, width: 40, height: 50 }, 'a.png', 'image/png');
        assert.equal(file.name, 'a.png');
        assert.deepEqual(calls, [1, [20, 60, 40, 50, 0, 0, 40, 50]]);
    } finally { Object.assign(globalThis, saved); }
});

/* Outside edits, continued */

test('an item with no title of its own keeps the title it was printed with while the item above is empty', () => {
    const w = world([['기본 정보', '이름: 지우'], ['전문', '검은 머리의 학생'], ['성격', '조용함']]);
    w.live().sections[1].untitled = true;
    const typed = above => `## 기본 정보\n${above}\n\n## 전문\n검은 머리의 학생\n\n## 성격\n조용함`;
    assert.equal(w.type(typed('')).ok, true);
    assert.equal(w.type(typed('이름: 수아')).ok, true);
    assert.deepEqual(['v0', 'v1', 'v2'].map((id, i) => w.live().variants[`s${i}`][0].text), ['이름: 수아', '검은 머리의 학생', '조용함']);
});

test('the title of an empty item typed above the one without a title goes to that item', () => {
    const w = world([['외모', ''], ['전문', '설명문 전체']]);
    w.live().sections[1].untitled = true;
    w.put('설명문 전체');
    markComposed(w.live(), '설명문 전체');
    assert.equal(w.type('## 외모\n검은 머리').ok, true);
    assert.deepEqual([0, 1].map(i => w.live().variants[`s${i}`][0].text), ['검은 머리', '']);
});

test('a title typed above the item without one takes none of its text while other items follow', () => {
    const make = whole => {
        const persona = {
            headingFormat: 'markdown',
            sections: [{ id: 'l', name: '외모' }, { id: 'w', name: '전문', untitled: true }, { id: 'h', name: '취미' }],
            variants: { l: [{ id: 'l0', label: '미사용', text: '' }], w: [{ id: 'w0', label: '기본', text: whole }], h: [{ id: 'h0', label: '기본', text: '독서' }] },
            activePicks: { l: 'l0', w: 'w0', h: 'h0' }, versions: [],
        };
        return persona;
    };
    const persona = make('지우. 고등학생.');
    const plan = planAbsorb(persona, '## 외모\n짧은 머리\n\n' + compose(persona).text);
    assert.ok(plan.ok);
    assert.ok(!plan.writes.some(write => write.sectionId === 'w' && !write.text.includes('지우')), JSON.stringify(plan.writes));
    // Its own first line reads like that title, and one letter is typed elsewhere.
    const own = make('외모:\n검은 머리\n\n지우. 고등학생.');
    const typed = planAbsorb(own, compose(own).text + '!');
    assert.ok(typed.ok);
    assert.ok(!typed.writes.some(write => write.sectionId === 'w' && !write.text.includes('지우')), JSON.stringify(typed.writes));
});

test('an item left out above it gives no text to the item without a title', () => {
    const w = world([['기본 정보', ''], ['전문', '검은 머리'], ['성격', '조용함']]);
    w.live().sections[1].untitled = true;
    w.put('검은 머리\n\n## 성격\n조용함');
    markComposed(w.live(), compose(w.live()).text);
    assert.equal(w.type('검은 머리\n\n## 성격\n').ok, true);
    assert.equal(w.type('검은 머리\n\n## 성격\n활발함').ok, true);
    assert.deepEqual([0, 1, 2].map(i => w.live().variants[`s${i}`][0].text), ['', '검은 머리', '활발함']);
});

test('text written for an item left out of two versions goes into the version on alone', () => {
    const w = world([['외모', '검은 머리'], ['성격', '조용함']]);
    const persona = w.live();
    persona.variants.s1.push({ id: 'none', label: '미사용', text: '' });
    persona.versions = [{ id: 'A', name: '파티', picks: { s0: 'v0', s1: 'none' } }, { id: 'B', name: '잠옷', picks: { s0: 'v0', s1: 'none' } }];
    Object.assign(persona, { activeVersionId: 'B', activePicks: { s0: 'v0', s1: 'none' } });
    saveAndComposeFor(AVATAR, { force: true });
    assert.equal(w.type('## 외모\n검은 머리\n\n## 성격\n졸림').ok, true);
    assert.equal(compose(persona).text, '## 외모\n검은 머리\n\n## 성격\n졸림');
    assert.equal(composePicked(persona, persona.versions[0].picks).text, '## 외모\n검은 머리', 'the other version still leaves it out');
    // The combination on is still the version's own, so a chat opened again keeps the text.
    assert.equal(persona.activePicks.s1, 'none');
    assert.equal(composePicked(persona, persona.versions[1].picks).text, compose(persona).text);
    assert.deepEqual(persona.variants.s1.map(choice => choice.label), ['v1', '새 선택지', '미사용']);
    // Taken out again and written once more: no further choice is made.
    assert.equal(w.type('## 외모\n검은 머리').ok, true);
    assert.equal(w.type('## 외모\n검은 머리\n\n## 성격\n나른함').ok, true);
    assert.equal(persona.variants.s1.length, 3);
    // Any other blank choice is there to be written: its text is for every version that picks it.
    const fresh = { variants: { s: [variant('b', '')] }, activePicks: { s: 'b' }, activeVersionId: 'A', versions: [{ id: 'A', picks: { s: 'b' } }, { id: 'B', picks: { s: 'b' } }] };
    keepLeftOut(fresh, 's', fresh.variants.s[0], '첫 글', null, 1);
    assert.equal(fresh.variants.s.length, 1);
    // Written from the list of choices while another one is on: every version that left the item out still does.
    const listed = { variants: { s: [variant('b', '글'), { id: 'n', label: '미사용', text: '' }] }, activePicks: { s: 'b' }, activeVersionId: 'A', versions: [{ id: 'A', picks: { s: 'n' } }, { id: 'B', picks: { s: 'n' } }] };
    keepLeftOut(listed, 's', listed.variants.s[1], '새 글', () => 'm', 1);
    assert.deepEqual(listed.versions.map(version => version.picks.s), ['m', 'm']);
    assert.deepEqual(listed.variants.s.map(choice => choice.label), ['b', '새 선택지', '미사용']);
});

test('a run of typing in the box leaves one line in the change log', () => {
    const persona = { log: [] };
    addLog(persona, 'version-create', '교복', 1);
    for (let at = 2; at < 300; at++) addLog(persona, 'diverge-auto', '외모', at);
    addLog(persona, 'diverge-auto', '성격', 300);
    assert.deepEqual(persona.log.map(line => [line.kind, line.detail, line.at]), [['version-create', '교복', 1], ['diverge-auto', '외모', 299], ['diverge-auto', '성격', 300]]);
});

test('a persona put on with the text of another of its versions gets that version, no choice rewritten', () => {
    const w = world([['외모', '낮 차림']]);
    const persona = w.live();
    persona.variants.s0.push(variant('n', '밤 차림'));
    persona.versions = [{ id: 'day', name: '낮', picks: { s0: 'v0' } }, { id: 'night', name: '밤', picks: { s0: 'n' } }];
    Object.assign(persona, { activeVersionId: 'night', activePicks: { s0: 'n' } });
    saveAndComposeFor(AVATAR, { force: true });
    w.put('## 외모\n낮 차림');
    putOnMatchingVersion();
    assert.deepEqual([persona.activeVersionId, persona.activePicks.s0], ['day', 'v0']);
    assert.equal(autoAbsorbOutside(), null, 'nothing is left to take in');
    assert.deepEqual(persona.variants.s0.map(choice => choice.text), ['낮 차림', '밤 차림']);
    // Any other text is an edit, as before.
    w.put('## 외모\n낮 차림, 모자');
    putOnMatchingVersion();
    assert.equal(persona.activeVersionId, 'day');
    assert.equal(autoAbsorbOutside().ok, true);
});

/* Files and pictures, continued */

test('a persona\'s own file brings back its names when its record is gone', () => {
    const w = world([['외모', '검은 머리']]);
    const root = getRoot();
    root.personas[AVATAR].names = { ko: '지우', en: 'Jiwoo' };
    const file = serializePersona(root.personas[AVATAR], AVATAR, 'Me');
    delete root.personas[AVATAR];
    const read = parsePersonaFile(file, AVATAR, null);
    assert.equal(read.ok, true);
    importPersonaOnto(root, AVATAR, read, null, 1, read.name);
    assert.deepEqual(root.personas[AVATAR].names, { ko: '지우', en: 'Jiwoo' });
    assert.ok(w);
});

test('a % in a file name survives the two decodings of SillyTavern\'s addresses', () => {
    resetAssetProbes();
    const [asset] = normalizeListing([{ label: '50%', path: '/characters/f/50%.png' }], 'f');
    assert.equal(decodeURIComponent(decodeURIComponent(asset.path)), '/characters/f/50%.png');
    assert.equal(assetNameFromPath(asset.path), '50%');
    assert.equal(fileNameOfPath(asset.path), '50%.png');
});

test('two pictures whose names differ in case are ticked apart, and an older spelling still counts', () => {
    assert.deepEqual([...selectedNames(['smile'], ['Smile', 'smile'], true)], ['smile']);
    assert.deepEqual([...selectedNames(['smile'], ['Smile'], true)], ['Smile']);
});

test('a backup record from another server does not stand in for a backup here', async () => {
    resetAssetProbes();
    const real = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, options = {}) => {
        const u = String(url);
        if (u.startsWith('/api/sprites/get')) return new Response(JSON.stringify([{ label: 'a', path: '/characters/f/a.png' }]), { status: 200 });
        if (u.startsWith('/api/sprites/upload')) { sent.push(options.body.get('label')); return new Response('{}', { status: 200 }); }
        if (u.startsWith('/api/avatars/upload')) { sent.push('avatar'); return new Response('{}', { status: 200 }); }
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
    };
    try {
        const persona = { avatarBackup: { label: 'pm-backup-1' }, avatarWritten: null, versions: [] };
        const ctx = { getRequestHeaders: () => ({}), getThumbnailUrl: () => null, powerUserSettings: {} };
        const result = await applyBoundImage({ ctx, root: { personas: { 'x.png': persona }, settings: {} }, persona, avatarId: 'x.png', label: 'a', crop: null, force: false, known: null, now: 7 });
        assert.equal(result.ok, true);
        assert.equal(result.backup.label, 'pm-backup-7');
        assert.deepEqual(sent, ['pm-backup-7', 'avatar']);
    } finally { globalThis.fetch = real; }
});

test('the original\'s backup is on record, and what the avatar shows unrecorded, before its file is written over', async () => {
    resetAssetProbes();
    const real = globalThis.fetch;
    const steps = [];
    globalThis.fetch = async (url, options = {}) => {
        const u = String(url);
        if (u.startsWith('/api/sprites/get')) return new Response(JSON.stringify([{ label: 'a', path: '/characters/f/a.png' }]), { status: 200 });
        if (u.startsWith('/api/sprites/upload')) { steps.push(options.body.get('label')); return new Response('{}', { status: 200 }); }
        if (u.startsWith('/api/avatars/upload')) { steps.push('avatar'); return new Response('{}', { status: 200 }); }
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
    };
    try {
        const persona = { avatarBackup: null, avatarWritten: null, versions: [] };
        const ctx = { getRequestHeaders: () => ({}), getThumbnailUrl: () => null, powerUserSettings: {} };
        const result = await applyBoundImage({
            ctx, root: { personas: { 'y.png': persona }, settings: {} }, persona, avatarId: 'y.png', label: 'a', crop: null, force: false, known: null, now: 8,
            onBackup: async backup => { steps.push('recorded ' + backup.label); await new Promise(resolve => setTimeout(resolve, 20)); steps.push('saved'); },
            onWriting: () => steps.push('cleared'),
            onWritten: () => steps.push('written'),
        });
        assert.equal(result.ok, true);
        assert.deepEqual(steps, ['pm-backup-8', 'recorded pm-backup-8', 'saved', 'cleared', 'avatar', 'written']);
    } finally { globalThis.fetch = real; }
});

test('a chat save SillyTavern gave up on behind its own is asked for again, a few times', async () => {
    const real = globalThis.performance.now;
    let clock = 0;
    let calls = 0;
    let took = 1010;
    globalThis.performance.now = () => clock;
    const ctx = { isGenerating: () => false, saveMetadata: async () => { calls += 1; clock += took; }, saveMetadataDebounced: () => {} };
    globalThis.SillyTavern = { getContext: () => ctx };
    const settle = () => new Promise(resolve => setTimeout(resolve, 20));
    try {
        saveChatNow(ctx);
        await settle();
        assert.equal(calls, 3);
        // A save that is only slow is not repeated.
        calls = 0;
        took = 2500;
        saveChatNow(ctx);
        await settle();
        assert.equal(calls, 1);
    } finally {
        globalThis.performance.now = real;
        delete globalThis.SillyTavern;
    }
});

test('a backup in the folder that is on no record is taken over, the first one of several, also behind an older listing', async () => {
    resetAssetProbes();
    const real = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, options = {}) => {
        const u = String(url);
        if (u.startsWith('/api/sprites/get')) return new Response(JSON.stringify(['a', 'pm-backup-1700000000009', 'pm-backup-1700000000005'].map(label => ({ label, path: `/characters/f/${label}.png` }))), { status: 200 });
        if (u.startsWith('/api/sprites/upload')) { sent.push(options.body.get('label')); return new Response('{}', { status: 200 }); }
        if (u.startsWith('/api/avatars/upload')) { sent.push('avatar'); return new Response('{}', { status: 200 }); }
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
    };
    try {
        const persona = { avatarBackup: null, avatarWritten: null, versions: [], log: [{ at: 1699999999999, kind: 'import', detail: '' }] };
        const ctx = { getRequestHeaders: () => ({}), getThumbnailUrl: () => null, powerUserSettings: {} };
        const result = await applyBoundImage({ ctx, root: { personas: { 'z.png': persona }, settings: {} }, persona, avatarId: 'z.png', label: 'a', crop: null, force: false, known: [{ label: 'a', path: '/characters/f/a.png' }], now: 9 });
        assert.equal(result.ok, true);
        assert.equal(result.backup.label, 'pm-backup-1700000000005');
        assert.deepEqual(sent, ['avatar'], 'no second backup, which would hold a version\'s picture');
        // Managed anew since: the backups are from before, and the picture shown now may be the user's own.
        resetBackupSession('z.png');
        sent.length = 0;
        const anew = { avatarBackup: null, avatarWritten: null, versions: [], log: [{ at: 1700000000020, kind: 'import', detail: '' }] };
        const again = await applyBoundImage({ ctx, root: { personas: { 'z.png': anew }, settings: {} }, persona: anew, avatarId: 'z.png', label: 'a', crop: null, force: false, known: null, now: 1700000000030 });
        assert.equal(again.backup.label, 'pm-backup-1700000000030');
        assert.deepEqual(sent, ['pm-backup-1700000000030', 'avatar']);
        // Taken in from a file or copied from another persona, a record began just as well; with the change log
        // cleared nobody can tell. The picture shown now is kept first in each.
        for (const log of [[{ at: 1700000000020, kind: 'persona-import', detail: '' }], [{ at: 1700000000020, kind: 'persona-copy', detail: '' }], []]) {
            resetBackupSession('z.png');
            sent.length = 0;
            const other = { avatarBackup: null, avatarWritten: null, versions: [], log };
            const taken = await applyBoundImage({ ctx, root: { personas: { 'z.png': other }, settings: {} }, persona: other, avatarId: 'z.png', label: 'a', crop: null, force: false, known: null, now: 1700000000040 });
            assert.equal(taken.backup.label, 'pm-backup-1700000000040', JSON.stringify(log));
            assert.deepEqual(sent, ['pm-backup-1700000000040', 'avatar'], JSON.stringify(log));
        }
    } finally { globalThis.fetch = real; }
});

test('a wait for the settings ends when SillyTavern says they are saved', async () => {
    const listeners = new Set();
    let saves = 0;
    globalThis.SillyTavern = { getContext: () => ({
        event_types: { SETTINGS_UPDATED: 'settings_updated' },
        eventSource: { on: (_, fn) => listeners.add(fn), removeListener: (_, fn) => listeners.delete(fn) },
        saveSettingsDebounced: () => { saves += 1; setTimeout(() => { for (const fn of [...listeners]) fn(); }, 10); },
    }) };
    try {
        await settingsSaved();
        assert.equal(saves, 1);
        assert.equal(listeners.size, 0);
    } finally { delete globalThis.SillyTavern; }
});

/* Lists */

test('a version row tells only of the items in which versions can differ', () => {
    const persona = {
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }, { id: 'c', name: '취미' }],
        variants: { a: [variant('a1')], b: [variant('b1'), variant('b2')], c: [variant('c1')] },
    };
    const version = { picks: { a: 'a1', b: 'b2', c: 'gone' } };
    assert.deepEqual(versionChoices(persona, version).map(row => [row.sectionName, row.dead]), [['성격', false], ['취미', true]]);
    assert.match(versionSummaryLine(persona, version), /^성격: b2/);
});

test('a persona is found by its names, title, tags, versions and description, in that order of weight', () => {
    const of = extra => ({ name: 'Rowan', names: [], title: '', tags: [], versions: [], description: '', ...extra });
    assert.equal(personaMatch('rowan', of({})).why ?? null, null, 'found by the name shown: nothing to explain');
    for (const [query, extra] of [['소원', { names: [['ko', '소원']] }], ['기사', { title: '왕국 기사' }], ['판타지', { tags: ['판타지'] }], ['무도회', { versions: ['무도회'] }], ['은빛', { description: '은빛 갑옷을 입음' }]]) {
        const hit = personaMatch(query, of(extra));
        assert.ok(hit?.rank > 0, query);
        // A version or a description never stands before a name.
        if (extra.versions || extra.description) assert.ok(personaMatch('rowan', of({})).rank > hit.rank, query);
    }
    assert.equal(personaMatch('없는말', of({ description: '은빛 갑옷' })), null);
});

test('a name stays in the search at every key of a compound vowel or a double final', () => {
    for (const [name, steps] of [['외출', ['오', '외', '외ㅊ', '외추', '외출']], ['권은비', ['구', '궈', '권']], ['값진', ['가', '갑', '값', '값ㅈ']], ['희원', ['흐', '희']]]) {
        for (const typed of steps) assert.ok(rankOf(name, typed) > 0, `${name} at ${typed}`);
    }
    assert.equal(rankOf('외출', '유'), 0);
});

test('locks: which a build has, which a persona holds, and whom a character\'s other chats open with', () => {
    assert.deepEqual(lockTypesOf({ namedArgumentList: [{ name: 'type' }] }), [...LOCK_TYPES]);
    assert.deepEqual(lockTypesOf({}), ['chat']);
    const here = [{ type: 'character', id: 'mina.png' }];
    const ctx = {
        characterId: 0, characters: [{ avatar: 'mina.png' }], chatMetadata: { persona: 'a' },
        powerUserSettings: { personas: { a: 'A', b: 'B', c: 'C' }, persona_descriptions: { b: { connections: here } }, default_persona: 'c' },
    };
    assert.deepEqual([locksOf(ctx, 'a'), locksOf(ctx, 'b'), locksOf(ctx, 'c')], [['chat'], ['character'], ['default']]);
    // The chat's own lock says nothing of the other chats.
    assert.deepEqual(usualPersona(ctx), { avatar: 'b', type: 'character' });
    ctx.powerUserSettings.persona_descriptions = {};
    assert.deepEqual(usualPersona(ctx), { avatar: 'c', type: 'default' });
    ctx.powerUserSettings.default_persona = null;
    assert.equal(usualPersona(ctx), null);
});

test('the persona list counts everyone, whatever group is shown', () => {
    const root = { labels: [{ id: 'l', name: '모임', members: ['a'] }], settings: { activeLabelId: 'l', sortBy: 'name' }, lastUsed: {} };
    const view = buildRosterView({ personas: { a: 'A', b: 'B', c: 'C' } }, root, new Intl.Collator());
    assert.equal(view.total, 3);
    assert.equal(view.entries.length, 1);
});

test('전체 비우기 is taken back whole once every box was typed into', () => {
    const tools = { divide: () => ({ ok: false }), join: texts => texts.join('\n\n') };
    assert.deepEqual(undoCleared(['새 글'], clearedEntry(['원래 설명문'], null), tools), { texts: ['원래 설명문'], raw: null });
    // With a box still blank only the blank ones are filled, as before.
    assert.deepEqual(undoCleared(['새 글', ''], clearedEntry(['하나', '둘'], null), tools).texts, ['새 글', '둘']);
    // One that was blank before the clear is none of its bodies: it neither keeps the others back nor loses its text.
    assert.deepEqual(undoCleared(['새 글', ''], clearedEntry(['하나', ''], null), tools).texts, ['하나', '']);
    assert.deepEqual(undoCleared(['새 글', '메모'], clearedEntry(['하나', ''], null), tools).texts, ['하나', '메모']);
});

test('the chat is saved at once, one save at a time, and only where SillyTavern refuses a save for another chat', async () => {
    const calls = [];
    let finish;
    const ctx = {
        isGenerating: () => false,
        saveMetadata: () => { calls.push('now'); return new Promise(resolve => { finish = resolve; }); },
        saveMetadataDebounced: () => calls.push('later'),
    };
    globalThis.SillyTavern = { getContext: () => ctx };
    try {
        saveChatNow(ctx);
        saveChatNow(ctx);
        saveChatNow(ctx);
        assert.deepEqual(calls, ['now']);
        finish();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(calls, ['now', 'now']);
        finish();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(calls, ['now', 'now']);
        // Before 1.20 a save asked for just before another chat was opened emptied that one's file.
        const { isGenerating, ...earlier } = ctx;
        saveChatNow(earlier);
        assert.deepEqual(calls, ['now', 'now', 'later']);
    } finally {
        delete globalThis.SillyTavern;
    }
});
