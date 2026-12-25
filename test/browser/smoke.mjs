// Browser smoke test. Boots the extension against the SillyTavern mock in
// host.html, drives every screen at phone and desktop widths, and fails on any
// console error, page error, or scenario that does not end in the expected
// state. Screenshots land in test/browser/out for a visual check.
//
//   npm run smoke               every scene (needs `npm i -D playwright` and a Chromium it can launch)
//   npm run smoke -- 054 tour   the scenes whose name has one of these words
//
// Each scene runs in a process of its own with its own server and browser, SMOKE_JOBS at a time
// (default 4). With SMOKE_JOBS=1 they run one after another, for a slow machine.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Playwright is the one development dependency. A missing install is said in
// one line instead of a module-resolution stack trace.
let chromium;
try {
    ({ chromium } = await import('playwright'));
} catch {
    console.error('smoke: playwright is not installed. Run `npm install` (or `npm i -D playwright && npx playwright install chromium`) first.');
    process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(here, '..', '..');
const OUT = path.join(here, 'out');
// Set once the server listens: a free port, so scenes and other runs never meet on one.
let PORT = 0;
fs.mkdirSync(OUT, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
// Every persona picture, as SillyTavern would serve one: a solid blue square, so a screenshot shows
// what a ring or mark drawn over a real picture looks like.
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mO0ylvKgA0wMeAAg1MCAAg6AV0Hr2ovAAAAAElFTkSuQmCC', 'base64');
// Serves the extension under /ext/ and this folder at the root, and nothing
// else: a raw request for /ext/../../ must not read files outside the repo.
const inside = (root, file) => file === root || file.startsWith(root + path.sep);
const server = http.createServer((req, res) => {
    let url;
    try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
    if (url.startsWith('/thumb/') || url.startsWith('/characters/') || url.startsWith('/User Avatars/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PICTURE);
        return;
    }
    const file = url.startsWith('/ext/') ? path.resolve(EXT, `.${url.slice(4)}`)
        : (url === '/' || url === '/host.html') ? path.join(here, 'host.html')
            : path.resolve(here, `.${url}`);
    const allowed = url.startsWith('/ext/') ? inside(EXT, file) : inside(here, file);
    if (!allowed || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    // host.html?zoomable: the page as a browser set to force zoom treats it, the meta's zoom lock
    // ignored (Chrome's and Samsung Internet's accessibility setting).
    if (file === path.join(here, 'host.html') && /[?&]zoomable\b/.test(req.url)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(file, 'utf8').replace('maximum-scale=1.0, user-scalable=no, ', ''));
        return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
});

const failures = [];
// Every check run, for the count in the last line.
let checks = 0;
function expect(label, condition, detail) {
    checks += 1;
    if (!condition) failures.push(`${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
}

const ALICE = '1700000000000-alice.png';
const ctxEval = page => page.evaluate(() => window.SillyTavern.getContext());

// 페르소나 and 언어별 이름 are always in the edit tab as folded title lines (0.4.6), outside
// [설정]: a tap on one opens it, and the tour leaves it open for the steps that follow.
const PINNED = ['페르소나', '언어별 이름'];
async function tapFold(page, title) {
    const head = page.locator('.pm-manager-fold > .pm-manager-rowhead > .pm-manager-rowname', { hasText: title }).first();
    if (PINNED.includes(title) && (await head.getAttribute('aria-expanded')) === 'true') return;
    await head.click();
}

// The edit tab's setting rows sit behind [설정] in its top row.
async function showFolds(page) {
    if (await page.locator('.pm-manager-fold:not(.pm-manager-pinned)').count()) return;
    await page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: /^설정$/ }).first().click();
    await page.waitForTimeout(120);
}

// The list's sort, view, select and group-assignment row sits behind [⋯] (0.4.4) and shuts with
// the panel; the tour opens it with the panel, as its checks reach for those controls.
async function openPanel(page, { tools = true } = {}) {
    await page.click('#pm-quickbar');
    await page.waitForTimeout(150);
    if (tools && !(await page.locator('.pm-quickbar-rosterhead-controls').count()) && await page.locator('.pm-quickbar-rostermore').count()) {
        await page.locator('.pm-quickbar-rostermore').click();
        await page.waitForTimeout(100);
    }
}

// The quick panel's heading of that name, the part that folds its group; and a button at its right end
// (quickbar.js versionActs), by what it does.
const foldOf = (page, title) => page.locator(`#pm-quickbar-panel [data-pm-tap="${title}"]`);
const versionAct = (page, name) => page.locator(`#pm-quickbar-panel [data-pm-act="${name}"]`);

// Opens a group if it is closed. The open state is a stored setting, so a
// second tap in a later scene would close what the first one opened.
async function ensureOpen(page, title) {
    const head = foldOf(page, title);
    // From its line a group folds once more before it opens.
    for (let tap = 0; tap < 2 && (await head.getAttribute('aria-expanded')) !== 'true'; tap++) {
        await head.click();
        await page.waitForTimeout(100);
    }
}

// 관리 시작 is its own group on an unmanaged persona, with no fold to open first. The version rows
// the later steps tap are then opened for good (the stored fold), as a user's own tap would.
async function adopt(page) {
    const row = page.locator('.pm-quickbar-row', { hasText: '관리 시작' }).first();
    if (await row.count()) { await row.click(); await page.waitForTimeout(150); }
    const head = foldOf(page, '버전');
    if (!(await head.count())) return;
    // After a start the rows show for that panel only; a tap or two on the head close them, the next
    // stores them open.
    for (let tap = 0; tap < 3; tap++) {
        const stored = await page.evaluate(() => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.quickVersionOpen === true);
        if (stored) break;
        await head.click();
        await page.waitForTimeout(100);
    }
}

// A screen of the open manager, by its tab.
async function showScreen(page, name) {
    const word = { compose: '편집', versions: '버전', history: '이력', assets: '에셋', labels: '그룹' }[name];
    await page.locator('.pm-manager-tab', { hasText: new RegExp(`^${word}$`) }).click();
}

// The current block's [편집] is the panel's one way into the manager (0.4.4); another tab is
// one more tap on the manager's own tab row.
async function openManager(page, tab = '편집') {
    // A closed manager leaves no panel behind, so a scene that goes back in opens the panel first.
    if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page);
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(250);
    if (tab !== '편집') {
        await page.locator('.pm-manager-tab', { hasText: tab }).click();
        await page.waitForTimeout(200);
    }
}

// A press that takes a human amount of time. Playwright's click is faster than
// a frame; the bugs this guards against only appear when a frame can pass
// between mousedown and mouseup.
async function slowClick(page, locator) {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(250);
}

// A press during which the screen is asked to redraw, as when an asset listing or a reply lands
// under the finger. The redraw has to wait, or the pressed control is rebuilt and the click is lost.
async function pressDuringRedraw(page, locator) {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(250);
}

// PW_CHANNEL=chrome or msedge runs on an installed browser, so the smoke works
// without downloading Playwright's own Chromium.
const LAUNCH = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};

/* A browser whose close is waited for two seconds: Chrome on Windows can take most of a minute to close, with the
   scene's result long known. The scene's process ends then, and Playwright ends the browser with it. */
async function launch() {
    const browser = await chromium.launch(LAUNCH);
    const close = browser.close.bind(browser);
    browser.close = () => Promise.race([close(), new Promise(resolve => setTimeout(resolve, 2000))]);
    return browser;
}

async function tour(width, label, light) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 600, isMobile: width < 600 });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    const shot = name => page.screenshot({ path: path.join(OUT, `${label}-${name}.png`) });

    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    if (light) await page.evaluate(() => document.body.classList.add('light'));
    await page.waitForTimeout(400);
    expect(`${label} icon mounted`, await page.evaluate(() => !!document.getElementById('pm-quickbar')));
    expect(`${label} chat tag rendered`, await page.evaluate(() => !!document.querySelector('#chat img.pm-asset')));
    const macros = await page.evaluate(() => ({ list: window.__macros.persona_assets?.(), prompt: window.__macros.persona_asset_prompt?.() }));
    expect(`${label} asset macro hides backups`, macros.list === 'Walk, 포즈 1.5', macros.list);
    expect(`${label} prompt macro expands`, macros.prompt?.includes('Walk, 포즈 1.5'));
    await shot('00-boot');

    // SillyTavern awaits each listener: a stalled asset listing holds a persona switch about a
    // second at most, and a normal one is in before the switch returns, macros included.
    const switchCheck = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        window.__spriteDelay = 2500;
        window.__selectAvatar('1700000000001-bob.png');
        const started = performance.now();
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, '1700000000001-bob.png');
        const slow = performance.now() - started;
        window.__spriteDelay = 0;
        await new Promise(resolve => setTimeout(resolve, 2700));
        // Back to Alice for the rest of the tour, read the moment the switch returns.
        window.__selectAvatar('1700000000000-alice.png');
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, '1700000000000-alice.png');
        const macro = window.__macros.persona_assets?.();
        await new Promise(resolve => setTimeout(resolve, 200));
        return { slow, macro };
    });
    expect(`${label} a stalled asset listing holds a persona event about a second at most`, switchCheck.slow < 1500, switchCheck.slow);
    expect(`${label} the asset macro follows a persona switch the moment it returns`, switchCheck.macro === 'Walk, 포즈 1.5', switchCheck.macro);

    /* Quick panel */
    // With no persona this panel can name, 관리 시작 is disabled and says why (0.3.16 let it be
    // tapped to no effect).
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        for (const n of document.querySelectorAll('#user_avatar_block [data-avatar-id]')) n.classList.remove('selected');
        window.__setName1('Nobody');
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });
    await openPanel(page);
    const noPersona = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.pm-quickbar-row')].find(node => node.textContent.includes('관리 시작'));
        return { disabled: !!row?.classList.contains('pm-disabled'), note: [...document.querySelectorAll('.pm-quickbar-note')].some(node => node.textContent.includes('페르소나 미확인')) };
    });
    expect(`${label} 관리 시작 is disabled with a reason when no persona is identified`, noPersona.disabled && noPersona.note, noPersona);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar('1700000000000-alice.png');
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });
    await page.waitForTimeout(100);
    await openPanel(page);
    expect(`${label} panel opens`, await page.evaluate(() => !!document.getElementById('pm-quickbar-panel')));
    await shot('01-panel');
    // [설명문 복사] in the current block: one tap, also before the persona is managed, and what it
    // takes is the prompt field of the persona in use.
    const copyButton = page.locator('.pm-quickbar-currentrow .pm-quickbar-btn', { hasText: '설명문 복사' });
    await page.evaluate(() => { window.__copied = null; window.__toasts.length = 0; });
    await copyButton.click();
    await page.waitForTimeout(100);
    const panelCopy = await page.evaluate(() => ({
        copied: window.__copied,
        stored: window.SillyTavern.getContext().powerUserSettings.persona_description,
        toasts: window.__toasts.map(t => t.join(': ')),
        line: document.querySelector('.pm-quickbar-current')?.textContent ?? '',
        aria: document.querySelector('.pm-quickbar-currentrow .pm-quickbar-btn')?.getAttribute('aria-label'),
    }));
    expect(`${label} the panel's [설명문 복사] copies the stored description`,
        panelCopy.copied === panelCopy.stored && panelCopy.stored.length > 0
        && panelCopy.toasts.some(t => t === `success: 복사 완료 (${[...panelCopy.stored].length}자)`), panelCopy);
    expect(`${label} an unmanaged persona's current line says 관리 전`,
        panelCopy.line.endsWith('관리 전') && panelCopy.aria === '현재 설명문 전체 복사', panelCopy);
    // No async clipboard (an insecure origin): a read-only field inside the open dialog is
    // selected and document.execCommand('copy') is called within the tap.
    const copyBox = await copyButton.boundingBox();
    const currentBox = await page.locator('.pm-quickbar-currentrow').boundingBox();
    expect(`${label} [설명문 복사] is one line, 36px tall, inside the current block`,
        copyBox.height >= 36 && copyBox.height < 60 && copyBox.x + copyBox.width <= currentBox.x + currentBox.width + 0.5, [copyBox, currentBox]);
    // Past the window in which the same toast is not shown twice (0.4.3).
    await page.waitForTimeout(2100);
    await page.evaluate(() => { window.__restoreClipboard = window.__clipboardOff(); window.__copied = null; window.__toasts.length = 0; });
    await copyButton.click();
    await page.waitForTimeout(100);
    const fallbackCopy = await page.evaluate(() => {
        window.__restoreClipboard();
        return {
            calls: window.__execCopies.splice(0),
            copied: window.__copied,
            stored: window.SillyTavern.getContext().powerUserSettings.persona_description,
            toasts: window.__toasts.map(t => t.join(': ')),
            leftover: document.querySelectorAll('dialog textarea[aria-hidden="true"]').length,
        };
    });
    expect(`${label} without the async clipboard the copy goes through a field in the dialog`,
        fallbackCopy.calls.length === 1 && fallbackCopy.calls[0].command === 'copy' && fallbackCopy.calls[0].tag === 'TEXTAREA'
        && fallbackCopy.calls[0].inHost && fallbackCopy.calls[0].text === fallbackCopy.stored
        && fallbackCopy.calls[0].selected === fallbackCopy.stored.length && fallbackCopy.copied === null
        && fallbackCopy.leftover === 0 && fallbackCopy.toasts.length === 1
        && fallbackCopy.toasts[0].startsWith(fallbackCopy.calls[0].result ? 'success: 복사 완료' : 'error: 복사 실패'), fallbackCopy);
    // An unmanaged persona shows 관리 시작 as its own group, with no fold to open first: the filled
    // start row, the mode select and one line saying what that mode does to the text.
    const adoptView = await page.evaluate(() => {
        const heads = [...document.querySelectorAll('.pm-quickbar-head')].map(node => node.textContent);
        const row = [...document.querySelectorAll('.pm-quickbar-row')].find(node => node.textContent.includes('관리 시작'));
        return {
            heads,
            folds: document.querySelectorAll('.pm-quickbar-foldhead, [data-pm-tap="버전"]').length,
            primary: !!row?.classList.contains('pm-quickbar-primary'),
            rows: [...document.querySelectorAll('.pm-quickbar-row')].filter(node => node.textContent.includes('관리 시작')).length,
            result: document.querySelector('.pm-quickbar-adoptresult')?.textContent ?? '',
        };
    });
    expect(`${label} an unmanaged persona shows 관리 시작 in place of the version and name folds`,
        adoptView.folds === 0 && adoptView.rows === 1 && adoptView.primary
        && !adoptView.heads.some(head => head.startsWith('버전') || head.startsWith('언어별 이름'))
        && adoptView.result === '설명문 전체를 전문 항목 하나에 배치. 글자 변경 없음', adoptView);
    // The default: the whole description in one 전문 item, divided by nothing.
    const modeSelect = page.locator('.pm-quickbar-adoptmode select');
    expect(`${label} the adopt mode is offered beside 관리 시작`, await modeSelect.count() >= 1);
    expect(`${label} the adopt mode starts on 전문`, (await modeSelect.first().inputValue()) === 'whole');
    await shot('01a-adopt-mode');
    // One tap starts it: a toast says so, and the version rows show without a tap on their head.
    await page.evaluate(() => { window.__toasts.length = 0; });
    await page.locator('.pm-quickbar-row', { hasText: '관리 시작' }).first().click();
    await page.waitForTimeout(150);
    const adopted = await page.evaluate(() => ({
        toasts: window.__toasts.map(t => t.join(': ')),
        versionOpen: document.querySelector('[data-pm-tap="버전"]')?.getAttribute('aria-expanded'),
        saveRow: [...document.querySelectorAll('.pm-quickbar-row')].some(node => node.textContent.includes('현재 구성을 버전으로 저장')),
        stored: window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.quickVersionOpen === true,
        empty: document.querySelectorAll('.pm-quickbar-panel .pm-empty').length,
    }));
    expect(`${label} 관리 시작 says it is done and shows the version rows for this panel only`,
        adopted.toasts.includes('success: 관리 시작 완료') && adopted.versionOpen === 'true' && adopted.saveRow && !adopted.stored
        && adopted.empty === 0, adopted);
    await adopt(page);
    const wholeRoot = await page.evaluate(() => window.SillyTavern.getContext().extensionSettings['persona-manager']);
    const wholeNames = (wholeRoot?.personas?.[ALICE] ?? wholeRoot?.personas?.['1700000000000-alice.png'])?.sections?.map(section => section.name);
    expect(`${label} adopt puts everything in one 전문 item by default`, JSON.stringify(wholeNames) === '["전문"]', wholeNames);
    const wholeText = (await ctxEval(page)).powerUserSettings.persona_descriptions[ALICE].description;
    expect(`${label} whole adopt leaves the description untouched`, wholeText === '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함', wholeText);
    await shot('01b-adopt-whole');
    // Dividing on adopt is a choice; the rest of the tour works on the divided persona.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await page.evaluate(async a => {
        const c = window.SillyTavern.getContext();
        const root = c.extensionSettings['persona-manager'];
        delete root.personas[a];
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    }, ALICE);
    await openPanel(page);
    await page.locator('.pm-quickbar-adoptmode select').first().selectOption('own');
    await page.waitForTimeout(150);
    expect(`${label} picking a mode beside 관리 시작 saves the setting`,
        (await ctxEval(page)).extensionSettings['persona-manager'].settings.adoptSplitMode === 'own');
    const ownResult = await page.locator('.pm-quickbar-adoptresult').first().textContent();
    expect(`${label} the result line follows the picked mode`, ownResult === '설명문의 제목과 순서 그대로 항목 구성. 글자 변경 없음', ownResult);
    await adopt(page);
    const root = await page.evaluate(() => window.SillyTavern.getContext().extensionSettings['persona-manager']);
    const alice = root?.personas?.[ALICE];
    const itemNames = (alice?.sections ?? []).map(section => section.name);
    expect(`${label} adopt keeps the description's own items and names`,
        alice?.headingFormat === 'own' && JSON.stringify(itemNames) === '["외모","성격"]', [alice?.headingFormat, itemNames]);
    const described = (await ctxEval(page)).powerUserSettings.persona_descriptions[ALICE].description;
    expect(`${label} adopt leaves the description untouched`, described === '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함', described);
    // A name confirmed blank is refused with a message; the box comes filled with the next free 버전 N.
    await page.evaluate(() => { window.__popupAnswers.push('   '); window.__toasts.length = 0; window.__lastPopup = null; });
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(200);
    const blankName = await page.evaluate(a => ({
        initial: window.__lastPopup?.initial,
        toasts: window.__toasts.map(t => t.join(': ')),
        versions: window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].versions.length,
    }), ALICE);
    expect(`${label} a blank version name is refused with a message and the box offers 버전 1`,
        blankName.initial === '버전 1' && blankName.versions === 0 && blankName.toasts.includes('info: 이름 입력 필요'), blankName);
    await page.evaluate(() => window.__popupAnswers.push('v1'));
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(200);
    expect(`${label} version saved`, (await ctxEval(page)).extensionSettings['persona-manager'].personas[ALICE].versions.length === 1);
    await shot('02-panel-versions');

    // A version applied over a combination that was never saved: one row brings that combination
    // back, and a combination whose choice has since been deleted says so and goes.
    const picksOf = () => page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        return { picks: { ...p.activePicks }, version: p.activeVersionId };
    }, ALICE);
    const savedPicks = await picksOf();
    await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        const sid = p.sections[0].id;
        p.variants[sid].push({ id: 'smoke-extra', name: '다른 머리', text: '붉은 머리', createdAt: 1, updatedAt: 1 });
        p.activePicks[sid] = 'smoke-extra';
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(150);
    const restoreRow = versionAct(page, 'restore');
    expect(`${label} nothing to restore before a version is applied`, await restoreRow.count() === 0);
    await page.locator('.pm-quickbar-vrow .pm-quickbar-row', { hasText: 'v1' }).first().click();
    await page.waitForTimeout(250);
    const appliedPicks = await picksOf();
    const restoreText = (await restoreRow.count()) ? `${await restoreRow.textContent()} | ${await restoreRow.getAttribute('aria-label')}` : '';
    expect(`${label} applying a version over an unsaved combination offers it back`,
        JSON.stringify(appliedPicks.picks) === JSON.stringify(savedPicks.picks) && restoreText === '직전 구성 복원 | 직전 구성 복원: v1 (수정 있음)',
        { appliedPicks, restoreText });
    await shot('02b-restore-previous');
    await page.evaluate(() => { window.__toasts.length = 0; });
    if (await restoreRow.count()) await restoreRow.first().click();
    await page.waitForTimeout(250);
    const restored = await picksOf();
    const restoredToasts = await page.evaluate(() => window.__toasts.map(t => t.join(': ')));
    expect(`${label} [직전 구성 복원] puts the unsaved combination back and goes`,
        Object.values(restored.picks).includes('smoke-extra') && restored.version === savedPicks.version
        && restoredToasts.includes('success: 직전 구성 복원 완료. 이미지는 유지') && await restoreRow.count() === 0,
        { restored, restoredToasts });
    await page.locator('.pm-quickbar-vrow .pm-quickbar-row', { hasText: 'v1' }).first().click();
    await page.waitForTimeout(250);
    await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        const sid = p.sections[0].id;
        p.variants[sid] = p.variants[sid].filter(variant => variant.id !== 'smoke-extra');
        window.__toasts.length = 0;
    }, ALICE);
    if (await restoreRow.count()) await restoreRow.first().click();
    await page.waitForTimeout(250);
    const goneCombo = await picksOf();
    const goneToasts = await page.evaluate(() => window.__toasts.map(t => t.join(': ')));
    expect(`${label} a combination with a deleted choice is refused, said and dropped`,
        JSON.stringify(goneCombo.picks) === JSON.stringify(savedPicks.picks)
        && goneToasts.includes('warning: 직전 구성 복원 불가. 삭제된 선택지 포함') && await restoreRow.count() === 0,
        { goneCombo, goneToasts });
    const backText = (await ctxEval(page)).powerUserSettings.persona_descriptions[ALICE].description;
    expect(`${label} the description is as it was after the restore round trip`, backText === '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함', backText);

    // The auto-name switch in this panel reaches the settings drawer's checkbox at once (0.3.16
    // saved it without telling the drawer).
    const drawerToggle = () => page.evaluate(() => document.querySelector('#persona-manager_settings .pm-settings-header')?.click());
    await drawerToggle();
    // The switch shows once a language name is registered; this one matches the current name, so
    // no automatic rename follows.
    const setNames = names => page.evaluate(([a, n]) => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].names = n;
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, names]);
    await setNames({ ko: 'Alice' });
    await page.waitForTimeout(100);
    await ensureOpen(page, '언어별 이름');
    const autoRow = page.locator('.pm-quickbar-row', { hasText: '대화 언어에 맞춰 자동 적용' }).first();
    const autoSync = [];
    for (let i = 0; i < 2; i++) {
        await autoRow.click();
        await page.waitForTimeout(150);
        autoSync.push(await page.evaluate(() => [
            window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.autoLocalName,
            document.querySelector('#persona-manager_settings [data-pm-key="autoLocalName"]')?.checked,
        ]));
    }
    await drawerToggle();
    await setNames({});
    await page.waitForTimeout(100);
    expect(`${label} the panel's auto-name switch and the drawer's checkbox agree`,
        autoSync.every(([stored, shown]) => stored === shown) && autoSync[0][0] !== autoSync[1][0], autoSync);

    // A popup that throws is a cancel with a message, not an unhandled failure.
    await page.evaluate(() => { window.__popupFail = true; window.__toasts.length = 0; });
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(250);
    const popupFailed = await page.evaluate(a => ({
        toasts: window.__toasts.map(t => t.join(': ')),
        versions: window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].versions.length,
    }), ALICE);
    expect(`${label} a failing popup is reported and changes nothing`,
        popupFailed.versions === 1 && popupFailed.toasts.some(t => t.startsWith('error') && t.includes('확인 창 열기 실패')), popupFailed);

    // A label typed and added with a slow click: the blur-released redraw must
    // wait for the gesture.
    await page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: '그룹' }).click();
    await page.waitForTimeout(100);
    await page.locator('.pm-quickbar-row[data-pm-avatar]').first().click();
    await page.waitForTimeout(100);
    await page.fill('.pm-quickbar-newlabel-input', '친구');
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(50);
    await slowClick(page, page.locator('.pm-quickbar-newlabel .pm-quickbar-btn'));
    const labels = (await ctxEval(page)).extensionSettings['persona-manager'].labels;
    expect(`${label} slow click on [추가] creates the group`, labels.length === 1 && labels[0].members.includes(ALICE), labels);
    // The group toggle keeps its label and shows that it is on as pressed.
    const groupToggle = page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn[aria-pressed="true"]', { hasText: '그룹' });
    expect(`${label} the group toggle reads as pressed while on`, await groupToggle.count() === 1);
    // While on, a line under the controls says what a row tap does and carries the way out.
    await shot('03a-panel-group-mode');
    const modeLine = await page.evaluate(() => {
        const line = document.querySelector('.pm-quickbar-modeline');
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const end = line?.querySelector('.pm-quickbar-btn')?.getBoundingClientRect();
        return {
            hint: line?.querySelector('.pm-quickbar-note')?.textContent ?? '',
            end: line?.querySelector('.pm-quickbar-btn')?.textContent ?? '',
            inside: !!end && end.right <= panel.right + 0.5 && end.height < 60,
            toggle: document.querySelector('.pm-quickbar-rosterhead-controls .pm-quickbar-btn[aria-pressed="true"]')?.textContent,
        };
    });
    expect(`${label} group edit shows its hint and its own way out`,
        modeLine.hint === '그룹 지정 중: 페르소나 누르기 → 그룹 체크' && modeLine.end === '그룹 지정 종료' && modeLine.inside && modeLine.toggle === '그룹 지정', modeLine);
    await page.locator('.pm-quickbar-modeline .pm-quickbar-btn', { hasText: '그룹 지정 종료' }).click();
    await page.waitForTimeout(100);
    expect(`${label} [그룹 지정 종료] ends group edit`,
        await page.locator('.pm-quickbar-modeline').count() === 0 && await groupToggle.count() === 0 && await page.locator('.pm-quickbar-labeleditor').count() === 0);
    await shot('03-panel-group');

    await pressDuringRedraw(page, page.locator('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).first());
    expect(`${label} a button pressed while the panel redraws still works`, await page.locator('.pm-search-input').count() === 1);
    // After a lost tap the tour goes on, so the checks below still run.
    if (!(await page.locator('.pm-search-input').count())) {
        await page.locator('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).first().click();
        await page.waitForTimeout(100);
    }
    await page.fill('.pm-search-input', 'bob');
    await page.waitForTimeout(150);
    expect(`${label} search filters`, await page.locator('[data-pm-roster-list] [data-pm-avatar]').count() === 1);
    // With the keyboard up for the search field, a touch screen gives the panel the visible
    // height and drops the footer; put away (the field keeps its focus), both come back. There is
    // no keyboard here, so the visible height is set by hand.
    const room = await page.evaluate(async () => {
        const vv = window.visualViewport;
        const full = vv.height;
        const settle = () => new Promise(resolve => setTimeout(resolve, 150));
        const read = () => {
            const panel = document.getElementById('pm-quickbar-panel');
            return { typing: panel.classList.contains('pm-typing'), max: panel.style.maxHeight };
        };
        document.querySelector('.pm-search-input').focus();
        Object.defineProperty(vv, 'height', { configurable: true, get: () => Math.round(full * 0.55) });
        vv.dispatchEvent(new Event('resize'));
        await settle();
        const up = read();
        delete vv.height;
        vv.dispatchEvent(new Event('resize'));
        await settle();
        const down = { ...read(), focused: !!document.activeElement?.classList.contains('pm-search-input') };
        return { full, up, down };
    });
    if (width < 600) {
        expect(`${label} the keyboard up gives the panel the visible height`,
            room.up.typing && room.up.max === `${Math.round(room.full * 0.55) - 24}px`, room);
        expect(`${label} the keyboard put away brings the usual height back while the field keeps focus`,
            !room.down.typing && room.down.focused && room.down.max === `${Math.round(room.full * 0.7)}px`, room);
    } else {
        expect(`${label} a mouse screen keeps its layout while typing`, !room.up.typing, room);
    }
    await page.selectOption('.pm-quickbar-rosterhead-controls select >> nth=1', 'tilesNamed');
    await page.waitForTimeout(150);
    await shot('04-panel-tiles');
    const sortStyle = await page.evaluate(() => {
        const style = getComputedStyle(document.querySelector('.pm-quickbar-rosterhead-controls .pm-quickbar-sort'));
        return [style.borderTopLeftRadius, style.marginBottom, style.backgroundImage];
    });
    expect(`${label} panel selects are square, unmargined and show a caret`,
        sortStyle[0] === '0px' && sortStyle[1] === '0px' && /linear-gradient/.test(sortStyle[2]), sortStyle);
    // The caret leaves the roster selects room for every label (0.3.15 cut 오래전 만든 순 at
    // 411px), and every option, picked or not, takes the panel's colours over SillyTavern's.
    const sortRoom = await page.evaluate(() => [...document.querySelectorAll('.pm-quickbar-rosterhead-controls .pm-quickbar-sort')].map(select => {
        const style = getComputedStyle(select);
        const pen = document.createElement('canvas').getContext('2d');
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const colours = new Set([...select.options].map(option => { const s = getComputedStyle(option); return `${s.color}|${s.backgroundColor}`; }));
        return { cut: [...select.options].filter(option => pen.measureText(option.text).width > room + 0.5).map(option => option.text), colours: [...colours] };
    }));
    expect(`${label} every roster select label fits beside the caret`, sortRoom.every(select => select.cut.length === 0), sortRoom);
    expect(`${label} picked and unpicked options share the panel's colours`, sortRoom.every(select => select.colours.length === 1), sortRoom);
    const controls = await page.evaluate(() => { const c = document.querySelector('.pm-quickbar-rosterhead-controls'); return [c.scrollWidth, c.clientWidth]; });
    expect(`${label} roster controls fit on one line`, controls[0] <= controls[1], controls);
    // A picked tile's ring is a layer over its picture (0.3.15 drew it on the box, under the
    // picture).
    const selectToggle = page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: /^선택$/ });
    await selectToggle.click();
    await page.waitForTimeout(100);
    // The bulk bar: two fixed lines inside the panel, pinned while the list scrolls, its four
    // actions off until something is picked and on with the first pick, without a redraw.
    const bulkOf = () => page.evaluate(() => {
        const bar = document.querySelector('.pm-quickbar-bulk');
        if (!bar) return null;
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const rows = [...bar.querySelectorAll('.pm-quickbar-bulkrow')];
        const style = getComputedStyle(bar);
        return {
            rows: rows.map(row => [...row.querySelectorAll('.pm-quickbar-btn')].map(btn => btn.textContent)),
            oneLine: rows.every(row => {
                const tops = [...row.children].map(node => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2));
                return Math.max(...tops) - Math.min(...tops) <= 2;
            }),
            // Inside the panel, and no button pushed into its neighbour.
            inside: rows.every(row => [...row.children].every((node, i, all) => {
                const box = node.getBoundingClientRect();
                const next = all[i + 1]?.getBoundingClientRect();
                return box.right <= panel.right + 0.5 && (!next || box.right <= next.left + 0.5);
            })),
            sticky: style.position === 'sticky' && style.top === '0px' && !/rgba\(.*, 0(\.\d+)?\)$/.test(style.backgroundColor) && style.backgroundColor !== 'transparent',
            acts: [...bar.querySelectorAll('[data-pm-bulkact]')].map(btn => btn.disabled),
            count: bar.querySelector('.pm-quickbar-bulkcount')?.textContent,
        };
    });
    const bulkEmpty = await bulkOf();
    expect(`${label} the bulk bar is two fixed lines, pinned, with its actions off at no picks`,
        !!bulkEmpty && JSON.stringify(bulkEmpty.rows) === JSON.stringify([['전체 선택', '선택 종료'], ['태그 추가', '태그 삭제', '그룹에 넣기', '삭제']])
        && bulkEmpty.oneLine && bulkEmpty.inside && bulkEmpty.sticky && bulkEmpty.acts.length === 4 && bulkEmpty.acts.every(Boolean), bulkEmpty);
    await page.locator('.pm-quickbar-tile').first().click();
    await page.waitForTimeout(150);
    const bulkPicked = await bulkOf();
    expect(`${label} a pick turns the bulk actions on`,
        !!bulkPicked && bulkPicked.count === '1개 선택' && bulkPicked.acts.every(off => !off) && bulkPicked.oneLine && bulkPicked.inside, bulkPicked);
    const ring = await page.evaluate(() => {
        const box = document.querySelector('.pm-quickbar-tile.pm-picked .pm-quickbar-tileimgbox');
        if (!box) return null;
        const over = getComputedStyle(box, '::after');
        return { content: over.content, position: over.position, shadow: over.boxShadow, picture: !!box.querySelector('img') };
    });
    expect(`${label} a picked tile's ring is drawn over its picture`,
        !!ring && ring.picture && ring.content !== 'none' && ring.position === 'absolute' && /inset/.test(ring.shadow), ring);
    await shot('04b-tile-picked');
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: '선택 종료' }).click();
    await page.waitForTimeout(100);
    expect(`${label} [선택 종료] ends select mode and drops the picks`,
        await page.locator('.pm-quickbar-bulk').count() === 0 && await page.locator('.pm-picked').count() === 0
        && await page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn[aria-pressed="true"]', { hasText: /^선택$/ }).count() === 0);

    /* Manager: editor save with a slow click */
    await openManager(page);
    expect(`${label} manager opens`, await page.evaluate(() => !!document.getElementById('pm-manager-panel')));
    await shot('05-manager');
    // [설명문 복사] in the fixed header: the same text, from any tab, on one line with the picker and 닫기.
    await page.evaluate(() => { window.__copied = null; window.__toasts.length = 0; });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '설명문 복사' }).click();
    await page.waitForTimeout(100);
    const headerCopy = await page.evaluate(() => {
        const head = document.querySelector('.pm-manager-header').getBoundingClientRect();
        const boxes = [...document.querySelectorAll('.pm-manager-header > *')].map(n => n.getBoundingClientRect());
        return {
            copied: window.__copied,
            stored: window.SillyTavern.getContext().powerUserSettings.persona_description,
            toasts: window.__toasts.map(t => t.join(': ')),
            oneLine: boxes.every(r => r.top < boxes[0].bottom && r.bottom > boxes[0].top),
            inside: boxes.every(r => r.left >= head.left - 0.5 && r.right <= head.right + 0.5),
            ordered: boxes.every((r, i) => i === 0 || r.left >= boxes[i - 1].right),
            labels: [...document.querySelectorAll('.pm-manager-header > .pm-manager-btn')].map(n => n.textContent),
            nameShown: (el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)(document.querySelector('.pm-manager-header .pm-manager-name')),
        };
    });
    expect(`${label} the manager header's [설명문 복사] copies the stored description`,
        headerCopy.copied === headerCopy.stored && headerCopy.toasts.some(t => t.startsWith('success: 복사 완료')), headerCopy);
    expect(`${label} the manager header stays one line with the picker, 설명문 복사 and 닫기`,
        headerCopy.oneLine && headerCopy.inside && headerCopy.ordered && headerCopy.nameShown
        && JSON.stringify(headerCopy.labels) === '["설명문 복사","닫기"]', headerCopy);
    await pressDuringRedraw(page, page.locator('.pm-manager-tab', { hasText: '버전' }));
    expect(`${label} a tab pressed while the screen redraws still switches`, await page.locator('.pm-manager-tab-active', { hasText: '버전' }).count() === 1);
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await page.waitForTimeout(200);
    // The edit tab leads with one row of list actions; [설정] shows the setting rows under it.
    await showFolds(page);
    const composeOrder = await page.evaluate(() => {
        const body = document.querySelector('.pm-manager-tabbody');
        const list = body.querySelector('[data-pm-list="compose"]');
        const before = n => !!(n.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const pick = document.querySelector('.pm-manager-itempick');
        const row = pick.getBoundingClientRect();
        const kids = [...pick.children].map(n => n.getBoundingClientRect());
        return {
            top: [...body.firstElementChild.querySelectorAll('.pm-manager-btn')].map(n => n.textContent),
            folds: [...body.querySelectorAll(':scope > .pm-manager-fold:not(.pm-manager-pinned) .pm-manager-rowtop')].map(n => n.textContent),
            pinned: [...body.querySelectorAll(':scope > .pm-manager-pinned > .pm-manager-rowhead .pm-manager-rowtop')].map(n => n.textContent),
            foldsBeforeList: [...body.querySelectorAll(':scope > .pm-manager-fold')].every(n => before(n)),
            pickOneLine: kids.every(r => r.top < kids[0].bottom && r.bottom > kids[0].top && r.left >= row.left - 0.5 && r.right <= row.right + 0.5),
            pickInside: row.right <= panel.right + 0.5,
            editHeight: kids[kids.length - 1].height,
            pickInHead: !!pick.closest('.pm-manager-rowhead'),
            previews: [...document.querySelectorAll('.pm-manager-preview')].map(n => n.textContent),
        };
    });
    expect(`${label} the edit tab's top row holds every list action, [설정] shows four setting rows, and 페르소나 and 언어별 이름 are always there`,
        JSON.stringify(composeOrder.top) === '["검색","전문 편집","+ 항목 추가","설정"]' && composeOrder.foldsBeforeList
        && JSON.stringify(composeOrder.folds) === '["항목 정리","항목 제목","태그","프롬프트 배치"]'
        && JSON.stringify(composeOrder.pinned) === '["페르소나","언어별 이름"]', composeOrder);
    expect(`${label} an item's [편집] sits on the item's own line, with a body preview under it`,
        composeOrder.pickOneLine && composeOrder.pickInside && composeOrder.editHeight >= 36 && composeOrder.pickInHead
        && composeOrder.previews.length >= 2 && composeOrder.previews.every(text => text.trim() !== ''), composeOrder);
    // An item's name unfolds its choices only; move, rename and delete wait behind [⋯].
    const firstItem = page.locator('.pm-manager-section').first();
    await firstItem.locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(100);
    const afterName = { rows: await firstItem.locator('.pm-manager-variantrow').count(), drawer: await firstItem.locator('.pm-manager-expand').count() };
    await firstItem.locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
    await page.waitForTimeout(100);
    const afterMore = await firstItem.locator(':scope > .pm-manager-expand .pm-manager-btn').allTextContents();
    await firstItem.locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
    await page.waitForTimeout(100);
    expect(`${label} an item's name shows its choices without the delete drawer; [⋯] shows the drawer`,
        afterName.rows >= 1 && afterName.drawer === 0 && afterMore.includes('삭제') && afterMore.includes('이름 변경')
        && await firstItem.locator(':scope > .pm-manager-expand').count() === 0, { afterName, afterMore });
    await firstItem.locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(100);
    // [편집] on the item's own line opens the live body in one tap.
    await page.locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(100);
    expect(`${label} [편집] on an item row opens its live body in one tap`, await page.locator('.pm-manager-editor-text').count() === 1);
    const cleanEditor = await page.evaluate(() => ({
        line: document.querySelector('.pm-size-editor')?.textContent ?? '',
        primary: document.querySelector('[data-pm-save]')?.classList.contains('pm-manager-primary'),
        foot: [...document.querySelectorAll('.pm-manager-editorfoot .pm-manager-btn')].map(n => n.textContent),
    }));
    expect(`${label} an untouched editor shows no unsaved mark and offers 저장, 접기`,
        !cleanEditor.line.includes('저장 전 변경 있음') && cleanEditor.primary === false
        && JSON.stringify(cleanEditor.foot.filter(word => !word.startsWith('이력'))) === '["저장","새 선택지로 저장","접기"]', cleanEditor);
    await page.locator('.pm-manager-editor-text').pressSequentially('가');
    const dirtyEditor = await page.evaluate(() => ({
        line: document.querySelector('.pm-size-editor')?.textContent ?? '',
        primary: document.querySelector('[data-pm-save]')?.classList.contains('pm-manager-primary'),
        focused: document.activeElement?.classList.contains('pm-manager-editor-text'),
    }));
    expect(`${label} typing marks the size line and the save button without touching the field`,
        dirtyEditor.line.includes('저장 전 변경 있음') && dirtyEditor.primary === true && dirtyEditor.focused, dirtyEditor);
    await page.fill('.pm-manager-editor-text', '복사할 임시 본문');
    // Closing with only the editor unsaved asks nothing and keeps the text as a draft.
    await page.evaluate(() => { window.__lastPopup = null; window.__toasts.length = 0; });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    const closedDirty = await page.evaluate(() => ({
        open: !!document.getElementById('pm-manager-panel'),
        asked: !!window.__lastPopup,
        toasts: window.__toasts.map(t => t.join(': ')),
    }));
    expect(`${label} closing with unsaved editor typing asks nothing and says the draft is kept`,
        !closedDirty.open && !closedDirty.asked && closedDirty.toasts.some(t => t === 'info: 임시 편집 보관. 해당 선택지 [편집] → 이어서 편집'), closedDirty);
    // The close steps back to the quick panel the screen was opened from.
    await openManager(page);
    await page.locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(100);
    expect(`${label} the kept draft comes back in the editor`,
        await page.locator('.pm-manager-editor-text').inputValue() === '복사할 임시 본문'
        && await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '임시 편집 버리기' }).count() === 1);
    await page.fill('.pm-manager-editor-text', '새 본문입니다.');
    // The size line counts tokens asynchronously; the blocking counter is never called.
    await page.waitForTimeout(650);
    const sizeLine = await page.locator('.pm-size-editor').textContent();
    expect(`${label} the size line shows the asynchronous token count`, /토큰 3( · 저장 전 변경 있음)?$/.test(sizeLine ?? ''), sizeLine);
    expect(`${label} the blocking token counter is never called`, await page.evaluate(() => window.__syncTokenCalls ?? 0) === 0);
    // A counter that keeps failing is asked once per text, never in a loop, and the line stays.
    const failedCalls = await page.evaluate(() => { window.__tokenFail = true; return window.__asyncTokenCalls ?? 0; });
    await page.fill('.pm-manager-editor-text', '실패하는 계산기로 세는 본문.');
    await page.waitForTimeout(1200);
    const afterFail = await page.evaluate(() => { window.__tokenFail = false; return window.__asyncTokenCalls ?? 0; });
    expect(`${label} a failing token counter is not called in a loop`, afterFail - failedCalls <= 2, afterFail - failedCalls);
    expect(`${label} the size line keeps characters and bytes when tokens fail`, /^글자 /.test((await page.locator('.pm-size-editor').textContent()) ?? ''));
    await page.fill('.pm-manager-editor-text', '새 본문입니다.');
    await page.waitForTimeout(650);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(50);
    await page.evaluate(() => { window.__toasts.length = 0; });
    await slowClick(page, page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^저장$/ }));
    const after = await ctxEval(page);
    const savedSay = await page.evaluate(() => ({
        toasts: window.__toasts.map(t => t.join(': ')),
        line: document.querySelector('.pm-size-editor')?.textContent ?? '',
    }));
    expect(`${label} a saved body is confirmed by name and the unsaved mark goes`,
        savedSay.toasts.some(t => /^success: 외모 · .+ 저장 완료$/.test(t)) && !savedSay.line.includes('저장 전 변경 있음'), savedSay);
    expect(`${label} slow click on [저장] writes the body`, after.powerUserSettings.persona_description === '## 외모\n새 본문입니다.\n\n## 성격\n조용하고 침착함', after.powerUserSettings.persona_description);
    expect(`${label} singular and map agree`, after.powerUserSettings.persona_description === after.powerUserSettings.persona_descriptions[ALICE].description);
    await shot('06-editor-saved');
    // Ctrl+S saves from the editor.
    await page.fill('.pm-manager-editor-text', '새 본문입니다. 단축키');
    await page.locator('.pm-manager-editor-text').press('Control+s');
    await page.waitForTimeout(150);
    expect(`${label} Ctrl+S in the editor saves the body`,
        (await ctxEval(page)).powerUserSettings.persona_description.startsWith('## 외모\n새 본문입니다. 단축키\n'));
    await page.fill('.pm-manager-editor-text', '새 본문입니다.');
    await page.locator('.pm-manager-editor-text').press('Control+s');
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '접기' }).click();
    await page.waitForTimeout(100);

    for (const t of ['항목 정리', '항목 제목', '태그']) {
        await showFolds(page);
        await tapFold(page, t);
        await page.waitForTimeout(80);
    }
    await showFolds(page);
    await page.evaluate(() => { document.querySelector('.pm-manager-foldfirst')?.scrollIntoView({ block: 'start' }); });
    await page.waitForTimeout(80);
    await shot('07a-item-tools');
    for (const t of ['페르소나', '언어별 이름', '프롬프트 배치']) {
        await showFolds(page);
        await tapFold(page, t);
        await page.waitForTimeout(80);
    }
    await shot('07-folds');
    const toolsFold = await page.evaluate(() => {
        const fold = [...document.querySelectorAll('.pm-manager-fold')].find(n => n.querySelector('.pm-manager-rowtop')?.textContent === '항목 정리');
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const buttons = [...fold.querySelectorAll('.pm-manager-tools > .pm-manager-btn')];
        return {
            buttons: buttons.map(n => n.textContent),
            notes: [...fold.querySelectorAll('.pm-manager-tools > .pm-manager-hint')].map(n => n.textContent),
            inside: buttons.every(n => { const r = n.getBoundingClientRect(); return r.left >= panel.left && r.right <= panel.right + 0.5 && r.height >= 36; }),
        };
    });
    expect(`${label} 항목 정리 lists its four tools, each with a written note`,
        JSON.stringify(toolsFold.buttons) === '["기본 항목 채우기","제목별 분류","원래 항목으로 재구성","여러 항목 삭제"]'
        && toolsFold.notes.length === 4 && toolsFold.notes.every(Boolean) && toolsFold.inside, toolsFold);
    for (const t of ['항목 정리', '항목 제목', '태그']) {
        await showFolds(page);
        await tapFold(page, t);
        await page.waitForTimeout(80);
    }

    // A persona duplicate runs once however often it is tapped: while SillyTavern is asked, its
    // button says so and is disabled. The mock makes no persona, so the run ends in a refusal.
    const duplicateBtn = () => page.locator('.pm-manager-btn', { hasText: /^새 페르소나로 복제/ }).first();
    const duplicatesBefore = await page.evaluate(() => window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length);
    await duplicateBtn().click();
    await page.waitForFunction(() => [...document.querySelectorAll('.pm-manager-btn')].some(btn => btn.textContent === '새 페르소나로 복제 중'), null, { timeout: 3000 }).catch(() => {});
    const duringMint = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('.pm-manager-btn')].find(node => node.textContent.startsWith('새 페르소나로 복제'));
        return { label: btn?.textContent, disabled: !!btn?.disabled };
    });
    await duplicateBtn().click({ force: true });
    await page.waitForFunction(() => [...document.querySelectorAll('.pm-manager-btn')].some(btn => btn.textContent === '새 페르소나로 복제' && !btn.disabled), null, { timeout: 5000 }).catch(() => {});
    const duplicatesAfter = await page.evaluate(() => window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length);
    expect(`${label} a running duplicate shows it and takes no second tap`,
        duringMint.label === '새 페르소나로 복제 중' && duringMint.disabled && duplicatesAfter - duplicatesBefore === 1,
        { duringMint, runs: duplicatesAfter - duplicatesBefore });
    // Two taps in one task reach the button before it can be disabled: the lock itself turns the
    // second away.
    await page.evaluate(() => { window.__toasts.length = 0; });
    await page.evaluate(() => {
        const btn = [...document.querySelectorAll('.pm-manager-btn')].find(node => node.textContent === '새 페르소나로 복제');
        btn?.click();
        btn?.click();
    });
    // Read once the first run has sent its command and ended.
    await page.waitForFunction(n => window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length > n, duplicatesAfter, { timeout: 4000 }).catch(() => {});
    await page.waitForFunction(() => [...document.querySelectorAll('.pm-manager-btn')].some(btn => btn.textContent === '새 페르소나로 복제' && !btn.disabled), null, { timeout: 5000 }).catch(() => {});
    const doubled = await page.evaluate(() => ({
        runs: window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length,
        toasts: window.__toasts.map(t => t.join(': ')),
    }));
    expect(`${label} a second tap in the same moment is told the duplicate already runs`,
        doubled.runs - duplicatesAfter === 1 && doubled.toasts.some(t => t === 'info: 같은 작업 진행 중'), { ...doubled, before: duplicatesAfter });
    // Two runs at once raced their popups and could close the screen; the tour reopens it if so.
    const openAfterDouble = await page.evaluate(() => !!document.getElementById('pm-manager-panel'));
    expect(`${label} the manager stays open through a double tap`, openAfterDouble);
    if (!openAfterDouble) {
        await openPanel(page);
        await openManager(page);
        await showFolds(page);
        await tapFold(page, '페르소나');
        await page.waitForTimeout(100);
    }

    // A popup that fails while this screen is dropped for it (the mock's popups are divs) leaves
    // the screen open (0.3.17's first cut closed it: the drop's close event came after the raise).
    await page.evaluate(() => { window.__popupFail = true; window.__toasts.length = 0; });
    await page.locator('.pm-manager-btn', { hasText: '+ 항목 추가' }).first().click();
    await page.waitForTimeout(400);
    const afterFailedPopup = await page.evaluate(() => ({
        open: !!document.getElementById('pm-manager-panel'),
        toasts: window.__toasts.map(t => t.join(': ')),
    }));
    expect(`${label} a failed popup leaves the manager open`,
        afterFailedPopup.open && afterFailedPopup.toasts.some(t => t.includes('확인 창 열기 실패')), afterFailedPopup);
    // After a lost screen the tour goes on from a fresh one, so the checks below still run.
    if (!afterFailedPopup.open) {
        await openPanel(page);
        await openManager(page);
        await showFolds(page);
        await tapFold(page, '페르소나');
        await page.waitForTimeout(100);
    }

    /* Image replacement: the picked file is framed first, then written with the
       crop, and every picture of the persona follows at once. */
    const iconBefore = await page.evaluate(() => document.querySelector('#pm-quickbar .pm-quickbar-img')?.getAttribute('src'));
    await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 300; canvas.height = 200;
        canvas.getContext('2d').fillRect(0, 0, 300, 200);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const input = document.querySelector('.pm-manager-file');
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], 'new.png', { type: 'image/png' }));
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(900);
    expect(`${label} picked image opens the framing editor`, await page.locator('.pm-framing .pm-framing-frame').count() === 1);
    await shot('07b-framing-upload');
    await page.locator('.pm-framing .pm-manager-btn', { hasText: '현재 위치로 적용' }).click();
    await page.waitForTimeout(400);
    const uploads = await page.evaluate(() => window.__fetches.filter(u => u.startsWith('/api/avatars/upload')));
    expect(`${label} framed upload sends a crop`, uploads.some(u => u.includes('crop=')), uploads);
    expect(`${label} editor closes after the upload`, await page.locator('.pm-framing').count() === 0);
    const iconAfter = await page.evaluate(() => document.querySelector('#pm-quickbar .pm-quickbar-img')?.getAttribute('src'));
    expect(`${label} send-bar icon shows the new picture at once`, iconAfter && iconAfter !== iconBefore && iconAfter.includes('pmv='), [iconBefore, iconAfter]);
    const hostThumb = await page.evaluate(() => document.getElementById('host-alice-thumb')?.getAttribute('src'));
    expect(`${label} SillyTavern's own persona image follows`, hostThumb?.includes('pmv='), hostThumb);
    await page.locator('.pm-manager-btn', { hasText: /^전문 편집$/ }).first().click();
    await page.waitForTimeout(150);
    await shot('08-fulltext');
    // The view row: caption, the two views and, from three items on, the way to one. Each item's clear ends its own line over its box.
    const fullLayout = await page.evaluate(() => {
        const views = document.querySelector('.pm-full-views');
        const areas = [...document.querySelectorAll('.pm-full-text')];
        const clears = [...document.querySelectorAll('.pm-full-itemline .pm-full-clear')];
        const all = document.querySelector('.pm-full-clearall .pm-manager-btn');
        const foot = document.querySelector('.pm-full .pm-manager-editorfoot');
        const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {
            views: [...views.children].filter(n => n.tagName !== 'SELECT').map(n => n.textContent),
            clears: clears.length,
            areas: areas.length,
            clearsOver: clears.every((btn, i) => after(btn, areas[i]) && btn.getBoundingClientRect().bottom <= areas[i].getBoundingClientRect().top + 1),
            sticky: getComputedStyle(views).position === 'sticky',
            headButtons: document.querySelectorAll('.pm-full-itemhead .pm-manager-btn').length,
            allLast: !!all && after(areas[areas.length - 1], all) && after(all, foot),
        };
    });
    expect(`${label} the full-text view row holds the caption and both views only`,
        JSON.stringify(fullLayout.views) === '["보기","항목별","전문"]' && fullLayout.sticky, fullLayout);
    expect(`${label} each item's 비우기 ends its line over the box, and 전체 비우기 is under the last one`,
        fullLayout.clears === fullLayout.areas && fullLayout.clearsOver && fullLayout.headButtons === 0 && fullLayout.allLast, fullLayout);
    // The size line counts the unsaved bodies.
    const firstBox = page.locator('.pm-full-text').first();
    const firstValue = await firstBox.inputValue();
    await firstBox.fill(`${firstValue} PM-COPY`);
    await page.waitForTimeout(650);
    const fullCopy = await page.evaluate(() => ({ line: document.querySelector('.pm-size-full')?.textContent ?? '' }));
    expect(`${label} the full-text size line counts unsaved typing`, fullCopy.line.includes('저장 전 변경 1건'), fullCopy);
    await firstBox.fill(firstValue);
    await page.waitForTimeout(650);
    expect(`${label} the full-text unsaved mark goes when the text is put back`,
        !((await page.locator('.pm-size-full').textContent()) ?? '').includes('저장 전 변경'));
    // The joined view: edited as one text, saved back into the items along the title lines.
    await page.locator('.pm-full .pm-manager-actions .pm-manager-btn', { hasText: /^전문$/ }).click();
    await page.waitForTimeout(150);
    const raw = page.locator('.pm-full-raw-text');
    expect(`${label} joined full text is an editable box`, await raw.count() === 1);
    if (await raw.count() === 1) {
        const before = await raw.inputValue();
        const readDescription = () => page.evaluate(a => window.SillyTavern.getContext().powerUserSettings.persona_descriptions[a].description, ALICE);
        await raw.fill(`${before}\nPM-SMOKE-RAW`);
        await shot('08b-fulltext-raw');
        await page.locator('.pm-full .pm-manager-editorfoot .pm-manager-btn', { hasText: '전체 저장' }).click();
        await page.waitForTimeout(250);
        const saved = await readDescription();
        expect(`${label} joined edit reaches the description`, saved.trimEnd().endsWith('PM-SMOKE-RAW'), saved);
        expect(`${label} joined view stays open after saving`, await page.locator('.pm-full-raw-text').count() === 1);
        // Titles stripped: the text cannot be divided, so the view keeps it rather than switch.
        const lines = before.split('\n');
        await page.locator('.pm-full-raw-text').fill(lines.filter((line, i) => i === 0 || !/^(##|\S+:$|<|\[)/.test(line.trim())).join('\n'));
        await page.locator('.pm-full .pm-manager-actions .pm-manager-btn', { hasText: '항목별' }).click();
        await page.waitForTimeout(150);
        expect(`${label} undividable joined text keeps the joined view`, await page.locator('.pm-full-raw-text').count() === 1);
        await page.locator('.pm-full-raw-text').fill(before);
        await page.locator('.pm-full .pm-manager-editorfoot .pm-manager-btn', { hasText: '전체 저장' }).click();
        await page.waitForTimeout(250);
        expect(`${label} joined edit undone`, (await readDescription()) === saved.replace(/\nPM-SMOKE-RAW\s*$/, ''), await readDescription());
        // Clear-all asks nothing; its undo brings the text back, even after a save.
        const kept = await readDescription();
        const fullBtn = text => page.locator('.pm-full .pm-manager-btn', { hasText: text });
        await fullBtn('전체 비우기').click();
        await page.waitForTimeout(150);
        expect(`${label} clear-all empties the joined box`, (await page.locator('.pm-full-raw-text').inputValue()) === '');
        await fullBtn('전체 저장').click();
        await page.waitForTimeout(250);
        expect(`${label} saved clear-all empties the description`, (await readDescription()) === '', await readDescription());
        await fullBtn('되돌리기').first().click();
        await page.waitForTimeout(150);
        expect(`${label} undo refills the joined box`, (await page.locator('.pm-full-raw-text').inputValue()) === kept);
        await shot('08c-fulltext-undo');
        await fullBtn('전체 저장').click();
        await page.waitForTimeout(250);
        expect(`${label} undone clear saves back`, (await readDescription()) === kept, await readDescription());
        expect(`${label} undo is spent once used`, await fullBtn('되돌리기').count() === 0);
        await page.locator('.pm-full .pm-manager-actions .pm-manager-btn', { hasText: '항목별' }).click();
        await page.waitForTimeout(150);
        expect(`${label} joined view returns to the item boxes`, await page.locator('.pm-full-raw-text').count() === 0);
        const boxes = () => page.locator('.pm-full-text').evaluateAll(areas => areas.map(area => area.value));
        const filled = await boxes();
        await page.locator('.pm-full .pm-manager-btn', { hasText: '전체 비우기' }).click();
        await page.waitForTimeout(150);
        expect(`${label} clear-all empties every item box`, (await boxes()).every(value => value === ''), await boxes());
        await page.locator('.pm-full .pm-manager-btn', { hasText: '되돌리기' }).first().click();
        await page.waitForTimeout(150);
        expect(`${label} undo refills every item box`, JSON.stringify(await boxes()) === JSON.stringify(filled), [filled, await boxes()]);
        // One item at a time; undo takes the clears back newest first.
        const clearItem = i => page.locator('.pm-full-clear').nth(i).click();
        await clearItem(0);
        await page.waitForTimeout(150);
        await clearItem(1);
        await page.waitForTimeout(150);
        const both = await boxes();
        expect(`${label} item clear empties only its own box`, both[0] === '' && both[1] === '' && both.slice(2).join() === filled.slice(2).join(), both);
        await shot('08d-fulltext-itemclear');
        await page.locator('.pm-full .pm-manager-btn', { hasText: '되돌리기 (2)' }).first().click();
        await page.waitForTimeout(150);
        const one = await boxes();
        expect(`${label} undo restores the newest item clear first`, one[0] === '' && one[1] === filled[1], one);
        await page.locator('.pm-full .pm-manager-btn', { hasText: '되돌리기' }).first().click();
        await page.waitForTimeout(150);
        expect(`${label} second undo restores the first item clear`, JSON.stringify(await boxes()) === JSON.stringify(filled), await boxes());
    }
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '목록으로' }).click();
    await page.waitForTimeout(100);

    for (const [i, name] of ['versions', 'history', 'assets', 'labels'].entries()) {
        await showScreen(page, name);
        await page.waitForTimeout(250);
        if (name === 'versions') { await page.locator('.pm-manager-version .pm-manager-rowname').first().click(); await page.waitForTimeout(150); }
        if (name === 'history') {
            // The tab opens on the choice changed last, its newest snapshot shown as a diff; times
            // are short (no year within this one, no seconds).
            const entered = await page.evaluate(a => {
                const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
                const select = document.querySelector('.pm-manager-tabbody select');
                return {
                    picked: select?.value ?? '',
                    snapshots: (p.history?.[select?.value] ?? []).length,
                    rows: document.querySelectorAll('.pm-manager-historyrow').length,
                    ticked: [...document.querySelectorAll('.pm-manager-historyrow .pm-check')].map(node => node.textContent.trim() !== ''),
                    detail: document.querySelectorAll('.pm-manager-historydetail').length,
                    times: [...document.querySelectorAll('.pm-manager-historytime')].map(node => node.textContent),
                    buttons: [...document.querySelectorAll('.pm-manager-historydetail .pm-manager-btn')].map(btn => btn.textContent),
                };
            }, ALICE);
            expect(`${label} the history tab opens on the choice changed last with its newest snapshot`,
                entered.picked !== '' && entered.snapshots > 0 && entered.rows === entered.snapshots && entered.ticked[0] === true
                && entered.detail === 1 && entered.times.every(t => /^\d\d-\d\d \d\d:\d\d$/.test(t)), entered);
            // A choice the user cleared stays cleared across draws.
            await page.locator('.pm-manager-tabbody select').first().selectOption({ index: 0 });
            await page.waitForTimeout(150);
            await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
            await page.waitForTimeout(150);
            expect(`${label} a cleared history choice is not picked again by a redraw`,
                await page.locator('.pm-manager-tabbody select').first().inputValue() === '');
            await page.locator('.pm-manager-tabbody select').first().selectOption(entered.picked);
            await page.waitForTimeout(150);
            const row = page.locator('.pm-manager-historyrow').first();
            if (await row.count()) { await row.click(); await page.waitForTimeout(150); }
        }
        await shot(`1${i}-${name}`);
    }

    /* Versions tab: the save button leads, [적용] says what it did, and a version applied over a
       combination that was never saved offers that combination back. The extra choice carries
       the live body, so the description reads the same in every state. */
    await page.locator('.pm-manager-tab').nth(1).click();
    await page.waitForTimeout(250);
    const versionsTop = await page.evaluate(() => {
        const body = document.querySelector('.pm-manager-tabbody');
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const buttons = [...body.querySelectorAll(':scope > .pm-manager-actions > .pm-manager-btn, :scope > .pm-manager-actionswrap .pm-manager-btn')];
        const list = body.querySelector('[data-pm-list="versions"]');
        return {
            labels: buttons.map(btn => btn.textContent),
            primary: buttons[0]?.classList.contains('pm-manager-primary') ?? false,
            notes: [...body.querySelectorAll(':scope > .pm-manager-note, :scope > .pm-manager-appliedline > .pm-manager-note')].map(node => node.textContent),
            aboveList: buttons.every(btn => btn.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING),
            inside: buttons.every(btn => btn.getBoundingClientRect().right <= panel.right + 0.5),
            oneLine: buttons.every(btn => btn.getBoundingClientRect().height < 60),
            band: getComputedStyle(document.querySelector('.pm-manager-panel .pm-band')).display,
        };
    });
    expect(`${label} the versions tab leads with the save button, the applied version and the revise entry`,
        JSON.stringify(versionsTop.labels) === JSON.stringify(['현재 구성을 버전으로 저장', '검색', '일부 수정 후 새 버전 저장'])
        && versionsTop.primary && versionsTop.notes[0] === '적용 버전: v1' && versionsTop.notes.length === 1
        && versionsTop.aboveList && versionsTop.inside && versionsTop.oneLine, versionsTop);
    expect(`${label} the section band shows on a desktop only`, versionsTop.band === (width <= 480 ? 'none' : 'flex'), versionsTop.band);
    const comboBefore = await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        const before = { picks: { ...p.activePicks }, version: p.activeVersionId };
        const sid = p.sections[0].id;
        const live = p.variants[sid].find(v => v.id === p.activePicks[sid]);
        p.variants[sid].push({ id: 'smoke-same', label: '같은 본문', text: live?.text ?? '', createdAt: 1, updatedAt: 1 });
        p.activePicks[sid] = 'smoke-same';
        window.__toasts.length = 0;
        document.dispatchEvent(new CustomEvent('pm:changed'));
        return before;
    }, ALICE);
    await page.waitForTimeout(200);
    const restoreBtn = page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: '직전 구성 복원' });
    const appliedNote = () => page.locator('.pm-manager-appliedline > .pm-manager-note').textContent();
    expect(`${label} an unsaved combination is named as modified and offers no restore yet`,
        await appliedNote() === '적용 버전: v1 (수정 있음)' && await restoreBtn.count() === 0, await appliedNote());
    await page.locator('.pm-manager-version', { hasText: 'v1' }).first().locator('.pm-manager-btn', { hasText: /^적용$/ }).click();
    await page.waitForTimeout(300);
    const afterApply = await page.evaluate(a => ({
        picks: window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].activePicks,
        toasts: window.__toasts.map(t => t.join(': ')),
    }), ALICE);
    const restoreLabel = (await restoreBtn.count()) ? await restoreBtn.first().getAttribute('aria-label') : '';
    expect(`${label} applying a version in the manager says so and offers the unsaved combination back`,
        JSON.stringify(afterApply.picks) === JSON.stringify(comboBefore.picks) && afterApply.toasts.includes('success: 버전 "v1" 적용 완료')
        && restoreLabel === '직전 구성 복원: v1 (수정 있음)' && await appliedNote() === '적용 버전: v1', { afterApply, restoreLabel });
    // The toast starts under the sticky header and tabs, clear of their buttons.
    const toastPlace = await page.evaluate(() => {
        const box = document.getElementById('toast-container');
        const body = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect();
        return { inHost: !!box.closest('#pm-manager-host'), top: box.getBoundingClientRect().top, stickyBottom: body.top, toasts: box.children.length };
    });
    expect(`${label} manager toasts start where the body starts, under any rows above it`,
        toastPlace.inHost && toastPlace.toasts > 0 && toastPlace.top >= toastPlace.stickyBottom, toastPlace);
    await shot('11a-versions-restore');
    await page.evaluate(() => { window.__toasts.length = 0; });
    if (await restoreBtn.count()) await restoreBtn.first().click();
    await page.waitForTimeout(300);
    const afterRestore = await page.evaluate(a => ({
        pick: Object.values(window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].activePicks).includes('smoke-same'),
        toasts: window.__toasts.map(t => t.join(': ')),
    }), ALICE);
    expect(`${label} the manager's restore puts the unsaved combination back and goes`,
        afterRestore.pick && afterRestore.toasts.includes('success: 직전 구성 복원 완료. 이미지는 유지') && await restoreBtn.count() === 0, afterRestore);
    // Back to the saved combination, without the extra choice.
    await page.evaluate(([a, before]) => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        const sid = p.sections[0].id;
        p.variants[sid] = p.variants[sid].filter(v => v.id !== 'smoke-same');
        p.activePicks = before.picks;
        p.activeVersionId = before.version;
        window.__toasts.length = 0;
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, comboBefore]);
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-tab', { hasText: /^에셋$/ }).click();
    await page.waitForTimeout(250);
    expect(`${label} asset rows exclude the backup`, await page.locator('.pm-manager-assetrow').count() === 2);

    // A replacement picture picked and not applied is asked about before another persona opens,
    // and does not wait to reappear on the way back (0.3.16 kept it, unseen).
    await page.locator('.pm-manager-tab').nth(0).click();
    await page.waitForTimeout(200);
    await tapFold(page, '페르소나');
    await page.waitForTimeout(100);
    await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 120; canvas.height = 80;
        canvas.getContext('2d').fillRect(0, 0, 120, 80);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const input = document.querySelector('input.pm-manager-file[accept="image/*"]:not([multiple])');
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], 'other.png', { type: 'image/png' }));
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(900);
    const framingOpened = await page.locator('.pm-framing .pm-framing-frame').count() === 1;
    const switchTo = async index => {
        await page.locator('.pm-manager-target').click();
        await page.waitForTimeout(150);
        await page.locator('.pm-manager-personarow').nth(index).click();
        await page.waitForTimeout(250);
    };
    await page.evaluate(() => { window.__lastPopup = null; });
    await switchTo(1);
    const asked = await page.evaluate(() => window.__lastPopup?.message?.textContent ?? String(window.__lastPopup?.message ?? ''));
    await switchTo(0);
    // A switch folds the persona box, which alone would hide the editor: it is opened again first.
    await tapFold(page, '페르소나');
    await page.waitForTimeout(150);
    const framingLeft = await page.locator('.pm-framing').count();
    expect(`${label} switching persona asks about a picked picture and drops it`,
        framingOpened && asked.includes('고른 이미지 버리고 다른 페르소나로 이동') && framingLeft === 0,
        { framingOpened, asked, framingLeft });

    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await shot('14-picker');
    // The picker marks the persona the chat uses; the tab row shows no tab as selected over it.
    const pickerMarks = await page.evaluate(() => ({
        used: [...document.querySelectorAll('.pm-manager-personarow')].filter(row => [...row.querySelectorAll('.pm-manager-count')].some(n => n.textContent === '사용 중')).map(row => row.querySelector('.pm-manager-name').textContent),
        tabs: document.querySelectorAll('.pm-manager-tab-active').length,
        toggle: [...document.querySelectorAll('.pm-manager-picker .pm-manager-btn')].map(btn => btn.textContent),
    }));
    expect(`${label} the picker marks the persona in use and names its delete mode`,
        JSON.stringify(pickerMarks.used) === '["Alice"]' && pickerMarks.tabs === 0 && pickerMarks.toggle.includes('여러 개 삭제'), pickerMarks);
    await page.locator('.pm-manager-personarow').nth(1).click();
    await page.waitForTimeout(200);
    /* A persona the chat does not use: the header says so, a banner offers the two ways to line
       them up, and [채팅에 사용] switches the chat without leaving the screen. */
    const notInUse = () => page.evaluate(() => {
        const banner = document.querySelector('.pm-manager-inuse');
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const head = document.querySelector('.pm-manager-header').getBoundingClientRect();
        const buttons = [...(banner?.querySelectorAll('.pm-manager-btn') ?? [])];
        const tops = buttons.map(btn => Math.round(btn.getBoundingClientRect().top));
        const subNode = document.querySelector('.pm-manager-targetsub');
        return {
            subWhole: !subNode || subNode.scrollHeight <= subNode.clientHeight + 1,
            name: document.querySelector('.pm-manager-target .pm-manager-name')?.textContent ?? '',
            sub: document.querySelector('.pm-manager-targetsub')?.textContent ?? '',
            text: banner?.querySelector('.pm-manager-banner-text')?.textContent ?? '',
            buttons: buttons.map(btn => btn.textContent),
            inside: buttons.every(btn => btn.getBoundingClientRect().right <= panel.right + 0.5),
            oneRow: tops.every(top => top === tops[0]),
            headerButtons: [...document.querySelectorAll('.pm-manager-header > .pm-manager-btn')].every(btn => {
                const r = btn.getBoundingClientRect();
                return r.right <= head.right + 0.5 && r.height >= 36 && r.height < 60;
            }),
        };
    });
    const other = await notInUse();
    expect(`${label} editing a persona the chat does not use says so and offers both ways out`,
        other.name === 'Bob' && other.sub === '편집 전용 (사용 중: Alice)' && other.text === '화면의 페르소나와 채팅에 사용 중인 페르소나 불일치'
        && JSON.stringify(other.buttons) === JSON.stringify(['채팅에 사용', '사용 중인 페르소나로 이동']) && other.inside && other.oneRow && other.headerButtons && other.subWhole, other);
    await shot('14a-not-in-use');
    await page.evaluate(() => { window.__toasts.length = 0; });
    await page.locator('.pm-manager-inuse .pm-manager-btn', { hasText: '채팅에 사용' }).click();
    await page.waitForFunction(() => window.__toasts.some(t => t[1].startsWith('페르소나 전환')), null, { timeout: 6000 }).catch(() => {});
    // SillyTavern's own switch ends in PERSONA_CHANGED; the mock's command moves the name only.
    await page.evaluate(async id => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar(id);
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, id);
    }, '1700000000001-bob.png');
    await page.waitForTimeout(250);
    const switched = await page.evaluate(() => ({
        name1: window.SillyTavern.getContext().name1,
        toasts: window.__toasts.map(t => t.join(': ')),
        open: !!document.getElementById('pm-manager-host'),
    }));
    const nowUsed = await notInUse();
    expect(`${label} [채팅에 사용] switches the chat to the persona on screen and keeps the screen`,
        switched.name1 === 'Bob' && switched.open && switched.toasts.includes('success: Bob(으)로 페르소나 전환 완료')
        && nowUsed.sub === '사용 중' && nowUsed.text === '' && nowUsed.name === 'Bob', { switched, nowUsed });
    // Back onto Alice for the scenes below; the screen stays on Bob, now the one not in use.
    await page.evaluate(async id => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar(id);
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, id);
    }, ALICE);
    await page.waitForTimeout(250);
    expect(`${label} the banner returns once the chat moves to another persona`, (await notInUse()).sub === '편집 전용 (사용 중: Alice)', await notInUse());
    await page.locator('.pm-manager-inuse .pm-manager-btn', { hasText: '사용 중인 페르소나로 이동' }).click();
    await page.waitForTimeout(250);
    const movedBack = await notInUse();
    expect(`${label} [사용 중인 페르소나로 이동] brings the screen onto the persona in use`,
        movedBack.name === 'Alice' && movedBack.sub === '사용 중' && movedBack.text === '', movedBack);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow').nth(1).click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    expect(`${label} closing the manager goes back to the chat, not to the panel`,
        await page.evaluate(() => !document.getElementById('pm-quickbar-panel') && !document.getElementById('pm-manager-panel')));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    expect(`${label} escape closes the panel`, await page.evaluate(() => !document.getElementById('pm-quickbar-panel')));

    /* Outside edit on a persona whose text sits in several items: each item takes
       its own part back, and an edit that lost a title is refused untouched. */
    await page.evaluate(() => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        for (const s of p.sections) p.variants[s.id][0].text = '';
        p.variants[p.sections[0].id][0].text = '검은 머리';
        p.variants[p.sections[1].id][0].text = '조용함';
        p.headingFormat = 'markdown';
        // v1 shows a picture of its own, so applying it writes the avatar.
        p.versions[0].avatarAsset = 'Walk';
        p.versions[0].avatarAssetExact = true;
        // The banner's manual buttons first; the automatic pass is driven below.
        c.extensionSettings['persona-manager'].settings.autoAbsorbOutside = false;
        window.__toasts.length = 0;
    });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await openPanel(page);
    await ensureOpen(page, '버전');
    await page.locator('.pm-quickbar-row', { hasText: 'v1' }).first().click();
    // The picture lands after the tap; the panel, which stays open, says so (0.3.16 said nothing).
    await page.waitForFunction(() => window.__toasts.some(t => t[0] === 'success' && t[1].startsWith('버전 이미지 적용 완료')), null, { timeout: 4000 }).catch(() => {});
    const applyToasts = await page.evaluate(() => window.__toasts.map(t => t.join(': ')));
    expect(`${label} a version's picture says when it is applied`, applyToasts.some(t => t.startsWith('success: 버전 이미지 적용 완료')), applyToasts);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const outside = async text => page.evaluate(async t => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.persona_descriptions['1700000000000-alice.png'].description = t;
        c.powerUserSettings.persona_description = t;
        await c.eventSource.emit(c.event_types.PERSONA_UPDATED, '1700000000000-alice.png');
    }, text);
    const liveTexts = () => page.evaluate(() => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        return p.sections.map(s => p.variants[s.id].find(v => v.id === p.activePicks[s.id])?.text ?? '');
    });
    const iconStatus = () => page.evaluate(() => {
        const btn = document.getElementById('pm-quickbar');
        return { status: btn?.dataset.pmStatus ?? null, title: btn?.title ?? '' };
    });
    expect(`${label} the icon carries no mark while nothing waits`, (await iconStatus()).status === null, await iconStatus());
    await outside('## 외모\n검은 머리\n\n성격 제목이 지워진 글');
    await page.waitForTimeout(100);
    // With the automatic pass off, a waiting outside edit marks the send-row icon.
    const waiting = await iconStatus();
    expect(`${label} an outside edit waiting marks the icon and says why`, waiting.status === 'diverged' && waiting.title.includes('SillyTavern 수정 대기'), waiting);
    await openPanel(page);
    await page.waitForTimeout(100);
    // A text that cannot be divided over the items: the absorb button is off before any tap and
    // the banner says why; the buttons name their direction and a line says what a restore keeps.
    const refusedBanner = await page.evaluate(() => {
        const banner = document.querySelector('.pm-quickbar-banner');
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const buttons = [...(banner?.querySelectorAll('.pm-quickbar-btn') ?? [])];
        return {
            text: banner?.querySelector('.pm-quickbar-banner-text')?.textContent ?? '',
            buttons: buttons.map(btn => [btn.textContent, btn.disabled]),
            notes: [...(banner?.querySelectorAll('.pm-quickbar-note') ?? [])].map(node => node.textContent),
            inside: buttons.every(btn => btn.getBoundingClientRect().right <= panel.right + 0.5),
        };
    });
    expect(`${label} an undividable outside edit turns absorb off and says why`,
        refusedBanner.text === 'SillyTavern에서 설명문 직접 수정. 관리자 내용과 불일치'
        && JSON.stringify(refusedBanner.buttons) === JSON.stringify([['관리자 내용 복원', false], ['SillyTavern 수정 가져오기', true], ['나중에', false]])
        && refusedBanner.notes.length === 2 && refusedBanner.notes[0].includes('항목별 가져오기 불가')
        && refusedBanner.notes[1] === '복원 시 SillyTavern 수정은 선택지로 보관' && refusedBanner.inside, refusedBanner);
    await shot('15a-diverged-refused');
    const refused = await liveTexts();
    expect(`${label} absorb refuses an edit that lost a title`, refused[0] === '검은 머리' && refused[1] === '조용함', refused);
    expect(`${label} a refused absorb keeps the banner`, await page.locator('.pm-quickbar-banner', { hasText: '직접 수정' }).count() === 1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await outside('## 외모\n검은 머리\n\n## 성격\n조용하고 다정함');
    await openPanel(page);
    await page.waitForTimeout(100);
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '가져오기' }).click();
    await page.waitForTimeout(200);
    const split = await liveTexts();
    expect(`${label} absorb gives every item its own part`, split[0] === '검은 머리' && split[1] === '조용하고 다정함', split);
    expect(`${label} a split absorb clears the banner`, await page.locator('.pm-quickbar-banner', { hasText: '직접 수정' }).count() === 0);
    expect(`${label} a taken-in edit clears the icon's mark`, (await iconStatus()).status === null, await iconStatus());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    /* Outside edit, absorbed into the item that holds the text */
    await page.evaluate(() => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        // One item holds everything, as after a whole-text adopt.
        for (const s of p.sections) p.variants[s.id][0].text = '';
        p.variants[p.sections[0].id][0].text = '원래 본문';
        p.headingFormat = 'none';
    });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await openPanel(page);
    await ensureOpen(page, '버전');
    await page.locator('.pm-quickbar-row', { hasText: 'v1' }).first().click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.persona_descriptions['1700000000000-alice.png'].description = '밖에서 고친 본문';
        c.powerUserSettings.persona_description = '밖에서 고친 본문';
        await c.eventSource.emit(c.event_types.PERSONA_UPDATED, '1700000000000-alice.png');
    });
    await openPanel(page);
    await page.waitForTimeout(100);
    expect(`${label} outside edit shows the banner`, await page.locator('.pm-quickbar-banner', { hasText: '직접 수정' }).count() === 1);
    await shot('15-diverged');
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '가져오기' }).click();
    await page.waitForTimeout(200);
    const absorbed = await page.evaluate(() => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        // The live pick of each item, in item order, with its index kept.
        return p.sections.map((s, i) => [i, p.variants[s.id].find(v => v.id === p.activePicks[s.id])?.text ?? '']).filter(([, t]) => t);
    });
    expect(`${label} absorb lands in the first item, which held the text`, absorbed.length === 1 && absorbed[0][0] === 0 && absorbed[0][1] === '밖에서 고친 본문', absorbed);
    expect(`${label} absorb clears the banner`, await page.locator('.pm-quickbar-banner', { hasText: '직접 수정' }).count() === 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    /* The same outside edit handled in the manager: its banner carries both buttons, absorb
       writes the text into the item, and a restore keeps the outside text as a choice. */
    const managerStore = await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        return JSON.stringify({ history: p.history ?? {}, log: p.log ?? [], variants: p.variants, headingFormat: p.headingFormat });
    }, ALICE);
    await outside('관리자에서 가져올 본문');
    await page.waitForTimeout(100);
    await openPanel(page);
    await openManager(page);
    const managerBanner = () => page.evaluate(() => {
        const banner = document.querySelector('#pm-manager-panel .pm-manager-banner.pm-manager-warn');
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const buttons = [...(banner?.querySelectorAll('.pm-manager-btn') ?? [])];
        return {
            text: banner?.querySelector('.pm-manager-banner-text')?.textContent ?? '',
            buttons: buttons.map(btn => [btn.textContent, btn.disabled]),
            hints: [...(banner?.querySelectorAll('.pm-manager-hint') ?? [])].map(node => node.textContent),
            inside: buttons.every(btn => btn.getBoundingClientRect().right <= panel.right + 0.5),
        };
    });
    const waitingInManager = await managerBanner();
    expect(`${label} the manager's outside-edit banner offers absorb and restore`,
        waitingInManager.text.startsWith('SillyTavern에서 설명문 직접 수정')
        && JSON.stringify(waitingInManager.buttons) === JSON.stringify([['SillyTavern 수정 가져오기', false], ['관리자 내용 복원', false]])
        && waitingInManager.inside, waitingInManager);
    await shot('15d-manager-diverged');
    await page.evaluate(() => { window.__toasts.length = 0; });
    await page.locator('#pm-manager-panel .pm-manager-banner .pm-manager-btn', { hasText: 'SillyTavern 수정 가져오기' }).click();
    await page.waitForTimeout(300);
    const managerAbsorbed = await page.evaluate(() => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        const sid = p.sections[0].id;
        return {
            text: p.variants[sid].find(v => v.id === p.activePicks[sid])?.text ?? '',
            toasts: window.__toasts.map(t => t.join(': ')),
            banner: document.querySelectorAll('#pm-manager-panel .pm-manager-banner.pm-manager-warn').length,
        };
    });
    expect(`${label} the manager's absorb takes the outside text into the item and says so`,
        managerAbsorbed.text === '관리자에서 가져올 본문' && managerAbsorbed.toasts.includes('success: SillyTavern 수정 가져오기 완료')
        && managerAbsorbed.banner === 0, managerAbsorbed);
    await outside('관리자에서 되돌릴 글');
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__toasts.length = 0; });
    await page.locator('.pm-manager-banner .pm-manager-btn', { hasText: '관리자 내용 복원' }).click();
    await page.waitForTimeout(300);
    const managerReverted = await page.evaluate(() => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        return {
            description: c.powerUserSettings.persona_descriptions['1700000000000-alice.png'].description,
            kept: Object.values(p.variants).flat().filter(v => v.text === '관리자에서 되돌릴 글').length,
            toasts: window.__toasts.map(t => t.join(': ')),
            banner: document.querySelectorAll('#pm-manager-panel .pm-manager-banner.pm-manager-warn').length,
        };
    });
    expect(`${label} the manager's restore writes its own text back and keeps the outside text as a choice`,
        managerReverted.description.includes('관리자에서 가져올 본문') && !managerReverted.description.includes('되돌릴 글')
        && managerReverted.kept === 1 && managerReverted.toasts.includes('success: 관리자 내용 복원 완료')
        && managerReverted.banner === 0, managerReverted);
    // A refused text turns the manager's absorb off, with the reason under the buttons.
    await page.evaluate(() => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        p.variants[p.sections[1].id][0].text = '조용함';
        p.headingFormat = 'markdown';
    });
    await outside('## 외모\n검은 머리\n\n성격 제목이 지워진 글');
    await page.waitForTimeout(250);
    const refusedInManager = await managerBanner();
    expect(`${label} the manager turns absorb off for an undividable text and says why`,
        JSON.stringify(refusedInManager.buttons) === JSON.stringify([['SillyTavern 수정 가져오기', true], ['관리자 내용 복원', false]])
        && refusedInManager.hints.length === 1 && refusedInManager.hints[0].includes('항목별 가져오기 불가') && refusedInManager.inside, refusedInManager);
    await shot('15e-manager-diverged-refused');
    // Restored once more, so no outside edit waits when the next scene starts.
    await page.locator('.pm-manager-banner .pm-manager-btn', { hasText: '관리자 내용 복원' }).click();
    await page.waitForTimeout(300);
    expect(`${label} the manager's restore clears a refused outside edit too`, (await managerBanner()).text === '', await managerBanner());
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    // The scenes below start from the records as they were.
    await page.evaluate(([a, stored]) => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        Object.assign(p, JSON.parse(stored));
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, managerStore]);

    /* Automatic pass: typing in SillyTavern's persona box reaches the items after a pause,
       and SillyTavern's text stays as typed. */
    await page.evaluate(() => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        c.extensionSettings['persona-manager'].settings.autoAbsorbOutside = true;
        p.variants[p.sections[0].id][0].text = '검은 머리';
        p.variants[p.sections[1].id][0].text = '조용함';
        p.headingFormat = 'markdown';
    });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await openPanel(page);
    await ensureOpen(page, '버전');
    await page.locator('.pm-quickbar-row', { hasText: 'v1' }).first().click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const typedInST = '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 다정함\n';
    // Two keystrokes' worth of events, as SillyTavern emits one per input.
    await outside('## 외모\n검은 머리, 큰\n\n## 성격\n조용함');
    await page.waitForTimeout(100);
    await outside(typedInST);
    await page.waitForTimeout(1000);
    const auto = await liveTexts();
    expect(`${label} an edit in SillyTavern reaches the items by itself`, auto[0] === '검은 머리, 큰 키' && auto[1] === '조용하고 다정함', auto);
    const stText = await page.evaluate(() => window.SillyTavern.getContext().powerUserSettings.persona_descriptions['1700000000000-alice.png'].description);
    expect(`${label} SillyTavern's text stays as typed`, stText === typedInST, stText);
    await openPanel(page);
    await page.waitForTimeout(100);
    expect(`${label} an absorbed edit shows no banner`, await page.locator('.pm-quickbar-banner', { hasText: '직접 수정' }).count() === 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await outside('## 외모\n검은 머리\n\n제목이 지워진 글');
    await page.waitForTimeout(1000);
    await openPanel(page);
    await page.waitForTimeout(100);
    expect(`${label} a refused automatic pass says why on the banner`, await page.locator('.pm-quickbar-banner', { hasText: '자동 반영 불가' }).count() === 1);
    expect(`${label} a refused automatic pass marks the icon`, (await iconStatus()).status === 'diverged', await iconStatus());
    // The message carries the reason, so no second line repeats it.
    const autoNotes = await page.locator('.pm-quickbar-banner .pm-quickbar-note').allTextContents();
    expect(`${label} a refused automatic pass states its reason once`, autoNotes.length === 1 && autoNotes[0] === '복원 시 SillyTavern 수정은 선택지로 보관', autoNotes);
    await shot('15c-auto-refused');
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '관리자 내용 복원' }).click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.autoAbsorbOutside = false; });

    /* Several items deleted at once; deleting all of them leaves one empty item */
    await openPanel(page);
    await openManager(page);
    await showFolds(page);
    await tapFold(page, '항목 정리');
    await page.waitForTimeout(100);
    await page.locator('.pm-manager-fold .pm-manager-btn', { hasText: '여러 항목 삭제' }).click();
    await page.waitForTimeout(150);
    const selectBar = await page.evaluate(() => {
        const bar = document.querySelector('[data-pm-item-select]');
        const list = document.querySelector('[data-pm-list="compose"]');
        return {
            sticky: !!bar && getComputedStyle(bar).position === 'sticky',
            aboveList: !!bar && !!(bar.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING),
        };
    });
    expect(`${label} 여러 항목 삭제 puts a sticky select bar above the list`, selectBar.sticky && selectBar.aboveList, selectBar);
    // The fold sits under the list, so the bar is pinned over scrolled rows: stuck in view, inside the panel.
    const stuck = await page.evaluate(() => {
        const scroll = document.querySelector('#pm-manager-panel .pm-scroll');
        const bar = document.querySelector('[data-pm-item-select]').getBoundingClientRect();
        const box = scroll.getBoundingClientRect();
        const state = { scrolled: scroll.scrollTop > 0, top: bar.top - box.top, visible: bar.top >= box.top - 0.5 && bar.bottom <= box.bottom };
        scroll.scrollTop = 0;
        return state;
    });
    expect(`${label} the select bar stays on screen where the list is scrolled`, stuck.visible, stuck);
    await page.waitForTimeout(100);
    const checks = page.locator('.pm-manager-selectrow[role="checkbox"]');
    const itemCount = await checks.count();
    const picked = () => page.locator('[data-pm-item-select] .pm-quickbar-bulkcount').innerText();
    const rowControls = await page.evaluate(() => [document.querySelectorAll('.pm-manager-section').length, document.querySelectorAll('.pm-manager-section :is(button, select)').length]);
    expect(`${label} select mode makes every item one row to pick, without its other controls`, itemCount >= 2 && rowControls[0] === itemCount && rowControls[1] === 0, { itemCount, rowControls });
    // The whole row is the switch, up to its edge.
    const checkTarget = await checks.first().boundingBox();
    expect(`${label} an item's row takes taps across at least 44px`, checkTarget.width >= 300 && checkTarget.height >= 44, checkTarget);
    await page.mouse.click(checkTarget.x + 4, checkTarget.y + checkTarget.height / 2);
    await page.waitForTimeout(150);
    expect(`${label} the bar counts the picked items`, await picked() === '1개 선택' && await checks.first().getAttribute('aria-checked') === 'true', await picked());
    // A search narrows select all to the items it shows (0.3.13 took every item from a stale draw).
    const lastName = await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        return p.sections[p.sections.length - 1].name;
    }, ALICE);
    await page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: /^검색$/ }).click();
    await page.waitForTimeout(150);
    await page.fill('.pm-manager-tabbody .pm-search-input', lastName);
    await page.waitForTimeout(150);
    const shown = await checks.count();
    expect(`${label} the search narrows the item list`, shown >= 1 && shown < itemCount, { shown, itemCount, lastName });
    // Select all under a search ticks the items shown and leaves the checks it hides (0.5.3).
    const unticked = await page.locator('.pm-manager-selectrow[aria-checked="false"]').count();
    await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).click();
    await page.waitForTimeout(150);
    expect(`${label} select all under a search adds the items shown and keeps the checks it hides`, await picked() === `${1 + unticked}개 선택`, { shown, unticked, picked: await picked() });
    await page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: '검색 닫기' }).click();
    await page.waitForTimeout(150);
    if (await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).count()) await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).click();
    await page.waitForTimeout(150);
    await shot('15b-item-select');
    // What the delete takes, for the undo below.
    const recordOf = () => page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas[a];
        return {
            names: p.sections.map(s => s.name),
            choices: Object.values(p.variants).reduce((sum, list) => sum + list.length, 0),
            history: Object.values(p.history ?? {}).reduce((sum, list) => sum + list.length, 0),
            text: c.powerUserSettings.persona_descriptions[a].description,
            lastLog: p.log[p.log.length - 1]?.kind,
        };
    }, ALICE);
    const undoBanner = () => page.evaluate(() => {
        const box = document.querySelector('.pm-manager-undo');
        if (!box) return null;
        const text = box.querySelector('.pm-manager-banner-text');
        const btn = box.querySelector('.pm-manager-btn');
        const b = box.getBoundingClientRect();
        const t = text.getBoundingClientRect();
        const r = btn.getBoundingClientRect();
        const group = document.querySelector('.pm-manager-body > .pm-manager-group');
        return {
            text: text.textContent,
            button: btn.textContent,
            oneLine: r.top < t.bottom && r.bottom > t.top,
            inside: r.right <= b.right + 0.5 && t.left >= b.left - 0.5 && t.right <= r.left + 0.5,
            height: r.height,
            aboveTab: !!group && !!(box.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING),
        };
    });
    const dropEveryItem = async () => {
        await page.locator('[data-pm-item-select] .pm-manager-btn', { hasText: /^삭제$/ }).click();
        await page.waitForTimeout(250);
    };
    const beforeDrop = await recordOf();
    await page.evaluate(() => { window.__toasts.length = 0; window.__lastPopup = null; });
    await dropEveryItem();
    // The delete can be taken back once: a banner over the tab body, with the items, their
    // choices, the history and the description all back after one tap.
    const dropAsked = await page.evaluate(() => window.__lastPopup?.message?.textContent ?? String(window.__lastPopup?.message ?? ''));
    expect(`${label} the delete question points at [삭제 취소]`, dropAsked.endsWith('직후 [삭제 취소] 가능') && !dropAsked.includes('불가'), dropAsked);
    const armed = await undoBanner();
    // The mock's toasts sit where the banner is drawn.
    await page.evaluate(() => { for (const toast of document.querySelectorAll('#toast-container .toast')) toast.remove(); });
    await shot('15ba-delete-undo');
    expect(`${label} a delete leaves a banner with [삭제 취소] over the tab body, on one line`,
        !!armed && armed.text === `항목 ${itemCount}개 삭제 완료` && armed.button === '삭제 취소' && armed.oneLine && armed.inside
        && armed.height >= 36 && armed.aboveTab, armed);
    await page.locator('.pm-manager-undo .pm-manager-btn', { hasText: '삭제 취소' }).click();
    await page.waitForTimeout(250);
    const undone = await recordOf();
    const undoToasts = await page.evaluate(() => window.__toasts.map(t => t.join(': ')));
    expect(`${label} [삭제 취소] brings back the items, choices, history and description`,
        JSON.stringify(undone.names) === JSON.stringify(beforeDrop.names) && undone.choices === beforeDrop.choices
        && undone.history === beforeDrop.history && undone.text === beforeDrop.text && undone.lastLog === 'undo-delete'
        && undoToasts.includes('success: 삭제 취소 완료') && await undoBanner() === null
        && await page.locator('.pm-manager-section').count() === itemCount, { beforeDrop, undone, undoToasts });
    // Deleted again for the rest of the tour; any other save then ends the offer.
    await showFolds(page);
    if (!(await page.locator('.pm-manager-fold .pm-manager-btn', { hasText: '여러 항목 삭제' }).count())) {
        await showFolds(page);
        await tapFold(page, '항목 정리');
        await page.waitForTimeout(100);
    }
    await page.locator('.pm-manager-fold .pm-manager-btn', { hasText: '여러 항목 삭제' }).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).click();
    await page.waitForTimeout(150);
    await dropEveryItem();
    const armedAgain = await undoBanner();
    const onlyItem = page.locator('.pm-manager-section').first();
    await onlyItem.locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
    await page.waitForTimeout(100);
    await page.evaluate(() => window.__popupAnswers.push('본문'));
    await onlyItem.locator(':scope > .pm-manager-expand .pm-manager-btn', { hasText: '이름 변경' }).click();
    await page.waitForTimeout(250);
    expect(`${label} another save after the delete takes the [삭제 취소] banner away`,
        !!armedAgain && await undoBanner() === null && (await recordOf()).lastLog === 'section-rename', armedAgain);
    if (await onlyItem.locator(':scope > .pm-manager-expand').count()) {
        await onlyItem.locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
        await page.waitForTimeout(100);
    }
    const afterDrop = await page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas[a];
        return { names: p.sections.map(s => s.name), text: c.powerUserSettings.persona_descriptions[a].description };
    }, ALICE);
    expect(`${label} deleting every item leaves one empty item`, afterDrop.names.length === 1 && afterDrop.names[0] === '본문' && afterDrop.text === '', afterDrop);
    expect(`${label} select mode ends after deleting`, await page.locator('.pm-manager-selectrow').count() === 0);
    // A write whose save would be refused changes nothing (0.3.13 changed the record, then refused).
    const beforeGone = await page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        window.__aliceName = c.powerUserSettings.personas[a];
        delete c.powerUserSettings.personas[a];
        window.__toasts.length = 0;
        return JSON.stringify(c.extensionSettings['persona-manager'].personas[a]);
    }, ALICE);
    await page.locator('.pm-manager-btn', { hasText: '+ 항목 추가' }).click();
    await page.waitForTimeout(150);
    const afterGone = await page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        const record = JSON.stringify(c.extensionSettings['persona-manager'].personas[a]);
        c.powerUserSettings.personas[a] = window.__aliceName;
        return { record, toasts: window.__toasts.map(t => t[1]) };
    }, ALICE);
    expect(`${label} a write refused for a persona gone from SillyTavern changes nothing`, afterGone.record === beforeGone, afterGone);
    expect(`${label} the refusal says why`, afterGone.toasts.some(t => t.includes('SillyTavern에 존재하지 않는 페르소나')), afterGone.toasts);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);

    /* A version deleted in the quick panel: a button in the heading's line takes it back, unless the record changed
       since */
    if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page);
    await ensureOpen(page, '버전');
    const versionsNow = () => page.evaluate(a => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].versions.map(v => v.name), ALICE);
    const dropPanelVersion = async name => {
        const line = page.locator('.pm-quickbar-vrow', { has: page.locator('.pm-quickbar-name', { hasText: name }) }).first();
        await line.locator('.pm-quickbar-vmore').click();
        await page.waitForTimeout(100);
        await page.locator('.pm-quickbar-vtools .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
        await page.waitForTimeout(250);
    };
    const undoRow = versionAct(page, 'undo');
    // Where the first version's row stands under its heading: no button in the heading's line moves it.
    const rowUnderHead = () => page.evaluate(() => Math.round(document.querySelector('.pm-quickbar-vrow').getBoundingClientRect().top
        - document.querySelector('[data-pm-tap="버전"]').closest('.pm-quickbar-head').getBoundingClientRect().top));
    await page.evaluate(() => window.__popupAnswers.push('취소 시험'));
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(200);
    const withVersion = await versionsNow();
    const rowBefore = [await rowUnderHead(), await page.locator('#pm-quickbar-panel [data-pm-act]').count()];
    await dropPanelVersion('취소 시험');
    const undoRowState = await page.evaluate(() => {
        const btn = document.querySelector('#pm-quickbar-panel [data-pm-act="undo"]');
        const head = btn?.closest('.pm-quickbar-head');
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const box = btn?.getBoundingClientRect();
        const word = head?.querySelector('.pm-quickbar-headlabel').getBoundingClientRect();
        return btn ? {
            text: btn.textContent, spoken: btn.getAttribute('aria-label'),
            oneLine: Math.abs((box.top + box.bottom) / 2 - (word.top + word.bottom) / 2) < 6,
            // Up to the heading's own gutter; on a desktop the panel ends a scrollbar further on.
            height: box.height, right: Math.round(head.getBoundingClientRect().right - box.right), inside: box.right <= panel.right,
        } : null;
    });
    const rowAfter = await rowUnderHead();
    await shot('02c-version-delete-undo');
    expect(`${label} a version deleted in the quick panel leaves [삭제 취소] in the version heading's line, and no row moves`,
        !(await versionsNow()).includes('취소 시험') && !!undoRowState && undoRowState.text === '삭제 취소' && undoRowState.spoken === '삭제 취소: 버전 "취소 시험"'
        && undoRowState.oneLine && undoRowState.height >= 34 && undoRowState.right === 12 && undoRowState.inside && rowAfter === rowBefore[0] && rowBefore[1] === 0, { undoRowState, rowBefore, rowAfter });
    await page.evaluate(() => { window.__toasts.length = 0; });
    await undoRow.click();
    await page.waitForTimeout(250);
    const versionBack = await versionsNow();
    expect(`${label} [삭제 취소] brings the version back and goes`,
        JSON.stringify(versionBack) === JSON.stringify(withVersion) && await undoRow.count() === 0
        && (await page.evaluate(() => window.__toasts.map(t => t.join(': ')))).includes('success: 삭제 취소 완료'), versionBack);
    // Deleted again, then the record changes behind the panel: the undo is refused and changes nothing.
    await dropPanelVersion('취소 시험');
    await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        window.__keptName = p.sections[0].name;
        p.sections[0].name = '바뀐 이름';
        window.__toasts.length = 0;
    }, ALICE);
    await undoRow.click();
    await page.waitForTimeout(250);
    const staleUndo = await page.evaluate(a => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a];
        const state = { name: p.sections[0].name, versions: p.versions.map(v => v.name), toasts: window.__toasts.map(t => t.join(': ')) };
        p.sections[0].name = window.__keptName;
        return state;
    }, ALICE);
    expect(`${label} [삭제 취소] is refused once the record changed after the delete`,
        staleUndo.name === '바뀐 이름' && !staleUndo.versions.includes('취소 시험') && await undoRow.count() === 0
        && staleUndo.toasts.includes('warning: 삭제 취소 불가. 삭제 후 다른 변경 있음'), staleUndo);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    /* Duplicate names without a direct source: every write locks */
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.personas['1700000000001-bob.png'] = 'Alice';
        document.getElementById('user_avatar_block').innerHTML = '';
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });
    await openPanel(page);
    expect(`${label} duplicate names lock editing`, await page.locator('.pm-quickbar-banner', { hasText: '이름이 같은' }).count() === 1);
    expect(`${label} locked editing marks the icon`, (await iconStatus()).status === 'ambiguous', await iconStatus());
    expect(`${label} switching stays enabled while locked`, await page.locator('[data-pm-roster-list] [data-pm-avatar]:not(.pm-disabled):not([disabled])').count() === 3);
    await shot('16-ambiguous');
    await page.keyboard.press('Escape');

    /* Read-only root from a newer build */
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.personas['1700000000001-bob.png'] = 'Bob';
        c.extensionSettings['persona-manager'].schemaVersion = 99;
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });
    await openPanel(page);
    expect(`${label} newer schema is read-only`, await page.locator('.pm-quickbar-banner', { hasText: '읽기 전용' }).count() === 1);
    expect(`${label} read-only data marks the icon`, (await iconStatus()).status === 'readOnly', await iconStatus());
    await shot('17-readonly');
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        c.extensionSettings['persona-manager'].schemaVersion = 3;
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });

    /* Greeting swipe after a rename: the baked {{user}} follows, the cat keeps
       her name because the card wrote it literally. */
    const greeting = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const saved = c.chat.splice(0, c.chat.length, {
            name: 'Char', is_user: false, mes: 'Hello Alice!', swipe_id: 0,
            swipes: ['Hello Alice!', 'Alice, welcome back. Alice the cat says hi.'], swipe_info: [{}, {}],
        });
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alicia';
        window.__setName1('Alicia');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        const first = window.SillyTavern.getContext().chat[0];
        first.swipe_id = 1;
        first.mes = first.swipes[1];
        await c.eventSource.emit(c.event_types.MESSAGE_SWIPED, 0);
        const result = { mes: first.mes, swipes: [...first.swipes] };
        c.chat.splice(0, c.chat.length, ...saved);
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alice';
        window.__setName1('Alice');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        return result;
    });
    expect(`${label} swiped greeting shows the current {{user}}`, greeting.mes === 'Alicia, welcome back. Alice the cat says hi.', greeting);
    expect(`${label} every greeting swipe follows the rename`, greeting.swipes[0] === 'Hello Alicia!', greeting);
    await page.waitForTimeout(200);

    /* A fresh chat as SillyTavern 1.19.1 keeps it: swipes hold the card's raw greetings, mes the
       resolved text. With a persona called "user" in the list (or "User", SillyTavern's default
       persona name), 0.3.22 turned {{user}} in the saved swipes into {{Alice}}. Swiped forward
       and back three times in SillyTavern's order (mock.js __showGreeting); the debounced sync
       runs too. After each swipe: the drawn text of message 0, mes (what the edit box opens with)
       and the stored swipes. */
    const rawGreeting = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const raw = ['Hello {{user}}!', '{{user}}, welcome back. Alice the cat says hi.'];
        const resolved = ['Hello Alice!', 'Alice, welcome back. Alice the cat says hi.'];
        const node = document.querySelector('#chat [mesid="0"] .mes_text');
        const shownBefore = node.textContent;
        const saved = c.chat.splice(0, c.chat.length, {
            name: 'Char', is_user: false, mes: resolved[0], swipe_id: 0,
            swipes: [...raw], swipe_info: [{}, {}],
        });
        node.textContent = resolved[0];
        c.powerUserSettings.personas['1700000000007-user.png'] = 'user';
        c.powerUserSettings.personas['1700000000006-user.png'] = 'User';
        const savesBefore = window.__chatSaves ?? 0;
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        await new Promise(r => setTimeout(r, 300));
        const seen = [];
        for (const id of [1, 0, 1, 0, 1, 0]) {
            await window.__showGreeting(id);
            await new Promise(r => setTimeout(r, 200));
            const first = window.SillyTavern.getContext().chat[0];
            seen.push({ id, mes: first.mes, shown: node.textContent, swipes: [...first.swipes] });
        }
        const saves = (window.__chatSaves ?? 0) - savesBefore;
        c.chat.splice(0, c.chat.length, ...saved);
        node.textContent = shownBefore;
        delete c.powerUserSettings.personas['1700000000007-user.png'];
        delete c.powerUserSettings.personas['1700000000006-user.png'];
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        return { seen, raw, resolved, saves };
    });
    expect(`${label} raw greeting swipes keep {{user}} through repeated swipes`,
        rawGreeting.seen.every(step => step.swipes.join('|') === rawGreeting.raw.join('|')), rawGreeting);
    expect(`${label} the shown greeting keeps the resolved name through repeated swipes`,
        rawGreeting.seen.every(step => step.mes === rawGreeting.resolved[step.id]), rawGreeting);
    expect(`${label} the drawn greeting shows the resolved name after every swipe`,
        rawGreeting.seen.length === 6 && rawGreeting.seen.every(step => step.shown === rawGreeting.resolved[step.id]), rawGreeting);
    expect(`${label} a fresh greeting is never rewritten or saved`, rawGreeting.saves === 0, rawGreeting);
    await page.waitForTimeout(200);

    /* A chat 0.3.22 damaged and the user then answered: opening it puts the macros back in the
       saved swipes and the name in the shown text, once; nothing is renamed. */
    const mended = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const raw = ['Hello {{user}}!', '{{user}}, welcome back. Alice the cat says hi.'];
        const damaged = ['Hello {{Alice}}!', '{{Alice}}, welcome back. Alice the cat says hi.'];
        const node = document.querySelector('#chat [mesid="0"] .mes_text');
        const shownBefore = node.textContent;
        const saved = c.chat.splice(0, c.chat.length,
            { name: 'Char', is_user: false, mes: damaged[0], swipe_id: 0, swipes: [...damaged], swipe_info: [{}, {}] },
            { name: 'Alice', is_user: true, mes: 'hi' },
            { name: 'Char', is_user: false, mes: 'Good to see you, Alice.' });
        node.textContent = damaged[0];
        // A persona event alone leaves an answered greeting as it is.
        await c.eventSource.emit(c.event_types.PERSONA_UPDATED);
        await new Promise(r => setTimeout(r, 300));
        const untouched = window.SillyTavern.getContext().chat[0].swipes.join('|') === damaged.join('|');
        const savesBefore = window.__chatSaves ?? 0;
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        await new Promise(r => setTimeout(r, 300));
        const first = window.SillyTavern.getContext().chat[0];
        const result = {
            untouched, mes: first.mes, shown: node.textContent, swipes: [...first.swipes], raw,
            reply: window.SillyTavern.getContext().chat[2].mes, saves: (window.__chatSaves ?? 0) - savesBefore,
        };
        c.chat.splice(0, c.chat.length, ...saved);
        node.textContent = shownBefore;
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        return result;
    });
    expect(`${label} an answered greeting waits for a chat open`, mended.untouched, mended);
    expect(`${label} opening a damaged chat puts {{user}} back in the saved swipes`,
        mended.swipes.join('|') === mended.raw.join('|'), mended);
    expect(`${label} the mended greeting shows the name and is saved once`,
        mended.mes === 'Hello Alice!' && mended.shown === 'Hello Alice!' && mended.saves === 1
        && mended.reply === 'Good to see you, Alice.', mended);
    await page.waitForTimeout(200);

    /* Message 0 open in SillyTavern's editor: the sync leaves the message and the edit box alone
       until the editor closes (MESSAGE_UPDATED). */
    const editing = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const node = document.querySelector('#chat [mesid="0"] .mes_text');
        const shownBefore = node.textContent;
        const saved = c.chat.splice(0, c.chat.length, { name: 'Char', is_user: false, mes: 'Hello Alice!' });
        node.textContent = '';
        const box = document.createElement('textarea');
        box.id = 'curEditTextarea';
        box.className = 'edit_textarea';
        box.value = 'Hello Alice! typed';
        node.append(box);
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alicia';
        window.__setName1('Alicia');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        await new Promise(r => setTimeout(r, 300));
        const during = { mes: window.SillyTavern.getContext().chat[0].mes, box: node.querySelector('.edit_textarea')?.value ?? null };
        // The edit is cancelled: SillyTavern redraws the message and announces it.
        node.textContent = 'Hello Alice!';
        await c.eventSource.emit(c.event_types.MESSAGE_UPDATED, 0);
        await new Promise(r => setTimeout(r, 300));
        const after = { mes: window.SillyTavern.getContext().chat[0].mes, shown: node.textContent };
        c.chat.splice(0, c.chat.length, ...saved);
        node.textContent = shownBefore;
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alice';
        window.__setName1('Alice');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        return { during, after };
    });
    expect(`${label} a greeting open in the editor is left alone with its edit box`,
        editing.during.mes === 'Hello Alice!' && editing.during.box === 'Hello Alice! typed', editing);
    expect(`${label} the greeting follows the rename once the editor closes`,
        editing.after.mes === 'Hello Alicia!' && editing.after.shown === 'Hello Alicia!', editing);
    await page.waitForTimeout(200);

    /* The home screen (no character, the assistant's English welcome) never renames the persona;
       the same text under an open character does, which shows the check was live. */
    const homeName = await page.evaluate(async alice => {
        const c = window.SillyTavern.getContext();
        const root = c.extensionSettings['persona-manager'];
        const persona = root.personas[alice];
        const namesBefore = persona.names;
        const logBefore = (persona.log ?? []).length;
        const welcome = 'Hello there! Welcome to SillyTavern. Connect to an API and pick a character to start chatting. '
            + 'You can also ask me anything about how this application works and I will do my best to help.';
        const saved = c.chat.splice(0, c.chat.length, { name: 'Assistant', is_user: false, is_system: false, mes: welcome });
        persona.names = { ko: 'Alice', en: 'Alicia' };
        root.settings.autoLocalName = true;
        const name = () => window.SillyTavern.getContext().powerUserSettings.personas[alice];
        window.__homeScreen = true;
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        await new Promise(r => setTimeout(r, 2300));
        const home = [name(), window.SillyTavern.getContext().name1];
        window.__homeScreen = false;
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        await new Promise(r => setTimeout(r, 2300));
        const open = [name(), window.SillyTavern.getContext().name1];
        root.settings.autoLocalName = false;
        persona.names = namesBefore;
        if (persona.log) persona.log.length = Math.min(persona.log.length, logBefore);
        c.chat.splice(0, c.chat.length, ...saved);
        c.powerUserSettings.personas[alice] = 'Alice';
        window.__setName1('Alice');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: alice });
        await c.eventSource.emit(c.event_types.CHAT_CHANGED);
        return { home, open };
    }, ALICE);
    expect(`${label} the home screen does not rename the persona`, homeName.home.join('|') === 'Alice|Alice', homeName);
    expect(`${label} an open English chat still applies the per-language name`, homeName.open.join('|') === 'Alicia|Alicia', homeName);
    await page.waitForTimeout(300);

    /* The persona in use under a temporary name (/persona-set mode=temp Foo): tapping its row
       sets the name again instead of a re-select SillyTavern 1.19.1 ignores. */
    await page.evaluate(async alice => {
        const c = window.SillyTavern.getContext();
        // The tile SillyTavern marks, so the persona in use is known by file (the list was emptied
        // by the duplicate-name scene above).
        const tile = document.createElement('div');
        tile.className = 'avatar-container selected';
        tile.dataset.avatarId = alice;
        tile.id = 'smoke-reselect-tile';
        document.getElementById('user_avatar_block').append(tile);
        window.__setName1('Foo');
        window.__toasts.length = 0;
        window.__slash.length = 0;
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    }, ALICE);
    await openPanel(page);
    // The tap closes the panel at once, before SillyTavern answers (0.4.3; the row's 전환 중
    // mark is checked where the panel stays open, in release043).
    const tapClosed = await page.evaluate(alice => {
        const row = [...document.querySelectorAll('#pm-quickbar-panel [data-pm-avatar]')].find(node => node.dataset.pmAvatar === alice);
        row?.click();
        return { found: !!row, open: !!document.getElementById('pm-quickbar-panel') };
    }, ALICE);
    expect(`${label} a tapped persona closes the panel at the tap, without waiting for the switch`,
        tapClosed.found && !tapClosed.open, tapClosed);
    await page.waitForTimeout(700);
    const reselect = await page.evaluate(() => ({
        name1: window.SillyTavern.getContext().name1,
        slash: [...window.__slash],
        toasts: window.__toasts.map(t => t.join(': ')),
        open: !!document.querySelector('.pm-quickbar-panel'),
    }));
    expect(`${label} tapping the persona in use brings its name back`,
        reselect.name1 === 'Alice' && reselect.slash.length === 1 && /^\/persona-set mode=temp /.test(reselect.slash[0])
        && !reselect.toasts.some(t => t.startsWith('error') || t.startsWith('warning')), reselect);
    if (reselect.name1 !== 'Alice') await page.evaluate(() => window.__setName1('Alice'));
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        document.getElementById('smoke-reselect-tile')?.remove();
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED);
    });
    await page.waitForTimeout(200);

    /* Persona delete: SillyTavern's own command, by avatar key, takes our record, recent-use entry
       and group places along. Throwaway personas, so the tour's own three stay. */
    const TEMPS = [['1700000000008-temp1.png', 'Temp One'], ['1700000000009-temp2.png', 'Temp Two']];
    const addTemps = (temps = TEMPS) => page.evaluate(async list => {
        const c = window.SillyTavern.getContext();
        const root = c.extensionSettings['persona-manager'];
        for (const [key, name] of list) {
            c.powerUserSettings.personas[key] = name;
            c.powerUserSettings.persona_descriptions[key] = { description: '', lorebook: '', title: '' };
            root.personas[key] = { sections: [], variants: {}, versions: [], tags: ['임시'], log: [{ at: 1, kind: 'persona-create', detail: name }] };
            root.lastUsed = { ...(root.lastUsed ?? {}), [key]: Date.now() };
        }
        if (root.labels?.[0]) root.labels[0].members = [...(root.labels[0].members ?? []), list[0][0]];
        await c.eventSource.emit(c.event_types.PERSONA_CREATED);
    }, temps);
    const tempState = () => page.evaluate(temps => {
        const c = window.SillyTavern.getContext();
        const root = c.extensionSettings['persona-manager'];
        return temps.map(([key]) => ({
            listed: Object.hasOwn(c.powerUserSettings.personas, key),
            record: Object.hasOwn(root.personas, key),
            used: Object.hasOwn(root.lastUsed ?? {}, key),
            grouped: (root.labels ?? []).some(entry => (entry.members ?? []).includes(key)),
        }));
    }, TEMPS);
    const gone = states => states.every(entry => !entry.listed && !entry.record && !entry.used && !entry.grouped);
    const lastAsked = () => page.evaluate(() => window.__lastPopup?.message?.textContent ?? '');

    // Quick panel: picked in select mode. A refused delete keeps everything; the next one takes
    // both, and select mode ends.
    await addTemps();
    await openPanel(page);
    const selectToggle2 = page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: /^선택$/ });
    await selectToggle2.click();
    await page.waitForTimeout(100);
    for (const [key] of TEMPS) {
        await page.locator(`[data-pm-roster-list] [data-pm-avatar="${key}"]`).first().click();
        await page.waitForTimeout(80);
    }
    // The bar's one [삭제] asks the range first (managed data only, or the personas too), then
    // the delete's own confirmation.
    const WHOLE = '페르소나까지 삭제 (복구 불가)';
    await page.evaluate(([key, range]) => { window.__deleteFail = key; window.__toasts.length = 0; window.__popupAnswers.push(range); }, [TEMPS[0][0], WHOLE]);
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
    await page.waitForFunction(() => window.__toasts.some(t => t[1].includes('삭제 실패')), null, { timeout: 6000 }).catch(() => {});
    const refusedOne = await tempState();
    const refusedToasts = await page.evaluate(() => { window.__deleteFail = null; return window.__toasts.map(t => t.join(': ')); });
    expect(`${label} a persona SillyTavern does not delete keeps its record and group place`,
        refusedOne[0].listed && refusedOne[0].record && refusedOne[0].grouped && gone([refusedOne[1]])
        && refusedToasts.includes('success: 페르소나 1개 삭제 완료') && refusedToasts.includes('error: 페르소나 1개 삭제 실패'),
        { refusedOne, refusedToasts });
    await addTemps([TEMPS[1]]);
    await page.waitForTimeout(150);
    if (!(await page.locator('.pm-quickbar-bulk').count())) { await selectToggle2.click(); await page.waitForTimeout(100); }
    for (const [key] of TEMPS) {
        if (!(await page.locator(`[data-pm-roster-list] [data-pm-avatar="${key}"].pm-picked`).count())) await page.locator(`[data-pm-roster-list] [data-pm-avatar="${key}"]`).first().click();
        await page.waitForTimeout(80);
    }
    // Managed data only: the range's first option. SillyTavern's persona stays; select mode ends.
    await page.evaluate(() => { window.__toasts.length = 0; window.__lastPopup = null; window.__slash.length = 0; });
    await page.locator(`[data-pm-roster-list] [data-pm-avatar="${TEMPS[1][0]}"]`).first().click();
    await page.waitForTimeout(80);
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
    await page.waitForFunction(() => window.__toasts.some(t => t[1].includes('관리 데이터 삭제 완료')), null, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(150);
    const dataOnly = await page.evaluate(([one, two]) => {
        const c = window.SillyTavern.getContext();
        const root = c.extensionSettings['persona-manager'];
        return {
            asked: window.__lastPopup?.message?.textContent ?? '',
            toasts: window.__toasts.map(t => t.join(': ')),
            listed: Object.hasOwn(c.powerUserSettings.personas, one),
            record: Object.hasOwn(root.personas, one),
            otherRecord: Object.hasOwn(root.personas, two),
            commands: window.__slash.filter(cmd => cmd.startsWith('/persona-delete')).length,
            bar: document.querySelectorAll('.pm-quickbar-bulk').length,
        };
    }, [TEMPS[0][0], TEMPS[1][0]]);
    expect(`${label} [삭제] with the first range deletes managed data only`,
        dataOnly.asked.startsWith('페르소나 1개의 관리 데이터 삭제') && dataOnly.toasts.includes('info: 페르소나 1개 관리 데이터 삭제 완료')
        && dataOnly.listed && !dataOnly.record && dataOnly.otherRecord && dataOnly.commands === 0 && dataOnly.bar === 0, dataOnly);
    await selectToggle2.click();
    await page.waitForTimeout(100);
    for (const [key] of TEMPS) {
        await page.locator(`[data-pm-roster-list] [data-pm-avatar="${key}"]`).first().click();
        await page.waitForTimeout(80);
    }
    await page.evaluate(range => { window.__toasts.length = 0; window.__lastPopup = null; window.__popupAnswers.push(range); }, WHOLE);
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
    await page.waitForFunction(() => window.__toasts.some(t => t[1].includes('삭제 완료')), null, { timeout: 6000 }).catch(() => {});
    // Select mode ends after the toast, in a later task.
    await page.waitForFunction(() => document.querySelector('.pm-quickbar-rosterhead-controls .pm-quickbar-btn[aria-pressed="true"]')?.textContent !== '선택', null, { timeout: 3000 }).catch(() => {});
    const quickDelete = await page.evaluate(() => ({
        asked: window.__lastPopup?.message?.textContent ?? '',
        toasts: window.__toasts.map(t => t.join(': ')),
        commands: window.__slash.filter(cmd => cmd.startsWith('/persona-delete')),
        selectOn: document.querySelector('.pm-quickbar-rosterhead-controls .pm-quickbar-btn[aria-pressed="true"]')?.textContent === '선택',
    }));
    expect(`${label} the quick panel deletes picked personas with their records, recent use and group places`,
        gone(await tempState()) && quickDelete.asked.startsWith('페르소나 2개 삭제: "Temp One", "Temp Two"')
        && quickDelete.toasts.includes('success: 페르소나 2개 삭제 완료') && !quickDelete.selectOn
        && quickDelete.commands.includes('/persona-delete persona="1700000000008-temp1.png" silent=true'),
        { state: await tempState(), quickDelete });
    await shot('19a-persona-delete-quick');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // Manager, the persona list's select mode.
    await addTemps();
    await openPanel(page);
    await openManager(page);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-picker .pm-manager-btn', { hasText: /^여러 개 삭제$/ }).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow', { hasText: 'Temp One' }).click();
    await page.waitForTimeout(150);
    const pickedRows = await page.locator('.pm-manager-personarow.pm-picked').count();
    // Select-all and the delete sit on rows of their own, never side by side.
    const deleteRows = await page.evaluate(() => {
        const find = text => [...document.querySelectorAll('.pm-manager-picker .pm-manager-btn')].find(btn => btn.textContent === text);
        const all = find('전체 선택')?.getBoundingClientRect();
        const del = find('페르소나 삭제')?.getBoundingClientRect();
        return { all: !!all, del: !!del, apart: !!all && !!del && del.top >= all.bottom };
    });
    expect(`${label} the picker keeps select-all and delete on separate rows`, deleteRows.apart, deleteRows);
    await shot('19b-persona-delete-picker');
    await page.locator('.pm-manager-picker .pm-manager-btn', { hasText: '페르소나 삭제' }).click();
    await page.waitForTimeout(900);
    const afterPicker = await tempState();
    expect(`${label} the manager's persona list picks and deletes a persona`, pickedRows === 1 && gone([afterPicker[0]]) && afterPicker[1].listed,
        { pickedRows, afterPicker });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // Manager, the persona on screen when it is the one in use: the question says so, and the
    // screen lands on the persona SillyTavern switches to.
    const activate = key => page.evaluate(async id => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar(id);
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, id);
    }, key);
    const openPersonaFold = () => tapFold(page, '페르소나');
    const screenName = () => page.evaluate(() => document.querySelector('.pm-manager-target .pm-manager-name')?.textContent ?? '');
    await activate(TEMPS[1][0]);
    await page.waitForTimeout(150);
    await openPanel(page);
    await openManager(page);
    await openPersonaFold();
    await page.evaluate(() => { window.__lastPopup = null; });
    await page.locator('.pm-manager-btn', { hasText: '현재 페르소나 삭제' }).click();
    await page.waitForTimeout(900);
    const activeAsked = await lastAsked();
    const landed = await screenName();
    // SillyTavern takes its first listed persona, whichever that is by now.
    const switchedTo = await page.evaluate(() => window.SillyTavern.getContext().name1);
    expect(`${label} deleting the persona in use says so and lands on the one SillyTavern switches to`,
        gone(await tempState()) && activeAsked.includes('사용 중인 페르소나 포함') && landed === switchedTo && landed !== 'Temp Two',
        { state: await tempState(), activeAsked, landed, switchedTo });

    // The screen moved on while a delete ran: it keeps its place and does not jump afterwards.
    await addTemps([TEMPS[0]]);
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow', { hasText: 'Temp One' }).click();
    await page.waitForTimeout(200);
    await openPersonaFold();
    await page.evaluate(() => { window.__deleteDelay = 1200; });
    await page.locator('.pm-manager-btn', { hasText: '현재 페르소나 삭제' }).click();
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow', { hasText: 'Bob' }).click();
    await page.waitForTimeout(1600);
    await page.evaluate(() => { window.__deleteDelay = 0; });
    const stayed = await screenName();
    expect(`${label} a screen moved on during a delete stays where it is`, gone(await tempState()) && stayed === 'Bob', { state: await tempState(), stayed });

    // A new persona comes from SillyTavern's own create command, with the default picture, not
    // as a duplicate carrying the screen's persona's picture (0.3.18 duplicated). From Alice, whose
    // screen has the persona fold (Bob is not managed).
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(200);
    await openPersonaFold();
    const duplicatesBeforeCreate = await page.evaluate(() => window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length);
    await page.evaluate(() => { window.__popupAnswers.push('New One'); window.__lastPopup = null; });
    await page.locator('.pm-manager-btn', { hasText: /^새 페르소나 생성$/ }).click();
    await page.waitForFunction(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas).includes('New One'), null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
    const created = await page.evaluate(n => {
        const c = window.SillyTavern.getContext();
        const key = Object.keys(c.powerUserSettings.personas).find(k => c.powerUserSettings.personas[k] === 'New One') ?? null;
        return {
            key,
            asked: window.__lastPopup?.message?.textContent ?? '',
            createCmd: window.__slash.includes('/persona-create name="New One" select=false'),
            duplicates: window.__slash.filter(cmd => cmd.startsWith('/persona-duplicate')).length - n,
            record: !!(key && c.extensionSettings['persona-manager'].personas[key]),
            screen: document.querySelector('.pm-manager-target .pm-manager-name')?.textContent ?? '',
        };
    }, duplicatesBeforeCreate);
    expect(`${label} a new persona is created fresh, with the default picture, and opens on screen`,
        !!created.key && created.createCmd && created.duplicates === 0 && created.record && created.screen === 'New One'
        && created.asked.includes('기본 이미지') && !created.asked.includes('이미지 복사'), created);

    // Names with backslashes, quotes and braces reach SillyTavern as typed (0.3.19 doubled every
    // backslash), read by the mock as SillyTavern's parser and macro code read them. Checked on
    // what each command received, as a later step could repair the stored name.
    const TRICKY = '¯\\_(ツ)_/¯ a\\"b {{user}} c\\{d} e|f end\\';
    const TRICKY2 = 'x\\y "z" {w} \\';
    const OFF_NAME = 'off\\{x} {y}\\';
    const keysNamed = name => page.evaluate(n => {
        const personas = window.SillyTavern.getContext().powerUserSettings.personas;
        return Object.keys(personas).filter(key => personas[key] === n);
    }, name);
    const received = command => page.evaluate(name => window.__received.filter(entry => entry.command === name), command);
    const dropPersonas = keys => page.evaluate(list => {
        const c = window.SillyTavern.getContext();
        for (const key of list) {
            delete c.powerUserSettings.personas[key];
            delete c.powerUserSettings.persona_descriptions[key];
            delete c.extensionSettings['persona-manager'].personas[key];
        }
    }, keys.filter(Boolean));
    const createNamed = async name => {
        await openPersonaFold();
        await page.evaluate(n => { window.__popupAnswers.push(n); }, name);
        await page.locator('.pm-manager-btn', { hasText: /^새 페르소나 생성$/ }).click();
        await page.waitForFunction(n => Object.values(window.SillyTavern.getContext().powerUserSettings.personas).includes(n), name, { timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(300);
    };
    const screenAlice = async () => {
        await page.locator('.pm-manager-target').click();
        await page.waitForTimeout(150);
        await page.locator('.pm-manager-personarow', { hasText: 'Alice' }).first().click();
        await page.waitForTimeout(200);
    };

    await createNamed(TRICKY);
    const [trickyKey = null] = await keysNamed(TRICKY);
    const trickyCreate = (await received('persona-create')).slice(-1)[0] ?? null;
    expect(`${label} a new persona's name with backslashes, quotes and braces arrives as typed`,
        !!trickyKey && trickyCreate?.args?.name === TRICKY && (await screenName()) === TRICKY,
        { trickyKey, trickyCreate, screen: await screenName() });

    // A duplicate copies the persona on screen, named by its file, while another persona is in
    // use (0.3.19 sent the name as an argument SillyTavern ignores, so it copied the one in use). Its own name,
    // offered in the one question, is on it at once.
    const keysBeforeCopy = await page.evaluate(() => Object.keys(window.SillyTavern.getContext().powerUserSettings.personas));
    await page.evaluate(() => { window.__duplicateWorks = true; });
    await openPersonaFold();
    await page.locator('.pm-manager-btn', { hasText: /^새 페르소나로 복제$/ }).first().click();
    await page.waitForFunction(n => Object.keys(window.SillyTavern.getContext().powerUserSettings.personas).length > n, keysBeforeCopy.length, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
    const copied = await page.evaluate(keys => {
        const c = window.SillyTavern.getContext();
        window.__duplicateWorks = false;
        const added = Object.keys(c.powerUserSettings.personas).filter(key => !keys.includes(key));
        return {
            added,
            names: added.map(key => c.powerUserSettings.personas[key]),
            got: window.__received.filter(entry => entry.command === 'persona-duplicate').slice(-1)[0] ?? null,
            inUse: c.name1,
        };
    }, keysBeforeCopy);
    expect(`${label} a duplicate copies the persona on screen, not the one in use`,
        copied.added.length === 1 && copied.names[0] === `${TRICKY} 복사본` && copied.got?.args?.persona === trickyKey
        && !!copied.inUse && copied.inUse !== TRICKY,
        copied);
    await dropPersonas([trickyKey, ...copied.added]);

    // With the macro engine off (the older macro code), braces are unescaped once on the way.
    await activate(ALICE);
    await page.waitForTimeout(150);
    await screenAlice();
    await page.evaluate(() => { window.SillyTavern.getContext().powerUserSettings.experimental_macro_engine = false; });
    await createNamed(OFF_NAME);
    await page.evaluate(() => { window.SillyTavern.getContext().powerUserSettings.experimental_macro_engine = true; });
    const [offKey = null] = await keysNamed(OFF_NAME);
    const offCreate = (await received('persona-create')).slice(-1)[0] ?? null;
    expect(`${label} with the macro engine off a name with braces still arrives as typed`,
        !!offKey && offCreate?.args?.name === OFF_NAME, { offKey, offCreate });
    await dropPersonas([offKey]);

    // A name with a macro marker would be stored as another name: refused before any command.
    await screenAlice();
    const createsBefore = (await received('persona-create')).length;
    await page.evaluate(() => { window.__toasts.length = 0; });
    await openPersonaFold();
    await page.evaluate(() => { window.__popupAnswers.push('Fan of <char>'); });
    await page.locator('.pm-manager-btn', { hasText: /^새 페르소나 생성$/ }).click();
    await page.waitForFunction(() => window.__toasts.some(t => t[1].includes('매크로 표기')), null, { timeout: 3000 }).catch(() => {});
    const markerRefusal = {
        toasts: await page.evaluate(() => window.__toasts.map(t => t.join(': '))),
        creates: (await received('persona-create')).length - createsBefore,
    };
    expect(`${label} a new persona name with a macro marker is refused before the command`,
        markerRefusal.creates === 0 && markerRefusal.toasts.includes('error: <USER>, <CHAR> 같은 매크로 표기가 든 이름이라 생성 불가'),
        markerRefusal);

    // A rename of the persona in use goes through SillyTavern's own command, by file name, and
    // lands without a switch (0.3.19's doubled backslash missed, and a switch repaired name1).
    await openPersonaFold();
    const receivedBeforeRename = await page.evaluate(() => window.__received.length);
    await page.evaluate(name => { window.__popupAnswers.push(name); }, TRICKY2);
    await page.locator('.pm-manager-valuerow', { has: page.locator('.pm-manager-picklabel', { hasText: '이름 수정' }) })
        .locator('.pm-manager-btn', { hasText: /^채팅$/ }).click();
    await page.waitForFunction(n => window.SillyTavern.getContext().name1 === n, TRICKY2, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
    const renamedInUse = await page.evaluate(([key, from]) => {
        const c = window.SillyTavern.getContext();
        const after = window.__received.slice(from);
        return {
            listed: c.powerUserSettings.personas[key],
            name1: c.name1,
            update: after.find(entry => entry.command === 'persona-update') ?? null,
            switches: after.filter(entry => entry.command === 'persona-set').length,
        };
    }, [ALICE, receivedBeforeRename]);
    expect(`${label} a rename names the persona by its file and arrives as typed`,
        renamedInUse.listed === TRICKY2 && renamedInUse.name1 === TRICKY2 && renamedInUse.switches === 0
        && renamedInUse.update?.args?.persona === ALICE && renamedInUse.update?.args?.name === TRICKY2,
        renamedInUse);
    await page.evaluate(async key => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.personas[key] = 'Alice';
        window.__setName1('Alice');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: key });
    }, ALICE);
    await page.waitForTimeout(200);

    // Every command so far ran with strict escaping and parsed.
    const parsing = await page.evaluate(() => ({ loose: [...window.__slashLoose], errors: [...window.__slashErrors] }));
    expect(`${label} every command runs with strict escaping and parses`, !parsing.loose.length && !parsing.errors.length, parsing);
    // Message avatars: pictures picked in the asset tab, one on each new message of the persona in
    // use (at random, shuffled, or one per chat), while SillyTavern draws the message; a message
    // sent as another persona keeps its own stamp, and the persona's own picture is untouched.
    const chatBefore = await page.evaluate(() => JSON.parse(JSON.stringify(window.SillyTavern.getContext().chat)));
    const ALICE_FOLDER = '/characters/persona_1700000000000-alice/';
    const ALICE_THUMB = `/thumb/persona/${encodeURIComponent(ALICE)}`;
    const send = count => page.evaluate(async n => {
        const out = [];
        for (let i = 0; i < n; i++) out.push((await window.__sendUserMessage(`cycle ${i}`)).force_avatar);
        return out;
    }, count);
    const cycleBox = () => page.locator('.pm-manager-assetsel', { has: page.locator('.pm-manager-picklabel', { hasText: '메시지 아바타' }) });
    const pickWay = async way => {
        await cycleBox().locator('select').selectOption(way);
        await page.waitForTimeout(250);
    };
    await page.locator('.pm-manager-tab', { hasText: /^에셋$/ }).click();
    await page.waitForTimeout(500);
    // Switched on with nothing to show yet, the list to choose from comes at once.
    await page.evaluate(() => window.__popupAnswers.push(['Walk', '포즈 1.5']));
    await pickWay('random');
    const chosenLine = await cycleBox().locator('.pm-manager-valuerow', { hasText: '후보 이미지' }).innerText();
    expect(`${label} a way switched on asks for its pictures at once`, /2개/.test(chosenLine), chosenLine);
    await shot('19c-message-avatars');
    const randomPics = await send(6);
    expect(`${label} at random every new message shows one of the picked pictures`,
        randomPics.every(url => url?.startsWith(ALICE_FOLDER)), randomPics);
    // SillyTavern saved the chat before the swap; the picture reaches the file once the message is
    // drawn, with no reply needed.
    const savedRandom = await page.evaluate(() => (window.__savedChat ?? []).slice(-1)[0]?.force_avatar ?? null);
    expect(`${label} the picture is saved with the chat once the message is drawn`,
        savedRandom === randomPics[randomPics.length - 1], { savedRandom, shown: randomPics[randomPics.length - 1] });
    await pickWay('shuffle');
    const shuffledPics = await send(4);
    const distinct = list => new Set(list).size;
    expect(`${label} shuffled, each round shows every picked picture once without a repeat`,
        shuffledPics.every(url => url?.startsWith(ALICE_FOLDER)) && distinct(shuffledPics.slice(0, 2)) === 2
        && distinct(shuffledPics.slice(2, 4)) === 2 && shuffledPics[1] !== shuffledPics[2], shuffledPics);
    await pickWay('chat');
    const chatPics = await send(3);
    const kept = await page.evaluate(key => window.__chatMetadata['persona-manager']?.avatarCycle?.[key] ?? null, ALICE);
    await page.locator('.pm-manager-btn', { hasText: /^현재 채팅 이미지 교체$/ }).click();
    await page.waitForTimeout(250);
    const [afterRepick] = await send(1);
    expect(`${label} one picture per chat, kept in the chat and changed on request`,
        chatPics.every(url => url === chatPics[0]) && chatPics[0]?.startsWith(ALICE_FOLDER) && !!kept
        && afterRepick?.startsWith(ALICE_FOLDER) && afterRepick !== chatPics[0],
        { chatPics, kept, afterRepick });
    // /send at=N reloads the chat from the file between the events: the swap and the chat's first
    // pick are put back.
    const inserted = await page.evaluate(async key => {
        delete window.__chatMetadata['persona-manager'];
        const first = (await window.__sendUserMessage('inserted', { at: 1 })).force_avatar;
        const keptPick = window.__chatMetadata['persona-manager']?.avatarCycle?.[key] ?? null;
        const next = (await window.__sendUserMessage('after insert')).force_avatar;
        return { first, keptPick, next, saved: window.__savedChat?.[1]?.force_avatar ?? null };
    }, ALICE);
    expect(`${label} a message inserted mid-chat keeps its picture and the chat's pick through the reload`,
        !!inserted.first?.startsWith(ALICE_FOLDER) && !!inserted.keptPick && inserted.next === inserted.first && inserted.saved === inserted.first,
        inserted);
    const foreign = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const stamp = c.getThumbnailUrl('persona', '1700000000001-bob.png');
        c.chat.push({ name: 'Bob', is_user: true, mes: 'as Bob', force_avatar: stamp, extra: {} });
        await c.eventSource.emit(c.event_types.MESSAGE_SENT, c.chat.length - 1);
        return { stamp, after: c.chat[c.chat.length - 1].force_avatar };
    });
    await pickWay('off');
    const [offPic] = await send(1);
    const ownAfter = await page.evaluate(key => window.SillyTavern.getContext().powerUserSettings.personas[key], ALICE);
    expect(`${label} a message sent as another persona and messages with the way off keep SillyTavern's stamp`,
        foreign.after === foreign.stamp && offPic === ALICE_THUMB && ownAfter === 'Alice', { foreign, offPic, ownAfter });
    await page.evaluate(before => {
        const c = window.SillyTavern.getContext();
        c.chat.splice(0, c.chat.length, ...before);
        delete window.__chatMetadata['persona-manager'];
    }, chatBefore);
    // Gone again, so the tour keeps its three personas.
    await page.evaluate(key => {
        const c = window.SillyTavern.getContext();
        if (!key) return;
        delete c.powerUserSettings.personas[key];
        delete c.powerUserSettings.persona_descriptions[key];
        delete c.extensionSettings['persona-manager'].personas[key];
    }, created.key);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    // Alice again for the rest of the tour.
    await activate(ALICE);
    await page.waitForTimeout(150);

    /* Settings drawer and teardown */
    await page.locator('#persona-manager_settings .pm-settings-header').click();
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getElementById('persona-manager_settings')?.scrollIntoView());
    await shot('18-settings');
    expect(`${label} settings drawer opens`, await page.evaluate(() => document.getElementById('persona-manager_settings_content')?.style.display === 'block'));
    expect(`${label} settings has section captions`, await page.locator('.pm-settings-section').count() === 7);
    // [관리자 열기] leads the drawer; the data buttons sit in three captioned rows, the deletes
    // that cannot be taken back in the last one, apart from the rest.
    const dataRows = await page.evaluate(() => {
        const root = document.getElementById('persona-manager_settings');
        const content = root.querySelector('.pm-settings-content').getBoundingClientRect();
        const open = root.querySelector('.pm-settings-open .pm-manager-btn');
        const firstSection = root.querySelector('.pm-settings-section');
        const rows = [...root.querySelectorAll('.pm-settings-actions')].map(row => {
            const buttons = [...row.querySelectorAll('.pm-manager-btn')];
            return {
                caption: row.querySelector('.pm-settings-caption')?.textContent,
                buttons: buttons.map(btn => btn.textContent),
                danger: row.classList.contains('pm-manager-danger'),
                ruled: getComputedStyle(row).borderTopWidth,
                inside: buttons.every(btn => { const r = btn.getBoundingClientRect(); return r.left >= content.left - 0.5 && r.right <= content.right + 0.5; }),
                heights: buttons.map(btn => Math.round(btn.getBoundingClientRect().height)),
                hints: [...row.querySelectorAll('.pm-settings-hint')].map(hint => hint.textContent),
            };
        });
        return {
            open: open?.textContent,
            openFirst: !!open && !!(open.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING),
            rows,
            gap: rows.length === 3 ? root.querySelectorAll('.pm-settings-actions')[2].getBoundingClientRect().top
                - root.querySelectorAll('.pm-settings-actions')[1].getBoundingClientRect().bottom : null,
        };
    });
    expect(`${label} [관리자 열기] is the first control in the settings drawer`, dataRows.open === '관리자 열기' && dataRows.openFirst, dataRows);
    expect(`${label} the data buttons sit in three captioned rows, the deletes last and apart`,
        JSON.stringify(dataRows.rows.map(row => [row.caption, row.buttons, row.danger])) === JSON.stringify([
            ['백업', ['설정 내보내기', '설정 가져오기', '정규식으로 내보내기'], false],
            ['진단', ['사용량 새로고침'], false],
            ['정리 (복구 불가)', ['빈 페르소나 정리', 'SillyTavern에 없는 페르소나 기록 정리', '이력 전체 비우기', '변경 기록 전체 비우기'], true],
        ]) && dataRows.rows.every(row => row.inside && row.heights.every(h => h >= 36 && h <= 48))
        && dataRows.rows[2].ruled === '1px' && dataRows.gap >= 12
        && dataRows.rows[0].hints.includes('가져오기 전 [설정 내보내기] 권장'), dataRows);
    await page.evaluate(() => document.querySelector('#persona-manager_settings .pm-settings-actions')?.scrollIntoView());
    await shot('18a-settings-data');
    await page.evaluate(() => document.getElementById('persona-manager_settings')?.scrollIntoView());
    // SillyTavern's own rules for checkboxes, selects and text boxes reach these controls too.
    const fields = await page.evaluate(() => {
        const css = (selector, pseudo) => {
            const node = document.querySelector(`#persona-manager_settings ${selector}`);
            return node ? getComputedStyle(node, pseudo) : null;
        };
        const check = css('.pm-settings-check');
        const select = css('.pm-settings-select');
        const selectNode = document.querySelector('#persona-manager_settings .pm-settings-select');
        const row = selectNode?.closest('.pm-settings-label');
        return {
            check: check && [check.width, check.height, check.borderTopLeftRadius, check.filter, check.transform],
            tick: css('.pm-settings-check', '::before')?.content,
            select: select && [select.borderTopLeftRadius, select.marginBottom, select.backgroundImage],
            share: selectNode && row ? selectNode.getBoundingClientRect().width / row.getBoundingClientRect().width : null,
            area: css('.pm-settings-textarea')?.borderTopLeftRadius,
        };
    });
    expect(`${label} settings checkboxes keep their own 24px square box over SillyTavern's rule`,
        JSON.stringify(fields.check) === '["24px","24px","0px","none","none"]', fields.check);
    expect(`${label} SillyTavern's second tick is not drawn`, fields.tick === 'none', fields.tick);
    expect(`${label} settings selects are square, unmargined and show a caret in the text colour`,
        fields.select?.[0] === '0px' && fields.select?.[1] === '0px' && /linear-gradient/.test(fields.select?.[2] ?? '') && !/down-arrow/.test(fields.select?.[2] ?? ''), fields.select);
    expect(`${label} a settings select keeps its share of the row`, fields.share !== null && fields.share < 0.5, fields.share);
    expect(`${label} the settings text box is square`, fields.area === '0px', fields.area);

    // With the kept listing read, the export downloads at once.
    const exportBtn = page.locator('#persona-manager_settings .pm-manager-btn', { hasText: '정규식으로 내보내기' });
    const download = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await exportBtn.click();
    const file = (await download)?.suggestedFilename() ?? null;
    expect(`${label} a regex export downloads the folder's scripts`, file === 'persona-manager-regex-persona_1700000000000-alice.json', file);
    // After a failed listing it lists the folder itself, and a failure is said as one, not as an
    // empty folder (0.3.16 blamed the folder).
    // A persona switch lists the folder again (an event for the same persona does not), so the
    // kept listing fails by switching away and back.
    const relist = () => page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        for (const id of ['1700000000001-bob.png', '1700000000000-alice.png']) {
            window.__selectAvatar(id);
            await c.eventSource.emit(c.event_types.PERSONA_CHANGED, id);
            await new Promise(resolve => setTimeout(resolve, 150));
        }
    });
    await page.evaluate(() => { window.__spriteFail = true; });
    await relist();
    await page.evaluate(() => { window.__toasts.length = 0; });
    await exportBtn.click();
    await page.waitForTimeout(400);
    const regexToasts = await page.evaluate(() => { window.__spriteFail = false; return window.__toasts.map(t => t.join(': ')); });
    await relist();
    expect(`${label} a regex export after a failed listing says the listing failed`,
        regexToasts.some(t => t.startsWith('error') && t.includes('에셋 목록 불러오기 실패')) && !regexToasts.some(t => t.includes('폴더에 그림이 없어')), regexToasts);

    // An import lists the active persona's folder again: the new data can name another folder,
    // and the asset macros read that listing (0.3.16 kept the old one).
    const listingsBefore = await page.evaluate(() => window.__fetches.filter(u => u.startsWith('/api/sprites/get')).length);
    await page.evaluate(() => {
        const data = JSON.stringify(window.SillyTavern.getContext().extensionSettings['persona-manager']);
        const input = document.querySelector('#persona-manager_settings input[type="file"]');
        const transfer = new DataTransfer();
        transfer.items.add(new File([data], 'backup.json', { type: 'application/json' }));
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(600);
    const imported = await page.evaluate(() => ({
        toasts: window.__toasts.map(t => t.join(': ')),
        listings: window.__fetches.filter(u => u.startsWith('/api/sprites/get')).length,
    }));
    expect(`${label} an import lists the asset folder again`,
        imported.listings > listingsBefore && imported.toasts.some(t => t.startsWith('success')), { ...imported, listingsBefore });
    expect(`${label} destroy hook runs`, await page.evaluate(() => { try { globalThis.__personaManagerDestroy(); return true; } catch { return false; } }));
    const leftovers = await page.evaluate(() => [...document.querySelectorAll('[id^="pm-"], [id^="persona-manager"]')].map(n => n.id));
    expect(`${label} teardown leaves no nodes`, leftovers.length === 0, leftovers);
    expect(`${label} no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

// Pinch zoom on a phone. SillyTavern's viewport meta turns zoom off; a browser set to force zoom
// ignores that, as host.html?zoomable stands for. Zoomed, the manager keeps its geometry (it
// shrank to the zoomed view and followed every pan, so taps missed), a tap lands on the control
// shown under it, a screen opened while zoomed is measured unzoomed, and at scale 1 it fits again.
async function pinchZoom() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const cdp = await page.context().newCDPSession(page);
    // Headless Chrome synthesizes no pinch gesture; the page scale is set the way a pinch leaves it.
    const zoomTo = async scale => {
        await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: scale });
        await page.waitForTimeout(400);
    };
    await page.goto(`http://127.0.0.1:${PORT}/host.html?zoomable`);
    await page.waitForTimeout(400);
    const view = () => page.evaluate(() => {
        const vv = window.visualViewport;
        const manager = document.getElementById('pm-manager-panel');
        const panel = document.getElementById('pm-quickbar-panel');
        return {
            scale: vv.scale,
            top: manager?.style.top ?? null, height: manager?.style.height ?? null,
            panelMax: panel?.style.maxHeight ?? null, panelBottom: panel?.style.bottom ?? null,
        };
    });
    // DOM clicks: a pointer under page scale emulation would need the zoomed coordinates.
    const openScreens = () => page.evaluate(async () => {
        const pause = () => new Promise(resolve => setTimeout(resolve, 250));
        document.getElementById('pm-quickbar').click();
        await pause();
        document.querySelector('.pm-quickbar-manage')?.click();
        await pause();
    });
    const closeScreens = async () => {
        await page.evaluate(() => [...document.querySelectorAll('.pm-manager-header .pm-manager-btn')].find(btn => btn.textContent === '닫기')?.click());
        await page.waitForTimeout(300);
        if (await page.evaluate(() => !!document.getElementById('pm-quickbar-panel'))) {
            await page.keyboard.press('Escape');
            await page.waitForTimeout(300);
        }
    };

    await openPanel(page);
    await adopt(page);
    const panelBefore = await view();
    await zoomTo(2);
    const panelZoomed = await view();
    expect('zoomed, the quick panel keeps its size and place',
        panelZoomed.scale > 1.5 && panelZoomed.panelMax === panelBefore.panelMax && panelZoomed.panelBottom === panelBefore.panelBottom,
        { panelBefore, panelZoomed });
    await zoomTo(1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    await openScreens();
    const before = await view();
    await zoomTo(2);
    const zoomed = await view();
    expect('zoomed, the manager keeps its size and place', zoomed.scale > 1.5 && zoomed.top === before.top && zoomed.height === before.height, { before, zoomed });
    // A keyboard opened while zoomed leaves less height, and the manager follows it, then returns.
    const typing = await page.evaluate(async () => {
        const vv = window.visualViewport;
        const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const shown = vv.height * 0.6;
        Object.defineProperty(vv, 'height', { configurable: true, get: () => shown });
        vv.dispatchEvent(new Event('resize'));
        await frames();
        const height = document.getElementById('pm-manager-panel')?.style.height ?? null;
        delete vv.height;
        vv.dispatchEvent(new Event('resize'));
        await frames();
        return { expected: `${Math.round(shown * vv.scale)}px`, height, back: document.getElementById('pm-manager-panel')?.style.height ?? null };
    });
    expect('a keyboard opened while zoomed shrinks the manager to the height left, and closing it restores it',
        typing.height === typing.expected && typing.back === before.height, typing);

    // A control tapped under the zoom, inside the zoomed view: a tab where the tab row is in
    // view, else the body's first button (on a phone the tab row sits at the bottom, outside the
    // zoomed top of the screen). Under page scale emulation a CDP touch takes page (client)
    // coordinates.
    const target = await page.evaluate(() => {
        const vv = window.visualViewport;
        const inView = btn => {
            const r = btn.getBoundingClientRect();
            const x = r.left + r.width / 2;
            const y = r.top + r.height / 2;
            return (x > vv.offsetLeft && y > vv.offsetTop && x < vv.offsetLeft + vv.width && y < vv.offsetTop + vv.height) ? { x, y } : null;
        };
        for (const btn of [...document.querySelectorAll('.pm-manager-tab')].filter(node => !node.classList.contains('pm-manager-tab-active'))) {
            const at = inView(btn);
            if (at) return { kind: 'tab', label: btn.textContent, ...at };
        }
        for (const btn of document.querySelectorAll('#pm-manager-panel .pm-scroll button.pm-manager-btn:not([disabled])')) {
            const at = inView(btn);
            if (at) { btn.dataset.smokeTapped = '0'; btn.addEventListener('click', () => { btn.dataset.smokeTapped = '1'; }, { once: true, capture: true }); window.__zoomTapped = btn; return { kind: 'button', label: btn.textContent, ...at }; }
        }
        return null;
    });
    if (target) {
        await page.touchscreen.tap(target.x, target.y);
        await page.waitForTimeout(400);
    }
    const active = await page.evaluate(kind => (kind === 'tab'
        ? (document.querySelector('.pm-manager-tab-active')?.textContent ?? null)
        : (window.__zoomTapped?.dataset.smokeTapped === '1' ? window.__zoomTapped.textContent : null)), target?.kind ?? 'tab');
    expect('a tap under the zoom lands on the control shown there', !!target && active === target.label, { target, active });

    // Opened while zoomed: measured as the view at scale 1, not the zoomed quarter.
    await closeScreens();
    await openScreens();
    const openedZoomed = await view();
    expect('a screen opened while zoomed is sized for the view at scale 1',
        openedZoomed.scale > 1.5 && openedZoomed.height === before.height && openedZoomed.top === before.top, { before, openedZoomed });
    await zoomTo(1);
    const unzoomed = await view();
    expect('back at scale 1 the manager fits the view', unzoomed.height === before.height && unzoomed.top === before.top, { before, unzoomed });
    await closeScreens();
    await browser.close();
}

// 0.4.3 on a phone: the fixes (a hand-tapped switch in SillyTavern's list is not held, a cancelled
// greeting edit is followed, repeated toasts are not stacked, an added item is brought into view)
// and the three display switches, each tapped in the settings drawer.
async function release043() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    const shot = name => page.screenshot({ path: path.join(OUT, `phone-043-${name}.png`) });
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);

    /* A persona tapped in SillyTavern's own list: no script follows a finger, so the switch does
       not wait for the listing. One no press explains (a slash command) still waits, and the
       macro reads the new listing the moment it returns. */
    const hold = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const [ALICE, BOB] = ['1700000000000-alice.png', '1700000000001-bob.png'];
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const switchTo = async id => {
            window.__selectAvatar(id);
            const started = performance.now();
            await c.eventSource.emit(c.event_types.PERSONA_CHANGED, id);
            return performance.now() - started;
        };
        await switchTo(BOB);
        await wait(200);
        window.__spriteDelay = 800;
        const tile = document.querySelector(`#user_avatar_block [data-avatar-id="${ALICE}"]`);
        tile.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
        tile.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
        const tapped = await switchTo(ALICE);
        await wait(1000);
        const listed = window.__macros.persona_assets?.();
        // Past the window a press explains.
        await wait(1600);
        window.__spriteDelay = 0;
        await switchTo(BOB);
        await wait(200);
        window.__spriteDelay = 300;
        const scripted = await switchTo(ALICE);
        const macro = window.__macros.persona_assets?.();
        window.__spriteDelay = 0;
        await wait(200);
        return { tapped, listed, scripted, macro };
    });
    expect('a persona tapped in SillyTavern\'s own list is not held for the asset listing', hold.tapped < 200 && hold.listed === 'Walk, 포즈 1.5', hold);
    expect('a switch no press explains still waits for the listing the macro reads', hold.scripted >= 250 && hold.macro === 'Walk, 포즈 1.5', hold);

    /* The greeting's edit cancelled after a rename: SillyTavern announces nothing, and the sync
       held back for the edit box runs once the box is gone. */
    const cancelled = await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        const node = document.querySelector('#chat [mesid="0"] .mes_text');
        const shownBefore = node.textContent;
        const saved = c.chat.splice(0, c.chat.length, { name: 'Char', is_user: false, mes: 'Hello Alice!' });
        node.textContent = '';
        const box = document.createElement('textarea');
        box.className = 'edit_textarea';
        box.value = 'Hello Alice! typed';
        node.append(box);
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alicia';
        window.__setName1('Alicia');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        await new Promise(r => setTimeout(r, 300));
        const during = { mes: window.SillyTavern.getContext().chat[0].mes, box: node.querySelector('.edit_textarea')?.value ?? null };
        // Cancelled: SillyTavern puts the message text back and announces nothing.
        node.textContent = 'Hello Alice!';
        await new Promise(r => setTimeout(r, 400));
        const after = { mes: window.SillyTavern.getContext().chat[0].mes, shown: node.textContent };
        c.chat.splice(0, c.chat.length, ...saved);
        node.textContent = shownBefore;
        c.powerUserSettings.personas['1700000000000-alice.png'] = 'Alice';
        window.__setName1('Alice');
        await c.eventSource.emit(c.event_types.PERSONA_RENAMED, { avatarId: '1700000000000-alice.png' });
        return { during, after };
    });
    expect('a greeting open in the editor waits with its edit box',
        cancelled.during.mes === 'Hello Alice!' && cancelled.during.box === 'Hello Alice! typed', cancelled);
    expect('the greeting follows the rename once a cancelled edit closes the box',
        cancelled.after.mes === 'Hello Alicia!' && cancelled.after.shown === 'Hello Alicia!', cancelled);
    await page.waitForTimeout(300);

    /* The current block says the description's size in tokens, from the async counter only,
       between the name and [설명문 복사]; a failing counter leaves the line as it was. */
    await page.evaluate(() => { window.__tokenFail = true; });
    await openPanel(page);
    await page.waitForTimeout(200);
    const failedTokens = await page.locator('.pm-quickbar-tokens').count();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.evaluate(async () => {
        window.__tokenFail = false;
        // Another description, as the failed one is not asked for again.
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.persona_description += '\n';
        c.powerUserSettings.persona_descriptions['1700000000000-alice.png'].description += '\n';
    });
    await openPanel(page);
    await page.waitForTimeout(250);
    const tokenLine = await page.evaluate(() => {
        const row = document.querySelector('.pm-quickbar-currentrow');
        const kids = [...row.children].map(node => node.className.split(' ')[0]);
        const tokens = row.querySelector('.pm-quickbar-tokens');
        const box = tokens?.getBoundingClientRect();
        const rowBox = row.getBoundingClientRect();
        const expected = Math.ceil(window.SillyTavern.getContext().powerUserSettings.persona_description.length / 3);
        return {
            kids, text: tokens?.textContent ?? null, expected,
            inside: !!box && box.left >= rowBox.left && box.right <= rowBox.right,
            sync: window.__syncTokenCalls ?? 0, asyncCalls: window.__asyncTokenCalls ?? 0,
        };
    });
    expect('a failing token counter leaves the current line without a count', failedTokens === 0, failedTokens);
    expect('the current block shows the description\'s token count between the name and [설명문 복사]',
        tokenLine.text === `토큰 ${tokenLine.expected}` && tokenLine.inside
        && JSON.stringify(tokenLine.kids) === '["pm-quickbar-current","pm-quickbar-tokens","pm-quickbar-btn"]', tokenLine);
    expect('the quick panel never calls the blocking token counter', tokenLine.sync === 0 && tokenLine.asyncCalls === 2, tokenLine);
    await shot('panel-tokens');
    await page.evaluate(() => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.persona_description = c.powerUserSettings.persona_description.slice(0, -1);
        const d = c.powerUserSettings.persona_descriptions['1700000000000-alice.png'];
        d.description = d.description.slice(0, -1);
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    /* The same toast asked for three times in a row is shown once; after the window it shows again. */
    await openPanel(page);
    const copyButton = page.locator('.pm-quickbar-currentrow .pm-quickbar-btn', { hasText: '설명문 복사' });
    await page.waitForTimeout(2100);
    await page.evaluate(() => { window.__toasts.length = 0; });
    for (let tap = 0; tap < 3; tap++) { await copyButton.click(); await page.waitForTimeout(60); }
    const stacked = await page.evaluate(() => window.__toasts.filter(t => t[1].startsWith('복사 완료')).length);
    await page.waitForTimeout(2100);
    await copyButton.click();
    await page.waitForTimeout(100);
    const later = await page.evaluate(() => window.__toasts.filter(t => t[1].startsWith('복사 완료')).length);
    expect('the same toast asked for three times in a row is shown once', stacked === 1, stacked);
    expect('the toast shows again after the window', later === 2, later);

    /* The settings drawer: the three switches sit in the display section on the rows' own edges. */
    const toggle = key => page.evaluate(k => document.querySelector(`#persona-manager_settings input[data-pm-key="${k}"]`).click(), key);
    const stored = key => page.evaluate(k => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings[k], key);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.locator('#persona-manager_settings .pm-settings-header').click();
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getElementById('persona-manager_settings')?.scrollIntoView());
    await shot('settings');
    const rows = await page.evaluate(() => {
        const keys = ['showToasts', 'quickCloseOnSwitch', 'showItemPreview', 'rosterShowVersionCount'];
        return keys.map(key => {
            const input = document.querySelector(`#persona-manager_settings input[data-pm-key="${key}"]`);
            const row = input?.closest('.pm-settings-label');
            const box = input?.getBoundingClientRect();
            const rowBox = row?.getBoundingClientRect();
            return input ? { key, checked: input.checked, left: Math.round(rowBox.left), right: Math.round(box.right), size: Math.round(box.width), text: row.textContent } : { key };
        });
    });
    expect('the two display switches are on, between 알림 표시 and the list switches, and the shortcut switch is gone',
        rows.every(row => row.size === 24) && rows.slice(0, 3).every(row => row.checked)
        && rows.every(row => row.left === rows[0].left && row.right === rows[0].right)
        && rows[1].text.startsWith('전환 후 패널 닫기') && rows[2].text.startsWith('본문 미리보기 줄 표시')
        && await page.locator('#persona-manager_settings input[data-pm-key="showQuickFooter"]').count() === 0, rows);

    /* + 항목 추가 sits in the top row and the new item lands at the end of the list: it is brought
       into view with its text open to type in. */
    await openPanel(page);
    await adopt(page);
    await openManager(page);
    for (let n = 1; n <= 9; n++) {
        await page.evaluate(name => window.__popupAnswers.push(name), `추가 ${n}`);
        await page.locator('.pm-manager-btn', { hasText: '+ 항목 추가' }).first().click();
        await page.waitForTimeout(250);
    }
    const added = await page.evaluate(() => {
        const panel = document.getElementById('pm-manager-panel');
        const scroll = panel.querySelector('.pm-scroll').getBoundingClientRect();
        const sections = [...panel.querySelectorAll('[data-pm-section]')];
        const last = sections.at(-1);
        const box = last.getBoundingClientRect();
        return {
            count: sections.length, name: last.querySelector('.pm-manager-name')?.textContent,
            visible: box.top >= scroll.top - 0.5 && box.bottom <= scroll.bottom + 0.5,
            focused: document.activeElement?.closest?.('[data-pm-section]') === last && document.activeElement.classList.contains('pm-manager-editor-text'),
            scrolled: panel.querySelector('.pm-scroll').scrollTop > 0,
        };
    });
    expect('an added item is brought into view with its text open to type in',
        added.name === '추가 9' && added.visible && added.focused && added.scrolled, added);
    await shot('add-item');
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^접기$/ }).click();
    await page.waitForTimeout(200);

    /* 본문 미리보기 줄 표시 off: no preview line under the items; on again: back. */
    const previews = () => page.locator('.pm-manager-preview').count();
    const withPreview = await previews();
    await toggle('showItemPreview');
    await page.waitForTimeout(200);
    const withoutPreview = await previews();
    const pickRows = await page.locator('.pm-manager-itempick').count();
    await shot('no-preview');
    await toggle('showItemPreview');
    await page.waitForTimeout(200);
    expect('the preview line is drawn by default, left out with the switch off, and back with it on',
        withPreview === 10 && withoutPreview === 0 && pickRows === 10 && await previews() === 10 && await stored('showItemPreview') === true,
        { withPreview, withoutPreview, pickRows });
    /* A version row's [비교]: the version's text against the combination in use, item by item, as a
       history diff; a version equal to it says so. Reads only. */
    await page.locator('.pm-manager-tab', { hasText: '버전' }).click();
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__popupAnswers.push('비교 시험'));
    await page.locator('.pm-manager-btn', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(300);
    const versionRow = page.locator('.pm-manager-version', { hasText: '비교 시험' }).first();
    await versionRow.locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(150);
    const compareBtn = () => page.locator('.pm-manager-version .pm-manager-btn', { hasText: /^비교$/ }).first();
    const savesBeforeCompare = await page.evaluate(() => window.__saveCalls.length);
    await compareBtn().click();
    await page.waitForTimeout(150);
    const same = await page.evaluate(() => ({
        note: document.querySelector('.pm-manager-compare .pm-manager-note')?.textContent ?? null,
        pressed: [...document.querySelectorAll('.pm-manager-version .pm-manager-btn')].find(b => b.textContent === '비교')?.getAttribute('aria-pressed'),
    }));
    // The version now picks another body for the first item, as after an edit made since it was saved.
    await page.evaluate(alice => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        const section = p.sections[0];
        const first = p.variants[section.id][0];
        p.variants[section.id].push({ ...first, id: 'compare-other', label: '비교용', text: first.text.replace('검은 머리', '붉은 머리') });
        p.versions.find(v => v.name === '비교 시험').picks[section.id] = 'compare-other';
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(250);
    const differs = await page.evaluate(() => {
        const box = document.querySelector('.pm-manager-compare');
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        const text = box?.querySelector('.pm-manager-text')?.getBoundingClientRect();
        return {
            del: [...(box?.querySelectorAll('.pm-diff-del') ?? [])].map(n => n.textContent).join('|'),
            add: [...(box?.querySelectorAll('.pm-diff-add') ?? [])].map(n => n.textContent).join('|'),
            note: box?.querySelector('.pm-manager-note')?.textContent ?? null,
            heads: [...(box?.querySelectorAll('.pm-manager-editorhead') ?? [])].map(n => n.textContent),
            inside: !!text && text.left >= panel.left + 12 - 0.5 && text.right <= panel.right - 12 + 0.5,
            description: window.SillyTavern.getContext().powerUserSettings.persona_description,
        };
    });
    await page.evaluate(() => document.querySelector('.pm-manager-compare')?.scrollIntoView({ block: 'center' }));
    await shot('version-compare');
    await compareBtn().click();
    await page.waitForTimeout(150);
    const closedCompare = await page.locator('.pm-manager-compare').count();
    expect('[비교] on a version equal to the combination in use says so',
        same.note === '비교 대상과 차이 없음' && same.pressed === 'true', same);
    expect('[비교] shows the one item that differs, both choices named, what goes and what comes, inside the gutter',
        differs.del.includes('검은') && differs.add.includes('붉은') && differs.note?.startsWith('취소선은') && differs.heads.length === 1 && differs.heads[0].endsWith('→ 비교용') && differs.inside
        && differs.description.includes('검은 머리'), differs);
    expect('[비교] folds on a second tap and saves nothing',
        closedCompare === 0 && await page.evaluate(() => window.__saveCalls.length) === savesBeforeCompare, closedCompare);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);

    /* 전환 후 패널 닫기 off: a switch tapped in the panel leaves it open and is said; on: it closes. */
    if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page);
    await toggle('quickCloseOnSwitch');
    await page.waitForTimeout(150);
    await page.evaluate(() => { window.__toasts.length = 0; });
    // The panel stays, so the tapped row says 전환 중 and the list is held until the switch ends.
    const switchMark = await page.evaluate(() => {
        const row = [...document.querySelectorAll('[data-pm-roster-list] [data-pm-avatar]')].find(node => node.dataset.pmAvatar === '1700000000001-bob.png');
        row?.click();
        return {
            switching: !!row?.classList.contains('pm-switching'), busy: row?.getAttribute('aria-busy'),
            check: row?.querySelector('.pm-check')?.textContent ?? null,
            held: !!document.querySelector('[data-pm-roster-list].pm-disabled'),
        };
    });
    expect('with the panel kept open a tapped persona says 전환 중 and holds the list',
        switchMark.switching && switchMark.busy === 'true' && switchMark.check === '전환 중' && switchMark.held, switchMark);
    await page.waitForTimeout(500);
    // SillyTavern marks the tile and announces the switch; the mock's /persona-set moves the name only.
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar('1700000000001-bob.png');
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, '1700000000001-bob.png');
    });
    await page.waitForTimeout(200);
    const stays = await page.evaluate(() => ({
        open: !!document.getElementById('pm-quickbar-panel'), name1: window.SillyTavern.getContext().name1,
        toasts: window.__toasts.map(t => t.join(': ')),
        current: document.querySelector('.pm-quickbar-current')?.textContent ?? '',
    }));
    expect('with 전환 후 패널 닫기 off the panel stays open after a switch, shows the new persona and says it',
        stays.open && stays.name1 === 'Bob' && stays.current.startsWith('Bob')
        && stays.toasts.some(t => t.startsWith('success') && t.includes('전환 완료')), stays);
    await shot('panel-stays');
    await toggle('quickCloseOnSwitch');
    await page.waitForTimeout(150);
    // On: the panel is gone at the tap, within the same task, whatever the switch still awaits.
    const atTap = await page.evaluate(() => {
        const row = [...document.querySelectorAll('#pm-quickbar-panel [data-pm-avatar]')].find(node => node.dataset.pmAvatar === '1700000000000-alice.png');
        row?.click();
        return { found: !!row, open: !!document.getElementById('pm-quickbar-panel') };
    });
    expect('with 전환 후 패널 닫기 on the panel closes at the tap, without waiting for the switch',
        atTap.found && !atTap.open, atTap);
    await page.waitForTimeout(500);
    await page.evaluate(async () => {
        const c = window.SillyTavern.getContext();
        window.__selectAvatar('1700000000000-alice.png');
        await c.eventSource.emit(c.event_types.PERSONA_CHANGED, '1700000000000-alice.png');
    });
    await page.waitForTimeout(200);
    const closes = await page.evaluate(() => ({ open: !!document.getElementById('pm-quickbar-panel'), name1: window.SillyTavern.getContext().name1 }));
    expect('the switch tapped with the panel closed still lands', !closes.open && closes.name1 === 'Alice', closes);

    /* The panel's layout: the ways into the manager in its bottom row (0.4.6); the list's heading line carries 검색 and [⋯], and sort, view, select and group
       assignment wait behind [⋯]. */
    const shot44 = name => page.screenshot({ path: path.join(OUT, `phone-044-${name}.png`) });
    await openPanel(page, { tools: false });
    const layout = await page.evaluate(() => {
        const panel = document.getElementById('pm-quickbar-panel');
        const box = panel.getBoundingClientRect();
        const foot = panel.querySelector('.pm-quickbar-footer');
        const manage = foot.querySelector('.pm-quickbar-manage');
        const m = manage.getBoundingClientRect();
        const head = panel.querySelector('.pm-quickbar-rostertop .pm-quickbar-toolhead');
        const tools = [...head.querySelectorAll('.pm-quickbar-btn')];
        const last = tools.at(-1).getBoundingClientRect();
        const label = head.querySelector('.pm-quickbar-headlabel').getBoundingClientRect();
        return {
            manage: [manage.textContent, manage.getAttribute('aria-label')],
            manageLast: foot.lastElementChild === manage,
            manageHeight: Math.round(m.height),
            footGap: Math.round(panel.querySelector('.pm-scroll').getBoundingClientRect().bottom - foot.getBoundingClientRect().bottom),
            headTools: tools.map(btn => [btn.textContent, btn.getAttribute('aria-expanded')]),
            headOneLine: Math.abs((label.top + label.bottom) / 2 - (last.top + last.bottom) / 2) < 6,
            headRight: Math.round(box.right - last.right),
            toolHeights: tools.map(btn => Math.round(btn.getBoundingClientRect().height)),
            controls: panel.querySelectorAll('.pm-quickbar-rosterhead-controls').length,
        };
    });
    await shot44('panel');
    expect('[관리자] ends the row at the panel\'s bottom edge, 44px tall',
        JSON.stringify(layout.manage) === '["관리자","관리자 화면 열기"]' && layout.manageLast && layout.footGap === 0
        && layout.manageHeight === 44, layout);
    expect('the list heading carries 검색 and [⋯] on one line, on the gutter, and the other controls are folded',
        JSON.stringify(layout.headTools) === '[["검색",null],["⋯","false"]]' && layout.headOneLine && layout.headRight === 13
        && layout.toolHeights.every(h => h === 36) && layout.controls === 0, layout);
    const more = page.locator('.pm-quickbar-rostermore');
    await more.click();
    await page.waitForTimeout(150);
    const unfolded = await page.evaluate(() => {
        const row = document.querySelector('.pm-quickbar-rosterhead-controls');
        return {
            kids: row ? [...row.children].map(node => (node.tagName === 'SELECT' ? 'select' : node.textContent)) : null,
            fits: !!row && row.scrollWidth <= row.clientWidth,
            expanded: document.querySelector('.pm-quickbar-rostermore')?.getAttribute('aria-expanded'),
        };
    });
    await shot44('panel-tools');
    expect('[⋯] unfolds sort, view, 선택 and 그룹 지정 on one line',
        JSON.stringify(unfolded.kids) === '["select","select","선택","그룹 지정"]' && unfolded.fits && unfolded.expanded === 'true', unfolded);
    // A mode that is on keeps the row; shutting the row ends the mode.
    await page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: /^선택$/ }).click();
    await page.waitForTimeout(150);
    const selecting = await page.locator('.pm-quickbar-bulk').count();
    await more.click();
    await page.waitForTimeout(150);
    const shut = await page.evaluate(() => ({
        controls: document.querySelectorAll('.pm-quickbar-rosterhead-controls').length,
        bulk: document.querySelectorAll('.pm-quickbar-bulk').length,
        picked: document.querySelectorAll('[role="checkbox"][data-pm-avatar]').length,
    }));
    expect('shutting [⋯] folds the row and ends select mode', selecting === 1 && shut.controls === 0 && shut.bulk === 0 && shut.picked === 0, { selecting, shut });
    await more.click();
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await openPanel(page, { tools: false });
    expect('the unfolded row shuts with the panel', await page.locator('.pm-quickbar-rosterhead-controls').count() === 0);
    // Into the manager and out again: closing lands on the chat, with no panel to close after it.
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(250);
    const inManager = await page.evaluate(() => ({
        manager: !!document.getElementById('pm-manager-panel'), panel: !!document.getElementById('pm-quickbar-panel'),
        tab: document.querySelector('.pm-manager-tab-active')?.textContent ?? null,
    }));
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    const afterClose = await page.evaluate(() => ({
        manager: !!document.getElementById('pm-manager-panel'), panel: !!document.getElementById('pm-quickbar-panel'),
        dialogs: document.querySelectorAll('dialog[open]').length,
    }));
    expect('[관리자] opens the manager on its edit tab in place of the panel',
        inManager.manager && !inManager.panel && inManager.tab === '편집', inManager);
    expect('closing the manager lands on the chat, with no panel left to close',
        !afterClose.manager && !afterClose.panel && afterClose.dialogs === 0, afterClose);
    expect('0.4.3 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.5 on a phone: the quick panel's item selects and folded version line, the edit tab's
// in-place editor, the three tabs with the ways into history and groups, and the version row.
async function redesign045() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    const shot = name => page.screenshot({ path: path.join(OUT, `phone-045-${name}.png`) });
    const described = () => page.evaluate(() => window.SillyTavern.getContext().powerUserSettings.persona_description);
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);

    /* Quick panel: an item with a second choice gets a select; the folded version group shows
       its versions on one line. */
    await openPanel(page, { tools: false });
    await adopt(page);
    await page.evaluate(() => window.__popupAnswers.push('평상시'));
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(300);
    const noPicks = await page.locator('.pm-quickbar-picks').count();
    // A second choice for the first item, and a version that uses it.
    await page.evaluate(alice => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        const section = p.sections[0];
        const first = p.variants[section.id][0];
        p.variants[section.id].push({ ...first, id: 'other-body', label: '붉은 머리', text: first.text.replace('검은 머리', '붉은 머리') });
        const base = p.versions[0];
        p.versions.push({ ...base, id: 'other-version', name: '변장', picks: { ...base.picks, [section.id]: 'other-body' } });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(250);
    const picks = await page.evaluate(() => {
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const grid = document.querySelector('.pm-quickbar-picks');
        const cells = [...(grid?.querySelectorAll('.pm-quickbar-pickcell') ?? [])];
        const select = cells[0]?.querySelector('select');
        const box = select?.getBoundingClientRect();
        const groups = [...document.querySelectorAll('#pm-quickbar-panel .pm-quickbar-head .pm-quickbar-headlabel')].map(n => n.textContent);
        return {
            groups,
            cells: cells.length, name: cells[0]?.querySelector('.pm-quickbar-pickname')?.textContent,
            options: select ? [...select.options].map(o => o.text) : null,
            aria: select?.getAttribute('aria-label'),
            height: box ? Math.round(box.height) : null,
            left: grid ? Math.round(grid.querySelector('.pm-quickbar-pickcell').getBoundingClientRect().left - panel.left) : null,
            inside: !!box && box.right <= panel.right - 12 + 0.5,
        };
    });
    expect('an item gets a select in the panel only once it has a second choice',
        noPicks === 0 && picks.cells === 1 && JSON.stringify(picks.options) === '["기본","붉은 머리"]'
        && picks.aria?.endsWith('활성 선택지') && picks.height === 36 && picks.left === 13 && picks.inside, { noPicks, picks });
    expect('the panel keeps 버전 and 언어별 이름 around the new group, in that order',
        JSON.stringify(picks.groups) === '["버전","항목 선택지","언어별 이름","페르소나"]', picks.groups);
    await page.selectOption('.pm-quickbar-picks select', 'other-body');
    await page.waitForTimeout(250);
    const picked = await page.evaluate(alice => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas[alice];
        return {
            text: c.powerUserSettings.persona_description, pick: p.activePicks[p.sections[0].id],
            log: (p.log ?? []).at(-1)?.kind, shown: document.querySelector('.pm-quickbar-picks select')?.value,
            current: document.querySelector('.pm-quickbar-current')?.textContent,
        };
    }, ALICE);
    expect('the panel\'s select changes the item\'s choice and the description',
        picked.text.includes('붉은 머리') && picked.pick === 'other-body' && picked.log === 'pick' && picked.shown === 'other-body', picked);
    await shot('panel-picks');
    // Folded, the version group is one line of versions; a tap applies one.
    await foldOf(page, '버전').click();
    await page.waitForTimeout(150);
    const line = await page.evaluate(() => {
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const row = document.querySelector('.pm-quickbar-vchips');
        const chips = [...(row?.querySelectorAll('.pm-quickbar-chip') ?? [])];
        return {
            names: chips.map(chip => [chip.textContent, chip.getAttribute('aria-pressed')]),
            oneLine: new Set(chips.map(chip => Math.round(chip.getBoundingClientRect().top))).size === 1,
            left: chips[0] ? Math.round(chips[0].getBoundingClientRect().left - panel.left) : null,
            rows: document.querySelectorAll('.pm-quickbar-vrow').length,
        };
    });
    await shot('panel-version-line');
    await page.locator('.pm-quickbar-vchips .pm-quickbar-chip', { hasText: '평상시' }).click();
    await page.waitForTimeout(300);
    const applied = await page.evaluate(() => ({
        text: window.SillyTavern.getContext().powerUserSettings.persona_description,
        names: [...document.querySelectorAll('.pm-quickbar-vchips .pm-quickbar-chip')].map(chip => [chip.textContent, chip.getAttribute('aria-pressed')]),
        select: document.querySelector('.pm-quickbar-picks select')?.value,
        open: !!document.getElementById('pm-quickbar-panel'),
    }));
    // The choice moved off 평상시, so no version is marked as the one in use.
    expect('the folded version group shows its versions on one line, on the gutter',
        JSON.stringify(line.names) === '[["평상시","false"],["변장","false"]]' && line.oneLine && line.left === 13 && line.rows === 0, line);
    expect('a tap on the line applies that version',
        applied.text.includes('검은 머리') && JSON.stringify(applied.names) === '[["평상시","true"],["변장","false"]]'
        && applied.select !== 'other-body' && applied.open, applied);
    await ensureOpen(page, '버전');
    await page.waitForTimeout(150);
    expect('unfolded, the version group is its rows with their tools again',
        await page.locator('.pm-quickbar-vrow').count() === 2 && await page.locator('.pm-quickbar-vchips').count() === 0
        && await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).count() === 1);

    /* Edit tab: a body opens inside its item's row, the list and the top row staying around it. */
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__popupAnswers.push('둘째'));
    await page.locator('.pm-manager-btn', { hasText: '+ 항목 추가' }).first().click();
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({
        sections: document.querySelectorAll('.pm-manager-section').length,
        top: [...document.querySelectorAll('.pm-manager-tabbody > .pm-manager-actions .pm-manager-btn')].map(b => b.textContent),
    }));
    const firstItem = page.locator('.pm-manager-section').first();
    await firstItem.locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    const inPlace = await page.evaluate(() => {
        const panel = document.getElementById('pm-manager-panel');
        const scroll = panel.querySelector('.pm-scroll').getBoundingClientRect();
        const sections = [...panel.querySelectorAll('.pm-manager-section')];
        const open = panel.querySelector('.pm-manager-section[data-pm-editing]');
        const field = open?.querySelector('.pm-manager-editor-text');
        const box = field?.getBoundingClientRect();
        return {
            sections: sections.length, openIndex: sections.indexOf(open),
            top: [...panel.querySelectorAll('.pm-manager-tabbody > .pm-manager-actions .pm-manager-btn')].map(b => b.textContent),
            foot: [...(open?.querySelectorAll('.pm-manager-editorfoot .pm-manager-btn') ?? [])].map(b => b.textContent),
            preview: open?.querySelectorAll('.pm-manager-preview').length,
            otherPreview: sections[1]?.querySelectorAll('.pm-manager-preview').length,
            fieldLeft: box ? Math.round(box.left - scroll.left) : null, fieldRight: box ? Math.round(scroll.right - box.right) : null,
            atTop: open ? Math.round(open.getBoundingClientRect().top - scroll.top) : null,
            // A list too short to scroll further leaves the row where it is.
            maxed: (() => { const node = panel.querySelector('.pm-scroll'); return node.scrollTop >= node.scrollHeight - node.clientHeight - 1; })(),
            focused: document.activeElement === field,
            value: field?.value,
        };
    });
    await shot('edit-in-place');
    expect('[편집] opens the body inside its item\'s row, with the top row and the other items still there',
        inPlace.sections === before.sections && before.sections === 2 && inPlace.openIndex === 0
        && JSON.stringify(inPlace.top) === JSON.stringify(before.top) && inPlace.preview === 0 && inPlace.otherPreview === 1, { before, inPlace });
    expect('the open body sits on the gutter, at the top of the list\'s view, with its buttons under it and no keyboard raised',
        inPlace.fieldLeft === 12 && inPlace.fieldRight === 12 && inPlace.atTop >= 0 && (inPlace.atTop <= 8 || inPlace.maxed)
        && JSON.stringify(inPlace.foot) === '["저장","새 선택지로 저장","이력 (0)","접기"]' && !inPlace.focused && inPlace.value.includes('검은 머리'), inPlace);
    // Typing survives what is rebuilt around it: another item's drawer, and a search that does not match.
    await page.locator('.pm-manager-editor-text').fill('검은 머리, 큰 키, 안경');
    await page.locator('.pm-manager-section').nth(1).locator('.pm-manager-more').first().click();
    await page.waitForTimeout(200);
    const afterDrawer = await page.locator('.pm-manager-editor-text').inputValue();
    await page.locator('.pm-manager-section').nth(1).locator('.pm-manager-more').first().click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-tabbody > .pm-manager-actions .pm-manager-btn', { hasText: /^검색$/ }).click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-panel .pm-search-input').fill('없는낱말');
    await page.waitForTimeout(400);
    const afterSearch = await page.evaluate(() => ({
        sections: document.querySelectorAll('.pm-manager-section').length,
        value: document.querySelector('.pm-manager-editor-text')?.value ?? null,
        mark: document.querySelector('.pm-size-editor')?.textContent ?? '',
    }));
    await page.locator('.pm-manager-tabbody > .pm-manager-actions .pm-manager-btn', { hasText: '검색 닫기' }).click();
    await page.waitForTimeout(250);
    expect('typing in the open body survives another item\'s drawer and a search that hides the other items',
        afterDrawer === '검은 머리, 큰 키, 안경' && afterSearch.sections === 1 && afterSearch.value === '검은 머리, 큰 키, 안경'
        && afterSearch.mark.includes('저장 전 변경 있음'), { afterDrawer, afterSearch });
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^저장$/ }).click();
    await page.waitForTimeout(300);
    const saved = await described();
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '접기' }).click();
    await page.waitForTimeout(250);
    const folded = await page.evaluate(() => ({
        editors: document.querySelectorAll('.pm-manager-editor-text').length,
        sections: document.querySelectorAll('.pm-manager-section').length,
        preview: document.querySelector('.pm-manager-section .pm-manager-preview')?.textContent ?? '',
    }));
    expect('저장 writes the body and 접기 folds it back into its row',
        saved.includes('안경') && folded.editors === 0 && folded.sections === 2 && folded.preview.includes('안경'), { saved, folded });

    /* Three tabs. History opens from a body's [이력 (N)], with no tab lit and the band naming it. */
    const tabRow = await page.evaluate(() => [...document.querySelectorAll('.pm-manager-tab')].map(tab => tab.textContent));
    expect('the tab row is 편집, 버전, 이력, 에셋, 그룹', JSON.stringify(tabRow) === '["편집","버전","이력","에셋","그룹"]', tabRow);
    await firstItem.locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    const historyButton = page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^이력 \(\d+\)$/ });
    const historyOffered = await historyButton.count();
    await historyButton.click();
    await page.waitForTimeout(250);
    const historyScreen = await page.evaluate(() => ({
        band: document.querySelector('#pm-manager-panel .pm-band-word')?.textContent,
        lit: document.querySelectorAll('.pm-manager-tab-active').length,
        detail: document.querySelectorAll('.pm-manager-historydetail').length,
        tabs: document.querySelectorAll('.pm-manager-tab').length,
        head: [...(document.querySelector('.pm-manager-screenhead')?.children ?? [])].map(node => node.textContent),
        headHeight: Math.round(document.querySelector('.pm-manager-screenhead .pm-manager-btn')?.getBoundingClientRect().height ?? 0),
    }));
    await shot('history-screen');
    await page.locator('.pm-manager-tab', { hasText: /^편집$/ }).click();
    await page.waitForTimeout(200);
    expect('[이력 (N)] under an open body shows that choice\'s history on the history tab',
        historyOffered === 1 && historyScreen.band === '이력' && historyScreen.lit === 1 && historyScreen.detail === 1 && historyScreen.tabs === 5
        && historyScreen.head.length === 0, historyScreen);
    expect('the edit tab comes back from the history tab', await page.locator('.pm-manager-tab-active', { hasText: '편집' }).count() === 1
        && await page.locator('.pm-manager-section').count() === 2);

    /* Version row: its buttons right under the name, picture, assets and tags a line each, delete last. */
    await page.locator('.pm-manager-tab', { hasText: /^버전$/ }).click();
    await page.waitForTimeout(250);
    const vrow = page.locator('.pm-manager-version', { hasText: '평상시' }).first();
    await vrow.locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(200);
    const rowShape = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.pm-manager-version')].find(node => node.textContent.includes('평상시'));
        const head = row.querySelector('.pm-manager-rowhead').getBoundingClientRect();
        const first = row.querySelector('.pm-manager-expand .pm-manager-btn').getBoundingClientRect();
        const parts = [...row.querySelectorAll('.pm-manager-vpart')];
        const panel = document.getElementById('pm-manager-panel').getBoundingClientRect();
        return {
            order: [...row.children].map(node => (node.classList.contains('pm-manager-rowhead') ? 'head'
                : node.classList.contains('pm-manager-vpart') ? `part:${node.dataset.pmVersionPart}`
                    : node.classList.contains('pm-manager-picks') ? 'picks'
                        : node.querySelector('.pm-manager-danger') ? 'delete' : 'buttons')),
            buttons: [...row.querySelector('.pm-manager-expand').querySelectorAll('.pm-manager-btn')].map(b => b.textContent),
            gap: Math.round(first.top - head.bottom),
            parts: parts.map(part => [part.querySelector('.pm-manager-name')?.textContent, part.querySelector('.pm-manager-rowsummary')?.textContent,
                part.querySelector('.pm-manager-rowname')?.getAttribute('aria-expanded')]),
            partLeft: parts.map(part => Math.round(part.querySelector('.pm-manager-rowname').getBoundingClientRect().left - panel.left)),
            height: Math.round(row.getBoundingClientRect().height),
            images: row.querySelectorAll('.pm-manager-assetsel').length,
        };
    });
    await shot('version-row');
    expect('an open version row runs name, buttons, choices, four folded parts, delete',
        JSON.stringify(rowShape.order) === '["head","buttons","picks","part:image","part:assets","part:tags","part:link","delete"]'
        && JSON.stringify(rowShape.buttons) === '["이름 변경","복제","덮어쓰기","위로 이동","아래로 이동","비교"]'
        && rowShape.gap >= 0 && rowShape.gap <= 12, rowShape);
    expect('picture, assets, tags and linked characters are one line each with what they hold, on the row\'s edge, and the row is short',
        JSON.stringify(rowShape.parts) === '[["페르소나 이미지","지정 없음","false"],["에셋","전체","false"],["태그","없음","false"],["캐릭터 연결","없음","false"]]'
        && rowShape.partLeft.every(left => left === 13) && rowShape.images === 0 && rowShape.height < 470, rowShape);
    await vrow.locator('.pm-manager-vpart[data-pm-version-part="tags"] .pm-manager-rowname').click();
    await page.waitForTimeout(200);
    const tagsOpen = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.pm-manager-version')].find(node => node.textContent.includes('평상시'));
        return {
            open: [...row.querySelectorAll('.pm-manager-vpart')].map(part => part.querySelector('.pm-manager-rowname')?.getAttribute('aria-expanded')),
            add: [...row.querySelectorAll('.pm-manager-vpart[data-pm-version-part="tags"] .pm-manager-btn')].map(b => b.textContent),
        };
    });
    expect('a part opens on its own, with its controls under it',
        JSON.stringify(tagsOpen.open) === '["false","false","true","false"]' && tagsOpen.add.includes('+ 태그'), tagsOpen);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);

    /* Groups: a tab of the manager, and a cell of the panel's bottom row. */
    await openPanel(page, { tools: false });
    await page.locator('.pm-quickbar-footer .pm-quickbar-btn', { hasText: /^그룹$/ }).click();
    await page.waitForTimeout(300);
    const groupScreen = await page.evaluate(() => ({
        manager: !!document.getElementById('pm-manager-panel'), panel: !!document.getElementById('pm-quickbar-panel'),
        lit: document.querySelector('.pm-manager-tab-active')?.textContent,
        create: document.querySelectorAll('#pm-manager-panel .pm-quickbar-newlabel-input').length,
        head: document.querySelectorAll('.pm-manager-screenhead').length,
    }));
    await shot('group-screen');
    expect('the panel\'s 그룹 cell opens the manager on its group tab',
        groupScreen.manager && !groupScreen.panel && groupScreen.lit === '그룹' && groupScreen.create === 1 && groupScreen.head === 0, groupScreen);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    expect('0.4.5 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.6 on a phone: the panel's two ways into the manager and its folding item selects, the edit
// tab's always-open blocks and one-line items, the history tab and the drawer's pointer to it, a
// free tile column count, and asset pictures placed before they go up.
async function release046() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    const shot = name => page.screenshot({ path: path.join(OUT, `phone-046-${name}.png`) });
    const setting = key => page.evaluate(k => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings[k], key);
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);

    /* Panel: [전문 편집] and [관리자] apart; an unmanaged persona has only [관리자]. */
    await openPanel(page, { tools: false });
    const unmanaged = await page.evaluate(() => [...document.querySelectorAll('.pm-quickbar-footer .pm-quickbar-btn')].map(b => b.textContent));
    await adopt(page);
    await page.evaluate(alice => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        const section = p.sections[0];
        const first = p.variants[section.id][0];
        p.variants[section.id].push({ ...first, id: 'other-body', label: '붉은 머리', text: first.text.replace('검은 머리', '붉은 머리') });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(250);
    const entries = await page.evaluate(() => {
        const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('.pm-quickbar-footer .pm-quickbar-btn')];
        const boxes = buttons.map(b => b.getBoundingClientRect());
        return {
            words: buttons.map(b => b.textContent),
            aria: buttons.map(b => b.getAttribute('aria-label')),
            oneLine: new Set(boxes.map(r => Math.round(r.top))).size === 1,
            atBottom: Math.round(document.querySelector('#pm-quickbar-panel .pm-scroll').getBoundingClientRect().bottom - boxes[0].bottom) === 0,
            inside: boxes[0].left >= panel.left - 0.5 && boxes.at(-1).right <= panel.right + 0.5,
            sameWidth: Math.max(...boxes.map(r => r.width)) - Math.min(...boxes.map(r => r.width)) <= 1.5,
            heights: boxes.map(r => Math.round(r.height)),
            lines: buttons.map(cell => { const range = document.createRange(); range.selectNodeContents(cell); return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size; }),
            current: [...document.querySelectorAll('.pm-quickbar-currentrow .pm-quickbar-btn')].map(b => b.textContent),
        };
    });
    await shot('panel');
    expect('the panel\'s bottom row offers 편집, 버전, 이력, 에셋, 그룹, 관리자 in equal cells 44px tall; an unmanaged persona has no 편집',
        JSON.stringify(unmanaged) === '["버전","이력","에셋","그룹","관리자"]' && JSON.stringify(entries.words) === '["편집","버전","이력","에셋","그룹","관리자"]'
        && entries.aria[0] === '전문 편집 화면 열기' && entries.aria[1] === '관리자 화면: 버전' && entries.aria[5] === '관리자 화면 열기'
        && entries.oneLine && entries.atBottom && entries.inside && entries.sameWidth && entries.heights.every(h => h === 44)
        && entries.lines.every(n => n === 1) && JSON.stringify(entries.current) === '["설명문 복사"]', { unmanaged, entries });
    // Each cell lands on its own screen, and the manager's tab row is at the bottom on a phone.
    await page.locator('.pm-quickbar-footer .pm-quickbar-btn', { hasText: /^이력$/ }).click();
    await page.waitForTimeout(300);
    const bottomTabs = await page.evaluate(() => {
        const panel = document.getElementById('pm-manager-panel');
        const box = panel.getBoundingClientRect();
        const tabs = panel.querySelector('.pm-manager-tabs').getBoundingClientRect();
        const scroll = panel.querySelector('.pm-scroll').getBoundingClientRect();
        const header = panel.querySelector('.pm-manager-header').getBoundingClientRect();
        return {
            lit: panel.querySelector('.pm-manager-tab-active')?.textContent,
            atBottom: Math.round(box.bottom - tabs.bottom) <= 3,
            underBody: tabs.top >= scroll.bottom - 0.5,
            // Body, then the header with the persona picker, then the tab row.
            bodyUnderHeader: header.top >= scroll.bottom - 0.5 && tabs.top >= header.bottom - 0.5 && Math.round(scroll.top - box.top) <= 3,
            picker: !!panel.querySelector('.pm-manager-header .pm-manager-target'),
            tabHeight: Math.round(tabs.height),
            quickPanel: !!document.getElementById('pm-quickbar-panel'),
        };
    });
    await shot('manager-bottom-tabs');
    expect('the panel\'s 이력 cell opens the history tab, and on a phone the persona picker\'s row and the tab row sit at the bottom, under the body',
        bottomTabs.lit === '이력' && bottomTabs.atBottom && bottomTabs.underBody && bottomTabs.bodyUnderHeader && bottomTabs.picker && bottomTabs.tabHeight >= 40
        && !bottomTabs.quickPanel, bottomTabs);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    await openPanel(page, { tools: false });

    /* The item selects fold like the groups around them, and stay folded. */
    const picksHead = page.locator('.pm-quickbar-foldhead', { hasText: '항목 선택지' });
    const openAtFirst = await page.locator('.pm-quickbar-picks').count();
    await picksHead.click();
    await page.waitForTimeout(150);
    const foldedPicks = await page.evaluate(() => {
        const head = [...document.querySelectorAll('.pm-quickbar-foldhead')].find(node => node.textContent.includes('항목 선택지'));
        return { grid: document.querySelectorAll('.pm-quickbar-picks').length, expanded: head?.getAttribute('aria-expanded'), summary: head?.querySelector('.pm-quickbar-foldsummary')?.textContent };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await openPanel(page, { tools: false });
    const stillFolded = await page.locator('.pm-quickbar-picks').count();
    await picksHead.click();
    await page.waitForTimeout(150);
    expect('the item selects are open at first, fold on their head, stay folded across panels, and open again',
        openAtFirst === 1 && foldedPicks.grid === 0 && foldedPicks.expanded === 'false' && foldedPicks.summary === '1개'
        && stillFolded === 0 && await page.locator('.pm-quickbar-picks').count() === 1 && await setting('quickPicksOpen') === true, { openAtFirst, foldedPicks, stillFolded });

    /* [전문 편집] lands on the whole description in its boxes. */
    await page.locator('.pm-quickbar-fulltext').click();
    await page.waitForTimeout(300);
    const landed = await page.evaluate(() => ({
        manager: !!document.getElementById('pm-manager-panel'), panel: !!document.getElementById('pm-quickbar-panel'),
        full: document.querySelectorAll('#pm-manager-panel .pm-full').length,
        boxes: document.querySelectorAll('#pm-manager-panel .pm-full textarea').length,
    }));
    await shot('fulltext-direct');
    expect('[전문 편집] opens the manager straight on the full-text screen', landed.manager && !landed.panel && landed.full === 1 && landed.boxes >= 1, landed);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);

    /* Edit tab: 페르소나 and 언어별 이름 are there without [설정] and cannot fold; items are one line. */
    await openPanel(page, { tools: false });
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(250);
    await page.evaluate(() => window.__popupAnswers.push('둘째'));
    await page.locator('.pm-manager-btn', { hasText: '+ 항목 추가' }).first().click();
    await page.waitForTimeout(300);
    // A new item opens for writing.
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '접기' }).click();
    await page.waitForTimeout(200);
    const editTab = await page.evaluate(() => {
        const body = document.querySelector('.pm-manager-tabbody');
        const pinned = [...body.querySelectorAll(':scope > .pm-manager-pinned')];
        const items = [...body.querySelectorAll('.pm-manager-section')];
        const head = items[0].querySelector('.pm-manager-rowhead');
        const tops = [...head.children].map(node => { const r = node.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
        return {
            pinned: pinned.map(box => box.querySelector(':scope > .pm-manager-rowhead .pm-manager-name')?.textContent),
            summaries: pinned.map(box => box.querySelector(':scope > .pm-manager-rowhead .pm-manager-rowsummary')?.textContent),
            folded: pinned.map(box => box.querySelector(':scope > .pm-manager-rowhead .pm-manager-rowname')?.getAttribute('aria-expanded')),
            bodies: pinned.map(box => box.children.length),
            rowHeights: pinned.map(box => Math.round(box.getBoundingClientRect().height)),
            beforeItems: pinned.every(box => !!(box.compareDocumentPosition(items[0]) & Node.DOCUMENT_POSITION_FOLLOWING)),
            settingsRows: body.querySelectorAll(':scope > .pm-manager-fold:not(.pm-manager-pinned)').length,
            headWords: [...head.querySelectorAll('.pm-manager-btn, select')].map(node => (node.tagName === 'SELECT' ? 'select' : node.textContent)),
            headOneLine: Math.max(...tops) - Math.min(...tops) <= 2,
            selects: items.map(item => item.querySelectorAll('.pm-manager-rowhead select').length),
            heights: items.map(item => Math.round(item.getBoundingClientRect().height)),
            captions: body.querySelectorAll('.pm-manager-section .pm-manager-picklabel').length,
        };
    });
    await page.evaluate(() => document.querySelector('.pm-manager-section')?.scrollIntoView({ block: 'center' }));
    await shot('edit-tab');
    expect('페르소나 and 언어별 이름 are in the edit tab without [설정], each as its folded title line over the items',
        JSON.stringify(editTab.pinned) === '["페르소나","언어별 이름"]' && JSON.stringify(editTab.folded) === '["false","false"]'
        && editTab.summaries[0] === 'Alice' && editTab.summaries[1] === '등록된 다른 이름 없음'
        && editTab.bodies.every(n => n === 1) && editTab.rowHeights.every(h => h <= 46) && editTab.beforeItems && editTab.settingsRows === 0, editTab);
    expect('an item is one line (name, its select only with a second choice, 편집, drag, ⋯) plus its preview',
        editTab.headOneLine && JSON.stringify(editTab.selects) === '[1,0]' && editTab.headWords.includes('편집') && editTab.headWords[0] === 'select'
        && editTab.captions === 0 && editTab.heights.every(h => h <= 80), editTab);
    const personaLine = page.locator('.pm-manager-pinned > .pm-manager-rowhead > .pm-manager-rowname', { hasText: '페르소나' });
    await personaLine.click();
    await page.waitForTimeout(200);
    const opened = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('.pm-manager-pinned')];
        return {
            rows: boxes[0].querySelectorAll('.pm-manager-valuerow').length,
            buttons: [...boxes[0].querySelectorAll('.pm-manager-btn')].map(b => b.textContent),
            other: boxes[1].children.length,
        };
    });
    await personaLine.click();
    await page.waitForTimeout(200);
    const closedAgain = await page.evaluate(() => document.querySelector('.pm-manager-pinned').children.length);
    await page.locator('.pm-manager-pinned > .pm-manager-rowhead > .pm-manager-rowname', { hasText: '언어별 이름' }).click();
    await page.waitForTimeout(200);
    const namesOpened = await page.locator('.pm-manager-pinned .pm-manager-nameedit').count();
    await page.locator('.pm-manager-pinned > .pm-manager-rowhead > .pm-manager-rowname', { hasText: '언어별 이름' }).click();
    await page.waitForTimeout(200);
    expect('a tap on either title line opens that block alone, and another folds it back',
        opened.rows >= 2 && opened.buttons.includes('교체') && opened.buttons.includes('현재 페르소나 삭제') && opened.other === 1
        && closedAgain === 1 && namesOpened === 4 && await page.locator('.pm-manager-pinned .pm-manager-nameedit').count() === 0, { opened, closedAgain, namesOpened });

    /* History is a tab again, and the settings drawer says where its settings' subject is read. */
    await page.locator('.pm-manager-tab', { hasText: /^이력$/ }).click();
    await page.waitForTimeout(250);
    const historyTab = await page.evaluate(() => ({
        tabs: [...document.querySelectorAll('.pm-manager-tab')].map(tab => tab.textContent),
        lit: document.querySelector('.pm-manager-tab-active')?.textContent,
        log: document.querySelectorAll('.pm-manager-logbox').length,
        head: document.querySelectorAll('.pm-manager-screenhead').length,
    }));
    await shot('history-tab');
    expect('the history tab is in the tab row and shows the change log',
        JSON.stringify(historyTab.tabs) === '["편집","버전","이력","에셋","그룹"]' && historyTab.lit === '이력' && historyTab.log === 1 && historyTab.head === 0, historyTab);

    /* The manager's persona picker sorts by its own setting, on the measures the panel's list has. */
    await page.evaluate(alice => {
        const c = window.SillyTavern.getContext();
        c.powerUserSettings.persona_descriptions['1700000000001-bob.png'].description = 'x'.repeat(400);
        c.extensionSettings['persona-manager'].personas[alice].versions.push({ id: 'sort-v', name: '정렬 시험', picks: {} });
    }, ALICE);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(250);
    const pickerNames = () => page.evaluate(() => [...document.querySelectorAll('.pm-manager-personarow .pm-manager-name')].map(n => n.textContent));
    const sortSelect = page.locator('.pm-manager-pickerorder select').first();
    const sortOptions = await sortSelect.evaluate(node => [...node.options].map(o => o.text));
    const byName = await pickerNames();
    await sortSelect.selectOption('size');
    await page.waitForTimeout(250);
    const bySize = await pickerNames();
    await sortSelect.selectOption('versions');
    await page.waitForTimeout(250);
    const byVersions = await pickerNames();
    await sortSelect.selectOption('nameDesc');
    await page.waitForTimeout(250);
    const byNameDesc = await pickerNames();
    await shot('picker-sort');
    const pickerStored = [await setting('pickerSortBy'), await setting('sortBy')];
    await sortSelect.selectOption('name');
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(200);
    expect('the manager\'s picker offers twelve orders, the two new measures among them',
        sortOptions.length === 12 && sortOptions.includes('버전 많은 순') && sortOptions.includes('설명문 짧은 순'), sortOptions);
    expect('the picker sorts by name, description length, version count and name reversed, on a setting of its own',
        byName[0] === 'Alice' && bySize[0] === 'Bob' && byVersions[0] === 'Alice' && byNameDesc[0].startsWith('Carol')
        && pickerStored[0] === 'nameDesc' && pickerStored[1] !== 'nameDesc', { byName, bySize, byVersions, byNameDesc, pickerStored });

    /* Assets: one top row; one picked picture is placed first, several go up as they are. */
    await page.locator('.pm-manager-tab', { hasText: /^에셋$/ }).click();
    await page.waitForTimeout(400);
    const assetTop = await page.evaluate(() => {
        const body = document.querySelector('.pm-manager-tabbody');
        const buttons = [...body.querySelectorAll('.pm-manager-upload .pm-manager-btn')];
        return {
            words: buttons.map(b => b.textContent),
            oneLine: new Set(buttons.map(b => Math.round(b.getBoundingClientRect().top))).size === 1,
            firstIsRow: body.firstElementChild?.classList.contains('pm-manager-upload'),
            otherRows: body.querySelectorAll(':scope > .pm-manager-actions').length,
        };
    });
    expect('upload, search and refresh share the asset tab\'s one top row',
        JSON.stringify(assetTop.words) === '["이미지 업로드","검색","목록 새로고침"]' && assetTop.oneLine && assetTop.firstIsRow && assetTop.otherRows === 0, assetTop);
    await page.evaluate(() => { window.__uploads = []; window.__toasts.length = 0; });
    const fileInput = page.locator('.pm-manager-upload input[type="file"]');
    await fileInput.setInputFiles({ name: 'crop-test.png', mimeType: 'image/png', buffer: PICTURE });
    await page.waitForTimeout(500);
    const placing = await page.evaluate(() => {
        const box = document.querySelector('.pm-manager-tabbody .pm-framing');
        return {
            head: box?.querySelector('.pm-manager-picklabel')?.textContent ?? null,
            buttons: [...(box?.querySelectorAll('.pm-manager-btn') ?? [])].map(b => b.textContent),
            uploads: window.__uploads.length,
        };
    });
    await page.evaluate(() => document.querySelector('.pm-framing')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);
    await shot('asset-framing');
    // As long as the cut takes on a busy machine.
    const sent = () => page.waitForFunction(() => window.__uploads.length && !document.querySelector('.pm-framing'), null, { timeout: 8000 }).catch(() => {});
    await page.locator('.pm-framing .pm-manager-btn', { hasText: '현재 위치로 적용' }).click();
    await sent();
    await page.waitForTimeout(200);
    const cropped = await page.evaluate(() => ({ uploads: [...window.__uploads], editor: document.querySelectorAll('.pm-framing').length, toasts: window.__toasts.map(t => t.join(': ')) }));
    expect('one picked asset picture opens the position and size editor before anything goes up',
        placing.head === 'crop-test.png 위치·크기' && placing.buttons.includes('현재 위치로 적용') && placing.buttons.includes('원본 그대로 적용')
        && placing.buttons.includes('취소') && placing.uploads === 0, placing);
    expect('[현재 위치로 적용] uploads the cut picture under the same name and format, and closes the editor',
        cropped.uploads.length === 1 && cropped.uploads[0].name === 'crop-test.png' && cropped.uploads[0].type === 'image/png'
        && cropped.uploads[0].height === 8 && cropped.uploads[0].width < 8 && cropped.uploads[0].width >= 4 && cropped.editor === 0
        && cropped.toasts.some(t => t.startsWith('success')), cropped);
    await page.evaluate(() => { window.__uploads = []; });
    await fileInput.setInputFiles({ name: 'whole-test.png', mimeType: 'image/png', buffer: PICTURE });
    await page.waitForTimeout(500);
    await page.locator('.pm-framing .pm-manager-btn', { hasText: '원본 그대로 적용' }).click();
    await sent();
    await page.waitForTimeout(200);
    const whole = await page.evaluate(() => [...window.__uploads]);
    await page.evaluate(() => { window.__uploads = []; });
    await fileInput.setInputFiles([
        { name: 'many-1.png', mimeType: 'image/png', buffer: PICTURE },
        { name: 'many-2.png', mimeType: 'image/png', buffer: PICTURE },
    ]);
    await page.waitForTimeout(800);
    const many = await page.evaluate(() => ({ uploads: window.__uploads.map(u => [u.name, u.width, u.height]), editor: document.querySelectorAll('.pm-framing').length }));
    expect('[원본 그대로 적용] uploads the picture whole, and several pictures picked at once go up without the editor',
        whole.length === 1 && whole[0].width === 8 && whole[0].height === 8
        && JSON.stringify(many.uploads) === '[["many-1.png",8,8],["many-2.png",8,8]]' && many.editor === 0, { whole, many });
    // A picture already in the folder: its row offers the editor, and the cut replaces the file after a question.
    await page.evaluate(() => { window.__uploads = []; window.__lastPopup = null; });
    const assetRow = page.locator('.pm-manager-assetrow', { hasText: 'Walk' }).first();
    await assetRow.locator('.pm-manager-more').click();
    await page.waitForTimeout(150);
    await assetRow.locator('.pm-manager-btn', { hasText: '위치·크기 조절' }).click();
    await page.waitForTimeout(600);
    const existing = await page.evaluate(() => ({
        head: document.querySelector('.pm-framing .pm-manager-picklabel')?.textContent ?? null,
        buttons: [...document.querySelectorAll('.pm-framing .pm-manager-btn')].map(b => b.textContent),
    }));
    await page.locator('.pm-framing .pm-manager-btn', { hasText: '현재 위치로 적용' }).click();
    await page.waitForTimeout(800);
    const replaced = await page.evaluate(() => ({
        asked: window.__lastPopup?.message?.textContent ?? String(window.__lastPopup?.message ?? ''),
        uploads: window.__uploads.map(u => [u.name, u.type]), editor: document.querySelectorAll('.pm-framing').length,
    }));
    expect('an asset row\'s [위치·크기 조절] cuts the picture in the folder and replaces it after a question that says it cannot be undone',
        existing.head === 'Walk.png 위치·크기' && existing.buttons.includes('현재 위치로 적용') && !existing.buttons.includes('원본 그대로 적용')
        && replaced.asked.includes('원본 복구 불가') && JSON.stringify(replaced.uploads) === '[["Walk.png","image/png"]]' && replaced.editor === 0, { existing, replaced });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);

    /* Settings drawer: any column count, and where history is read. */
    await page.locator('#persona-manager_settings .pm-settings-header').click();
    await page.waitForTimeout(150);
    const columns = page.locator('#persona-manager_settings input[data-pm-key="rosterTileColumns"]');
    const columnField = await page.evaluate(() => {
        const input = document.querySelector('#persona-manager_settings input[data-pm-key="rosterTileColumns"]');
        const hints = [...document.querySelectorAll('#persona-manager_settings .pm-settings-hint')].map(node => node.textContent);
        return { type: input?.type, min: input?.min, max: input?.max, where: hints.includes('이력과 변경 기록 위치: 관리자 화면 ▸ 이력 탭') };
    });
    await columns.fill('7');
    await columns.blur();
    await page.waitForTimeout(250);
    const seven = await setting('rosterTileColumns');
    await page.evaluate(() => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.rosterViewMode = 'tiles';
        document.dispatchEvent(new CustomEvent('pm:changed'));
    });
    await openPanel(page, { tools: false });
    const grid = await page.evaluate(() => getComputedStyle(document.querySelector('#pm-quickbar-panel .pm-quickbar-tiles')).gridTemplateColumns.split(' ').length);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await columns.fill('40');
    await columns.blur();
    await page.waitForTimeout(250);
    expect('the tile column count is a number from 0 to 12, and the panel lays its tiles out in that many',
        columnField.type === 'number' && columnField.min === '0' && columnField.max === '12' && seven === 7 && grid === 7
        && await setting('rosterTileColumns') === 12, { columnField, seven, grid });
    expect('the drawer\'s history section says where history and the change log are read', columnField.where, columnField);
    expect('0.4.6 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.7 on a phone: fixes from the full review that only a page can show. Each check failed on 0.4.6.
async function review047() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    await openPanel(page, { tools: false });
    await adopt(page);
    // A second body for the first item, a version of the combination in use, then another pick
    // (unsaved); and an item with two choices and no pick.
    await page.evaluate(alice => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        const section = p.sections[0];
        const first = p.variants[section.id][0];
        p.variants[section.id].push({ ...first, id: 'red-body', label: '붉은 머리', text: `${first.text} 붉은` });
        p.versions.push({ id: 'v-047', name: 'v047', picks: { ...p.activePicks }, tags: [] });
        p.activePicks = { ...p.activePicks, [section.id]: 'red-body' };
        p.sections.push({ id: 'nopick', name: '말투' });
        p.variants.nopick = [{ id: 'np1', label: '반말', text: '' }, { id: 'np2', label: '존댓말', text: '' }];
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(250);

    /* Quick panel: a version applied from the folded group offers the way back right there. */
    const versionHead = foldOf(page, '버전');
    if ((await versionHead.getAttribute('aria-expanded')) === 'true') await versionHead.click();
    await page.waitForTimeout(150);
    await page.locator('.pm-quickbar-vchips button', { hasText: 'v047' }).click();
    await page.waitForTimeout(300);
    const folded = await page.evaluate(() => ({
        expanded: document.querySelector('[data-pm-tap="버전"]')?.getAttribute('aria-expanded'),
        restore: [...document.querySelectorAll('#pm-quickbar-panel [data-pm-act="restore"]')].map(node => node.textContent),
        noPick: [...(document.querySelector('select[data-pm-pick-section="nopick"]')?.options ?? [])].map(o => o.textContent),
    }));
    expect('a version applied from the folded version group shows 직전 구성 복원 in its heading',
        folded.expanded === 'false' && folded.restore.some(text => text.includes('직전 구성 복원')), folded);
    expect('an item with no pick lists its choices without a deleted-choice entry',
        JSON.stringify(folded.noPick) === '["반말","존댓말"]', folded);

    /* Manager: a choice's [⋯] closed again leaves its item's choices on screen. */
    await openManager(page);
    await page.locator('.pm-manager-section .pm-manager-rowname').first().click();
    await page.waitForTimeout(200);
    const choiceMore = page.locator('.pm-manager-variantrow .pm-manager-more').first();
    await choiceMore.click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-variantrow .pm-manager-more').first().click();
    await page.waitForTimeout(200);
    const choices = await page.locator('.pm-manager-variantrow').count();
    expect('closing a choice\'s ⋯ keeps its item\'s choices shown', choices >= 2, { choices });

    /* Manager: the 페르소나 title row opened on one visit is folded on the next. */
    await tapFold(page, '페르소나');
    await page.waitForTimeout(150);
    const openedFold = await page.locator('.pm-manager-pinned .pm-manager-rowname', { hasText: '페르소나' }).first().getAttribute('aria-expanded');
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    await openManager(page);
    const reopenedFold = await page.locator('.pm-manager-pinned .pm-manager-rowname', { hasText: '페르소나' }).first().getAttribute('aria-expanded');
    expect('the 페르소나 title row starts folded on a new visit', openedFold === 'true' && reopenedFold === 'false', { openedFold, reopenedFold });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    expect('0.4.7 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.8 on a phone. Each check failed on 0.4.7, but for the one on a picture given up for a new
// persona, which guards the rule that keeps work begun during the mint.
async function review048() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 411, height: 800 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    await openPanel(page, { tools: false });
    await adopt(page);
    // Three items, the first with a body longer than its box, and a version showing Walk.png cropped.
    await page.evaluate(alice => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        p.sections[0].name = '첫째';
        p.variants[p.sections[0].id][0].text = Array.from({ length: 120 }, (_, i) => `${i + 1}번째 줄`).join('\n');
        for (const [id, name] of [['two', '둘째'], ['three', '셋째']]) {
            p.sections.push({ id, name });
            p.variants[id] = [{ id: `${id}-v`, label: '기본', text: `${name} 본문`, updatedAt: 1 }];
            p.activePicks[id] = `${id}-v`;
        }
        p.versions.push({ id: 'v-048', name: 'v048', picks: { ...p.activePicks }, tags: [], avatarAsset: 'Walk', avatarAssetExact: true, avatarCrop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    const record = read => page.evaluate(([alice, body]) => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        return new Function('p', `return ${body}`)(p);
    }, [ALICE, read]);
    const pmButton = (text, scope = '#pm-manager-panel') => page.locator(`${scope} .pm-manager-btn`, { hasText: text }).first();
    const pictures = () => page.evaluate(() => [...document.querySelectorAll('#chat [mesid="0"] img.pm-asset')].map(img => decodeURIComponent(img.getAttribute('src').split('?')[0])));

    /* Chat pictures: a tag naming a picture uploaded later, and the style picked afterwards. */
    await page.evaluate(() => {
        document.querySelector('#chat [mesid="0"] .mes_text').textContent = '{{pimg::wave}} / {{pimg::persona_1700000000001-bob/hi}}';
    });
    await page.waitForTimeout(300);
    const before = await pictures();
    await page.evaluate(() => {
        window.__spriteFiles['persona_1700000000000-alice'].push('wave.png');
        window.__spriteFiles['persona_1700000000001-bob'] = ['hi.png'];
    });
    await openManager(page, '에셋');
    await pmButton('목록 새로고침').click();
    await page.waitForTimeout(300);
    const own = await pictures();
    expect('a tag naming a picture uploaded later becomes that picture in the open chat',
        before.length === 0 && own.length === 1 && own[0].endsWith('/wave.png'), { before, own });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:assets-changed', { detail: { avatar: '1700000000001-bob.png' } })));
    await page.waitForTimeout(300);
    const both = await pictures();
    expect('a tag naming another persona\'s folder is asked again once that folder changed',
        both.length === 2 && both[1].endsWith('/hi.png'), both);
    await page.evaluate(() => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.assetStyle = 'polaroid';
        document.dispatchEvent(new CustomEvent('pm:changed'));
    });
    await page.waitForTimeout(250);
    const styled = await page.evaluate(() => {
        const thumb = document.querySelector('.pm-manager-assetrow .pm-asset');
        const style = getComputedStyle(thumb);
        return {
            chat: [...document.querySelectorAll('#chat img.pm-asset')].map(img => img.className),
            thumb: thumb.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        };
    });
    expect('a picture style picked later reaches the pictures already in the chat',
        styled.chat.length >= 2 && styled.chat.every(name => name.includes('pm-asset-polaroid')), styled);
    expect('the asset tab\'s thumbnail keeps its picture whole in the polaroid style', styled.thumb >= 50, styled);

    /* Assets: the picker backed out of, a search typed during a refresh, and crops of a cut picture. */
    const upload = page.locator('#pm-manager-panel input[type="file"]').first();
    await upload.evaluate(input => input.dispatchEvent(new Event('cancel', { bubbles: true })));
    await page.waitForTimeout(150);
    expect('backing out of the file picker leaves the manager open', await page.locator('#pm-manager-panel').count() === 1);
    await pmButton(/^검색$/).click();
    await page.waitForTimeout(150);
    await page.evaluate(() => { window.__spriteDelay = 500; });
    await pmButton('목록 새로고침').click();
    await page.locator('#pm-manager-panel input[type="search"], #pm-manager-panel .pm-quickbar-search').first().fill('wa');
    await page.waitForTimeout(250);
    const during = await page.locator('.pm-manager-assetrow').count();
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.waitForTimeout(700);
    const query = await page.locator('#pm-manager-panel input[type="search"], #pm-manager-panel .pm-quickbar-search').first().inputValue().catch(() => null);
    await page.evaluate(() => { window.__spriteDelay = 0; });
    expect('a search typed while the list is read again keeps its rows and its words', during === 2 && query === 'wa', { during, query });

    const walk = page.locator('.pm-manager-assetrow', { hasText: 'Walk' }).first();
    await walk.locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(200);
    await pmButton('위치·크기 조절').click();
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.__spriteFail = true; });
    await pmButton('현재 위치로 적용').click();
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__spriteFail = false; });
    const cutInPlace = await record('p.versions.find(v => v.id === "v-048").avatarCrop');
    expect('a picture cut in place drops the version\'s old crop though the folder could not be listed', cutInPlace === null, cutInPlace);
    await record('void (p.versions.find(v => v.id === "v-048").avatarCrop = { x: 0, y: 0, w: 0.5, h: 0.5 })');
    await pmButton('다시 시도').click();
    await page.waitForTimeout(300);
    await page.locator('#pm-manager-panel input[type="file"]').first().setInputFiles({ name: 'Walk.png', mimeType: 'image/png', buffer: PICTURE });
    await page.waitForTimeout(400);
    await pmButton('현재 위치로 적용').click();
    await page.waitForTimeout(500);
    const cutUpload = await record('p.versions.find(v => v.id === "v-048").avatarCrop');
    expect('a cut picture uploaded under the same name drops the version\'s old crop too', cutUpload === null, cutUpload);

    /* Groups: a name half typed outlives a redraw. */
    await page.locator('.pm-manager-tab', { hasText: '그룹' }).click();
    await page.waitForTimeout(200);
    await page.locator('#pm-manager-panel .pm-quickbar-newlabel-input').fill('새 그룹');
    await pmButton(/^검색$/).click();
    await page.waitForTimeout(250);
    const group = await page.locator('#pm-manager-panel .pm-quickbar-newlabel-input').inputValue();
    expect('a group name half typed outlives a redraw', group === '새 그룹', group);

    /* The body editor: scroll and marks after a save, an undo beside it, a drag, the full text. */
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await page.waitForTimeout(200);
    const item = name => page.locator('.pm-manager-section', { hasText: name }).first();
    const field = page.locator('.pm-manager-editor-text');
    await item('첫째').locator('.pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    await field.evaluate(area => { area.focus(); area.setSelectionRange(0, 0); });
    await page.keyboard.type('고침 ');
    const placed = await page.evaluate(() => { const box = document.querySelector('#pm-manager-panel > .pm-scroll'); box.scrollTop = 400; return { screen: Math.round(box.scrollTop) }; });
    // Past the typing pause and its token count, either of which repaints the line by itself.
    await page.waitForTimeout(900);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(250);
    const saved = await page.evaluate(() => ({
        focused: document.activeElement?.className,
        line: document.querySelector('.pm-size-editor').textContent,
        filled: document.querySelector('[data-pm-save]').classList.contains('pm-manager-primary'),
    }));
    expect('a save by Ctrl+S takes the unsaved marks off at once',
        saved.focused === 'pm-manager-editor-text' && !saved.line.includes('저장 전 변경') && !saved.filled, saved);
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(300);
    const scrolled = await page.evaluate(() => ({ screen: Math.round(document.querySelector('#pm-manager-panel > .pm-scroll').scrollTop), inBox: document.querySelector('.pm-manager-editor-text').scrollTop }));
    expect('the screen keeps its place over the redraw, and the body box has nothing to scroll', Math.abs(scrolled.screen - placed.screen) <= 2 && placed.screen > 100 && scrolled.inBox === 0, { placed, scrolled });

    await field.focus();
    const names = () => page.locator('.pm-manager-section').evaluateAll(rows => rows.map(row => row.dataset.pmSection));
    const grip = await item('셋째').locator('.pm-draghandle').boundingBox();
    const onto = await item('둘째').boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, onto.y + 4, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(350);
    const shown = await names();
    const stored = await record('p.sections.map(s => s.id)');
    expect('an item dropped while a text box has the focus shows in its new place at once',
        stored.indexOf('three') < stored.indexOf('two') && JSON.stringify(shown) === JSON.stringify(stored), { shown, stored });

    await item('둘째').locator('.pm-manager-more').first().click();
    await page.waitForTimeout(200);
    await item('둘째').locator('.pm-manager-btn', { hasText: /^삭제$/ }).first().click();
    await page.waitForTimeout(350);
    const undo = await page.locator('.pm-manager-undo').count();
    expect('a delete beside an open body editor offers its undo', undo === 1 && await field.count() === 1, { undo });

    await field.fill('임시 글');
    await pmButton('전문 편집').click();
    await page.waitForTimeout(300);
    await page.locator('.pm-full-text').first().fill('전문에서 고친 글');
    await pmButton('전체 저장').click();
    await page.waitForTimeout(300);
    const kept = await record('({ text: p.variants[p.sections[0].id][0].text, history: (p.history[p.variants[p.sections[0].id][0].id] ?? []).map(e => e.text) })');
    expect('typing kept as a draft joins the history when the full text replaces its body',
        kept.text === '전문에서 고친 글' && kept.history.includes('임시 글'), { text: kept.text, history: kept.history.map(text => text.slice(0, 20)) });
    await pmButton('목록으로').click();
    await page.waitForTimeout(250);

    /* A new persona made with typing open: the typing waits as a draft on the persona left. */
    await item('첫째').locator('.pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    await field.fill('만들기 전 글');
    await tapFold(page, '페르소나');
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__popupAnswers.push('Dora'); });
    await pmButton('새 페르소나 생성').click();
    await page.waitForTimeout(900);
    const landed = await page.locator('.pm-manager-target').first().textContent();
    await page.locator('.pm-manager-target').first().click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-personarow', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(300);
    await item('첫째').locator('.pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    const draft = await field.inputValue();
    expect('typing open when a new persona is made is there on coming back', landed.includes('Dora') && draft === '만들기 전 글', { landed, draft });

    /* A picked picture given up for a new persona: the screen goes to the persona made. */
    await tapFold(page, '페르소나');
    await page.waitForTimeout(200);
    await page.locator('#pm-manager-panel input[type="file"]').first().setInputFiles({ name: 'face.png', mimeType: 'image/png', buffer: PICTURE });
    await page.waitForTimeout(400);
    const placing = await page.locator('.pm-framing').count();
    await page.evaluate(() => { window.__popupAnswers.push(true, 'Eve'); });
    await pmButton('새 페르소나 생성').click();
    await page.waitForTimeout(900);
    const given = { placing, target: await page.locator('.pm-manager-target').first().textContent(), left: await page.locator('.pm-framing').count() };
    expect('a new persona made after giving up a picked picture is the one shown', given.placing === 1 && given.target.includes('Eve') && given.left === 0, given);

    /* The picker's mark on a round tile is whole. */
    await page.evaluate(() => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.pickerViewMode = 'tiles';
    });
    await page.locator('.pm-manager-target').first().click();
    await page.waitForTimeout(300);
    const mark = await page.evaluate(() => {
        const node = document.querySelector('.pm-manager-tileuse');
        if (!node) return null;
        node.scrollIntoView({ block: 'center' });
        const r = node.getBoundingClientRect();
        return [[r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2]].map(([x, y]) => document.elementFromPoint(x, y) === node);
    });
    await page.screenshot({ path: path.join(OUT, 'review048-picker-tiles.png') });
    expect('the 사용 중 mark on a round tile is not cut by the picture\'s shape', mark?.every(Boolean) === true, mark);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);

    /* The settings drawer: a refused cap goes back in a field that kept the focus. */
    const cap = page.locator('[data-pm-key="historyPerVariant"]');
    await page.evaluate(() => {
        document.querySelector('#pm-quickbar-panel') && document.querySelector('#pm-quickbar-backdrop')?.click();
        const content = document.querySelector('.pm-settings-content');
        if (content.style.display === 'none') document.querySelector('.pm-settings .inline-drawer-toggle, .pm-settings-header')?.click();
        window.__popupAnswers.push(false);
    });
    await page.waitForTimeout(250);
    await cap.focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(250);
    const number = { shown: await cap.inputValue(), stored: await page.evaluate(() => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.historyPerVariant) };
    expect('a lowered history cap answered with no goes back in the field', number.shown === String(number.stored), number);
    expect('0.4.8 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.9 on a desktop. Each check failed on 0.4.8.
async function review049() {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1000, height: 860 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const record = read => page.evaluate(([alice, body]) => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        return new Function('p', `return ${body}`)(p);
    }, [ALICE, read]);
    const pmButton = (text, scope = '#pm-manager-panel') => page.locator(`${scope} .pm-manager-btn`, { hasText: text }).first();
    await openPanel(page, { tools: false });
    await adopt(page);

    /* Keys pressed in our screens stay there: SillyTavern's hotkeys send, regenerate and stop. */
    await openManager(page);
    await page.evaluate(() => { window.__documentKeys.length = 0; });
    await page.locator('.pm-manager-section .pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-editor-text').focus();
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Alt+Enter');
    await page.locator('.pm-manager-tab').nth(1).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const heard = { keys: await page.evaluate(() => [...window.__documentKeys]), open: await page.locator('#pm-manager-panel').count() };
    expect('keys pressed in the manager do not reach SillyTavern\'s hotkeys, and Escape still closes it',
        heard.keys.length === 0 && heard.open === 0, heard);

    /* Quick panel: a language's name the list has and the chat has not is still put on. */
    await page.evaluate(alice => {
        const ctx = window.SillyTavern.getContext();
        const root = ctx.extensionSettings['persona-manager'];
        root.settings.autoLocalName = false;
        root.settings.quickNamesOpen = true;
        root.personas[alice].names = { ko: '앨리스' };
        ctx.powerUserSettings.personas[alice] = '앨리스';
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await openPanel(page, { tools: false });
    await page.locator('.pm-quickbar-namerow').first().click();
    await page.waitForTimeout(700);
    const named = await page.evaluate(alice => {
        const ctx = window.SillyTavern.getContext();
        return { chat: ctx.name1, list: ctx.powerUserSettings.personas[alice] };
    }, ALICE);
    expect('a language name the list already has is put on the chat too', named.chat === '앨리스' && named.list === '앨리스', named);

    /* Folded, the names stand on one line like the versions, one shared by two languages once; a tap applies one. */
    const nameChips = () => page.locator('.pm-quickbar-nchips .pm-quickbar-chip').evaluateAll(chips => chips.map(chip => [chip.textContent, chip.getAttribute('aria-pressed'), chip.title]));
    await page.evaluate(alice => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].names = { ko: '앨리스', ja: '愛莉', zh: '愛莉', en: 'Alice' };
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await foldOf(page, '언어별 이름').click();
    await page.waitForTimeout(200);
    const folded = { chips: await nameChips(), rows: await page.locator('.pm-quickbar-namerow').count() };
    await page.screenshot({ path: path.join(OUT, 'review049-name-line.png') });
    await page.locator('.pm-quickbar-nchips .pm-quickbar-chip', { hasText: 'Alice' }).click();
    await page.waitForTimeout(700);
    const tapped = { chips: await nameChips(), chat: await page.evaluate(() => window.SillyTavern.getContext().name1) };
    await page.locator('.pm-quickbar-nchips .pm-quickbar-chip', { hasText: '앨리스' }).click();
    await page.waitForTimeout(700);
    expect('the folded names are one line, the one in use filled, and a tap applies another',
        JSON.stringify(folded.chips) === '[["앨리스","true","한국어: 앨리스"],["愛莉","false","일본어, 중국어: 愛莉"],["Alice","false","영어: Alice"]]' && folded.rows === 0
        && tapped.chat === 'Alice' && JSON.stringify(tapped.chips.map(chip => chip[1])) === '["false","false","true"]'
        && await page.evaluate(() => window.SillyTavern.getContext().name1) === '앨리스', { folded, tapped });
    await page.evaluate(alice => { window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].names = { ko: '앨리스' }; }, ALICE);
    await ensureOpen(page, '언어별 이름');
    await page.waitForTimeout(150);

    /* Placement: a value SillyTavern never stored is shown as none, not as a blank select. */
    await page.evaluate(alice => { delete window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].position; }, ALICE);
    await openManager(page);
    await pmButton(/^설정$/).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '프롬프트 배치' }).first().click();
    await page.waitForTimeout(200);
    const unset = await page.locator('select[aria-label="설명문 위치"]').evaluate(select => select.selectedOptions[0]?.textContent ?? null);
    expect('a placement value never set reads 없음 in its select', unset === '없음', unset);

    /* History: the snapshot asked about is the one restored, though another joined meanwhile. */
    await page.evaluate(alice => {
        const root = window.SillyTavern.getContext().extensionSettings['persona-manager'];
        const p = root.personas[alice];
        const id = p.activePicks[p.sections[0].id];
        p.history[id] = ['첫째', '둘째', '셋째'].map((text, i) => ({ at: 1000 + i, text }));
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.locator('.pm-manager-tab', { hasText: '이력' }).click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-historyrow', { hasText: '둘째' }).click();
    await page.waitForTimeout(250);
    await page.evaluate(alice => {
        window.__popupAnswers.push(() => {
            const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
            const list = p.history[p.activePicks[p.sections[0].id]];
            list.push({ at: 2000, text: '넷째' });
            list.shift();
            return true;
        });
    }, ALICE);
    await pmButton('해당 시점으로 되돌리기').click();
    await page.waitForTimeout(400);
    const restored = await record('p.variants[p.sections[0].id].find(v => v.id === p.activePicks[p.sections[0].id]).text');
    expect('a restore puts back the snapshot it asked about, whatever joined the list meanwhile', restored === '둘째', restored);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);

    /* A settings file edited by hand: what cannot be read is emptied, and every screen still draws. */
    await page.evaluate(() => {
        const content = document.querySelector('.pm-settings-content');
        if (content.style.display === 'none') document.querySelector('.pm-settings-header').click();
    });
    const damaged = await page.evaluate(alice => {
        const root = JSON.parse(JSON.stringify(window.SillyTavern.getContext().extensionSettings['persona-manager']));
        root.labels = [{ id: 'g1', name: '그룹', members: 'all' }, { name: '이름만' }, null];
        root.personas[alice].log = { at: 1 };
        root.personas[alice].history = { [Object.values(root.personas[alice].activePicks)[0]]: 'broken' };
        root.personas[alice].versions = [null, { name: '번호 없음', picks: 'x' }];
        return JSON.stringify(root);
    }, ALICE);
    await page.locator('.pm-settings input[type="file"]').setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(damaged) });
    await page.waitForTimeout(500);
    await openPanel(page, { tools: false });
    const rows = await page.locator('#pm-quickbar-panel .pm-quickbar-row[data-pm-avatar]').count();
    await openManager(page, '이력');
    await page.waitForTimeout(250);
    const history = { head: await page.locator('.pm-manager-logbox').count(), versions: await record('p.versions.map(v => [typeof v.id, v.name])') };
    expect('a hand-edited file with broken groups, log, history and versions leaves every screen drawn',
        rows === 3 && history.head === 1 && JSON.stringify(history.versions) === '[["string","번호 없음"]]', { rows, history });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    expect('0.4.9 scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

// 0.4.9 on a phone. Each check failed on 0.4.8, but the checkbox and the last one.
async function review049Phone() {
    const browser = await launch();
    const context = await browser.newContext({ viewport: { width: 411, height: 780 }, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const pmButton = (text, scope = '#pm-manager-panel') => page.locator(`${scope} .pm-manager-btn`, { hasText: text }).first();
    const root = body => page.evaluate(([alice, source]) => {
        const ctx = window.SillyTavern.getContext();
        const all = ctx.extensionSettings['persona-manager'];
        return new Function('root', 'p', 'ctx', `return ${source}`)(all, all.personas[alice], ctx);
    }, [ALICE, body]);
    const openTab = async tab => {
        await page.evaluate(wanted => document.dispatchEvent(new CustomEvent('pm:open-manager', { detail: { tab: wanted } })), tab);
        await page.waitForTimeout(250);
    };
    const closeManager = async () => {
        await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
        await page.waitForTimeout(250);
    };

    /* A panel whose persona SillyTavern has just left acts on neither. */
    await page.click('#pm-quickbar');
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__selectAvatar('1700000000001-bob.png'); });
    const moved = await page.evaluate(() => window.SillyTavern.getContext().name1);
    await page.locator('.pm-quickbar-row', { hasText: '관리 시작' }).first().click();
    await page.waitForTimeout(250);
    const stale = { moved, managed: await page.evaluate(() => Object.keys(window.SillyTavern.getContext().extensionSettings['persona-manager'].personas)) };
    expect('관리 시작 on a panel drawn for the persona just left starts managing nobody', stale.moved === 'Bob' && stale.managed.length === 0, stale);
    await page.evaluate(() => { window.__selectAvatar('1700000000000-alice.png'); document.dispatchEvent(new CustomEvent('pm:changed')); });
    await page.waitForTimeout(150);

    /* Alice with three items, four choices on the first and three versions. */
    if (!(await page.locator('#pm-quickbar-panel').count())) { await page.click('#pm-quickbar'); await page.waitForTimeout(200); }
    const begin = page.locator('.pm-quickbar-row', { hasText: '관리 시작' }).first();
    if (await begin.count()) await begin.click();
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            headingFormat: 'markdown',
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }, { id: 's3', name: '관계' }],
            variants: {
                s1: [['one', '검은 머리'], ['two', '갈색 머리'], ['three', '은색 머리'], ['loose', '짧은 머리']].map(([id, text]) => ({ id, label: id, text, updatedAt: 1 })),
                s2: [{ id: 'calm', label: '기본', text: '조용함', updatedAt: 1 }],
                s3: [{ id: 'none', label: '기본', text: '친구 둘', updatedAt: 1 }],
            },
            activePicks: { s1: 'loose', s2: 'calm', s3: 'none' },
            activeVersionId: null,
            versions: [['v1', '여름 나들이 (반소매 셔츠와 밀짚모자, 바닷가)', 'one'], ['v2', '모험', 'two'], ['v3', '축제', 'three']]
                .map(([id, name, pick]) => ({ id, name, picks: { s1: pick, s2: 'calm', s3: 'none' }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.writeSetting('quickVersionOpen', false);
        state.writeSetting('autoLocalName', false);
        state.saveAndComposeFor(alice, { force: true });
        // A roster long enough for the panel to reach its height limit.
        const pu = window.SillyTavern.getContext().powerUserSettings;
        for (let i = 0; i < 12; i++) {
            const id = `17000000001${10 + i}-p${i}.png`;
            pu.personas[id] = `Person ${i}`;
            pu.persona_descriptions[id] = { description: `d${i}`, lorebook: '', title: '' };
        }
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(150);

    /* A double tap on a version's chip: the second tap is not for what the redraw put there. */
    await page.click('#pm-quickbar');
    await page.waitForTimeout(250);
    const chip = await page.locator('.pm-quickbar-vchips button', { hasText: '모험' }).boundingBox();
    const at = [chip.x + chip.width / 2, chip.y + chip.height / 2];
    const under = () => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button, [role="button"]')?.textContent.trim() ?? null, at);
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(150);
    const next = await under();
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(500);
    const doubled = { next, pick: await root('p.activePicks.s1'), version: await root('p.activeVersionId') };
    expect('a version tapped stays under the finger, and a double tap applies it and nothing else', doubled.next === '모험' && doubled.pick === 'two' && doubled.version === 'v2', doubled);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    /* An item picked by its row, wherever a finger lands on it. */
    await openTab('compose');
    await pmButton(/^설정$/).tap();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '항목 정리' }).first().tap();
    await page.waitForTimeout(400);
    await pmButton('여러 항목 삭제').tap();
    await page.waitForTimeout(400);
    const target = await page.locator('.pm-manager-selectrow').first().boundingBox();
    await page.touchscreen.tap(target.x + 6, target.y + 6);
    await page.waitForTimeout(250);
    const checked = await page.locator('.pm-manager-selectrow[aria-checked="true"]').count();
    expect('a finger on the edge of an item\'s row picks it', checked === 1, checked);
    await closeManager();

    /* The combination to bring back carries a version's name, however long. */
    await openTab('versions');
    const wide = await page.evaluate(() => {
        const button = [...document.querySelectorAll('#pm-manager-panel .pm-manager-btn')].find(node => node.textContent.startsWith('직전 구성 복원'));
        const scroll = document.querySelector('#pm-manager-panel .pm-scroll');
        return { right: button?.getBoundingClientRect().right ?? null, over: scroll.scrollWidth - scroll.clientWidth };
    });
    expect('[직전 구성 복원] stays inside a phone\'s width with a long version name', wide.right !== null && wide.right <= 411 && wide.over <= 0, wide);

    /* Joined view: everything cleared, then the same text put back, is the same text. */
    await openTab('compose');
    await pmButton(/^전문 편집$/).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-full-views .pm-manager-btn', { hasText: /^전문$/ }).click();
    await page.waitForTimeout(150);
    const raw = page.locator('.pm-full-raw-text');
    const whole = await raw.inputValue();
    await pmButton('전체 비우기').click();
    await page.waitForTimeout(150);
    const emptied = await raw.inputValue();
    await raw.fill(whole);
    await pmButton(/^전체 저장$/).click();
    await page.waitForTimeout(250);
    const back = { emptied, prompt: await root('ctx.powerUserSettings.persona_description') };
    expect('joined view: the text typed back after [전체 비우기] is saved, not the emptiness', back.emptied === '' && back.prompt === whole && whole.includes('갈색 머리'), back);

    /* Joined view: Ctrl+S in the middle of typing leaves the caret where it is. */
    await raw.evaluate(node => { const end = node.value.indexOf('갈색 머리') + 5; node.focus(); node.setSelectionRange(end, end); });
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(200);
    await page.keyboard.insertText('흉터');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(250);
    const typedOn = await root('[p.variants.s1[1].text, p.variants.s3[0].text]');
    expect('joined view: typing goes on at the same place after Ctrl+S', JSON.stringify(typedOn) === '["갈색 머리\\n흉터","친구 둘"]', typedOn);
    await pmButton('목록으로').click();
    await page.waitForTimeout(200);

    /* A key's redraw keeps the focus on the control, not on SillyTavern's page. */
    await pmButton(/^설정$/).focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? null);
    expect('a button pressed by key keeps the focus across the redraw', focused === '설정', focused);

    /* An item deleted while an edit made in SillyTavern waits: the undo the question offers is there. */
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        state.writeSetting('autoAbsorbOutside', false);
        const pu = window.SillyTavern.getContext().powerUserSettings;
        pu.persona_descriptions[alice].description += '\n\nSillyTavern에서 쓴 글';
        pu.persona_description = pu.persona_descriptions[alice].description;
        state.refresh();
        document.dispatchEvent(new CustomEvent('pm:changed'));
        window.__popupAnswers.push(true);
    }, ALICE);
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-section', { hasText: '외모' }).first().locator('.pm-manager-more').first().click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-section', { hasText: '외모' }).first().locator('.pm-manager-danger .pm-manager-btn').first().click();
    await page.waitForTimeout(300);
    const gone = { items: await root('p.sections.length'), undo: await page.locator('.pm-manager-undo .pm-manager-btn').count() };
    if (gone.undo) await page.locator('.pm-manager-undo .pm-manager-btn').click();
    await page.waitForTimeout(300);
    const undone = { ...gone, after: await root('p.sections.length'), body: await root('p.variants.s1?.[1]?.text ?? null'), kept: await root(`JSON.stringify(p.variants).includes('SillyTavern에서 쓴 글')`) };
    expect('a delete beside a waiting outside edit can be taken back, the edit\'s copy kept',
        undone.items === 2 && undone.undo === 1 && undone.after === 3 && undone.body === '갈색 머리\n흉터' && undone.kept, undone);

    /* Typing that runs across the end of a duplicate stays with the persona it was typed for. */
    await page.evaluate(() => {
        window.__duplicateWorks = true;
        const get = window.SillyTavern.getContext;
        window.SillyTavern.getContext = () => {
            const ctx = get();
            const run = ctx.executeSlashCommandsWithOptions.bind(ctx);
            ctx.executeSlashCommandsWithOptions = async (text, options) => {
                const answer = await run(text, options);
                if (/^\/persona-duplicate/.test(text)) await new Promise(resolve => { window.__finishDuplicate = resolve; });
                return answer;
            };
            return ctx;
        };
        window.__popupAnswers.push('복제본');
    });
    const fold = page.locator('.pm-manager-fold > .pm-manager-rowhead > .pm-manager-rowname', { hasText: '페르소나' }).first();
    if (!(await fold.count())) { await pmButton(/^설정$/).click(); await page.waitForTimeout(150); }
    if ((await fold.getAttribute('aria-expanded')) !== 'true') { await fold.click(); await page.waitForTimeout(150); }
    await pmButton('새 페르소나로 복제').click();
    await page.waitForFunction(() => typeof window.__finishDuplicate === 'function', null, { timeout: 5000 });
    await page.locator('.pm-manager-section', { hasText: '성격' }).first().locator('.pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-editor-text').focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText(' 복제 중에 쓴 글.');
    await page.evaluate(() => window.__finishDuplicate());
    await page.waitForTimeout(700);
    await page.keyboard.insertText(' 이어 쓴 글.');
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^저장$/ }).click();
    await page.waitForTimeout(400);
    const across = { calm: await root('p.variants.s2[0].text'), personas: await root('Object.keys(root.personas).length') };
    expect('typing across the end of a duplicate is saved on the persona it was typed for',
        across.personas === 2 && across.calm === '조용함 복제 중에 쓴 글. 이어 쓴 글.', across);
    await closeManager();
    expect('0.4.9 phone scenes raise no console or page errors', errors.length === 0, errors);
    await browser.close();
}

/* 0.5.0: versions linked to a character, /pm-version, and the screens that kept a text another tab had
   replaced. */
async function release050(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const pmButton = (text, scope = '#pm-manager-panel') => page.locator(`${scope} .pm-manager-btn`, { hasText: text }).first();
    const root = body => page.evaluate(([alice, source]) => {
        const ctx = window.SillyTavern.getContext();
        const all = ctx.extensionSettings['persona-manager'];
        return new Function('root', 'p', 'ctx', `return ${source}`)(all, all.personas[alice], ctx);
    }, [ALICE, body]);
    const tab = async name => { await page.locator('.pm-manager-tab', { hasText: name }).click(); await page.waitForTimeout(250); };
    const closeManager = async () => { await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click(); await page.waitForTimeout(250); };

    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            headingFormat: 'markdown',
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
            variants: {
                s1: [{ id: 'a1', label: '하나', text: '검은 머리', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }],
                s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '기분은 {{random::좋음::나쁨}}', updatedAt: 1 }],
            },
            activePicks: { s1: 'a1', s2: 'b1' }, activeVersionId: 'v1',
            versions: [['v1', '평소', 'a1', 'b1'], ['v2', '변신', 'a2', 'b1']]
                .map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.writeSetting('autoLocalName', false);
        // Links as they were before 0.5.3: the mock shares one metadata object across chats (release053 tests the memory).
        state.writeSetting('chatRemember', false);
        state.writeSetting('quickVersionOpen', false);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);

    /* A version linked to the open chat's character, from its row. */
    const active = () => root('p.versions.find(version => version.id === p.activeVersionId)?.name ?? null');
    const openChat = async id => { await page.evaluate(wanted => window.__openChat(wanted), id); await page.waitForTimeout(600); };
    await openManager(page, '버전');
    const versionLine = page.locator('.pm-manager-version', { hasText: '변신' }).first();
    await versionLine.locator('.pm-manager-more').first().click();
    await page.waitForTimeout(200);
    const part = page.locator('[data-pm-version-part="link"]');
    await part.locator('.pm-manager-rowname').click();
    await page.waitForTimeout(200);
    await part.locator('.pm-manager-btn', { hasText: /^연결$/ }).click();
    await page.waitForTimeout(250);
    const linked = { keys: await root('p.versions[1].characters'), text: await part.innerText(), active: await active() };
    expect(`${label}: a version is linked to the open chat's character, and not put on by that`,
        JSON.stringify(linked.keys) === '["char.png"]' && /Char/.test(linked.text) && linked.active === '평소', linked);
    expect(`${label}: the link part fits the screen`,
        await part.evaluate(node => [...node.querySelectorAll('*')].every(child => child.getBoundingClientRect().right <= innerWidth + 1)));
    await part.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `${label}-050-link.png`) });
    await closeManager();

    /* Opening a chat puts it on once; a version picked by hand there stays. */
    await openChat('Char - second');
    const opened2 = { active: await active(), st: await root(`ctx.powerUserSettings.persona_description.includes('갈색 머리')`) };
    expect(`${label}: opening the character's chat puts the linked version on`, opened2.active === '변신' && opened2.st, opened2);
    const said = await page.evaluate(async () => window.__slashCommands['pm-version'].callback({}, ' 평소 '));
    await openChat('Char - second');
    expect(`${label}: /pm-version puts a version on and answers its name, and a reload of the chat leaves it`,
        said === '평소' && await active() === '평소', { said, active: await active() });
    const asked = await page.evaluate(() => ({ blank: window.__slashCommands['pm-version'].callback({}, ''), wrong: window.__slashCommands['pm-version'].callback({}, '없는 버전') }));
    expect(`${label}: /pm-version with no name or a wrong one changes nothing`, asked.blank === '평소' && asked.wrong === '평소', asked);

    /* Renaming the chat, or a switch to another persona and back, is no new opening. */
    const integrity = value => page.evaluate(wanted => { window.SillyTavern.getContext().chatMetadata.integrity = wanted; }, value);
    await integrity('i-1');
    await openChat('Char - second');
    await openChat('Char - renamed');
    const renamed = await active();
    await page.evaluate(async () => { window.__selectAvatar('1700000000001-bob.png'); await window.__emit('PERSONA_CHANGED'); });
    await page.waitForTimeout(600);
    await page.evaluate(async () => { window.__selectAvatar('1700000000000-alice.png'); await window.__emit('PERSONA_CHANGED'); });
    await page.waitForTimeout(600);
    expect(`${label}: a renamed chat and a persona switched back keep the version picked by hand`,
        renamed === '평소' && await active() === '평소', { renamed, active: await active() });

    /* An edit the items can take in does not hold the link back. */
    await page.evaluate(alice => {
        const pu = window.SillyTavern.getContext().powerUserSettings;
        pu.persona_description = pu.persona_descriptions[alice].description = pu.persona_descriptions[alice].description.replace('검은 머리', '검은 긴 머리');
    }, ALICE);
    await integrity('i-2');
    await openChat('Char - absorbed');
    const taken = { active: await active(), body: await root('p.variants.s1[0].text') };
    expect(`${label}: an edit that can be taken in is, and the linked version goes on`, taken.active === '변신' && taken.body === '검은 긴 머리', taken);
    await page.evaluate(() => window.__slashCommands['pm-version'].callback({}, '평소'));
    await page.waitForTimeout(200);
    await integrity('i-3');

    /* An edit waiting in SillyTavern's box holds it back. */
    await page.evaluate(async alice => {
        (await import('/ext/modules/state.js')).writeSetting('autoAbsorbOutside', false);
        const pu = window.SillyTavern.getContext().powerUserSettings;
        pu.persona_description = pu.persona_descriptions[alice].description += '\n직접 쓴 글';
    }, ALICE);
    await openChat('Char - third');
    const heldBack = { active: await active(), text: await root(`ctx.powerUserSettings.persona_description.includes('직접 쓴 글')`) };
    expect(`${label}: a waiting outside edit holds the linked version back`, heldBack.active === '평소' && heldBack.text, heldBack);
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        state.saveAndComposeFor(alice, { force: true, outside: 'discard' });
        state.writeSetting('autoAbsorbOutside', true);
    }, ALICE);

    /* The link follows a renamed character file. */
    await page.evaluate(() => window.__emit('CHARACTER_RENAMED', 'char.png', 'char2.png'));
    expect(`${label}: the link follows a renamed character`, JSON.stringify(await root('p.versions[1].characters')) === '["char2.png"]');
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        p.activePicks = { s1: 'a2', s2: 'b1' };
        state.saveAndComposeFor(alice);
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await openManager(page);

    /* Typing taken back is no edit. */
    await page.locator('.pm-manager-section', { hasText: '외모' }).first().locator('.pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    const field = page.locator('.pm-manager-editor-text');
    await field.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('x');
    const during = await page.locator('.pm-size-editor').innerText();
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(700);
    const after = await page.locator('.pm-size-editor').innerText();
    expect(`${label}: the unsaved mark goes with the typing`, /저장 전/.test(during) && !/저장 전/.test(after), { during, after });
    await pmButton(/^(목록으로|접기)$/, '.pm-manager-editorfoot').click();
    await page.waitForTimeout(200);

    /* An untouched full text follows a version applied on another tab; typing in it does not go. */
    await pmButton(/^전문 편집$/).click();
    await page.waitForTimeout(250);
    const first = () => page.locator('.pm-full-text').first().inputValue();
    const opened = await first();
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        p.activePicks = { ...p.activePicks, s1: 'a1' };
        state.saveAndComposeFor(alice);
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(300);
    const followed = await first();
    await page.locator('.pm-full-text').first().fill('검은 머리, 단발');
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        p.activePicks = { ...p.activePicks, s1: 'a2' };
        state.saveAndComposeFor(alice);
        document.activeElement?.blur();
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(300);
    const held = await first();
    expect(`${label}: an untouched full text follows the bodies, typing stays`,
        opened === '갈색 머리' && followed === '검은 긴 머리' && held === '검은 머리, 단발', { opened, followed, held });
    await page.evaluate(() => window.__popupAnswers.push(true));
    await pmButton(/^(목록으로|접기)$/, '.pm-manager-editorfoot').click();
    await page.waitForTimeout(300);

    /* The change log leaves an entry without a detail bare. */
    await page.evaluate(alice => { window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].log.push({ at: Date.now(), kind: 'diverge-revert', detail: '' }); }, ALICE);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:open-manager', { detail: { tab: 'history' } })));
    await page.waitForTimeout(300);
    const row = await page.locator('.pm-manager-logrow', { hasText: '관리자 내용 복원' }).first().innerText();
    expect(`${label}: a log line with no detail says nothing more`, !/빈 내용/.test(row), row);
    await tab('편집');

    /* Split by its own titles: a version that printed nothing still prints nothing. */
    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        Object.assign(state.getRoot().personas[alice], {
            headingFormat: 'none', sections: [{ id: 'w', name: '전문', untitled: true }], history: {},
            variants: { w: [{ id: 'full', label: '기본', text: '### 하나\n가\n\n### 둘\n나', updatedAt: 1 }, { id: 'nil', label: '빈 본문', text: '', updatedAt: 1 }] },
            activePicks: { w: 'full' }, activeVersionId: 'v1',
            versions: [['v1', '전체', 'full'], ['v2', '없음', 'nil']].map(([id, name, pick]) => ({ id, name, picks: { w: pick }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    await page.waitForTimeout(250);
    const tools = page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '항목 정리' }).first();
    if (!(await tools.count())) { await pmButton(/^설정$/).click(); await page.waitForTimeout(200); }
    await tools.click();
    await page.waitForTimeout(200);
    await pmButton('원래 항목으로 재구성').click();
    await page.waitForTimeout(500);
    const split = await page.evaluate(async alice => {
        const { composePicked } = await import('/ext/modules/compose.js');
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        return { items: p.sections.length, versions: p.versions.map(version => composePicked(p, version.picks)) };
    }, ALICE);
    expect(`${label}: a blank version stays blank across the split`,
        split.items === 2 && split.versions[0].text.includes('### 둘') && split.versions[1].text === '' && !split.versions[1].missing.length, split);
    await closeManager();

    /* Emptying the history empties what a delete's undo still held of it. */
    const undo = await page.evaluate(async alice => {
        const pure = await import('/ext/modules/manager-pure.js');
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        const held = JSON.stringify(p);
        p.history = {};
        pure.armUndo(alice, 'x', held, pure.undoShape(p), 'choice');
        const before = !!pure.peekUndo(alice, p);
        window.__popupAnswers.push(true);
        [...document.querySelectorAll('.pm-settings button')].find(node => node.textContent === '이력 전체 비우기').click();
        await new Promise(resolve => setTimeout(resolve, 200));
        return { before, after: !!pure.peekUndo(alice, p) };
    }, ALICE);
    expect(`${label}: clearing the history drops the delete undo`, undo.before && !undo.after, undo);
    expect(`${label}: 0.5.0 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* Alice with two items and three versions, and each chat with a metadata object of its own, as in
   SillyTavern: the mock keeps one for them all. */
async function chatFixture(width, prepare, options = {}) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 }, ...options });
    page.setDefaultTimeout(8000);
    await prepare?.(page);
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const record = () => page.evaluate(alice => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice], ALICE);
    const active = async () => { const p = await record(); return p.versions.find(version => version.id === p.activeVersionId)?.name ?? null; };
    const described = () => page.evaluate(alice => window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].description, ALICE);
    const change = (source, arg) => page.evaluate(async ([alice, body, value]) => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        new Function('p', 'value', body)(p, value);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, source, arg]);
    const openChat = async (id, wait = 600) => {
        await page.evaluate(async wanted => {
            const meta = window.__chatMetadata;
            const store = window.__chatStore ??= {};
            store[window.__chatId] = JSON.parse(JSON.stringify(meta));
            for (const key of Object.keys(meta)) delete meta[key];
            Object.assign(meta, JSON.parse(JSON.stringify(store[wanted] ?? {})));
            await window.__openChat(wanted);
        }, id);
        await page.waitForTimeout(wait);
    };
    // A confirm's message may be a node.
    const popupText = () => page.evaluate(() => { const m = window.__lastPopup?.message; return typeof m === 'string' ? m : (m?.textContent ?? ''); });
    const kept = () => page.evaluate(alice => window.__chatMetadata['persona-manager']?.combo?.[alice] ?? null, ALICE);

    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            headingFormat: 'markdown',
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
            variants: {
                s1: [{ id: 'a1', label: '하나', text: '검은 머리', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }],
                s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '활발함', updatedAt: 1 }],
            },
            activePicks: { s1: 'a2', s2: 'b1' }, activeVersionId: 'v2', defaultVersionId: 'v1',
            versions: [['v1', '평소', 'a1', 'b1'], ['v2', '변신', 'a2', 'b1'], ['v3', '외출', 'a2', 'b2']]
                .map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.writeSetting('autoLocalName', false);
        state.writeSetting('quickVersionOpen', true);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);
    return { browser, page, errors, record, active, described, change, openChat, popupText, kept };
}

/* 0.5.1: the revise screen follows bodies changed elsewhere, a version asked for by name stays, and a
   version is linked from the quick panel. */
async function release051(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const record = () => page.evaluate(alice => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice], ALICE);
    const active = async () => { const p = await record(); return p.versions.find(version => version.id === p.activeVersionId)?.name ?? null; };
    const change = (source, arg) => page.evaluate(async ([alice, body, value]) => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        new Function('p', 'value', body)(p, value);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, source, arg]);
    const openChat = async (id, wait = 600) => { await page.evaluate(wanted => window.__openChat(wanted), id); await page.waitForTimeout(wait); };
    const command = name => page.evaluate(wanted => window.__slashCommands['pm-version'].callback({}, wanted), name);

    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            headingFormat: 'markdown',
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
            variants: {
                s1: [{ id: 'a1', label: '하나', text: '나는 학생이다', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }],
                s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '활발함', updatedAt: 1 }],
            },
            activePicks: { s1: 'a1', s2: 'b1' }, activeVersionId: 'v1',
            versions: [['v1', '평소', 'a1', 'b1'], ['v2', '변신', 'a2', 'b1'], ['v3', '외출', 'a2', 'b2']]
                .map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.writeSetting('autoLocalName', false);
        // Links as they were before 0.5.3: the mock shares one metadata object across chats (release053 tests the memory).
        state.writeSetting('chatRemember', false);
        state.writeSetting('quickVersionOpen', true);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);

    /* Linked from the quick panel's version tools. */
    await openPanel(page);
    const line = name => page.locator('.pm-quickbar-vrow', { hasText: name }).first();
    const tool = text => page.locator('.pm-quickbar-vtools .pm-quickbar-btn', { hasText: text }).first();
    await line('변신').locator('.pm-quickbar-vmore').click();
    await page.waitForTimeout(200);
    await page.locator('.pm-quickbar-vtools').scrollIntoViewIfNeeded();
    await tool(/^현재 캐릭터 연결$/).click();
    await page.waitForTimeout(250);
    const linked = { keys: (await record()).versions.map(version => version.characters ?? null), row: await line('변신').innerText(), other: await line('평소').innerText(), active: await active() };
    expect(`${label}: the quick panel links a version to the open chat's character, marks it and leaves the version on`,
        JSON.stringify(linked.keys) === '[null,["char.png"],null]' && /캐릭터 연결/.test(linked.row) && !/캐릭터 연결/.test(linked.other) && linked.active === '평소', linked);
    const fits = await page.locator('#pm-quickbar-panel').evaluate(node => ({
        inside: [...node.querySelectorAll('.pm-quickbar-vrow *, .pm-quickbar-vtools *')].every(child => child.getBoundingClientRect().right <= node.getBoundingClientRect().right + 1),
        cut: [...node.querySelectorAll('.pm-quickbar-vtools .pm-quickbar-btn')].filter(btn => { const range = document.createRange(); range.selectNodeContents(btn); return range.getBoundingClientRect().width > btn.getBoundingClientRect().width; }).map(btn => btn.textContent),
    }));
    expect(`${label}: the version tools fit the panel`, fits.inside && !fits.cut.length, fits);
    await page.screenshot({ path: path.join(OUT, `${label}-051-quicklink.png`) });
    await tool(/^현재 캐릭터 연결 해제$/).click();
    await page.waitForTimeout(250);
    const off = (await record()).versions.every(version => !version.characters);
    await tool(/^현재 캐릭터 연결$/).click();
    await page.waitForTimeout(250);
    expect(`${label}: the same button takes the link off and puts it back`, off && !!(await record()).versions[1].characters);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    /* /pm-version in the moment before the link looks at the chat. */
    await openChat('Char - quick', 20);
    await command('외출');
    await page.waitForTimeout(600);
    expect(`${label}: a version asked for by name as the chat opens is not replaced by the link`, await active() === '외출', await active());

    /* An unsaved combination outlives two linked chats in a row. */
    await change("p.versions[2].characters = ['group:g1']; p.activePicks = { s1: 'a1', s2: 'b2' };");
    await openChat('Char - combo');
    const first = await active();
    await change("p.versions[1].characters = ['group:g1']; p.versions[2].characters = ['char.png'];");
    await openChat('Char - combo two');
    const kept = await page.evaluate(async alice => (await import('/ext/modules/quickbar-pure.js')).peekCombo(alice)?.picks ?? null, ALICE);
    expect(`${label}: the unsaved combination is kept across two linked chats`,
        first === '변신' && await active() === '외출' && kept?.s1 === 'a1' && kept?.s2 === 'b2', { first, active: await active(), kept });

    /* An edit that cannot be taken in, found by the link first, marks the send-row icon. */
    await page.evaluate(alice => {
        const pu = window.SillyTavern.getContext().powerUserSettings;
        pu.persona_description = pu.persona_descriptions[alice].description = '제목 없는 글';
    }, ALICE);
    const mark = () => page.evaluate(() => document.getElementById('pm-quickbar')?.dataset.pmStatus ?? null);
    const unmarked = await mark();
    await openChat('Char - refused', 500);
    expect(`${label}: a refusal the link finds first is announced`, unmarked === null && await mark() === 'diverged', { before: unmarked, now: await mark() });
    await change("for (const version of p.versions) delete version.characters; p.activePicks = { s1: 'a1', s2: 'b1' }; p.activeVersionId = 'v1';");

    /* The name in use is marked whatever blanks SillyTavern's copy of it has around it. */
    const name = await page.evaluate(async alice => {
        const ctx = window.SillyTavern.getContext();
        const before = ctx.powerUserSettings.personas[alice];
        ctx.powerUserSettings.personas[alice] = ` ${before} `;
        const state = await import('/ext/modules/state.js');
        state.getRoot().personas[alice].names = { ko: before };
        state.writeSetting('quickNamesOpen', true);
        return before;
    }, ALICE);
    await openPanel(page);
    const marks = await page.locator('.pm-quickbar-namerow').first().evaluate(node => node.innerHTML);
    const plain = await page.evaluate(async () => (await import('/ext/modules/dom.js')).checkMark(true).outerHTML);
    expect(`${label}: the quick panel checks the name in use`, marks.includes(plain), { marks, plain });
    await page.evaluate(([alice, before]) => { window.SillyTavern.getContext().powerUserSettings.personas[alice] = before; }, [ALICE, name]);

    /* The revise screen, left untouched, shows bodies changed elsewhere. */
    const pmButton = text => page.locator('#pm-manager-panel .pm-manager-btn', { hasText: text }).first();
    const shown = () => page.locator('.pm-revise-text').allInnerTexts();
    const revise = async (block, from, to, typed) => {
        await page.evaluate(([index, start, end]) => {
            const node = document.querySelectorAll('.pm-revise-text')[index].firstChild;
            document.getSelection().setBaseAndExtent(node, start, node, end);
        }, [block, from, to]);
        await page.waitForTimeout(150);
        await page.locator('.pm-revise-popup').click();
        await page.waitForTimeout(250);
        await page.locator('.pm-revise-input').fill(typed);
        await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^적용$/ }).click();
        await page.waitForTimeout(250);
    };
    const saveAs = async wanted => {
        await page.evaluate(value => window.__popupAnswers.push(value), wanted);
        await pmButton(/^버전으로 저장$/).click();
        await page.waitForTimeout(400);
    };
    await openManager(page, '버전');
    await pmButton('일부 수정').click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await change("p.variants.s1[0].text = '나는 학생이다. 새 사실.'; p.variants.s2[0].text = '조용하고 차분함';");
    await page.locator('.pm-manager-tab', { hasText: '버전' }).click();
    await page.waitForTimeout(300);
    expect(`${label}: an untouched revise screen shows the bodies as they are now`,
        JSON.stringify(await shown()) === '["나는 학생이다. 새 사실.","조용하고 차분함"]', await shown());
    await revise(0, 1, 2, '');
    expect(`${label}: a particle taken out leaves the space after it`, (await shown())[0] === '나 학생이다. 새 사실.', await shown());

    /* With something revised, the items left alone still follow, and the version holds what was shown. */
    await change("p.variants.s2[0].text = '밝음';");
    await page.waitForTimeout(300);
    const seen = await shown();
    await page.screenshot({ path: path.join(OUT, `${label}-051-revise.png`) });
    await saveAs('고친 판');
    const saved = await page.evaluate(async alice => {
        const { composePicked } = await import('/ext/modules/compose.js');
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        return { name: p.versions.at(-1).name, text: composePicked(p, p.versions.at(-1).picks).text };
    }, ALICE);
    expect(`${label}: the revised version holds what its screen showed`,
        saved.name === '고친 판' && JSON.stringify(seen) === '["나 학생이다. 새 사실.","밝음"]' && seen.every(text => saved.text.includes(text)), { seen, saved });

    /* A revision whose item is gone makes no version and stays on screen. */
    await pmButton('일부 수정').click();
    await page.waitForTimeout(250);
    await revise(0, 0, 1, '우리');
    const count = (await record()).versions.length;
    await change("p.sections = p.sections.filter(section => section.id !== 's1'); delete p.variants.s1; delete p.activePicks.s1;");
    await page.waitForTimeout(250);
    await saveAs('없는 판');
    const lost = { versions: (await record()).versions.length, shown: await shown() };
    expect(`${label}: a revision that fits nowhere makes no version and is kept on screen`,
        lost.versions === count && lost.shown[0]?.startsWith('우리'), { count, ...lost });

    /* Another persona picked on the history tab opens on its latest change. */
    await page.evaluate(() => window.__popupAnswers.push(true));
    await pmButton(/^(목록으로|접기)$/).click();
    await page.waitForTimeout(250);
    await change("p.history = { b1: [{ at: 5, text: '예전 성격' }] };");
    await page.evaluate(async () => (await import('/ext/modules/state.js')).adoptFor('1700000000001-bob.png'));
    const pickPersona = async wanted => {
        await page.locator('.pm-manager-target').first().click();
        await page.waitForTimeout(250);
        await page.locator('.pm-manager-personarow', { hasText: wanted }).first().click();
        await page.waitForTimeout(300);
    };
    const names = await page.evaluate(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas));
    await page.locator('.pm-manager-tab', { hasText: '이력' }).click();
    await pickPersona(names[1]);
    await pickPersona(names[0]);
    const history = await page.locator('#pm-manager-panel').innerText();
    expect(`${label}: the history tab opens another persona on its latest change`, /예전 성격/.test(history), history.slice(0, 400));

    expect(`${label}: 0.5.1 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

async function release052(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const record = () => page.evaluate(alice => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice], ALICE);
    const active = async () => { const p = await record(); return p.versions.find(version => version.id === p.activeVersionId)?.name ?? null; };
    const described = () => page.evaluate(alice => window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].description, ALICE);
    const change = (source, arg) => page.evaluate(async ([alice, body, value]) => {
        const state = await import('/ext/modules/state.js');
        const p = state.getRoot().personas[alice];
        new Function('p', 'value', body)(p, value);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, source, arg]);
    const openChat = async (id, wait = 600) => { await page.evaluate(wanted => window.__openChat(wanted), id); await page.waitForTimeout(wait); };

    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            headingFormat: 'markdown',
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
            variants: {
                s1: [{ id: 'a1', label: '하나', text: '검은 머리', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }, { id: 'a3', label: '셋', text: '은발', updatedAt: 1 }],
                s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '활발함', updatedAt: 1 }],
            },
            history: { a1: [{ at: 5, text: '예전 머리' }] },
            activePicks: { s1: 'a1', s2: 'b1' }, activeVersionId: 'v1',
            versions: [['v1', '평소', 'a1', 'b1'], ['v2', '변신', 'a2', 'b1'], ['v3', '외출', 'a2', 'b2']]
                .map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        state.writeSetting('autoLocalName', false);
        state.writeSetting('quickVersionOpen', true);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);

    /* Focus stays on the [⋯] pressed, though the tools closing above move every control's place. */
    await openPanel(page);
    const line = name => page.locator('.pm-quickbar-vrow', { hasText: name }).first();
    await line('평소').locator('.pm-quickbar-vmore').click();
    await page.waitForTimeout(200);
    await line('외출').locator('.pm-quickbar-vmore').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    const focus = await page.evaluate(() => ({
        cls: document.activeElement?.className ?? '',
        owner: document.activeElement?.closest('[data-pm-version]')?.dataset.pmVersion ?? null,
        text: document.activeElement?.textContent ?? '',
    }));
    expect(`${label}: focus stays on the version's own [⋯] when another version's tools close above it`,
        /pm-quickbar-vmore/.test(focus.cls) && focus.owner === 'v3', focus);
    await line('외출').locator('.pm-quickbar-vmore').click();
    await page.waitForTimeout(200);

    /* A fold head tapped twice quickly is one control, whatever its summary says. */
    const foldTap = () => page.evaluate(() => {
        const head = document.querySelector('#pm-quickbar-panel [data-pm-tap="버전"]');
        const box = head.getBoundingClientRect();
        const event = new PointerEvent('click', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: box.left + 20, clientY: box.top + box.height / 2 });
        head.dispatchEvent(event);
        return head.getAttribute('aria-expanded');
    });
    const before = await foldTap();
    await page.waitForTimeout(120);
    const middle = await foldTap();
    await page.waitForTimeout(250);
    // The first left the line of versions, the second takes it away.
    const after = await foldOf(page, '버전').locator('.pm-quickbar-toolfoldmark').innerText();
    expect(`${label}: a second quick tap on a fold head counts`, before === 'true' && middle === 'false' && after === '+' && await page.locator('.pm-quickbar-vchips').count() === 0, { before, middle, after });
    await ensureOpen(page, '버전');

    /* The second click of a double click on the icon does not shut the panel it just opened. */
    const doubled = await page.evaluate(() => {
        const backdrop = document.querySelector('.pm-quickbar-host > :first-child');
        backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
        return !!document.getElementById('pm-quickbar-panel');
    });
    expect(`${label}: the second click of a double click leaves the panel open`, doubled);

    /* The open chat's linked version, when another is on, has a button in the heading's line. */
    await change("p.versions[1].characters = ['char.png'];");
    await page.waitForTimeout(250);
    const due = versionAct(page, 'link');
    const offered = { count: await due.count(), text: (await due.count()) ? `${await due.innerText()} | ${await due.getAttribute('aria-label')}` : '' };
    await page.screenshot({ path: path.join(OUT, `${label}-052-linkrow.png`) });
    await due.first().click();
    await page.waitForTimeout(300);
    expect(`${label}: the quick panel offers the open chat's linked version and puts it on`,
        offered.count === 1 && offered.text === '연결 버전 적용 | 현재 캐릭터에 연결된 버전 적용: 변신' && await active() === '변신' && await due.count() === 0, { ...offered, active: await active() });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    /* A linked version already on, whose picture is gone, is not written again at every chat. */
    await change("p.versions[1].avatarAsset = '없는 그림.png';");
    await openChat('Char - picture one');
    const logged = (await record()).log.length;
    await openChat('Char - picture two');
    await openChat('Char - picture three');
    expect(`${label}: a linked version already on is not applied again for a picture that cannot be written`,
        (await record()).log.length === logged && await active() === '변신', { logged, now: (await record()).log.length });
    await change("p.versions[1].avatarAsset = null;");

    /* A deleted character's links go with it. */
    await page.evaluate(async () => {
        const ctx = window.SillyTavern.getContext();
        await ctx.eventSource.emit(ctx.event_types.CHARACTER_DELETED, { id: 0, character: { avatar: 'char.png' } });
    });
    await page.waitForTimeout(200);
    expect(`${label}: deleting a character takes its version links away`, (await record()).versions.every(version => !version.characters), (await record()).versions.map(version => version.characters ?? null));

    /* Choices move within their item. */
    const pmButton = text => page.locator('#pm-manager-panel .pm-manager-btn', { hasText: text }).first();
    await openManager(page);
    const item = name => page.locator('.pm-manager-section', { hasText: name }).first();
    await item('외모').locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(200);
    const choice = name => item('외모').locator('.pm-manager-variantrow', { hasText: name }).first();
    await choice('하나').locator('.pm-manager-more').click();
    await page.waitForTimeout(200);
    const ends = { up: await choice('하나').locator('.pm-manager-btn', { hasText: '위로 이동' }).isDisabled(), down: await choice('하나').locator('.pm-manager-btn', { hasText: '아래로 이동' }).isDisabled() };
    const text = await described();
    await choice('하나').locator('.pm-manager-btn', { hasText: '아래로 이동' }).click();
    await page.waitForTimeout(300);
    const moved = await record();
    expect(`${label}: a choice moves down within its item, and the text and the pick stay`,
        ends.up && !ends.down && JSON.stringify(moved.variants.s1.map(variant => variant.id)) === '["a2","a1","a3"]'
        && moved.activePicks.s1 === 'a2' && await described() === text && moved.log.at(-1).kind === 'variant-move',
        { ends, order: moved.variants.s1.map(variant => variant.id), pick: moved.activePicks.s1, kind: moved.log.at(-1).kind });
    await page.screenshot({ path: path.join(OUT, `${label}-052-choicemove.png`) });

    /* An item added while the search hides it shows all the same. */
    await pmButton(/^검색$/).click();
    await page.waitForTimeout(200);
    await page.locator('#pm-manager-panel .pm-search-input').fill('성격');
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__popupAnswers.push('말버릇'));
    await pmButton('+ 항목 추가').click();
    await page.waitForTimeout(400);
    const shown = await page.locator('#pm-manager-panel [data-pm-section]').evaluateAll(nodes => nodes.map(node => node.querySelector('.pm-manager-name')?.textContent));
    expect(`${label}: an item added during a search that does not match it is shown`, shown.includes('말버릇') && shown.length === 3, shown);

    /* An untitled item prints its title once it is given a name. */
    await change("p.sections[0].untitled = true;");
    await page.waitForTimeout(250);
    const bare = await described();
    await item('외모').locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__popupAnswers.push('겉모습'));
    await item('외모').locator(':scope > .pm-manager-expand .pm-manager-btn', { hasText: '이름 변경' }).click();
    await page.waitForTimeout(300);
    expect(`${label}: an untitled item renamed prints its title`, !/## 외모/.test(bare) && /^## 겉모습/.test(await described()) && !(await record()).sections[0].untitled, { bare, now: await described() });

    /* Ctrl+S in the middle of a Hangul syllable saves, and the key does not reach the browser. */
    await item('성격').locator('.pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-editor-text').fill('조용함. 조합 중');
    const prevented = await page.evaluate(() => {
        const field = document.querySelector('.pm-manager-editor-text');
        const event = new KeyboardEvent('keydown', { key: 'Process', code: 'KeyS', keyCode: 229, ctrlKey: true, isComposing: true, bubbles: true, cancelable: true });
        field.dispatchEvent(event);
        return event.defaultPrevented;
    });
    await page.waitForTimeout(300);
    expect(`${label}: Ctrl+S during a composition saves the body`, prevented && (await record()).variants.s2[0].text === '조용함. 조합 중', { prevented, text: (await record()).variants.s2[0].text });

    /* A snapshot kept as a choice of its own. */
    await page.locator('.pm-manager-tab', { hasText: '이력' }).click();
    await page.waitForTimeout(300);
    await page.locator('#pm-manager-panel .pm-manager-pickrow select').selectOption('a1');
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-historyrow').first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${label}-052-history.png`) });
    await pmButton('새 선택지로 복원').click();
    await page.waitForTimeout(300);
    const kept = await record();
    expect(`${label}: a snapshot becomes a new choice after its own, whose body stays`,
        JSON.stringify(kept.variants.s1.map(variant => variant.label)) === '["둘","하나","하나 이전 내용","셋"]'
        && kept.variants.s1[2].text === '예전 머리' && kept.variants.s1[1].text === '검은 머리' && kept.history.a1.length === 1,
        kept.variants.s1.map(variant => [variant.label, variant.text]));

    expect(`${label}: 0.5.2 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

async function release053(width, label) {
    const { browser, page, errors, record, active, described, change, openChat, popupText, kept } = await chatFixture(width);
    /* A chat whose character has no link opens on the default version. */
    await openChat('Char - d1');
    expect(`${label}: an unlinked chat opens on the persona's default version`, await active() === '평소', await active());
    await openPanel(page);
    const vrow = name => page.locator('.pm-quickbar-vrow', { hasText: name }).first();
    expect(`${label}: the quick panel marks the default version`, /기본 버전/.test(await vrow('평소').innerText()) && !/기본 버전/.test(await vrow('변신').innerText()));

    /* A choice changed in a chat is kept in it, and offered for saving into its version. */
    await page.locator('select[data-pm-pick-section="s2"]').selectOption('b2');
    await page.waitForTimeout(400);
    const memo = await kept();
    const saveRow = page.locator('#pm-quickbar-panel [data-pm-act="overwrite"][aria-label="현재 구성으로 덮어쓰기: 평소"]');
    expect(`${label}: a choice changed in a chat is kept in that chat`, memo?.picks?.s2 === 'b2' && memo?.versionId === 'v1', memo);
    expect(`${label}: the changed combination is offered for saving into the version on`, await saveRow.count() === 1);
    await page.screenshot({ path: path.join(OUT, `${label}-053-saverow.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await openChat('Char - d2');
    const other = (await record()).activePicks.s2;
    await openChat('Char - d1');
    const back = (await record()).activePicks;
    expect(`${label}: another chat opens on the default, and the first chat gets its own combination back`,
        other === 'b1' && back.s2 === 'b2' && back.s1 === 'a1', { other, back });

    /* [덮어쓰기] saves the combination into the version at once; until the next save it is taken back the same way. */
    await openPanel(page);
    const popupsBefore = await popupText();
    await saveRow.click();
    await page.waitForTimeout(400);
    const over = { picks: (await record()).versions[0].picks, offers: await saveRow.count(), asked: await popupText() !== popupsBefore };
    const back1 = versionAct(page, 'undo');
    const backWords = (await back1.count()) ? `${await back1.innerText()} | ${await back1.getAttribute('aria-label')}` : '';
    await page.screenshot({ path: path.join(OUT, `${label}-053-overwritten.png`) });
    await back1.click();
    await page.waitForTimeout(400);
    const undone = { picks: (await record()).versions[0].picks, inUse: (await record()).activePicks.s2, offers: await saveRow.count(), log: (await record()).log.at(-1).kind };
    expect(`${label}: an overwrite is done at once and taken back by one tap, the combination in use staying`,
        over.picks.s2 === 'b2' && over.offers === 0 && !over.asked && backWords === '덮어쓰기 취소 | 덮어쓰기 취소: 버전 "평소"'
        && undone.picks.s2 === 'b1' && undone.inUse === 'b2' && undone.offers === 1 && undone.log === 'undo-overwrite', { over, backWords, undone });
    await saveRow.click();
    await page.waitForTimeout(400);
    const saved = (await record()).versions[0].picks;
    expect(`${label}: [덮어쓰기] saves the combination into the version on`, saved.s2 === 'b2' && await saveRow.count() === 0, saved);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    /* A link beats the default; a chat's own choice beats the link; the setting turns that off. */
    await change("p.versions[2].characters = ['char.png'];");
    await openChat('Char - d3');
    const linked = await active();
    await openChat('Char - d1');
    const remembered = await active();
    await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('chatRemember', false));
    await openChat('Char - d3');
    await openChat('Char - d1');
    const off = await active();
    await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('chatRemember', true));
    expect(`${label}: link over default, the chat's choice over the link, and only while the setting is on`,
        linked === '외출' && remembered === '평소' && off === '외출', { linked, remembered, off });

    /* A linked version naming a deleted choice is said and not offered. */
    await change("p.versions[2].picks.s1 = 'deleted'; p.activePicks = { s1: 'a1', s2: 'b1' }; p.activeVersionId = 'v1';");
    await openChat('Char - d4');
    await openPanel(page);
    expect(`${label}: a linked version that cannot go on is neither applied nor offered`,
        await active() === '평소' && await versionAct(page, 'link').count() === 0, await active());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await change("p.versions[2].picks.s1 = 'a2'; delete p.versions[2].characters;");

    /* /pm-choice sets one item's choice by name. */
    const choice = (item, name) => page.evaluate(([i, n]) => window.__slashCommands['pm-choice'].callback({ item: i }, n), [item, name]);
    const set = await choice('성격', '둘');
    const asked = await choice(' 성격 ', '');
    const missing = await choice('없는 항목', '둘');
    expect(`${label}: /pm-choice sets a choice, answers the one in use, and refuses an unknown item`,
        set === '둘' && asked === '둘' && missing === '' && (await record()).activePicks.s2 === 'b2' && /활발함/.test(await described()),
        { set, asked, missing });

    /* A version's choice changed in its row; the version on follows. */
    await page.evaluate(() => window.__slashCommands['pm-version'].callback({}, '변신'));
    await page.waitForTimeout(300);
    await openManager(page, '버전');
    const vbox = page.locator('#pm-manager-panel [data-pm-version="v2"]');
    await vbox.locator('.pm-manager-more').first().click();
    await page.waitForTimeout(250);
    await vbox.locator('.pm-manager-pick', { hasText: '성격' }).locator('select').selectOption('b2');
    await page.waitForTimeout(400);
    const repicked = await record();
    expect(`${label}: a version's choice changes in its row and the version on follows`,
        repicked.versions[1].picks.s2 === 'b2' && repicked.activePicks.s2 === 'b2' && repicked.activeVersionId === 'v2' && /활발함/.test(await described()),
        { picks: repicked.versions[1].picks, active: repicked.activePicks });
    await page.screenshot({ path: path.join(OUT, `${label}-053-versionpick.png`) });

    /* Search: syllables still composing, and syllables mixed with initials. */
    await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: /^검색$/ }).first().click();
    await page.waitForTimeout(200);
    const found = async query => {
        await page.locator('#pm-manager-panel .pm-search-input').fill(query);
        await page.waitForTimeout(350);
        return page.locator('#pm-manager-panel [data-pm-list="versions"] .pm-manager-version').evaluateAll(rows => rows.map(row => row.querySelector('.pm-manager-name')?.textContent ?? ''));
    };
    const mixed = await found('변ㅅ');
    const open = await found('외추');
    expect(`${label}: the version search finds names while a syllable is still being typed`,
        JSON.stringify(mixed) === '["변신"]' && JSON.stringify(open) === '["외출"]', { mixed, open });
    await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: '검색 닫기' }).first().click();
    await page.waitForTimeout(200);

    /* A choice used by versions says so before it is deleted. */
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    const item = name => page.locator('.pm-manager-section', { hasText: name }).first();
    await item('성격').locator('.pm-manager-rowname').first().click();
    await page.waitForTimeout(200);
    const choiceRow = item('성격').locator('.pm-manager-variantrow', { hasText: '둘' }).first();
    await choiceRow.locator('.pm-manager-more').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__popupAnswers.push(false));
    await choiceRow.locator('.pm-manager-btn', { hasText: '삭제' }).click();
    await page.waitForTimeout(300);
    const question = await popupText();
    expect(`${label}: deleting a choice versions use names how many`, /버전 3개 적용 불가/.test(question) && (await record()).variants.s2.length === 2, question);
    await choiceRow.locator('.pm-manager-more').click();
    await page.waitForTimeout(200);

    /* Unsaved typing in an item deleted and taken back comes back with it. */
    await item('외모').locator('.pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-editor-text').fill('검은 머리. 아직 저장 전');
    await item('외모').locator('.pm-manager-rowhead').first().locator('.pm-manager-more').click();
    await page.waitForTimeout(200);
    await item('외모').locator(':scope > .pm-manager-expand .pm-manager-btn', { hasText: '삭제' }).click();
    await page.waitForTimeout(400);
    await page.locator('.pm-manager-undo .pm-manager-btn').first().click();
    await page.waitForTimeout(400);
    await item('외모').locator('.pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(300);
    const typed = await page.locator('.pm-manager-editor-text').inputValue();
    expect(`${label}: typing in an item deleted and taken back is offered again`, typed === '검은 머리. 아직 저장 전', typed);
    await page.evaluate(() => window.__popupAnswers.push(true));
    await page.locator('.pm-manager-editorscreen .pm-manager-btn', { hasText: /^접기$/ }).first().click().catch(() => {});
    await page.waitForTimeout(250);

    /* A restore over a draft at the cap keeps the restored text through the next save. */
    await change("p.history = { b2: [1, 2, 3, 4, 5].map(n => ({ at: Date.now() - 600000 * (6 - n), text: '옛 성격 ' + n })) };");
    await page.waitForTimeout(200);
    await item('성격').locator('.pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-editor-text').fill('임시 글');
    await page.locator('.pm-manager-tab', { hasText: '이력' }).click();
    await page.waitForTimeout(300);
    await page.locator('#pm-manager-panel .pm-manager-pickrow select').selectOption('b2');
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-historyrow').last().click();
    await page.waitForTimeout(300);
    await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: '해당 시점으로 되돌리기' }).click();
    await page.waitForTimeout(400);
    const restored = (await record()).variants.s2[1].text;
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await page.waitForTimeout(300);
    await item('성격').locator('.pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(300);
    await page.locator('.pm-manager-editor-text').fill('새 성격');
    await page.locator('.pm-manager-editorscreen .pm-manager-btn', { hasText: /^저장$/ }).first().click();
    await page.waitForTimeout(400);
    const history = ((await record()).history.b2 ?? []).map(entry => entry.text);
    expect(`${label}: the text a restore brought back is in history after the next save`,
        restored === '옛 성격 1' && history.includes('옛 성격 1') && (await record()).variants.s2[1].text === '새 성격', { restored, history });

    /* Records of personas SillyTavern no longer lists are cleared from the settings drawer. */
    await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: /^닫기$/ }).first().click();
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
        const state = await import('/ext/modules/state.js');
        state.getRoot().personas['ghost.png'] = { sections: [], variants: {}, versions: [], history: {}, log: [] };
        state.getRoot().lastUsed['ghost.png'] = 1;
    });
    await page.locator('#persona-manager_settings .pm-settings-header').click();
    await page.waitForTimeout(200);
    await page.locator('#persona-manager_settings .pm-manager-btn', { hasText: 'SillyTavern에 없는 페르소나 기록 정리' }).click();
    await page.waitForTimeout(400);
    const pruned = await page.evaluate(() => {
        const root = window.SillyTavern.getContext().extensionSettings['persona-manager'];
        return { ghost: 'ghost.png' in root.personas, recent: 'ghost.png' in root.lastUsed, alice: Object.keys(root.personas).length };
    });
    expect(`${label}: records of personas SillyTavern no longer lists are cleared, and the rest kept`,
        !pruned.ghost && !pruned.recent && pruned.alice >= 1 && /1명/.test(await popupText()), pruned);
    await page.locator('#persona-manager_settings .pm-settings-header').click();
    await page.waitForTimeout(200);

    /* The second tap of a tap that closed the panel does not reach what was under it. */
    await openPanel(page);
    const leaked = await page.evaluate(async () => {
        const backdrop = document.querySelector('.pm-quickbar-host > :first-child');
        const box = backdrop.getBoundingClientRect();
        const x = box.left + 10;
        const y = box.top + 10;
        const tap = target => target.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, pointerType: 'touch', clientX: x, clientY: y }));
        tap(backdrop);
        await new Promise(r => setTimeout(r, 60));
        const under = document.elementFromPoint(x, y) ?? document.body;
        let reached = 0;
        const count = () => { reached++; };
        under.addEventListener('click', count);
        tap(under);
        under.removeEventListener('click', count);
        await new Promise(r => setTimeout(r, 400));
        // Later, a tap there is the user's again.
        let later = 0;
        under.addEventListener('click', () => { later++; }, { once: true });
        tap(under);
        return { closed: !document.getElementById('pm-quickbar-panel'), reached, later };
    });
    expect(`${label}: a double tap that closes the panel does not tap what lay under it`,
        leaked.closed && leaked.reached === 0 && leaked.later === 1, leaked);

    expect(`${label}: 0.5.3 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.5.4: the quick panel's parts, each switched on or off in the drawer's 빠른 패널 구성. */
async function release054(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);

    await page.evaluate(async alice => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(alice);
        Object.assign(p, {
            sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '성격' }],
            variants: {
                s1: [{ id: 'a1', label: '하나', text: '검은 머리', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }],
                s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '활발함', updatedAt: 1 }],
            },
            activePicks: { s1: 'a1', s2: 'b1' }, activeVersionId: 'v1',
            versions: [['v1', '평소', 'a1', 'b1'], ['v2', '외출', 'a2', 'b2']]
                .map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })),
        });
        const root = state.getRoot();
        root.labels = [{ id: 'l', name: '모임', members: [alice] }];
        state.writeSetting('activeLabelId', 'l');
        state.writeSetting('autoLocalName', false);
        state.saveAndComposeFor(alice, { force: true });
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, ALICE);

    // The current card has no heading; the folds and the list carry a label span.
    const heads = () => page.evaluate(() => [...document.querySelectorAll('#pm-quickbar-panel .pm-quickbar-head')].map(head => (head.querySelector('.pm-quickbar-headlabel') ?? head).textContent.trim()));
    const foot = () => page.locator('#pm-quickbar-panel .pm-quickbar-footer .pm-quickbar-btn').allInnerTexts();
    const listed = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#pm-quickbar-panel [data-pm-roster-list] [data-pm-avatar]')].map(node => node.dataset.pmAvatar))]);
    const closePanel = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(200); };
    const drawer = page.locator('#persona-manager_settings');
    const toggleDrawer = async () => { await drawer.locator('.pm-settings-header').click(); await page.waitForTimeout(200); };
    const box = key => drawer.locator(`input[data-pm-key="${key}"]`);

    /* Everything shows as before until a switch is turned off. */
    await openPanel(page, { tools: false });
    const before = { heads: await heads(), foot: await foot(), chips: await page.locator('#pm-quickbar-panel .pm-quickbar-chips:not(.pm-quickbar-vchips)').count(), listed: await listed() };
    expect(`${label}: with every switch on the panel draws all its groups and six bottom buttons`,
        ['버전', '항목 선택지', '언어별 이름', '페르소나'].every(head => before.heads.includes(head)) && await page.locator('.pm-quickbar-current').count() === 1
            && before.foot.length === 6 && before.chips === 1 && before.listed.length === 1, before);
    await closePanel();

    /* The drawer has one switch per part, two to a line, all on. */
    await toggleDrawer();
    const section = drawer.locator('.pm-settings-section', { hasText: '빠른 패널 구성' });
    const boxes = drawer.locator('.pm-settings-quickparts input[type="checkbox"]');
    const states = await boxes.evaluateAll(nodes => nodes.map(node => node.checked));
    const cells = await drawer.locator('.pm-settings-quickparts .pm-settings-checkgrid').first().locator('.pm-settings-row').evaluateAll(nodes => nodes.slice(0, 2).map(node => node.getBoundingClientRect()).map(r => ({ top: Math.round(r.top), left: Math.round(r.left) })));
    const tall = await drawer.locator('.pm-settings-quickparts .pm-settings-label').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44));
    expect(`${label}: the drawer has 빠른 패널 구성 with twelve switches, all on`, await section.count() === 1 && states.length === 12 && states.every(Boolean), states);
    expect(`${label}: the switches sit two to a line, each a 44px label`, cells.length === 2 && cells[0].top === cells[1].top && cells[0].left < cells[1].left && tall, cells);
    await section.scrollIntoViewIfNeeded();
    await drawer.locator('.pm-settings-quickparts').screenshot({ path: path.join(OUT, `${label}-054-drawer.png`) });

    /* Off: the versions, the names, the group chips, and two bottom buttons. */
    for (const key of ['quickShowVersion', 'quickShowNames', 'quickShowGroupChips', 'quickFootHistory', 'quickFootAssets']) {
        await box(key).click();
        await page.waitForTimeout(80);
    }
    const stored = await page.evaluate(() => {
        const settings = window.SillyTavern.getContext().extensionSettings['persona-manager'].settings;
        return { version: settings.quickShowVersion, names: settings.quickShowNames, chips: settings.quickShowGroupChips, history: settings.quickFootHistory, assets: settings.quickFootAssets, picks: settings.quickShowPicks, label: settings.activeLabelId };
    });
    expect(`${label}: a switch turned off is stored, the others stay on`,
        !stored.version && !stored.names && !stored.chips && !stored.history && !stored.assets && stored.picks, stored);
    await toggleDrawer();

    await openPanel(page, { tools: false });
    const after = { heads: await heads(), foot: await foot(), chips: await page.locator('#pm-quickbar-panel .pm-quickbar-chips:not(.pm-quickbar-vchips)').count(), vchips: await page.locator('#pm-quickbar-panel .pm-quickbar-vchips').count(), listed: await listed() };
    expect(`${label}: hidden groups are not drawn and the rest are`,
        !after.heads.includes('버전') && !after.heads.includes('언어별 이름') && after.vchips === 0
            && ['항목 선택지', '페르소나'].every(head => after.heads.includes(head)) && await page.locator('.pm-quickbar-current').count() === 1, after.heads);
    expect(`${label}: the bottom row drops the buttons switched off and keeps [관리자]`,
        JSON.stringify(after.foot) === JSON.stringify(['편집', '버전', '그룹', '관리자']), after.foot);
    expect(`${label}: without the chip row the list shows everyone, and the stored group filter is kept`,
        after.chips === 0 && after.listed.length === 3 && stored.label === 'l', { chips: after.chips, listed: after.listed, label: stored.label });
    const footBox = await page.locator('#pm-quickbar-panel .pm-quickbar-footer').boundingBox();
    const footCells = await page.locator('#pm-quickbar-panel .pm-quickbar-footer .pm-quickbar-btn').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().width)));
    expect(`${label}: the remaining bottom buttons share the row's width`,
        footBox && Math.abs(footCells.reduce((sum, w) => sum + w, 0) - footBox.width) <= 4 && Math.max(...footCells) - Math.min(...footCells) <= 2, { footCells, width: footBox?.width });
    await page.screenshot({ path: path.join(OUT, `${label}-054-panel.png`) });

    /* The list switched off while it is in select mode leaves nothing picked out of sight. */
    await page.locator('.pm-quickbar-rostermore').click();
    await page.waitForTimeout(100);
    await page.locator('#pm-quickbar-panel .pm-quickbar-btn', { hasText: /^선택$/ }).first().click();
    await page.waitForTimeout(150);
    const selecting = await page.locator('#pm-quickbar-panel .pm-quickbar-bulkrow').count();
    const setQuick = (key, value) => page.evaluate(async ([k, v]) => {
        const state = await import('/ext/modules/state.js');
        state.writeSetting(k, v);
    }, [key, value]);
    await setQuick('quickShowRoster', false);
    await page.waitForTimeout(250);
    const hidden = { list: await page.locator('#pm-quickbar-panel [data-pm-roster-list]').count(), heads: await heads() };
    await setQuick('quickShowRoster', true);
    await page.waitForTimeout(250);
    const returned = { list: await page.locator('#pm-quickbar-panel [data-pm-roster-list]').count(), bulk: await page.locator('#pm-quickbar-panel .pm-quickbar-bulkrow').count() };
    expect(`${label}: the list switched off goes at once, and back on it is out of select mode`,
        selecting > 0 && hidden.list === 0 && !hidden.heads.includes('페르소나') && returned.list === 1 && returned.bulk === 0, { selecting, hidden, returned });

    /* The current card off too; the panel keeps the item selects and [관리자]. */
    await setQuick('quickShowCurrent', false);
    await page.waitForTimeout(250);
    const bare = { current: await page.locator('#pm-quickbar-panel .pm-quickbar-current').count(), picks: await page.locator('#pm-quickbar-panel select[data-pm-pick-section]').count() };
    expect(`${label}: the current card switched off is gone, the item selects stay`, bare.current === 0 && bare.picks === 2, bare);
    await closePanel();

    /* Back on from the drawer; its boxes follow the stored values. */
    await page.evaluate(async () => {
        const state = await import('/ext/modules/state.js');
        const { QUICK_GROUP_KEYS, QUICK_FOOT_KEYS } = await import('/ext/modules/quickbar-pure.js');
        for (const key of [...Object.values(QUICK_GROUP_KEYS), ...Object.values(QUICK_FOOT_KEYS)]) state.writeSetting(key, true);
    });
    await toggleDrawer();
    const synced = await boxes.evaluateAll(nodes => nodes.map(node => node.checked));
    await toggleDrawer();
    await openPanel(page, { tools: false });
    const restored = { heads: await heads(), foot: await foot(), listed: await listed() };
    expect(`${label}: every switch back on restores the panel, the group filter included`,
        synced.every(Boolean) && restored.foot.length === 6 && restored.heads.includes('버전') && restored.listed.length === 1, { synced, restored });
    await closePanel();

    expect(`${label}: 0.5.4 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.0: SillyTavern's persona locks in the quick panel (persona-lock.js). */
async function release060(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 }, hasTouch: width < 600, isMobile: width < 600 });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);

    const locks = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#pm-quickbar-panel [data-pm-lock]')]
        .map(node => [node.dataset.pmLock, node.disabled ? 'off-limits' : node.getAttribute('aria-pressed') === 'true'])));
    const note = async () => (await page.locator('#pm-quickbar-panel .pm-quickbar-group:has(.pm-quickbar-locks) .pm-quickbar-note').allInnerTexts()).join('|');
    const tapLock = async type => { await page.locator(`#pm-quickbar-panel [data-pm-lock="${type}"]`).click(); await page.waitForTimeout(250); };
    const stored = () => page.evaluate(() => {
        const pu = window.SillyTavern.getContext().powerUserSettings;
        return { chat: window.__chatMetadata.persona ?? null, default: pu.default_persona ?? null,
            character: Object.keys(pu.persona_descriptions).filter(key => pu.persona_descriptions[key].connections?.length) };
    });

    /* Alice, the default persona, not managed yet: the locks are SillyTavern's, so they show. */
    await openPanel(page, { tools: false });
    const first = { locks: await locks(), note: await note(), tall: await page.locator('#pm-quickbar-panel [data-pm-lock]').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height + 12))) };
    expect(`${label}: the panel shows SillyTavern's three locks as they stand`,
        JSON.stringify(first.locks) === JSON.stringify({ chat: false, character: false, default: true }) && first.note === '' && first.tall.every(h => h >= 44), first);
    await tapLock('chat');
    await tapLock('character');
    const locked = { locks: await locks(), stored: await stored(), errors: await page.evaluate(() => window.__slashErrors) };
    expect(`${label}: a tap locks through SillyTavern's own command and the switch follows`,
        locked.locks.chat === true && locked.locks.character === true && locked.stored.chat === ALICE && locked.stored.character[0] === ALICE && !locked.errors.length, locked);
    await page.screenshot({ path: path.join(OUT, `${label}-060-locks.png`) });

    /* Bob put on without a lock: the panel names who the chat opens with. */
    await page.evaluate(async bob => { window.__selectAvatar(bob); await window.__emit('PERSONA_CHANGED', bob); }, '1700000000001-bob.png');
    await page.waitForTimeout(300);
    const other = { locks: await locks(), note: await note() };
    expect(`${label}: another persona in use shows its own locks and says whom the chat opens with`,
        other.locks.chat === false && other.locks.default === false && other.note === '채팅을 다시 열면 Alice 페르소나로 전환 (채팅 고정)', other);
    await page.screenshot({ path: path.join(OUT, `${label}-060-reopens.png`) });
    await tapLock('chat');
    const moved = { locks: await locks(), note: await note(), stored: await stored() };
    expect(`${label}: locking it takes the chat over and the line goes`, moved.locks.chat === true && moved.note === '' && moved.stored.chat === '1700000000001-bob.png', moved);
    await tapLock('chat');
    expect(`${label}: a second tap unlocks, and the character lock is next in line`,
        (await note()) === '채팅을 다시 열면 Alice 페르소나로 전환 (캐릭터 고정)' && (await stored()).chat === null, { note: await note(), stored: await stored() });

    /* A lock changed in SillyTavern's own screen while the panel is open. */
    await page.evaluate(async () => { delete window.SillyTavern.getContext().powerUserSettings.persona_descriptions['1700000000000-alice.png'].connections; await window.__emit('PERSONA_LOCK_CHANGED', { type: 'character' }); });
    await page.waitForTimeout(250);
    expect(`${label}: a lock changed in SillyTavern redraws the open panel`, (await note()) === '채팅을 다시 열면 Alice 페르소나로 전환 (기본 페르소나)', await note());

    /* A command that changes nothing is said, and the switch stays where it was. */
    await page.evaluate(() => { window.__lockFail = true; window.__toasts.length = 0; });
    await tapLock('default');
    const refused = { locks: await locks(), toasts: await page.evaluate(() => window.__toasts) };
    expect(`${label}: a lock SillyTavern did not take is said`, refused.locks.default === false && refused.toasts.some(([kind, text]) => kind === 'error' && text.includes('페르소나 고정 변경 실패')), refused);
    await page.evaluate(() => { window.__lockFail = false; });

    /* No chat open: only the default has something to act on. */
    await page.evaluate(async () => { window.__homeScreen = true; await window.__openChat(undefined); });
    await page.waitForTimeout(300);
    expect(`${label}: with no chat open the chat and character locks are disabled`,
        JSON.stringify(await locks()) === JSON.stringify({ chat: 'off-limits', character: 'off-limits', default: false }) && (await note()) === '', await locks());

    /* A build without the command has no such row; the drawer switch hides it too. */
    await page.evaluate(async () => { delete window.__slashCommands['persona-lock']; document.dispatchEvent(new CustomEvent('pm:changed')); });
    await page.waitForTimeout(200);
    expect(`${label}: no /persona-lock, no lock row`, Object.keys(await locks()).length === 0);
    await page.evaluate(async () => {
        window.__slashCommands['persona-lock'] = { namedArgumentList: [{ name: 'type' }] };
        (await import('/ext/modules/state.js')).writeSetting('quickShowLocks', false);
        document.dispatchEvent(new CustomEvent('pm:changed'));
    });
    await page.waitForTimeout(200);
    expect(`${label}: the drawer switch hides the lock row`, Object.keys(await locks()).length === 0);

    expect(`${label}: 0.6.0 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.0: [프롬프트에서 제외], one persona as a file, and the way back after a file or a copy. */
async function release060Manager(width, label) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width, height: 860 }, hasTouch: width < 600, isMobile: width < 600, acceptDownloads: true });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' && !/404|500/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/host.html`);
    await page.waitForTimeout(500);
    const BOB = '1700000000001-bob.png';
    await page.evaluate(async ([alice, bob]) => {
        const state = await import('/ext/modules/state.js');
        for (const [avatar, text] of [[alice, '검은 머리'], [bob, 'Bob의 외모']]) {
            Object.assign(state.adoptFor(avatar), {
                sections: [{ id: 's1', name: '외모' }, { id: 's2', name: '말투' }],
                variants: { s1: [{ id: 'a1', label: '기본', text, updatedAt: 1 }], s2: [{ id: 'b1', label: '기본', text: '존댓말', updatedAt: 1 }] },
                activePicks: { s1: 'a1', s2: 'b1' }, activeVersionId: 'v1', headingFormat: 'markdown',
                versions: [{ id: 'v1', name: '평소', picks: { s1: 'a1', s2: 'b1' }, tags: [], assetSelection: null, avatarAsset: null }],
                history: { a1: [{ at: 1, text: '지난 본문' }] },
            });
            state.saveAndComposeFor(avatar, { force: true });
        }
        state.writeSetting('autoLocalName', false);
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, [ALICE, BOB]);
    const recordOf = avatar => page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas[a];
        return { text: c.powerUserSettings.persona_descriptions[a].description, choices: Object.values(p.variants).map(list => list.map(v => v.label)),
            versions: p.versions.map(v => v.name), history: Object.keys(p.history).length, lastLog: p.log.at(-1)?.kind };
    }, avatar);
    const btn = text => page.locator('.pm-manager-panel .pm-manager-btn', { hasText: new RegExp(`^${text}$`) });
    const toasts = () => page.evaluate(() => window.__toasts.splice(0).map(([kind, text]) => `${kind}: ${text}`));
    const giveFile = async (locator, text) => {
        await locator.setInputFiles({ name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(text) });
        await page.waitForTimeout(350);
    };

    /* An item left out from its menu, and back in from the quick panel. */
    await openManager(page);
    const item = page.locator('.pm-manager-section', { hasText: '말투' });
    await item.locator('.pm-manager-more').first().click();
    await page.waitForTimeout(120);
    await item.locator('.pm-manager-btn', { hasText: '프롬프트에서 제외' }).click();
    await page.waitForTimeout(250);
    const out = await recordOf(ALICE);
    expect(`${label}: 프롬프트에서 제외 takes the item out, its title too, and keeps its text as a choice`,
        out.text === '## 외모\n검은 머리' && out.choices[1].join() === '기본,미사용' && out.lastLog === 'pick', out);
    if (!(await item.locator('.pm-manager-btn', { hasText: '프롬프트에서 제외' }).count())) await item.locator('.pm-manager-more').first().click();
    await page.waitForTimeout(120);
    expect(`${label}: an item already out has the button off, with the reason`,
        await item.locator('.pm-manager-btn', { hasText: '프롬프트에서 제외' }).isDisabled() && (await item.innerText()).includes('이미 프롬프트에서 빠진 항목'));
    await page.screenshot({ path: path.join(OUT, `${label}-060-leaveout.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page, { tools: false });
    await page.locator('#pm-quickbar-panel select[data-pm-pick-section="s2"]').selectOption({ label: '기본' });
    await page.waitForTimeout(250);
    expect(`${label}: the quick panel has the item now and puts it back`, (await recordOf(ALICE)).text === '## 외모\n검은 머리\n\n## 말투\n존댓말', await recordOf(ALICE));

    /* Out as a file. */
    await openManager(page);
    await tapFold(page, '페르소나');
    await page.waitForTimeout(150);
    const [download] = await Promise.all([page.waitForEvent('download'), btn('파일로 내보내기').click()]);
    const file = fs.readFileSync(await download.path(), 'utf8');
    const read = JSON.parse(file);
    expect(`${label}: the persona goes out as a file of its own name, without history`,
        /^persona-Alice-\d{8}\.json$/.test(download.suggestedFilename()) && read.name === 'Alice' && read.persona.sections.length === 2 && !('history' in read.persona), { name: download.suggestedFilename(), keys: Object.keys(read.persona) });
    await page.screenshot({ path: path.join(OUT, `${label}-060-personafile.png`) });

    /* A wrong file says so and asks nothing. */
    const pick = page.locator('.pm-manager-panel input[type="file"][accept*="json"]');
    await toasts();
    await page.evaluate(() => { window.__lastPopup = null; });
    await giveFile(pick, JSON.stringify({ spec: 'chara_card_v2', name: 'X' }));
    const wrong = { toasts: await toasts(), asked: await page.evaluate(() => window.__lastPopup) };
    expect(`${label}: another kind of JSON is refused before any question`, wrong.asked === null && wrong.toasts.some(t => t.startsWith('error') && t.includes('가져오기 불가')), wrong);

    /* A persona not managed yet takes a file without 관리 시작. */
    await page.evaluate(carol => {
        const pu = window.SillyTavern.getContext().powerUserSettings;
        pu.personas[carol] = 'Carol';
        pu.persona_descriptions[carol] = { description: '원래 설명문', position: 0 };
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, '1700000000002-carol.png');
    await page.locator('.pm-manager-target').first().click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-picker .pm-row', { hasText: 'Carol' }).first().click();
    await page.waitForTimeout(250);
    await giveFile(pick, file);
    const carol = await recordOf('1700000000002-carol.png');
    const fresh = await page.evaluate(() => String(window.__lastPopup?.message?.textContent ?? window.__lastPopup?.message ?? ''));
    expect(`${label}: a persona not managed takes a file at once, its own text kept as a choice, with no restore promised`,
        carol.text === '## 외모\n검은 머리\n\n## 말투\n존댓말' && carol.choices[0].length === 2 && carol.lastLog === 'diverge-kept'
        && fresh.includes('"Carol"에 파일 내용 적용') && !fresh.includes('복원') && await btn('이전 데이터 복원').count() === 0, { carol, fresh });

    /* Alice's file onto Bob, then back. */
    await page.locator('.pm-manager-target').first().click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-picker .pm-row', { hasText: 'Bob' }).first().click();
    await page.waitForTimeout(250);
    await tapFold(page, '페르소나');
    await page.waitForTimeout(150);
    const bobBefore = await recordOf(BOB);
    await giveFile(pick, file);
    const bobAfter = await recordOf(BOB);
    const question = await page.evaluate(() => String(window.__lastPopup?.message?.textContent ?? window.__lastPopup?.message ?? ''));
    expect(`${label}: a file onto another persona replaces its record after one question`,
        question.includes('"Bob" 데이터를 파일 내용으로 대체') && bobAfter.text === '## 외모\n검은 머리\n\n## 말투\n존댓말' && bobAfter.lastLog === 'persona-import' && bobAfter.history === 0, { question, bobAfter });
    expect(`${label}: the persona it came from is untouched`, (await recordOf(ALICE)).text === '## 외모\n검은 머리\n\n## 말투\n존댓말');
    await page.screenshot({ path: path.join(OUT, `${label}-060-replaced.png`) });
    await btn('이전 데이터 복원').click();
    await page.waitForTimeout(300);
    const bobBack = await recordOf(BOB);
    expect(`${label}: 이전 데이터 복원 brings the record back, its history too`,
        bobBack.text === bobBefore.text && bobBack.history === 1 && bobBack.lastLog === 'undo-replace' && await btn('이전 데이터 복원').count() === 0, { bobBefore, bobBack });

    /* A copy from Bob onto Alice has the same way back. */
    await tapFold(page, '페르소나');
    await page.waitForTimeout(150);
    await btn('다른 페르소나로 복사').click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-picker .pm-row', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(350);
    const copied = await recordOf(ALICE);
    await btn('이전 데이터 복원').click();
    await page.waitForTimeout(300);
    const restored = await recordOf(ALICE);
    expect(`${label}: a copy onto a persona can be taken back`,
        copied.text.includes('Bob의 외모') && restored.text === '## 외모\n검은 머리\n\n## 말투\n존댓말' && restored.history === 1 && restored.choices[1].includes('미사용'), { copied, restored });

    /* A record from before 0.3.14: its picture selection is pinned to files once the folder is listed, a save
       of ours that leaves the way back open. */
    const older = await page.evaluate(alice => {
        const root = JSON.parse(JSON.stringify(window.SillyTavern.getContext().extensionSettings['persona-manager']));
        root.personas[alice].versions[0].assetSelection = ['smile'];
        return JSON.stringify(root);
    }, ALICE);
    const selection = () => page.evaluate(a => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a].versions[0], ALICE);
    for (const [where, list] of [
        ['the persona in use', () => page.evaluate(async () => { await (await import('/ext/modules/state.js')).refreshAssets(); })],
        ['the 에셋 tab', () => page.locator('.pm-manager-tab', { hasText: '에셋' }).click()],
    ]) {
        await tapFold(page, '페르소나');
        await page.waitForTimeout(150);
        await giveFile(pick, older);
        const imported = await selection();
        await list();
        await page.waitForTimeout(400);
        const pinned = await selection();
        const offered = await page.evaluate(async a => !!(await import('/ext/modules/manager-pure.js')).peekUndo(a, window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[a]), ALICE);
        expect(`${label}: the picture folder listed for ${where} after an import leaves 이전 데이터 복원 there`,
            !imported.assetSelectionExact && pinned.assetSelectionExact === true && offered, { imported, pinned, offered });
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    if (await page.locator('#pm-quickbar-panel').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }

    /* The drawer's import, given a character card: refused, everything kept. */
    const drawer = page.locator('#persona-manager_settings');
    await drawer.locator('.pm-settings-header').click();
    await page.waitForTimeout(200);
    await toasts();
    await page.evaluate(() => { window.__lastPopup = null; });
    await giveFile(drawer.locator('input[type="file"]'), JSON.stringify({ spec: 'chara_card_v2', name: 'X', data: {} }));
    const kept = { toasts: await toasts(), asked: await page.evaluate(() => window.__lastPopup), alice: await recordOf(ALICE) };
    expect(`${label}: 설정 가져오기 refuses a file with no personas and keeps the data`,
        kept.asked === null && kept.toasts.some(t => t.startsWith('error')) && kept.alice.versions.length === 1, kept);

    expect(`${label}: 0.6.0 manager scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.0: what a chat keeps as its own combination, and what comes back when it opens. */
async function release060Chats(width, label) {
    const { browser, page, errors, record, active, described, change, openChat, kept } = await chatFixture(width);
    const command = (name, named, value) => page.evaluate(([n, a, v]) => { window.__slashCommands[n].callback(a, v); }, [name, named, value]);
    const toasts = () => page.evaluate(() => window.__toasts.splice(0).map(([, text]) => text));
    const pick = async (item, value) => {
        if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page, { tools: false });
        await page.locator(`#pm-quickbar-panel select[data-pm-pick-section="${item}"]`).selectOption(value);
        await page.waitForTimeout(200);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
    };

    /* A save that chooses nothing is not the chat's choice, so a link made later reaches the chat. */
    await openChat('Char - e1');
    await change("p.variants.s1[0].text = '검은 머리, 앞머리';");
    const afterEdit = await kept();
    await change("p.versions[1].characters = ['char.png'];");
    const afterLink = await kept();
    await openChat('Char - e2');
    await openChat('Char - e1');
    expect(`${label}: a text edit or a link made in a chat records no combination, and the link applies there next time`,
        afterEdit === null && afterLink === null && await active() === '변신', { afterEdit, afterLink, active: await active() });
    await pick('s2', 'b2');
    const own = await kept();
    expect(`${label}: a choice changed there is recorded`, own?.picks.s2 === 'b2' && own.versionId === 'v2', own);
    await pick('s2', 'b1');
    expect(`${label}: and so is changing it back`, (await kept())?.picks.s2 === 'b1', await kept());

    /* An item added since keeps its text when an older chat opens. */
    await change("delete p.versions[1].characters;");
    await openChat('Char - e3');
    await command('pm-version', {}, '외출');
    await openChat('Char - e4');
    await command('pm-choice', { item: '성격' }, '둘');
    await openChat('Char - e2');
    await change("p.sections.push({ id: 's3', name: '직업' }); p.variants.s3 = [{ id: 'c1', label: '기본', text: '사서', updatedAt: 1 }]; p.activePicks.s3 = 'c1'; for (const v of p.versions) v.picks.s3 = 'c1';");
    await toasts();
    await openChat('Char - e3');
    const older = { active: await active(), text: await described(), toasts: await toasts() };
    expect(`${label}: a chat kept on a version before an item was added opens with the item in it`,
        older.active === '외출' && older.text.includes('## 직업\n사서') && older.text.includes('활발함') && !older.toasts.some(t => t.includes('선택지 미지정') || t.includes('수정 있음')), older);
    await openChat('Char - e4');
    const loose = { active: await active(), text: await described() };
    expect(`${label}: a changed combination kept before the item was added keeps the item too`, loose.text.includes('## 직업\n사서') && loose.text.includes('검은 머리') && loose.text.includes('활발함'), loose);

    /* A version already on, asked for by name, is the chat's. */
    await change("delete p.defaultVersionId;");
    await openChat('Char - e2');
    await command('pm-version', {}, '평소');
    await openChat('Char - e5');
    await command('pm-version', {}, '평소');
    await openChat('Char - e6');
    await command('pm-version', {}, '외출');
    await openChat('Char - e5');
    expect(`${label}: /pm-version for the version already on is kept in the chat`, await active() === '평소', await active());

    /* A kept version deleted since: with its choices on already, opening the chat writes nothing. */
    await openChat('Char - e7');
    await command('pm-version', {}, '변신');
    await openChat('Char - e8');
    await change("p.versions.splice(1, 1); p.activeVersionId = null;");
    const lines = (await record()).log.length;
    await toasts();
    await openChat('Char - e7');
    const said = await toasts();
    expect(`${label}: a chat whose version was deleted is not restored again each time it opens`,
        (await record()).log.length === lines && !said.length, { said, lines, now: (await record()).log.length });

    // The same choices under another version's name: the text is the same, so the version stays on.
    await openChat('Char - e9');
    await change("p.versions.push({ id: 'v9', name: '같은 구성', picks: { ...p.activePicks }, images: {} }); p.activeVersionId = 'v9';");
    await openChat('Char - e7');
    expect(`${label}: a version with the choices the chat was kept with stays on`, await active() === '같은 구성', await active());
    await change("p.versions.pop(); p.activeVersionId = null;");

    /* The chat file still loading: SillyTavern has its name, not its metadata. Nothing is decided yet. */
    await change("p.versions[1].characters = ['char.png'];");
    await openChat('Char - f1');
    await command('pm-version', {}, '평소');
    await openChat('Char - f2');
    await page.evaluate(() => {
        const meta = window.__chatMetadata;
        const file = window.__chatStore['Char - f1'];
        window.__chatStore['Char - f2'] = JSON.parse(JSON.stringify(meta));
        for (const key of Object.keys(meta)) delete meta[key];
        window.__heldChat = window.SillyTavern.getContext().chat.splice(0);
        window.__chatId = 'Char - f1';
        window.__lateFile = file;
        const c = window.SillyTavern.getContext();
        return c.eventSource.emit(c.event_types.PERSONA_UPDATED, '1700000000000-alice.png');
    });
    await page.waitForTimeout(450);
    const early = await active();
    await page.evaluate(() => {
        Object.assign(window.__chatMetadata, JSON.parse(JSON.stringify(window.__lateFile)));
        window.SillyTavern.getContext().chat.push(...window.__heldChat);
        return window.__openChat('Char - f1');
    });
    await page.waitForTimeout(500);
    expect(`${label}: a chat still loading waits for its file, then opens on its own combination`,
        early === '외출' && await active() === '평소', { early, now: await active() });

    /* A version put on while the file is on its way: what the chat kept went with the data the file replaces. */
    await openChat('Char - f3');
    await page.evaluate(() => {
        window.__chatStore['Char - f3'] = JSON.parse(JSON.stringify(window.__chatMetadata));
        for (const key of Object.keys(window.__chatMetadata)) delete window.__chatMetadata[key];
        window.__heldChat = window.SillyTavern.getContext().chat.splice(0);
        window.__chatId = 'Char - f4';
    });
    await command('pm-version', {}, '평소');
    await page.evaluate(() => {
        for (const key of Object.keys(window.__chatMetadata)) delete window.__chatMetadata[key];
        window.SillyTavern.getContext().chat.push(...window.__heldChat);
        return window.__openChat('Char - f4');
    });
    await page.waitForTimeout(500);
    expect(`${label}: a version put on while the chat loads stays and is the chat's`,
        await active() === '평소' && (await kept())?.versionId === 'v1', { active: await active(), kept: await kept() });

    /* The same in the manager. */
    await openChat('Char - f5');
    await openManager(page);
    await page.evaluate(() => {
        window.__chatStore['Char - f5'] = JSON.parse(JSON.stringify(window.__chatMetadata));
        for (const key of Object.keys(window.__chatMetadata)) delete window.__chatMetadata[key];
        window.__heldChat = window.SillyTavern.getContext().chat.splice(0);
        window.__chatId = 'Char - f6';
    });
    await page.locator('.pm-manager-section', { hasText: '외모' }).locator('select').first().selectOption('a1');
    await page.waitForTimeout(200);
    await page.evaluate(() => {
        window.SillyTavern.getContext().chat.push(...window.__heldChat);
        return window.__openChat('Char - f6');
    });
    await page.waitForTimeout(500);
    expect(`${label}: a choice changed in the manager while the chat loads stays too`,
        (await record()).activePicks.s1 === 'a1' && (await kept())?.picks.s1 === 'a1', { picks: (await record()).activePicks, kept: await kept() });
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);

    /* A delete taken back chooses nothing, in this chat or in one opened since. */
    await openChat('Char - f7');
    const opened = await active();
    for (const [chat, next] of [['Char - f7', null], ['Char - f7', 'Char - f8']]) {
        await openPanel(page, { tools: false });
        const line = page.locator('.pm-quickbar-vrow', { has: page.locator('.pm-quickbar-name', { hasText: '외출' }) }).first();
        await line.locator('.pm-quickbar-vmore').click();
        await page.waitForTimeout(100);
        await page.locator('.pm-quickbar-vtools .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
        await page.waitForTimeout(250);
        const gone = await active();
        if (next) await openChat(next);
        if (!(await page.locator('#pm-quickbar-panel').count())) await openPanel(page, { tools: false });
        await versionAct(page, 'undo').click();
        await page.waitForTimeout(250);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
        expect(`${label}: a version deleted in ${chat} and brought back in ${next ?? 'it'} is not taken for the chat's choice`,
            opened === '외출' && gone === null && await active() === '외출' && await kept() === null, { opened, gone, now: await active(), kept: await kept() });
    }

    /* Nor does a choice in use deleted in the manager and brought back, which moves the pick on the way. */
    await openChat('Char - f7');
    await openManager(page);
    const gone = page.locator('.pm-manager-variantrow', { hasText: '둘' }).last();
    if (!(await gone.count())) await page.locator('.pm-manager-section', { hasText: '성격' }).locator('.pm-manager-rowname').first().click();
    await gone.locator('.pm-manager-more').click();
    await page.waitForTimeout(100);
    await gone.locator('.pm-manager-btn', { hasText: /^삭제$/ }).click();
    await page.waitForTimeout(250);
    const moved = { picks: (await record()).activePicks, kept: await kept() };
    await page.locator('.pm-manager-undo .pm-manager-btn', { hasText: '삭제 취소' }).click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    expect(`${label}: a choice in use deleted and brought back is not taken for the chat's choice`,
        moved.picks.s2 === 'b1' && moved.kept === null && (await record()).activePicks.s2 === 'b2' && await kept() === null, { moved, now: (await record()).activePicks, kept: await kept() });

    /* A choice changed with the setting off is the chat's once the setting is on, also with a delete taken back
       in between. */
    const remember = on => page.evaluate(async value => { (await import('/ext/modules/state.js')).writeSetting('chatRemember', value); }, on);
    await openChat('Char - f11');
    await remember(false);
    await pick('s2', 'b1');
    const unkept = await kept();
    await openPanel(page, { tools: false });
    const ownRow = page.locator('.pm-quickbar-vrow', { has: page.locator('.pm-quickbar-name', { hasText: '평소' }) }).first();
    await ownRow.locator('.pm-quickbar-vmore').click();
    await page.waitForTimeout(100);
    await page.locator('.pm-quickbar-vtools .pm-quickbar-btn', { hasText: /^삭제$/ }).click();
    await page.waitForTimeout(250);
    await versionAct(page, 'undo').click();
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await remember(true);
    await change("p.versions[0].tags = ['t'];");
    expect(`${label}: a choice changed with the setting off is kept from the first save with it on`,
        unkept === null && (await kept())?.picks.s2 === 'b1', { unkept, kept: await kept() });

    /* A chat renamed is no new opening. SillyTavern loads it again without what was put in its data in the
       second before; with nothing kept in chats, its number tells it, event or not. */
    await openChat('Char - f9');
    await command('pm-version', {}, '평소');
    await openChat('Char - f10', 0);
    await page.evaluate(() => window.__emit('CHAT_RENAMED', { oldFileName: 'Char - f9.jsonl', newFileName: 'Char - f10.jsonl' }));
    await page.waitForTimeout(500);
    expect(`${label}: a version put on just before the chat is renamed stays and is the chat's`,
        await active() === '평소' && (await kept())?.versionId === 'v1', { active: await active(), kept: await kept() });
    await remember(false);
    await page.evaluate(() => { for (const [id, integrity] of [['g1', 'one'], ['g2', 'one'], ['g3', 'two']]) window.__chatStore[`Char - ${id}`] = { integrity }; });
    await openChat('Char - g1');
    await command('pm-version', {}, '평소');
    await openChat('Char - g2');
    const renamedTo = await active();
    await openChat('Char - g3');
    expect(`${label}: a chat renamed keeps the version put on by hand, another chat gets its link`, renamedTo === '평소' && await active() === '외출', { renamedTo, next: await active() });
    await remember(true);
    await openChat('Char - f1');

    /* A branch made before SillyTavern gave branches their own number shares its parent's. */
    await page.evaluate(() => { window.__chatMetadata.integrity = 'same'; });
    await openChat('Char - f1 - Branch');
    await page.evaluate(() => { Object.assign(window.__chatMetadata, { integrity: 'same', main_chat: 'Char - f1' }); return window.__openChat(window.__chatId); });
    await page.waitForTimeout(400);
    await command('pm-version', {}, '외출');
    await openChat('Char - f1');
    expect(`${label}: a branch with its parent's number is another chat`, await active() === '평소', await active());

    expect(`${label}: 0.6.0 chat scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.0: what this extension writes shows on SillyTavern's own persona screen, and what SillyTavern
   changes there is known here; with the screen fixes that need the whole page. */
// Its personas.js as far as the extension asks it: the persona in use and the redraw of its controls.
const PERSONAS_MODULE = `
export let user_avatar = '1700000000000-alice.png';
window.__inUse = avatar => { user_avatar = avatar; };
export function setPersonaDescription() {
    const pu = window.SillyTavern.getContext().powerUserSettings;
    document.getElementById('persona_description').value = pu.persona_description;
    document.getElementById('persona_description_position').value = String(pu.persona_description_position);
}`;
async function release060Sync(width, label) {
    const { browser, page, errors, record, change } = await chatFixture(width, target => target.route('**/personas.js',
        route => route.fulfill({ contentType: 'text/javascript', body: PERSONAS_MODULE })));
    const [BOB, CAROL] = ['1700000000001-bob.png', '1700000000002-carol.png'];
    const btn = text => page.locator('.pm-manager-host button', { hasText: new RegExp(`^${text}$`) }).first();
    const press = async (text, wait = 250) => { await btn(text).click(); await page.waitForTimeout(wait); };
    const nameNow = () => page.evaluate(() => window.SillyTavern.getContext().name1);
    await page.evaluate(() => {
        for (const tile of document.querySelectorAll('#user_avatar_block .avatar-container')) {
            const pu = window.SillyTavern.getContext().powerUserSettings;
            tile.insertAdjacentHTML('beforeend', '<span class="ch_name"></span><div class="ch_description"></div>');
            tile.querySelector('.ch_name').textContent = pu.personas[tile.dataset.avatarId];
        }
        const c = window.SillyTavern.getContext();
        window.__events = [];
        for (const type of ['PERSONA_UPDATED', 'PERSONA_RENAMED']) c.eventSource.on(c.event_types[type], detail => { window.__events.push([type, detail]); });
    });
    const tile = avatar => page.evaluate(id => {
        const node = document.querySelector(`#user_avatar_block .avatar-container[data-avatar-id="${id}"]`);
        return { name: node.querySelector('.ch_name').textContent, text: node.querySelector('.ch_description').textContent };
    }, avatar);
    const events = () => page.evaluate(() => window.__events.splice(0));

    /* A description and a placement written here. */
    await change("p.variants.s1[1].text = '은색 머리';");
    expect(`${label}: SillyTavern's persona list shows the description just written`, (await tile(ALICE)).text.includes('은색 머리'), await tile(ALICE));
    await openPanel(page, { tools: false });
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(300);
    await press('설정');
    await page.locator('.pm-manager-rowname', { hasText: '프롬프트 배치' }).first().click();
    await page.waitForTimeout(200);
    await events();
    await page.locator('select[aria-label="설명문 위치"]').selectOption('4');
    await page.waitForTimeout(200);
    const placed = { shown: await page.locator('#persona_description_position').inputValue(), events: await events() };
    expect(`${label}: a placement changed in the manager shows on SillyTavern's screen and is announced`,
        placed.shown === '4' && placed.events.some(([type, detail]) => type === 'PERSONA_UPDATED' && detail === ALICE), placed);

    /* A name written to the list only. */
    await page.evaluate(async bob => { (await import('/ext/modules/quickbar.js')).applyPersonaName(bob, 'Bobby', { toChat: false }); }, BOB);
    await page.waitForTimeout(300);
    const renamed = { tile: (await tile(BOB)).name, events: (await events()).filter(([type]) => type === 'PERSONA_RENAMED').map(([, detail]) => detail) };
    expect(`${label}: a list-only rename shows in SillyTavern's list and is announced`,
        renamed.tile === 'Bobby' && JSON.stringify(renamed.events) === JSON.stringify([{ avatarId: BOB, oldName: 'Bob', newName: 'Bobby' }]), renamed);

    /* A picture changed on SillyTavern's screen. */
    await page.evaluate(alice => {
        window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].avatarWritten = 'Walk';
        document.body.insertAdjacentHTML('beforeend', `<form hidden><input type="file" id="avatar_upload_file"><input type="hidden" id="avatar_upload_overwrite" value="${alice}"></form>`);
    }, ALICE);
    await page.locator('#avatar_upload_file').setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: PICTURE });
    expect(`${label}: a picture changed by SillyTavern is not taken for the version's own any more`, (await record()).avatarWritten === null, (await record()).avatarWritten);

    /* The joined view of an item without a title of its own, below one emptied there. */
    await change("p.sections[1].untitled = true; p.activeVersionId = null;");
    await press('전문 편집');
    await press('전문');
    const raw = page.locator('.pm-full-raw-text');
    await raw.fill((await raw.inputValue()).replace('은색 머리\n', ''));
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(300);
    await raw.press('Control+End');
    await raw.pressSequentially(' 추가');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(300);
    const divided = await record();
    expect(`${label}: an item emptied in the joined view leaves the next save working`,
        divided.variants.s1[1].text === '' && divided.variants.s2[0].text === '조용함 추가', divided.variants);
    await press('목록으로');

    /* A name for the chat's language, given while the chat is open, then for the persona switched to. */
    await change("p.sections[1].untitled = false;");
    await page.evaluate(async bob => {
        const state = await import('/ext/modules/state.js');
        state.writeSetting('autoLocalName', true);
        const p = state.adoptFor(bob);
        p.names = { en: 'Bobby', ko: '보브' };
        const id = Object.values(p.variants)[0][0].id;
        p.history[id] = [{ at: 1, text: '지난 본문' }];
        window.__popupAnswers.push('앨리스');
    }, BOB);
    await page.locator('.pm-manager-rowname', { hasText: '언어별 이름' }).click();
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__generating = true; });
    await page.locator('.pm-manager-nameedit', { hasText: '한국어' }).click();
    await page.waitForTimeout(2100);
    const during = await nameNow();
    await page.evaluate(() => { window.__generating = false; });
    await page.waitForTimeout(2000);
    expect(`${label}: a name given for the chat's language is put on without a new message, though not in the middle of a reply`,
        during === 'Alice' && await nameNow() === '앨리스', { during, now: await nameNow() });

    /* The persona on screen deleted with another one that SillyTavern refuses. */
    await page.locator('.pm-manager-tab', { hasText: '이력' }).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-host button', { hasText: '앨리스' }).first().click();
    await page.waitForTimeout(200);
    await press('여러 개 삭제');
    const boxes = page.locator('.pm-manager-picker [role=checkbox]');
    await boxes.filter({ hasText: '앨리스' }).click();
    await boxes.filter({ hasText: 'Carol' }).click();
    await page.evaluate(carol => {
        window.__deleteFail = carol;
        const select = window.__selectAvatar;
        window.__selectAvatar = id => { window.__inUse(id); select(id); };
    }, CAROL);
    await press('페르소나 삭제', 1800);
    const left = await boxes.evaluateAll(nodes => nodes.map(node => [node.textContent.includes('Carol'), node.getAttribute('aria-checked')]));
    expect(`${label}: a persona whose delete failed stays picked though the one on screen is gone`, left.some(([carol, on]) => carol && on === 'true'), left);
    await page.locator('.pm-manager-host button', { hasText: /Bobby|보브/ }).first().click();
    await page.waitForTimeout(200);
    const history = await page.evaluate(() => [...document.querySelectorAll('.pm-manager-tabbody select')].map(select => select.selectedOptions[0]?.textContent));
    expect(`${label}: the history tab opens on a choice of the persona landed on`, /\(1\)/.test(history[0] ?? ''), history);
    await page.waitForTimeout(1200);
    expect(`${label}: the persona taking over in an open chat gets its name for the chat's language`, await nameNow() === '보브', await nameNow());

    expect(`${label}: 0.6.0 sync scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.0: screens that stopped drawing, lost their place or ran off the edge. */
async function release060Screens(width, label) {
    const { browser, page, errors } = await chatFixture(width);
    const pressed = text => page.locator('.pm-manager-host button', { hasText: new RegExp(`^${text}$`) }).first();
    const tabOn = () => page.evaluate(() => document.querySelector('.pm-manager-tab-active')?.textContent);
    const openTab = async name => { await page.locator('.pm-manager-tab', { hasText: name }).click(); await page.waitForTimeout(350); };
    await page.evaluate(() => {
        const key = 'persona_1700000000000-alice';
        window.__spriteFiles[key] = Array.from({ length: 40 }, (_, i) => `pic${String(i).padStart(2, '0')}.png`);
        // The folder without the file once its delete is asked, and a listing as slow as a phone's server.
        const plain = window.fetch;
        window.fetch = async (url, options) => {
            if (String(url).startsWith('/api/sprites/delete')) {
                const gone = JSON.parse(options.body).spriteName;
                window.__spriteFiles[key] = window.__spriteFiles[key].filter(file => file !== `${gone}.png`);
            }
            if (window.__slowListing && String(url).startsWith('/api/sprites/get')) await new Promise(resolve => setTimeout(resolve, 150));
            return plain(url, options);
        };
    });

    /* A field left by a press that kept the focus in it: the item's drag handle put back where it was. */
    await openPanel(page, { tools: false });
    await page.locator('.pm-quickbar-manage').click();
    await page.waitForTimeout(300);
    await page.locator('[data-pm-section]').first().locator('button', { hasText: /^편집$/ }).click();
    await page.waitForTimeout(250);
    await page.locator('.pm-manager-editor-text').click();
    await page.waitForTimeout(100);
    await page.keyboard.type('글');
    await page.waitForTimeout(150);
    const handle = await page.locator('.pm-draghandle').first().boundingBox();
    const at = [handle.x + handle.width / 2, handle.y + handle.height / 2];
    await page.mouse.move(...at);
    await page.mouse.down();
    await page.mouse.move(at[0], at[1] + 6, { steps: 3 });
    await page.waitForTimeout(60);
    await page.mouse.up();
    await page.waitForTimeout(500);
    await openTab('버전');
    const versions = await tabOn();
    await openTab('에셋');
    expect(`${label}: a control pressed while a field keeps the focus does not stop the screen from drawing`,
        versions === '버전' && await tabOn() === '에셋', { versions, now: await tabOn() });

    /* A file deleted far down the list. */
    await page.evaluate(() => { window.__slowListing = true; const box = document.querySelector('.pm-manager-panel .pm-scroll'); box.scrollTop = box.scrollHeight; });
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-assetrow').nth(-3).locator('.pm-manager-rowname').click();
    await page.waitForTimeout(250);
    const scroll = () => page.evaluate(() => Math.round(document.querySelector('.pm-manager-panel .pm-scroll').scrollTop));
    const before = await scroll();
    const files = () => page.evaluate(() => window.__spriteFiles['persona_1700000000000-alice'].length);
    const names = () => page.locator('.pm-manager-assetrow').allInnerTexts();
    const gone = (await names()).at(-3).match(/pic\d+/)[0];
    await page.evaluate(() => window.__popupAnswers.push(true));
    await page.locator('.pm-manager-rowopen .pm-manager-btn', { hasText: '삭제' }).click();
    await page.waitForTimeout(900);
    const after = { before, scroll: await scroll(), files: await files(), shown: (await names()).some(text => text.includes(gone)) };
    expect(`${label}: the file list keeps its place after a delete`, after.files === 39 && !after.shown && before > 300 && after.scroll > before - 150, after);

    /* 채팅마다 하나, with the chat's picture no longer among the chosen ones. */
    await page.evaluate(() => { window.__chatMetadata['persona-manager'] = { avatarCycle: { '1700000000000-alice.png': 'pic01' } }; });
    await page.evaluate(() => window.__popupAnswers.push(['pic02']));
    await page.locator('.pm-manager-assetsel select').selectOption('chat');
    await page.waitForTimeout(400);
    const chosen = await page.evaluate(() => {
        const box = document.querySelector('.pm-manager-assetsel select').closest('.pm-manager-assetsel');
        return { stale: box.textContent.includes('현재 채팅의 이미지: pic01'), off: [...box.querySelectorAll('.pm-manager-btn')].find(node => node.textContent.includes('교체'))?.getAttribute('aria-disabled') };
    });
    expect(`${label}: a chat picture unticked since is not shown as the chat's`, !chosen.stale && chosen.off !== 'true', chosen);

    /* The new-group row in the narrowest panel a phone gives. */
    await openTab('그룹');
    await page.setViewportSize({ width: 320, height: 740 });
    await page.waitForTimeout(300);
    const row = await page.evaluate(() => {
        const box = document.querySelector('.pm-manager-panel .pm-quickbar-newlabel');
        return { button: Math.round(box.querySelector('button').getBoundingClientRect().right), panel: Math.round(box.closest('.pm-panel').getBoundingClientRect().right) };
    });
    expect(`${label}: the new group's button stays inside a 320px panel`, row.button <= row.panel, row);
    await pressed('닫기').click().catch(() => {});

    expect(`${label}: 0.6.0 screen scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.1: the persona list folds to the ones used last, its pages are turned from the bottom edge, a search
   looks past the names, and a switch, a delete, a key or a second click ends where it should. */
async function release061(width, label) {
    const { browser, page, errors, record, active } = await chatFixture(width);
    const inPanel = (selector, options) => page.locator(`#pm-quickbar-panel ${selector}`, options);
    const inUse = () => page.evaluate(() => window.SillyTavern.getContext().name1);
    const setting = key => page.evaluate(name => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings[name], key);
    const closePanel = async () => { if (await inPanel('').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); } };
    const shot = name => page.screenshot({ path: path.join(OUT, `${label}-061-${name}.png`) });
    // 45 more, those with a low number used last.
    await page.evaluate(async () => {
        const state = await import('/ext/modules/state.js');
        const pu = window.SillyTavern.getContext().powerUserSettings;
        const root = state.getRoot();
        for (let i = 1; i <= 45; i++) {
            const key = `18${String(i).padStart(11, '0')}-extra.png`;
            pu.personas[key] = `엑스트라 ${String(i).padStart(2, '0')}`;
            pu.persona_descriptions[key] = { description: i === 33 ? '은빛 갑옷을 입은 왕국의 기사' : `설명 ${i}`, lorebook: '', title: '' };
            if (i <= 14) root.lastUsed[key] = 1_800_000_000_000 - i * 1000;
        }
        state.refresh();
        document.dispatchEvent(new CustomEvent('pm:changed'));
    });

    /* Pages */
    await openPanel(page, { tools: false });
    const pager = async () => ({
        words: await inPanel('.pm-pager .pm-quickbar-btn').allInnerTexts(), count: await inPanel('.pm-pager-count').innerText(),
        rows: await inPanel('[data-pm-roster-list] [data-pm-avatar]').count(),
    });
    const place = () => page.evaluate(() => {
        const panel = document.getElementById('pm-quickbar-panel');
        const box = selector => panel.querySelector(selector)?.getBoundingClientRect();
        const first = box('[data-pm-roster-list] [data-pm-avatar]');
        return {
            first: Math.round(first.top), under: Math.round(box('.pm-quickbar-rostertop').bottom), view: Math.round(box('.pm-scroll').top),
            pager: Math.round(box('.pm-pager').bottom), foot: Math.round(box('.pm-quickbar-footer').top),
        };
    });
    const firstPage = await pager();
    expect(`${label}: the pager has both ends`,
        JSON.stringify(firstPage.words) === '["처음","이전","다음","마지막"]' && firstPage.count === '1/3' && firstPage.rows === 20, firstPage);
    await inPanel('.pm-scroll').evaluate(node => { node.scrollTop = 420; });
    await page.waitForTimeout(80);
    const stuck = await place();
    await shot('pager');
    expect(`${label}: the pager stays at the bottom edge while its list goes on`, Math.abs(stuck.pager - stuck.foot) <= 2, stuck);
    await inPanel('.pm-pager .pm-quickbar-btn', { hasText: '마지막' }).last().click();
    await page.waitForTimeout(200);
    // The last row, clear of the page row pinned under it.
    const lastRow = () => page.evaluate(() => { const rows = document.querySelectorAll('[data-pm-roster-list] [data-pm-avatar]'); const pages = document.querySelector('#pm-quickbar-panel .pm-pager').getBoundingClientRect(); const r = rows[rows.length - 1].getBoundingClientRect(); return { bottom: Math.round(r.bottom), pages: Math.round(pages.top), top: Math.round(r.top) }; });
    const last = { ...(await pager()), ...(await lastRow()) };
    expect(`${label}: 마지막 goes to the last page and brings its last row into view`,
        last.count === '3/3' && last.rows === 8 && last.bottom <= last.pages + 1 && last.top > 0, last);
    await inPanel('.pm-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
    await inPanel('.pm-pager .pm-quickbar-btn').first().click();
    await page.waitForTimeout(200);
    const again = { ...(await pager()), ...(await place()) };
    expect(`${label}: 처음 goes back to the first page, from its first row`, again.count === '1/3' && again.first >= again.under - 1, again);
    // From the pages they lead to as well.
    const pagerButton = word => inPanel('.pm-pager .pm-quickbar-btn', { hasText: word }).last();
    await pagerButton('마지막').click();
    await page.waitForTimeout(150);
    await inPanel('.pm-scroll').evaluate(node => { node.scrollTop -= 200; });
    await pagerButton('마지막').click();
    await page.waitForTimeout(150);
    const lastAgain = await lastRow();
    expect(`${label}: on the last page 마지막 brings its last row back`, (await pager()).count === '3/3' && lastAgain.bottom <= lastAgain.pages + 1 && lastAgain.top > 0, lastAgain);
    await pagerButton('처음').click();
    await page.waitForTimeout(150);
    await inPanel('.pm-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
    await page.waitForTimeout(80);
    await pagerButton('처음').click();
    await page.waitForTimeout(150);
    const ends = { ...(await pager()), ...(await place()) };
    expect(`${label}: on the first page 처음 brings its first row back`, ends.count === '1/3' && ends.first >= ends.under - 1 && ends.first < ends.under + 60, ends);

    /* The heading over the scrolled list leads back up, and folds the list from its own place */
    await inPanel('.pm-scroll').evaluate(node => { node.scrollTop = 600; });
    await page.waitForTimeout(120);
    const upMark = await foldOf(page, '페르소나').locator('.pm-quickbar-toolfoldmark').innerText();
    await shot('heading-up');
    // At its place on the screen: a locator's click scrolls a pinned heading to where it belongs first.
    const pinned = await foldOf(page, '페르소나').boundingBox();
    await page.mouse.click(pinned.x + 20, pinned.y + pinned.height / 2);
    await page.waitForTimeout(150);
    const wentUp = { top: await inPanel('.pm-scroll').evaluate(node => node.scrollTop), list: await inPanel('[data-pm-roster-list]').count(), mark: await foldOf(page, '페르소나').locator('.pm-quickbar-toolfoldmark').innerText() };
    expect(`${label}: the list's heading at the top of the panel leads back up and leaves the list open`, upMark === '↑' && wentUp.top === 0 && wentUp.list === 1 && wentUp.mark === '−', { upMark, wentUp });

    /* The personas used last on one line, right under the one in use, whatever the list below does */
    const usedLast = async () => ({
        list: await inPanel('[data-pm-roster-list]').count(), chips: await inPanel('.pm-quickbar-recent .pm-quickbar-chip').count(),
        under: await page.evaluate(() => { const line = document.querySelector('.pm-quickbar-recent').closest('.pm-quickbar-group'); return line.previousElementSibling?.classList.contains('pm-mass') ?? false; }),
    });
    const openLine = await usedLast();
    await inPanel('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).click();
    await page.waitForTimeout(150);
    const searching = await usedLast();
    await inPanel('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).click();
    await page.waitForTimeout(150);
    expect(`${label}: the personas used last stand right under the one in use, over the open list and a search`,
        openLine.list === 1 && openLine.chips === 12 && openLine.under && searching.chips === 12, { openLine, searching });
    await foldOf(page, '페르소나').click();
    await page.waitForTimeout(200);
    const folded = async () => ({
        list: await inPanel('[data-pm-roster-list]').count(), chips: await inPanel('.pm-quickbar-recent .pm-quickbar-chip').allInnerTexts(),
        summary: await foldOf(page, '페르소나').locator('.pm-quickbar-foldsummary').allInnerTexts(), expanded: await foldOf(page, '페르소나').getAttribute('aria-expanded'),
    });
    const shut = await folded();
    await shot('folded');
    expect(`${label}: folded, the list is its heading alone, under the line of the twelve used last without the one in use`,
        shut.list === 0 && shut.chips.length === 12 && shut.chips[0] === '엑스트라 01' && shut.chips[11] === '엑스트라 12' && shut.summary[0] === '48개' && shut.expanded === 'false', shut);
    await closePanel();
    await openPanel(page, { tools: false });
    expect(`${label}: the fold is kept`, (await folded()).list === 0 && await setting('quickRosterOpen') === false);
    await inPanel('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).first().click();
    await page.waitForTimeout(200);
    expect(`${label}: 검색 opens the list for that panel only`, (await folded()).list === 1 && await setting('quickRosterOpen') === false);
    await closePanel();
    await openPanel(page, { tools: false });
    await inPanel('.pm-quickbar-recent .pm-quickbar-chip', { hasText: '엑스트라 02' }).click();
    await page.waitForTimeout(400);
    expect(`${label}: a tap on the line switches`, await inUse() === '엑스트라 02' && await inPanel('').count() === 0, await inUse());

    /* Kept open: the next one moves under the pointer, and a double click puts on the one clicked. */
    await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('quickCloseOnSwitch', false));
    await openPanel(page, { tools: false });
    const chip = await inPanel('.pm-quickbar-recent .pm-quickbar-chip', { hasText: '엑스트라 01' }).boundingBox();
    await page.mouse.dblclick(chip.x + 40, chip.y + chip.height / 2, { delay: 15 });
    await page.waitForTimeout(500);
    const doubled = await inUse();
    await inPanel('.pm-quickbar-recent').evaluate(node => { node.scrollLeft = 200; });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(150);
    const kept = await inPanel('.pm-quickbar-recent').evaluate(node => Math.round(node.scrollLeft));
    expect(`${label}: the line of those used last takes a double click once and keeps its place over a redraw`, doubled === '엑스트라 01' && kept === 200, { doubled, kept });
    await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('quickCloseOnSwitch', true));
    await closePanel();

    /* A switch SillyTavern has made and not told of yet: the panel opens on the persona in use. */
    await page.evaluate(alice => window.__selectAvatar(alice), ALICE);
    await openPanel(page, { tools: false });
    expect(`${label}: a panel opened before the switch is told of names the persona in use`, (await inPanel('.pm-quickbar-who').innerText()) === 'Alice', await inPanel('.pm-quickbar-current').innerText());

    /* What a search looks in */
    await ensureOpen(page, '페르소나');
    await page.waitForTimeout(150);
    await page.evaluate(async bob => {
        const state = await import('/ext/modules/state.js');
        const p = state.adoptFor(bob);
        p.names = { ko: '로완' };
        p.versions = [{ id: 'ball', name: '무도회', picks: { ...p.activePicks }, tags: [], assetSelection: null, avatarAsset: null }];
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, '1700000000001-bob.png');
    await inPanel('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).first().click();
    await page.waitForTimeout(150);
    const field = inPanel('.pm-search-input');
    const hits = {};
    for (const query of ['로완', '무도회', '은빛', '엑스트라 07']) {
        await field.fill(query);
        // The list as it was goes first.
        await page.evaluate(() => { document.querySelector('[data-pm-roster-list]').firstElementChild.dataset.seen = '1'; });
        await page.waitForFunction(() => !document.querySelector('[data-pm-roster-list] > [data-seen]'), null, { timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(60);
        hits[query] = await inPanel('[data-pm-roster-list] .pm-quickbar-row[data-pm-avatar]').allInnerTexts();
    }
    await field.fill('은빛');
    await page.waitForTimeout(150);
    await shot('search');
    expect(`${label}: a persona is found by another name, a version and its description, each said on the row`,
        hits['로완'].length === 1 && /Bob/.test(hits['로완'][0]) && /로완/.test(hits['로완'][0])
        && hits['무도회'].length === 1 && /무도회/.test(hits['무도회'][0])
        && hits['은빛'].length === 1 && /엑스트라 33/.test(hits['은빛'][0]) && /은빛 갑옷/.test(hits['은빛'][0]) && hits['엑스트라 07'][0].startsWith('엑스트라 07'), hits);

    /* Enter leaves the field, not the panel: no key goes on to SillyTavern's hotkeys. */
    await field.press('Enter');
    await page.evaluate(() => { window.__documentKeys.length = 0; });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+Enter');
    expect(`${label}: after Enter in the search the keys stay with the panel`, (await page.evaluate(() => window.__documentKeys.length)) === 0
        && await page.evaluate(() => !!document.activeElement.closest('.pm-quickbar-host')), await page.evaluate(() => window.__documentKeys));
    await closePanel();

    /* The locks in the list, and the way back to the one locked */
    await page.evaluate(async bob => {
        window.SillyTavern.getContext().powerUserSettings.persona_descriptions[bob].connections = [{ type: 'character', id: 'char.png' }];
        await window.__emit('PERSONA_LOCK_CHANGED', { type: 'character' });
    }, '1700000000001-bob.png');
    await openPanel(page, { tools: false });
    // Hangul names come first, so these are on the last page.
    await inPanel('.pm-pager .pm-quickbar-btn', { hasText: '마지막' }).click();
    await page.waitForTimeout(200);
    const marks = await inPanel('[data-pm-roster-list] .pm-quickbar-row:has(.pm-quickbar-lockmark)').allInnerTexts();
    await inPanel('.pm-quickbar-lockback .pm-quickbar-btn').click();
    await page.waitForTimeout(400);
    expect(`${label}: the list marks the locked personas, and [지금 전환] puts the character's on`,
        marks.some(text => /Bob/.test(text) && /캐릭터 고정/.test(text)) && marks.some(text => /Alice/.test(text) && /기본 페르소나/.test(text)) && await inUse() === 'Bob', { marks, now: await inUse() });
    await page.evaluate(async alice => { window.__selectAvatar(alice); await window.__emit('PERSONA_CHANGED', alice); }, ALICE);

    /* A changed combination, saved as a version of its own from the version heading's line */
    await openPanel(page, { tools: false });
    const pickAt = () => inPanel('select[data-pm-pick-section="s2"]').evaluate(node => Math.round(node.getBoundingClientRect().top));
    const pickBefore = await pickAt();
    await inPanel('select[data-pm-pick-section="s2"]').selectOption('b2');
    await page.waitForTimeout(300);
    const pickAfter = await pickAt();
    const line = await inPanel('[data-pm-act]').allInnerTexts();
    await shot('saveline');
    await page.evaluate(() => window.__popupAnswers.push('새로 고른 판'));
    await versionAct(page, 'new').click();
    await page.waitForTimeout(400);
    const made = await record();
    expect(`${label}: a changed choice moves nothing under the finger; [새 버전] beside [덮어쓰기] keeps the combination as a version of its own`,
        pickBefore === pickAfter && JSON.stringify(line) === '["덮어쓰기","새 버전"]' && await active() === '새로 고른 판' && made.versions.at(-1).picks.s2 === 'b2' && made.versions.length === 4,
        { pickBefore, pickAfter, line, active: await active() });

    /* A list of choices opened by a press is not shut by a redraw. */
    const select = inPanel('select[data-pm-pick-section="s1"]');
    await select.click();
    const opened = await page.evaluate(() => !!document.querySelector('#pm-quickbar-panel select:open'));
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(300);
    const stays = await page.evaluate(() => !!document.querySelector('#pm-quickbar-panel select:open'));
    expect(`${label}: an open list of choices stays through a redraw`, !opened || stays, { opened, stays });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    if (!(await inPanel('').count())) await openPanel(page, { tools: false });

    /* The second click of a double click, on the row that closes the panel */
    await page.evaluate(() => { window.__pageClicks = 0; window.addEventListener('click', e => { if (!e.target.closest?.('[id^="pm-"], [class*="pm-"]')) window.__pageClicks += 1; }); });
    const third = inPanel('[data-pm-roster-list] .pm-quickbar-row', { hasText: '엑스트라 03' }).first();
    await third.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const row = await third.boundingBox();
    await page.mouse.dblclick(row.x + 120, row.y + row.height / 2, { delay: 20 });
    await page.waitForTimeout(400);
    expect(`${label}: the second click of a double click does not reach the page under the closed panel`,
        await inUse() === '엑스트라 03' && await page.evaluate(() => window.__pageClicks) === 0, { now: await inUse(), clicks: await page.evaluate(() => window.__pageClicks) });

    /* SillyTavern puts the persona locked to the character on after every delete: the one in use comes back. */
    await page.evaluate(async locked => {
        const names = window.SillyTavern.getContext().powerUserSettings.personas;
        // The stand-in's /persona-set moves the name only; here SillyTavern's own list has to know too.
        const used = Object.keys(names).find(key => names[key] === '엑스트라 03');
        window.__selectAvatar(used);
        await window.__emit('PERSONA_CHANGED', used);
        window.__deleteReselects = locked;
        const { deletePersonas } = await import('/ext/modules/quickbar.js');
        window.__popupAnswers.push(true);
        await deletePersonas([Object.keys(window.SillyTavern.getContext().powerUserSettings.personas).find(key => window.SillyTavern.getContext().powerUserSettings.personas[key] === '엑스트라 40')]);
        window.__deleteReselects = null;
    }, '1700000000001-bob.png');
    await page.waitForTimeout(400);
    expect(`${label}: a delete of an unused persona leaves the one in use on`, await inUse() === '엑스트라 03', await inUse());

    /* The keyboard up for the search on a phone: its results come up with it. There is no keyboard here, so the visible
       height is set by hand. */
    if (width < 600) {
        await closePanel();
        await openPanel(page, { tools: false });
        if (!(await inPanel('.pm-search-input').count())) await inPanel('.pm-quickbar-headtools .pm-quickbar-btn', { hasText: '검색' }).first().click();
        await page.waitForTimeout(200);
        const typing = await page.evaluate(async () => {
            const { matchMedia } = window;
            window.matchMedia = query => (query === '(pointer: coarse)' ? { matches: true } : matchMedia.call(window, query));
            const vv = window.visualViewport;
            const full = vv.height;
            const panel = document.getElementById('pm-quickbar-panel');
            const input = panel.querySelector('.pm-search-input');
            input.focus();
            input.value = '엑스트라';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            Object.defineProperty(vv, 'height', { configurable: true, get: () => Math.round(full * 0.55) });
            vv.dispatchEvent(new Event('resize'));
            await new Promise(resolve => setTimeout(resolve, 400));
            const view = panel.querySelector('.pm-scroll').getBoundingClientRect();
            const inView = row => { const box = row.getBoundingClientRect(); return box.top >= view.top - 1 && box.bottom <= view.bottom + 1; };
            const seen = { head: Math.round(panel.querySelector('.pm-quickbar-rostertop').getBoundingClientRect().top - view.top), rows: [...panel.querySelectorAll('[data-pm-roster-list] [data-pm-avatar]')].filter(inView).length };
            delete vv.height;
            window.matchMedia = matchMedia;
            vv.dispatchEvent(new Event('resize'));
            await new Promise(resolve => setTimeout(resolve, 200));
            return seen;
        });
        expect(`${label}: with the keyboard up the results of a search come up with it`, Math.abs(typing.head) <= 1 && typing.rows >= 5, typing);
        await closePanel();
    }

    expect(`${label}: 0.6.1 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.1: the manager's screens open again where they were left, the active tab leads to both ends, and what
   was easy to lose is asked about, counted or can be taken back. */
async function release061Manager(width, label) {
    const { browser, page, errors, record, change } = await chatFixture(width);
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    const pmButton = text => inManager('.pm-manager-btn', { hasText: text }).first();
    const tab = async name => { await inManager('.pm-manager-tab', { hasText: new RegExp(`^${name}$`) }).click(); await page.waitForTimeout(250); };
    const scrolled = () => inManager('> .pm-scroll').evaluate(node => ({ top: Math.round(node.scrollTop), end: Math.round(node.scrollHeight - node.clientHeight) }));
    const said = () => page.evaluate(() => window.__toasts.map(toast => toast.join(': ')));
    const shot = name => page.screenshot({ path: path.join(OUT, `${label}-061-${name}.png`) });
    await change(`
        p.versions.push(...Array.from({ length: 30 }, (_, i) => ({ id: 'x' + i, name: '판 ' + (i + 1), picks: { s1: 'a1', s2: 'b1' }, tags: [], assetSelection: null, avatarAsset: null })));
        p.history = { b1: [{ at: 5, text: '예전 성격' }] };`);

    /* The active tab tapped again */
    await openManager(page, '버전');
    const tabOf = () => inManager('.pm-manager-tab-active').evaluate(node => ({ word: node.textContent, arrow: node.dataset.pmEnd ?? null }));
    const atTop = await tabOf();
    await page.waitForTimeout(550);
    // Twice at once: the double tap would lead straight back.
    await inManager('.pm-manager-tab-active').evaluate(node => { node.click(); node.click(); });
    await page.waitForTimeout(150);
    const down = { ...(await scrolled()), ...(await tabOf()) };
    await page.waitForTimeout(550);
    await inManager('.pm-manager-tab-active').click();
    await page.waitForTimeout(150);
    const up = { ...(await scrolled()), ...(await tabOf()) };
    expect(`${label}: the active tab leads to the end of its screen and back to the top`,
        atTop.word === '버전' && atTop.arrow === 'down' && down.end > 300 && down.top >= down.end - 1 && down.arrow === 'up' && up.top === 0 && up.arrow === 'down', { atTop, down, up });

    /* Keys, with the focus where the screen puts it */
    await page.evaluate(() => document.getElementById('pm-manager-host').focus());
    await page.keyboard.press('End');
    const byEnd = await scrolled();
    await page.keyboard.press('Home');
    const byHome = await scrolled();
    expect(`${label}: End and Home reach both ends without a click first`, byEnd.top >= byEnd.end - 1 && byHome.top === 0, { byEnd, byHome });

    /* The pages of the version list */
    const words = await inManager('.pm-pager .pm-quickbar-btn').allInnerTexts();
    expect(`${label}: two pages have both ends too`, JSON.stringify(words) === '["처음","이전","다음","마지막"]', words);
    // What the keyboard reaches stops above the pinned page row.
    const under = await page.evaluate(() => {
        const pager = () => document.querySelector('#pm-manager-panel .pm-pager').getBoundingClientRect().top;
        const buttons = [...document.querySelectorAll('#pm-manager-panel .pm-manager-version .pm-manager-btn')];
        return { of: buttons.length, hidden: buttons.filter(node => { node.focus(); return node.getBoundingClientRect().bottom > pager() + 1; }).length };
    });
    expect(`${label}: no row with the focus lies under the page row`, under.of > 20 && under.hidden === 0, under);
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 0; });

    /* Closed and opened again */
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 260; });
    await page.waitForTimeout(80);
    const left = await scrolled();
    await inManager('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    // Straight onto the tab, by its cell in the panel's bottom row.
    const byCell = async name => {
        await openPanel(page, { tools: false });
        await page.locator('.pm-quickbar-footer .pm-quickbar-btn', { hasText: new RegExp(`^${name}$`) }).click();
        await page.waitForTimeout(300);
        return scrolled();
    };
    const back = await byCell('버전');
    expect(`${label}: the manager opens where it was closed`, Math.abs(back.top - left.top) <= 2, { left, back });
    // On its second page the list opens on the first one, from the top.
    await inManager('.pm-pager .pm-quickbar-btn', { hasText: '다음' }).click();
    await page.waitForTimeout(150);
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 200; });
    await inManager('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    const firstAgain = { ...(await byCell('버전')), page: await inManager('.pm-pager-count').innerText() };
    expect(`${label}: closed on a later page, the list opens on the first one from its top`, firstAgain.top === 0 && firstAgain.page.startsWith('1'), firstAgain);

    // Left by its tab and not by the close: the same.
    await inManager('.pm-pager .pm-quickbar-btn', { hasText: '다음' }).click();
    await page.waitForTimeout(150);
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 120; });
    await page.waitForTimeout(80);
    const onSecond = await scrolled();
    await tab('편집');
    await tab('버전');
    const sameVisit = { ...(await scrolled()), page: await inManager('.pm-pager-count').innerText() };
    await tab('편집');
    await inManager('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(250);
    await byCell('편집');
    if (await inManager('.pm-full-text').count()) { await pmButton('목록으로').click(); await page.waitForTimeout(250); }
    await tab('버전');
    const nextVisit = { ...(await scrolled()), page: await inManager('.pm-pager-count').innerText() };
    expect(`${label}: a place in a list is kept for the page it was on`,
        onSecond.top > 60 && sameVisit.top === onSecond.top && sameVisit.page.startsWith('2') && nextVisit.top === 0 && nextVisit.page.startsWith('1'), { onSecond, sameVisit, nextVisit });

    /* A version's row: what it differs in, its marks after the name */
    const rowText = await inManager('.pm-manager-version').first().innerText();
    expect(`${label}: a version's marks stand after its name`, /평소/.test(rowText) && /기본 버전/.test(rowText) && /외모: 하나/.test(rowText), rowText);

    /* 전문 편집: the pinned save counts what is not saved */
    await tab('편집');
    await pmButton('전문 편집').click();
    await page.waitForTimeout(300);
    const save = inManager('[data-pm-full-save]');
    const clean = await save.innerText();
    await inManager('.pm-full-text').first().fill('검은 머리, 안경');
    await page.waitForTimeout(500);
    const dirty = { word: await save.innerText(), filled: await save.evaluate(node => node.classList.contains('pm-manager-primary')) };
    await shot('fulltext');
    // A back gesture Chrome does not let us hold (nothing pressed since the last one): the screen closes by itself, and
    // the question comes once it is shown again, not under it.
    const held = await page.evaluate(async () => {
        const host = document.getElementById('pm-manager-host');
        const order = [];
        host.addEventListener('close', () => order.push('closed'), { capture: true, once: true });
        let last = window.__lastPopup;
        Object.defineProperty(window, '__lastPopup', { configurable: true, get: () => last, set: value => { last = value; order.push('asked'); } });
        window.__popupAnswers.push(false);
        host.dispatchEvent(new Event('cancel', { cancelable: false }));
        host.close();
        await new Promise(resolve => setTimeout(resolve, 300));
        Object.defineProperty(window, '__lastPopup', { configurable: true, writable: true, value: last });
        return { order: order.join(' '), open: host.open, typed: document.querySelector('.pm-full-text')?.value };
    });
    expect(`${label}: a back that cannot be held asks over the screen shown again`, held.order === 'closed asked' && held.open && held.typed === '검은 머리, 안경', held);
    await save.click();
    await page.waitForTimeout(300);
    expect(`${label}: the pinned 전체 저장 counts the bodies not saved`,
        clean === '전체 저장' && dirty.word === '전체 저장 (1)' && dirty.filled && await save.innerText() === '전체 저장' && (await record()).variants.s1[1].text === '검은 머리, 안경', { clean, dirty });
    await pmButton('목록으로').click();
    await page.waitForTimeout(250);

    /* 이력: one select of the choices that have any, the item in each */
    await tab('이력');
    const options = await inManager('.pm-manager-pickrow select').evaluate(node => [...node.options].map(option => option.textContent));
    expect(`${label}: the history select lists the choices with history, each with its item`,
        options.some(text => text === '성격 · 하나 (1)') && options.some(text => /^외모 · 둘 \(1\)$/.test(text)) && !options.some(text => /\(0\)/.test(text)), options);
    await inManager('.pm-manager-pickrow select').selectOption({ label: '성격 · 하나 (1)' });
    await page.waitForTimeout(250);
    if (!(await inManager('.pm-manager-historydetail').count())) { await inManager('.pm-manager-historyrow').first().click(); await page.waitForTimeout(250); }
    await shot('history');
    await page.evaluate(() => window.__popupAnswers.push(true));
    await pmButton('해당 시점으로 되돌리기').click();
    await page.waitForTimeout(300);
    expect(`${label}: the change log names the item and the choice restored`, (await record()).log.at(-1).detail === '성격: 하나', (await record()).log.at(-1));

    /* A picture whose name is in the folder already */
    await tab('에셋');
    await page.waitForTimeout(300);
    const files = [{ name: 'Walk.jpg', mimeType: 'image/jpeg', buffer: PICTURE }, { name: 'Run.png', mimeType: 'image/png', buffer: PICTURE }];
    const upload = async answer => {
        await page.evaluate(value => { window.__uploads = []; window.__popupAnswers.push(value); }, answer);
        await inManager('.pm-manager-upload input[type="file"]').setInputFiles(files);
        await page.waitForTimeout(600);
        return page.evaluate(() => ({ sent: (window.__uploads ?? []).map(file => file.name), asked: window.__lastPopup?.message?.textContent ?? String(window.__lastPopup?.message ?? '') }));
    };
    const refused = await upload(false);
    const agreed = await upload(true);
    expect(`${label}: an upload over a picture of the same name is asked about first`,
        refused.sent.length === 0 && /같은 이름의 그림 교체: Walk/.test(refused.asked) && agreed.sent.length === 2, { refused, agreed });

    /* The candidates of the message avatars are one line, chosen from a list */
    await page.evaluate(() => window.__popupAnswers.push(['페르소나 이미지', 'Walk']));
    await inManager('.pm-manager-assetsel select').selectOption('random');
    await page.waitForTimeout(400);
    const candidates = await inManager('.pm-manager-assetsel .pm-manager-valuerow', { hasText: '후보 이미지' }).innerText();
    await shot('candidates');
    expect(`${label}: the message avatars' candidates take one line`, /2개/.test(candidates) && await inManager('.pm-manager-assetsel input[type="checkbox"]').count() === 0, candidates);

    /* 제목별 분류 can be taken back at once */
    await change(`
        p.sections.unshift({ id: 's0', name: '전문', untitled: true });
        p.variants.s0 = [{ id: 'z1', label: '기본', text: '한 줄 소개\\n\\n## 성격\\n다정함', updatedAt: 1 }];
        p.activePicks.s0 = 'z1';
        for (const version of p.versions) version.picks.s0 = 'z1';`);
    await tab('편집');
    await showFolds(page);
    const before = JSON.stringify((await record()).variants);
    if (!(await pmButton('제목별 분류').count())) { await tapFold(page, '항목 정리'); await page.waitForTimeout(200); }
    await page.evaluate(() => window.__popupAnswers.push(true));
    await pmButton('제목별 분류').click();
    await page.waitForTimeout(400);
    const split = JSON.stringify((await record()).variants);
    await shot('split-undo');
    await pmButton('이전 데이터 복원').click();
    await page.waitForTimeout(400);
    expect(`${label}: 제목별 분류 is taken back whole`, split !== before && JSON.stringify((await record()).variants) === before, await said());

    /* Long names stay in their rows */
    await change(`
        p.sections.find(section => section.id === 's1').name = '띄어쓰기없이길게적은항목이름';
        const on = p.versions.find(version => version.id === p.activeVersionId) ?? p.versions[0];
        on.name = '띄어쓰기없이아주길게적은버전이름하나둘셋넷다섯여섯일곱여덟';
        p.activeVersionId = on.id;
        p.activePicks = { ...on.picks, s2: 'b2' };`);
    await tab('편집');
    const rowFits = await page.evaluate(() => [...document.querySelectorAll('#pm-manager-panel [data-pm-section]')].filter(row => row.querySelector('.pm-manager-itempick select')).map(row => {
        const edit = row.querySelector('.pm-manager-itempick .pm-manager-btn').getBoundingClientRect();
        return Math.round(row.querySelector('.pm-draghandle').getBoundingClientRect().left - edit.right);
    }));
    await tab('버전');
    const tabFits = await inManager('> .pm-scroll').evaluate(node => ({ wide: node.scrollWidth - node.clientWidth, button: [...node.querySelectorAll('.pm-manager-btn')].some(btn => btn.textContent === '덮어쓰기' && btn.closest('.pm-manager-appliedline') && btn.getBoundingClientRect().right <= node.getBoundingClientRect().right) }));
    await shot('long-names');
    expect(`${label}: long item and version names leave the buttons in their place`, rowFits.length > 0 && rowFits.every(gap => gap >= 0) && tabFits.button && tabFits.wide <= 0, { rowFits, tabFits });

    /* SillyTavern's own Duplicate: the copy gets the items and versions */
    const copy = await page.evaluate(async alice => {
        window.__duplicateWorks = true;
        await window.SillyTavern.getContext().executeSlashCommandsWithOptions(`/persona-duplicate persona="${alice}"`);
        await new Promise(resolve => setTimeout(resolve, 300));
        const root = window.SillyTavern.getContext().extensionSettings['persona-manager'];
        const key = Object.keys(root.personas).find(name => name !== alice && /-Alice\.png$/.test(name));
        return key ? { sections: root.personas[key].sections.length, versions: root.personas[key].versions.length } : null;
    }, ALICE);
    expect(`${label}: a persona duplicated by SillyTavern brings its items and versions`, copy?.sections === 3 && copy.versions === 33, copy);

    expect(`${label}: 0.6.1 manager scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.1: a long text selected in one drag. On the phone the browser only moves the selection's end to the
   character under the finger; the drag here does the same and scrolls nothing itself. */
async function release061Drag(width, label) {
    const phone = width < 600;
    const { browser, page, errors, change } = await chatFixture(width, null, phone ? { hasTouch: true, isMobile: true } : {});
    const LINES = 90;
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    await change(`
        const text = Array.from({ length: value }, (_, i) => '줄' + String(i + 1).padStart(3, '0') + ' 드래그로 고를 본문').join('\\n');
        p.variants.s1[1].text = text;
        p.history = { a2: [{ at: 5, text: text.replace('줄001', '줄 1') }] };`, LINES);
    const picked = () => page.evaluate(() => {
        const lines = String(document.getSelection()).split('\n').filter(line => line.startsWith('줄'));
        return { lines: lines.length, last: lines.at(-1)?.slice(0, 4) ?? '' };
    });
    // From the first line to the bottom edge of what is in view, and held there.
    const drag = async selector => {
        const box = inManager(selector).first();
        await box.evaluate(node => node.scrollIntoView({ block: 'start' }));
        await page.waitForTimeout(100);
        const at = await box.boundingBox();
        if (!phone) {
            await page.mouse.move(at.x + 14, Math.max(at.y, 60) + 18);
            await page.mouse.down();
            await page.mouse.move(at.x + 160, 500, { steps: 6 });
            for (let i = 0; i < 45 && (await picked()).last !== '줄090'; i++) { await page.mouse.move(at.x + 160 + (i % 2), 857); await page.waitForTimeout(100); }
            await page.waitForTimeout(150);
            await page.mouse.up();
            return;
        }
        await page.touchscreen.tap(at.x + 20, Math.max(at.y, 60) + 20);
        await page.evaluate(async wanted => {
            const node = document.querySelector(`#pm-manager-panel ${wanted}`);
            const view = node.closest('.pm-scroll').getBoundingClientRect();
            const foot = document.querySelector('#pm-manager-panel .pm-manager-editorfoot').getBoundingClientRect();
            const caret = (x, y) => { const p = document.caretPositionFromPoint(x, y); return p && node.contains(p.offsetNode) ? [p.offsetNode, p.offset] : null; };
            const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
            const left = node.getBoundingClientRect().left;
            const start = caret(left + 14, Math.max(node.getBoundingClientRect().top, view.top) + 18);
            const selection = document.getSelection();
            selection.setBaseAndExtent(start[0], start[1], start[0], start[1] + 3);
            await pause(60);
            const edge = Math.min(view.bottom, foot.top) - 8;
            for (let y = Math.max(view.top, 0) + 60; y < edge; y += 40) { const to = caret(left + 200, y); if (to) selection.extend(...to); await pause(25); }
            // The finger held at the edge trembles.
            for (let i = 0; i < 150; i++) {
                const to = caret(left + 200 + (i % 3), Math.min(edge, node.getBoundingClientRect().bottom - 12));
                if (to) selection.extend(...to);
                if (node.getBoundingClientRect().bottom <= edge + 10 && i > 5) break;
                await pause(35);
            }
        }, selector);
        await page.waitForTimeout(250);
    };
    const popup = () => page.evaluate(() => {
        const button = document.querySelector('.pm-revise-popup:not(.pm-hidden)');
        if (!button) return null;
        const box = button.getBoundingClientRect();
        const view = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect();
        // Over the pinned buttons too, where the last lines end at them.
        return { inView: box.top >= view.top - 1 && box.bottom <= view.bottom + 1, onTop: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === button };
    });

    /* 일부 수정 */
    await openManager(page, '버전');
    await inManager('.pm-manager-btn', { hasText: '일부 수정' }).first().click();
    await page.waitForTimeout(250);
    await drag('.pm-revise-text');
    const revise = { ...(await picked()), popup: await popup() };
    await page.screenshot({ path: path.join(OUT, `${label}-061-drag.png`) });
    expect(`${label}: one drag selects a text longer than the view, and [수정] is in view`, revise.lines === LINES && revise.popup?.inView === true && revise.popup.onTop, revise);
    // Over the edge of the item: its part of the drag, and only that.
    await page.evaluate(() => {
        const [first, second] = document.querySelectorAll('.pm-revise-text');
        document.getSelection().setBaseAndExtent(first.firstChild, first.firstChild.length - 6, second.firstChild, 2);
    });
    await page.waitForTimeout(400);
    const over = await popup();
    await page.locator('.pm-revise-popup').click();
    await page.waitForTimeout(300);
    const box = await inManager('.pm-revise-input').inputValue();
    expect(`${label}: a drag into the next item keeps [수정], for the item it began in`, over?.inView === true && box.length === 6 && box.endsWith('본문'), { over, box });
    const footButton = name => inManager('.pm-manager-editorfoot .pm-manager-btn', { hasText: new RegExp(`^${name}$`) });
    await footButton('취소').click();
    await page.waitForTimeout(200);
    // A whole item picked: its box is as tall, and [적용] still in view.
    await page.evaluate(() => { const node = document.querySelector('.pm-revise-text').firstChild; document.getSelection().setBaseAndExtent(node, 0, node, node.length); });
    await page.waitForTimeout(400);
    await page.evaluate(() => document.querySelector('.pm-revise-popup').click());
    await page.waitForTimeout(300);
    const tall = await page.evaluate(() => {
        const view = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect();
        const apply = [...document.querySelectorAll('.pm-manager-editorfoot .pm-manager-btn')].find(node => node.textContent === '적용')?.getBoundingClientRect();
        const input = document.querySelector('.pm-revise-input').getBoundingClientRect();
        return { height: Math.round(input.height), startInView: input.top >= view.top - 1 && input.top < view.bottom - 100, applyInView: !!apply && apply.top >= view.top && apply.bottom <= view.bottom + 1 };
    });
    expect(`${label}: a long selection opens at its start in a box as tall as it, [적용] in view`, tall.height > 1000 && tall.startInView && tall.applyInView, tall);
    await footButton('취소').click();
    await page.waitForTimeout(200);
    await inManager('.pm-manager-editorfoot .pm-manager-btn', { hasText: '목록으로' }).click();
    await page.waitForTimeout(250);

    /* 이력: the text whole, its buttons pinned */
    await inManager('.pm-manager-tab', { hasText: /^이력$/ }).click();
    await page.waitForTimeout(250);
    if (!(await inManager('.pm-manager-historydetail').count())) { await inManager('.pm-manager-historyrow').first().click(); await page.waitForTimeout(250); }
    await inManager('.pm-manager-historydetail .pm-manager-btn', { hasText: /^이전/ }).first().click();
    await page.waitForTimeout(200);
    await drag('.pm-manager-historydetail .pm-manager-text');
    const history = { ...(await picked()), whole: await inManager('.pm-manager-historydetail .pm-manager-text').evaluate(node => node.scrollHeight - node.clientHeight) };
    const foot = await page.evaluate(() => { document.querySelector('#pm-manager-panel > .pm-scroll').scrollTop = 200; const f = document.querySelector('.pm-manager-historydetail .pm-manager-editorfoot').getBoundingClientRect(); const v = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect(); return Math.round(v.bottom - f.bottom); });
    // The first line of the kept text reads otherwise (줄 1), so one fewer counts.
    expect(`${label}: one drag selects a kept text whole, its buttons pinned under it`, history.lines >= LINES - 1 && history.last === '줄090' && history.whole <= 1 && foot === 0, { history, foot });

    /* The fields show all of their text */
    await inManager('.pm-manager-tab', { hasText: /^편집$/ }).click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-section .pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    const hidden = selector => inManager(selector).evaluateAll(nodes => nodes.map(node => node.scrollHeight - node.clientHeight));
    const editor = await hidden('.pm-manager-editor-text');
    // Typing at the end keeps the line in view, over the pinned buttons.
    await inManager('.pm-manager-editor-text').evaluate(node => { node.focus({ preventScroll: true }); node.setSelectionRange(node.value.length, node.value.length); });
    await page.keyboard.type('\n끝에 더한 줄');
    await page.waitForTimeout(300);
    const caretInView = await page.evaluate(() => {
        const node = document.querySelector('.pm-manager-editor-text').getBoundingClientRect();
        return Math.round(document.querySelector('.pm-manager-editorfoot').getBoundingClientRect().top - (node.bottom - 8));
    });
    await page.screenshot({ path: path.join(OUT, `${label}-061-editor.png`) });
    expect(`${label}: the body's field is as tall as its text, and its last line is typed in view`,
        editor.length === 1 && editor[0] <= 1 && caretInView >= -4, { editor, caretInView });
    // Its size stands with the pinned buttons, wherever in the text one writes.
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 300; });
    const size = await page.evaluate(() => {
        const line = document.querySelector('.pm-size-editor').getBoundingClientRect();
        const view = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect();
        return { text: document.querySelector('.pm-size-editor').textContent, inView: line.top >= view.top && line.bottom <= view.bottom + 1 };
    });
    expect(`${label}: the size of a long body stays in view`, size.inView && /저장 전 변경/.test(size.text), size);

    // Folded from its end, the item is back in view.
    await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
    await inManager('.pm-manager-editorfoot .pm-manager-btn', { hasText: '접기' }).click();
    await page.waitForTimeout(300);
    const folded = await page.evaluate(() => {
        const row = document.querySelector('#pm-manager-panel [data-pm-section]').getBoundingClientRect();
        const view = document.querySelector('#pm-manager-panel > .pm-scroll').getBoundingClientRect();
        return { row: Math.round(row.top - view.top), editors: document.querySelectorAll('.pm-manager-editor-text').length };
    });
    expect(`${label}: a long body folded from its end leaves its item in view`, folded.editors === 0 && folded.row >= -1, folded);

    /* A long kept text, read to its end: opened from an item's [이력] it starts at its head, and put back it leaves
       the screen at the choice's history, not down in the change log. */
    const top = () => inManager('> .pm-scroll').evaluate(node => Math.round(node.scrollTop));
    const readDown = async () => { await inManager('> .pm-scroll').evaluate(node => { node.scrollTop = 900; }); await page.waitForTimeout(80); return top(); };
    await inManager('.pm-manager-tab', { hasText: /^이력$/ }).click();
    await page.waitForTimeout(250);
    const readTo = await readDown();
    await inManager('.pm-manager-tab', { hasText: /^편집/ }).click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-section .pm-manager-btn', { hasText: /^편집$/ }).first().click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-editorfoot .pm-manager-btn', { hasText: /^이력/ }).click();
    await page.waitForTimeout(300);
    const opened = await top();
    await readDown();
    await page.evaluate(() => window.__popupAnswers.push(true));
    await inManager('.pm-manager-btn', { hasText: '해당 시점으로 되돌리기' }).click();
    await page.waitForTimeout(400);
    const restored = await top();
    expect(`${label}: a long kept text opens at its head and leaves the screen at the top once put back`, readTo > 500 && opened === 0 && restored === 0, { readTo, opened, restored });

    /* Drags to the left, and one the browser would end if its range were touched */
    await inManager('.pm-manager-tab', { hasText: /^버전/ }).click();
    await page.waitForTimeout(200);
    await inManager('.pm-manager-btn', { hasText: '일부 수정' }).first().click();
    await page.waitForTimeout(250);
    const backwards = await page.evaluate(async () => {
        const node = document.querySelector('.pm-revise-text').firstChild;
        const selection = document.getSelection();
        const sizes = [];
        selection.setBaseAndExtent(node, 60, node, 55);
        for (let to = 50; to >= 5; to -= 5) { selection.extend(node, to); await new Promise(resolve => setTimeout(resolve, 40)); sizes.push([selection.anchorOffset, selection.focusOffset]); }
        return sizes.at(-1);
    });
    expect(`${label}: a drag to the left keeps where it began`, JSON.stringify(backwards) === '[60,5]', backwards);

    expect(`${label}: 0.6.1 drag scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.2: one popup to choose from any list, a new item or choice open for its text, the text typed as a new
   choice, typing kept over a page load, the change log in pages. */
async function release062(width, label) {
    const { browser, page, errors, record, change, described } = await chatFixture(width);
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    const pmButton = text => inManager('.pm-manager-btn', { hasText: text }).first();
    const tab = async name => { await inManager('.pm-manager-tab', { hasText: new RegExp(`^${name}$`) }).click(); await page.waitForTimeout(250); };
    const answer = (...values) => page.evaluate(list => { window.__popupAnswers.push(...list); }, values);
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(toast => toast.join(': ')));
    // What the last question listed: each row's name, its note, its picture and its mark.
    const asked = () => page.evaluate(() => {
        const { message, type } = window.__lastPopup;
        const rows = [...message.querySelectorAll('.pm-choices-row')].map(row => ({
            name: row.querySelector('.pm-choices-name').firstChild.textContent, note: row.querySelector('.pm-choices-note')?.textContent ?? '',
            picture: !!row.querySelector('img'), kind: row.querySelector('input').type,
        }));
        return { type, title: message.querySelector('.pm-choices-head')?.textContent, search: !!message.querySelector('.pm-choices-search'), rows };
    });
    const shot = name => page.screenshot({ path: path.join(OUT, `${label}-062-${name}.png`) });
    const section = name => inManager('[data-pm-section]', { hasText: name }).first();
    const heading = () => inManager('.pm-manager-editorhead').innerText();
    const field = inManager('.pm-manager-editor-text');

    /* A new item opens for its text */
    await openManager(page);
    await answer('말투');
    await pmButton('+ 항목 추가').click();
    await page.waitForTimeout(300);
    await page.keyboard.type('존댓말');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(300);
    const spoken = (await record()).sections.at(-1);
    expect(`${label}: a new item takes its text without another tap`,
        spoken.name === '말투' && (await record()).variants[spoken.id][0].text === '존댓말' && /존댓말$/.test(await described()), { heading: await heading(), text: await described() });

    /* So does a new choice, which is not put in use by itself */
    await pmButton(/^접기$/).click();
    await page.waitForTimeout(250);
    await section('성격').locator('.pm-manager-rowhead > .pm-manager-rowname').click();
    await page.waitForTimeout(250);
    await answer('셋');
    await section('성격').locator('.pm-manager-btn', { hasText: '+ 선택지 추가' }).click();
    await page.waitForTimeout(300);
    const third = await heading();
    await page.keyboard.type('차분함');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(300);
    const after = await record();
    expect(`${label}: a new choice takes its text without another tap, and the one in use stays`,
        third === '성격 · 셋' && after.variants.s2[2].text === '차분함' && after.activePicks.s2 === 'b1', { third, choices: after.variants.s2 });
    await pmButton(/^접기$/).click();
    await page.waitForTimeout(250);

    /* The text typed as a choice of its own */
    await section('성격').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    await field.fill('조용함, 웃음이 많음');
    await page.evaluate(() => { window.__lastPopup = null; });
    await pmButton('새 선택지로 저장').click();
    await page.waitForTimeout(400);
    const own = await record();
    const added = own.variants.s2.find(choice => choice.label === '선택지 2');
    await shot('new-choice');
    expect(`${label}: the typed text becomes a new choice in use, the old one keeps its own`,
        await page.evaluate(() => window.__lastPopup?.initial) === '선택지 2' && added?.text === '조용함, 웃음이 많음' && own.activePicks.s2 === added.id && own.variants.s2[0].text === '조용함'
        && own.variants.s2.indexOf(added) === 1 && await heading() === '성격 · 선택지 2' && /조용함, 웃음이 많음/.test(await described()), { choices: own.variants.s2, heading: await heading() });

    /* Typed, not saved, and the page gone: both editing screens have it again */
    await field.fill('저장 전에 닫힌 글');
    await page.waitForTimeout(800);
    // The settings with the choice just made reach the server a second after it.
    const sent = () => page.evaluate(() => window.__emit('SETTINGS_UPDATED'));
    await sent();
    const again = n => page.evaluate(async count => {
        globalThis.__personaManagerDestroy();
        await import(`/ext/index.js?start=${count}`);
        void window.__emit('APP_READY');
        await new Promise(resolve => setTimeout(resolve, 700));
    }, n);
    await said();
    await again(1);
    const told = await said();
    await openManager(page);
    const badge = await section('성격').innerText();
    await section('성격').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    expect(`${label}: text typed and not saved is there again after a page load`,
        told.some(line => /저장하지 않은 글 1개 복원/.test(line)) && /임시 편집 있음/.test(badge) && await field.inputValue() === '저장 전에 닫힌 글', { told, badge });
    await pmButton('임시 편집 버리기').click();
    await page.waitForTimeout(250);
    await again(2);
    const quiet = await said();
    expect(`${label}: text given up does not come back`, !quiet.some(line => /저장하지 않은/.test(line)) && await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('persona-manager-draft:')).length) === 0, quiet);
    await openManager(page);
    await pmButton('전문 편집').click();
    await page.waitForTimeout(300);
    await inManager('.pm-full-text').first().fill('갈색 머리, 긴 앞머리');
    await page.waitForTimeout(800);
    await again(3);
    await openManager(page);
    await pmButton('전문 편집').click();
    await page.waitForTimeout(300);
    const full = { text: await inManager('.pm-full-text').first().inputValue(), save: await inManager('[data-pm-full-save]').innerText(), stored: (await record()).variants.s1[1].text };
    expect(`${label}: the full text screen takes its unsaved text back`, full.text === '갈색 머리, 긴 앞머리' && full.save === '전체 저장 (1)' && full.stored === '갈색 머리', full);
    await inManager('[data-pm-full-save]').click();
    await page.waitForTimeout(1000);
    await sent();
    await again(4);
    expect(`${label}: saved, nothing is kept`, (await record()).variants.s1[1].text === '갈색 머리, 긴 앞머리' && await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('persona-manager-draft:')).length) === 0);

    /* Pictures, characters and candidates, each from the same list */
    await openManager(page, '버전');
    const openRow = async name => { await inManager('.pm-manager-version', { hasText: name }).first().locator('.pm-manager-more').first().click(); await page.waitForTimeout(250); };
    const part = async name => { await inManager('.pm-manager-vpart', { hasText: name }).locator('.pm-manager-rowname').click(); await page.waitForTimeout(250); };
    await openRow('외출');
    await part('페르소나 이미지');
    await answer('Walk');
    await pmButton('이미지 지정').click();
    await page.waitForTimeout(400);
    const pictures = await asked();
    expect(`${label}: a version's picture is picked from the pictures themselves`,
        pictures.type === 1 && pictures.rows.length >= 2 && pictures.rows.every(row => row.picture && row.kind === 'radio') && (await record()).versions[2].avatarAsset === 'Walk', pictures);
    await part('에셋');
    await answer(['Walk']);
    await pmButton('에셋 선택').click();
    await page.waitForTimeout(400);
    const files = await asked();
    const line = await inManager('.pm-manager-vpart', { hasText: '에셋' }).first().innerText();
    expect(`${label}: a version's files are ticked in one go`,
        files.rows.every(row => row.picture && row.kind === 'checkbox') && JSON.stringify((await record()).versions[2].assetSelection) === '["Walk"]' && /1개/.test(line) && /Walk/.test(line), { files, line });
    await answer(files.rows.map(row => row.name));
    await pmButton('에셋 선택').click();
    await page.waitForTimeout(400);
    expect(`${label}: every file ticked means all of them again`, (await record()).versions[2].assetSelection === null, (await record()).versions[2]);
    await part('캐릭터 연결');
    await answer(['Char']);
    await pmButton('캐릭터 선택').click();
    await page.waitForTimeout(400);
    const people = await asked();
    await shot('links');
    expect(`${label}: characters are linked from the list of them all, the open chat's first`,
        people.rows[0].name === 'Char' && people.rows[0].note === '현재 채팅' && JSON.stringify((await record()).versions[2].characters) === '["char.png"]', people);
    await answer([]);
    await pmButton('캐릭터 선택').click();
    await page.waitForTimeout(400);
    expect(`${label}: none ticked takes every link off`, !(await record()).versions[2].characters, (await record()).versions[2]);

    /* A list longer than the screen scrolls by itself, with the one in use in view and the focus on it */
    await page.evaluate(alice => { const get = window.SillyTavern.getContext; window.SillyTavern.getContext = () => Object.assign(get(), { getWorldInfoNames: () => Array.from({ length: 40 }, (_, i) => `책 ${i + 1}`) }); get().powerUserSettings.persona_descriptions[alice].lorebook = '책 33'; document.dispatchEvent(new CustomEvent('pm:changed')); }, ALICE);
    await tab('편집');
    if (!(await inManager('.pm-manager-rowname', { hasText: '배치' }).count())) { await pmButton(/^설정$/).click(); await page.waitForTimeout(200); }
    await inManager('.pm-manager-rowname', { hasText: '배치' }).first().click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-valuerow', { hasText: '월드인포' }).locator('.pm-manager-btn').first().click();
    await page.waitForTimeout(400);
    const long = await page.evaluate(alice => ({ ...window.__lastPopup.drawn, view: innerHeight, still: window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].lorebook }), ALICE);
    expect(`${label}: a long list scrolls by itself, with the one in use marked, in view and under the focus`, long.scrolls && long.markInView && long.focus && long.height < long.view && long.still === '책 33', long);

    /* The change log past its first page */
    await change("p.log = Array.from({ length: 120 }, (_, i) => ({ at: i + 1, kind: 'pick', detail: '줄 ' + (i + 1) }));");
    await tab('이력');
    const lines = () => inManager('.pm-manager-logrow > .pm-manager-name').allInnerTexts();
    const first = await lines();
    await inManager('.pm-manager-logbox .pm-pager .pm-quickbar-btn', { hasText: '마지막' }).click();
    await page.waitForTimeout(250);
    const last = await lines();
    await shot('log');
    expect(`${label}: the change log is read to its end`, first[0] === '줄 120' && first.length === 50 && last.at(-1) === '줄 1' && last.length === 20, { first: first.length, last });

    expect(`${label}: 0.6.2 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.2 in the chat and the quick panel: a chat opens as who wrote its last message, its messages follow a rename,
   locks tapped at once all land, and a search looks through everyone. */
async function release062Chats(width, label) {
    const { browser, page, errors, active, change, openChat } = await chatFixture(width);
    const BOB = '1700000000001-bob.png';
    const inUse = () => page.evaluate(() => window.SillyTavern.getContext().name1);
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(([, text]) => text));
    const setting = (key, value) => page.evaluate(async ([name, wanted]) => (await import('/ext/modules/state.js')).writeSetting(name, wanted), [key, value]);
    // The open chat's messages from here on, the user's one sent by `avatar` under `name`.
    const chatBy = (avatar, name) => page.evaluate(([file, who]) => {
        const { chat } = window.SillyTavern.getContext();
        chat.splice(0, chat.length, { name: 'Char', is_user: false, mes: '왔어?' }, { name: who, is_user: true, mes: '응, 왔어.', force_avatar: `/thumbnail?type=persona&file=${encodeURIComponent(file)}` }, { name: 'Char', is_user: false, mes: '그래.' });
    }, [avatar, name]);
    await page.evaluate(() => { window.__switchTells = true; });

    /* Opened again, a chat goes on as the persona that wrote in it last */
    await chatBy(BOB, 'Bob');
    await said();
    await openChat('Char - h1', 900);
    const reopened = { on: await inUse(), said: await said() };
    expect(`${label}: a chat opens as the persona its last message was sent by`, reopened.on === 'Bob' && reopened.said.some(text => /마지막 페르소나로 전환: Bob/.test(text)), reopened);
    await openPanel(page);
    await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__emit('CHAT_CHANGED', window.__chatId));
    await page.waitForTimeout(700);
    expect(`${label}: another one chosen there stays when the chat is loaded again`, await inUse() === 'Alice', await inUse());
    // Chosen just before a chat opens it is meant for that one, and some time later no more.
    await openPanel(page);
    await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Carol' }).first().click();
    await page.waitForTimeout(500);
    await openChat('Char - h1b', 900);
    const meant = await inUse();
    await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 16000; });
    await openChat('Char - h1c', 900);
    expect(`${label}: a persona chosen just before a chat opens is kept in it, but not in one opened later`, /^Carol/.test(meant) && await inUse() === 'Bob', { meant, later: await inUse() });
    await openPanel(page);
    await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(500);
    await page.evaluate(alice => { window.__chatStore = { 'Char - h2': { persona: alice } }; }, ALICE);
    await openChat('Char - h2', 900);
    const locked = await inUse();
    await setting('chatRemember', false);
    await openChat('Char - h3', 900);
    expect(`${label}: a persona locked to the chat stays, and so does the one in use with the setting off`, locked === 'Alice' && await inUse() === 'Alice', { locked, off: await inUse() });
    await setting('chatRemember', true);

    /* A chat just begun, known by its number for another one, has its version by the time SillyTavern is through opening
       it: a first message typed on the home screen goes out at once. Under the number of the chat before it may be that one
       renamed */
    await page.evaluate(() => { const { chat } = window.SillyTavern.getContext(); chat.splice(0, chat.length, { name: 'Char', is_user: false, mes: '왔어?' }); });
    await change("p.versions[2].characters = ['char.png']; p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
    await page.evaluate(() => { for (const [id, integrity] of [['n1', 'one'], ['n2', 'two'], ['n3', 'two']]) window.__chatStore[`Char - ${id}`] = { integrity }; });
    await openChat('Char - n1', 700);
    await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
    await openChat('Char - n2', 0);
    const opened = await active();
    await page.waitForTimeout(400);
    await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
    await openChat('Char - n3', 0);
    const maybe = await active();
    await page.waitForTimeout(600);
    expect(`${label}: a chat's version is on as the chat opens, and waits where the chat may only be renamed`, opened === '외출' && maybe === '평소' && await active() === '외출', { opened, maybe, then: await active() });
    await change("delete p.versions[2].characters;");

    /* A rename reaches the messages this persona sent, and no others */
    await chatBy(ALICE, 'Alice');
    await page.evaluate(bob => {
        const { chat } = window.SillyTavern.getContext();
        // Another persona of the same name wrote before; the last one is Alice's, so the chat opens as her.
        chat.splice(0, 0, { name: 'Char', is_user: false, mes: '누구야?' }, { name: 'Alice', is_user: true, mes: '나도 앨리스야.', force_avatar: `/thumbnail?type=persona&file=${bob}` });
        document.querySelector('#chat .mes[mesid="1"]').setAttribute('mesid', '3');
        const shown = document.querySelector('#chat .mes[mesid="3"]');
        shown.innerHTML = '<div class="ch_name"><span class="name_text">Alice</span></div><div class="mes_text">응, 왔어.</div>';
    }, BOB);
    await openChat('Char - h4', 700);
    await change("p.names = { ko: '앨리스', en: 'Alice' };");
    await openPanel(page, { tools: false });
    await ensureOpen(page, '언어별 이름');
    await page.locator('#pm-quickbar-panel .pm-quickbar-namerow, #pm-quickbar-panel .pm-quickbar-row', { hasText: '앨리스' }).first().click();
    await page.waitForTimeout(700);
    const renamed = await page.evaluate(() => ({ names: window.SillyTavern.getContext().chat.map(message => message.name), shown: document.querySelector('#chat .mes[mesid="3"] .name_text').textContent, saved: window.__savedChat?.map(message => message.name) }));
    expect(`${label}: the chat's messages take the persona's new name, those of another persona keep theirs`,
        await inUse() === '앨리스' && JSON.stringify(renamed.names) === '["Char","Alice","Char","앨리스","Char"]' && renamed.shown === '앨리스' && JSON.stringify(renamed.saved) === JSON.stringify(renamed.names), renamed);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    /* Three locks tapped before the first one is through */
    await page.evaluate(() => { window.__lockDelay = 250; delete window.SillyTavern.getContext().powerUserSettings.default_persona; });
    await openPanel(page);
    await said();
    await page.evaluate(() => { for (const type of ['chat', 'character', 'default']) document.querySelector(`#pm-quickbar-panel [data-pm-lock="${type}"]`).click(); });
    await page.waitForTimeout(1300);
    const locks = await page.evaluate(alice => {
        const ctx = window.SillyTavern.getContext();
        return [ctx.chatMetadata.persona === alice, !!ctx.powerUserSettings.persona_descriptions[alice].connections?.length, ctx.powerUserSettings.default_persona === alice];
    }, ALICE);
    const lockSays = await said();
    expect(`${label}: locks tapped one right after the other all land`, locks.every(Boolean) && !lockSays.length, { locks, lockSays });

    /* A search looks through everyone, whichever group the list shows */
    await page.keyboard.press('Escape');
    await page.evaluate(async bob => {
        const state = await import('/ext/modules/state.js');
        state.getRoot().labels = [{ id: 'g1', name: '조연', members: [bob] }];
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }, BOB);
    await openPanel(page);
    const rows = () => page.locator('[data-pm-roster-list] [data-pm-avatar]').allInnerTexts();
    await page.locator('#pm-quickbar-panel .pm-quickbar-chip', { hasText: '조연' }).first().click();
    await page.waitForTimeout(200);
    const grouped = await rows();
    await page.locator('#pm-quickbar-panel .pm-quickbar-rostertop button', { hasText: /^검색$/ }).click();
    await page.waitForTimeout(150);
    await page.keyboard.type('Carol');
    await page.waitForTimeout(400);
    const found = await rows();
    await page.screenshot({ path: path.join(OUT, `${label}-062-search.png`) });
    expect(`${label}: a search finds a persona outside the group shown`, grouped.length === 1 && /Bob/.test(grouped[0]) && found.length === 1 && /Carol/.test(found[0]), { grouped, found });

    expect(`${label}: 0.6.2 chat scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.2 in the manager: what took a second question, a second screen or a second tap. */
async function release062Manager(width, label) {
    const { browser, page, errors, record, active, described, change } = await chatFixture(width);
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    const pmButton = text => inManager('.pm-manager-btn', { hasText: text }).first();
    const tab = async name => { await inManager('.pm-manager-tab', { hasText: new RegExp(`^${name}$`) }).click(); await page.waitForTimeout(250); };
    const answer = (...values) => page.evaluate(list => { window.__popupAnswers.push(...list); }, values);
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(([, text]) => text));
    // The questions asked from here on: what each offered.
    const questions = () => page.evaluate(() => { const list = window.__asked ?? []; window.__asked = []; return list; });
    const field = inManager('.pm-manager-editor-text');
    const section = name => inManager('[data-pm-section]', { hasText: name }).first();
    await page.evaluate(() => {
        let last = null;
        window.__asked = [];
        Object.defineProperty(window, '__lastPopup', { configurable: true, get: () => last, set: value => { last = value; if (value) window.__asked.push({ type: value.type, initial: value.initial }); } });
    });
    await change("p.sections.push({ id: 's3', name: '직업' }); p.variants.s3 = [{ id: 'c1', label: '기본', text: '사서', updatedAt: 1 }]; p.activePicks.s3 = 'c1'; for (const v of p.versions) v.picks.s3 = 'c1';");

    /* A choice not in use, saved and put on in one */
    await openManager(page);
    await section('성격').locator('.pm-manager-rowhead > .pm-manager-rowname').click();
    await page.waitForTimeout(250);
    await section('성격').locator('.pm-manager-variantrow', { hasText: '둘' }).locator('.pm-manager-btn', { hasText: /^편집$/ }).click();
    await page.waitForTimeout(250);
    await field.fill('활발하고 말이 많음');
    await pmButton('저장 후 사용').click();
    await page.waitForTimeout(350);
    const used = await record();
    expect(`${label}: a choice not in use is saved and put on with one button`,
        used.activePicks.s2 === 'b2' && used.variants.s2[1].text === '활발하고 말이 많음' && /활발하고 말이 많음/.test(await described()), { picks: used.activePicks, choices: used.variants.s2 });
    await pmButton(/^접기$/).click();
    await page.waitForTimeout(250);

    // Kept later than the text just written over, so it is the one that stands open there.
    await change("p.history.a2 = [{ at: Date.now() + 1000, text: '은색 머리' }];");

    /* The full text kept as a version of its own, and straight to an item in it */
    await pmButton('전문 편집').click();
    await page.waitForTimeout(300);
    await inManager('.pm-full-goto').selectOption({ label: '직업' });
    await page.waitForTimeout(400);
    const job = await page.evaluate(() => {
        const area = [...document.querySelectorAll('#pm-manager-panel .pm-full-text')].find(node => node.value === '사서');
        const bar = document.querySelector('#pm-manager-panel .pm-full-views').getBoundingClientRect();
        const box = area.getBoundingClientRect();
        return { top: Math.round(box.top - bar.bottom), seen: box.bottom <= innerHeight, focused: document.activeElement === area };
    });
    await inManager('.pm-full-text').nth(2).fill('탐정');
    await said();
    await answer('탐정 버전');
    await pmButton('새 버전으로 저장').click();
    await page.waitForTimeout(400);
    const made = await record();
    const version = made.versions.at(-1);
    expect(`${label}: the full text goes to an item by its name`, job.top >= 0 && job.seen, job);
    expect(`${label}: the full text is kept as a new version, the stored text stays`,
        version.name === '탐정 버전' && await active() === '탐정 버전' && made.variants.s3.length === 2 && made.variants.s3[0].text === '사서' && made.variants.s3.find(choice => choice.id === version.picks.s3)?.text === '탐정'
        && version.picks.s2 === 'b2' && /탐정/.test(await described()), { version, choices: made.variants.s3, said: await said() });
    await pmButton('목록으로').click();
    await page.waitForTimeout(250);

    /* Two versions side by side, only where they differ, and nothing is put on for it */
    await tab('버전');
    const versionRow = name => inManager('.pm-manager-version', { has: page.locator('.pm-manager-name', { hasText: new RegExp(`^${name}$`) }) });
    await versionRow('변신').locator('.pm-manager-more').first().click();
    await page.waitForTimeout(250);
    await pmButton(/^비교$/).click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-compare select').selectOption({ label: '외출' });
    await page.waitForTimeout(250);
    const compared = await inManager('.pm-manager-compare').innerText();
    await page.screenshot({ path: path.join(OUT, `${label}-062-compare.png`) });
    expect(`${label}: a version is read against another one, item by item where they differ`,
        /성격/.test(compared) && !/외모/.test(compared) && !/직업/.test(compared) && /조용함/.test(compared) && /활발/.test(compared) && await active() === '탐정 버전', compared);
    await pmButton('비교 닫기').click();
    await page.waitForTimeout(200);

    /* A picture chosen for the version that is on is the persona's at once */
    await versionRow('탐정 버전').locator('.pm-manager-more').first().click();
    await page.waitForTimeout(250);
    await inManager('.pm-manager-vpart', { hasText: '페르소나 이미지' }).locator('.pm-manager-rowname').click();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__fetches.length = 0; });
    await answer('Walk');
    await pmButton('이미지 지정').click();
    await page.waitForTimeout(900);
    const picture = { written: (await record()).avatarWritten, sent: await page.evaluate(() => window.__fetches.filter(url => url.startsWith('/api/avatars/upload')).length) };
    expect(`${label}: a picture chosen for the version in use is put on at once`, picture.written === 'Walk' && picture.sent === 1, picture);

    /* Every kept text in one list, looked through at once, each opened under its own row */
    await tab('이력');
    const first = await inManager('.pm-manager-tabbody select').first().evaluate(node => node.options[0].textContent);
    await inManager('.pm-manager-pickrow button', { hasText: /검색/ }).first().click();
    await page.waitForTimeout(200);
    await inManager('.pm-manager-tabbody input').first().fill('활발함');
    await page.waitForTimeout(350);
    const hits = await inManager('.pm-manager-historyrow').allInnerTexts();
    await inManager('.pm-manager-historyrow').first().click();
    await page.waitForTimeout(300);
    const under = await page.evaluate(() => { const row = document.querySelector('#pm-manager-panel .pm-manager-historyrow'); const next = row.nextElementSibling; return { detail: next?.className ?? null, seen: next?.getBoundingClientRect().top < innerHeight }; });
    await page.screenshot({ path: path.join(OUT, `${label}-062-history.png`) });
    expect(`${label}: a kept text is found among all choices and opens under its row`,
        /^전체 \(\d+\)$/.test(first) && hits.length === 1 && /성격/.test(hits[0]) && under.detail === 'pm-manager-historydetail' && under.seen, { first, hits, under });

    /* One question each: a copy, a new persona, a rename */
    await tab('편집');
    const personaFold = async () => { await inManager('.pm-manager-rowname', { hasText: '페르소나' }).first().click(); await page.waitForTimeout(250); };
    await personaFold();
    await page.evaluate(() => { window.__duplicateWorks = true; });
    await questions();
    await pmButton('새 페르소나로 복제').click();
    await page.waitForFunction(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas).includes('Alice 복사본'), null, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    const copied = { asked: await questions(), names: await page.evaluate(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas)) };
    expect(`${label}: a copy asks for its name and nothing else, and has it`, copied.asked.length === 1 && copied.asked[0].initial === 'Alice 복사본' && copied.names.filter(name => name === 'Alice').length === 1 && copied.names.includes('Alice 복사본'), copied);
    // The screen went to the copy.
    await personaFold();
    await answer('다나');
    await pmButton('새 페르소나 생성').click();
    await page.waitForFunction(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas).includes('다나'), null, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    const fresh = { asked: await questions(), names: await page.evaluate(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas)) };
    expect(`${label}: a new persona asks for its name and nothing else`, fresh.asked.length === 1 && fresh.names.includes('다나'), fresh);
    await said();

    /* Typed into an item that [이전 데이터 복원] takes away: asked first, and only then */
    await change("Object.assign(p, { headingFormat: 'markdown', sections: [{ id: 'w', name: '전문', untitled: true }], variants: { w: [{ id: 'w1', label: '기본', text: '## 외모\\n검은 머리\\n\\n## 성격\\n조용함', updatedAt: 1 }] }, activePicks: { w: 'w1' }, versions: [], activeVersionId: null, defaultVersionId: undefined });");
    await inManager('.pm-manager-btn', { hasText: '사용 중인 페르소나로 이동' }).first().click();
    await page.waitForTimeout(300);
    if (!(await inManager('.pm-manager-rowname', { hasText: '항목 정리' }).count())) { await pmButton(/^설정$/).click(); await page.waitForTimeout(250); }
    await inManager('.pm-manager-rowname', { hasText: '항목 정리' }).first().click();
    await page.waitForTimeout(250);
    await pmButton('원래 항목으로 재구성').click();
    await page.waitForTimeout(500);
    await section('외모').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click();
    await page.waitForTimeout(250);
    await field.fill('저장 전에 새로 쓴 글');
    await questions();
    await answer(false);
    await pmButton('이전 데이터 복원').click();
    await page.waitForTimeout(400);
    const refused = { asked: await questions(), items: (await record()).sections.map(entry => entry.name), text: await field.inputValue() };
    await pmButton('이전 데이터 복원').click();
    await page.waitForTimeout(500);
    const restored = { asked: await questions(), items: (await record()).sections.map(entry => entry.name), drafts: await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('persona-manager-draft:')).length) };
    expect(`${label}: text typed into an item made by 재구성 is asked about before it goes with it`,
        refused.asked.length === 1 && refused.items.length === 2 && refused.text === '저장 전에 새로 쓴 글' && restored.asked.length === 1 && JSON.stringify(restored.items) === '["전문"]', { refused, restored });

    /* A server that stopped answering: one wait, not one for every file left */
    await tab('에셋');
    await page.evaluate(() => {
        window.__uploadHang = true;
        AbortSignal.timeout = ms => { const cut = new AbortController(); setTimeout(() => cut.abort(new DOMException('no answer', 'TimeoutError')), Math.min(ms, 300)); return cut.signal; };
        window.__fetches.length = 0;
    });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await page.locator('#pm-manager-panel input[type="file"]').first().setInputFiles(['one', 'two', 'three'].map(name => ({ name: `${name}.png`, mimeType: 'image/png', buffer: png })));
    await page.waitForTimeout(1500);
    const stopped = { tries: await page.evaluate(() => window.__fetches.filter(url => url.startsWith('/api/sprites/upload')).length), said: await said() };
    expect(`${label}: an upload that gets no answer ends the batch and says what is left`, stopped.tries === 1 && stopped.said.some(text => /^one\.png 업로드 중단/.test(text) && /남은 파일 2개/.test(text)), stopped);

    expect(`${label}: 0.6.2 manager scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* What is typed and not saved: in the joined text, twice for one choice, over a save that did not get through */
async function release062Typing(width, label) {
    const { browser, page, errors, record, change, described } = await chatFixture(width);
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    const pmButton = text => inManager('.pm-manager-btn', { hasText: text }).first();
    const tab = async name => { await inManager('.pm-manager-tab', { hasText: new RegExp(`^${name}$`) }).click(); await page.waitForTimeout(250); };
    const answer = (...values) => page.evaluate(list => { window.__popupAnswers.push(...list); }, values);
    const section = name => inManager('[data-pm-section]', { hasText: name }).first();
    const field = inManager('.pm-manager-editor-text');
    const raw = inManager('.pm-full-raw-text');
    const openBody = async name => { await section(name).locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click(); await page.waitForTimeout(250); };
    const full = async () => { await pmButton('전문 편집').click(); await page.waitForTimeout(300); };
    // What the browser keeps of it.
    const kept = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('persona-manager-draft:')).map(key => JSON.parse(localStorage.getItem(key)).text));
    // The extension's own start again, as after a page load.
    let starts = 0;
    const again = () => page.evaluate(async count => {
        globalThis.__personaManagerDestroy();
        await import(`/ext/index.js?again=${count}`);
        void window.__emit('APP_READY');
        await new Promise(resolve => setTimeout(resolve, 700));
    }, ++starts);

    await openManager(page);
    await full();
    await inManager('.pm-full-views .pm-manager-btn', { hasText: /^전문$/ }).click();
    await page.waitForTimeout(250);
    const joined = await raw.inputValue();
    await raw.fill(joined.replace('조용함', '조용함 하나'));
    await answer(null);
    await pmButton('새 버전으로 저장').click();
    await page.waitForTimeout(300);
    const open = await raw.count();
    await raw.fill(joined.replace('조용함', '조용함 하나 둘'));
    await inManager('[data-pm-full-save]').click();
    await page.waitForTimeout(350);
    expect(`${label}: typing goes on counting in the joined text after the name of a new version was cancelled`,
        open === 1 && await raw.count() === 1 && (await record()).variants.s2[0].text === '조용함 하나 둘' && /하나 둘/.test(await described()), { open, text: await described() });

    /* A joined text without its title lines cannot be divided, and is kept whole */
    await raw.fill('제목 줄 없이 통째로 붙여 넣은 글');
    await page.waitForTimeout(800);
    await again();
    await openManager(page);
    const waiting = await inManager('.pm-manager-note').allInnerTexts();
    await full();
    const back = await raw.count() ? await raw.inputValue() : null;
    await pmButton('목록으로').click();
    await page.waitForTimeout(800);
    expect(`${label}: a joined text that cannot be divided is there again after a page load, until it is given up`,
        waiting.includes('전문 편집에 저장하지 않은 글 있음') && back === '제목 줄 없이 통째로 붙여 넣은 글' && !(await kept()).includes(back), { waiting, back, kept: await kept() });

    /* The same body typed on in the item's editor and in the full text */
    await openBody('성격');
    await field.fill('항목에서 길게 쓴 글');
    await full();
    await inManager('.pm-full-text').nth(1).fill('전문에서 쓴 글');
    await page.waitForTimeout(800);
    await again();
    await openManager(page);
    await openBody('성격');
    const own = await field.inputValue();
    await full();
    const there = await inManager('.pm-full-text').nth(1).inputValue();
    expect(`${label}: one body typed on in two places comes back in both`, own === '항목에서 길게 쓴 글' && there === '전문에서 쓴 글', { own, there });
    await pmButton('목록으로').click();
    await page.waitForTimeout(300);

    /* Saved here, on the server only a second later: until then the browser keeps the text */
    await openBody('성격');
    await field.fill('방금 저장한 글');
    await page.waitForTimeout(700);
    await pmButton(/^저장$/).click();
    await page.waitForTimeout(500);
    const soon = await kept();
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__emit('SETTINGS_UPDATED'));
    await page.waitForTimeout(100);
    expect(`${label}: a saved text stays in the browser until the settings are on the server`,
        soon.includes('방금 저장한 글') && !(await kept()).length && (await record()).variants.s2[0].text === '방금 저장한 글', { soon, then: await kept() });

    /* Items picked while a body is open: that one is a row like the others */
    await field.fill('고르는 동안의 임시 편집');
    await pmButton(/^설정$/).click();
    await page.waitForTimeout(250);
    if (!(await pmButton('여러 항목 삭제').count())) { await inManager('.pm-manager-rowname', { hasText: '항목 정리' }).first().click(); await page.waitForTimeout(250); }
    await pmButton('여러 항목 삭제').click();
    await page.waitForTimeout(300);
    const rows = await inManager('.pm-manager-selectrow').count();
    await section('외모').click();
    await page.waitForTimeout(150);
    const picked = await inManager('.pm-quickbar-bulkcount').innerText();
    await page.screenshot({ path: path.join(OUT, `${label}-062-pick-items.png`) });
    await pmButton('선택 종료').click();
    await page.waitForTimeout(250);
    expect(`${label}: every item is a row to pick, the one that was open too, and its typing is kept`,
        rows === 2 && picked === '1개 선택' && /임시 편집 있음/.test(await section('성격').innerText()), { rows, picked, row: await section('성격').innerText() });
    await pmButton(/^설정$/).click();
    await page.waitForTimeout(250);
    await openBody('성격');
    await pmButton('임시 편집 버리기').click();
    await page.waitForTimeout(250);
    await pmButton(/^접기$/).click();
    await page.waitForTimeout(250);

    /* The full text open on an item that [삭제 취소] takes away */
    await answer(true);
    await pmButton(/^설정$/).click();
    await page.waitForTimeout(250);
    if (!(await pmButton('여러 항목 삭제').count())) { await inManager('.pm-manager-rowname', { hasText: '항목 정리' }).first().click(); await page.waitForTimeout(250); }
    await pmButton('여러 항목 삭제').click();
    await page.waitForTimeout(250);
    await pmButton('전체 선택').click();
    await page.waitForTimeout(200);
    await inManager('.pm-manager-selectbar .pm-manager-btn', { hasText: /^삭제$/ }).click();
    await page.waitForTimeout(400);
    await full();
    await inManager('.pm-full-text').first().fill('새 항목에 쓴 글');
    await tab('버전');
    await answer(false);
    await pmButton('삭제 취소').click();
    await page.waitForTimeout(350);
    const refused = (await record()).sections.length;
    await pmButton('삭제 취소').click();
    await page.waitForTimeout(400);
    const taken = await record();
    await tab('편집');
    expect(`${label}: text typed in the full text into an item that goes with [삭제 취소] is asked about first`,
        refused === 1 && taken.sections.length === 2 && await inManager('.pm-full-text').count() === 0, { refused, items: taken.sections.map(entry => entry.name) });

    /* The select that names the item in view, on the last one, over a redraw, and picked again */
    await change("for (let i = 3; i < 14; i++) { p.sections.push({ id: 'x' + i, name: '항목 ' + i }); p.variants['x' + i] = [{ id: 'x' + i + 'a', label: '기본', text: '본문 ' + i, updatedAt: 1 }]; p.activePicks['x' + i] = 'x' + i + 'a'; }");
    await full();
    const go = inManager('.pm-full-goto');
    const named = () => go.evaluate(node => node.selectedOptions[0].textContent);
    await go.selectOption({ label: '항목 13' });
    await page.waitForTimeout(250);
    const last = await named();
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(250);
    const redrawn = await named();
    await page.evaluate(() => { document.querySelector('#pm-manager-panel > .pm-scroll').scrollTop = 0; });
    await page.waitForTimeout(250);
    const top = await named();
    await go.selectOption({ label: '항목 13' });
    await page.waitForTimeout(250);
    const place = await page.evaluate(() => document.querySelector('#pm-manager-panel > .pm-scroll').scrollTop);
    expect(`${label}: the select names the item gone to, and the one in view after scrolling`, last === '항목 13' && redrawn === '항목 13' && top === '외모' && place > 0, { last, redrawn, top, place });
    await pmButton('목록으로').click();
    await page.waitForTimeout(250);

    /* One body typed on in both places, and saved twice from the item's editor */
    await openBody('성격');
    await field.fill('항목에서 이어 쓴 긴 글');
    await full();
    await inManager('.pm-full-text').nth(1).fill('전문에서 쓰다 만 글');
    await page.waitForTimeout(800);
    await again();
    await openManager(page);
    await openBody('성격');
    const saveBody = async () => { await pmButton(/^저장$/).click(); await page.waitForTimeout(400); return field.inputValue(); };
    const afterSave = [await saveBody(), await saveBody()];
    const saved = await record();
    const pastTexts = (saved.history[saved.activePicks.s2] ?? []).map(entry => entry.text);
    expect(`${label}: a body typed on in two places is saved as shown, and the other text joins its history`,
        afterSave.every(text => text === '항목에서 이어 쓴 긴 글') && saved.variants.s2.find(choice => choice.id === saved.activePicks.s2).text === '항목에서 이어 쓴 긴 글' && pastTexts.includes('전문에서 쓰다 만 글'), { afterSave, pastTexts });

    /* A joined text taken up again with another choice on by then: it goes to the ones it was made of */
    await full();
    await inManager('.pm-full-views .pm-manager-btn', { hasText: /^전문$/ }).click();
    await page.waitForTimeout(250);
    await raw.fill(`제목 위에 잘못 친 줄\n${(await raw.inputValue()).replace('본문 5', '본문 5 고친 글')}`);
    await page.waitForTimeout(800);
    await again();
    const textsOf = async id => Object.fromEntries((await record()).variants[id].map(choice => [choice.id, choice.text]));
    const looks = await textsOf('s1');
    await change("p.activePicks.s1 = p.variants.s1.find(choice => choice.id !== p.activePicks.s1).id;");
    await openManager(page);
    await full();
    await raw.fill((await raw.inputValue()).replace('제목 위에 잘못 친 줄\n', ''));
    await inManager('[data-pm-full-save]').click();
    await page.waitForTimeout(400);
    expect(`${label}: a joined text taken up again changes only what was typed in it`,
        JSON.stringify(await textsOf('s1')) === JSON.stringify(looks) && (await textsOf('x5')).x5a === '본문 5 고친 글', { before: looks, after: await textsOf('s1'), typed: await textsOf('x5') });

    expect(`${label}: 0.6.2 typing scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* Whom and what a chat opens with: chats passed through, renamed, locked to several, and a persona named again */
async function release062Opening(width, label) {
    const { browser, page, errors, active, change, described, openChat } = await chatFixture(width);
    const BOB = '1700000000001-bob.png';
    const CAROL = '1700000000002-carol.png';
    const inUse = () => page.evaluate(() => window.SillyTavern.getContext().name1);
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(([, text]) => text));
    // The messages of the chat opened next: nobody's yet but the greeting, or the last one sent by `avatar`.
    const written = avatar => page.evaluate(file => {
        const { chat } = window.SillyTavern.getContext();
        chat.splice(0, chat.length, { name: 'Char', is_user: false, mes: '왔어?' });
        if (file) chat.push({ name: 'x', is_user: true, mes: '응, 왔어.', force_avatar: `/thumbnail?type=persona&file=${encodeURIComponent(file)}` });
    }, avatar);
    const store = (id, data) => page.evaluate(([name, value]) => { (window.__chatStore ??= {})[`Char - ${name}`] = value; }, [id, data]);
    // As SillyTavern puts a persona on.
    const putOn = avatar => page.evaluate(async file => { window.__selectAvatar(file); await window.__emit('PERSONA_CHANGED', file); }, avatar);
    // Some time later, a persona chosen before a chat opened is no longer meant for it.
    const later = () => page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 16000; });
    const keeps = (version, picks) => ({ 'persona-manager': { combo: { [ALICE]: { picks, versionId: version, saved: true } } } });
    await page.evaluate(() => { window.__switchTells = true; });

    /* A chat only passed through on the way to a new one: neither its version nor its persona comes along */
    await change("p.versions[2].characters = ['char.png']; p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
    await store('o1', { integrity: 'one', ...keeps('v2', { s1: 'a2', s2: 'b1' }) });
    await store('o2', { integrity: 'two' });
    await written(ALICE);
    await said();
    await openChat('Char - o1', 0);
    const passed = [await active()];
    // So is one with its greeting only that keeps a version.
    await store('o1b', { integrity: 'one b', ...keeps('v2', { s1: 'a2', s2: 'b1' }) });
    await written(null);
    await openChat('Char - o1b', 0);
    passed.push(await active());
    await openChat('Char - o2', 0);
    const begun = await active();
    await page.waitForTimeout(700);
    const notices = await said();
    expect(`${label}: a chat begun is on its version as it opens, and one passed through leaves nothing`,
        passed.join() === '평소,평소' && begun === '외출' && await active() === '외출' && !notices.some(text => /변신/.test(text)), { passed, begun, then: await active(), notices });

    /* A script that opens a chat and asks for a reply does not outrun the version */
    await store('o3', { integrity: 'three', ...keeps('v2', { s1: 'a2', s2: 'b1' }) });
    await written(ALICE);
    await openChat('Char - o3', 0);
    await page.evaluate(() => window.__emit('GENERATION_STARTED', 'normal', {}, true));
    const counted = await active();
    await page.evaluate(() => window.__emit('GENERATION_STARTED', 'normal', {}, false));
    const asked = await active();
    expect(`${label}: a reply asked for as a chat opens has the chat's version`, counted === '외출' && asked === '변신', { counted, asked });
    await change('delete p.versions[2].characters;');

    /* The chat renamed, and another persona deleted elsewhere: SillyTavern puts the default one on, the chat's comes back */
    await store('o4', { integrity: 'four' });
    await written(BOB);
    await openChat('Char - o4', 900);
    const opened = await inUse();
    await page.evaluate(async alice => {
        // Loaded again under the new name, with the default persona on, and told of after that.
        window.__chatId = 'Char - o4b';
        window.__selectAvatar(alice);
        await window.__emit('PERSONA_CHANGED', alice);
        await window.__emit('CHAT_CHANGED', 'Char - o4b');
        await window.__emit('CHAT_RENAMED', { oldFileName: 'Char - o4.jsonl', newFileName: 'Char - o4b.jsonl' });
    }, ALICE);
    await page.waitForTimeout(900);
    const renamed = await inUse();
    await page.evaluate(async alice => {
        await window.__emit('PERSONA_DELETED', { avatarId: 'gone.png', name: 'Gone' });
        window.__selectAvatar(alice);
        await window.__emit('PERSONA_CHANGED', alice);
    }, ALICE);
    await page.waitForTimeout(900);
    expect(`${label}: the persona of a chat stays when the chat is renamed or another persona deleted`, opened === 'Bob' && renamed === 'Bob' && await inUse() === 'Bob', { opened, renamed, then: await inUse() });
    // Put on by hand, the default one is what the user wants.
    await putOn(ALICE);
    await page.waitForTimeout(500);
    expect(`${label}: the default persona chosen by hand stays`, await inUse() === 'Alice', await inUse());

    /* A chat of the recent list on a slow server, opened behind the character's last one: its file is there while
       SillyTavern still waits for the list of pictures, and then it puts the default persona on */
    await later();
    await store('p1', { integrity: 'passed' });
    await written(null);
    await openChat('Char - p1', 0);
    await written(BOB);
    const chosen = await page.evaluate(async alice => {
        window.__chatId = 'Char - p2';
        window.__chatMetadata.integrity = 'meant';
        await new Promise(resolve => setTimeout(resolve, 500));
        const early = window.SillyTavern.getContext().name1;
        if (early !== 'Alice') {
            window.__selectAvatar(alice);
            await window.__emit('PERSONA_CHANGED', alice);
        }
        await window.__emit('CHAT_CHANGED', 'Char - p2');
        return early;
    }, ALICE);
    await page.waitForTimeout(900);
    expect(`${label}: a chat is looked at once SillyTavern has chosen its persona`, chosen === 'Alice' && await inUse() === 'Bob', { chosen, then: await inUse() });
    await putOn(ALICE);
    await page.waitForTimeout(400);

    /* A persona put on in a chat without writing as it: some time later the chat opens as its last sender again */
    await store('r1', { integrity: 'only looked at' });
    await store('r2', { integrity: 'nobody wrote' });
    await later();
    await written(BOB);
    await openChat('Char - r1', 900);
    const lookedAt = await inUse();
    await putOn(ALICE);
    await later();
    await written(null);
    await openChat('Char - r2', 700);
    const between = await inUse();
    await written(BOB);
    await openChat('Char - r1', 900);
    expect(`${label}: a persona put on in a chat that nothing was written as gives way at a later opening`, lookedAt === 'Bob' && between === 'Alice' && await inUse() === 'Bob', { lookedAt, between, then: await inUse() });
    await putOn(ALICE);
    await page.waitForTimeout(400);

    /* A reply asked for by a script right after the chat is opened waits for the chat's persona */
    await later();
    await store('p3', { integrity: 'scripted' });
    await written(BOB);
    await openChat('Char - p3', 0);
    const replying = await page.evaluate(async () => { await window.__emit('GENERATION_STARTED', 'normal', {}, false); return window.SillyTavern.getContext().name1; });
    expect(`${label}: a reply asked for as a chat opens has the chat's persona`, replying === 'Bob', replying);

    /* Two branches of one chat under the number they share, as SillyTavern before 1.20.1 made them */
    await later();
    for (const id of ['b1', 'b2']) await store(id, { integrity: 'shared', main_chat: 'Char - o1' });
    await written(BOB);
    await openChat('Char - b1', 900);
    const firstBranch = await inUse();
    await written(CAROL);
    await openChat('Char - b2', 900);
    expect(`${label}: each of two branches opens as the persona it was written by`, firstBranch === 'Bob' && /^Carol/.test(await inUse()), { firstBranch, then: await inUse() });

    /* The persona in use deleted in SillyTavern itself: the first there is comes on for it, then the default one, chosen
       by nobody */
    const ownDeleted = files => page.evaluate(async list => {
        window.__selectAvatar('');
        window.__setName1('Nobody');
        await window.__emit('PERSONA_DELETED', { avatarId: 'gone.png', name: 'Gone' });
        for (const file of list) {
            window.__selectAvatar(file);
            await window.__emit('PERSONA_CHANGED', file);
        }
    }, files);
    await later();
    await ownDeleted([CAROL, ALICE]);
    const instead = await inUse();
    await store('p4', { integrity: 'after a delete' });
    await written(BOB);
    await openChat('Char - p4', 900);
    expect(`${label}: a chat opened after the persona in use was deleted has its own persona`, instead === 'Alice' && await inUse() === 'Bob', { instead, then: await inUse() });
    // And one picked by hand right after a delete stays, over the default one that had come on.
    await later();
    await ownDeleted([ALICE]);
    await store('p5', { integrity: 'picked behind a delete' });
    await written(null);
    await openChat('Char - p5', 700);
    await putOn(BOB);
    await page.waitForTimeout(700);
    expect(`${label}: a persona picked right after another one was deleted stays`, await inUse() === 'Bob', await inUse());
    await putOn(ALICE);
    await page.waitForTimeout(400);

    /* Named again though it is on already, just before a chat opens; and one auto-locked where it was chosen */
    await later();
    await openPanel(page);
    await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Alice' }).first().click();
    await page.waitForTimeout(300);
    if (await page.locator('#pm-quickbar-panel').count()) await page.keyboard.press('Escape');
    await store('o5', { integrity: 'five' });
    await written(BOB);
    await openChat('Char - o5', 900);
    const again = await inUse();
    await putOn(CAROL);
    await page.evaluate(carol => { window.__chatMetadata.persona = carol; }, CAROL);
    await store('o6', { integrity: 'six' });
    await openChat('Char - o6', 900);
    expect(`${label}: a persona named again, or locked by itself where it was chosen, is kept in the chat opened next`, again === 'Alice' && /^Carol/.test(await inUse()), { again, then: await inUse() });

    /* Several personas locked to the character: SillyTavern has asked, and the answer stays */
    await later();
    await later();
    await page.evaluate(([alice, carol]) => {
        const power = window.SillyTavern.getContext().powerUserSettings;
        power.persona_allow_multi_connections = true;
        power.persona_descriptions[carol] ??= { description: '' };
        for (const file of [alice, carol]) power.persona_descriptions[file].connections = [{ type: 'character', id: 'char.png' }];
    }, [ALICE, CAROL]);
    await store('o7', { integrity: 'seven' });
    await openChat('Char - o7', 900);
    expect(`${label}: the persona chosen in SillyTavern's own question stays`, /^Carol/.test(await inUse()), await inUse());
    await page.evaluate(() => {
        const power = window.SillyTavern.getContext().powerUserSettings;
        power.persona_allow_multi_connections = false;
        for (const entry of Object.values(power.persona_descriptions)) delete entry.connections;
    });

    /* The list alone renamed first, and the chat after it: the messages follow with the chat */
    await putOn(ALICE);
    await store('o8', { integrity: 'eight' });
    await written(ALICE);
    await page.evaluate(() => { window.SillyTavern.getContext().chat[1].name = 'Alice'; });
    await openChat('Char - o8', 700);
    await page.evaluate(async alice => {
        const { applyPersonaName } = await import('/ext/modules/quickbar.js');
        await applyPersonaName(alice, '앨리스', { toChat: false });
        window.__between = window.SillyTavern.getContext().chat[1].name;
        await applyPersonaName(alice, '앨리스');
    }, ALICE);
    const names = await page.evaluate(() => [window.__between, window.SillyTavern.getContext().chat[1].name, window.SillyTavern.getContext().name1]);
    expect(`${label}: messages take a name the list had before the chat`, JSON.stringify(names) === '["Alice","앨리스","앨리스"]', names);

    /* A name registered for one language keeps the present one for its own, and a rename by hand goes with it */
    const registered = () => page.evaluate(alice => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].names ?? null, ALICE);
    await openManager(page);
    await page.locator('#pm-manager-panel .pm-manager-rowname', { hasText: '언어별 이름' }).first().click();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__popupAnswers.push('Alice'); });
    await page.locator('#pm-manager-panel .pm-manager-nameedit', { hasText: '영어' }).click();
    await page.waitForTimeout(300);
    const both = await registered();
    await page.evaluate(alice => window.__emit('PERSONA_RENAMED', { avatarId: alice, oldName: '앨리스', newName: '앨리사' }), ALICE);
    await page.waitForTimeout(150);
    const followed = await registered();
    // The automatic rule's own rename, from one registered name to another, changes neither.
    await page.evaluate(alice => window.__emit('PERSONA_RENAMED', { avatarId: alice, oldName: '앨리사', newName: 'Alice' }), ALICE);
    await page.waitForTimeout(150);
    expect(`${label}: a name registered keeps the present one for its language, and one given by hand takes its place`,
        JSON.stringify([both, followed, await registered()]) === '[{"en":"Alice","ko":"앨리스"},{"en":"Alice","ko":"앨리사"},{"en":"Alice","ko":"앨리사"}]', { both, followed, then: await registered() });
    // Only one registered, by an earlier version: the present name is kept as that one comes on.
    await page.evaluate(async alice => {
        const { names } = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice];
        delete names.en;
        await window.__emit('PERSONA_RENAMED', { avatarId: alice, oldName: 'Alice', newName: names.ko });
    }, ALICE);
    await page.waitForTimeout(150);
    expect(`${label}: the present name is kept for its language as the only one registered comes on`, JSON.stringify(await registered()) === '{"ko":"앨리사","en":"Alice"}', await registered());
    await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: /^닫기$/ }).first().click();
    await page.waitForTimeout(250);

    /* A version written over by two taps in a row goes back to what it was */
    await change("p.activeVersionId = 'v2'; p.activePicks = { s1: 'a2', s2: 'b2' };");
    await openPanel(page, { tools: false });
    await ensureOpen(page, '버전');
    const row = page.locator('#pm-quickbar-panel .pm-quickbar-vrow', { hasText: '평소' });
    await row.locator('.pm-quickbar-vmore').click();
    await page.waitForTimeout(150);
    const write = page.locator('#pm-quickbar-panel .pm-quickbar-vtools button', { hasText: '덮어쓰기' });
    await write.click();
    await page.waitForTimeout(250);
    await write.click();
    await page.waitForTimeout(250);
    const picksOf = () => page.evaluate(alice => window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[alice].versions[0].picks, ALICE);
    const over = await picksOf();
    await versionAct(page, 'undo').click();
    await page.waitForTimeout(300);
    expect(`${label}: a version written over twice goes back to what it was before the first time`, over.s2 === 'b2' && JSON.stringify(await picksOf()) === '{"s1":"a1","s2":"b1"}', { over, back: await picksOf() });
    await page.keyboard.press('Escape');

    /* An item left out in a chat, and written on there in a later opening */
    await store('q1', { integrity: 'left out' });
    await store('q2', { integrity: 'with it' });
    await written(ALICE);
    await openChat('Char - q1', 700);
    await change("p.variants.s2.push({ id: 'b9', label: '미사용', text: '' }); p.activePicks = { s1: 'a1', s2: 'b9' };");
    const elsewhere = async () => {
        await openChat('Char - q2', 700);
        await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
        await openChat('Char - q1', 700);
        return described();
    };
    const out = await elsewhere();
    await change("Object.assign(p.variants.s2.find(choice => choice.id === 'b9'), { label: '새 선택지', text: '다시 쓴 성격' });");
    const back = await elsewhere();
    expect(`${label}: a text written for an item left out in a chat is still in when the chat is opened again`, !/성격/.test(out) && /다시 쓴 성격/.test(back), { out, back });
    // An item added there is no choice, and leaving it out then is one.
    await elsewhere();
    await change("p.sections.push({ id: 's9', name: '취미' }); p.variants.s9 = [{ id: 'k1', label: '기본', text: '독서' }, { id: 'k2', label: '미사용', text: '' }]; p.activePicks = { ...p.activePicks, s9: 'k1' };");
    const added = await described();
    await change("p.activePicks = { ...p.activePicks, s9: 'k2' };");
    await openChat('Char - q2', 700);
    await change("p.activePicks = { ...p.activePicks, s9: 'k1' };");
    await openChat('Char - q1', 700);
    expect(`${label}: an item added in a chat opened again, and left out there, stays out in it`, /취미/.test(added) && !/취미/.test(await described()), { added, then: await described() });

    expect(`${label}: 0.6.2 opening scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* 0.6.3: a folded group folds once more, its line gone too. */
async function release063(width, label) {
    const { browser, page, errors, change } = await chatFixture(width);
    const setting = key => page.evaluate(name => window.SillyTavern.getContext().extensionSettings['persona-manager'].settings[name], key);
    const shot = name => page.screenshot({ path: path.join(OUT, `${label}-063-${name}.png`) });
    const tap = async title => { await foldOf(page, title).click(); await page.waitForTimeout(250); };
    // What is seen of a group: its rows, its line, its mark, and what aria says.
    const seen = (title, rows, line) => page.evaluate(([name, inRows, inLine]) => {
        const panel = document.getElementById('pm-quickbar-panel');
        const head = panel.querySelector(`[data-pm-tap="${name}"]`);
        return [panel.querySelectorAll(inRows).length > 0, panel.querySelectorAll(inLine).length > 0, head.querySelector('[aria-hidden]').textContent, head.getAttribute('aria-expanded')].join();
    }, [title, rows, line]);
    const GROUPS = {
        '버전': ['.pm-quickbar-vrow', '.pm-quickbar-vchips', 'quickVersion'],
        '언어별 이름': ['.pm-quickbar-namerow', '.pm-quickbar-nchips', 'quickNames'],
        '페르소나': ['[data-pm-roster-list]', '.pm-quickbar-recent', 'quickRoster'],
    };
    await change("p.names = { ko: '앨리스', en: 'Alice' };");
    await page.evaluate(async bob => {
        const state = await import('/ext/modules/state.js');
        state.getRoot().lastUsed = { [bob]: Date.now() };
        for (const key of ['quickVersionOpen', 'quickNamesOpen', 'quickRosterOpen']) state.writeSetting(key, true);
    }, '1700000000001-bob.png');
    await openPanel(page, { tools: false });
    for (const [title, [rows, line, key]] of Object.entries(GROUPS)) {
        const steps = [await seen(title, rows, line)];
        for (let i = 0; i < 3; i++) { await tap(title); steps.push(await seen(title, rows, line)); }
        // The recent personas stand over an open list as well, in a line of their own.
        const open = `true,${title === '페르소나'},−,true`;
        expect(`${label}: ${title} folds to its line, then to its title, and opens whole`,
            JSON.stringify(steps) === JSON.stringify([open, 'false,true,−,false', 'false,false,+,false', open]), steps);
        await tap(title);
        await tap(title);
        expect(`${label}: ${title} folded to its title is stored so`, await setting(`${key}Open`) === false && await setting(`${key}Line`) === false);
    }
    await shot('titles');
    const tall = () => page.evaluate(() => { const box = document.querySelector('#pm-quickbar-panel > .pm-scroll'); return { needs: box.scrollHeight, chips: box.querySelectorAll('.pm-quickbar-chips .pm-quickbar-chip').length }; });
    const small = await tall();
    // Shut and opened again, and drawn anew, the lines stay away.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await openPanel(page, { tools: false });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('pm:changed')));
    await page.waitForTimeout(200);
    const again = await tall();
    expect(`${label}: groups folded to their titles stay so when the panel opens again`, small.chips === 0 && again.chips === 0 && again.needs === small.needs, { small, again });
    // 검색 opens the list for this panel, whatever is stored.
    await page.locator('#pm-quickbar-panel .pm-quickbar-rostertop button', { hasText: /^검색$/ }).click();
    await page.waitForTimeout(250);
    expect(`${label}: 검색 opens a list folded to its title`, await page.locator('[data-pm-roster-list]').count() === 1 && await setting('quickRosterLine') === false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await page.locator('#pm-quickbar-panel').count()) await page.keyboard.press('Escape');
    // With nothing for a line there is no step for it.
    await change('p.names = {};');
    await openPanel(page, { tools: false });
    const empty = [];
    for (let i = 0; i < 3; i++) { empty.push(await foldOf(page, '언어별 이름').getAttribute('aria-expanded')); await tap('언어별 이름'); }
    expect(`${label}: a group without names opens and folds in one tap each`, empty.join() === 'false,true,false', empty);
    expect(`${label}: 0.6.3 scenes raise no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

/* The rest of what 0.6.2 changed: on the screens, around chats and deletes, and with a readable personas.js */
async function release062Screens(width, label) {
    const { browser, page, errors, record, active, described, change, openChat, kept } = await chatFixture(width);
    const BOB = '1700000000001-bob.png';
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(([, text]) => text));
    const inManager = (selector, options) => page.locator(`#pm-manager-panel ${selector}`, options);
    const pmButton = text => inManager('.pm-manager-btn', { hasText: text }).first();
    const section = name => inManager('[data-pm-section]', { hasText: name }).first();
    const tab = async name => { await inManager('.pm-manager-tab', { hasText: new RegExp(`^${name}$`) }).click(); await page.waitForTimeout(300); };
    const top = () => page.evaluate(() => { const s = document.querySelector('#pm-manager-panel > .pm-scroll'); return { top: Math.round(s.scrollTop), end: Math.round(s.scrollHeight - s.clientHeight) }; });
    const scrollTo = y => page.evaluate(v => { document.querySelector('#pm-manager-panel > .pm-scroll').scrollTop = v; }, y);
    const close = async () => { await inManager('.pm-manager-btn', { hasText: /^닫기$/ }).first().click(); await page.waitForTimeout(300); };
    const check = async (words, run) => { let result; try { result = await run(); } catch (e) { result = String(e.message).split('\n')[0]; } expect(`${label}: ${words}`, result === true, result); };
    await page.evaluate(() => {
        const real = window.SillyTavern.getContext;
        window.SillyTavern.getContext = () => {
            const ctx = real();
            const ask = ctx.callGenericPopup;
            ctx.callGenericPopup = (message, type, initial, options) => {
                if (type === 2) {
                    const input = document.createElement('textarea'); input.value = initial; input.setSelectionRange(0, 0);
                    options?.onOpen?.({ mainInput: input }); window.__marked = input.selectionEnd - input.selectionStart;
                }
                return ask(message, type, initial, options);
            };
            ctx.getWorldInfoNames = () => Array.from({ length: 15 }, (_, i) => `책 ${i + 1}`);
            return ctx;
        };
    });

    await check("the body open as the manager was closed is open again", async () => {
        await openManager(page);
        await section('성격').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click(); await page.waitForTimeout(250);
        await close();
        await openManager(page);
        const open = await inManager('.pm-manager-editorhead').allInnerTexts();
        await pmButton(/^접기$/).click().catch(() => {}); await page.waitForTimeout(200);
        return open[0] === '성격 · 하나' || { open };
    });
    await check("an offered name is marked, so typing takes its place", async () => {
        await section('성격').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click(); await page.waitForTimeout(250);
        await page.evaluate(() => { window.__popupAnswers.push(null); });
        await pmButton('새 선택지로 저장').click(); await page.waitForTimeout(300);
        const marked = await page.evaluate(() => window.__marked);
        await pmButton(/^접기$/).click(); await page.waitForTimeout(200);
        return marked === '선택지 2'.length || { marked };
    });
    await check("what is typed is stored as the page is hidden", async () => {
        await section('성격').locator('.pm-manager-itempick .pm-manager-btn', { hasText: '편집' }).click(); await page.waitForTimeout(250);
        const stored = await page.evaluate(() => {
            const area = document.querySelector('#pm-manager-panel .pm-manager-editor-text');
            area.value = '전화가 와서 멈춘 글'; area.dispatchEvent(new Event('input', { bubbles: true }));
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.visibilityState;
            return Object.keys(localStorage).filter(key => key.startsWith('persona-manager-draft:')).map(key => JSON.parse(localStorage.getItem(key)).text);
        });
        await page.waitForTimeout(700);
        await page.evaluate(() => { const area = document.querySelector('#pm-manager-panel .pm-manager-editor-text'); area.value = '조용함'; area.dispatchEvent(new Event('input', { bubbles: true })); });
        await page.waitForTimeout(700);
        await pmButton(/^접기$/).click(); await page.waitForTimeout(200);
        return stored[0] === '전화가 와서 멈춘 글' || { stored };
    });
    await check("the full text shows a body changed elsewhere, and emptied there it is gone from the prompt", async () => {
        await pmButton('전문 편집').click(); await page.waitForTimeout(300);
        await inManager('.pm-full-text').first().fill('갈색 머리, 안경');
        await page.evaluate(() => document.activeElement.blur());
        await change("p.variants.s2[0].text = '다른 탭에서 고친 글';");
        await page.waitForTimeout(300);
        const shown = await inManager('.pm-full-text').nth(1).inputValue();
        // Emptied, it is a change to save, and saved it is gone from the prompt.
        await inManager('.pm-full-text').nth(1).fill('');
        await inManager('[data-pm-full-save]').click(); await page.waitForTimeout(400);
        const text = await described();
        await pmButton('목록으로').click(); await page.waitForTimeout(250);
        await change("p.variants.s2[0].text = '조용함'; p.variants.s1[1].text = '갈색 머리';");
        return (shown === '다른 탭에서 고친 글' && !/다른 탭/.test(text)) || { shown, text };
    });
    await check("the linked world info is marked in its list, on a row found during a search and back on its own after it", async () => {
        await page.evaluate(alice => { window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].lorebook = '책 14'; document.dispatchEvent(new CustomEvent('pm:changed')); }, ALICE);
        await pmButton(/^설정$/).click(); await page.waitForTimeout(200);
        await inManager('.pm-manager-rowname', { hasText: '배치' }).first().click(); await page.waitForTimeout(250);
        await page.evaluate(() => {
            window.__popupAnswers.push(() => {
                const box = window.__lastPopup.message;
                const names = keep => [...box.querySelectorAll('.pm-choices-row')].filter(keep).map(row => row.querySelector('.pm-choices-name').firstChild.textContent);
                const marked = () => names(row => row.querySelector('input').checked);
                const at = { first: marked() };
                const search = box.querySelector('.pm-choices-search');
                search.value = '책 3'; search.dispatchEvent(new Event('input'));
                Object.assign(at, { shown: names(row => !row.hidden), then: marked() });
                search.value = ''; search.dispatchEvent(new Event('input'));
                at.back = marked();
                // The row the search has marked, tapped: that is a pick, though the mark was there.
                search.value = '책 3'; search.dispatchEvent(new Event('input'));
                box.querySelector('input:checked').click();
                search.value = ''; search.dispatchEvent(new Event('input'));
                at.tapped = marked();
                [...box.querySelectorAll('.pm-choices-row')].find(row => row.textContent === '책 14').querySelector('input').click();
                window.__list = at;
                // Agreed to as it stands.
                return true;
            });
        });
        await inManager('.pm-manager-valuerow', { hasText: '월드인포' }).locator('.pm-manager-btn').first().click(); await page.waitForTimeout(500);
        const list = await page.evaluate(() => window.__list);
        const lorebook = await page.evaluate(alice => window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].lorebook, ALICE);
        await pmButton(/^설정$/).click(); await page.waitForTimeout(200);
        return (list?.first[0] === '책 14' && lorebook === '책 14' && list.shown.length < 15 && list.shown.includes('책 3') && list.shown.includes(list.then[0]) && list.back[0] === '책 14' && list.tapped[0] === list.then[0]) || { list, lorebook };
    });

    await check("a search in the edit tab lists the choices found and no others", async () => {
        await pmButton(/^검색$/).click(); await page.waitForTimeout(200);
        await inManager('.pm-search-input').fill('활발'); await page.waitForTimeout(300);
        const rows = await inManager('.pm-manager-variantrow').allInnerTexts();
        await pmButton('검색 닫기').click(); await page.waitForTimeout(200);
        return (rows.length === 1 && /활발함/.test(rows[0])) || { rows };
    });
    await check("a choice's long name stands beside its check mark, in line with the others", async () => {
        const label = (await record()).variants.s2[0].label;
        await change("p.variants.s2[0].label = value;", '차분하고 조용한 겨울 도서관 사서의 아주 긴 모습');
        await section('성격').locator('.pm-manager-rowname').first().click(); await page.waitForTimeout(300);
        const lefts = await inManager('.pm-manager-variantrow .pm-manager-name').evaluateAll(names => names.map(name => Math.round(name.getBoundingClientRect().left)));
        await section('성격').locator('.pm-manager-rowname').first().click(); await page.waitForTimeout(200);
        await change("p.variants.s2[0].label = value;", label);
        return (lefts.length > 1 && new Set(lefts).size === 1) || { lefts };
    });
    await check("a list to choose from keeps a row in view on a phone held sideways", async () => {
        await page.setViewportSize({ width: 740, height: 260 });
        const height = await page.evaluate(() => {
            const list = document.createElement('div');
            list.className = 'pm-choices-list';
            list.style.setProperty('--pm-choices-height', '300px');
            document.body.append(list);
            const seen = list.clientHeight;
            list.remove();
            return seen;
        });
        await page.setViewportSize({ width, height: 860 });
        await page.waitForTimeout(200);
        return height >= 40 || { height };
    });
    await check("a copy is refused the name of another persona, before anything is made", async () => {
        // The name of another persona, offered to a copy.
        await inManager('.pm-manager-rowname', { hasText: '페르소나' }).first().click(); await page.waitForTimeout(250);
        await said();
        await page.evaluate(() => { window.__duplicateWorks = true; window.__popupAnswers.push('Bob'); });
        await pmButton('새 페르소나로 복제').click(); await page.waitForTimeout(1500);
        const now = { names: await page.evaluate(() => Object.values(window.SillyTavern.getContext().powerUserSettings.personas)), said: await said() };
        await page.evaluate(() => { window.__duplicateWorks = false; });
        await inManager('.pm-manager-rowname', { hasText: '페르소나' }).first().click(); await page.waitForTimeout(200);
        return (now.names.length === 3 && now.said.some(text => text === '이미 있는 이름: "Bob"')) || now;
    });
    await check("[수정] stands under a selection that ends at the pinned buttons", async () => {
        await change("p.variants.s2[0].text = Array.from({ length: 60 }, (_, i) => '줄 ' + (i + 1) + ' 조용한 사람').join('\\n');");
        await tab('버전'); await pmButton('일부 수정 후 새 버전 저장').click(); await page.waitForTimeout(400);
        const place = await page.evaluate(async () => {
            const scroll = document.querySelector('#pm-manager-panel > .pm-scroll');
            const text = [...document.querySelectorAll('#pm-manager-panel .pm-revise-text')].at(-1).firstChild;
            const range = document.createRange();
            range.setStart(text, text.data.indexOf('줄 40 ')); range.setEnd(text, text.data.indexOf('\n', text.data.indexOf('줄 41 ')));
            // Two lines that end right over the pinned buttons.
            scroll.scrollTop += range.getBoundingClientRect().bottom - document.querySelector('#pm-manager-panel .pm-manager-editorfoot').getBoundingClientRect().top + 3;
            await new Promise(resolve => setTimeout(resolve, 200));
            const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
            await new Promise(resolve => setTimeout(resolve, 900));
            const popup = document.querySelector('#pm-manager-panel .pm-revise-popup');
            const under = Math.round(popup.getBoundingClientRect().top - range.getBoundingClientRect().bottom);
            selection.removeAllRanges();
            return { hidden: popup.classList.contains('pm-hidden'), under };
        });
        await pmButton('목록으로').click(); await page.waitForTimeout(250);
        await change("p.variants.s2[0].text = '조용함';"); await tab('편집');
        return (!place.hidden && place.under >= 0) || place;
    });

    await change("for (let i = 3; i < 40; i++) { p.sections.push({ id: 'x' + i, name: '항목 ' + i }); p.variants['x' + i] = [{ id: 'x' + i + 'a', label: '기본', text: '본문 ' + i, updatedAt: 1 }]; p.activePicks['x' + i] = 'x' + i + 'a'; }");
    await page.waitForTimeout(300);
    await check("the open tab tapped twice leads on to the end", async () => {
        await scrollTo(600); await page.waitForTimeout(700);
        const button = inManager('.pm-manager-tab', { hasText: /^편집$/ });
        await button.click(); await page.waitForTimeout(120); await button.click(); await page.waitForTimeout(300);
        const at = await top();
        await page.waitForTimeout(600);
        return at.top >= at.end - 2 || at;
    });
    await check("opened again the screen shows the row it was left at", async () => {
        const first = () => page.evaluate(() => { const s = document.querySelector('#pm-manager-panel > .pm-scroll'); const edge = s.getBoundingClientRect().top; return [...s.querySelectorAll('[data-pm-section]')].find(node => node.getBoundingClientRect().bottom > edge + 1)?.querySelector('.pm-manager-name')?.textContent; });
        await scrollTo(0); await pmButton(/^설정$/).click(); await page.waitForTimeout(250);
        await scrollTo(900); await page.waitForTimeout(250);
        const left = await first();
        await close();
        await openManager(page); await page.waitForTimeout(200);
        return (await first()) === left || { left, back: await first() };
    });
    await check("Shift with an arrow scrolls nothing, an arrow scrolls from a tab as well", async () => {
        await scrollTo(300); await page.waitForTimeout(150);
        await page.evaluate(() => document.getElementById('pm-manager-host').focus());
        await page.keyboard.press('Shift+ArrowDown'); await page.waitForTimeout(150);
        const shift = (await top()).top;
        await page.evaluate(() => document.querySelector('#pm-manager-panel .pm-manager-tab-active').focus());
        await page.keyboard.press('ArrowDown'); await page.waitForTimeout(150);
        const down = (await top()).top;
        return (shift === 300 && down === 340) || { shift, down };
    });
    await check("마지막 brings the last row of a page longer than the view", async () => {
        await change("p.versions = Array.from({ length: 40 }, (_, i) => ({ id: 'w' + i, name: '버전 ' + (i + 1), picks: { ...p.activePicks }, tags: [], assetSelection: null, avatarAsset: null, updatedAt: 1 })); p.activeVersionId = 'w0';");
        await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('pageSizeVersions', 20));
        await tab('버전');
        await inManager('.pm-pager .pm-quickbar-btn', { hasText: '마지막' }).click(); await page.waitForTimeout(350);
        const last = await page.evaluate(() => { const rows = [...document.querySelectorAll('#pm-manager-panel .pm-manager-version')]; const row = rows.at(-1).getBoundingClientRect(); const pager = document.querySelector('#pm-manager-panel .pm-pager').getBoundingClientRect(); return { name: rows.at(-1).querySelector('.pm-manager-name').textContent, below: Math.round(row.bottom), pager: Math.round(pager.top), top: Math.round(row.top) }; });
        return (last.name === '버전 40' && last.top > 0 && last.below <= last.pager + 2) || last;
    });
    await check("another choice's history opens at its top", async () => {
        await change("p.history = { x3a: Array.from({ length: 40 }, (_, i) => ({ at: 1000 + i, text: '이전 글 ' + i })), x4a: Array.from({ length: 40 }, (_, i) => ({ at: 500 + i, text: '다른 글 ' + i })) };");
        await tab('이력'); await scrollTo(400); await page.waitForTimeout(200);
        await inManager('.pm-manager-pickrow select').selectOption('x4a'); await page.waitForTimeout(350);
        const at = await top();
        return at.top === 0 || at;
    });
    await check("the asset tab opens where it was left, once its list is there", async () => {
        await page.evaluate(() => { window.__spriteFiles['persona_1700000000000-alice'] = Array.from({ length: 60 }, (_, i) => `그림 ${i + 1}.png`); window.__spriteDelay = 150; });
        await tab('에셋'); await page.waitForTimeout(300); await inManager('.pm-manager-btn', { hasText: '목록 새로고침' }).first().click(); await page.waitForTimeout(700);
        await scrollTo(500); await page.waitForTimeout(200);
        const left = await top();
        await close();
        await openManager(page, '에셋'); await page.waitForTimeout(700);
        const back = await top();
        await page.evaluate(() => { window.__spriteDelay = 0; });
        return (left.top === 500 && Math.abs(back.top - 500) <= 2) || { left, back };
    });
    await check("a version put on for a persona not in use stays when it is used", async () => {
        await page.evaluate(async bob => {
            const state = await import('/ext/modules/state.js');
            const p = state.adoptFor(bob);
            Object.assign(p, { headingFormat: 'none', sections: [{ id: 'a', name: '전문', untitled: true }], variants: { a: [{ id: 'a1', label: '낮', text: '낮의 밥', updatedAt: 1 }, { id: 'a2', label: '밤', text: '밤의 밥', updatedAt: 1 }] }, activePicks: { a: 'a1' }, activeVersionId: 'B1', defaultVersionId: 'B1',
                versions: [{ id: 'B1', name: '낮', picks: { a: 'a1' }, tags: [], assetSelection: null, avatarAsset: null }, { id: 'B2', name: '밤', picks: { a: 'a2' }, tags: [], assetSelection: null, avatarAsset: null }] });
            state.saveAndComposeFor(bob, { force: true });
            document.dispatchEvent(new CustomEvent('pm:changed'));
            window.__switchTells = true;
        }, BOB);
        await inManager('.pm-manager-target').first().click(); await page.waitForTimeout(300);
        await inManager('.pm-manager-personarow', { hasText: 'Bob' }).first().click(); await page.waitForTimeout(400);
        await tab('버전');
        await inManager('.pm-manager-version', { hasText: '밤' }).first().locator('.pm-manager-btn', { hasText: /^적용$/ }).click(); await page.waitForTimeout(300);
        await inManager('.pm-manager-btn', { hasText: '채팅에 사용' }).first().click(); await page.waitForTimeout(1200);
        const now = await page.evaluate(bob => { const ctx = window.SillyTavern.getContext(); return { on: ctx.name1, version: ctx.extensionSettings['persona-manager'].personas[bob].activeVersionId }; }, BOB);
        return (now.on === 'Bob' && now.version === 'B2') || now;
    });
    await check("a search begun while a persona is deleted goes on filtering", async () => {
        // The persona on screen deleted, slowly, while the next one is looked for.
        await page.evaluate(() => { window.__deleteDelay = 700; });
        await tab('편집');
        if (!(await inManager('.pm-manager-btn', { hasText: '현재 페르소나 삭제' }).count())) { await inManager('.pm-manager-rowname', { hasText: '페르소나' }).first().click(); await page.waitForTimeout(250); }
        await pmButton('현재 페르소나 삭제').click(); await page.waitForTimeout(150);
        await inManager('.pm-manager-target').first().click(); await page.waitForTimeout(250);
        if (!(await inManager('.pm-manager-picker .pm-search-input').count())) { await inManager('.pm-manager-picker .pm-manager-btn', { hasText: '검색' }).first().click(); await page.waitForTimeout(200); }
        await inManager('.pm-manager-picker .pm-search-input').fill('Carol');
        await page.waitForTimeout(1800);
        // Typed on, it goes on filtering.
        await inManager('.pm-manager-picker .pm-search-input').pressSequentially(' A'); await page.waitForTimeout(400);
        const list = { rows: await inManager('.pm-manager-personarow').count(), open: await inManager('.pm-manager-picker').count(), search: await inManager('.pm-manager-picker .pm-search-input').count() ? await inManager('.pm-manager-picker .pm-search-input').inputValue() : null, gone: await page.evaluate(bob => !(bob in window.SillyTavern.getContext().powerUserSettings.personas), BOB) };
        await page.evaluate(() => { window.__deleteDelay = 0; });
        return (list.open === 1 && list.search === 'Carol A' && list.gone && list.rows === 1) || list;
    });

    expect(`${label}: no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

async function release062Events(width, label) {
    const { browser, page, errors, record, active, described, change, openChat, kept } = await chatFixture(width);
    const BOB = '1700000000001-bob.png';
    const CAROL = '1700000000002-carol.png';
    const check = async (words, run) => { let result; try { result = await run(); } catch (e) { result = String(e.message).split('\n')[0]; } expect(`${label}: ${words}`, result === true, result); };
    const said = () => page.evaluate(() => window.__toasts.splice(0).map(toast => toast.join(': ')));
    const inUse = () => page.evaluate(() => window.SillyTavern.getContext().name1);
    const reset = () => change("Object.assign(p, { variants: { s1: [{ id: 'a1', label: '하나', text: '검은 머리', updatedAt: 1 }, { id: 'a2', label: '둘', text: '갈색 머리', updatedAt: 1 }], s2: [{ id: 'b1', label: '하나', text: '조용함', updatedAt: 1 }, { id: 'b2', label: '둘', text: '활발함', updatedAt: 1 }] }, activePicks: { s1: 'a2', s2: 'b1' }, activeVersionId: 'v2', versions: [['v1', '평소', 'a1', 'b1'], ['v2', '변신', 'a2', 'b1'], ['v3', '외출', 'a2', 'b2']].map(([id, name, a, b]) => ({ id, name, picks: { s1: a, s2: b }, tags: [], assetSelection: null, avatarAsset: null })) }); delete p.defaultVersionId;");
    // Waits of the extension made short, so a server that never answers is seen through.
    await page.evaluate(() => {
        const real = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => real(fn, window.__short?.includes(ms) ? 200 : ms, ...rest);
        const getContext = window.SillyTavern.getContext;
        window.SillyTavern.getContext = () => {
            const ctx = getContext();
            const run = ctx.executeSlashCommandsWithOptions;
            ctx.executeSlashCommandsWithOptions = (text, options) => (window.__hang && text.startsWith(window.__hang) ? new Promise(() => {}) : run.call(ctx, text, options));
            return ctx;
        };
    });

    await check("a version taken back is linked to the character as it is called now", async () => {
        const out = [];
        for (const [event, ...args] of [['CHARACTER_RENAMED', 'char.png', 'char2.png'], ['CHARACTER_DELETED', { id: 0, character: { avatar: 'char.png' } }]]) {
            await reset();
            await change("p.versions[2].characters = ['char.png']; p.activeVersionId = 'v2';");
            await openPanel(page, { tools: false });
            await ensureOpen(page, '버전');
            const row = page.locator('#pm-quickbar-panel .pm-quickbar-vrow', { hasText: '외출' });
            await row.locator('.pm-quickbar-vmore').click(); await page.waitForTimeout(150);
            await page.locator('#pm-quickbar-panel .pm-quickbar-vtools button', { hasText: '삭제' }).click(); await page.waitForTimeout(300);
            await page.evaluate(([type, values]) => window.__emit(type, ...values), [event, args]); await page.waitForTimeout(150);
            await versionAct(page, 'undo').click(); await page.waitForTimeout(300);
            out.push((await record()).versions.find(version => version.name === '외출')?.characters ?? null);
            await page.keyboard.press('Escape'); await page.waitForTimeout(150);
        }
        return JSON.stringify(out) === '[["char2.png"],null]' || out;
    });
    const asks = () => page.evaluate(() => window.__fetches.filter(url => url.startsWith('/api/chats/get')).length);
    const pick = async id => { await openPanel(page, { tools: false }); await page.evaluate(() => { const head = [...document.querySelectorAll('#pm-quickbar-panel .pm-quickbar-foldhead')].find(node => node.textContent.includes('항목 선택지')); if (head.getAttribute('aria-expanded') !== 'true') head.click(); }); await page.waitForTimeout(150); await page.locator('#pm-quickbar-panel [data-pm-pick-section="s2"]').selectOption(id); await page.waitForTimeout(350); await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
    await check("the server is asked after the page was left, not after a message just sent", async () => {
        await reset();
        await openChat('Char - d1');
        await page.evaluate(() => { const real = Date.now.bind(Date); window.__realNow = Date.now; Date.now = () => real() + 60000; window.__fetches.length = 0; window.__emit('MESSAGE_SENT', 99); });
        await pick('b2');
        const after = await asks();
        await page.evaluate(() => { window.__fetches.length = 0; window.dispatchEvent(new Event('focus')); });
        await pick('b1');
        const back = await asks();
        await page.evaluate(() => { Date.now = window.__realNow; });
        return (after === 0 && back === 1) || { after, back };
    });
    await check("a page that is behind saves nothing and says so", async () => {
        await page.evaluate(() => {
            window.__realFetch = window.fetch;
            window.fetch = async (url, options) => { if (!String(url).startsWith('/api/chats/get')) return window.__realFetch(url, options); return new Response(JSON.stringify([{ chat_metadata: {} }, ...window.SillyTavern.getContext().chat, { name: 'Alice', is_user: true, mes: '폰에서 보냄' }]), { status: 200 }); };
            window.__chatSaves = 0; window.dispatchEvent(new Event('focus'));
        });
        await said();
        await pick('b2');
        const state = { said: await said(), saves: await page.evaluate(() => { window.fetch = window.__realFetch; return window.__chatSaves; }) };
        return (state.saves === 0 && state.said.some(line => /다른 기기에서 이어진 채팅/.test(line))) || state;
    });
    await check("a lock to the chat is saved at once", async () => {
        await page.evaluate(() => { window.__chatSaves = 0; delete window.__chatMetadata.persona; document.dispatchEvent(new CustomEvent('pm:changed')); });
        await openPanel(page, { tools: false });
        await page.locator('#pm-quickbar-panel [data-pm-lock="chat"]').click(); await page.waitForTimeout(300);
        const saves = await page.evaluate(() => window.__chatSaves);
        await page.locator('#pm-quickbar-panel [data-pm-lock="chat"]').click(); await page.waitForTimeout(300);
        await page.keyboard.press('Escape'); await page.waitForTimeout(150);
        return saves === 1 || { saves };
    });
    await check("a choice deleted in a chat opened on its own combination is kept", async () => {
        // The chat opens on the combination it keeps; the choice in it is deleted there.
        await reset();
        await openChat('Char - k1'); await pick('b2');
        await openChat('Char - k2'); await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
        await openChat('Char - k1');
        const on = (await record()).activePicks.s2;
        await openManager(page);
        const box = page.locator('#pm-manager-panel [data-pm-section]', { hasText: '성격' }).first();
        await box.locator('.pm-manager-rowhead > .pm-manager-rowname').click(); await page.waitForTimeout(250);
        const row = box.locator('.pm-manager-variantrow', { hasText: '둘' });
        await row.locator('.pm-manager-more').click(); await page.waitForTimeout(250);
        await box.locator('.pm-manager-variantrow', { hasText: '둘' }).locator('.pm-manager-btn', { hasText: /^삭제$/ }).click(); await page.waitForTimeout(400);
        const now = { on, kept: await kept(), picks: (await record()).activePicks };
        await page.keyboard.press('Escape'); await page.waitForTimeout(250);
        return (now.on === 'b2' && now.picks.s2 === 'b1' && now.kept?.picks.s2 === 'b1') || now;
    });
    await check("a chat's combination held back by an outside edit says so", async () => {
        await reset();
        await openChat('Char - s1'); await pick('b2');
        await openChat('Char - s2'); await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
        await page.evaluate(async alice => {
            (await import('/ext/modules/state.js')).writeSetting('autoAbsorbOutside', false);
            const pu = window.SillyTavern.getContext().powerUserSettings;
            pu.persona_description = pu.persona_descriptions[alice].description = '밖에서 고친 글';
        }, ALICE);
        await said();
        await openChat('Char - s1');
        const lines = await said();
        await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('autoAbsorbOutside', true));
        return lines.some(line => line.startsWith('warning: ')) || lines;
    });
    await check("a character converted again puts its version on, and no choice's text is written over", async () => {
        await reset(); await page.waitForTimeout(300);
        await page.evaluate(async alice => {
            const ctx = window.SillyTavern.getContext();
            ctx.powerUserSettings.persona_description = ctx.powerUserSettings.persona_descriptions[alice].description = '## 외모\n검은 머리\n\n## 성격\n조용함';
            await ctx.eventSource.emit(ctx.event_types.PERSONA_CREATED, { avatarId: alice, name: 'Alice' });
        }, ALICE);
        await page.waitForTimeout(1000);
        const p = await record();
        return (p.activeVersionId === 'v1' && p.variants.s1[1].text === '갈색 머리') || { version: p.activeVersionId, texts: p.variants.s1.map(choice => choice.text) };
    });
    await check("a deleted persona is known to have no version picture on", async () => {
        const written = await page.evaluate(async bob => {
            const state = await import('/ext/modules/state.js');
            state.adoptFor(bob).avatarWritten = 'Walk';
            await window.__emit('PERSONA_DELETED', { avatarId: bob, name: 'Bob' });
            return state.getRoot().personas[bob].avatarWritten;
        }, BOB);
        return written === null || { written };
    });
    await check("a message in shuffle mode saves no settings", async () => {
        await change("p.avatarCycle = { mode: 'shuffle', files: ['Walk', '포즈 1.5'], withAvatar: false };");
        await page.waitForTimeout(400);
        const sent = await page.evaluate(async () => { const before = window.__saveCalls.length; const message = await window.__sendUserMessage('셔플'); return { saves: window.__saveCalls.length - before, picture: message.force_avatar }; });
        await change('delete p.avatarCycle;');
        return (sent.saves === 0 && /characters/.test(sent.picture)) || sent;
    });
    await check("an automatic rename gives one notice and sends no rename command", async () => {
        await page.evaluate(() => { const { chat } = window.SillyTavern.getContext(); chat.splice(0, chat.length, { name: 'Char', is_user: false, mes: '왔어? 오늘은 늦었네.' }, { name: 'Alice', is_user: true, mes: '응, 길이 막혀서 조금 늦었어.' }); });
        await change("p.names = { ko: '앨리스', en: 'Alice' };");
        await page.evaluate(async () => { (await import('/ext/modules/state.js')).writeSetting('autoLocalName', true); window.__slash.length = 0; window.__toasts.length = 0; await window.__emit('CHAT_CHANGED', window.__chatId); });
        await page.waitForTimeout(2600);
        const first = { on: await inUse(), updates: await page.evaluate(() => window.__slash.filter(text => text.startsWith('/persona-update')).length), said: (await said()).filter(line => /이름/.test(line)) };
        await page.evaluate(async () => (await import('/ext/modules/state.js')).writeSetting('autoLocalName', false));
        await page.evaluate(alice => { window.SillyTavern.getContext().powerUserSettings.personas[alice] = 'Alice'; window.__selectAvatar(alice); return window.__emit('PERSONA_CHANGED', alice); }, ALICE);
        return (first.on === '앨리스' && first.updates === 0 && first.said.length === 1) || first;
    });
    await check("a chat whose file comes late has its linked version", async () => {
        // /persona-set, then /go: the chat is named, still with the data of the one before, and its file comes after.
        await reset(); await change("p.versions[2].characters = ['char.png'];");
        await page.evaluate(() => { window.__chatMetadata.integrity = 'one'; });
        await openChat('Char - g1');
        await page.evaluate(() => { window.__chatMetadata.integrity = 'one'; });
        await page.evaluate(() => window.__emit('CHAT_CHANGED', window.__chatId)); await page.waitForTimeout(500);
        await change("p.activeVersionId = 'v1'; p.activePicks = { s1: 'a1', s2: 'b1' };");
        await page.evaluate(async alice => {
            const { chat } = window.SillyTavern.getContext();
            await window.__emit('PERSONA_CHANGED', alice);
            const messages = chat.splice(0, chat.length);
            window.__chatId = 'Char - g2';
            await new Promise(resolve => setTimeout(resolve, 500));
            for (const key of Object.keys(window.__chatMetadata)) delete window.__chatMetadata[key];
            window.__chatMetadata.integrity = 'two';
            chat.push(...messages);
            await window.__emit('CHAT_CHANGED', 'Char - g2');
        }, ALICE);
        await page.waitForTimeout(500);
        const on = await active();
        await change('delete p.versions[2].characters;');
        return on === '외출' || { on };
    });
    await check("a persona chosen while another is deleted stays", async () => {
        // Bob is deleted slowly; Carol is chosen meanwhile, and SillyTavern puts the default persona on at the end.
        await page.evaluate(alice => { window.__switchTells = true; window.__deleteDelay = 900; window.__deleteReselects = alice; window.SillyTavern.getContext().powerUserSettings.default_persona = alice; }, ALICE);
        await openPanel(page);
        await page.locator('#pm-quickbar-panel .pm-quickbar-rosterhead-controls button', { hasText: /^선택/ }).first().click(); await page.waitForTimeout(200);
        await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Bob' }).first().click(); await page.waitForTimeout(150);
        await page.evaluate(() => { window.__popupAnswers.push('페르소나까지 삭제 (복구 불가)', true); });
        await page.locator('#pm-quickbar-panel .pm-quickbar-bulkdelete').click(); await page.waitForTimeout(350);
        await page.locator('#pm-quickbar-panel .pm-quickbar-recent [data-pm-avatar], #pm-quickbar-panel [data-pm-roster-list] [data-pm-avatar]', { hasText: 'Carol' }).first().evaluate(node => node.isConnected);
        await page.evaluate(async carol => { const q = await import('/ext/modules/quickbar.js'); await q.switchToPersona(carol, 'Carol Alexandra Whitmore-Longname'); }, CAROL);
        await page.waitForTimeout(2200);
        const now = { on: await inUse(), gone: await page.evaluate(bob => !(bob in window.SillyTavern.getContext().powerUserSettings.personas), BOB) };
        await page.evaluate(() => { window.__deleteDelay = 0; window.__deleteReselects = null; });
        return (/^Carol/.test(now.on) && now.gone) || now;
    });
    // Personas made on the fly, deleted with Alice on; meanwhile runs while they go.
    const deleting = async (files, set, meanwhile) => {
        await page.evaluate(async ([alice, list, given]) => {
            const power = window.SillyTavern.getContext().powerUserSettings;
            for (const file of list) { power.personas[file] = file; power.persona_descriptions[file] = { description: '' }; }
            Object.assign(window, given);
            window.__selectAvatar(alice);
            await window.__emit('PERSONA_CHANGED', alice);
        }, [ALICE, files, set]);
        await page.waitForTimeout(300);
        const done = page.evaluate(async list => {
            window.__popupAnswers.push(true);
            return (await (await import('/ext/modules/quickbar.js')).deletePersonas(list))?.deleted.length;
        }, files);
        await meanwhile();
        const deleted = await done;
        await page.waitForTimeout(900);
        await page.evaluate(() => { window.__deleteDelay = 0; window.__listDelay = 0; window.__deleteReselects = null; });
        return { on: await inUse(), deleted };
    };
    await check("a persona chosen while SillyTavern reads its list after a delete stays", async () => {
        await page.evaluate(() => { delete window.SillyTavern.getContext().powerUserSettings.default_persona; });
        const now = await deleting(['x1.png'], { __listDelay: 900 }, async () => {
            await page.waitForTimeout(500);
            await page.evaluate(async carol => { await (await import('/ext/modules/quickbar.js')).switchToPersona(carol, 'Carol Alexandra Whitmore-Longname'); }, CAROL);
        });
        return (/^Carol/.test(now.on) && now.deleted === 1) || now;
    });
    await check("a chat opened while personas are deleted keeps the persona it was written by", async () => {
        // SillyTavern puts the default one on again after the second delete.
        await page.evaluate(alice => { window.SillyTavern.getContext().powerUserSettings.default_persona = alice; }, ALICE);
        const now = await deleting(['x2.png', 'x3.png'], { __deleteDelay: 1100, __deleteReselects: ALICE }, async () => {
            await page.waitForTimeout(1400);
            await page.evaluate(carol => {
                // Some time after Alice was put on, or she would be meant for the chat.
                const real = Date.now.bind(Date);
                Date.now = () => real() + 16000;
                const { chat } = window.SillyTavern.getContext();
                chat.splice(0, chat.length, { name: 'Char', is_user: false, mes: '왔어?' }, { name: 'Carol', is_user: true, mes: '응, 왔어.', force_avatar: `/thumbnail?type=persona&file=${carol}` });
            }, CAROL);
            await openChat('Char - meanwhile', 0);
        });
        return (/^Carol/.test(now.on) && now.deleted === 2) || now;
    });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await check("a tile found by its description says the place found", async () => {
        await page.evaluate(async alice => {
            const state = await import('/ext/modules/state.js');
            state.writeSetting('rosterViewMode', 'tiles');
            window.SillyTavern.getContext().powerUserSettings.persona_descriptions[alice].description = `${'왕국의 기사단에서 가장 어린 부단장이며 은빛 갑옷을 입는다. '.repeat(20)}도서관에 산다.${' 그리고 말을 잘 탄다.'.repeat(20)}`;
            document.dispatchEvent(new CustomEvent('pm:changed'));
        }, ALICE);
        await openPanel(page);
        await page.locator('#pm-quickbar-panel .pm-quickbar-rostertop button', { hasText: /^검색$/ }).click(); await page.waitForTimeout(200);
        await page.keyboard.type('도서관'); await page.waitForTimeout(400);
        const title = await page.evaluate(() => document.querySelector('[data-pm-roster-list] .pm-quickbar-tile')?.title ?? null);
        await page.keyboard.press('Escape'); await page.waitForTimeout(150);
        return (!!title && /도서관/.test(title) && title.length < 120) || { length: title?.length ?? null };
    });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await check("a persona found by its title says so", async () => {
        await page.evaluate(async carol => {
            (await import('/ext/modules/state.js')).writeSetting('rosterViewMode', 'list');
            window.SillyTavern.getContext().powerUserSettings.persona_descriptions[carol] = { ...window.SillyTavern.getContext().powerUserSettings.persona_descriptions[carol], description: '', title: '탐정 사무소 조수' };
            document.dispatchEvent(new CustomEvent('pm:changed'));
        }, CAROL);
        await openPanel(page);
        await page.locator('#pm-quickbar-panel .pm-quickbar-rostertop button', { hasText: /^검색$/ }).click(); await page.waitForTimeout(200);
        await page.keyboard.type('탐정'); await page.waitForTimeout(400);
        const row = await page.locator('[data-pm-roster-list] [data-pm-avatar]').first().innerText();
        await page.keyboard.press('Escape'); await page.waitForTimeout(150);
        return /제목: 탐정/.test(row) || { row };
    });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await check("SillyTavern's own notices show over the open panel", async () => {
        // Nothing of ours said yet on this page: SillyTavern's own errors go into the open screen.
        await page.evaluate(() => { const box = document.getElementById('toast-container'); if (box.closest('dialog')) document.body.append(box); });
        await openPanel(page, { tools: false });
        const over = await page.evaluate(() => !!document.getElementById('toast-container').closest('dialog[id^="pm-"]'));
        await page.keyboard.press('Escape');
        return over || { over };
    });
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await check("a rename command that never ends holds back no later rename", async () => {
        // SillyTavern's rename command that never ends: the name is written all the same, and the next rename goes on.
        await page.evaluate(alice => { window.__switchTells = false; window.__selectAvatar(alice); window.__short = [5000]; window.__hang = '/persona-update'; }, ALICE);
        await page.evaluate(async alice => { const q = await import('/ext/modules/quickbar.js'); void q.applyPersonaName(alice, '앨리스 하나'); void q.applyPersonaName(alice, '앨리스 둘'); }, ALICE);
        await page.waitForTimeout(3500);
        const name = await page.evaluate(alice => window.SillyTavern.getContext().powerUserSettings.personas[alice], ALICE);
        await page.evaluate(() => { window.__hang = null; });
        return name === '앨리스 둘' || { name };
    });
    await check("a switch that never ends lets go of the panel's list", async () => {
        await page.evaluate(async () => { (await import('/ext/modules/state.js')).writeSetting('quickCloseOnSwitch', false); window.__short = [5000]; window.__hang = '/persona-set'; });
        await openPanel(page);
        await page.evaluate(async () => { (await import('/ext/modules/state.js')).writeSetting('rosterViewMode', 'list'); document.dispatchEvent(new CustomEvent('pm:changed')); }); await page.waitForTimeout(200);
        await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Carol' }).first().click(); await page.waitForTimeout(100);
        const during = await page.evaluate(() => document.querySelector('[data-pm-roster-list]')?.classList.contains('pm-disabled') ?? null);
        await page.waitForTimeout(4000);
        const after = await page.evaluate(() => document.querySelector('[data-pm-roster-list]')?.classList.contains('pm-disabled') ?? null);
        return (during === true && after === false) || { during, after };
    });

    expect(`${label}: no console or page errors`, errors.length === 0, errors);
    await browser.close();
}

async function release062Api(width, label) {
    const { browser, page, errors, record, active, described, change, openChat, kept } = await chatFixture(width);
    await browser.close();
    const BOB = '1700000000001-bob.png';
    const CAROL = '1700000000002-carol.png';
    const check = async (words, run) => { let result; try { result = await run(); } catch (e) { result = String(e.message).split('\n')[0]; } expect(`${label}: ${words}`, result === true, result); };
    // A build whose personas.js can be read, as SillyTavern's is.
    const API = `export let user_avatar = '${ALICE}';
export async function setUserAvatar(avatar) { return window.__api.set(avatar, value => { user_avatar = value; }); }
export async function getUserAvatars() { return window.__api.files(); }
export function setPersonaDescription() {}
window.__api = {
    set: async (avatar, put) => { put(avatar); window.__selectAvatar(avatar); await window.__emit('PERSONA_CHANGED', avatar); },
    files: () => Object.keys(window.SillyTavern.getContext().powerUserSettings.personas),
    put: value => { user_avatar = value; },
};`;
    const withApi = async run => {
        const fx = await chatFixture(411, page => page.route('**/personas.js', route => route.fulfill({ contentType: 'text/javascript', body: API })));
        const { page } = fx;
        await page.evaluate(() => {
            const real = window.setTimeout;
            window.setTimeout = (fn, ms, ...rest) => real(fn, window.__short?.includes(ms) ? 200 : ms, ...rest);
            const getContext = window.SillyTavern.getContext;
            window.SillyTavern.getContext = () => {
                const ctx = getContext();
                const go = ctx.executeSlashCommandsWithOptions;
                ctx.executeSlashCommandsWithOptions = async (text, options) => { const answer = await go.call(ctx, text, options); if (window.__cutOff && text.startsWith(window.__cutOff)) throw new Error('cut off'); return answer; };
                return ctx;
            };
        });
        try { return await run(fx); } finally { await fx.browser.close(); }
    };
    await check("a persona that came on during a switch is not written over", () => withApi(async ({ page }) => {
        // Bob is asked for, and Carol comes on meanwhile: a chat of her own was opened.
        await page.evaluate(carol => { window.__api.set = async (_, put) => { put(carol); window.__selectAvatar(carol); await window.__emit('PERSONA_CHANGED', carol); }; window.__slash.length = 0; }, CAROL);
        await openPanel(page);
        await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Bob' }).first().click();
        await page.waitForTimeout(3000);
        const now = await page.evaluate(() => ({ on: window.SillyTavern.getContext().name1, sent: window.__slash.filter(text => text.startsWith('/persona-set')) }));
        return (/^Carol/.test(now.on) && !now.sent.length) || now;
    }));
    await check("a persona made before the connection broke is kept", () => withApi(async ({ page }) => {
        await page.evaluate(() => { window.__cutOff = '/persona-create'; window.__popupAnswers.push('다나'); });
        await openManager(page);
        await page.locator('#pm-manager-panel .pm-manager-rowname', { hasText: '페르소나' }).first().click(); await page.waitForTimeout(250);
        await page.locator('#pm-manager-panel .pm-manager-btn', { hasText: '새 페르소나 생성' }).first().click();
        await page.waitForTimeout(2500);
        const now = await page.evaluate(() => ({ names: Object.values(window.SillyTavern.getContext().powerUserSettings.personas), said: window.__toasts.map(t => t.join(': ')) }));
        return now.names.includes('다나') || now;
    }));
    const slowDelete = async (page, during) => {
        await openPanel(page);
        await page.locator('#pm-quickbar-panel .pm-quickbar-rosterhead-controls button', { hasText: /^선택/ }).first().click(); await page.waitForTimeout(200);
        await page.locator('[data-pm-roster-list] [data-pm-avatar]', { hasText: 'Bob' }).first().click(); await page.waitForTimeout(150);
        await page.evaluate(() => { window.__popupAnswers.push('페르소나까지 삭제 (복구 불가)', true); });
        await page.locator('#pm-quickbar-panel .pm-quickbar-bulkdelete').click(); await page.waitForTimeout(350);
        await during?.();
    };
    await check("a chat opened during a delete keeps its persona", () => withApi(async ({ page }) => {
        await page.evaluate(() => { window.__deleteDelay = 900; });
        await slowDelete(page, () => page.evaluate(async carol => { window.__chatMetadata.persona = carol; window.__api.put(carol); window.__selectAvatar(carol); await window.__openChat('Char - hers'); await window.__emit('PERSONA_CHANGED', carol); }, CAROL));
        await page.waitForTimeout(2500);
        const now = await page.evaluate(bob => ({ on: window.SillyTavern.getContext().name1, gone: !(bob in window.SillyTavern.getContext().powerUserSettings.personas) }), BOB);
        return (/^Carol/.test(now.on) && now.gone) || now;
    }));
    await check("a delete that came in late takes our record along", () => withApi(async ({ page }) => {
        await page.evaluate(async bob => { (await import('/ext/modules/state.js')).adoptFor(bob); window.__short = [15000]; window.__deleteDelay = 6000; }, BOB);
        await slowDelete(page);
        await page.waitForTimeout(8000);
        const now = await page.evaluate(bob => ({ gone: !(bob in window.SillyTavern.getContext().powerUserSettings.personas), record: !!window.SillyTavern.getContext().extensionSettings['persona-manager'].personas[bob], said: window.__toasts.map(t => t.join(': ')) }), BOB);
        return (now.gone && !now.record) || now;
    }));
}

const BOTH = [[411, 'phone'], [1280, 'desktop']];
const atBoth = (name, scene) => BOTH.map(([width, label]) => [`${name} ${label}`, () => scene(width, label)]);
const SCENES = [
    ['tour phone', () => tour(411, 'phone', false)],
    ['tour desktop', () => tour(1280, 'desktop', true)],
    ['pinch', pinchZoom],
    ['043', release043],
    ['045', redesign045],
    ['046', release046],
    ['047', review047],
    ['048', review048],
    ['049', review049],
    ['049 phone', review049Phone],
    ...atBoth('050', release050),
    ...atBoth('051', release051),
    ...atBoth('052', release052),
    ...atBoth('053', release053),
    ...atBoth('054', release054),
    ...atBoth('060', release060),
    ...atBoth('060 manager', release060Manager),
    ...atBoth('060 chats', release060Chats),
    ...atBoth('060 sync', release060Sync),
    ...atBoth('060 screens', release060Screens),
    ...atBoth('061', release061),
    ...atBoth('061 manager', release061Manager),
    ...atBoth('061 drag', release061Drag),
    ...atBoth('062', release062),
    ...atBoth('062 chats', release062Chats),
    ...atBoth('062 manager', release062Manager),
    ...atBoth('062 typing', release062Typing),
    ...atBoth('062 opening', release062Opening),
    ...atBoth('062 screens', release062Screens),
    ...atBoth('062 events', release062Events),
    ['062 api', () => release062Api(411, 'phone')],
    ...atBoth('063', release063),
];

// One scene in this process; its result goes to the parent as the last line of stdout.
async function runScene(name) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    PORT = server.address().port;
    try {
        await SCENES.find(([title]) => title === name)[1]();
    } catch (e) {
        // With the failures so far: they usually say why it stopped.
        failures.push(`${name}: the scene stopped: ${e?.stack ?? e}`);
    }
    console.log(JSON.stringify({ checks, failures }));
    // The browser of a scene that stopped is still open.
    process.exit(0);
}

// A scene in a child process. One that dies or prints no result is a failure of its own.
function spawnScene(name) {
    return new Promise(resolve => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--scene=${name}`], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', chunk => { out += chunk; });
        child.stderr.on('data', chunk => { err += chunk; });
        child.on('close', () => {
            try {
                resolve(JSON.parse(out.trim().split('\n').at(-1)));
            } catch {
                resolve({ checks: 0, failures: [`${name}: the scene stopped: ${err.trim() || 'no output'}`] });
            }
        });
    });
}

async function runAll(words) {
    const queue = SCENES.map(([name]) => name).filter(name => !words.length || words.some(word => name.includes(word)));
    if (!queue.length) {
        console.error(`smoke: no scene matches ${words.join(' ')}. Scenes: ${SCENES.map(([name]) => name).join(', ')}`);
        process.exit(1);
    }
    const total = { checks: 0, failures: [] };
    const jobs = Math.max(1, Number(process.env.SMOKE_JOBS) || 4);
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (queue.length) {
            const result = await spawnScene(queue.shift());
            total.checks += result.checks;
            total.failures.push(...result.failures);
        }
    }));
    if (total.failures.length) {
        console.error(`smoke: ${total.failures.length} failure(s) in ${total.checks} checks`);
        for (const f of total.failures) console.error(' -', f);
        process.exit(1);
    }
    console.log(`smoke: ok, ${total.checks} checks (screenshots in test/browser/out)`);
}

const single = process.argv.find(arg => arg.startsWith('--scene='));
if (single) await runScene(single.slice('--scene='.length));
else await runAll(process.argv.slice(2));
