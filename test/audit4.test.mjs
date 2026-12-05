// Regression tests for the 0.3.13 review: each one reproduces a defect found in
// 0.3.13 and fixed in 0.3.14.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncGreetingUser, syncGreetingInContext } from '../modules/greeting.js';
import { compose, splitByComposition, planAbsorb } from '../modules/compose.js';
import { selectedNames, pinAssetSelections, registerAssetMacros, applyBoundImage, pendingImageKey, restoreAvatarBackup, OTHER_PICTURE } from '../modules/assets.js';
import { assetSelected, toggleAssetSelection, pictureSettled, parseImportedRoot, duplicateVersionIn } from '../modules/manager-pure.js';
import { writtenKey } from '../modules/framing.js';

/* greeting: only the {{user}} slots change */

const greeting = mes => ({ is_user: false, mes, swipes: [mes], swipe_id: 0 });

test('a persona name inside the character\'s name is not a stale user name', () => {
    const template = '{{char}}가 {{user}}에게 인사했다.';
    const kept = greeting('하나코가 지민에게 인사했다.');
    assert.equal(syncGreetingUser(kept, ['지민', '하나'], '지민', [template], '하나코'), false);
    assert.equal(kept.mes, '하나코가 지민에게 인사했다.');
    // Without the character's name {{char}} is a wildcard, which still keeps it apart.
    assert.equal(syncGreetingUser(kept, ['지민', '하나'], '지민', [template]), false);

    const switched = greeting('하나코가 민수에게 인사했다.');
    assert.equal(syncGreetingUser(switched, ['민수', '하나', '지민'], '지민', [template], '하나코'), true);
    assert.equal(switched.mes, '하나코가 지민에게 인사했다.');
    assert.deepEqual(switched.swipes, ['하나코가 지민에게 인사했다.']);
});

test('a character sharing a persona\'s name keeps it; only the {{user}} slot follows the persona', () => {
    const template = '{{char}} smiles. Hi, {{user}}!';
    const kept = greeting('Anna smiles. Hi, Bob!');
    assert.equal(syncGreetingUser(kept, ['Anna', 'Bob'], 'Bob', [template], 'Anna'), false);
    const switched = greeting('Anna smiles. Hi, Anna!');
    assert.equal(syncGreetingUser(switched, ['Anna'], 'Bob', [template], 'Anna'), true);
    assert.equal(switched.mes, 'Anna smiles. Hi, Bob!');
});

test('a macro that can print anything is never read as a user name', () => {
    const template = '{{random::Anna,Mira}} met {{user}}.';
    const kept = greeting('Anna met Bob.');
    assert.equal(syncGreetingUser(kept, ['Anna', 'Bob'], 'Bob', [template], 'Char'), false);
    const switched = greeting('Anna met Carl.');
    assert.equal(syncGreetingUser(switched, ['Anna', 'Carl'], 'Bob', [template], 'Char'), true);
    assert.equal(switched.mes, 'Anna met Bob.');
    // No exact match and a wildcard in the template: nothing is guessed.
    const edited = greeting('Anna meets Carl.');
    assert.equal(syncGreetingUser(edited, ['Anna', 'Carl'], 'Bob', [template], 'Char'), false);
});

test('a greeting touched up after the chat began still aligns by counting, {{char}} included', () => {
    const touched = greeting('Anna waves to Carl.');
    assert.equal(syncGreetingUser(touched, ['Anna', 'Carl'], 'Bob', ['{{char}} waves at {{user}}.'], 'Anna'), true);
    assert.equal(touched.mes, 'Anna waves to Bob.');
});

test('without a template, a name inside the character\'s name is left alone', () => {
    const message = greeting('하나코가 하나에게 인사했다.');
    assert.equal(syncGreetingUser(message, ['하나'], '지민', null, '하나코'), true);
    assert.equal(message.mes, '하나코가 지민에게 인사했다.');
});

test('syncGreetingInContext reads the character\'s name from the context and saves nothing unchanged', () => {
    let saves = 0;
    const ctx = {
        chat: [greeting('하나코가 지민에게 인사했다.')],
        name1: '지민',
        name2: '하나코',
        characters: [{ first_mes: '{{char}}가 {{user}}에게 인사했다.' }],
        characterId: 0,
        updateMessageBlock() {},
        saveChat() { saves += 1; },
    };
    assert.equal(syncGreetingInContext(ctx, { narrow: ['지민'], broad: ['지민', '하나'] }), false);
    assert.equal(ctx.chat[0].mes, '하나코가 지민에게 인사했다.');
    assert.equal(saves, 0);
});

test('a long greeting with several wildcards stays within the match budget', () => {
    const template = `${'{{random::a,b}} '.repeat(40)}{{user}}`;
    const message = greeting(`${'a '.repeat(40)}Carl`);
    // Either an exact match or nothing; never a stall and never a guess.
    syncGreetingUser(message, ['Carl'], 'Bob', [template], 'Char');
    assert.ok(message.mes === `${'a '.repeat(40)}Bob` || message.mes === `${'a '.repeat(40)}Carl`);
});

/* compose: an outside edit splits at the real title lines */

function wholeThenAppearance(wholeText, appearanceText) {
    return {
        headingFormat: 'markdown',
        sections: [{ id: 'w', name: '전문', untitled: true }, { id: 'a', name: '외모' }],
        variants: { w: [{ id: 'wv', text: wholeText }], a: [{ id: 'av', text: appearanceText }] },
        activePicks: { w: 'wv', a: 'av' },
    };
}

test('a body line that reads like a later title is not taken for that title', () => {
    const persona = wholeThenAppearance('intro\n## 외모\nold note', '검은 머리');
    const composed = compose(persona).text;
    assert.equal(composed, 'intro\n## 외모\nold note\n\n## 외모\n검은 머리');
    const edited = composed.replace('검은 머리', '갈색 머리');
    assert.deepEqual(splitByComposition(persona, edited), [
        { sectionId: 'w', text: 'intro\n## 외모\nold note' },
        { sectionId: 'a', text: '갈색 머리' },
    ]);
    const plan = planAbsorb(persona, edited);
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.writes.map(write => write.text), ['intro\n## 외모\nold note', '갈색 머리']);
});

test('a line reading like a title, added or removed, refuses the split with its own reason', () => {
    const persona = wholeThenAppearance('intro', '검은 머리');
    const added = 'intro\n## 외모\n새 메모\n\n## 외모\n검은 머리';
    assert.equal(splitByComposition(persona, added), null);
    assert.deepEqual(planAbsorb(persona, added), { ok: false, reason: 'doubled' });
    // A title that is simply gone keeps the old reason.
    assert.deepEqual(planAbsorb(persona, 'intro\n\n검은 머리'), { ok: false, reason: 'noMatch' });
});

/* assets: a deleted file's name never falls back to its group */

test('a selection marked exact keeps a deleted file\'s name from covering its group', () => {
    const files = ['pose-blush', 'smile'];
    assert.deepEqual([...selectedNames(['pose', 'smile'], files, true)], ['smile']);
    // Unmarked (0.2.0 and earlier): a label naming a group still covers its files.
    assert.deepEqual([...selectedNames(['pose'], ['pose-1', 'pose-2'])], ['pose-1', 'pose-2']);
});

test('a toggle marks the selection exact, so deleting a file does not select a sibling', () => {
    const version = { assetSelection: null };
    toggleAssetSelection(version, 'pose-blush', ['pose', 'pose-blush', 'smile']);
    assert.deepEqual(version.assetSelection, ['pose', 'smile']);
    assert.equal(version.assetSelectionExact, true);
    // pose.png deleted
    assert.equal(assetSelected(version, 'pose-blush', ['pose-blush', 'smile']), false);
    assert.equal(assetSelected(version, 'smile', ['pose-blush', 'smile']), true);
    // Ticking everything again goes back to "all", unmarked.
    toggleAssetSelection(version, 'pose-blush', ['pose', 'pose-blush', 'smile']);
    assert.equal(version.assetSelection, null);
    assert.equal(Object.hasOwn(version, 'assetSelectionExact'), false);
});

test('older selections are pinned to their files while the folder is listed', () => {
    const persona = {
        versions: [
            { id: 'a', assetSelection: ['pose', 'smile'] },
            { id: 'b', assetSelection: ['pose'] },
            { id: 'c', assetSelection: null },
            { id: 'd', assetSelection: ['smile'], assetSelectionExact: true },
        ],
    };
    assert.equal(pinAssetSelections(persona, []), 0, 'an empty listing pins nothing');
    assert.equal(pinAssetSelections(persona, ['pose', 'pose-blush', 'smile']), 2);
    assert.deepEqual(persona.versions[0], { id: 'a', assetSelection: ['pose', 'smile'], assetSelectionExact: true });
    assert.deepEqual(persona.versions[1], { id: 'b', assetSelection: ['pose'], assetSelectionExact: true });
    assert.equal(persona.versions[2].assetSelection, null);
    // A 0.2.0 group label becomes the files it covers.
    const legacy = { versions: [{ id: 'e', assetSelection: ['pose', 'gone'] }] };
    pinAssetSelections(legacy, ['pose-1', 'pose-2', 'smile']);
    assert.deepEqual(legacy.versions[0].assetSelection, ['pose-1', 'pose-2', 'gone']);
});

test('{{persona_assets}} lists only the files an exact selection names', () => {
    const macros = {};
    const state = {
        settings: { injectAssetMacros: true },
        assetNames: ['pose-blush', 'smile'],
        persona: { activeVersionId: 'v', versions: [{ id: 'v', assetSelection: ['pose', 'smile'], assetSelectionExact: true }] },
    };
    registerAssetMacros({ registerMacro(name, fn) { macros[name] = fn; } }, () => state);
    assert.equal(macros.persona_assets(), 'smile');
});

/* assets: version pictures in the write queue */

// A fake SillyTavern server: the listing, the sprite files and a slow avatar upload.
function fakeServer() {
    const uploads = [];
    let started = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
        const u = String(url);
        if (u.startsWith('/api/sprites/get')) {
            return new Response(JSON.stringify([
                { label: 'a', path: '/characters/persona_x/a.png' },
                { label: 'b', path: '/characters/persona_x/b.png' },
            ]), { status: 200 });
        }
        if (u.startsWith('/characters/')) return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
        if (u.startsWith('/api/avatars/upload')) {
            started += 1;
            const name = options.body.get('avatar').name;
            await new Promise(resolve => setTimeout(resolve, 30));
            uploads.push(name);
            return new Response('{}', { status: 200 });
        }
        return new Response('', { status: 200 });
    };
    return { uploads, started: () => started, restore: () => { globalThis.fetch = realFetch; } };
}

async function until(check) {
    for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 2));
}

function imageCase() {
    const persona = { avatarBackup: { label: 'pm-backup-1' }, avatarWritten: writtenKey('a', null), versions: [] };
    const ctx = { getRequestHeaders: () => ({ 'Content-Type': 'application/json' }), getThumbnailUrl: () => null, powerUserSettings: {} };
    const root = { personas: { 'x.png': persona }, settings: {} };
    const apply = label => applyBoundImage({
        ctx, root, persona, avatarId: 'x.png', label, crop: null, force: false, known: null, now: 1,
        onWritten: () => { persona.avatarWritten = writtenKey(label, null); },
    });
    return { persona, apply };
}

test('a back-and-forth before the queue runs writes nothing and leaves the avatar where it was', async () => {
    const server = fakeServer();
    try {
        const { persona, apply } = imageCase();
        const [toB, backToA] = await Promise.all([apply('b'), apply('a')]);
        assert.equal(toB.skipped, 'superseded');
        assert.equal(backToA.skipped, 'same');
        assert.deepEqual(server.uploads, []);
        assert.equal(persona.avatarWritten, 'a');
    } finally { server.restore(); }
});

test('a second tap while the picture uploads is the same write, and counts as settled', async () => {
    const server = fakeServer();
    try {
        const { persona, apply } = imageCase();
        persona.versions = [{ id: 'vb', avatarAsset: 'b', avatarCrop: null }];
        const first = apply('b');
        await until(() => server.started() === 1);
        assert.equal(pendingImageKey('x.png'), 'b');
        assert.equal(pictureSettled(persona, 'vb', pendingImageKey('x.png')), true);
        assert.equal((await apply('b')).skipped, 'same');
        assert.equal((await first).ok, true);
        assert.deepEqual(server.uploads, ['b.png']);
        assert.equal(pendingImageKey('x.png'), null);
        assert.equal(pictureSettled(persona, 'vb'), true);
    } finally { server.restore(); }
});

test('switching back while the other picture uploads writes it back', async () => {
    const server = fakeServer();
    try {
        const { persona, apply } = imageCase();
        const toB = apply('b');
        await until(() => server.started() === 1);
        const backToA = apply('a');
        const [b, a] = await Promise.all([toB, backToA]);
        assert.equal(b.ok, true);
        assert.equal(a.ok, true);
        assert.deepEqual(server.uploads, ['b.png', 'a.png']);
        assert.equal(persona.avatarWritten, 'a');
    } finally { server.restore(); }
});

/* import: broken items and choices are repaired, not composed into a throw */

test('an imported file with a null item or a numeric body composes instead of throwing', () => {
    const file = JSON.stringify({
        schemaVersion: 3,
        personas: {
            'a.png': {
                sections: [{ id: 's1', name: '외모' }, null, { name: 'no id' }, { id: 's2', name: '성격' }],
                variants: { s1: [{ id: 'v1', text: 5 }, null], s2: 'broken', s3: [{ id: 'v3', text: null }] },
                activePicks: { s1: 'v1', s2: 'v2' },
                versions: [],
            },
        },
    });
    const parsed = parseImportedRoot(file);
    assert.equal(parsed.ok, true);
    const persona = parsed.root.personas['a.png'];
    assert.deepEqual(persona.sections.map(section => section.id), ['s1', 's2']);
    assert.deepEqual(persona.variants.s1, [{ id: 'v1', text: '5' }]);
    assert.deepEqual(persona.variants.s2, []);
    assert.equal(persona.variants.s3[0].text, '');
    const result = compose(persona);
    assert.equal(result.text, '5');
    assert.deepEqual(result.missing, ['성격']);
});

/* review follow-ups */

test('without a template, a persona name that contains the character\'s name is still replaced', () => {
    const message = greeting('하나가 하나코에게 인사했다.');
    assert.equal(syncGreetingUser(message, ['하나코'], '지민', null, '하나'), true);
    assert.equal(message.mes, '하나가 지민에게 인사했다.');
});

test('an exact slot holding an old name that contains the current one is replaced', () => {
    const message = greeting('Hi, Ann Lee!');
    assert.equal(syncGreetingUser(message, ['Ann Lee'], 'Ann', ['Hi, {{user}}!'], 'Char'), true);
    assert.equal(message.mes, 'Hi, Ann!');
});

test('{{trim}}, {{newline}} and a brace around {{user}} still line up with the template', () => {
    const trimmed = greeting('Carl enters.');
    assert.equal(syncGreetingUser(trimmed, ['Carl'], 'Bob', ['{{trim}}\n{{user}} enters.'], 'Char'), true);
    assert.equal(trimmed.mes, 'Bob enters.');
    const braced = greeting('{Carl} waves.');
    assert.equal(syncGreetingUser(braced, ['Carl'], 'Bob', ['{{{user}}} waves.'], 'Char'), true);
    assert.equal(braced.mes, '{Bob} waves.');
    const broken = greeting('Hi\nCarl');
    assert.equal(syncGreetingUser(broken, ['Carl'], 'Bob', ['Hi{{newline}}{{user}}'], 'Char'), true);
    assert.equal(broken.mes, 'Hi\nBob');
});

test('a look-alike title line moved past the real title does not move the split', () => {
    const persona = {
        headingFormat: 'markdown',
        sections: [{ id: 'a', name: '외모' }, { id: 'p', name: '성격' }],
        variants: { a: [{ id: 'av', text: '검은 머리\n## 성격' }], p: [{ id: 'pv', text: '착함' }] },
        activePicks: { a: 'av', p: 'pv' },
    };
    assert.equal(compose(persona).text, '## 외모\n검은 머리\n## 성격\n\n## 성격\n착함');
    assert.deepEqual(splitByComposition(persona, '## 외모\n검은 머리\n\n## 성격\n착함\n## 성격'), [
        { sectionId: 'a', text: '검은 머리' },
        { sectionId: 'p', text: '착함\n## 성격' },
    ]);
});

test('a duplicated version keeps the exactness marks of its selection and picture', () => {
    const persona = {
        versions: [{ id: 'v', name: 'V', picks: {}, assetSelection: ['pose', 'smile'], assetSelectionExact: true, avatarAsset: 'pose', avatarAssetExact: true, tags: [] }],
    };
    const copy = duplicateVersionIn(persona, 'v', () => 'c', 1);
    assert.equal(copy.assetSelectionExact, true);
    assert.equal(copy.avatarAssetExact, true);
    assert.equal(assetSelected(copy, 'pose-blush', ['pose-blush', 'smile']), false);
});

test('ticking a file keeps the names whose files are gone', () => {
    const version = { assetSelection: ['pose', 'gone'], assetSelectionExact: true };
    assert.deepEqual(toggleAssetSelection(version, 'smile', ['pose', 'smile', 'extra']), ['pose', 'smile', 'gone']);
    // Every listed file ticked: back to all.
    assert.equal(toggleAssetSelection(version, 'extra', ['pose', 'smile', 'extra']), null);
});

test('a version tapped while a restore waits is written after it, and a restore never skips a version write', async () => {
    const server = fakeServer();
    try {
        const { persona, apply } = imageCase();
        persona.versions = [{ id: 'va', avatarAsset: 'a', avatarCrop: null }];
        const ctx = { getRequestHeaders: () => ({ 'Content-Type': 'application/json' }), getThumbnailUrl: () => null, powerUserSettings: {} };
        const root = { personas: { 'x.png': persona }, settings: {} };
        // The backup here is the b file, so the upload log tells the writes apart.
        const restore = restoreAvatarBackup({ ctx, root, avatarId: 'x.png', label: 'b', onWritten: () => { persona.avatarWritten = null; } });
        await until(() => server.started() === 1);
        assert.equal(pendingImageKey('x.png'), OTHER_PICTURE);
        assert.equal(pictureSettled(persona, 'va', pendingImageKey('x.png')), false);
        const tapA = apply('a');
        const [restored, wroteA] = await Promise.all([restore, tapA]);
        assert.equal(restored.ok, true);
        assert.equal(wroteA.ok, true);
        assert.deepEqual(server.uploads, ['b.png', 'a.png']);
        assert.equal(persona.avatarWritten, 'a');

        // A version write queued before a restore is not skipped by it.
        server.uploads.length = 0;
        persona.avatarWritten = 'a';
        const toB = apply('b');
        const restoreAgain = restoreAvatarBackup({ ctx, root, avatarId: 'x.png', label: 'a', onWritten: () => { persona.avatarWritten = null; } });
        const [b, again] = await Promise.all([toB, restoreAgain]);
        assert.equal(b.ok, true);
        assert.equal(again.ok, true);
        assert.deepEqual(server.uploads, ['b.png', 'a.png']);
        assert.equal(persona.avatarWritten, null);
    } finally { server.restore(); }
});
