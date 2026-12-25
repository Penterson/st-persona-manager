// Minimal SillyTavern mock: enough surface for the extension to boot and run.
(function () {
    const listeners = new Map();
    const eventSource = {
        on(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
        removeListener(type, fn) { const l = listeners.get(type) ?? []; const i = l.indexOf(fn); if (i !== -1) l.splice(i, 1); },
        async emit(type, ...args) { for (const fn of [...(listeners.get(type) ?? [])]) await fn(...args); },
    };
    const event_types = {
        APP_READY: 'app_ready', PERSONA_CHANGED: 'persona_changed', SETTINGS_UPDATED: 'settings_updated',
        PERSONA_UPDATED: 'persona_updated', PERSONA_RENAMED: 'persona_renamed', PERSONA_CREATED: 'persona_created',
        PERSONA_DELETED: 'persona_deleted', CHAT_CHANGED: 'chat_changed', USER_MESSAGE_RENDERED: 'user_message_rendered',
        CHARACTER_MESSAGE_RENDERED: 'character_message_rendered', MESSAGE_UPDATED: 'message_updated',
        MESSAGE_SWIPED: 'message_swiped', MESSAGE_SENT: 'message_sent', CHARACTER_RENAMED: 'character_renamed', CHARACTER_DELETED: 'characterDeleted',
        PERSONA_LOCK_CHANGED: 'persona_lock_changed', CHAT_RENAMED: 'chat_renamed', GENERATION_STARTED: 'generation_started',
    };
    const characters = [{
        name: 'Char', avatar: 'char.png', description: 'A friendly guide who lives by the park.',
        first_mes: 'Hello {{user}}!',
        data: { alternate_greetings: ['{{user}}, welcome back. Alice the cat says hi.'] },
    }];
    const powerUserSettings = {
        personas: {
            '1700000000000-alice.png': 'Alice',
            '1700000000001-bob.png': 'Bob',
            '1700000000002-carol.png': 'Carol Alexandra Whitmore-Longname',
        },
        persona_descriptions: {
            '1700000000000-alice.png': { description: '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함', lorebook: '', title: '', position: 0, depth: 2, role: 0 },
            '1700000000001-bob.png': { description: 'Bob is a cheerful guy.', lorebook: '', title: '' },
        },
        persona_description: '## 외모\n검은 머리, 큰 키\n\n## 성격\n조용하고 침착함',
        default_persona: '1700000000000-alice.png',
        never_resize_avatars: false,
        // SillyTavern's default since 1.17.0: command arguments get a second brace unescape.
        experimental_macro_engine: true,
    };
    const extensionSettings = {};
    window.__spriteFiles = {
        'persona_1700000000000-alice': ['Walk.png', 'pm-backup-1.png', '포즈 1.5.png'],
    };
    const chat = [
        { name: 'Alice', is_user: true, mes: '안녕하세요. 오늘 날씨가 참 좋네요. 산책하러 나가볼까요?' },
        { name: 'Char', is_user: false, mes: '좋은 생각이에요. 공원까지 같이 걸어가요. {{pimg::walk}} 그리고 사진도 찍어요.' },
    ];
    let name1 = 'Alice';
    const macros = {};
    const slashCommands = window.__slashCommands = { 'persona-set': {}, 'persona-update': {}, 'persona-duplicate': {}, 'persona-delete': {}, 'persona-create': {}, 'persona-lock': { namedArgumentList: [{ name: 'type' }, { name: 'state' }] } };
    const popupAnswers = window.__popupAnswers = [];
    const saveCalls = window.__saveCalls = [];
    const slash = window.__slash = [];
    // Commands run without strict escaping, lines SillyTavern's parser would reject, and what
    // each command received: { command, args, value }.
    window.__slashLoose = [];
    window.__slashErrors = [];
    window.__received = [];
    // The persona in use, as SillyTavern's user_avatar: the one named name1, else the selected
    // avatar (the mock's /persona-set moves name1 only).
    const activeAvatar = () => {
        const named = Object.keys(powerUserSettings.personas).filter(key => powerUserSettings.personas[key] === name1);
        if (named.length === 1) return named[0];
        return document.querySelector('#user_avatar_block .selected[data-avatar-id]')?.dataset.avatarId ?? null;
    };
    // SillyTavern's equalsIgnoreCaseAndAccents: NFD, the combining marks U+0300 to U+036F dropped,
    // lower case (by code point, as backslash-u escapes do not survive tools in this repo).
    const loose = text => [...String(text).normalize('NFD')]
        .filter(ch => ch.codePointAt(0) < 0x300 || ch.codePointAt(0) > 0x36f).join('').toLowerCase();
    // SillyTavern's findPersona: the persona in use if it matches, then the file name, then the
    // name ignoring case and accents.
    const findPersona = name => {
        const list = Object.entries(powerUserSettings.personas).map(([avatar, personaName]) => ({ avatar, name: personaName }));
        const same = (a, b) => (!a || !b ? a === b : loose(a) === loose(b));
        const matches = persona => !name || persona.avatar === name || same(persona.name, name);
        const current = list.find(persona => persona.avatar === activeAvatar());
        if (current && matches(current)) return current;
        if (name) {
            const byKey = list.find(persona => persona.avatar === name);
            if (byKey) return byKey;
        }
        return list.find(matches) ?? null;
    };
    // What SillyTavern's persona commands do with their arguments as received.
    const runCommand = async (command, args, value) => {
        if (command === 'persona-create') {
            // createPersonaCallback with select=false: a new entry under the trimmed name, an
            // empty description, the default picture, no switch.
            const name = String(args.name ?? '').trim();
            if (!name) return;
            const key = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '')}.png`;
            powerUserSettings.personas[key] = name;
            powerUserSettings.persona_descriptions[key] = { description: '', lorebook: '', title: '' };
            return;
        }
        if (command === 'persona-delete') {
            // deletePersona: the entries go, an active persona hands over to another, and
            // PERSONA_DELETED is awaited.
            const target = findPersona(args.persona ?? null);
            if (!target) return;
            const key = target.avatar;
            // On request: a slow server, or one that refuses this persona.
            if (window.__deleteDelay) await new Promise(resolve => setTimeout(resolve, window.__deleteDelay));
            if (window.__deleteFail === key) return;
            if (!Object.hasOwn(powerUserSettings.personas, key)) return;
            const name = powerUserSettings.personas[key];
            delete powerUserSettings.personas[key];
            delete powerUserSettings.persona_descriptions[key];
            if (name1 === name) window.__selectAvatar(Object.keys(powerUserSettings.personas)[0]);
            await eventSource.emit(event_types.PERSONA_DELETED, { avatarId: key, name });
            // On request: deletePersona ends on loadPersonaForCurrentChat, which reads the list of pictures and puts the
            // locked or default persona on whoever was deleted.
            if (window.__listDelay) await new Promise(resolve => setTimeout(resolve, window.__listDelay));
            if (window.__deleteReselects) {
                window.__selectAvatar(window.__deleteReselects);
                await eventSource.emit(event_types.PERSONA_CHANGED, window.__deleteReselects);
            }
            return;
        }
        // mode=temp is setNameCallback's setUserName(name): the name alone, no lookup.
        if (command === 'persona-set' && (args.mode === undefined || args.mode === 'temp')) {
            name1 = String(value ?? '').trim();
            return;
        }
        if (command === 'persona-update') {
            // updatePersonaCallback: the persona findPersona gives, renamed to the trimmed name;
            // the persona in use takes it as name1 too.
            const target = findPersona(args.persona ?? null);
            const name = String(args.name ?? '').trim();
            if (!target || !name) return;
            const inUse = target.avatar === activeAvatar();
            powerUserSettings.personas[target.avatar] = name;
            if (inUse) name1 = name;
            return;
        }
        if (command === 'persona-lock') {
            // lockPersonaCallback for on and off: the persona in use, announced after the change.
            // window.__lockFail: a build whose command does nothing.
            const avatar = activeAvatar();
            const type = args.type ?? 'chat';
            const on = value === 'on';
            // On request: a slow device, where a second tap comes before the first is done.
            if (window.__lockDelay) await new Promise(resolve => setTimeout(resolve, window.__lockDelay));
            if (window.__lockFail || !avatar) return;
            if (type === 'chat') { if (on) chatMetadata.persona = avatar; else delete chatMetadata.persona; }
            if (type === 'default') { if (on) powerUserSettings.default_persona = avatar; else delete powerUserSettings.default_persona; }
            if (type === 'character') {
                const same = entry => entry.type === 'character' && entry.id === 'char.png';
                // One persona to a character, SillyTavern's own default.
                for (const [key, descriptor] of Object.entries(powerUserSettings.persona_descriptions)) {
                    if (on || key === avatar) descriptor.connections = (descriptor.connections ?? []).filter(entry => !same(entry));
                }
                if (on) (powerUserSettings.persona_descriptions[avatar].connections ??= []).push({ type: 'character', id: 'char.png' });
            }
            await eventSource.emit(event_types.PERSONA_LOCK_CHANGED, { type });
            return;
        }
        if (command === 'persona-duplicate') {
            // On request only, as the tour's lock checks need a duplicate that makes nothing.
            // duplicatePersona copies the persona persona= names, else the one in use, under the
            // same name and description.
            if (!window.__duplicateWorks) return;
            const source = findPersona(args.persona ?? null);
            if (!source) return;
            const key = `${Date.now()}-${source.name.replace(/[^a-zA-Z0-9]/g, '')}.png`;
            powerUserSettings.personas[key] = source.name;
            powerUserSettings.persona_descriptions[key] = { ...(powerUserSettings.persona_descriptions[source.avatar] ?? { description: '' }) };
            await eventSource.emit(event_types.PERSONA_CREATED, { avatarId: key, name: source.name, duplicatedFromAvatarId: source.avatar });
        }
    };
    // The open chat's metadata, one object for the chat as SillyTavern's chat_metadata is.
    const chatMetadata = window.__chatMetadata = {};
    const thumbnailUrl = (type, file) => `/thumb/${type}/${encodeURIComponent(file)}`;
    // The chat file on the "server": what the last save wrote, and a reload reads back.
    const saveChatFile = () => {
        window.__savedChat = JSON.parse(JSON.stringify(chat));
        window.__savedMetadata = JSON.parse(JSON.stringify(chatMetadata));
    };
    const reloadChatFile = () => {
        chat.splice(0, chat.length, ...JSON.parse(JSON.stringify(window.__savedChat ?? [])));
        for (const key of Object.keys(chatMetadata)) delete chatMetadata[key];
        Object.assign(chatMetadata, JSON.parse(JSON.stringify(window.__savedMetadata ?? {})));
    };
    /* What SillyTavern 1.19's sendMessageAsUser does around MESSAGE_SENT: the message is stamped
       with the sending persona's thumbnail and added, the chat is saved, the event is announced,
       then the message is drawn. With at (/send at=N) the chat is reloaded from the file between
       the two events. */
    window.__sendUserMessage = async (text, { at } = {}) => {
        const avatar = activeAvatar();
        const message = { name: name1, is_user: true, is_system: false, send_date: Date.now(), mes: text, extra: {} };
        if (avatar && Object.hasOwn(powerUserSettings.personas, avatar)) message.force_avatar = thumbnailUrl('persona', avatar);
        const index = Number.isInteger(at) ? at : chat.length;
        chat.splice(index, 0, message);
        saveChatFile();
        await eventSource.emit(event_types.MESSAGE_SENT, index);
        if (Number.isInteger(at)) reloadChatFile();
        await eventSource.emit(event_types.USER_MESSAGE_RENDERED, index);
        return { index, force_avatar: chat[index]?.force_avatar };
    };
    /* What SillyTavern 1.19.1 does when greeting `id` of message 0 is shown: mes takes the swipe
       with its macros resolved (the swipes keep the card's raw text), the message is drawn, then
       MESSAGE_SWIPED is announced. */
    window.__showGreeting = async id => {
        const first = chat[0];
        first.swipe_id = id;
        first.mes = String(first.swipes[id]).replace(/\{\{user\}\}|<USER>/gi, name1).replace(/\{\{char\}\}|<BOT>/gi, 'Char');
        const node = document.querySelector('#chat [mesid="0"] .mes_text');
        if (node) node.textContent = first.mes;
        await eventSource.emit(event_types.MESSAGE_SWIPED, 0);
    };
    let savedSoon = 0;
    // The home screen on request (window.__homeScreen): no character, the neutral assistant's name.
    const ctxOf = () => ({
        eventSource, event_types, isGenerating: () => !!window.__generating, powerUserSettings, extensionSettings, chat, name1,
        name2: window.__homeScreen ? 'Assistant' : 'Char',
        characters, characterId: window.__homeScreen ? undefined : 0, chatId: window.__chatId ?? 'Char - 2026-12-06',
        chatMetadata,
        // Saved at once here; SillyTavern's saves the whole chat a moment later.
        saveMetadataDebounced() { saveChatFile(); },
        updateMessageBlock(index, message) {
            const node = document.querySelector(`#chat [mesid="${index}"] .mes_text`);
            if (node) node.textContent = message.mes;
        },
        async saveMetadata() { window.__chatSaves = (window.__chatSaves ?? 0) + 1; saveChatFile(); },
        // On the server, and said so, sooner than SillyTavern's second.
        saveSettingsDebounced() {
            saveCalls.push(Date.now());
            clearTimeout(savedSoon);
            savedSoon = setTimeout(() => void eventSource.emit(event_types.SETTINGS_UPDATED), 60);
        },
        uuidv4() { return 'u-' + Math.random().toString(36).slice(2, 10); },
        getThumbnailUrl: thumbnailUrl,
        getRequestHeaders() { return { 'Content-Type': 'application/json' }; },
        registerMacro(name, fn) { macros[name] = fn; },
        unregisterMacro(name) { delete macros[name]; },
        POPUP_TYPE: { CONFIRM: 1, INPUT: 2 },
        async callGenericPopup(message, type, initial) {
            // A popup that throws once on request, as a broken SillyTavern build would.
            if (window.__popupFail) { window.__popupFail = false; throw new Error('popup broken'); }
            window.__lastPopup = { message, type, initial };
            const next = popupAnswers.length ? popupAnswers.shift() : (type === 1 ? true : (initial ?? ''));
            // A list to choose from is drawn, as SillyTavern does: a dialog over the page while it waits.
            const drawn = message instanceof Element && message.matches('.pm-choices') ? document.createElement('dialog') : null;
            if (drawn) { drawn.append(message); document.body.append(drawn); drawn.showModal(); }
            await new Promise(r => setTimeout(r, drawn ? 60 : 5));
            if (drawn) {
                const list = drawn.querySelector('.pm-choices-list');
                const box = list.getBoundingClientRect();
                const marked = drawn.querySelector('.pm-choices-row:has(:checked)')?.getBoundingClientRect();
                window.__lastPopup.drawn = {
                    height: box.height, scrolls: list.scrollHeight > list.clientHeight,
                    markInView: !marked || (marked.top >= box.top - 1 && marked.bottom <= box.bottom + 1),
                    focus: drawn.contains(document.activeElement) && document.activeElement.classList.contains('pm-choices-mark'),
                };
                drawn.remove();
            }
            // An answer given as a function: something else happens while the question is up.
            const answer = typeof next === 'function' ? next() : next;
            // A list to choose from: a name marks its row, a list of names exactly those, then OK. Answered
            // true, it is agreed to as it stands.
            const rows = message instanceof Element ? [...message.querySelectorAll('.pm-choices-row')] : [];
            if (!rows.length || typeof answer === 'boolean' || answer == null) return answer;
            const wanted = [answer].flat();
            const nameOf = row => row.querySelector('.pm-choices-name').firstChild.textContent;
            for (const row of rows) {
                const input = row.querySelector('input');
                if (input.checked !== wanted.includes(nameOf(row))) input.click();
            }
            const missing = wanted.filter(name => !rows.some(row => nameOf(row) === name));
            if (missing.length) throw new Error(`no such choice: ${missing.join(', ')}`);
            return true;
        },
        SlashCommandParser: { commands: slashCommands, addCommandObject(command) { slashCommands[command.name] = command; } },
        SlashCommand: { fromProps: props => ({ ...props }) },
        SlashCommandArgument: { fromProps: props => ({ ...props }) },
        SlashCommandNamedArgument: { fromProps: props => ({ ...props }) },
        // Read as SillyTavern reads it (st-command.js): parsed with the flags given, else loosely
        // (the usual user default), then every argument substituted as the macro setting says.
        async executeSlashCommandsWithOptions(text, options = {}) {
            slash.push(text);
            if (!options?.parserFlags?.[1]) window.__slashLoose.push(text);
            let commands;
            try {
                commands = window.__stCommand.parse(text, options?.parserFlags);
            } catch (e) {
                window.__slashErrors.push([text, String(e?.message ?? e)]);
                return;
            }
            // As SillyTavern reads the setting: unset means the older macro code.
            const engine = powerUserSettings.experimental_macro_engine === true;
            for (const command of commands) {
                const args = Object.fromEntries(Object.entries(command.named).map(([key, value]) => [key, window.__stCommand.deliver(value, { engine })]));
                const value = window.__stCommand.deliverUnnamed(command.unnamed, { engine });
                window.__received.push({ command: command.name, args, value });
                await runCommand(command.name, args, value);
                // On request, the whole of a switch: the tile is marked, and SillyTavern says who is on.
                if (window.__switchTells && command.name === 'persona-set' && args.mode !== 'temp') {
                    const chosen = findPersona(value);
                    if (chosen) window.__selectAvatar(chosen.avatar);
                    await eventSource.emit(event_types.PERSONA_CHANGED, activeAvatar());
                }
            }
        },
        // SillyTavern's synchronous counter blocks on a server request; counted so a test can
        // prove it is never called.
        getTokenCount(text) { window.__syncTokenCalls = (window.__syncTokenCalls ?? 0) + 1; return Math.ceil(String(text).length / 3); },
        // Counted, and failing at once on request, to check a broken counter is not looped on.
        getTokenCountAsync(text) {
            window.__asyncTokenCalls = (window.__asyncTokenCalls ?? 0) + 1;
            if (window.__tokenFail) return Promise.reject(new Error('tokenizer down'));
            return new Promise(r => setTimeout(() => r(Math.ceil(String(text).length / 3)), 20));
        },
    });
    window.SillyTavern = { getContext: ctxOf };
    window.__macros = macros;
    window.__setName1 = v => { name1 = v; };
    // Another chat with the same character, or the same one again.
    window.__openChat = async id => { window.__chatId = id; await eventSource.emit(event_types.CHAT_CHANGED, id); };
    window.__emit = (type, ...args) => eventSource.emit(event_types[type], ...args);
    window.__selectAvatar = id => {
        for (const n of document.querySelectorAll('#user_avatar_block [data-avatar-id]')) n.classList.toggle('selected', n.dataset.avatarId === id);
        name1 = powerUserSettings.personas[id];
    };
    window.toastr = (() => {
        const log = window.__toasts = [];
        const show = kind => msg => { log.push([kind, msg]); const t = document.createElement('div'); t.className = `toast toast-${kind}`; t.textContent = `${kind}: ${msg}`; document.getElementById('toast-container')?.append(t); setTimeout(() => t.remove(), 3000); };
        return { info: show('info'), success: show('success'), warning: show('warning'), error: show('error') };
    })();
    // The async clipboard, stubbed: the last text written is kept. __clipboardOff() takes it away,
    // as on an insecure origin, and counts document.execCommand('copy') calls instead.
    const stubClipboard = value => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
    stubClipboard({ writeText: async text => { window.__copied = String(text); } });
    window.__copied = null;
    window.__execCopies = [];
    window.__clipboardOff = () => {
        stubClipboard(undefined);
        const real = document.execCommand.bind(document);
        document.execCommand = command => {
            const field = document.activeElement;
            const result = real(command);
            window.__execCopies.push({
                command, result, tag: field?.tagName ?? null, text: field?.value ?? null,
                inHost: !!field?.closest?.('dialog[open]'),
                selected: field ? field.selectionEnd - field.selectionStart : 0,
            });
            return result;
        };
        return () => { document.execCommand = real; stubClipboard({ writeText: async text => { window.__copied = String(text); } }); };
    };
    // Intercept network calls the extension makes.
    const realFetch = window.fetch.bind(window);
    window.__fetches = [];
    window.fetch = async (url, opts) => {
        const u = String(url);
        window.__fetches.push(u);
        if (u.startsWith('/api/sprites/get')) {
            // A slow server, on request, to check that no SillyTavern event waits for this.
            if (window.__spriteDelay) await new Promise(r => setTimeout(r, window.__spriteDelay));
            // A failing one, to check a failed listing is not reported as an empty folder.
            if (window.__spriteFail) return new Response('listing down', { status: 500 });
            const name = decodeURIComponent(u.split('name=')[1] ?? '');
            // What current SillyTavern answers (src/endpoints/sprites.js): the label is
            // the file name lowercased and cut at the first dash or dot, the path is
            // unencoded and stamped with the file's mtime.
            const files = window.__spriteFiles[name] ?? [];
            const listing = files.map(file => {
                const base = file.replace(/\.[^.]*$/, '').toLowerCase();
                return { label: base.match(/^(.+?)(?:[-\\.].*?)?$/)?.[1] ?? base, path: `/characters/${name}/${file}?t=20261103000000` };
            });
            return new Response(JSON.stringify(listing), { status: 200 });
        }
        if (u.startsWith('/api/sprites/upload')) {
            // On request: a server gone to sleep, which answers nothing until the request's own limit.
            if (window.__uploadHang) return new Promise((_, reject) => { opts.signal.addEventListener('abort', () => reject(opts.signal.reason)); });
            // What went up, for the smoke test: the file's name, format and pixel size.
            const file = opts?.body instanceof FormData ? [...opts.body.values()].find(value => value instanceof File) : null;
            if (file) {
                const bitmap = await createImageBitmap(file).catch(() => null);
                (window.__uploads ??= []).push({ name: file.name, type: file.type, width: bitmap?.width ?? null, height: bitmap?.height ?? null });
            }
            return new Response('{}', { status: 200 });
        }
        if (u.startsWith('/api/sprites/delete')) return new Response('{}', { status: 200 });
        if (u.startsWith('/api/avatars/upload')) return new Response('{}', { status: 200 });
        if (u.startsWith('/thumb/') || u.startsWith('/characters/') || u.startsWith('User Avatars/')) {
            const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
            return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return realFetch(url, opts);
    };
    // Where SillyTavern's hotkeys listen (processHotkeys): every key heard here it would act on.
    window.__documentKeys = [];
    document.addEventListener('keydown', e => window.__documentKeys.push([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.key].filter(Boolean).join('+')));
    document.addEventListener('DOMContentLoaded', () => {
        const chatEl = document.getElementById('chat');
        chat.forEach((m, i) => { const d = document.createElement('div'); d.className = 'mes'; d.setAttribute('mesid', i); const t = document.createElement('div'); t.className = 'mes_text'; t.textContent = m.mes; d.append(t); chatEl.append(d); });
        setTimeout(() => eventSource.emit(event_types.APP_READY), 20);
    });
})();
