// Browser smoke test. Boots the extension against the SillyTavern mock in
// host.html, drives every screen at phone and desktop widths, and fails on any
// console error, page error, or scenario that does not end in the expected
// state. Screenshots land in test/browser/out for a visual check.
//
//   npm run smoke          (needs `npm i -D playwright` and a Chromium it can launch)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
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
const PORT = 8765;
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
function expect(label, condition, detail) {
    if (!condition) failures.push(`${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
}

const ALICE = '1700000000000-alice.png';
const ctxEval = page => page.evaluate(() => window.SillyTavern.getContext());

async function openPanel(page) {
    await page.click('#pm-quickbar');
    await page.waitForTimeout(150);
}

// Opens a fold head if it is closed. The open state is a stored setting, so a
// second tap in a later scene would close what the first one opened.
async function ensureOpen(page, index) {
    const head = page.locator('.pm-quickbar-foldhead').nth(index);
    if ((await head.getAttribute('aria-expanded')) !== 'true') {
        await head.click();
        await page.waitForTimeout(100);
    }
}

async function adopt(page) {
    await ensureOpen(page, 0);
    const row = page.locator('.pm-quickbar-row', { hasText: '관리 시작' }).first();
    if (await row.count()) { await row.click(); await page.waitForTimeout(150); }
}

async function openManager(page, tab = '편집') {
    await page.locator('.pm-quickbar-footer .pm-quickbar-btn', { hasText: tab }).click();
    await page.waitForTimeout(250);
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

async function tour(width, label, light) {
    const browser = await chromium.launch(LAUNCH);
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
    await ensureOpen(page, 0);
    const noPersona = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.pm-quickbar-row')].find(node => node.textContent.includes('관리 시작'));
        return { disabled: !!row?.classList.contains('pm-disabled'), note: !!document.querySelector('.pm-quickbar-note')?.textContent.includes('페르소나 미확인') };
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
    // The default: the whole description in one 전문 item, divided by nothing.
    await ensureOpen(page, 0);
    const modeSelect = page.locator('.pm-quickbar-adoptmode select');
    expect(`${label} the adopt mode is offered beside 관리 시작`, await modeSelect.count() >= 1);
    expect(`${label} the adopt mode starts on 전문`, (await modeSelect.first().inputValue()) === 'whole');
    await shot('01a-adopt-mode');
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
    await ensureOpen(page, 0);
    await page.locator('.pm-quickbar-adoptmode select').first().selectOption('own');
    await page.waitForTimeout(150);
    expect(`${label} picking a mode beside 관리 시작 saves the setting`,
        (await ctxEval(page)).extensionSettings['persona-manager'].settings.adoptSplitMode === 'own');
    await adopt(page);
    const root = await page.evaluate(() => window.SillyTavern.getContext().extensionSettings['persona-manager']);
    const alice = root?.personas?.[ALICE];
    const itemNames = (alice?.sections ?? []).map(section => section.name);
    expect(`${label} adopt keeps the description's own items and names`,
        alice?.headingFormat === 'own' && JSON.stringify(itemNames) === '["외모","성격"]', [alice?.headingFormat, itemNames]);
    const described = (await ctxEval(page)).powerUserSettings.persona_descriptions[ALICE].description;
    expect(`${label} adopt leaves the description untouched`, described === '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함', described);
    await page.evaluate(() => window.__popupAnswers.push('v1'));
    await page.locator('.pm-quickbar-row', { hasText: '현재 구성을 버전으로 저장' }).first().click();
    await page.waitForTimeout(200);
    expect(`${label} version saved`, (await ctxEval(page)).extensionSettings['persona-manager'].personas[ALICE].versions.length === 1);
    await shot('02-panel-versions');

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
    await ensureOpen(page, 1);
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
    await groupToggle.click();
    await page.waitForTimeout(100);
    await shot('03-panel-group');

    await pressDuringRedraw(page, page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: '검색' }).first());
    expect(`${label} a button pressed while the panel redraws still works`, await page.locator('.pm-search-input').count() === 1);
    // After a lost tap the tour goes on, so the checks below still run.
    if (!(await page.locator('.pm-search-input').count())) {
        await page.locator('.pm-quickbar-rosterhead-controls .pm-quickbar-btn', { hasText: '검색' }).first().click();
        await page.waitForTimeout(100);
    }
    await page.fill('.pm-search-input', 'bob');
    await page.waitForTimeout(150);
    expect(`${label} search filters`, await page.locator('[data-pm-avatar]').count() === 1);
    // With the keyboard up for the search field, a touch screen gives the panel the visible
    // height and drops the footer; put away (the field keeps its focus), both come back. There is
    // no keyboard here, so the visible height is set by hand.
    const room = await page.evaluate(async () => {
        const vv = window.visualViewport;
        const full = vv.height;
        const settle = () => new Promise(resolve => setTimeout(resolve, 150));
        const read = () => {
            const panel = document.getElementById('pm-quickbar-panel');
            const foot = panel.querySelector('.pm-quickbar-footer');
            return { typing: panel.classList.contains('pm-typing'), max: panel.style.maxHeight, footer: getComputedStyle(foot).display };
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
        expect(`${label} the keyboard up gives the panel the visible height and drops the footer`,
            room.up.typing && room.up.footer === 'none' && room.up.max === `${Math.round(room.full * 0.55) - 24}px`, room);
        expect(`${label} the keyboard put away brings the footer back while the field keeps focus`,
            !room.down.typing && room.down.footer !== 'none' && room.down.focused && room.down.max === `${Math.round(room.full * 0.7)}px`, room);
    } else {
        expect(`${label} a mouse screen keeps its layout while typing`, !room.up.typing && room.up.footer !== 'none', room);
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
    await page.locator('.pm-quickbar-tile').first().click();
    await page.waitForTimeout(150);
    const ring = await page.evaluate(() => {
        const box = document.querySelector('.pm-quickbar-tile.pm-picked .pm-quickbar-tileimgbox');
        if (!box) return null;
        const over = getComputedStyle(box, '::after');
        return { content: over.content, position: over.position, shadow: over.boxShadow, picture: !!box.querySelector('img') };
    });
    expect(`${label} a picked tile's ring is drawn over its picture`,
        !!ring && ring.picture && ring.content !== 'none' && ring.position === 'absolute' && /inset/.test(ring.shadow), ring);
    await shot('04b-tile-picked');
    await selectToggle.click();
    await page.waitForTimeout(100);

    /* Manager: editor save with a slow click */
    await openManager(page);
    expect(`${label} manager opens`, await page.evaluate(() => !!document.getElementById('pm-manager-panel')));
    await shot('05-manager');
    await pressDuringRedraw(page, page.locator('.pm-manager-tab', { hasText: '버전' }));
    expect(`${label} a tab pressed while the screen redraws still switches`, await page.locator('.pm-manager-tab-active', { hasText: '버전' }).count() === 1);
    await page.locator('.pm-manager-tab', { hasText: '편집' }).click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-section .pm-manager-rowname').first().click();
    await page.waitForTimeout(100);
    await page.locator('.pm-manager-variantrow .pm-manager-btn', { hasText: '편집' }).first().click();
    await page.waitForTimeout(100);
    await page.fill('.pm-manager-editor-text', '새 본문입니다.');
    // The size line counts tokens asynchronously; the blocking counter is never called.
    await page.waitForTimeout(650);
    const sizeLine = await page.locator('.pm-size-editor').textContent();
    expect(`${label} the size line shows the asynchronous token count`, /토큰 3$/.test(sizeLine ?? ''), sizeLine);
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
    await slowClick(page, page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '저장' }));
    const after = await ctxEval(page);
    expect(`${label} slow click on [저장] writes the body`, after.powerUserSettings.persona_description === '## 외모\n새 본문입니다.\n\n## 성격\n조용하고 침착함', after.powerUserSettings.persona_description);
    expect(`${label} singular and map agree`, after.powerUserSettings.persona_description === after.powerUserSettings.persona_descriptions[ALICE].description);
    await shot('06-editor-saved');
    await page.locator('.pm-manager-editorfoot .pm-manager-btn', { hasText: '목록으로' }).click();
    await page.waitForTimeout(100);

    for (const t of ['페르소나', '언어별 이름', '프롬프트 배치']) {
        await page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: t }).first().click();
        await page.waitForTimeout(80);
    }
    await shot('07-folds');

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
        await page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '페르소나' }).first().click();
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
        await page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '페르소나' }).first().click();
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
    await page.locator('.pm-manager-btn', { hasText: '전문' }).first().click();
    await page.waitForTimeout(150);
    await shot('08-fulltext');
    // The joined view: edited as one text, saved back into the items along the title lines.
    await page.locator('.pm-full .pm-manager-actions .pm-manager-btn', { hasText: '전문' }).click();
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
        const clearItem = i => page.locator('.pm-full-itemhead .pm-manager-btn', { hasText: '비우기' }).nth(i).click();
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
        await page.locator('.pm-manager-tab').nth(i + 1).click();
        await page.waitForTimeout(250);
        if (name === 'versions') { await page.locator('.pm-manager-version .pm-manager-rowname').first().click(); await page.waitForTimeout(150); }
        if (name === 'history') {
            await page.locator('.pm-manager-tabbody select').first().selectOption({ index: 1 });
            await page.waitForTimeout(150);
            const row = page.locator('.pm-manager-historyrow').first();
            if (await row.count()) { await row.click(); await page.waitForTimeout(150); }
        }
        await shot(`1${i}-${name}`);
    }
    await page.locator('.pm-manager-tab').nth(3).click();
    await page.waitForTimeout(250);
    expect(`${label} asset rows exclude the backup`, await page.locator('.pm-manager-assetrow').count() === 2);

    // A replacement picture picked and not applied is asked about before another persona opens,
    // and does not wait to reappear on the way back (0.3.16 kept it, unseen).
    await page.locator('.pm-manager-tab').nth(0).click();
    await page.waitForTimeout(200);
    const personaFold = page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '페르소나' }).first();
    if ((await personaFold.getAttribute('aria-expanded')) !== 'true') {
        await personaFold.click();
        await page.waitForTimeout(100);
    }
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
    if ((await personaFold.getAttribute('aria-expanded')) !== 'true') {
        await personaFold.click();
        await page.waitForTimeout(150);
    }
    const framingLeft = await page.locator('.pm-framing').count();
    expect(`${label} switching persona asks about a picked picture and drops it`,
        framingOpened && asked.includes('고른 이미지 버리고 다른 페르소나로 이동') && framingLeft === 0,
        { framingOpened, asked, framingLeft });

    await page.locator('.pm-manager-target').click();
    await page.waitForTimeout(150);
    await shot('14-picker');
    await page.locator('.pm-manager-personarow').nth(1).click();
    await page.waitForTimeout(200);
    await page.locator('.pm-manager-header .pm-manager-btn', { hasText: '닫기' }).click();
    await page.waitForTimeout(200);
    expect(`${label} closing the manager returns to the panel`, await page.evaluate(() => !!document.getElementById('pm-quickbar-panel')));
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
    await ensureOpen(page, 0);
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
    expect(`${label} an outside edit waiting marks the icon and says why`, waiting.status === 'diverged' && waiting.title.includes('외부 수정 대기'), waiting);
    await openPanel(page);
    await page.waitForTimeout(100);
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '가져오기' }).click();
    await page.waitForTimeout(200);
    const refused = await liveTexts();
    expect(`${label} absorb refuses an edit that lost a title`, refused[0] === '검은 머리' && refused[1] === '조용함', refused);
    expect(`${label} a refused absorb keeps the banner`, await page.locator('.pm-quickbar-banner', { hasText: '외부' }).count() === 1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await outside('## 외모\n검은 머리\n\n## 성격\n조용하고 다정함');
    await openPanel(page);
    await page.waitForTimeout(100);
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '가져오기' }).click();
    await page.waitForTimeout(200);
    const split = await liveTexts();
    expect(`${label} absorb gives every item its own part`, split[0] === '검은 머리' && split[1] === '조용하고 다정함', split);
    expect(`${label} a split absorb clears the banner`, await page.locator('.pm-quickbar-banner', { hasText: '외부' }).count() === 0);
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
    await ensureOpen(page, 0);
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
    expect(`${label} outside edit shows the banner`, await page.locator('.pm-quickbar-banner', { hasText: '외부' }).count() === 1);
    await shot('15-diverged');
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '가져오기' }).click();
    await page.waitForTimeout(200);
    const absorbed = await page.evaluate(() => {
        const p = window.SillyTavern.getContext().extensionSettings['persona-manager'].personas['1700000000000-alice.png'];
        // The live pick of each item, in item order, with its index kept.
        return p.sections.map((s, i) => [i, p.variants[s.id].find(v => v.id === p.activePicks[s.id])?.text ?? '']).filter(([, t]) => t);
    });
    expect(`${label} absorb lands in the first item, which held the text`, absorbed.length === 1 && absorbed[0][0] === 0 && absorbed[0][1] === '밖에서 고친 본문', absorbed);
    expect(`${label} absorb clears the banner`, await page.locator('.pm-quickbar-banner', { hasText: '외부' }).count() === 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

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
    await ensureOpen(page, 0);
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
    expect(`${label} an absorbed edit shows no banner`, await page.locator('.pm-quickbar-banner', { hasText: '외부' }).count() === 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await outside('## 외모\n검은 머리\n\n제목이 지워진 글');
    await page.waitForTimeout(1000);
    await openPanel(page);
    await page.waitForTimeout(100);
    expect(`${label} a refused automatic pass says why on the banner`, await page.locator('.pm-quickbar-banner', { hasText: '자동 반영 불가' }).count() === 1);
    expect(`${label} a refused automatic pass marks the icon`, (await iconStatus()).status === 'diverged', await iconStatus());
    await shot('15c-auto-refused');
    await page.locator('.pm-quickbar-banner .pm-quickbar-btn', { hasText: '되돌리기' }).click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.SillyTavern.getContext().extensionSettings['persona-manager'].settings.autoAbsorbOutside = false; });

    /* Several items deleted at once; deleting all of them leaves one empty item */
    await openPanel(page);
    await openManager(page);
    await page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: '항목 선택' }).click();
    await page.waitForTimeout(150);
    const checks = page.locator('.pm-manager-itemcheck');
    const itemCount = await checks.count();
    expect(`${label} select mode puts a checkbox on every item`, itemCount >= 2, itemCount);
    // The 24px box sits in a 44px label: a tap beside the box, inside the label, ticks it.
    const targets = page.locator('.pm-manager-itemchecktarget');
    const checkTarget = (await targets.count()) ? await targets.first().boundingBox() : null;
    const checkBox = await page.evaluate(() => {
        const box = document.querySelector('.pm-manager-itemcheck');
        const style = getComputedStyle(box);
        return [style.width, style.height, getComputedStyle(box, '::before').content];
    });
    expect(`${label} an item checkbox takes taps across 44px`, !!checkTarget && checkTarget.width >= 44 && checkTarget.height >= 44, checkTarget);
    expect(`${label} an item checkbox keeps its own 24px box over SillyTavern's rule`, JSON.stringify(checkBox) === '["24px","24px","none"]', checkBox);
    if (checkTarget) await page.mouse.click(checkTarget.x + 4, checkTarget.y + checkTarget.height / 2);
    else await checks.first().check();
    await page.waitForTimeout(150);
    expect(`${label} delete button counts the checked items`, await page.locator('.pm-manager-btn', { hasText: '선택 항목 삭제 (1)' }).count() === 1);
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
    await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).click();
    await page.waitForTimeout(150);
    expect(`${label} select all under a search takes only the items shown`, await page.locator('.pm-manager-btn', { hasText: `선택 항목 삭제 (${shown})` }).count() === 1);
    await page.locator('.pm-manager-tabbody .pm-manager-btn', { hasText: '검색 닫기' }).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-btn', { hasText: '전체 선택' }).click();
    await page.waitForTimeout(150);
    await shot('15b-item-select');
    await page.locator('.pm-manager-btn', { hasText: `선택 항목 삭제 (${itemCount})` }).click();
    await page.waitForTimeout(250);
    const afterDrop = await page.evaluate(a => {
        const c = window.SillyTavern.getContext();
        const p = c.extensionSettings['persona-manager'].personas[a];
        return { names: p.sections.map(s => s.name), text: c.powerUserSettings.persona_descriptions[a].description };
    }, ALICE);
    expect(`${label} deleting every item leaves one empty item`, afterDrop.names.length === 1 && afterDrop.names[0] === '본문' && afterDrop.text === '', afterDrop);
    expect(`${label} select mode ends after deleting`, await page.locator('.pm-manager-itemcheck').count() === 0);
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
    expect(`${label} switching stays enabled while locked`, await page.locator('[data-pm-avatar]:not(.pm-disabled):not([disabled])').count() === 3);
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
        await page.locator(`[data-pm-avatar="${key}"]`).first().click();
        await page.waitForTimeout(80);
    }
    await page.evaluate(key => { window.__deleteFail = key; window.__toasts.length = 0; }, TEMPS[0][0]);
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: '페르소나 삭제' }).click();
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
        if (!(await page.locator(`[data-pm-avatar="${key}"].pm-picked`).count())) await page.locator(`[data-pm-avatar="${key}"]`).first().click();
        await page.waitForTimeout(80);
    }
    await page.evaluate(() => { window.__toasts.length = 0; window.__lastPopup = null; });
    await page.locator('.pm-quickbar-bulk .pm-quickbar-btn', { hasText: '페르소나 삭제' }).click();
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
    await page.locator('.pm-manager-picker .pm-manager-btn', { hasText: /^선택$/ }).click();
    await page.waitForTimeout(150);
    await page.locator('.pm-manager-personarow', { hasText: 'Temp One' }).click();
    await page.waitForTimeout(150);
    const pickedRows = await page.locator('.pm-manager-personarow.pm-picked').count();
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
    const openPersonaFold = async () => {
        const fold = page.locator('.pm-manager-fold .pm-manager-rowname', { hasText: '페르소나' }).first();
        if ((await fold.getAttribute('aria-expanded')) !== 'true') { await fold.click(); await page.waitForTimeout(100); }
    };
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
    // use (0.3.19 sent the name as an argument SillyTavern ignores, so it copied the one in use).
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
        copied.added.length === 1 && copied.names[0] === TRICKY && copied.got?.args?.persona === trickyKey
        && !!copied.inUse && copied.inUse !== TRICKY,
        copied);
    // Gone before the next writes: two personas sharing a name lock every write.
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
    await pickWay('random');
    for (const name of ['Walk', '포즈 1.5']) {
        await cycleBox().locator('.pm-quickbar-labelrow', { hasText: name }).click();
        await page.waitForTimeout(200);
    }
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
    expect(`${label} settings has section captions`, await page.locator('.pm-settings-section').count() === 6);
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

// The quick panel footer: at the usual size every label keeps one line (항목 검색 included), and
// at a large font on a narrow phone the row stays inside the panel with no label past two lines
// (a label broken inside a word runs to four).
async function footerFit() {
    const browser = await chromium.launch(LAUNCH);
    const measure = async (width, font) => {
        const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
        await page.goto(`http://127.0.0.1:${PORT}/host.html`);
        await page.evaluate(size => document.documentElement.style.setProperty('--mainFontSize', `${size}px`), font);
        await page.waitForTimeout(400);
        await openPanel(page);
        const result = await page.evaluate(() => {
            const panel = document.getElementById('pm-quickbar-panel').getBoundingClientRect();
            const nodes = [...document.querySelectorAll('.pm-quickbar-footer .pm-quickbar-btn')];
            const cells = nodes.map(cell => cell.getBoundingClientRect());
            // Lines of each label, from its text's line boxes: grid rows stretch every cell to
            // one height, so cell heights cannot tell.
            const lines = nodes.map(cell => {
                const range = document.createRange();
                range.selectNodeContents(cell);
                return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
            });
            // Both edges: 0.3.15 aligned the cells to the end, so an overflow cut off the first one.
            const inside = Math.round(cells[0].left) >= Math.round(panel.left) && Math.round(cells.at(-1).right) <= Math.round(panel.right);
            return { inside, lines, panel: [Math.round(panel.left), Math.round(panel.right)], cells: [Math.round(cells[0].left), Math.round(cells.at(-1).right)] };
        });
        await page.close();
        return result;
    };
    const usual = await measure(411, 15);
    expect('footer labels keep one line at the usual size', usual.inside && usual.lines.every(n => n === 1), usual);
    for (const [width, font] of [[320, 20], [320, 24], [280, 20]]) {
        const large = await measure(width, font);
        expect(`footer stays inside the panel within two lines at ${font}px type on a ${width}px phone`,
            large.inside && large.lines.every(n => n <= 2), large);
    }
    await browser.close();
}

// Pinch zoom on a phone. SillyTavern's viewport meta turns zoom off; a browser set to force zoom
// ignores that, as host.html?zoomable stands for. Zoomed, the manager keeps its geometry (it
// shrank to the zoomed view and followed every pan, so taps missed), a tap lands on the control
// shown under it, a screen opened while zoomed is measured unzoomed, and at scale 1 it fits again.
async function pinchZoom() {
    const browser = await chromium.launch(LAUNCH);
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
        [...document.querySelectorAll('.pm-quickbar-footer .pm-quickbar-btn')].find(btn => btn.textContent.includes('편집'))?.click();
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

    // A tab tapped under the zoom, inside the zoomed view. Under page scale emulation a CDP touch
    // takes page (client) coordinates.
    const target = await page.evaluate(() => {
        const vv = window.visualViewport;
        const tabs = [...document.querySelectorAll('.pm-manager-tab')].filter(btn => !btn.classList.contains('pm-manager-tab-active'));
        for (const btn of tabs) {
            const r = btn.getBoundingClientRect();
            const x = r.left + r.width / 2;
            const y = r.top + r.height / 2;
            if (x > vv.offsetLeft && y > vv.offsetTop && x < vv.offsetLeft + vv.width && y < vv.offsetTop + vv.height) return { label: btn.textContent, x, y };
        }
        return null;
    });
    if (target) {
        await page.touchscreen.tap(target.x, target.y);
        await page.waitForTimeout(400);
    }
    const active = await page.evaluate(() => document.querySelector('.pm-manager-tab-active')?.textContent ?? null);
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

await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));
try {
    await tour(411, 'phone', false);
    await tour(1280, 'desktop', true);
    await footerFit();
    await pinchZoom();
} finally {
    server.close();
}
if (failures.length) {
    console.error(`smoke: ${failures.length} failure(s)`);
    for (const f of failures) console.error(' -', f);
    process.exit(1);
}
console.log('smoke: ok (screenshots in test/browser/out)');
