// Every sentence, label and title the user can read, in one place: pure data and a few
// formatters, so any screen can import it and tests read it in plain Node.
//
// The UI says item, choice and group (and edit for the compose tab) where code says section,
// variant and label. Data keys, log kinds, classes, ids and function names keep the old words,
// so a wording change never needs a settings migration.
//
// Writing rules (test/wording.test.mjs): every clause ends on a real noun in Korean
// software-manual register, never a conjugated verb or a verb bent into noun form. Say
// current/that, not the demonstrative this, and name the extension via APP_NAME. Empty
// states are a bare negation; a gesture may be an arrow.
//
// Confirm dialogs (test/strings.test.mjs) name the act and stop: no question, at most 60
// characters. What the act takes along, replaces or cannot undo goes in brackets.

function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const inner of Object.values(value)) deepFreeze(inner);
    }
    return value;
}

// The extension's name, written only here so the screens cannot disagree.
const APP_NAME = '페르소나 관리자';

// Korean particles follow the last syllable of the word they attach to, here often user text.
// jong gives that syllable's final consonant index (0 for none), or null when the word does
// not end in hangul; the sentence then prints both forms.
function jong(word) {
    const last = String(word ?? '').slice(-1);
    if (last < '가' || last > '힣') return null;
    return (last.charCodeAt(0) - 0xAC00) % 28;
}

function iRaneun(word) {
    const j = jong(word);
    return j === null ? '(이)라는' : (j ? '이라는' : '라는');
}

// Counts with digit grouping. The locale is explicit: node and browsers default differently.
function num(value) {
    return (typeof value === 'number' && Number.isFinite(value))
        ? value.toLocaleString('ko-KR')
        : String(value);
}

// The ro/euro particle takes its short form after a vowel and after a final rieul (jong 8).
function euRo(word) {
    const j = jong(word);
    return j === null ? '(으)로' : (j === 0 || j === 8 ? '로' : '으로');
}

export const STRINGS = deepFreeze({
    /* Shared by more than one screen, so they never say different things. */
    common: {
        add: '추가',
        apply: '적용',
        cancel: '취소',
        // The OK of a popup listing what to choose from (quickbar.js askChoiceIndex).
        choose: '선택',
        close: '닫기',
        duplicate: '복제',
        rename: '이름 변경',
        remove: '삭제',
        save: '저장',
        create: '만들기',
        more: '더 보기',
        // The count is what the user acts on, so it leads.
        emptyItems: n => `선택지 미지정 항목 ${n}개`,
        cannotSaveNow: '현재 저장 불가',
        personaChanged: '페르소나 변경으로 작업 취소',
        personaChangedNotSaved: '페르소나 변경으로 저장 취소',
        readOnly: '더 새로운 확장 버전의 데이터라 읽기 전용. 확장 업데이트 후 편집 가능',
        versionNotApplicable: '해당 버전은 현재 페르소나에 적용 불가',
        // Shown when adopting split the description by its titles.
        adoptSplit: n => `관리 시작 완료. 기존 설명문을 항목 ${n}개로 분리`,
        adoptDone: '관리 시작 완료',
        // The adopt mode, offered right beside 관리 시작 (the same setting as the drawer's).
        adoptModeLabel: '설명문 넣는 방식',
        adoptModeAria: '관리 시작 때 설명문 넣는 방식',
        // Under the mode select, keyed by the stored adoptSplitMode: what a start does to the text.
        adoptModeResults: {
            whole: '설명문 전체를 전문 항목 하나에 배치. 글자 변경 없음',
            own: '설명문의 제목과 순서 그대로 항목 구성. 글자 변경 없음',
            defaults: '제목 아래 글을 기본 항목으로 이동. 제목 모양과 순서 변경',
        },
        // An outside edit kept as a choice before a write replaced it.
        outsideKept: section => `SillyTavern에서 고친 설명문을 '${section}' 항목의 선택지로 보관`,
        savedActiveUnknown: '저장 완료. 사용 중인 페르소나 미확인으로 프롬프트 반영 보류. SillyTavern에서 페르소나 재선택 필요',
        outsideKeptLabel: stamp => {
            const d = new Date(Number(stamp) || 0);
            const two = n => String(n).padStart(2, '0');
            return `외부 수정 ${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
        },
        openManagerFailed: '관리자 화면 열기 실패',
        // A persona created under the file name of one deleted in SillyTavern (index.js markDeleted).
        recordRetired: name => `"${name}" 새 페르소나로 인식. 파일 이름이 같은 삭제된 페르소나의 관리 데이터 제거`,
        newVersionName: '새 버전 이름',
        // A name box confirmed blank; a cancel stays silent.
        nameRequired: '이름 입력 필요',
        // The whole description as SillyTavern holds it, one tap on both screens (quickbar.js copyAndSay).
        copyDescription: '설명문 복사',
        copyDescriptionAria: '현재 설명문 전체 복사',
        copyDone: n => `복사 완료 (${n}자)`,
        copyEmpty: '복사할 내용 없음',
        fileReadFailed: error => `파일 불러오기 실패: ${error}`,
        noFileRead: '현재 브라우저에서 파일 읽기 불가',
        noDownload: '현재 브라우저에서 파일 내려받기 불가',
        copyFailed: '복사 실패',
        none: '없음',
        // The combination a version apply replaced, when it was not a saved version (quickbar-pure.js
        // rememberCombo). The version's picture is not part of it.
        restorePrevious: label => `직전 구성 복원: ${label}`,
        // The open chat has messages this page does not show, so nothing is saved into it (ctx.js).
        chatBehind: '다른 기기에서 이어진 채팅. 현재 화면은 이전 내용, 새로고침 필요',
        // Another chat was opened before the server said whether the former one could be saved.
        chatLeft: '이전 채팅의 변경 사항 저장 실패',
        saveToVersion: name => `현재 구성으로 덮어쓰기: ${name}`,
        restoreDone: '직전 구성 복원 완료. 이미지는 유지',
        restoreGone: '직전 구성 복원 불가. 삭제된 선택지 포함',
        // A switch that leaves the screen open.
        switchedTo: name => `${name}${euRo(name)} 페르소나 전환 완료`,
        // A pick naming a deleted choice. Never snapped to the first option, which would
        // show a combination the prompt does not contain.
        deletedChoiceOption: '(삭제된 선택지)',
        popupBlocked: '현재 브라우저에서 확인 창 차단 또는 취소. 변경 사항 없음',
        // SillyTavern's popup threw: answered as a cancel, so nothing is written.
        popupFailed: '확인 창 열기 실패. 변경 사항 없음',
        // Deleting SillyTavern personas (quickbar.js deletePersonas), from either screen.
        personaDeleteNoCommand: '현재 SillyTavern 빌드에 페르소나 삭제 커맨드 없음',
        personaDeleteReadOnly: '읽기 전용이라 페르소나 삭제 불가',
        personaDeleteNothing: '삭제할 페르소나 없음',
        personaDeleteKeepOne: '모든 페르소나 삭제 불가. 하나 이상 유지 필요',
        // notes: what SillyTavern changes besides, one line each (the notes below), or nothing.
        confirmPersonaDelete: (n, list, notes) => `페르소나 ${n}개 삭제: ${list} (관리 데이터 포함, 복구 불가. 에셋 그림은 유지)${notes ? `\n${notes}` : ''}`,
        personaDeleteActiveNote: '사용 중인 페르소나 포함. 삭제 후 SillyTavern이 다른 페르소나로 전환',
        personaDeleteDefaultNote: '기본 페르소나 포함. 삭제 후 기본 페르소나 설정 해제',
        personaDeleteLockedNote: '현재 채팅에 고정된 페르소나 포함. 삭제 후 고정 해제',
        personaDeleteUnsafe: n => `커맨드로 지정할 수 없는 파일 이름이라 삭제 불가: ${n}개. SillyTavern 페르소나 화면에서 직접 삭제`,
        personaDeleteStopped: 'SillyTavern이 고르지 않은 페르소나까지 삭제해 남은 삭제 중단',
        nameListMore: n => `외 ${n}개`,
        personaDeleted: n => `페르소나 ${n}개 삭제 완료`,
        personaDeleteFailed: n => `페르소나 ${n}개 삭제 실패`,
        noRegisterMacro: '현재 빌드에 매크로 등록 기능이 없어 에셋 매크로 사용 불가. 나머지 기능은 정상 동작',
        copySuffix: name => `${name} 복사본`,
        // The one separator for every single-line list.
        dotSeparator: ' · ',
        /* Search and paging, shared by every list. */
        search: '검색',
        searchClose: '검색 닫기',
        searchNoHits: '검색 결과 없음',
        pagerAria: '페이지 이동',
        pageFirst: '처음',
        pagePrev: '이전',
        pageNext: '다음',
        pageLast: '마지막',
        pageOf: (page, pages) => `${page}/${pages}`,
        // The detected languages, keyed by detectLanguage's answers.
        languageNames: {
            ko: '한국어',
            ja: '일본어',
            zh: '중국어',
            en: '영어',
        },
    },

    /* The quick switch panel. */
    quick: {
        iconAria: title => `${APP_NAME}: ${title}`,
        // Icon label with no version selected, and the suffix once picks move off it.
        iconNoVersion: '버전 없음',
        iconModifiedSuffix: ' (수정 있음)',
        // Each names its direction: the manager's text back, or SillyTavern's text in.
        divergeRevert: '관리자 내용 복원',
        divergeAbsorb: 'SillyTavern 수정 가져오기',
        divergeRevertNote: '복원 시 SillyTavern 수정은 선택지로 보관',
        divergeLater: '나중에',
        // Indexed by the stored sortBy value.
        sortNames: {
            name: '이름순',
            nameDesc: '이름 역순',
            recent: '최근 사용순',
            recentOld: '오래된 사용순',
            modified: '최근 수정순',
            modifiedOld: '오래된 수정순',
            created: '최근 만든 순',
            createdOld: '오래전 만든 순',
            versions: '버전 많은 순',
            versionsFew: '버전 적은 순',
            size: '설명문 긴 순',
            sizeSmall: '설명문 짧은 순',
        },
        // Indexed by the stored rosterViewMode.
        viewCaption: '보기:',
        viewNames: {
            list: '목록',
            tiles: '타일',
            tilesNamed: '타일+이름',
        },
        autoNameApplied: name => `대화 언어에 맞춰 이름 변경: ${name}`,
        panelAria: '빠른 패널',
        currentAria: '현재 페르소나',
        currentTokens: tokens => `토큰 ${num(tokens)}`,
        // SillyTavern's own persona locks (persona-lock.js), one switch each.
        headLocks: '고정',
        locksAria: '현재 페르소나 고정',
        lockNames: { chat: '채팅', character: '캐릭터', group: '그룹 채팅', default: '기본' },
        lockTitles: {
            chat: '현재 채팅을 열 때마다 현재 페르소나 사용',
            character: '현재 캐릭터의 채팅을 열 때 현재 페르소나 사용',
            group: '현재 그룹 채팅을 열 때 현재 페르소나 사용',
            default: '고정도 보낸 메시지도 없는 채팅에 현재 페르소나 사용',
        },
        lockNeedsChat: '열린 채팅 없음',
        lockFailed: '페르소나 고정 변경 실패',
        // Another persona is locked where this one is only switched to.
        lockReopens: (name, why) => `채팅을 다시 열면 ${name} 페르소나로 전환 (${why})`,
        // Said when a chat opens: whoever wrote in it last is on again.
        senderBack: name => `채팅의 마지막 페르소나로 전환: ${name}`,
        // Also the marks of the persona lists.
        lockReasons: { chat: '채팅 고정', character: '캐릭터 고정', group: '그룹 채팅 고정', default: '기본 페르소나' },
        // Beside that line: the way back to the persona locked here.
        lockSwitch: '지금 전환',
        lockSwitchAria: name => `고정된 페르소나로 지금 전환: ${name}`,
        // The search of the persona lists, and what it found a persona by when its name does not show it.
        searchPersonas: '이름, 버전, 태그, 설명문',
        foundName: language => `${language} 이름`,
        foundIn: { title: '제목', tags: '태그', versions: '버전', description: '설명문' },
        headVersion: '버전',
        headItems: '항목 선택지',
        headPersona: '페르소나',
        recentAria: '최근 사용한 페르소나',
        // On that heading while it stands at the top over the scrolled list, with an arrow for its mark.
        toTop: '맨 위로 이동',
        unknownName: '(미확인)',
        adoptRow: '현재 페르소나 관리 시작',
        // Under a disabled 관리 시작: SillyTavern has no persona this panel can name.
        adoptNeedsPersona: '사용 중인 페르소나 미확인. SillyTavern에서 페르소나 선택 후 다시 시도',
        // The send-row icon's mark, said in its tooltip and accessible name.
        statusNames: {
            diverged: 'SillyTavern 수정 대기',
            readOnly: '읽기 전용',
            ambiguous: '이름 중복으로 편집 잠금',
        },
        noVersions: '저장된 버전 없음',
        // A version linked to the character whose chat was opened, and /pm-version.
        linkApplied: name => `캐릭터에 연결된 버전 적용: ${name}`,
        linkHeld: name => `SillyTavern에서 고친 설명문이 있어 캐릭터에 연결된 버전 적용 보류: ${name}`,
        linkApply: name => `현재 캐릭터에 연결된 버전 적용: ${name}`,
        linkNotApplicable: name => `삭제된 선택지가 있어 캐릭터에 연결된 버전 적용 불가: ${name}`,
        defaultApplied: name => `기본 버전 적용: ${name}`,
        defaultHeld: name => `SillyTavern에서 고친 설명문이 있어 기본 버전 적용 보류: ${name}`,
        defaultNotApplicable: name => `삭제된 선택지가 있어 기본 버전 적용 불가: ${name}`,
        chatRestored: name => `현재 채팅의 마지막 구성 복원: ${name}`,
        chatHeld: name => `SillyTavern에서 고친 설명문이 있어 현재 채팅의 마지막 구성 복원 보류: ${name}`,
        linkHere: '현재 캐릭터 연결',
        unlinkHere: '현재 캐릭터 연결 해제',
        versionNotFound: name => `해당 이름의 버전 없음: ${name}`,
        versionCommandHelp: '현재 페르소나의 버전을 이름으로 적용. 이름을 생략하면 사용 중인 버전 이름만 반환',
        versionCommandName: '버전 이름',
        itemNotFound: name => `해당 이름의 항목 없음: ${name}`,
        choiceNotFound: (item, name) => `항목 "${item}"에 해당 이름의 선택지 없음: ${name}`,
        choiceCommandHelp: '현재 페르소나에서 한 항목의 선택지를 이름으로 변경. 선택지 이름을 생략하면 사용 중인 선택지 이름만 반환',
        choiceCommandItem: '항목 이름',
        choiceCommandChoice: '선택지 이름',
        // What takes back the last version delete, or the last overwrite, in full.
        undoRow: label => `삭제 취소: ${label}`,
        overwriteBackRow: label => `덮어쓰기 취소: ${label}`,
        // Per-language names in the quick panel. It always shows the persona being played,
        // so there is no list-only scope to choose.
        headNames: '언어별 이름',
        noLocalNames: '등록된 이름 없음',
        localNamesElsewhere: '관리자 편집 탭에서 언어별 이름 등록',
        autoNameRow: '대화 언어에 맞춰 자동 적용',
        confirmNameClash: name => `이름 "${name}" 적용 (대화 속 동명 인물 있음)`,
        namesNeedWritable: '현재 상태에서 이름 변경 불가',
        saveCurrentAsVersion: '+ 현재 구성을 버전으로 저장',
        // Beside 현재 구성으로 덮어쓰기: the same combination as a version of its own.
        newVersion: '새 버전',
        newVersionAria: '현재 구성을 새 버전으로 저장',
        // On the same line in their time: the combination replaced last, and the version linked to the open chat's character.
        restoreShort: '직전 구성 복원',
        linkShort: '연결 버전 적용',
        // [⋯] beside a version row: the screen reader hears which version's tools.
        versionToolsAria: name => `버전 "${name}" 관리`,
        chipAll: '전체',
        // Opens the group checkboxes; not called edit, which is the manager's tab name.
        groupEditToggle: '그룹 지정',
        editModeHint: '그룹 지정 중: 페르소나 누르기 → 그룹 체크',
        editModeEnd: '그룹 지정 종료',
        // Multi-select has its own button, not a long press: on a phone a long press on
        // portraits starts a text selection or an image save.
        selectToggle: '선택',
        selectedCount: n => `${n}개 선택`,
        selectNone: '선택 해제',
        selectAll: '전체 선택',
        selectModeEnd: '선택 종료',
        bulkPersonaDelete: '페르소나 삭제',
        // The bulk bar's one [삭제] asks which of the two deletes is meant.
        bulkDeleteScopePrompt: n => `삭제 범위 고르기 (${n}개 선택)`,
        bulkDeleteScopeData: '관리 데이터만 삭제 (페르소나 유지)',
        bulkDeleteScopePersona: '페르소나까지 삭제 (복구 불가)',
        bulkGroup: '그룹에 넣기',
        bulkTagAdd: '태그 추가',
        bulkTagRemove: '태그 삭제',
        bulkNothing: '선택한 페르소나 없음',
        bulkTagPrompt: '추가할 태그',
        bulkTagNone: '선택한 페르소나에 태그 없음',
        bulkTagRemovePrompt: '삭제할 태그',
        bulkTagAdded: n => `페르소나 ${n}개에 태그 추가`,
        bulkTagRemoved: n => `페르소나 ${n}개에서 태그 삭제`,
        bulkNoManaged: n => `선택한 ${n}개 모두 관리 데이터 없음`,
        bulkGrouped: (name, n) => `${name}에 페르소나 ${n}개 추가`,
        bulkTagNoChange: '바뀐 페르소나 없음',
        confirmBulkDelete: n => `페르소나 ${n}개의 관리 데이터 삭제 (복구 불가, SillyTavern 페르소나는 유지)`,
        bulkDeleted: n => `페르소나 ${n}개 관리 데이터 삭제 완료`,
        bulkGroupPrompt: '넣을 그룹 고르기',
        choiceNoMatch: '목록에 없는 값',
        choiceNone: '선택한 값 없음',
        newGroupPlaceholder: '새 그룹',
        sortCaption: '정렬:',
        rosterUnavailable: '페르소나 목록 불러오기 실패',
        // The bottom row's way into the manager (its edit tab).
        openManager: '관리자',
        openManagerAria: '관리자 화면 열기',
        footerAria: tab => `관리자 화면: ${tab}`,
        // The bottom row's first cell: the whole description, open for typing.
        footerEdit: '편집',
        openFullTextAria: '전문 편집 화면 열기',
        rosterToolsAria: '목록 도구: 정렬, 보기, 선택, 그룹 지정',
        // A closed fold's summary, and the row being switched to.
        foldCount: n => `${n}개`,
        foldAuto: '자동',
        switching: '전환 중',
        stateUnread: '상태 미확인',
        // name: the first doubled name, when known.
        ambiguous: name => (name
            ? `이름이 같은 페르소나 여럿: "${name}". 이름 변경 전까지 편집 잠금. 페르소나 전환은 가능`
            : '이름이 같은 페르소나가 여럿이라 대상 판별 불가. 편집 잠금'),
        divergedBanner: 'SillyTavern에서 설명문 직접 수정. 관리자 내용과 불일치',
        divergedBannerAuto: why => `SillyTavern에서 설명문 직접 수정, 자동 반영 불가. ${why}`,
        // The difference came from a settings import, not from typing in SillyTavern's box.
        divergedBannerImported: '설정 가져오기 후 관리자 내용과 SillyTavern 설명문 불일치',
        absorbNoItem: '가져올 항목 없음',
        absorbNoMatch: '항목 제목이 바뀌어 항목별 가져오기 불가. 복원 또는 직접 편집',
        absorbNoTitles: '항목 제목 "없음" 설정으로 항목별 가져오기 불가. 복원 또는 직접 편집',
        absorbDoubled: '항목 제목과 같은 줄이 더 생겨 항목별 가져오기 불가. 복원 또는 직접 편집',
        switchAmbiguous: name => `${name}${iRaneun(name)} 이름이 여럿이라 전환 대상 확정 불가`,
        noSwitchCommand: '현재 빌드에 페르소나 전환 슬래시 커맨드 없음',
        switchFailed: name => `${name}${euRo(name)} 페르소나 전환 실패`,
        versionBadge: n => `버전 ${n}`,
    },

    /* The manager screen. */
    manager: {
        screenAria: APP_NAME,
        tabs: {
            compose: '편집',
            versions: '버전',
            history: '이력',
            assets: '에셋',
            labels: '그룹',
        },
        // What the arrow on the active tab says a second tap does.
        tabEnds: { up: '맨 위로 이동', down: '맨 아래로 이동' },
        // Keyed by the stored log kind, which never changes; only these labels may.
        logKinds: {
            import: '관리 시작',
            'persona-create': '페르소나 생성',
            'image-bind': '이미지 지정 변경',
            'image-apply': '이미지 교체',
            'image-restore': '원본 되돌리기',
            'section-add': '항목 추가',
            'section-rename': '항목 이름 변경',
            'section-move': '항목 이동',
            'section-delete': '항목 삭제',
            'variant-add': '선택지 추가',
            'variant-rename': '선택지 이름 변경',
            'variant-duplicate': '선택지 복제',
            'variant-move': '선택지 순서 변경',
            'variant-delete': '선택지 삭제',
            'variant-edit': '내용 편집',
            pick: '활성 선택지 변경',
            'pick-moved': '활성 선택지 이동',
            'version-create': '버전 생성',
            'version-apply': '버전 적용',
            'version-rename': '버전 이름 변경',
            'version-duplicate': '버전 복제',
            'version-overwrite': '버전 덮어쓰기',
            'version-repick': '버전 구성 수정',
            'version-delete': '버전 삭제',
            'version-move': '버전 순서 변경',
            'version-link': '캐릭터 연결 변경',
            'version-default': '기본 버전 변경',
            restore: '되돌리기',
            'history-evicted': '이력 정리',
            'history-expired': '이력 기간 만료',
            'history-clear': '이력 전체 삭제',
            'compose-missing': '선택지 미지정 항목',
            'diverge-revert': '관리자 내용 복원',
            'diverge-absorb': 'SillyTavern 수정 가져오기',
            'diverge-auto': 'SillyTavern 수정 자동 반영',
            'diverge-kept': 'SillyTavern 수정 보관',
            'tag-add': '태그 추가',
            'tag-remove': '태그 삭제',
            'heading-format': '제목 형식 변경',
            'asset-upload': '에셋 업로드',
            'asset-delete': '에셋 삭제',
            'asset-select': '버전 에셋 선택',
            'avatar-cycle': '메시지 아바타 설정',
            'image-crop': '이미지 위치·크기 조절',
            'split-headings': '제목별 분류',
            'split-own': '원래 항목으로 재구성',
            placement: '프롬프트 배치 변경',
            lorebook: '월드인포 연결',
            'name-local': '언어별 이름 변경',
            'persona-copy': '페르소나 복사',
            'persona-import': '파일에서 가져오기',
            'name-apply': '페르소나 이름 변경',
            'name-auto': '언어별 이름 자동 적용',
            'undo-delete': '삭제 취소',
            'undo-overwrite': '덮어쓰기 취소',
            'undo-replace': '이전 데이터 복원',
        },
        // The detail text a change-log row shows beside its kind.
        logDetails: {
            evicted: n => `총량 상한으로 이력 ${n}건 정리`,
            // The kind already names the cause (expiry), so only the count.
            expired: n => `${n}건 정리`,
            // A lowered per-choice cap: the byte budget's kind, with its own reason.
            trimmed: n => `보관 개수 상한으로 이력 ${n}건 정리`,
            linked: (version, name) => `${version}: ${name} 연결`,
            unlinked: (version, name) => `${version}: ${name} 연결 해제`,
            linkedCount: (version, n) => (n ? `${version}: 캐릭터·그룹 ${n}개 연결` : `${version}: 캐릭터 연결 모두 해제`),
            imported: '기존 설명문 그대로',
            importedSplit: n => `기존 설명문을 항목 ${n}개로 분리`,
            resplit: n => `본문 ${n}개`,
        },

        /* Shell and guards */
        // Closing with only the body editor unsaved asks nothing: the draft store keeps the text.
        draftKept: '임시 편집 보관. 해당 선택지 [편집] → 이어서 편집',
        // Unsaved text of the page before this one (manager-pure.js loadDrafts), at the start and on the full-text screen.
        draftsBack: n => `저장하지 않은 글 ${n}개 복원. 관리자 편집 탭에 표시`,
        fullTextBack: n => `저장하지 않은 본문 ${n}개 복원. [전체 저장] 전까지 미반영`,
        fullTextWaiting: '전문 편집에 저장하지 않은 글 있음',
        targetMovedNotSaved: '대상 페르소나 변경으로 저장 취소',
        noSettings: '설정 불러오기 실패로 관리자에서 저장 불가',
        notAdopted: '아직 관리를 시작하지 않은 페르소나',
        refusalNoRoot: '설정 불러오기 실패로 저장 불가',
        refusalReadOnly: '더 새로운 확장 버전의 데이터라 관리자에서 저장 불가',
        refusalAmbiguous: '이름이 같은 페르소나가 여럿이라 사용 중인 페르소나 판별 불가. 저장 취소',
        refusalUnknownPersona: 'SillyTavern에 존재하지 않는 페르소나',
        stateUnread: '상태 미확인',
        ambiguous: '이름이 같은 페르소나가 여럿이라 사용 중인 페르소나 판별 불가. 이름 변경 전까지 편집 잠금',
        personaGone: 'SillyTavern에 존재하지 않는 페르소나. 위에서 다른 페르소나 고르기',
        divergedBanner: 'SillyTavern에서 설명문 직접 수정. 관리자 내용과 불일치. 저장 시 SillyTavern 수정은 선택지로 보관',
        divergeReverted: '관리자 내용 복원 완료',
        divergeAbsorbed: 'SillyTavern 수정 가져오기 완료',
        missingBanner: (n, names) => `선택지 미지정으로 프롬프트에서 빠지는 항목 ${n}개: ${names}`,
        noContext: 'SillyTavern 연결 실패',

        /* Compose tab */
        personaTagsHead: '태그',
        tagAdd: '+ 태그',
        tagAddPrompt: '새 태그',
        moreOf: name => `${name} 더 보기`,
        confirmDropTag: tag => `태그 "${tag}" 떼기`,
        tagDuplicate: '이미 있는 태그',
        tagGone: '이미 삭제된 태그',
        // Heading format, per persona; the drawer only sets a new persona's default. The
        // options show the printed result rather than format names.
        headingFormatLabel: '항목 제목',
        headingFormatAria: '프롬프트에 넣을 항목 제목 형식',
        headingFormatNames: {
            none: '없음',
            plain: '이름:',
            markdown: '## 이름',
        },
        // The description's own title style, shown as the pattern it prints.
        headingFormatOwn: open => `원래 형식 (${String(open ?? '').split('{name}').join('이름')})`,
        headingFormatHint: '각 항목 본문 앞에 항목 이름을 넣는 형식. 없음이면 본문만 연결. 원래 형식은 가져온 설명문의 제목 모양 그대로',
        // One-off tools, a setting row under the edit tab's [설정]; each button's effect is written under it.
        itemToolsHead: '항목 정리',
        itemToolsSummary: '항목 채우기, 분류, 재구성, 삭제',
        fillDefaults: '기본 항목 채우기',
        fillDefaultsTitle: '외모, 성격 같은 기본 항목 중 없는 항목 추가',
        confirmFillDefaults: n => `기본 항목 ${n}개 추가`,
        fillDefaultsNothing: '추가할 기본 항목 없음',
        fillDefaultsDone: n => `항목 ${n}개 추가 완료`,
        // Split a description adopted whole by the titles inside it.
        resplit: '제목별 분류',
        resplitTitle: '본문 속 제목 줄(## 외모, [외모], 외모:)을 기준으로 각 항목에 배치',
        confirmResplit: (targets, created) => (created
            ? `제목 기준 분류: 항목 ${targets}개, 새 항목 ${created}개 (기존 본문 뒤에 추가)`
            : `제목 기준 분류: 항목 ${targets}개 (기존 본문 뒤에 추가)`),
        resplitNothing: '나눌 제목 줄 없음',
        // Rebuild the sections from the description's own, keeping their names and title style.
        ownSplit: '원래 항목으로 재구성',
        ownSplitTitle: '본문이 이미 제목으로 나뉘어 있으면 그 제목 이름 그대로 항목을 다시 구성',
        confirmOwnSplit: (n, names) => `항목 ${n}개로 다시 구성: ${names}`.slice(0, 60) + '\n기존 항목·선택지와 빈 선택지의 이력 삭제. 직후 [이전 데이터 복원] 가능',
        ownSplitNothing: '같은 모양의 제목 줄 2개 미만. 재구성 불가',
        ownSplitNotOnly: '본문이 한 항목의 활성 선택지에만 있을 때 사용 가능',
        ownSplitNotExact: '원래 형식 재현 불가로 재구성 취소 (본문 없는 제목, 같은 모양을 다르게 쓴 제목 등)',
        ownSplitDone: n => `항목 ${n}개로 다시 구성 완료. 이전 본문은 이력 탭에서 복구 가능`,
        ownSplitDoneNoHistory: n => `항목 ${n}개로 다시 구성 완료. 이력 보관 개수 0으로 이전 본문 미보관`,
        resplitDraft: '저장하지 않은 본문 편집이 있어 분류 불가',
        confirmUndoDraft: act => `${act} (새 항목에 입력하고 저장하지 않은 본문은 삭제)`,
        ownSplitDraft: '저장하지 않은 본문 편집이 있어 재구성 불가',
        resplitDone: n => `본문 ${n}개 정리 완료. 이전 내용은 이력 탭에서 복구 가능`,
        resplitDoneNoHistory: n => `본문 ${n}개 정리 완료. 이력 보관 개수 0으로 이전 내용 미보관`,
        newItemName: '새 항목 이름',
        itemName: '항목 이름',
        itemGone: '삭제된 항목',
        lastItemKept: '마지막 항목은 삭제 불가',
        // Moves the item's pick to a choice with no text (manager-pure.js blankChoice), named so when new.
        leaveOut: '프롬프트에서 제외',
        leaveOutTitle: '본문이 빈 선택지로 변경. 다시 넣으려면 원래 선택지 고르기',
        leftOutAlready: '이미 프롬프트에서 빠진 항목',
        blankChoiceName: '미사용',
        confirmDropItem: name => `항목 "${name}" 삭제 (선택지 전부 포함). 직후 [삭제 취소] 가능`,
        // Deleting several items at once: a select mode over the item list.
        itemSelect: '여러 항목 삭제',
        itemSelectTitle: '삭제할 항목 누르기 → 고른 항목을 한 번에 삭제',
        itemSelectAll: '전체 선택',
        itemSelectNone: '선택 해제',
        itemDropNothing: '선택한 항목 없음',
        confirmDropItems: n => `항목 ${n}개 삭제 (선택지와 이력 포함). 직후 [삭제 취소] 가능`,
        confirmDropAllItems: n => `항목 ${n}개 전부 삭제 (선택지와 이력 포함). 빈 항목 하나는 유지. 직후 [삭제 취소] 가능`,
        itemsDropped: n => `항목 ${n}개 삭제 완료`,
        // The one-step undo of an item, choice or version delete (manager-pure.js armUndo). The
        // label names what went; it is also the change-log detail of the undo.
        undoLabels: {
            item: name => `항목 "${name}"`,
            items: n => `항목 ${n}개`,
            choice: label => `선택지 "${label}"`,
            version: name => `버전 "${name}"`,
        },
        undoBanner: label => `${label} 삭제 완료`,
        undoButton: '삭제 취소',
        undoDone: '삭제 취소 완료',
        undoStale: '삭제 취소 불가. 삭제 후 다른 변경 있음',
        // The same way back after a copy or a file took a persona's record's place.
        replacedBanner: label => `${label} 완료. 기존 데이터 대체`,
        replacedButton: '이전 데이터 복원',
        replacedDone: '이전 데이터 복원 완료',
        replacedStale: '이전 데이터 복원 불가. 대체 후 다른 변경 있음',
        // The one empty item left when every item is deleted.
        emptyItemName: '본문',
        addItem: '+ 항목 추가',
        noItems: '항목 없음',
        dragHandle: '끌어서 순서 변경',
        moveUp: '위로 이동',
        moveDown: '아래로 이동',
        // Stored in the data as a new section's first choice name.
        defaultChoiceLabel: '기본',
        // A choice made for a saved version that has no text in an item (classify.js applyResplit).
        emptyChoiceLabel: '빈 본문',
        // What 미사용 is called once it has a text (store.js keepLeftOut).
        writtenChoiceLabel: '새 선택지',
        newChoiceName: '새 선택지 이름',
        choiceNumbered: n => `선택지 ${n}`,
        // Beside [저장] of an open body: the text as another choice of the item, the stored one left as it is.
        saveAsNewChoice: '새 선택지로 저장',
        saveAsNewChoiceTitle: '저장된 본문은 유지하고 현재 글을 같은 항목의 새 선택지로 추가',
        choiceName: '선택지 이름',
        choiceGone: '삭제된 선택지',
        choiceUndeletable: '삭제할 수 없는 선택지',
        lastChoiceKept: '항목의 마지막 선택지는 삭제 불가',
        confirmDropChoice: label => `선택지 "${label}" 삭제. 직후 [삭제 취소] 가능`,
        confirmDropChoiceUsed: (label, count) => `선택지 "${label}" 삭제. 해당 선택지를 쓰는 버전 ${count}개 적용 불가. 직후 [삭제 취소] 가능`,
        addChoice: '+ 선택지 추가',
        activeChoiceAria: name => `${name} 활성 선택지`,
        pickMovedToFirst: '활성 선택지 삭제로 첫 선택지로 이동',
        editorHeading: (itemName, choiceLabel) => `${itemName} · ${choiceLabel}`,
        editorAria: label => `${label} 내용`,
        editorRestored: '임시 보관된 편집 복원. [저장] 전까지 미반영',
        editorDiscard: '임시 편집 버리기',
        editorDiscardTitle: '저장된 내용으로 되돌리기',
        editorCloseTitle: '편집기 닫기 (내용은 임시 보관)',
        // Worded unlike the header's close button, since both are on screen at once.
        editorBackToList: '접기',
        // The full-text and revise screens replace the tab's list, so their exit goes back to it.
        screenBackToList: '목록으로',
        editorOpen: '편집',
        editorOpenAria: (item, choice) => `${item} · ${choice} 본문 편집`,
        editNeedsPick: '활성 선택지 미지정',
        // inUse: the choice of the item that is on, when it is another one.
        bodySaved: (item, choice, inUse = '') => `${item} · ${choice} 저장 완료${inUse ? ` (사용 중: ${inUse})` : ''}`,
        saveAndUse: '저장 후 사용',
        choiceUsed: (item, choice) => `${item} · ${choice} 적용 완료`,
        // Appended to the size line while the editor or the full text holds unsaved typing.
        dirtyMark: ' · 저장 전 변경 있음',
        fullDirtyMark: n => ` · 저장 전 변경 ${n}건`,
        saveShortcutTitle: '저장 (Ctrl+S)',
        pendingDraft: '임시 편집 있음',
        nothingChanged: '변경 사항 없음',

        // Size line; tokens appear once SillyTavern has counted them (tokens.js).
        sizeLine: (chars, bytes) => `글자 ${num(chars)} · 바이트 ${num(bytes)}`,
        sizeLineTokens: (chars, bytes, tokens) => `글자 ${num(chars)} · 바이트 ${num(bytes)} · 토큰 ${num(tokens)}`,

        // Full-text screen: the composed description in prompt order, editable in place.
        // It saves over bodies, so it says save where the add-only revise screen says version.
        fullTextOpen: '전문 편집',
        fullViewCaption: '보기',
        // View modes: a box per item, or the joined prompt text in one box.
        // The select on the view's line: the items by name, a pick scrolling to its box.
        fullGoTo: '항목으로 이동',
        fullViewItems: '항목별',
        fullViewRaw: '전문',
        fullViewRawGuide: '프롬프트에 들어가는 그대로. 제목 줄 아래 글이 해당 항목 본문. 제목 줄은 지우거나 옮기지 말 것. 빈 항목은 제목 줄을 입력해 추가',
        // Shown instead when the joined text has no title lines to divide along.
        fullViewRawLocked: '항목 제목 형식이 없음이라 나눌 기준 없음. 수정은 항목별 보기에서',
        // The same, for an item without a title of its own whose items above are all empty.
        fullViewRawBare: name => `제목 줄 없는 항목: ${name}. 위 항목이 모두 비어 나눌 기준 없음. 수정은 항목별 보기에서`,
        fullRawAria: '설명문 전문',
        // Clear-all on the full-text screen: no question asked, an undo instead.
        fullClear: '전체 비우기',
        fullClearTitle: '모든 항목 본문 비우기. [전체 저장] 전까지 미반영',
        // n: clears waiting to be undone, newest first.
        fullClearUndo: n => (n > 1 ? `되돌리기 (${n})` : '되돌리기'),
        fullItemClear: '비우기',
        fullItemClearAria: name => `${name} 본문 비우기`,
        fullItemCleared: name => `${name} 본문 비우기 완료. [되돌리기]로 복구 가능`,
        fullCleared: '모든 항목 본문 비우기 완료. [되돌리기]로 복구 가능',
        fullClearNothing: '비울 본문 없음',
        fullClearUndone: '비우기 이전 본문으로 되돌리기 완료',
        fullRawMissing: name => `제목 줄 없음: ${name}. 항목을 비우려면 제목 줄은 두고 본문만 지우기`,
        fullRawOrder: name => `제목 줄 순서 변경 또는 중복: ${name}. 항목 순서는 편집 탭에서 변경`,
        fullRawStray: '첫 제목 줄 앞의 글은 들어갈 항목 없음. 제목 줄 아래로 옮기기',
        // Only for a persona with no sections; empty sections still open the screen.
        fullTextNoSections: '항목 없음',
        fullTextAria: name => `${name} 본문`,
        fullTextSave: '전체 저장',
        fullTextSaveCount: n => `전체 저장 (${n})`,
        // Beside it: the changed texts as new choices in a new version, those stored left alone.
        fullSaveVersion: '새 버전으로 저장',
        fullSaveVersionTitle: '바뀐 본문을 새 선택지로 만들고 새 버전으로 저장. 저장된 본문은 유지',
        fullVersionSaved: (name, n) => `버전 "${name}" 저장 완료${n ? `. 새 선택지 ${n}개` : ''}`,
        fullTextSaved: n => `항목 ${n}개 저장 완료`,
        fullTextSkipped: names => `편집 중 활성 선택지 변경으로 저장 제외: ${names}`,
        fullTextConfirmLeave: n => `수정 ${n}건 버리고 나가기`,

        // Prompt placement: SillyTavern's own descriptor fields. Position and role lists
        // come from ST's selects (readSelectOptions), never from a mapping here.
        placementHead: '프롬프트 배치',
        placementHint: '설명문을 프롬프트 어디에 넣을지 정하는 SillyTavern 값. 페르소나 설정 화면의 같은 항목',
        placementSource: '항목 이름은 SillyTavern 화면에 있는 그대로',
        placementPosition: '위치',
        placementDepth: '깊이',
        placementRole: '역할',
        placementLorebook: '월드인포',
        placementUnset: '없음',
        placementRaw: value => `값 ${value}`,
        placementUnknownList: '현재 빌드에서 목록 확인 불가로 값 변경 불가',
        placementNoRecord: 'SillyTavern 설명문 기록 없음. 항목 저장 후 배치 변경 가능',
        placementPositionAria: '설명문 위치',
        placementRoleAria: '설명문 역할',
        placementDepthPrompt: '깊이 (0 이상 정수)',
        placementDepthInvalid: '0 이상 정수만 입력 가능',
        // The ceiling is read off SillyTavern's own depth input, never hard-coded.
        placementDepthOver: max => `깊이 상한 ${max} 초과`,
        placementSaved: '배치 변경 완료',
        placementFailed: '배치 변경 실패',
        lorebookPrompt: '연결할 월드인포 이름 (빈 칸은 연결 해제)',
        lorebookChoose: '연결할 월드인포',
        lorebookDetachOption: '연결 해제',
        lorebookSaved: '월드인포 연결 완료',
        lorebookDetached: '월드인포 연결 해제 완료',
        editValue: '수정',
        connectValue: '연결',

        localNamesHead: '언어별 이름',
        localNamesEmpty: '등록된 다른 이름 없음',
        // In the row's frame while the language has none; said of one that has.
        localNameAdd: '+ 이름 추가',
        localNameEdit: '이름 수정',
        localNamePrompt: lang => `${lang} 이름 (빈 칸은 삭제)`,
        localNameSaved: '이름 저장 완료',
        localNameRemoved: '이름 삭제 완료',
        // The check on language rows, unlike the auto-apply switch's check. It says
        // SillyTavern name, not applied name: the manager may show a persona not playing.
        localNameAppliedHint: '언어 행의 체크 표시는 SillyTavern 이름',
        localNameCurrent: '지금 대화 언어',
        // Said instead of failing silently when the chat is too short or unavailable.
        localNameNoChat: '판별 불가 (대화와 캐릭터 정보에 글자가 부족)',
        localNameBase: name => `SillyTavern 이름 ${name}`,
        // Applying carries a stored name into the chat, in one of two scopes: the persona
        // list name only, or the chat too (chat name and {{user}} are both name1 in
        // SillyTavern, so they cannot be split).
        applyToList: '목록',
        applyToChat: '채팅',
        applyBusy: '적용 중',
        // A second tap on an operation already running (a mint, a rename, an upload, a delete, a
        // restore).
        busyAlready: '같은 작업 진행 중',
        applyScopeHint: '[목록]은 페르소나 목록 이름만 변경. [채팅]은 {{user}}와 현재 채팅에서 해당 페르소나로 보낸 메시지의 이름도 변경',
        applyListOnlyActive: '사용 중인 페르소나는 목록 이름과 채팅 이름이 같아야 대상 판별 가능',
        applyChatOnlyActive: '사용 중인 페르소나가 아니라 채팅 반영 불가. 먼저 전환 필요',
        confirmApplyNameList: (from, to) => `목록 이름 "${from}" → "${to}"`,
        confirmApplyNameChat: (from, to) => `채팅 이름 "${from}" → "${to}" ({{user}} 포함)`,
        confirmApplyNameClash: to => `채팅 이름 "${to}" 적용 (대화 속 동명 인물 있음)`,
        listNameApplied: name => `목록 이름 "${name}" 변경 완료`,
        autoNameClashSkipped: name => `대화 속 동명 인물 있음. 자동 적용 생략: ${name}`,
        autoNameRow: '자동 적용',
        autoNameTurnOn: '켜기',
        autoNameTurnOff: '끄기',
        autoNameHint: '대화 언어를 보고 해당 언어의 이름으로 자동 변경. 내 메시지, 캐릭터 답장, 첫 메시지, 캐릭터 카드, 캐릭터 이름, 페르소나 설명을 함께 보고 판단. 등록된 이름이 있는 언어에만 작동',
        localNameNone: '해당 언어에 등록된 이름 없음',
        localNameTaken: '같은 이름의 페르소나가 이미 있음. 이름 판별 불가로 변경 취소',
        localNameApplied: name => `${name}${euRo(name)} 이름 변경 완료`,
        localNameApplyFailed: 'SillyTavern 이름 변경 실패',

        // The persona itself: name, picture and duplicate. All change SillyTavern's data,
        // so all confirm first.
        personaHead: '페르소나',
        renamePersona: '이름 수정',
        renamePersonaPrompt: 'SillyTavern 페르소나 이름',
        changeImage: '이미지 교체',
        imageLabel: '이미지',
        imageButton: '교체',
        changeImageAria: '페르소나 이미지로 쓸 그림 파일',
        // The upload uses SillyTavern's own controls; a build lacking one names which.
        changeImageNoControl: id => `SillyTavern 업로드 칸 없음: ${id}`,
        changeImageDone: '이미지 교체 완료',
        changeImageFailed: detail => `이미지 교체 실패: ${detail}`,
        // The fallback ends in SillyTavern's crop dialog, whose outcome we cannot see.
        changeImageHandedOver: 'SillyTavern 자르기 창에서 계속 진행',
        confirmChangeImage: name => `"${name}" 이미지 교체 (기존 파일 덮어쓰기)`,
        duplicatePersona: '새 페르소나로 복제',
        duplicatePersonaBusy: '새 페르소나로 복제 중',
        // The persona fold's delete for the persona on screen, and the picker's select mode.
        deletePersona: '현재 페르소나 삭제',
        deletePersonaBusy: '페르소나 삭제 중',
        duplicateNamePrompt: name => `"${name}" 복제. 새 페르소나 이름 (관리자 구성 포함)`,
        duplicateNoCommand: '현재 빌드에 페르소나 복제 커맨드 없음',
        duplicateUnsafeKey: '커맨드로 지정할 수 없는 파일 이름이라 복제 불가. 해당 페르소나로 전환 후 다시 복제',
        duplicateNotFound: '새 페르소나 확인 불가. SillyTavern 페르소나 목록 확인 필요',
        duplicateManyFound: '새 페르소나가 여럿 늘어 판별 불가. 관리자 구성 복사 취소',
        // A duplicate or a new persona whose picture SillyTavern could not store.
        mintPictureFailed: 'SillyTavern에서 페르소나 이미지 저장 실패. 새 페르소나 생성 취소',
        duplicateDone: name => `${name}${euRo(name)} 복제 완료`,
        // Duplicated by SillyTavern itself.
        duplicateFollowed: name => `SillyTavern에서 복제한 페르소나에 항목과 버전 복사: ${name}`,
        // New persona: /persona-create (SillyTavern 1.18.0 and later), which gives the default picture, or the duplicate
        // command where only that exists (the refusals above apply there), whose copied picture is said.
        createPersona: '새 페르소나 생성',
        createPersonaBusy: '새 페르소나 생성 중',
        createNamePrompt: '새 페르소나 이름 (빈 구성, 기본 이미지)',
        createNamePromptCopied: '새 페르소나 이름 (빈 구성, 현재 페르소나 이미지 복사)',
        createNameTaken: name => `이미 있는 이름: "${name}"`,
        createNameMacro: '<USER>, <CHAR> 같은 매크로 표기가 든 이름이라 생성 불가',
        createUnsafeKey: '현재 페르소나의 파일 이름을 커맨드로 지정할 수 없어 생성 불가. 현재 페르소나로 전환 후 다시 생성',
        createNoCommand: '페르소나 생성 불가: 현재 빌드에 생성과 복제 커맨드 없음',
        createManyFound: '새 페르소나가 여럿 늘어 판별 불가. 기본 구성 생략',
        createRenameFailed: name => `생성 완료. 이름 변경 실패로 "${name}" 유지`,
        createDone: name => `"${name}" 생성 완료`,

        copyOpen: '다른 페르소나로 복사',
        // One persona as a file (manager-pure.js serializePersona, parsePersonaFile).
        personaExport: '파일로 내보내기',
        personaExportTitle: '항목, 선택지, 버전을 파일로 저장. 이력, 변경 기록, 그림은 제외',
        personaExported: '페르소나 파일 내려받기 완료',
        personaImport: '파일에서 가져오기',
        personaImportTitle: '페르소나 파일, 또는 설정 내보내기 파일 속 현재 페르소나로 대체',
        personaImportAria: '가져올 페르소나 파일',
        personaImportConfirm: name => `"${name}" 데이터를 파일 내용으로 대체 (항목·버전·이력 포함. 직후 [이전 데이터 복원] 가능)`,
        personaImportFresh: name => `"${name}"에 파일 내용 적용. 현재 설명문은 다르면 선택지로 보관`,
        personaImported: name => `"${name}" 파일에서 가져오기 완료`,
        personaFileNotShape: '페르소나 파일이나 설정 내보내기 파일이 아니라 가져오기 불가',
        personaFileNotListed: '설정 내보내기 파일에 현재 페르소나의 데이터 없음',
        personaFileNoItems: '파일에 항목이 없어 가져오기 불가',
        copyHead: '복사 대상 고르기',
        copyGuide: 'SillyTavern에 이미 있는 페르소나로만 복사 가능. 새 페르소나는 [새 페르소나 생성]',
        copyCancel: '복사 취소',
        copyConfirm: (from, to) => `"${from}" 구성을 "${to}"에 복사 ("${to}"의 기존 데이터 대체)`,
        copyDone: name => `${name}${euRo(name)} 복사 완료`,
        copyFailed: '복사 실패',
        copySameTarget: '현재 편집 중인 페르소나',
        copyLogDetail: name => `${name}에서 복사`,

        /* Versions tab */
        versionName: '버전 이름',
        versionGone: '삭제된 버전',

        // Characters whose chats put the version on.
        linkHead: '캐릭터 연결',
        defaultVersionMark: '기본 버전',
        defaultVersionYes: '지정',
        defaultVersionSet: '기본 버전으로 지정',
        defaultVersionUnset: '기본 버전 해제',
        defaultVersionNote: '연결된 버전이 없는 캐릭터의 채팅을 열 때 적용. 페르소나마다 하나',
        defaultVersionOn: name => `기본 버전 지정: ${name}`,
        defaultVersionOff: name => `기본 버전 해제: ${name}`,
        linkCurrent: '현재 캐릭터·그룹',
        linkedLabel: '연결 대상',
        linkAdd: '연결',
        linkRemove: '연결 해제',
        linkGone: '(삭제된 캐릭터·그룹)',
        // Any others, from the list of them all.
        linkPickButton: '캐릭터 선택',
        linkPick: name => `버전 "${name}"에 연결할 캐릭터·그룹`,
        linkPickHere: '현재 채팅',
        linkPickGroup: '그룹',
        linkPickOther: name => `현재 연결: 버전 "${name}"`,
        linkNobody: '연결할 캐릭터 없음',
        linksSaved: n => (n ? `캐릭터·그룹 ${n}개 연결 완료` : '캐릭터 연결 모두 해제 완료'),
        linkHint: '연결한 캐릭터나 그룹의 채팅을 현재 페르소나로 열 때 해당 버전 자동 적용. 페르소나마다 캐릭터 하나에 버전 하나만 연결 가능',
        linkAdded: name => `${name} 연결 완료. 다음에 채팅을 열 때부터 적용`,
        // No lock says which persona the character's chats open with.
        linkAddedLoose: name => `${name} 연결 완료. 현재 페르소나로 채팅을 열 때부터 적용`,
        linkAddedOther: (name, other, why) => `${name} 연결 완료. 채팅을 열면 ${other} 페르소나로 전환되어 연결한 버전 미적용 (${why})`,
        linkMoved: (name, from) => `${name} 연결 완료. 버전 "${from}"의 연결은 해제`,
        linkRemoved: name => `${name} 연결 해제 완료`,
        // Per-version persona image. Missing and unknown are separate facts: an asset
        // gone from the folder versus a folder not read.
        versionImageHead: '페르소나 이미지',
        versionImageMark: '이미지 지정',
        versionImageNone: '지정 없음',
        versionImageMissing: label => `에셋 없음: ${label}`,
        versionImageUnknown: label => `${label} (에셋 목록 미확인)`,
        versionImagePick: '버전에 지정할 이미지',
        versionImagePickButton: '이미지 지정',
        versionImageNow: '지금 적용',
        versionImageClear: '지정 해제',
        // Framing: the frame is the avatar's 2:3 shape; the dashed square is what icons show.
        versionImageFramed: label => `${label} · 위치·크기 조절`,
        versionImageFrame: '위치·크기 조절',
        framingHint: '끌어서 위치 · 두 손가락, 휠, 막대로 확대',
        framingGuide: '점선 안: 목록과 채팅 아이콘에 보이는 범위',
        framingZoom: '확대 배율',
        framingReset: '처음 위치',
        framingLoadFailed: '이미지 불러오기 실패',
        framingSavedLater: '위치·크기 저장 완료. 해당 버전 적용 시 반영',
        framingDecodeFailed: label => `이미지 크기 확인 실패로 교체 취소: ${label}`,
        framingUploadHead: '새 이미지 위치·크기',
        framingAssetHead: name => `${name} 위치·크기`,
        confirmCropAsset: label => `"${label}" 그림을 현재 위치로 잘라 같은 이름으로 교체. 원본 복구 불가`,
        framingCropFailed: '이미지 자르기 실패',
        framingTypeUnsupported: 'PNG, JPG, WebP 외 형식은 위치·크기 조절 불가',
        framingApply: '현재 위치로 적용',
        framingWhole: '원본 그대로 적용',
        framingUploading: '업로드 중',
        framingConfirmLeave: '고른 이미지 버리고 닫기',
        framingConfirmReplace: '고른 이미지 버리고 다른 이미지 열기',
        framingConfirmSwitch: '고른 이미지 버리고 다른 페르소나로 이동',
        framingConfirmImport: '고른 이미지 버리고 파일에서 가져오기',
        // A version's picture written to the avatar; the upload can take seconds after the tap.
        // The first write backs up the old avatar into the asset folder, which is announced.
        imageApplied: '버전 이미지 적용 완료',
        imageAppliedWithBackup: '버전 이미지 적용 완료. 기존 이미지는 에셋으로 보관',
        imageAppliedSmallBackup: '버전 이미지 적용 완료. 기존 이미지는 원본을 읽을 수 없어 축소판으로 보관',
        imageBackupFailed: detail => `기존 이미지 보관 실패로 교체 취소: ${detail}`,
        imageAssetMissing: label => `지정된 에셋 없음: ${label}`,
        imageApplyFailed: detail => `이미지 교체 실패: ${detail}`,
        // The picture changed but its record did not, so the next apply redoes it.
        imageAppliedUnrecorded: '이미지 교체 완료. 기록 저장 실패',
        // Restores the automatic backup, findable without knowing it was taken.
        imageRestore: '원본 되돌리기',
        imageRestoreBusy: '원본 되돌리는 중',
        imageNoBackup: '보관된 원본 없음',
        confirmRestoreImage: '보관된 원본 이미지로 되돌리기',
        imageRestored: '원본 되돌리기 완료',
        confirmDropVersion: name => `버전 "${name}" 삭제 (태그와 이미지 지정 포함). 직후 [삭제 취소] 가능`,
        overwrite: '덮어쓰기',
        overwriteTitle: '현재 구성을 해당 버전에 덮어쓰기',
        overwriteDone: name => `버전 "${name}" 덮어쓰기 완료`,
        // The way back it leaves until the next save.
        overwriteBanner: label => `${label} 덮어쓰기 완료`,
        overwriteBack: '덮어쓰기 취소',
        overwriteBackDone: '덮어쓰기 취소 완료',
        overwriteBackStale: '덮어쓰기 취소 불가. 이후 다른 변경 있음',
        compareOpen: '비교',
        compareTarget: '비교 대상',
        compareCurrent: '현재 구성',
        compareItem: (item, before, after) => `${item}: ${before} → ${after}`,
        compareClose: '비교 닫기',
        compareNote: '취소선은 비교 대상에만 있는 글, 밑줄은 해당 버전에만 있는 글',
        compareSame: '비교 대상과 차이 없음',
        // A version slot with a dead pick or none (NO_PICK_LABEL).
        noPick: '없음',
        // A disabled control says why and what to do next: the repair select is in the
        // row's own drawer.
        versionNotApplicableReason: '지정된 선택지 없음. 버전 행 열기 → 다시 고르기',
        noItemsInVersion: '항목 없음',
        noVersionsHere: '아직 저장한 버전 없음',
        saveCurrentAsVersion: '현재 구성을 버전으로 저장',
        // The same label the quick panel's icon shows (describeSelection).
        appliedVersion: label => `적용 버전: ${label}`,
        versionApplied: name => `버전 "${name}" 적용 완료`,
        pickChoiceAria: name => `${name} 선택지 고르기`,

        /* Revise into a new version */
        reviseOpen: '일부 수정 후 새 버전 저장',
        reviseOpenNote: '현재 본문에서 고칠 부분만 바꿔 새 선택지와 버전으로 저장',
        reviseGuide: '바꿀 부분 드래그 → [수정]',
        reviseOneItemOnly: '한 항목 안에서만 선택 가능',
        revisePopup: '수정',
        reviseBoxAria: '선택한 부분의 새 내용',
        reviseListHead: '수정한 내용',
        reviseDeleted: '(삭제)',
        reviseRow: (from, to) => `${from} → ${to}`,
        reviseUndo: '마지막 수정 취소',
        reviseSaveVersion: '버전으로 저장',
        reviseConfirmLeave: n => `수정 ${n}건 버리고 나가기`,
        reviseNothing: '수정할 본문 없음. 편집 탭에서 내용 먼저 쓰기',
        reviseSkipped: names => `삭제된 항목이라 반영 실패: ${names}`,

        /* History tab */
        evictionNotice: '이력 보관 한도에 따라 오래된 이력 자동 정리. 설정에서 개수, 총량, 기간 조정 가능',
        historyChoiceLabel: '선택지',
        historyWhole: n => `전체 (${n})`,
        historyChoiceAria: '이력을 볼 선택지',
        historyEmpty: '해당 선택지에 저장된 이력 없음',
        // No choice of the persona has any.
        historyNone: '저장된 이력 없음',
        // From a choice's editor or drawer straight to its history.
        historyOpen: n => `이력 (${n})`,
        restoreDone: '이전 본문으로 되돌리기 완료',
        historyModeBefore: '이전',
        historyModeNow: '지금',
        historyModeDiff: '차이',
        // A snapshot whose body is empty still needs a row the eye can land on.
        previewEmpty: '(빈 내용)',
        historyRestore: '해당 시점으로 되돌리기',
        historyAsChoice: '새 선택지로 복원',
        historyChoiceName: name => `${name} 이전 내용`,
        historyAsChoiceDone: name => `새 선택지 추가: ${name}`,
        historyRestoreNote: '되돌리기 전 내용도 이력에 보관. 되돌리기 취소 가능',
        confirmRestore: '해당 시점으로 되돌리기 (현재 내용도 이력 보관)',
        snapshotGone: '삭제된 이력',
        diffLineOnly: '본문이 길어 줄 단위로만 비교',
        diffWholeOnly: '본문이 길어 줄 단위 비교도 불가. 전체 교체로 표시',
        logHead: '변경 기록',
        logEmpty: '기록 없음',
        logClear: '기록 전체 삭제',
        confirmClearLog: n => `변경 기록 ${n}줄 삭제`,
        logCleared: n => `변경 기록 ${n}줄 삭제 완료`,

        /* Assets tab */
        assetFolder: key => `폴더: ${key}`,
        assetLoading: '에셋 목록 불러오는 중',
        assetListFailed: error => `에셋 목록 불러오기 실패: ${error}`,
        assetRetry: '다시 시도',
        assetRefresh: '목록 새로고침',
        assetUpload: '이미지 업로드',
        assetUploadBusy: '이미지 업로드 중',
        confirmReplaceAssets: names => `같은 이름의 그림 교체: ${names}. 기존 그림 복구 불가`,
        assetDeleteBusy: '삭제 중',
        assetUploadAria: '업로드할 이미지 파일',
        assetNone: '등록된 이미지 없음',
        assetUploadStopped: (name, left) => `${name} 업로드 중단. 서버 응답 없음${left ? `, 남은 파일 ${left}개` : ''}`,
        assetUploadFailed: (name, error) => `${name} 업로드 실패: ${error}`,
        assetFileFallback: '파일',
        assetUploaded: n => `${n}개 업로드 완료`,
        assetUploadedLog: n => `${n}개`,
        assetDeleteFailed: error => `삭제 실패: ${error}`,
        confirmDropAsset: label => `에셋 "${label}" 삭제 (서버 파일 삭제)`,
        // The bound-version count leads, since the asset row cannot show it.
        confirmDropAssetBound: (label, n) => `에셋 "${label}" 삭제 (버전 ${n}개에서 사용 중 · 서버 파일 삭제)`,
        // Added under either question when the file is a message avatar candidate.
        confirmDropAssetCycleNote: '메시지 아바타 후보 이미지. 해당 이미지로 보낸 메시지의 아바타 표시 불가',
        targetMovedNotDeleted: '대상 페르소나 변경으로 삭제 취소',
        assetInsert: '입력창에 넣기',
        assetInsertTitle: '입력창 커서 자리에 태그 삽입 후 현재 화면 닫기',
        assetTagNote: tag => `태그: ${tag}`,
        assetVersionNote: '버전마다 쓸 에셋은 버전 탭에서 고르기. 기본값은 전체, 모두 해제 시 에셋 없음',
        assetPickButton: '에셋 선택',
        assetPick: name => `버전 "${name}"에 쓸 에셋`,
        assetNoneForPersona: '해당 페르소나에 등록된 에셋 없음',
        // Message avatars (avatar-cycle.js).
        cycleLabel: '메시지 아바타',
        cycleAria: '메시지 아바타 방식',
        cycleModes: { off: '없음', random: '메시지마다 무작위', shuffle: '메시지마다 셔플', chat: '채팅마다 하나' },
        cycleOwnPicture: '페르소나 이미지',
        cycleCandidates: '후보 이미지',
        cyclePickButton: '후보 선택',
        cyclePick: '메시지 아바타 후보',
        cyclePicked: n => `후보 ${n}개`,
        cycleNoCandidates: '후보 이미지 없음',
        cycleNoChat: '열린 채팅 없음',
        cycleChatNone: '현재 채팅의 이미지: 다음 메시지를 보낼 때 선택',
        cycleChatPick: name => `현재 채팅의 이미지: ${name}`,
        cycleChatPicked: name => `현재 채팅의 이미지 교체 완료: ${name}`,
        cycleChatRepick: '현재 채팅 이미지 교체',
        cycleHint: '새로 보내는 메시지의 아바타만 교체(페르소나 이미지 파일은 유지). 셔플은 후보를 한 번씩 모두 쓴 뒤 새 순서로 반복',
        sendBoxMissing: '입력창 찾기 실패',
        sendBoxInserted: '입력창에 삽입 완료',

        /* Groups tab */
        groupName: '그룹 이름',
        groupGone: '삭제된 그룹',
        confirmDropGroup: name => `그룹 "${name}" 삭제 (페르소나는 유지)`,
        groupsEmpty: '아직 만든 그룹 없음',
        newGroupPlaceholder: '새 그룹',
        newGroupAria: '새 그룹 이름',
        groupMemberCount: n => `${n}개`,
        groupAttach: '붙이기',
        groupDetach: '떼기',
        groupAttachTitle: '현재 선택한 페르소나에 해당 그룹 붙이기/떼기',
        groupRefusalNoState: '상태 미확인으로 그룹 변경 불가',
        groupRefusalReadOnly: '더 새로운 확장 버전의 데이터라 그룹 변경 불가',
        groupRefusalAmbiguous: '이름이 같은 페르소나가 여럿이라 그룹 변경 취소',
        groupRefusalOther: '현재 그룹 변경 불가',

        /* Header and persona picker */
        pickerTitle: '페르소나 고르기',
        // Under the header's persona name: whether the chat uses the persona on screen.
        inUse: '사용 중',
        editOnly: name => `편집 전용 (사용 중: ${name})`,
        notInUseBanner: '화면의 페르소나와 채팅에 사용 중인 페르소나 불일치',
        useInChat: '채팅에 사용',
        goToInUse: '사용 중인 페르소나로 이동',
        // The picker's select mode only deletes.
        pickerDeleteToggle: '여러 개 삭제',
        noPersona: '(페르소나 없음)',
        pickPersonaHere: '위에서 페르소나 고르기',
        personasUnavailable: 'SillyTavern 페르소나 목록 응답 없음',
        notAdoptedTag: '관리 전',
        confirmAdopt: result => `관리 시작 (${result})`,
        adoptButton: '관리 시작',
        itemSelectEnd: '선택 종료',
        // The edit tab's top row: shows the persona's four setting rows under it.
        composeSettings: '설정',
        composeSettingsAria: '페르소나 설정',
        targetMovedNotAdopted: '대상 페르소나 변경으로 관리 시작 취소',
    },

    /* The settings drawer. */
    settings: {
        title: APP_NAME,
        // Set large in the band, so it must stay short enough for a phone.
        bandWord: '설정',
        sections: {
            display: '표시',
            quick: '빠른 패널 구성',
            list: '페르소나 목록',
            history: '이력 보관',
            text: '설명문',
            assets: '에셋 매크로',
            data: '진단과 데이터',
        },
        readOnlyBanner: '더 새로운 확장 버전의 데이터라 읽기 전용. 설정 변경 불가',
        showToasts: '알림 표시',
        showToastsHint: '끄면 완료와 안내 알림 숨김. 오류와 경고는 계속 표시',
        quickCloseOnSwitch: '전환 후 패널 닫기',
        quickCloseOnSwitchHint: '끄면 빠른 패널에서 페르소나를 전환한 뒤에도 패널 유지',
        showItemPreview: '본문 미리보기 줄 표시',
        showItemPreviewHint: '끄면 편집 탭 항목마다 있는 본문 한 줄 미리보기 숨김',
        showQuickBar: '입력창 아이콘 표시',
        showQuickBarHint: '끄면 입력창의 페르소나 아이콘과 빠른 패널 숨김. 저장한 내용은 그대로 유지',
        // The drawer's 빠른 패널 구성 switches, by setting key, named as the panel names each part.
        quickParts: {
            groupsCaption: '구역',
            footCaption: '하단 단추',
            names: {
                quickShowCurrent: '현재 페르소나',
                quickShowLocks: '페르소나 고정',
                quickShowVersion: '버전',
                quickShowPicks: '항목 선택지',
                quickShowNames: '언어별 이름',
                quickShowRoster: '페르소나 목록',
                quickShowGroupChips: '그룹 칩',
                quickFootEdit: '편집',
                quickFootVersions: '버전',
                quickFootHistory: '이력',
                quickFootAssets: '에셋',
                quickFootLabels: '그룹',
            },
            hint: '끈 구역과 단추는 빠른 패널에서 숨김. 관리 시작 구역과 [관리자] 단추는 항상 표시. 그룹 칩을 끄면 고른 그룹과 상관없이 전체 페르소나 표시',
        },
        rosterShowVersionCount: '목록에 버전 개수 표시',
        rosterShowVersionCountHint: '페르소나 목록의 이름 옆에 "버전 3"처럼 개수 표시. 관리 데이터가 없는 페르소나는 제외',
        rosterShowVersionNames: '목록에 버전 이름 표시',
        rosterShowVersionNamesHint: '페르소나 목록의 이름 아래에 저장된 버전 이름을 한 줄로 표시',
        historyPerVariant: '이력 보관 개수',
        historyPerVariantHint: '선택지 하나가 보관하는 스냅샷 수. 0이면 이력 미보관 (0~50)',
        historyMaxBytes: '이력 총량 상한 (바이트)',
        historyMaxDays: '이력 보관 기간 (일)',
        historyMaxDaysHint: '설정 기간이 지난 이력은 자동 삭제. 0이면 기간 제한 없음 (0~3650)',
        historyMaxBytesHint: '전체 이력이 설정 크기를 넘으면 오래된 것부터 자동 정리 (64KB~2MB)',
        historyCoalesceMinutes: '편집 병합 시간 (분)',
        historyCoalesceMinutesHint: '설정 시간 안의 연속 편집은 이력 한 건으로 병합 (1~30)',
        defaultHeadingFormat: '새 페르소나의 항목 제목',
        defaultHeadingFormatHint: '관리를 새로 시작하는 페르소나가 쓸 형식. 이미 만든 페르소나는 편집 탭에서 각각 변경',
        splitOnAdopt: '관리 시작 때 설명문 넣는 방식',
        splitOnAdoptHint: '전문 항목에 그대로: 설명문 전체를 "전문" 항목 하나에 배치, 나누기는 나중에 편집 탭의 [원래 항목으로 재구성]·[제목별 분류]로. 바로 분류(설명문의 제목대로): 설명문에 이미 있는 제목의 이름·순서·모양으로 항목 구성, 설명문 글자 변경 없음. 같은 모양의 제목이 2개 미만이거나 그대로 재현되지 않으면 전문 항목에 배치. 바로 분류(기본 항목에 맞춰): 외모·성격 같은 기본 항목으로 이동. 관리 시작 단추 옆에서도 선택 가능',
        adoptModeNames: {
            whole: '전문 항목에 그대로 (기본)',
            own: '바로 분류: 설명문의 제목대로',
            defaults: '바로 분류: 기본 항목에 맞춰',
        },
        chatRemember: '채팅마다 마지막 페르소나와 구성 기억',
        chatRememberHint: '채팅을 다시 열 때 마지막 메시지를 보낸 페르소나로 전환(채팅·캐릭터 고정이 있으면 고정이 우선). 채팅 중에 바꾼 버전이나 선택지도 복원하며, 캐릭터 연결과 기본 버전보다 우선. 끄면 페르소나 전환은 SillyTavern 기본 동작대로, 버전은 캐릭터 연결이나 기본 버전만 적용',
        autoAbsorbOutside: 'SillyTavern에서 고친 설명문 자동 반영',
        autoAbsorbOutsideHint: 'SillyTavern 페르소나 화면에서 설명문을 고치면 항목 본문에 바로 반영(이전 본문은 이력에 보관). 본문이 여러 항목에 있으면 항목 제목 줄 기준으로 나누므로, 제목 줄이 지워졌거나 순서가 바뀌었거나 항목 제목 형식이 없음이면 반영하지 않고 SillyTavern 수정 알림 표시',
        autoLocalName: '언어별 이름 자동 적용',
        autoLocalNameHint: '대화 언어(비중: 내 메시지 > 캐릭터 답장 > 첫 메시지·캐릭터 카드 > 캐릭터 이름 > 페르소나 설명)를 보고 해당 언어의 이름으로 페르소나 이름 자동 변경. 등록된 이름이 없거나, 같은 이름의 페르소나 또는 대화 속 동명 인물이 있으면 그대로 유지',
        injectAssetMacros: '에셋 매크로 주입',
        injectAssetMacrosHint: '끄면 {{persona_assets}}와 {{persona_asset_prompt}} 모두 빈 문자열',
        assetTemplate: '에셋 지시문 템플릿',
        assetTemplateHint: '{{persona_asset_prompt}} 매크로가 출력하는 글. {{persona_assets}} 자리에 파일 목록 삽입',
        assetStyle: '에셋 표시 스타일',
        assetStyleHint: '채팅에 그려지는 이미지의 테두리 모양',
        assetStylePlain: '기본',
        assetStyleBordered: '테두리',
        assetStylePolaroid: '폴라로이드',
        rosterTileColumns: '타일 열 수',
        rosterTileColumnsHint: '타일 보기에서 한 줄에 놓는 개수. 0이면 화면 폭에 맞춰 자동 (0~12)',
        historyWhere: '이력과 변경 기록 위치: 관리자 화면 ▸ 이력 탭',
        rosterTileRows: '타일 행 수',
        rosterTileRowsHint: '한 화면에 놓는 줄 수. 열 수 곱하기 행 수가 한 페이지 개수. 열 수가 자동이거나 행 수가 0이면 페르소나 목록 개수 설정 적용 (0~20)',
        rosterTileShape: '타일 모양',
        rosterTileShapeHint: '타일 보기에서 아바타를 자르는 모양',
        tileShapeNames: {
            circle: '원형',
            rounded: '둥근 사각',
            square: '사각',
        },
        pageSizeRoster: '페르소나 목록 한 화면 개수',
        pageSizeAssets: '에셋 한 화면 개수',
        pageSizeVersions: '버전·이력 한 화면 개수',
        pageSizeHint: '초과분은 페이지로 분할. 0이면 전부 한 화면에 (0~200)',
        // On screen because a phone has no console; see refreshIdentify.
        identify: '페르소나 식별',
        identifySources: {
            precise: '정밀 (파일 직접)',
            dom: '화면 (파일 직접)',
            lock: '채팅 고정',
            name: '이름 역추적',
            none: '판별 불가',
        },
        identifyLine: (how, detail) => `페르소나 식별: ${how}${detail ? ` · ${detail}` : ''}`,
        identifyTiles: (n, classes) => `아바타 칸 ${n}개 · ${classes}`,
        identifyNoTiles: '아바타 목록 미발견',
        usage: '저장 사용량',
        usageBytes: kb => `저장 사용량 ${kb}KB`,
        refreshUsage: '사용량 새로고침',
        // Every asset prompt ever shipped as the default. migrate swaps a stored template
        // that is byte-identical to one of these for the current default and leaves any
        // other (the user's own) alone, so retired defaults must stay listed.
        legacyAssetPrompts: [
            '아래는 {{user}}의 이미지 목록이다. 장면에 어울리면 {{pimg::파일명}} 형태로 한 번만 넣어라.\n{{persona_assets}}',
            '{{user}}의 이미지는 아래 목록이 전부다.\n'
            + '{{persona_assets}}\n'
            + '\n'
            + '넣는 방법:\n'
            + '- 형태는 {{pimg::이름}} 하나뿐이다. 목록에 적힌 이름을 그대로 쓴다.\n'
            + '- 확장자를 붙이거나 이름을 고치거나 목록에 없는 것을 지어내지 않는다.\n'
            + '- 한 응답에 최대 두 개. 문단이 끝난 자리에만 넣고 문장 중간에는 넣지 않는다.\n'
            + '- 장면의 내용이나 분위기와 맞는 것이 있을 때만 넣는다. 없으면 넣지 않는다.\n'
            + '- 최근 응답에서 쓴 이름은 다시 쓰지 않는다.',
        ],
        // Sent to the model, never shown, hence English. Tags must carry no file extension
        // (labels have none, so such a tag resolves to nothing) and no form but pimg.
        assetPromptDefault:
            "The only images {{user}} has are the ones listed here.\n"
            + '{{persona_assets}}\n'
            + '\n'
            + 'How to use them:\n'
            + '- The only form is {{pimg::name}}. Write a name exactly as it appears above.\n'
            + '- Never add a file extension, alter a name, or invent one that is not listed.\n'
            + '- At most two per response, each placed after a paragraph ends, never mid-sentence.\n'
            + "- Insert one only where it suits that paragraph's subject or mood. If none suits it, insert none.\n"
            + '- Do not reuse a name you have used in recent responses.',
        // Says persona, not item: it removes persona entries, and item means a section.
        pruneEmpty: '빈 페르소나 정리',
        pruneReadOnly: '읽기 전용이라 정리 불가',
        pruneDone: n => `빈 페르소나 ${n}건 정리 완료`,
        pruneNothing: '정리할 빈 페르소나 없음',
        pruneUnlisted: 'SillyTavern에 없는 페르소나 기록 정리',
        pruneUnlistedUnread: 'SillyTavern 페르소나 목록을 읽을 수 없어 정리 불가',
        pruneUnlistedNothing: 'SillyTavern에서 삭제된 페르소나의 기록 없음',
        pruneUnlistedDone: n => `SillyTavern에서 삭제된 페르소나 기록 ${n}건 정리 완료`,
        confirmPruneUnlisted: n => `SillyTavern에서 삭제된 페르소나 ${n}명의 기록 삭제. 서버의 에셋 파일은 유지. 복구 불가`,
        clearHistory: '이력 전체 비우기',
        clearHistoryReadOnly: '읽기 전용이라 비우기 불가',
        confirmClearHistory: '모든 페르소나의 수정 이력 삭제 (복구 불가)',
        confirmTightenCap: '보관 한도를 줄이면 넘치는 이력 즉시 삭제 (복구 불가)',
        historyTrimmed: n => `이력 ${n}건 정리 완료`,
        clearHistoryLog: n => `이력 ${n}건 삭제`,
        clearHistoryDone: n => `이력 ${n}건 삭제 완료`,
        clearHistoryNothing: '삭제할 이력 없음',
        // The change log: separate from the edit history above and outside every budget.
        clearLogs: '변경 기록 전체 비우기',
        confirmClearLogs: '모든 페르소나의 변경 기록 삭제 (복구 불가)',
        clearLogsDone: n => `변경 기록 ${n}줄 삭제 완료`,
        clearLogsNothing: '삭제할 변경 기록 없음',
        openManager: '관리자 열기',
        exportRegex: '정규식으로 내보내기',
        exportSettings: '설정 내보내기',
        importSettings: '설정 가져오기',
        importFileAria: '가져올 설정 파일',
        noRoot: '설정 불러오기 실패',
        noActivePersona: '사용 중인 페르소나가 없어 대상 폴더 확정 불가',
        regexScriptName: (folderKey) => `페르소나 관리자 이미지 (${folderKey}, 표시 전용)`,
        regexExported: (key, n) => `${key} 폴더의 그림 ${n}개로 정규식 생성. 다른 페르소나에는 부적합`,
        regexNoFiles: key => `${key} 폴더에 그림이 없어 내보낼 정규식 없음`,
        settingsExported: '설정 내려받기 완료',
        importReadOnly: '읽기 전용이라 가져오기 불가',
        importNotApplied: '읽기 전용이라 가져오기 취소',
        // parseImportedRoot's refusals.
        importNotJson: error => `파일 형식 오류: ${error}`,
        importNotShape: '설정 파일 형식 불일치',
        importBadPersonas: n => `페르소나 ${n}개의 형식 불일치. 현재 데이터 유지`,
        importNewer: (fileVersion, myVersion) => `더 새로운 확장 버전(스키마 ${fileVersion})의 파일이라 가져오기 불가. 현재 확장 버전의 지원 범위는 스키마 ${myVersion}까지`,
        importNoContext: '설정 불러오기 실패로 가져오기 불가',
        // A failure after the confirmation, when the imported data may already be in place.
        importFailed: error => `설정 가져오기 오류: ${error}`,
        confirmImport: `가져온 파일로 전체 덮어쓰기 (현재 항목·버전·이력·그룹 삭제, 복구 불가)`,
        importDone: '설정 가져오기 완료',
        regexHint: `[정규식으로 내보내기]는 현재 사용 중인 페르소나의 폴더 하나에 고정된 표시 전용 정규식. ${APP_NAME}의 이미지 표시 기능과 병용 금지, 둘 중 하나만 사용. ST 정규식 화면에 넣은 뒤 확인 필요`,
        importHint: `[설정 가져오기]는 ${APP_NAME}가 저장한 내용을 통째로 교체`,
        importAdvice: '가져오기 전 [설정 내보내기] 권장',
        // Captions of the three button rows under 진단과 데이터.
        dataBackupCaption: '백업',
        dataDiagCaption: '진단',
        dataCleanCaption: '정리 (복구 불가)',
    },

    // Words classify.js reads from descriptions, never shown: title aliases per default
    // section, keyed by its name as store.js spells it. Matching ignores spaces, case, & / ·.
    classify: {
        // The text before the first title, kept as its own section and printed without a title.
        preambleName: '머리말',
        // The one item a description is adopted into whole (the default).
        wholeName: '전문',
        titleAliases: {
            '기본 정보': ['기본정보', '프로필', '개요', 'profile', 'basic info', 'basic information', 'basics', 'overview', 'info'],
            '외모': ['외형', '외관', '생김새', 'appearance', 'looks', 'physical appearance', 'physical'],
            '배경': ['배경 설정', '과거', '배경 이야기', '설정', 'background', 'backstory', 'history'],
            '성격': ['personality', 'traits', 'personality traits'],
            '버릇 & 습관': ['habits', 'quirks', 'mannerisms'],
            '능력 & 기술': ['특기', 'skills', 'abilities'],
            '관계': ['인간관계', '대인관계', 'relationships', 'relations'],
            '숨겨진 욕망': ['욕망', 'desires', 'hidden desires', 'secret desires'],
            '말투 & 대사': ['어투', 'speech', 'speech style', 'dialogue', 'voice'],
            'NSFW 외모': ['nsfw appearance'],
            // Sexual senses only: plain taste or preference words also cover coffee and films.
            '성적 취향': ['kinks', 'sexual preferences'],
            'AI 가이드라인': ['가이드라인', 'guidelines', 'ai guidelines', 'ai notes'],
            '캐릭터 노트': ['노트', '메모', 'notes', 'character notes'],
        },
    },
});
