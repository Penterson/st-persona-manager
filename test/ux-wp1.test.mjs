// WP1: the clipboard helper (secure and insecure origins), the name offered for a new version,
// and the strings the copy button uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyText } from '../modules/dom.js';
import { nextVersionName } from '../modules/quickbar-pure.js';
import { STRINGS } from '../modules/strings.js';

/* A document just deep enough for the textarea path. calls records the order of what was done. */
function fakeDocument({ copyResult = true, throwOn = null } = {}) {
    const calls = [];
    const field = {
        style: {},
        attrs: {},
        value: '',
        readOnly: false,
        setAttribute(k, v) { this.attrs[k] = v; },
        focus(opts) { calls.push(['focus-field', opts]); doc.activeElement = field; },
        select() { calls.push(['select']); },
        setSelectionRange(a, b) { calls.push(['range', a, b]); },
        remove() { calls.push(['remove']); field.parent = null; },
    };
    const previous = { focus(opts) { calls.push(['focus-previous', opts]); doc.activeElement = previous; } };
    const parentOf = name => ({
        name,
        isConnected: true,
        append(node) { calls.push(['append', name]); node.parent = name; },
    });
    const doc = {
        calls,
        field,
        previous,
        activeElement: previous,
        body: parentOf('body'),
        host: parentOf('host'),
        createElement(tag) { calls.push(['create', tag]); return field; },
        execCommand(command) {
            calls.push(['exec', command, field.value, field.parent]);
            if (throwOn === 'exec') throw new Error('blocked');
            return copyResult;
        },
    };
    return doc;
}

test('copyText on an insecure origin copies through a field inside the host, synchronously', async () => {
    const doc = fakeDocument();
    // No navigator.clipboard at all, as on a LAN http address.
    const promise = copyText('가나다 abc', doc.host, { isSecureContext: false, navigator: {}, document: doc });
    // Done before the first await: the gesture is still live.
    const exec = doc.calls.find(c => c[0] === 'exec');
    assert.deepEqual(exec, ['exec', 'copy', '가나다 abc', 'host']);
    assert.equal(await promise, true);
    assert.equal(doc.field.readOnly, true);
    assert.equal(doc.field.attrs.inputmode, 'none');
    assert.equal(doc.field.attrs['aria-hidden'], 'true');
    assert.match(doc.field.style.cssText, /font-size:16px/);
    assert.deepEqual(doc.calls.map(c => c[0]),
        ['create', 'append', 'focus-field', 'select', 'range', 'exec', 'remove', 'focus-previous']);
    assert.deepEqual(doc.calls.find(c => c[0] === 'range'), ['range', 0, '가나다 abc'.length]);
    assert.deepEqual(doc.calls.at(-1), ['focus-previous', { preventScroll: true }]);
    assert.equal(doc.activeElement, doc.previous);
});

test('copyText ignores navigator.clipboard on an insecure origin and uses body without a host', async () => {
    const doc = fakeDocument();
    let asked = 0;
    const navigator = { clipboard: { writeText() { asked += 1; return Promise.resolve(); } } };
    assert.equal(await copyText('x', null, { isSecureContext: false, navigator, document: doc }), true);
    assert.equal(asked, 0);
    assert.deepEqual(doc.calls.find(c => c[0] === 'append'), ['append', 'body']);
    // A host already taken off the page is not used either.
    const again = fakeDocument();
    again.host.isConnected = false;
    await copyText('x', again.host, { isSecureContext: false, navigator: {}, document: again });
    assert.deepEqual(again.calls.find(c => c[0] === 'append'), ['append', 'body']);
});

test('copyText on a secure origin uses the async clipboard and leaves focus alone', async () => {
    const doc = fakeDocument();
    const written = [];
    const navigator = { clipboard: { writeText(t) { written.push(t); return Promise.resolve(); } } };
    assert.equal(await copyText('본문', doc.host, { isSecureContext: true, navigator, document: doc }), true);
    assert.deepEqual(written, ['본문']);
    assert.equal(doc.calls.length, 0);
});

test('copyText falls back to the field when the async clipboard rejects or throws', async () => {
    for (const writeText of [() => Promise.reject(new Error('denied')), () => { throw new Error('gone'); }]) {
        const doc = fakeDocument();
        const env = { isSecureContext: true, navigator: { clipboard: { writeText } }, document: doc };
        assert.equal(await copyText('본문', doc.host, env), true);
        assert.deepEqual(doc.calls.find(c => c[0] === 'exec'), ['exec', 'copy', '본문', 'host']);
    }
});

test('copyText answers false, never throws, and still cleans up when the copy is refused', async () => {
    const refused = fakeDocument({ copyResult: false });
    assert.equal(await copyText('x', refused.host, { isSecureContext: false, document: refused }), false);
    const thrown = fakeDocument({ throwOn: 'exec' });
    assert.equal(await copyText('x', thrown.host, { isSecureContext: false, document: thrown }), false);
    assert.ok(thrown.calls.some(c => c[0] === 'remove'));
    assert.deepEqual(thrown.calls.at(-1)[0], 'focus-previous');
    // No document, or one without execCommand.
    assert.equal(await copyText('x', null, {}), false);
    assert.equal(await copyText('x', null, { document: { body: {} } }), false);
});

test('nextVersionName offers the lowest free 버전 N', () => {
    assert.equal(nextVersionName(null), '버전 1');
    assert.equal(nextVersionName({}), '버전 1');
    assert.equal(nextVersionName({ versions: [] }), '버전 1');
    assert.equal(nextVersionName({ versions: [{ name: '버전 1' }, { name: '버전 3' }] }), '버전 2');
    assert.equal(nextVersionName({ versions: [{ name: '버전 2' }, { name: '평상복' }] }), '버전 1');
    assert.equal(nextVersionName({ versions: [{ name: '버전 1' }, { name: '버전 2' }, { name: '버전 3' }] }), '버전 4');
});

test('nextVersionName offers the choices changed off the version on, unless they say nothing', () => {
    const persona = picks => ({
        sections: [{ id: 'a' }, { id: 'b' }],
        variants: { a: [{ id: 'a1', label: '평상복' }, { id: 'a2', label: '운동복' }], b: [{ id: 'b1', label: '기본' }, { id: 'b2', label: '취중' }] },
        versions: [{ id: 'v', name: '평소', picks: { a: 'a1', b: 'b1' } }], activeVersionId: 'v', activePicks: picks,
    });
    assert.equal(nextVersionName(persona({ a: 'a2', b: 'b1' })), '운동복');
    assert.equal(nextVersionName(persona({ a: 'a2', b: 'b2' })), '운동복 · 취중');
    // Nothing changed, no version on, or a change back to 기본: a number.
    assert.equal(nextVersionName(persona({ a: 'a1', b: 'b1' })), '버전 1');
    assert.equal(nextVersionName({ ...persona({ a: 'a2', b: 'b1' }), activeVersionId: null }), '버전 1');
    const back = persona({ a: 'a1', b: 'b1' });
    back.versions[0].picks.b = 'b2';
    assert.equal(nextVersionName(back), '버전 1');
    // Taken already.
    const again = persona({ a: 'a2', b: 'b1' });
    again.versions.push({ id: 'w', name: '운동복', picks: {} });
    assert.equal(nextVersionName(again), '버전 1');
});

test('nextVersionName skips versions whose name is not a string', () => {
    const persona = { versions: [{ name: 1 }, { name: null }, {}, null, { name: '버전 1' }] };
    assert.equal(nextVersionName(persona), '버전 2');
    assert.equal(nextVersionName({ versions: 'nope' }), '버전 1');
});

test('the copy strings exist and the count leads the done toast', () => {
    const c = STRINGS.common;
    assert.equal(c.copyDescription, '설명문 복사');
    assert.equal(c.copyDone(12), '복사 완료 (12자)');
    for (const key of ['copyDescriptionAria', 'copyEmpty', 'copyFailed', 'nameRequired', 'none']) {
        assert.equal(typeof c[key], 'string', key);
        assert.ok(c[key].length > 0, key);
    }
    assert.equal(nextVersionName({ versions: [] }), STRINGS.quick.versionBadge(1));
});
