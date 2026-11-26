/**
 * Meta 광고 세팅 자동화 (Works / Templates 시트 → Meta Marketing API)
 *
 * 동작 요약
 *  - Works 시트에서 요청 상태 = '검토 완료' 이고 '결과 광고 ID'가 빈 행만 처리
 *  - 메뉴 [세팅 실행] → 요약 확인창(캠페인 > 세트 > 광고로 묶음, 확인 필요·진행 불가 표시) → [진행]을 눌러야 생성
 *    확인창을 띄운 뒤 시트가 바뀌면 실행하지 않음. 모든 실행은 '세팅_로그' 시트에 기록
 *  - 템플릿의 원본 광고를 기준으로 새 광고를 만든다 (크리에이티브 설정·추적 설정 복사 후
 *    광고명 / 랜딩 URL / 기본 문구 / 이미지·영상만 교체)
 *  - 캠페인 구분 (기존/신규)
 *      기존: 대상 캠페인 ID → 비어 있으면 원본 광고가 속한 캠페인
 *      신규: 원본 광고의 캠페인을 복제(세트·광고 제외) → 세팅 캠페인명 반영 (광고 세트 구분도 신규여야 함)
 *  - 광고 세트 구분 (기존/신규)
 *      기존: 대상 기존 광고 세트 ID → 비어 있으면 원본 광고가 속한 세트
 *      신규: 원본 광고의 세트를 복제(광고 제외) → 세트명·일정·예산 반영
 *    기존은 대상 ID → 같은 요청의 신규 중 같은 이름 → 계정에서 같은 이름 순서로 찾음 (못 찾으면 진행 불가)
 *    신규는 행마다 따로 만든다 (이름이 같아도 합치지 않음). 기존 세트의 일정·예산은 바꾸지 않음
 *  - 세팅은 메뉴 [검토 완료 건 세팅 실행]으로만 한다 (요청 상태를 바꿔도 자동 실행되지 않음)
 *  - 새 광고(와 복제된 세트)는 모두 '일시 중지'로 생성
 *  - 결과(세트/크리에이티브/광고 ID, 처리 일시, 메시지)와 요청 상태를 시트에 기록
 *
 * 최초 설정
 *  1) 시트 > 확장 프로그램 > Apps Script 에 이 파일 붙여넣기 → 저장
 *  2) 시트 새로고침 → 메뉴 [Meta 세팅] > [토큰 설정] 에 시스템 사용자 토큰 입력
 *  3) [Meta 세팅] > [연결 테스트]
 *  4) [Meta 세팅] > [세팅 실행] → 요약 확인 후 [진행]
 */

// ───────────────────────── 설정 ─────────────────────────
const CONFIG = {
  API_VERSION: 'v24.0',           // Meta Graph API 버전 (만료 시 최신 버전으로 교체)
  WORKS_SHEET: 'Meta_Works',
  TEMPLATES_SHEET: 'Meta_Templates',
  TZ: 'Asia/Seoul',
  STATUS_READY: '검토 완료',
  STATUS_DONE: '세팅 완료',
  STATUS_FAIL: '세팅 실패',
  NEW_STATUS: 'PAUSED',            // 새 광고 / 복제 세트 상태
  MULTI_ADVERTISER_ADS: 'OPT_OUT', // '여러 광고주의 광고': OPT_OUT = 해제(기본), OPT_IN = 사용
  VERTICAL_RATIO_MAX: 0.75,        // 가로/세로 비율이 이 값 미만이면 세로형(릴스·스토리) 이미지로 판단
  VIDEO_WAIT_MS: 180000,           // 영상 처리 대기 최대 3분
  RUN_TIME_BUDGET_MS: 5 * 60 * 1000 // Apps Script 6분 제한 대비, 5분 넘으면 남은 행은 다음 실행으로
};

// Meta·카카오 공통 서식: 두 Works 시트의 요청 상태·구분 드롭다운과 색상을 이 값으로 맞춘다 (실행할 때마다 적용)
const COMMON = {
  STATUS: [
    { v: '검토 완료', bg: '#FFF2CC', fg: '#7F6000' },
    { v: '세팅 완료', bg: '#D9EAD3', fg: '#274E13' },
    { v: '세팅 실패', bg: '#F4CCCC', fg: '#990000' }
  ],
  SPLIT: ['기존', '신규'],
  SPLIT_NEW: { bg: '#CFE2F3', fg: '#1C4587' }
};

// Works 시트 헤더 (시트의 1행 텍스트와 정확히 같아야 함)
const H = {
  status: '요청 상태',
  template: '템플릿',
  campaignSplit: '캠페인 구분',
  adsetSplit: '광고 세트 구분',
  campaignName: '세팅 캠페인명',
  adsetName: '세팅 광고 세트명',
  adName: '새 광고명',
  url: '새 랜딩 URL',
  campaignId: '대상 캠페인 ID',
  adsetId: '대상 기존 광고 세트 ID',
  start: '세트 시작 일시(KST)',
  end: '세트 종료 일시(KST)',
  adStart: '광고 시작 일시(KST)',
  adEnd: '광고 종료 일시(KST)',
  budgetType: '세트 예산 방식',
  budget: '세트 예산 금액(원)',
  body: '새 기본 문구',
  mediaType: '새 소재 유형',
  feedImg: '피드 정방형 이미지 URL (1080×1080)',
  vertImg: '릴스·스토리 세로 이미지 URL (1080×1920)',
  video: '영상 소재 파일 URL',
  cardImgs: '캐러셀 카드 이미지 URL (줄바꿈 구분, 2~10장)',
  cardTitles: '캐러셀 카드 제목 (줄바꿈 구분, 선택)',
  // 결과 열 (없으면 자동 추가)
  rCampaign: '결과 캠페인 ID',
  rAdset: '결과 광고 세트 ID',
  rCreative: '결과 크리에이티브 ID',
  rAd: '결과 광고 ID',
  rTime: '처리 일시',
  rMsg: '처리 메시지'
};
const RESULT_HEADERS = [H.rCampaign, H.rAdset, H.rCreative, H.rAd, H.rTime, H.rMsg];
const OPTIONAL_HEADERS = [H.adStart, H.adEnd, H.cardImgs, H.cardTitles]; // 없어도 동작하는 선택 열
const MEDIA_TYPES = ['이미지', '영상', '캐러셀', '원본 유지'];

// Templates 시트 헤더
const T = {
  accountId: '계정 ID',
  adId: '원본 광고 ID',
  name: '템플릿명',
  budgetType: '세트 예산 방식',
  mediaType: '새 소재 유형'
};

// ───────────────────────── 메뉴 ─────────────────────────
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Meta 세팅')
    .addItem('세팅 실행 (요약 확인 후 진행)', 'metaPreview')
    .addSeparator()
    .addItem('토큰 설정', 'setToken')
    .addItem('연결 테스트', 'testConnection')
    .addToUi();
  if (typeof kakaoMenu_ === 'function') kakaoMenu_(); // 같은 프로젝트의 카카오 세팅 메뉴
}

function setToken() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Meta 시스템 사용자 토큰', 'ads_management 권한이 있는 토큰을 붙여넣으세요.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const token = res.getResponseText().trim();
  if (!token) return ui.alert('토큰이 비어 있습니다.');
  PropertiesService.getScriptProperties().setProperty('META_TOKEN', token);
  const tok = metaTokenCheck_();
  ui.alert('저장했습니다. [연결 테스트]로 확인하세요.' + (tok.info ? '\n토큰 만료: ' + tok.info : '') + (tok.err ? '\n⚠ ' + tok.err : ''));
}

function testConnection() {
  const ui = SpreadsheetApp.getUi();
  try {
    const me = api('GET', '/me', { fields: 'id,name' });
    const templates = readTemplates_();
    const accounts = [...new Set(Object.values(templates).map(t => t.accountId).filter(Boolean))];
    const lines = accounts.map(id => {
      try {
        const a = api('GET', '/act_' + id, { fields: 'name,account_status,currency,timezone_name' });
        return `✅ act_${id} ${a.name} (${a.currency}, ${a.timezone_name})`;
      } catch (e) {
        return `❌ act_${id} ${e.message}`;
      }
    });
    const tok = metaTokenCheck_();
    ui.alert(`토큰 사용자: ${me.name} (${me.id})\n토큰 만료: ${tok.info || '확인 불가'}${tok.warn ? '\n⚠ ' + tok.warn : ''}\n\n${lines.join('\n')}`);
  } catch (e) {
    ui.alert('연결 실패: ' + e.message);
  }
}

// 예전 메뉴 이름으로 눌러도 새 흐름(요약 확인 → 진행)으로 연결
function runSetup() { metaPreview(); }
function runValidateOnly() { metaPreview(); }

// ───────────────────────── 메인: 요약(계획) → 확인창 → 실행 ─────────────────────────
/** 메뉴 [세팅 실행]: 매체에는 아무것도 만들지 않고 계획만 세워 확인창으로 보여준다 */
function metaPreview() {
  const ui = SpreadsheetApp.getUi();
  removeLegacyTriggers_();
  applyAllCommonFormats_();
  const tok = metaTokenCheck_();
  if (tok.err) return ui.alert(tok.err);
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.WORKS_SHEET);
  const col = ensureResultColumns_(sheet);
  const templates = readTemplates_();
  const pending = metaPending_(sheet, col);
  if (!pending.length) return ui.alert('세팅할 행이 없습니다.\n\n요청 상태가 \'검토 완료\'이고 [결과 광고 ID]가 빈 행만 세팅합니다.');
  const ad = metaAdapter_();
  const plan = resolvePlan_(pending.map(p => metaItem_(p, templates, ad)), ad);
  plan.media = 'meta';
  plan.notes = tok.warn ? [tok.warn] : [];
  plan.fp = sheetFingerprint_(sheet, pending.map(p => p.rowNum));
  showPlanDialog_(plan, ad, 'metaExecutePlan');
}

/** 확인창의 [진행] 버튼이 호출 (이름 끝에 _ 가 있으면 확인창에서 호출할 수 없음) */
function metaExecutePlan(token) { return executeFromDialog_(token, metaContext_); }

/** 세팅 대기 행: 요청 상태 '검토 완료' + 결과 광고 ID 비어 있음 */
function metaPending_(sheet, col) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const rng = sheet.getRange(2, 1, last - 1, sheet.getLastColumn());
  const vals = rng.getValues(), disp = rng.getDisplayValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    const row = rowObj_(vals[i], disp[i], col);
    if (row.status === CONFIG.STATUS_READY && !row.rAd) out.push({ rowNum: i + 2, row });
  }
  return out;
}

/** 행 1개 → 계획 항목 (검증 오류는 err 에 담아 확인창 '진행 불가'로) */
function metaItem_(p, templates, ad) {
  const row = p.row;
  const it = { row: p.rowNum, template: row.template, adName: row.adName, warnings: [] };
  it.n = {
    cSplit: row.campaignSplit, sSplit: row.adsetSplit, cName: row.campaignName, sName: row.adsetName,
    cId: row.campaignId, sId: row.adsetId, rC: row.rCampaign, rS: row.rAdset
  };
  it.hasSchedule = !!(row.start || row.end || toNumber_(row.budget));
  try {
    const t = templates[row.template];
    if (!t) throw new Error(`Templates에 '${row.template}' 템플릿이 없습니다.`);
    it.acc = t.accountId;
    it.tpl = ad.tpl(row.template, t);       // 템플릿 원본 광고 점검
  } catch (e) { it.err = e.message; return it; }
  try {
    it.plan = buildPlan_(row, templates);
    it.warnings = it.warnings.concat(it.plan.warnings || []);
  } catch (e) { it.err = e.message; }
  return it;
}

/** 실행 단계에서 쓰는 Meta 전용 동작 (캠페인·세트·광고 생성, 시트 기록) */
function metaContext_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(CONFIG.WORKS_SHEET);
  const col = ensureResultColumns_(sheet);
  const ad = metaAdapter_();
  const rows = {};
  metaPending_(sheet, col).forEach(p => { rows[p.rowNum] = p.row; });
  const write = (rowNum, r) => writeResult_(sheet, rowNum, col, {
    campaignId: r.campaignId, adsetId: r.setId, creativeId: r.creativeId, adId: r.adId, status: r.status, msg: r.msg, flag: r.flag
  });
  return {
    media: 'Meta', setLabel: '광고 세트', sheet,
    pendingRows: () => metaPending_(sheet, col).map(p => p.rowNum),
    write,
    createCampaign: (e, owner, saveId) => metaCreateCampaign_(e, owner, saveId),
    createSet: (e, campaignId, owner, saveId) => metaCreateSet_(e, campaignId, owner, saveId),
    createAd: (it, setId, campaignId) => metaCreateAd_(it, rows[it.row], setId, campaignId, ad, r => write(it.row, r))
  };
}

/**
 * Meta 토큰 만료 확인 (debug_token). {err} = 진행 불가, {warn} = 확인창 상단 경고(만료 7일 전부터), {info} = 만료일 표시
 * 확인 자체가 실패하면 경고 없이 진행하고, 실제 호출에서 오류가 나면 그때 안내
 */
const META_TOKEN_WARN_DAYS = 7;
function metaTokenCheck_() {
  const token = PropertiesService.getScriptProperties().getProperty('META_TOKEN');
  if (!token) return { err: '토큰이 없습니다. [Meta 세팅] > [토큰 설정]을 먼저 하세요.' };
  let d;
  try { d = api('GET', '/debug_token', { input_token: token }).data || {}; }
  catch (e) { return /\[Meta 190[\/\]]/.test(e.message) ? { err: friendlyError_(e.message) } : {}; }
  if (d.is_valid === false) return { err: 'Meta 토큰이 만료됐거나 잘못됐습니다. 새 토큰을 발급해 [Meta 세팅] > [토큰 설정]으로 바꾸세요.' };
  const exp = Number(d.expires_at || 0) * 1000;
  if (!exp) return { info: '만료 없음' };
  const when = Utilities.formatDate(new Date(exp), CONFIG.TZ, 'yyyy-MM-dd HH:mm');
  const left = exp - Date.now();
  if (left <= 0) return { err: `Meta 토큰이 ${when}에 만료됐습니다. 새 토큰을 발급해 [Meta 세팅] > [토큰 설정]으로 바꾸세요.`, info: when };
  if (left < META_TOKEN_WARN_DAYS * 864e5) {
    return { warn: `Meta 토큰이 ${Math.ceil(left / 864e5)}일 뒤(${when}) 만료됩니다. 미리 새 토큰을 발급해 [토큰 설정]으로 바꾸세요.`, info: when };
  }
  return { info: `${when} (${Math.floor(left / 864e5)}일 남음)` };
}

// ───────────────────────── 계획(검증) ─────────────────────────
function buildPlan_(row, templates) {
  const tpl = templates[row.template];
  if (!tpl) throw new Error(`Templates에 '${row.template}' 템플릿이 없습니다.`);
  if (!tpl.accountId || !tpl.adId) throw new Error('템플릿의 계정 ID 또는 원본 광고 ID가 비어 있습니다.');
  if (!/^\d+$/.test(tpl.adId)) throw new Error(`원본 광고 ID 형식 오류: ${tpl.adId} (숫자가 지수표기/반올림되지 않았는지 확인, 셀 서식을 '일반 텍스트'로)`);

  const newCampaign = splitValue_(row.campaignSplit, H.campaignSplit);
  const newAdset = splitValue_(row.adsetSplit, H.adsetSplit);
  if (newCampaign && !newAdset) throw new Error('신규 캠페인에는 기존 광고 세트를 넣을 수 없습니다. 광고 세트 구분을 신규로 하세요.');
  if (newCampaign && !row.campaignName) throw new Error('신규 캠페인은 세팅 캠페인명이 필요합니다.');
  if (newCampaign && row.campaignId) throw new Error('캠페인 구분이 신규인데 대상 캠페인 ID가 입력돼 있습니다. 둘 중 하나만 쓰세요.');
  if (newAdset && !row.adsetName) throw new Error('신규 세트는 세팅 광고 세트명이 필요합니다.');
  if (!row.adName) throw new Error('새 광고명이 비어 있습니다.');

  const mediaType = row.mediaType || tpl.mediaType || '원본 유지';
  if (MEDIA_TYPES.indexOf(mediaType) < 0) throw new Error(`새 소재 유형 값 오류: '${mediaType}' (${MEDIA_TYPES.join(' / ')} 중 선택)`);
  if (mediaType === '이미지' && (!row.feedImg || !row.vertImg)) throw new Error('이미지 소재는 피드 정방형·세로 이미지 URL이 모두 필요합니다.');
  if (mediaType === '영상' && !row.video) throw new Error('영상 소재 파일 URL이 비어 있습니다.');
  let cards = [];
  if (mediaType === '캐러셀') cards = carouselCards_(row);

  // 세트 일정·예산은 신규 세트에만 적용 (기존 세트는 건드리지 않음)
  let budgetType = '기존 예산 유지', budget = 0, start = '', end = '';
  if (newAdset) {
    budgetType = row.budgetType || tpl.budgetType || '기존 예산 유지';
    budget = toNumber_(row.budget);
    if ((budgetType === '일 예산' || budgetType === '총 예산') && !budget) throw new Error(`'${budgetType}'인데 세트 예산 금액이 비어 있습니다.`);
    if (budgetType === '총 예산' && !row.end) throw new Error('총 예산은 세트 종료 일시가 필요합니다.');
    start = toMetaTime_(row.start, H.start);
    end = toMetaTime_(row.end, H.end);
  }
  const adStart = toMetaTime_(row.adStart, H.adStart);
  const adEnd = toMetaTime_(row.adEnd, H.adEnd);
  if (adStart && adEnd && adEnd <= adStart) throw new Error('광고 종료 일시가 광고 시작 일시보다 빠릅니다.');
  if (adEnd && end && adEnd > end) throw new Error('광고 종료 일시가 세트 종료 일시보다 늦습니다 (광고 일정은 세트 기간 안이어야 함).');

  // 소재 파일 접근·규격 미리 확인
  const warnings = [];
  if (mediaType === '이미지') {
    metaCheckImage_(driveBlob_(row.feedImg), 'feed', warnings);
    metaCheckImage_(driveBlob_(row.vertImg), 'vertical', warnings);
  }
  if (mediaType === '영상') driveCheck_(row.video);
  if (mediaType === '캐러셀') cards.forEach((c, i) => metaCheckImage_(driveBlob_(c.url), 'card', warnings, i + 1));

  return {
    accountId: tpl.accountId,
    templateAdId: tpl.adId,
    newCampaign, newAdset, mediaType, budgetType, budget, start, end, adStart, adEnd, warnings, cards,
    describe: `${newCampaign ? '신규 캠페인 · ' : ''}${newAdset ? '신규 세트' : '기존 세트'} · ${mediaType}${cards.length ? ' ' + cards.length + '장' : ''}${adStart || adEnd ? ' · 광고 일정 지정' : ''}`
  };
}

/**
 * 캐러셀 카드 목록: 이미지 URL을 줄바꿈으로 2~10개, 제목은 비우거나 1개(모든 카드 공통) 또는 카드 수만큼
 */
function carouselCards_(row) {
  const lines = v => String(v || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const urls = lines(row.cardImgs);
  if (urls.length < 2 || urls.length > 10) throw new Error(`캐러셀은 카드 이미지 URL이 2~10개 필요합니다 (현재 ${urls.length}개). '${H.cardImgs}' 열에 줄바꿈으로 넣으세요.`);
  const titles = lines(row.cardTitles);
  if (titles.length > 1 && titles.length !== urls.length) throw new Error(`캐러셀 카드 제목이 ${titles.length}개인데 이미지는 ${urls.length}개입니다 (비우거나, 1개 또는 이미지 수만큼).`);
  return urls.map((url, i) => ({ url, title: titles.length === 1 ? titles[0] : (titles[i] || '') }));
}

/** Meta 이미지 규격: JPG/PNG, 짧은 변 600px 이상, 30MB 이하 (비율이 다르면 경고만: Meta가 잘라서 노출) */
function metaCheckImage_(blob, kind, warnings, cardNo) {
  const i = imgInfo_(blob);
  const label = kind === 'card' ? `캐러셀 ${cardNo}번 카드 이미지` : kind === 'feed' ? '피드 정방형 이미지' : '릴스·스토리 세로 이미지';
  if (i.type === 'OTHER') throw new Error(`${label}가 JPG/PNG 파일이 아닙니다.`);
  if (i.bytes > 30 * 1024 * 1024) throw new Error(`${label}가 30MB를 넘습니다.`);
  if (Math.min(i.w, i.h) < 600) throw new Error(`${label}가 너무 작습니다 (현재 ${i.w}×${i.h}, 짧은 변 600px 이상 필요)`);
  const want = kind === 'vertical' ? 9 / 16 : 1;
  if (!ratioIs_(i.w, i.h, want)) warnings.push(`${label} 비율이 ${kind === 'vertical' ? '9:16' : '1:1'}이 아님 (${i.w}×${i.h}) → Meta가 잘라서 노출`);
}

// ───────────────────────── Meta 조회 (계획 단계, 읽기만) ─────────────────────────
function metaAdapter_() {
  const memo = memo_();
  const alive = x => ['DELETED', 'ARCHIVED'].indexOf(x.effective_status) < 0;
  const byName = (path, name) => (api('GET', path, {
    fields: 'id,name,effective_status',
    filtering: JSON.stringify([{ field: 'name', operator: 'CONTAIN', value: name }]),
    limit: 100
  }).data || []).filter(x => alive(x) && String(x.name).trim() === name);
  const tTime = v => v ? String(v).replace('T', ' ').replace(/:00\+0900$/, '') : '';
  return {
    media: 'Meta', setLabel: '광고 세트', adLabel: '광고', scheduleLabel: '세트 시작·종료 일시와 예산',
    setDetail: o => {
      const p = o.plan;
      return [
        ['시작 일시', tTime(p.start) || '원본 세트와 동일'],
        ['종료 일시', tTime(p.end) || '원본 세트와 동일'],
        ['예산', (p.budgetType === '일 예산' || p.budgetType === '총 예산') ? `${p.budgetType} ${fmtWon_(p.budget)}` : p.budgetType]
      ];
    },
    /** 템플릿 원본 광고 점검 + 캠페인·세트 정보 */
    tpl: (name, t) => memo('t' + name, () => {
      let a;
      try { a = api('GET', '/' + t.adId, { fields: 'id,name,effective_status,adset{id,name},campaign{id,name},creative{id}' }); }
      catch (e) { throw new Error(`템플릿 '${name}'의 원본 광고(${t.adId})를 읽을 수 없습니다: ${e.message}`); }
      if (!alive(a)) throw new Error(`템플릿 '${name}'의 원본 광고가 ${a.effective_status} 상태입니다. 다른 광고로 템플릿을 바꾸세요.`);
      const cr = api('GET', '/' + a.creative.id, { fields: 'instagram_user_id,object_story_spec' });
      const oss = cr.object_story_spec || {};
      if (!(cr.instagram_user_id || oss.instagram_user_id || oss.instagram_actor_id)) throw new Error(`템플릿 '${name}'의 원본 광고에 인스타그램 프로필이 없습니다.`);
      return { campaignId: String(a.campaign.id), campaignName: a.campaign.name, setId: String(a.adset.id), setName: a.adset.name };
    }),
    getCampaign: (acc, id) => memo('c' + id, () => {
      const c = api('GET', '/' + id, { fields: 'id,name,account_id,effective_status' });
      if (String(c.account_id) !== String(acc)) throw new Error(`캠페인 ${id}은(는) 템플릿 계정(${acc})의 캠페인이 아닙니다.`);
      if (!alive(c)) throw new Error(`캠페인 ${id}이(가) ${c.effective_status} 상태입니다.`);
      return { id: String(c.id), name: c.name };
    }),
    findCampaigns: (acc, name) => memo('fc' + acc + '|' + name, () => byName('/act_' + acc + '/campaigns', name).map(c => ({ id: String(c.id), name: c.name }))),
    getSet: (acc, id) => memo('s' + id, () => {
      const s = api('GET', '/' + id, { fields: 'id,name,campaign_id,account_id,effective_status' });
      if (String(s.account_id) !== String(acc)) throw new Error(`광고 세트 ${id}은(는) 템플릿 계정(${acc})의 세트가 아닙니다.`);
      if (!alive(s)) throw new Error(`광고 세트 ${id}이(가) ${s.effective_status} 상태입니다.`);
      return { id: String(s.id), name: s.name, campaignId: String(s.campaign_id) };
    }),
    findSets: (acc, campaignId, name) => memo('fs' + campaignId + '|' + name, () => byName('/' + campaignId + '/adsets', name).map(s => ({ id: String(s.id), name: s.name, campaignId }))),
    /** 원본 광고·크리에이티브 (광고 생성용) */
    orig: adId => memo('o' + adId, () => {
      const origAd = api('GET', '/' + adId, { fields: 'adset_id,campaign_id,creative{id},tracking_specs,conversion_domain' });
      const origCreative = api('GET', '/' + origAd.creative.id, {
        fields: 'object_type,object_story_spec,asset_feed_spec,url_tags,degrees_of_freedom_spec,instagram_user_id'
      });
      return { origAd, origCreative };
    })
  };
}

// ───────────────────────── 실행: 생성 ─────────────────────────
/** 신규 캠페인: 템플릿 원본 캠페인 복제(세트·광고 제외, 일시 중지) → 이름 변경 */
function metaCreateCampaign_(e, owner, saveId) {
  const cc = api('POST', '/' + owner.tpl.campaignId + '/copies', { deep_copy: false, status_option: CONFIG.NEW_STATUS });
  const id = String(cc.copied_campaign_id || '');
  if (!id) throw new Error('캠페인 복제 응답에 copied_campaign_id가 없습니다: ' + JSON.stringify(cc).slice(0, 200));
  saveId(id);
  try { api('POST', '/' + id, { name: e.name }); }
  catch (x) { throw new Error(`캠페인 ${id}은(는) 만들었지만 이름 변경 실패(광고 관리자에서 직접 변경): ${x.message}`); }
  return id;
}

/** 신규 세트: 템플릿 원본 세트 복제(광고 제외, 일시 중지) → 대상 캠페인으로 → 이름·일정·예산 반영 (행을 만든 신규 행 기준) */
function metaCreateSet_(e, campaignId, owner, saveId) {
  const p = owner.plan;
  const params = { deep_copy: false, status_option: CONFIG.NEW_STATUS };
  if (campaignId && campaignId !== owner.tpl.campaignId) params.campaign_id = campaignId;
  const copied = api('POST', '/' + owner.tpl.setId + '/copies', params);
  const id = String(copied.copied_adset_id || '');
  if (!id) throw new Error('세트 복제 응답에 copied_adset_id가 없습니다: ' + JSON.stringify(copied).slice(0, 200));
  saveId(id);
  const upd = { name: e.name };
  if (p.start) upd.start_time = p.start;
  if (p.end) upd.end_time = p.end;
  if (p.budgetType === '일 예산') upd.daily_budget = p.budget;      // KRW는 원 단위 그대로
  if (p.budgetType === '총 예산') upd.lifetime_budget = p.budget;
  try { api('POST', '/' + id, upd); }
  catch (x) { throw new Error(`세트 ${id}은(는) 만들었지만 이름·일정·예산 반영 실패(광고 관리자에서 확인): ${x.message}`); }
  return id;
}

/** 광고 1개: 소재 업로드 → 크리에이티브(원본 복사 + 교체) → 검증 → 광고(일시 중지) */
function metaCreateAd_(it, row, adsetId, campaignId, ad, save) {
  const plan = it.plan;
  plan.altered = [];
  const act = 'act_' + plan.accountId;
  const o = ad.orig(plan.templateAdId);

  const media = {};
  if (plan.mediaType === '이미지') {
    media.feedHash = uploadImage_(act, row.feedImg);
    media.vertHash = uploadImage_(act, row.vertImg);
  } else if (plan.mediaType === '영상') {
    media.videoId = uploadVideo_(act, row.video);
    media.thumbUrl = videoThumbnail_(media.videoId);
  } else if (plan.mediaType === '캐러셀') {
    media.cards = plan.cards.map(c => ({ hash: uploadImage_(act, c.url), title: c.title }));
  }

  // 앱+웹 동시 최적화 세트면 수동 랜딩(기본 앱 → 보조 웹사이트)으로 세팅 (세트마다 1회 조회)
  plan.omni = omniInfo_(adsetId);

  let creativeId = row.rCreative;   // 이전 실행에서 만든 크리에이티브가 있으면 재사용
  if (!creativeId) {
    const spec = buildCreativeSpec_(act, o.origCreative, row, plan, media);
    if (plan.omni && row.url) applyOmniLanding_(spec, row.url, plan.omni);
    creativeId = createCreativeWithFallbacks_(act, spec, plan).id;
    save({ setId: adsetId, creativeId });
  }
  // 인스타그램 프로필·랜딩/딥 링크가 실제로 저장됐는지 확인 (안 됐으면 광고 생성 전에 중단, 재실행 시 새로 만들도록 ID 비움)
  try { verifyCreative_(creativeId, row); }
  catch (e) { save({ creativeId: '' }); throw e; }

  const adParams = { name: row.adName, adset_id: adsetId, creative: { creative_id: creativeId }, status: CONFIG.NEW_STATUS };
  if (o.origAd.conversion_domain) adParams.conversion_domain = o.origAd.conversion_domain;
  if (plan.adStart) adParams.ad_schedule_start_time = plan.adStart;   // 광고 단위 시작 일시
  if (plan.adEnd) adParams.ad_schedule_end_time = plan.adEnd;         // 광고 단위 종료 일시
  const adObj = createAdWithFallbacks_(act, adParams, sanitizeTrackingSpecs_(o.origAd.tracking_specs), plan);
  return { campaignId, setId: adsetId, creativeId, adId: adObj.id, ids: adObj.id, altered: plan.altered };
}

function buildCreativeSpec_(act, orig, row, plan, media) {
  const spec = { name: row.adName };
  const oss = JSON.parse(JSON.stringify(orig.object_story_spec || {}));

  // 인스타그램 프로필: 원본 크리에이티브의 계정을 명시적으로 지정 (구 필드 instagram_actor_id는 제거)
  const igId = orig.instagram_user_id || oss.instagram_user_id || oss.instagram_actor_id;
  if (!igId) throw new Error('원본 광고에 인스타그램 프로필이 없습니다. 인스타그램 프로필이 선택된 광고를 템플릿 원본으로 쓰세요.');
  oss.instagram_user_id = String(igId);
  delete oss.instagram_actor_id;

  if (plan.mediaType === '캐러셀' && plan.omni && row.url) {
    // ── 앱+웹 동시 최적화 세트의 캐러셀: 카드형 링크 광고는 Meta가 앱 스토어 링크를 못 받아 거부(1359187)
    //    → 에셋 피드 캐러셀(ad_formats=CAROUSEL)로 만들고, 랜딩은 applyOmniLanding_ 에서 채운다 ──
    if (!oss.page_id) throw new Error('원본 광고에서 페이스북 페이지를 찾지 못했습니다.');
    const oafs = orig.asset_feed_spec || {};
    const old = oss.link_data || oss.video_data || {};
    const origCta = old.call_to_action || {};
    const body = row.body || ((oafs.bodies || [])[0] || {}).text || old.message || '';
    // 다이내믹 크리에이티브가 되지 않도록 '노출 위치별 소재(PLACEMENT)' 캐러셀로: 카드 순서·카드별 제목 고정
    const cardLabel = i => 'card_' + (i + 1);
    const titleLabel = i => 'card_title_' + (i + 1);
    const afsC = {
      images: media.cards.map((c, i) => ({ hash: c.hash, adlabels: [{ name: cardLabel(i) }] })),
      bodies: [{ text: body }],
      link_urls: [{ website_url: row.url }],
      call_to_action_types: [origCta.type || (oafs.call_to_action_types || [])[0] || 'LEARN_MORE'],
      ad_formats: ['CAROUSEL'],
      // 노출 위치 맞춤은 규칙이 2개 이상이어야 함 → 같은 카드 구성의 캐러셀 2개(스토리·릴스용 / 나머지)
      carousels: ['carousel_story', 'carousel_feed'].map(name => ({
        adlabels: [{ name }],
        multi_share_end_card: false,
        multi_share_optimized: false,
        child_attachments: media.cards.map((c, i) => {
          const ca = { image_label: { name: cardLabel(i) } };
          if (c.title) ca.title_label = { name: titleLabel(i) };
          return ca;
        })
      })),
      optimization_type: 'PLACEMENT',
      asset_customization_rules: [
        {
          customization_spec: {
            publisher_platforms: ['facebook', 'instagram'],
            facebook_positions: ['story', 'facebook_reels'],
            instagram_positions: ['story', 'reels']
          },
          carousel_label: { name: 'carousel_story' },
          priority: 1
        },
        { customization_spec: { age_min: 13, age_max: 65 }, carousel_label: { name: 'carousel_feed' }, priority: 2 }
      ]
    };
    const titled = media.cards.map((c, i) => c.title ? { text: c.title, adlabels: [{ name: titleLabel(i) }] } : null).filter(Boolean);
    if (titled.length) afsC.titles = titled;
    spec.object_story_spec = { page_id: oss.page_id, instagram_user_id: oss.instagram_user_id };
    spec.asset_feed_spec = afsC;
    if (orig.url_tags) spec.url_tags = orig.url_tags;
    const dofO = sanitizeDof_(orig.degrees_of_freedom_spec);
    if (dofO) spec.degrees_of_freedom_spec = dofO;
    spec.contextual_multi_ads = { enroll_status: CONFIG.MULTI_ADVERTISER_ADS };
    return spec;
  }

  if (plan.mediaType === '캐러셀') {
    // ── 캐러셀: 원본의 페이지·인스타그램·랜딩 방식·CTA·문구만 가져와 카드형 링크 광고로 새로 만든다 ──
    spec.object_story_spec = { page_id: oss.page_id, instagram_user_id: oss.instagram_user_id, link_data: buildCarouselLinkData_(orig, row, media.cards) };
    if (!spec.object_story_spec.page_id) throw new Error('원본 광고에서 페이스북 페이지를 찾지 못했습니다.');
    if (orig.url_tags) spec.url_tags = orig.url_tags;
    const dofC = sanitizeDof_(orig.degrees_of_freedom_spec);
    if (dofC) spec.degrees_of_freedom_spec = dofC;
    spec.contextual_multi_ads = { enroll_status: CONFIG.MULTI_ADVERTISER_ADS };
    return spec;
  }

  if (orig.asset_feed_spec) {
    // ── 노출 위치별 소재(에셋 피드) 크리에이티브 ──
    const afs = JSON.parse(JSON.stringify(orig.asset_feed_spec));

    if (row.body && afs.bodies) {
      afs.bodies = afs.bodies.map(b => Object.assign({}, b, { text: row.body }));
      if (afs.bodies.length > 1 && !afs.bodies.some(b => b.adlabels)) afs.bodies = [afs.bodies[0]];
    }
    if (row.url && afs.link_urls) {
      // 원본 랜딩이 앱스토어(앱 랜딩)면 스토어 URL은 유지하고 새 URL은 딥 링크로, 아니면 웹사이트 URL 교체
      afs.link_urls = afs.link_urls.map(l => isStoreUrl_(l.website_url)
        ? Object.assign({}, l, { deeplink_url: row.url })
        : Object.assign({}, l, { website_url: row.url }));
    }

    if (plan.mediaType === '이미지') {
      if (!afs.images || !afs.images.length) throw new Error('템플릿 원본 광고가 이미지 소재가 아닙니다. 이미지 템플릿을 사용하세요.');
      // 노출 위치 규칙을 항상 명시적으로 새로 만든다: 스토리·릴스 = 세로, 나머지 = 정방형
      afs.images = [
        { hash: media.feedHash, adlabels: [{ name: 'feed_1x1' }] },
        { hash: media.vertHash, adlabels: [{ name: 'vertical_9x16' }] }
      ];
      afs.optimization_type = 'PLACEMENT';
      afs.asset_customization_rules = [
        {
          customization_spec: {
            publisher_platforms: ['facebook', 'instagram'],
            facebook_positions: ['story', 'facebook_reels'],
            instagram_positions: ['story', 'reels']
          },
          image_label: { name: 'vertical_9x16' },
          priority: 1
        },
        {
          // 기본 규칙: 광고 관리자와 같은 방식(연령 13~65 = 전체)으로 나머지 모든 위치(Instagram 피드 포함)를 정방형으로
          customization_spec: { age_min: 13, age_max: 65 },
          image_label: { name: 'feed_1x1' },
          priority: 2
        }
      ];
    } else if (plan.mediaType === '영상') {
      if (!afs.videos || !afs.videos.length) throw new Error('템플릿 원본 광고가 영상 소재가 아닙니다. 영상 템플릿을 사용하세요.');
      afs.videos = afs.videos.map(v => {
        const out = { video_id: media.videoId, thumbnail_url: media.thumbUrl };
        if (v.adlabels) out.adlabels = v.adlabels;
        return out;
      });
      afs.videos = dedupeUnlabeled_(afs.videos, 'video_id');
    } else {
      if (afs.images) afs.images = afs.images.map(i => pick_(i, ['hash', 'adlabels']));
      if (afs.videos) afs.videos = afs.videos.map(v => pick_(v, ['video_id', 'thumbnail_url', 'thumbnail_hash', 'adlabels']));
    }
    spec.asset_feed_spec = afs;
  } else if (oss.link_data) {
    // ── 단일 이미지(링크) 크리에이티브 ──
    const ld = oss.link_data;
    if (row.body) ld.message = row.body;
    if (row.url) {
      if (isStoreUrl_(ld.link)) {
        // 앱 랜딩: 스토어 URL 유지, 새 URL은 딥 링크(app_link)로
        ld.call_to_action = ld.call_to_action || { type: 'LEARN_MORE', value: {} };
        ld.call_to_action.value = Object.assign({}, ld.call_to_action.value, { app_link: row.url });
      } else {
        ld.link = row.url;
        if (ld.call_to_action && ld.call_to_action.value) ld.call_to_action.value.link = row.url;
      }
    }
    if (plan.mediaType === '이미지') { ld.image_hash = media.feedHash; delete ld.picture; delete ld.image_url; }
    if (plan.mediaType === '영상') throw new Error('템플릿 원본 광고가 이미지 소재입니다. 영상 템플릿을 사용하세요.');
  } else if (oss.video_data) {
    // ── 단일 영상 크리에이티브 ──
    const vd = oss.video_data;
    if (row.body) vd.message = row.body;
    if (row.url && vd.call_to_action && vd.call_to_action.value) {
      const v = vd.call_to_action.value;
      if (isStoreUrl_(v.link)) v.app_link = row.url; // 앱 랜딩 → 딥 링크
      else v.link = row.url;
    }
    if (plan.mediaType === '영상') {
      vd.video_id = media.videoId;
      vd.image_url = media.thumbUrl;
      delete vd.image_hash;
    } else if (plan.mediaType === '이미지') {
      throw new Error('템플릿 원본 광고가 영상 소재입니다. 이미지 템플릿을 사용하세요.');
    } else if (vd.image_hash) {
      delete vd.image_url; // 둘 다 있으면 오류 → 해시만 유지
    }
  } else {
    throw new Error('지원하지 않는 원본 크리에이티브 구조입니다 (object_type: ' + orig.object_type + ')');
  }

  spec.object_story_spec = oss;
  if (orig.url_tags) spec.url_tags = orig.url_tags;
  const dof = sanitizeDof_(orig.degrees_of_freedom_spec);
  if (dof) spec.degrees_of_freedom_spec = dof;
  spec.contextual_multi_ads = { enroll_status: CONFIG.MULTI_ADVERTISER_ADS }; // '여러 광고주의 광고' 기본 해제
  return spec;
}

/**
 * 캐러셀 link_data
 *  - 원본 랜딩이 앱스토어면: 랜딩 = 스토어 URL 유지, 새 URL(원링크)은 모든 카드의 딥 링크(app_link)로
 *  - 아니면: 모든 카드의 웹사이트 URL = 새 URL
 *  - 카드 순서는 시트에 넣은 순서 그대로 (Meta 자동 순서 변경·마지막 프로필 카드 끔)
 */
function buildCarouselLinkData_(orig, row, cards) {
  const oss = orig.object_story_spec || {};
  const afs = orig.asset_feed_spec || {};
  const ld = oss.link_data || {};
  const vd = oss.video_data || {};
  const origCta = ld.call_to_action || vd.call_to_action || {};
  const origLink = ((afs.link_urls || [])[0] || {}).website_url || ld.link || (origCta.value || {}).link || '';
  const ctaType = origCta.type || (afs.call_to_action_types || [])[0] || 'LEARN_MORE';
  const body = row.body || ((afs.bodies || [])[0] || {}).text || ld.message || vd.message || '';

  const app = isStoreUrl_(origLink);
  const link = app ? origLink : (row.url || origLink);
  if (!link) throw new Error('캐러셀 랜딩 URL이 없습니다 (새 랜딩 URL을 입력하세요).');
  const ctaValue = app ? { link, app_link: row.url || ((origCta.value || {}).app_link) || '' } : { link };
  if (app && !ctaValue.app_link) delete ctaValue.app_link;

  const out = {
    link,
    message: body,
    multi_share_optimized: false,
    multi_share_end_card: false,
    call_to_action: { type: ctaType, value: ctaValue },
    child_attachments: cards.map(c => {
      const card = { link, image_hash: c.hash, call_to_action: { type: ctaType, value: Object.assign({}, ctaValue) } };
      if (c.title) card.name = c.title;
      return card;
    })
  };
  return out;
}

/**
 * 광고 세트가 앱+웹 동시 최적화(전환 위치: 웹사이트 및 앱)인지 확인하고 앱 정보를 돌려준다. 아니면 null.
 *  - promoted_object.omnichannel_object 에 app·pixel 이 둘 다 있으면 동시 최적화
 */
function omniInfo_(adsetId) {
  const cache = CacheService.getScriptCache();
  const key = 'omni_' + adsetId;
  const hit = cache.get(key);
  if (hit) return hit === 'none' ? null : JSON.parse(hit);

  const s = api('GET', '/' + adsetId, { fields: 'promoted_object' });
  const oc = (s.promoted_object || {}).omnichannel_object || {};
  const app = (oc.app || [])[0];
  if (!app || !(oc.pixel || []).length) { cache.put(key, 'none', 600); return null; }

  const urls = (app.object_store_urls || []).map(String);
  const play = urls.find(u => /play\.google\.com/.test(u)) || '';
  const ios = urls.find(u => /apple\.com/.test(u)) || '';
  let appName = '';
  try { appName = api('GET', '/' + app.application_id, { fields: 'name' }).name || ''; } catch (e) { /* 이름 조회 권한 없음 → 아래 기본값 */ }
  const info = {
    appId: String(app.application_id),
    appName: appName || 'App',
    storeUrls: urls,
    androidPkg: ((play.match(/[?&]id=([^&]+)/) || [])[1]) || '',
    iosId: ((ios.match(/id(\d+)/) || [])[1]) || ''
  };
  cache.put(key, JSON.stringify(info), 600);
  return info;
}

/**
 * 앱+웹 동시 최적화 세트용 랜딩: 수동 랜딩 페이지, 기본 = 앱(딥 링크), 보조 = 웹사이트
 *  - 딥 링크와 웹사이트 URL 모두 새 랜딩 URL(원링크)
 *  - Meta 필수: applink_treatment(앱 링크 처리 방식) + 앱 정보(omnichannel_link_spec)
 */
function applyOmniLanding_(spec, url, omni) {
  spec.applink_treatment = 'deeplink_with_web_fallback';   // 앱으로 열고, 안 되면 웹사이트
  const platform = {};
  if (omni.androidPkg) platform.android = { app_name: omni.appName, package_name: omni.androidPkg, url };
  if (omni.iosId) platform.ios = { app_name: omni.appName, app_store_id: omni.iosId, url };
  const ols = { web: { url }, app: { application_id: omni.appId, platform_specs: platform } };

  if (spec.asset_feed_spec) {
    const afs = spec.asset_feed_spec;
    const base = (afs.link_urls || [{}])[0] || {};
    afs.link_urls = [Object.assign({}, base, {
      website_url: url,
      deeplink_url: url,
      object_store_urls: omni.storeUrls,
      omnichannel_link_spec: ols
    })];
    return;
  }
  const ld = (spec.object_story_spec || {}).link_data;
  if (ld) {
    const setCta = cta => {
      cta.value = Object.assign({}, cta.value || {}, { link: url, app_link: url });
      return cta;
    };
    ld.link = url;
    ld.call_to_action = setCta(ld.call_to_action || { type: 'LEARN_MORE' });
    (ld.child_attachments || []).forEach(c => {
      c.link = url;
      c.call_to_action = setCta(c.call_to_action || { type: ld.call_to_action.type });
    });
    spec.omnichannel_link_spec = ols;
  }
}

/**
 * 원본의 Advantage+ 크리에이티브 설정(degrees_of_freedom_spec)을 새로 쓸 수 있는 형태로 정리
 *  - 지원 중단된 standard_enhancements(기본 개선 사항)는 제거
 *  - 기능별로 enroll_status(OPT_IN/OPT_OUT)만 남기고 읽기 전용 정보(action_metadata 등)는 제거
 */
function sanitizeDof_(dof) {
  if (!dof || !dof.creative_features_spec) return null;
  const features = {};
  Object.keys(dof.creative_features_spec).forEach(k => {
    if (k === 'standard_enhancements') return;
    const f = dof.creative_features_spec[k];
    if (f && f.enroll_status) features[k] = { enroll_status: f.enroll_status };
  });
  return Object.keys(features).length ? { creative_features_spec: features } : null;
}

/**
 * 원본 광고의 추적 설정(웹사이트 이벤트·앱 이벤트 등)을 새 광고에 쓸 수 있게 정리
 *  - 원본 게시물을 가리키는 post 계열 항목 제거 (새 광고는 게시물이 다름, Meta가 자동으로 채움)
 *  - 값이 빈 항목 제거, 대상이 하나도 없는 행동 유형 제거 (Meta 1634005 오류 원인)
 */
function sanitizeTrackingSpecs_(specs) {
  if (!Array.isArray(specs)) return [];
  return specs.map(s => {
    const o = {};
    Object.keys(s || {}).forEach(k => {
      if (/^post/.test(k)) return;
      const v = s[k];
      const vals = (Array.isArray(v) ? v : [v]).filter(x => x !== null && x !== undefined && String(x) !== '');
      if (vals.length) o[k] = vals.map(String);
    });
    return o;
  }).filter(o => o['action.type'] && Object.keys(o).length > 1);
}

/** 광고 생성: 추적 설정이 거부되면 픽셀·앱·데이터세트 추적만 남겨 재시도 → 그래도 거부되면 추적 설정 없이(Meta 기본값) 생성 */
function createAdWithFallbacks_(act, adParams, trackingSpecs, plan) {
  const essential = trackingSpecs.filter(s => s.fb_pixel || s.application || s.dataset);
  const attempts = [
    { specs: trackingSpecs, note: '' },
    { specs: essential, note: ' · 추적 설정은 픽셀·앱 이벤트만 복사' },
    { specs: [], note: ' · 추적 설정 복사 실패 → Meta 기본값 (웹사이트 이벤트 확인 필요)' }
  ];
  let lastErr;
  for (let i = 0; i < attempts.length; i++) {
    if (i > 0 && JSON.stringify(attempts[i].specs) === JSON.stringify(attempts[i - 1].specs)) continue;
    const p = Object.assign({}, adParams);
    if (attempts[i].specs.length) p.tracking_specs = attempts[i].specs;
    try {
      const ad = api('POST', '/' + act + '/ads', p);
      plan.describe += attempts[i].note;
      if (i > 0) (plan.altered = plan.altered || []).push('원본과 다름 -' + attempts[i].note.replace(/^ ·/, ''));
      return ad;
    } catch (e) {
      lastErr = e;
      if (!/1634005|개체가 누락|tracking/i.test(e.message)) throw e; // 추적 설정과 무관한 오류는 바로 중단
    }
  }
  throw lastErr;
}

/** 크리에이티브 생성 + Meta가 거부하는 원본 설정을 걷어내며 재시도 (CTA → 더 알아보기, 개선 사항 설정 → 제외) */
function createCreativeWithFallbacks_(act, spec, plan) {
  let ctaFixed = false, dofDropped = false, olsDropped = false, storeAdded = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return api('POST', '/' + act + '/adcreatives', spec);
    } catch (e) {
      const msg = e.message;
      // 앱+웹 동시 최적화(링크·캐러셀형): 크리에이티브 최상위 앱 정보를 거부하면 빼고 재시도
      if (!olsDropped && spec.omnichannel_link_spec && /omnichannel_link_spec/i.test(msg) && !/required|필요/i.test(msg)) {
        delete spec.omnichannel_link_spec;
        olsDropped = true;
        continue;
      }
      // 앱+웹 동시 최적화: 앱 스토어 링크 누락 → 버튼 링크를 스토어 URL로(딥 링크·웹사이트 URL은 원링크 유지)
      if (!storeAdded && plan.omni && /1359187|1885949|app store|앱 스토어/i.test(msg)) {
        const ld = (spec.object_story_spec || {}).link_data;
        const store = (plan.omni.storeUrls || [])[0];
        if (ld && store) {
          [ld].concat(ld.child_attachments || []).forEach(x => { if (x.call_to_action) x.call_to_action.value = Object.assign({}, x.call_to_action.value, { link: store }); });
          storeAdded = true;
          continue;
        }
      }
      if (!ctaFixed && /call ?to ?action/i.test(msg)) {
        if (spec.asset_feed_spec) spec.asset_feed_spec.call_to_action_types = ['LEARN_MORE'];
        const cta = ((spec.object_story_spec.link_data || spec.object_story_spec.video_data || {}).call_to_action);
        if (cta) cta.type = 'LEARN_MORE';
        ((spec.object_story_spec.link_data || {}).child_attachments || []).forEach(c => { if (c.call_to_action) c.call_to_action.type = 'LEARN_MORE'; });
        ctaFixed = true;
        plan.describe += ' · CTA 더 알아보기로 대체';
        (plan.altered = plan.altered || []).push('원본과 다름 - CTA를 더 알아보기로 대체');
        continue;
      }
      if (!dofDropped && spec.degrees_of_freedom_spec && /3858504|개선 사항|enhancement|degrees_of_freedom|creative_features/i.test(msg)) {
        delete spec.degrees_of_freedom_spec;
        dofDropped = true;
        plan.describe += ' · 원본 Advantage+ 개선 사항 설정 제외';
        (plan.altered = plan.altered || []).push('원본과 다름 - Advantage+ 개선 사항 설정 제외');
        continue;
      }
      throw e;
    }
  }
  throw new Error('크리에이티브 생성 재시도 한도 초과');
}

/** 생성된 크리에이티브를 다시 읽어 인스타그램 프로필과 새 URL(랜딩 또는 딥 링크)이 들어갔는지 확인 */
function verifyCreative_(creativeId, row) {
  const c = api('GET', '/' + creativeId, { fields: 'instagram_user_id,object_story_spec,asset_feed_spec' });
  const ig = c.instagram_user_id || (c.object_story_spec || {}).instagram_user_id;
  const problems = [];
  if (!ig) problems.push('인스타그램 프로필 미선택');
  if (row.url) {
    const key = String(row.url).split('?')[0];           // 쿼리({google_aid} 등) 인코딩 차이 무시
    let dump = JSON.stringify(c);
    try { dump = decodeURIComponent(dump); } catch (e) { /* 원문으로 비교 */ }
    if (dump.indexOf(key) < 0) problems.push('랜딩/딥 링크 URL 미반영');
  }
  if (problems.length) throw new Error(`크리에이티브 ${creativeId} 검증 실패: ${problems.join(', ')} → 광고는 만들지 않았습니다`);
}

// ───────────────────────── 소재 업로드 ─────────────────────────
function uploadImage_(act, url) {
  const blob = driveBlob_(url);
  const res = api('POST', '/' + act + '/adimages', {
    bytes: Utilities.base64Encode(blob.getBytes()),
    name: blob.getName()
  });
  const first = Object.values(res.images || {})[0];
  if (!first || !first.hash) throw new Error('이미지 업로드 응답에 hash가 없습니다.');
  return first.hash;
}

function uploadVideo_(act, url) {
  const blob = driveBlob_(url);
  if (blob.getBytes().length > 48 * 1024 * 1024) throw new Error('영상이 48MB를 넘습니다 (Apps Script 전송 한도). 용량을 줄이거나 직접 업로드하세요.');
  const res = api('POST', '/' + act + '/advideos', { source: blob, name: blob.getName() }, true);
  const videoId = res.id;
  const until = Date.now() + CONFIG.VIDEO_WAIT_MS;
  while (Date.now() < until) {
    const v = api('GET', '/' + videoId, { fields: 'status' });
    const s = v.status && v.status.video_status;
    if (s === 'ready') return videoId;
    if (s === 'error') throw new Error('Meta 영상 처리 실패 (video_id ' + videoId + ')');
    Utilities.sleep(5000);
  }
  throw new Error('영상 처리 대기 시간 초과 (video_id ' + videoId + '). 잠시 후 상태를 검토 완료로 되돌려 다시 실행하세요.');
}

function videoThumbnail_(videoId) {
  const res = api('GET', '/' + videoId + '/thumbnails', {});
  const list = res.data || [];
  const pref = list.find(t => t.is_preferred) || list[0];
  if (!pref) throw new Error('영상 썸네일을 가져오지 못했습니다.');
  return pref.uri;
}

function imageDims_(act, hashes) {
  const res = api('GET', '/' + act + '/adimages', { hashes: JSON.stringify(hashes), fields: 'hash,width,height' });
  const out = {};
  (res.data || []).forEach(d => { out[d.hash] = d; });
  return out;
}

/** 구글 드라이브 URL(다운로드/공유 링크 모두)에서 파일을 읽는다. 실행자 계정에 파일 접근 권한이 있어야 함 */
function driveBlob_(url) {
  const m = String(url).match(/[?&]id=([\w-]+)/) || String(url).match(/\/d\/([\w-]+)/);
  if (m) {
    try { return DriveApp.getFileById(m[1]).getBlob(); }
    catch (e) { throw new Error('드라이브 파일 접근 불가 (' + m[1] + '): 실행 계정에 공유됐는지 확인'); }
  }
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  if (r.getResponseCode() !== 200) throw new Error('소재 파일 다운로드 실패: ' + url);
  return r.getBlob();
}

// ───────────────────────── Meta API ─────────────────────────
function api(method, path, params, multipart) {
  const token = PropertiesService.getScriptProperties().getProperty('META_TOKEN');
  if (!token) throw new Error('토큰이 없습니다. [Meta 세팅] > [토큰 설정]을 먼저 하세요.');
  const base = 'https://graph.facebook.com/' + CONFIG.API_VERSION + path;
  const p = Object.assign({}, params);
  let res;

  if (method === 'GET') {
    p.access_token = token;
    const qs = Object.keys(p).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(p[k])).join('&');
    res = UrlFetchApp.fetch(base + '?' + qs, { muteHttpExceptions: true });
  } else {
    const payload = { access_token: token };
    Object.keys(p).forEach(k => {
      const v = p[k];
      payload[k] = (multipart && v && typeof v.getBytes === 'function') ? v
        : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    });
    res = UrlFetchApp.fetch(base, { method: 'post', payload, muteHttpExceptions: true });
  }

  const text = res.getContentText();
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error('Meta 응답 파싱 실패: ' + text.slice(0, 200)); }
  if (json.error) {
    const e = json.error;
    throw new Error(`[Meta ${e.code}${e.error_subcode ? '/' + e.error_subcode : ''}] ${e.error_user_title || ''} ${e.error_user_msg || e.message}`.trim());
  }
  return json;
}

// ───────────────────────── 시트 유틸 ─────────────────────────
function readTemplates_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.TEMPLATES_SHEET);
  const d = sh.getDataRange().getDisplayValues(); // ID는 반드시 표시값(텍스트)으로 읽어 반올림 방지
  const head = d[0];
  const idx = k => head.indexOf(T[k]);
  const out = {};
  d.slice(1).forEach(r => {
    const name = (r[idx('name')] || '').trim();
    if (!name) return;
    out[name] = {
      accountId: (r[idx('accountId')] || '').replace(/^act_/, '').trim(),
      adId: (r[idx('adId')] || '').trim(),
      budgetType: (r[idx('budgetType')] || '').trim(),
      mediaType: (r[idx('mediaType')] || '').trim()
    };
  });
  return out;
}

function ensureResultColumns_(sheet) {
  let head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  RESULT_HEADERS.forEach(h => {
    if (head.indexOf(h) < 0) {
      const c = sheet.getLastColumn() + 1;
      if (c > sheet.getMaxColumns()) sheet.insertColumnAfter(sheet.getMaxColumns());
      sheet.getRange(1, c).setValue(h);
      sheet.getRange(2, c, sheet.getMaxRows() - 1, 1).setNumberFormat('@'); // ID 반올림 방지
      head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    }
  });
  const col = {};
  Object.keys(H).forEach(k => {
    const i = head.indexOf(H[k]);
    if (i < 0 && RESULT_HEADERS.indexOf(H[k]) < 0 && OPTIONAL_HEADERS.indexOf(H[k]) < 0) throw new Error(`Works 시트에 '${H[k]}' 열이 없습니다.`);
    col[k] = i; // 0-based
  });
  return col;
}

function rowObj_(vals, disp, col) {
  const o = {};
  Object.keys(col).forEach(k => {
    const i = col[k];
    if (i < 0) { o[k] = ''; return; }
    // 날짜·예산은 원본 값, 나머지는 표시값(ID 반올림 방지)
    o[k] = (['start', 'end', 'adStart', 'adEnd', 'budget'].indexOf(k) >= 0) ? vals[i] : String(disp[i]).trim();
  });
  return o;
}

function writeResult_(sheet, rowNum, col, r) {
  const set = (k, v) => { if (v !== undefined && col[k] >= 0) sheet.getRange(rowNum, col[k] + 1).setValue(v); };
  set('rCampaign', r.campaignId);
  set('rAdset', r.adsetId);
  set('rCreative', r.creativeId);
  set('rAd', r.adId);
  set('rMsg', r.msg);
  if (r.msg !== undefined || r.adId) set('rTime', Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd HH:mm:ss'));
  if (r.status) set('status', r.status);
  if (r.msg !== undefined && col.rMsg >= 0) sheet.getRange(rowNum, col.rMsg + 1).setBackground(r.flag ? '#FCE8B2' : null);
}

// ───────────────────────── 값 변환 ─────────────────────────
function toMetaTime_(v, label) {
  if (v === '' || v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, CONFIG.TZ, "yyyy-MM-dd'T'HH:mm:ss") + '+0900';
  }
  // 허용: 2026-11-25 20:00 / 2026.11.25 20:00 / 2026/11/25 20:00:00
  const m = String(v).trim().match(/^(\d{4})[-./]\s?(\d{1,2})[-./]\s?(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) throw new Error(`${label} 형식 오류: '${v}' (예: 2026-11-25 20:00)`);
  const p = n => String(n || 0).padStart(2, '0');
  return `${m[1]}-${p(m[2])}-${p(m[3])}T${p(m[4])}:${p(m[5])}:${p(m[6])}+0900`;
}

function toNumber_(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return isNaN(n) ? 0 : Math.round(n);
}

function isStoreUrl_(u) {
  return /play\.google\.com\/store|apps\.apple\.com|itunes\.apple\.com/.test(String(u || ''));
}

function pick_(o, keys) {
  const out = {};
  keys.forEach(k => { if (o[k] !== undefined) out[k] = o[k]; });
  return out;
}

/** 같은 에셋이 두 번 들어가면 Meta가 거부 → 하나로 합치고 노출 위치 라벨은 모두 유지 */
function dedupeUnlabeled_(arr, key) {
  const map = {};
  const order = [];
  arr.forEach(a => {
    const id = a[key];
    if (!map[id]) { map[id] = Object.assign({}, a); order.push(id); return; }
    if (a.adlabels) {
      const names = (map[id].adlabels || []).map(l => l.name);
      map[id].adlabels = (map[id].adlabels || []).concat(a.adlabels.filter(l => names.indexOf(l.name) < 0));
    }
  });
  return order.map(id => map[id]);
}

// ───────────────────────── 공통: 신규 생성 확인 · 서식 통일 · 구 트리거 정리 (Meta·카카오 같이 사용) ─────────────────────────
function splitValue_(v, label) {
  if (COMMON.SPLIT.indexOf(v) < 0) throw new Error(`${label} 값 오류: '${v}' (기존 / 신규 중 선택)`);
  return v === '신규';
}

/** 두 Works 시트의 요청 상태·구분 드롭다운과 색상을 COMMON 값으로 맞춤 (실패해도 세팅은 계속) */
function applyAllCommonFormats_() {
  try {
    const ss = SpreadsheetApp.getActive();
    const m = ss.getSheetByName(CONFIG.WORKS_SHEET);
    if (m) applyCommonFormats_(m, H.status, [H.campaignSplit, H.adsetSplit]);
    const k = typeof KH !== 'undefined' ? ss.getSheetByName(KCONFIG.WORKS) : null;
    if (k) applyCommonFormats_(k, KH.status, [KH.campaignSplit, KH.groupSplit]);
  } catch (e) { console.warn('서식 통일 실패: ' + e.message); }
}

function applyCommonFormats_(sh, statusHeader, splitHeaders) {
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const n = sh.getMaxRows() - 1;
  if (n < 1) return;
  const list = vals => SpreadsheetApp.newDataValidation().requireValueInList(vals, true).setAllowInvalid(false).build();
  const sc = head.indexOf(statusHeader) + 1;
  const splitCols = splitHeaders.map(h => head.indexOf(h) + 1).filter(c => c > 0);
  if (sc) sh.getRange(2, sc, n, 1).setDataValidation(list(COMMON.STATUS.map(x => x.v)));
  splitCols.forEach(c => sh.getRange(2, c, n, 1).setDataValidation(list(COMMON.SPLIT)));

  // 이 열들에 걸린 '텍스트가 같음' 색상 규칙은 지우고 공통 색상으로 다시 추가
  const targets = (sc ? [sc] : []).concat(splitCols);
  const TEXT_EQ = SpreadsheetApp.BooleanCriteria.TEXT_EQUAL_TO;
  const keep = sh.getConditionalFormatRules().filter(r => {
    const b = r.getBooleanCondition();
    return !(b && b.getCriteriaType() === TEXT_EQ && r.getRanges().some(g => targets.indexOf(g.getColumn()) >= 0));
  });
  const rule = (range, text, c) => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text)
    .setBackground(c.bg).setFontColor(c.fg).setBold(true).setRanges([range]).build();
  const add = [];
  if (sc) COMMON.STATUS.forEach(x => add.push(rule(sh.getRange(2, sc, n, 1), x.v, x)));
  splitCols.forEach(c => add.push(rule(sh.getRange(2, c, n, 1), '신규', COMMON.SPLIT_NEW)));
  sh.setConditionalFormatRules(add.concat(keep));
}

/** 예전 '검토 완료 → 자동 팝업' 트리거가 남아 있으면 삭제 (자동 실행 방식 폐지) */
function removeLegacyTriggers_() {
  try {
    ScriptApp.getProjectTriggers()
      .filter(t => ['onStatusEdit', 'kakaoOnStatusEdit'].indexOf(t.getHandlerFunction()) >= 0)
      .forEach(t => ScriptApp.deleteTrigger(t));
  } catch (e) { console.warn('트리거 정리 실패: ' + e.message); }
}

// ───────────────────────── 공통: 계획 세우기 (Meta·카카오 같이 사용) ─────────────────────────
/**
 * 행별 계획 항목(items)에서 캠페인·세트(광고그룹)를 확정한다. 매체에는 아무것도 만들지 않음(조회만).
 *  - 신규: 행마다 새로 만든다 (이름이 같아도 합치지 않음)
 *  - 기존: 대상 ID → 같은 요청의 '신규' 중 같은 이름 → 매체 계정에서 같은 이름 조회 순서로 찾는다
 *          못 찾거나 같은 이름이 2개 이상이면 진행 불가 (템플릿 원본으로 대신 넣지 않음)
 *  - 신규를 만들 행이 진행 불가면, 거기에 연결된 행도 진행 불가
 * ad: 매체별 조회 함수 묶음 (getCampaign, findCampaigns, getSet, findSets, setLabel, scheduleLabel)
 */
function resolvePlan_(items, ad) {
  const C = {}, S = {}, newC = {}, newS = {};
  const L = ad.setLabel;
  const ok = it => !it.err;
  // 행 자체에 오류가 있어도 템플릿을 읽었으면 연결 관계는 계산한다 → 그 행이 만들 신규에 연결된 행을 '함께 중단'으로 표시하기 위해
  const can = it => !!(it.acc && it.tpl);
  const bad = (it, m) => { if (!it.err) it.err = m; };
  const existC = c => { const key = 'C#' + c.id; C[key] = C[key] || { key, isNew: false, id: c.id, name: c.name }; return key; };
  const existS = (s, cKey) => { const key = 'S#' + s.id; S[key] = S[key] || { key, isNew: false, id: s.id, name: s.name, cKey }; return key; };
  const pick = (list, what, name) => {
    if (list.length === 1) return list[0];
    if (!list.length) throw new Error(`${what} '${name}'을(를) 찾을 수 없습니다. 이름을 확인하거나 ID를 입력하세요.`);
    throw new Error(`${what} '${name}'이(가) ${list.length}개 있습니다 (${list.map(x => x.id).join(', ')}). 대상 ID를 입력하세요.`);
  };
  const ownersOf = keys => keys.map(k => (C[k] || S[k]).owner + '행').join(', ');

  // 1) 신규 캠페인 (이전 실행에서 이미 만들었으면 그 ID로 이어서)
  items.filter(can).forEach(it => {
    const n = it.n;
    if (n.cSplit !== '신규') return;
    const key = n.rC ? 'C#' + n.rC : 'NC#' + it.row;
    C[key] = C[key] || { key, isNew: true, id: n.rC || '', name: n.cName, owner: it.row, src: `${it.tpl.campaignName} · ${it.tpl.campaignId}` };
    it.cKey = key;
    const k = it.acc + '|' + n.cName;
    (newC[k] = newC[k] || []).push(key);
  });

  // 2) 기존 캠페인
  items.filter(can).forEach(it => {
    const n = it.n;
    try {
      if (n.sSplit === '기존' && n.rS) {            // 이전 실행에서 세트가 정해진 행은 그대로 이어서
        const s = ad.getSet(it.acc, n.rS);
        it.cKey = it.cKey || existC(ad.getCampaign(it.acc, s.campaignId));
        it.sKey = existS(s, it.cKey);
        return;
      }
      if (n.cSplit === '신규') return;
      if (n.cId) {
        const c = ad.getCampaign(it.acc, n.cId);
        if (n.cName && n.cName !== c.name) it.warnings.push(`세팅 캠페인명과 실제 이름이 다름 (시트 '${n.cName}' / 실제 '${c.name}') → ID 기준으로 진행`);
        it.cKey = existC(c);
      } else if (n.cName) {
        const nk = newC[it.acc + '|' + n.cName] || [];
        if (nk.length > 1) throw new Error(`이번 요청에 '${n.cName}' 신규 캠페인이 ${nk.length}개라 어느 쪽인지 알 수 없습니다 (${ownersOf(nk)})`);
        it.cKey = nk.length ? nk[0] : existC(pick(ad.findCampaigns(it.acc, n.cName), '캠페인', n.cName));
      } else if (n.sSplit === '기존' && n.sId) {
        it.cKey = existC(ad.getCampaign(it.acc, ad.getSet(it.acc, n.sId).campaignId));
      } else {
        throw new Error('캠페인을 지정하세요: 대상 캠페인 ID 또는 세팅 캠페인명');
      }
    } catch (e) { bad(it, e.message); }
  });

  // 3) 신규 세트
  items.filter(can).forEach(it => {
    const n = it.n;
    if (n.sSplit !== '신규' || !it.cKey) return;
    const key = n.rS ? 'S#' + n.rS : 'NS#' + it.row;
    S[key] = S[key] || { key, isNew: true, id: n.rS || '', name: n.sName, cKey: it.cKey, owner: it.row, src: `${it.tpl.setName} · ${it.tpl.setId}` };
    it.sKey = key;
    const k = it.cKey + '|' + n.sName;
    (newS[k] = newS[k] || []).push(key);
  });

  // 4) 기존 세트
  items.filter(can).forEach(it => {
    const n = it.n;
    if (n.sSplit !== '기존' || it.sKey || !it.cKey) return;
    try {
      const c = C[it.cKey];
      const pendingNew = c.isNew && !c.id;            // 이번에 새로 만들 캠페인 (아직 ID 없음)
      if (n.sId) {
        if (pendingNew) throw new Error(`대상 기존 ${L}(${n.sId})는 이번에 만들 신규 캠페인 '${c.name}'에 들어 있을 수 없습니다.`);
        const s = ad.getSet(it.acc, n.sId);
        if (String(s.campaignId) !== String(c.id)) throw new Error(`${L} ${n.sId}은(는) 캠페인 '${c.name}'(${c.id})에 속하지 않습니다.`);
        if (n.sName && n.sName !== s.name) it.warnings.push(`세팅 ${L}명과 실제 이름이 다름 (시트 '${n.sName}' / 실제 '${s.name}') → ID 기준으로 진행`);
        it.sKey = existS(s, it.cKey);
      } else if (n.sName) {
        const nk = newS[it.cKey + '|' + n.sName] || [];
        if (nk.length > 1) throw new Error(`이번 요청에 '${n.sName}' 신규 ${L}이(가) ${nk.length}개라 어느 쪽인지 알 수 없습니다 (${ownersOf(nk)})`);
        if (nk.length) it.sKey = nk[0];
        else if (pendingNew) throw new Error(`신규 캠페인 '${c.name}'에 '${n.sName}' 신규 ${L}이(가) 없습니다. 같은 이름으로 ${L} 구분 '신규'인 행이 필요합니다.`);
        else it.sKey = existS(pick(ad.findSets(it.acc, c.id, n.sName), L, n.sName), it.cKey);
      } else {
        throw new Error(`${L}을(를) 지정하세요: 대상 기존 ${L} ID 또는 세팅 ${L}명`);
      }
      if (it.hasSchedule) it.warnings.push(`기존 ${L}이라 ${ad.scheduleLabel}은(는) 적용하지 않음`);
    } catch (e) { bad(it, e.message); }
  });

  // 5) 같은 이름 신규가 여러 개 → 만들어지는 행에 경고
  const dupWarn = (index, E, what) => Object.keys(index).forEach(k => {
    if (index[k].length < 2) return;
    index[k].forEach(key => {
      const o = items.find(i => i.row === E[key].owner);
      if (o && ok(o)) o.warnings.push(`같은 이름의 신규 ${what} ${index[k].length}개가 따로 만들어짐 (${ownersOf(index[k])})`);
    });
  });
  dupWarn(newC, C, '캠페인');
  dupWarn(newS, S, L);

  // 6) 신규를 만들 행이 진행 불가 → 연결된 행도 진행 불가 (더 바뀌지 않을 때까지)
  for (let changed = true; changed;) {
    changed = false;
    items.filter(ok).forEach(it => {
      const dead = e => e && e.isNew && !e.id && e.owner !== it.row && !ok(items.find(i => i.row === e.owner));
      const c = C[it.cKey], s = S[it.sKey];
      if (dead(c)) { bad(it, `연결된 신규 캠페인(${c.owner}행)이 진행 불가라 함께 중단`); changed = true; }
      else if (dead(s)) { bad(it, `연결된 신규 ${L}(${s.owner}행)이 진행 불가라 함께 중단`); changed = true; }
    });
  }
  return { items, C, S, setLabel: L, adLabel: ad.adLabel, mediaLabel: ad.media };
}

// ───────────────────────── 공통: 확인창 ─────────────────────────
function showPlanDialog_(plan, ad, execFn) {
  plan.setDetails = {};
  Object.keys(plan.S).forEach(k => {
    const e = plan.S[k];
    if (e.isNew && !e.id) plan.setDetails[k] = ad.setDetail(plan.items.find(i => i.row === e.owner));
  });
  const token = planSave_(plan);
  const html = HtmlService.createHtmlOutput(planHtml_(plan, token, execFn)).setWidth(780).setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, `${plan.mediaLabel} 세팅 요청 요약`);
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const DIALOG_CSS = '<style>' +
  'body{font:13px/1.55 -apple-system,"Malgun Gothic",sans-serif;color:#202124;margin:0}' +
  '.sum{padding:8px 12px;background:#f1f3f4;border-radius:6px;margin-bottom:12px}' +
  '.grp{border:1px solid #dadce0;border-radius:8px;padding:10px 14px;margin-bottom:10px}' +
  '.no{font-weight:700;color:#5f6368}.ln{margin:2px 0}.new{color:#1a73e8;font-weight:700}.old{color:#5f6368;font-weight:700}' +
  '.sub{margin-left:14px;color:#3c4043}.ads{margin-top:6px;font-weight:700}ul{margin:4px 0 0 0;padding-left:20px}' +
  '.sec{margin-top:14px;font-weight:700}.w{color:#b06000}.e{color:#c5221f}.okc{color:#188038}' +
  '.box{border-radius:6px;padding:8px 12px;margin-top:6px}.wb{background:#fef7e0}.eb{background:#fce8e6}' +
  '.btns{position:sticky;bottom:0;background:#fff;padding:12px 0 4px;text-align:right;border-top:1px solid #eee;margin-top:14px}' +
  'button{font-size:13px;padding:7px 16px;margin-left:6px;border-radius:4px;border:1px solid #dadce0;background:#fff;cursor:pointer}' +
  'button.go{background:#1a73e8;color:#fff;border-color:#1a73e8}' +
  '</style>';

function planHtml_(plan, token, execFn) {
  const L = plan.setLabel;
  const live = plan.items.filter(i => !i.err);
  const errs = plan.items.filter(i => i.err);
  const warns = live.filter(i => i.warnings.length);
  const groups = [], gi = {};
  live.forEach(it => {
    const k = it.cKey + '>' + it.sKey;
    if (!gi[k]) { gi[k] = { c: plan.C[it.cKey], s: plan.S[it.sKey], items: [] }; groups.push(gi[k]); }
    gi[k].items.push(it);
  });
  const newC = Object.values(plan.C).filter(e => e.isNew && !e.id && live.some(i => i.cKey === e.key)).length;
  const newS = Object.values(plan.S).filter(e => e.isNew && !e.id && live.some(i => i.sKey === e.key)).length;
  const head = (isNew, made, kind) => isNew ? `<span class="new">${made ? kind + ' (이전 실행에서 만든 신규)' : '신규 ' + kind}</span>` : `<span class="old">기존 ${kind}</span>`;

  let h = DIALOG_CSS + '<div id="root">';
  h += `<div class="sum">진행 <b>${live.length}건</b> (신규 캠페인 ${newC} · 신규 ${L} ${newS} · 신규 ${plan.adLabel} ${live.length})` +
    ` · <span class="w">확인 필요 ${warns.length}</span> · <span class="e">진행 불가 ${errs.length}</span></div>`;
  (plan.notes || []).forEach(n => { h += `<div class="box wb">⚠ ${esc_(n)}</div>`; });
  groups.forEach((g, i) => {
    h += `<div class="grp"><div class="no">#${i + 1}</div>`;
    h += `<div class="ln">${head(g.c.isNew, g.c.id && g.c.isNew, '캠페인')} (${esc_(g.c.name)}${g.c.id ? ' · ' + esc_(g.c.id) : ''})</div>`;
    if (g.c.isNew && !g.c.id) h += `<div class="sub">ㄴ 설정 복사 원본 : ${esc_(g.c.src)}</div>`;
    h += `<div class="ln">${head(g.s.isNew, g.s.id && g.s.isNew, L)} (${esc_(g.s.name)}${g.s.id ? ' · ' + esc_(g.s.id) : ''})</div>`;
    if (g.s.isNew && !g.s.id) {
      ((plan.setDetails || {})[g.s.key] || []).forEach(([k, v]) => { h += `<div class="sub">ㄴ ${esc_(k)} : ${esc_(v)}</div>`; });
      h += `<div class="sub">ㄴ 설정 복사 원본 : ${esc_(g.s.src)}</div>`;
    }
    h += `<div class="ads">신규 ${plan.adLabel} (${g.items.length}건)</div><ul>` +
      g.items.map(it => `<li>${it.row}행 · ${esc_(it.adName)}${it.warnings.length ? ' <span class="w">⚠</span>' : ''}</li>`).join('') + '</ul></div>';
  });
  if (warns.length) {
    h += `<div class="sec w">⚠ 확인 필요 (${warns.length}건) — 진행은 됩니다</div><div class="box wb">` +
      warns.map(it => it.warnings.map(w => `${it.row}행: ${esc_(w)}`).join('<br>')).join('<br>') + '</div>';
  }
  if (errs.length) {
    h += `<div class="sec e">✖ 진행 불가 (${errs.length}건) — 세팅하지 않고 '세팅 실패'로 표시합니다</div><div class="box eb">` +
      errs.map(it => `${it.row}행: ${esc_(friendlyError_(it.err))}`).join('<br>') + '</div>';
  }
  h += '<div class="btns" id="btns"><button onclick="google.script.host.close()">취소</button>' +
    (live.length || errs.length ? `<button class="go" onclick="go()">${live.length ? '진행 (' + live.length + '건)' : '실패 표시만 하기'}</button>` : '') + '</div></div>';
  h += '<script>function go(){document.getElementById("btns").innerHTML="<b>세팅 중입니다… 끝날 때까지 이 창을 닫지 마세요.</b>";' +
    'google.script.run.withSuccessHandler(function(x){document.getElementById("root").innerHTML=x;})' +
    '.withFailureHandler(function(e){document.getElementById("btns").innerHTML="<span class=e>실행 중 오류: "+(e&&e.message||e)+"</span> <button onclick=google.script.host.close()>닫기</button>";})' +
    `.${execFn}(${JSON.stringify(token)});}</script>`;
  return h;
}

/** 확인창 [진행] → 시트가 그대로인지 확인하고 계획대로 실행 → 결과 HTML 반환 */
function executeFromDialog_(token, makeContext) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return resultHtml_('다른 세팅이 진행 중입니다. 잠시 후 메뉴에서 다시 실행하세요.');
  try {
    const plan = planLoad_(token);
    if (!plan) return resultHtml_('확인창이 만료됐거나 이미 실행됐습니다. 메뉴에서 다시 실행해 요약을 확인하세요.');
    const ctx = makeContext();
    if (sheetFingerprint_(ctx.sheet, ctx.pendingRows()) !== plan.fp) {
      return resultHtml_('확인창을 띄운 뒤 시트가 바뀌었습니다. 아무것도 만들지 않았습니다.\n메뉴에서 다시 실행해 바뀐 요약을 확인하세요.');
    }
    return resultHtml_(null, runPlan_(plan, ctx));
  } finally { lock.releaseLock(); }
}

/** 계획대로 실행: 신규 캠페인 → 신규 세트 → 광고 순서 (행 순서와 무관) */
function runPlan_(plan, ctx) {
  const started = Date.now();
  const out = { ok: 0, fail: 0, deferred: 0, lines: [] };
  const L = plan.setLabel;
  const owner = row => plan.items.find(i => i.row === row);
  const live = plan.items.filter(i => !i.err).sort((a, b) => a.row - b.row);
  const deps = key => live.filter(i => i.cKey === key || i.sKey === key);
  const done = (it, result, ids, msg) => { out.lines.push({ row: it.row, name: it.adName, result, msg }); logRun_(ctx.media, plan, it, result, ids, msg); };
  const failRow = (it, m) => { ctx.write(it.row, { status: CONFIG.STATUS_FAIL, msg: '오류: ' + m }); out.fail++; done(it, '실패', '', m); };

  plan.items.filter(i => i.err).forEach(it => failRow(it, friendlyError_(it.err)));

  const failed = {};
  Object.keys(plan.C).forEach(k => {
    const e = plan.C[k];
    if (!e.isNew || e.id || !deps(k).length) return;
    try {
      ctx.createCampaign(e, owner(e.owner), id => { e.id = id; deps(k).forEach(it => ctx.write(it.row, { campaignId: id })); });
    } catch (x) { failed[k] = '신규 캠페인 생성 실패: ' + friendlyError_(x.message); }
  });
  Object.keys(plan.S).forEach(k => {
    const e = plan.S[k];
    if (!e.isNew || e.id || !deps(k).length) return;
    if (failed[e.cKey]) { failed[k] = failed[e.cKey]; return; }
    try {
      ctx.createSet(e, plan.C[e.cKey].id, owner(e.owner), id => { e.id = id; deps(k).forEach(it => ctx.write(it.row, { setId: id })); });
    } catch (x) { failed[k] = `신규 ${L} 생성 실패: ` + friendlyError_(x.message); }
  });

  live.forEach(it => {
    if (Date.now() - started > CONFIG.RUN_TIME_BUDGET_MS) { out.deferred++; out.lines.push({ row: it.row, name: it.adName, result: '다음 실행으로', msg: '시간 제한(5분)' }); return; }
    const f = failed[it.cKey] || failed[it.sKey];
    if (f) return failRow(it, f);
    try {
      const r = ctx.createAd(it, plan.S[it.sKey].id, plan.C[it.cKey].id);
      const notes = r.altered || [];
      const msg = (notes.length ? '⚠ ' + notes.join(' · ') + ' | ' : '') + '완료' +
        (it.warnings.length ? ' (확인: ' + it.warnings.join(' / ') + ')' : '');
      ctx.write(it.row, Object.assign({}, r, { status: CONFIG.STATUS_DONE, msg, flag: notes.length > 0 }));
      out.ok++;
      done(it, notes.length ? '완료(확인 필요)' : '완료', r.ids, msg);
    } catch (x) { failRow(it, friendlyError_(x.message)); }
    SpreadsheetApp.flush();
  });
  return out;
}

function resultHtml_(errMsg, out) {
  let h = DIALOG_CSS;
  if (errMsg) {
    h += `<div class="box eb">${esc_(errMsg).replace(/\n/g, '<br>')}</div>`;
  } else {
    h += `<div class="sum"><span class="okc">완료 ${out.ok}</span> · <span class="e">실패 ${out.fail}</span>` +
      (out.deferred ? ` · <span class="w">시간 제한으로 남은 ${out.deferred}건 → 메뉴에서 한 번 더 실행하세요</span>` : '') + '</div><ul>' +
      out.lines.map(l => `<li>${l.row}행 · ${esc_(l.name)} — <b class="${/완료/.test(l.result) ? 'okc' : /실패/.test(l.result) ? 'e' : 'w'}">${esc_(l.result)}</b>` +
        (/완료$/.test(l.result) ? '' : `<br><span class="sub">${esc_(l.msg)}</span>`) + '</li>').join('') +
      '</ul><div class="sub" style="margin-top:8px">결과는 시트와 \'세팅_로그\' 시트에 기록했습니다. 새로 만든 캠페인·세트·광고는 일시 중지(OFF) 상태입니다.</div>';
  }
  return h + '<div class="btns"><button class="go" onclick="google.script.host.close()">닫기</button></div>';
}

// ───────────────────────── 공통: 계획 보관 · 시트 변경 감지 ─────────────────────────
const PLAN_TTL_SEC = 1800;   // 확인창을 띄운 뒤 30분 안에 진행해야 함
const PLAN_CHUNK = 25000;    // 캐시 값 1개 100KB 제한 (한글 3바이트 기준 여유)

function planSave_(plan) {
  const token = Utilities.getUuid();
  const json = JSON.stringify(plan);
  const n = Math.ceil(json.length / PLAN_CHUNK);
  const obj = {};
  obj[token + ':n'] = String(n);
  for (let i = 0; i < n; i++) obj[token + ':' + i] = json.slice(i * PLAN_CHUNK, (i + 1) * PLAN_CHUNK);
  CacheService.getUserCache().putAll(obj, PLAN_TTL_SEC);
  return token;
}

function planLoad_(token) {
  const cache = CacheService.getUserCache();
  const n = Number(cache.get(token + ':n') || 0);
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(token + ':' + i);
  const got = cache.getAll(keys);
  if (keys.some(k => got[k] == null)) return null;
  cache.removeAll(keys.concat([token + ':n']));     // 같은 확인창으로 두 번 실행되지 않게
  return JSON.parse(keys.map(k => got[k]).join(''));
}

/** 헤더 + 세팅 대기 행 내용의 지문. 확인창을 띄운 뒤 시트가 바뀌면 값이 달라짐 */
function sheetFingerprint_(sheet, rowNums) {
  const data = sheet.getDataRange().getDisplayValues();
  const parts = [data[0].join('\u0001')];
  rowNums.forEach(r => parts.push(r + ':' + (data[r - 1] || []).join('\u0001')));
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, parts.join('\u0002'), Utilities.Charset.UTF_8));
}

// ───────────────────────── 공통: 실행 기록 (세팅_로그 시트) ─────────────────────────
const LOG_SHEET = '세팅_로그';
const LOG_HEAD = ['일시', '매체', '실행자', '행', '템플릿', '캠페인', '광고 세트 / 광고그룹', '광고 / 소재명', '결과', '생성 ID', '메시지'];

function logRun_(media, plan, it, result, ids, msg) {
  try {
    const ss = SpreadsheetApp.getActive();
    let sh = ss.getSheetByName(LOG_SHEET);
    if (!sh) {
      sh = ss.insertSheet(LOG_SHEET);
      sh.getRange(1, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]).setFontWeight('bold');
      sh.setFrozenRows(1);
      sh.getRange('J:J').setNumberFormat('@');
    }
    const c = plan.C[it.cKey] || {}, s = plan.S[it.sKey] || {};
    const label = e => e.name ? `${e.isNew ? '[신규] ' : ''}${e.name}${e.id ? ' (' + e.id + ')' : ''}` : '';
    const safe = v => { const t = String(v == null ? '' : v); return /^[=+\-@]/.test(t) ? "'" + t : t; };
    sh.appendRow([
      Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd HH:mm:ss'), media, runner_(), it.row, it.template,
      label(c), label(s), it.adName, result, ids || '', msg
    ].map(safe));
  } catch (e) { console.warn('실행 기록 실패: ' + e.message); }
}

let RUNNER_EMAIL_;
/** 실행자 이메일: 개인 Gmail 계정은 Session 이 빈 값을 주는 경우가 있어 Google 계정 정보 API로 한 번 더 확인 (권한 userinfo.email 사용) */
function runner_() {
  if (RUNNER_EMAIL_ !== undefined) return RUNNER_EMAIL_;
  let email = '';
  try { email = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || ''; } catch (e) { /* 다음 방법 */ }
  if (!email) {
    try {
      const r = UrlFetchApp.fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
      });
      if (r.getResponseCode() === 200) email = JSON.parse(r.getContentText()).email || '';
    } catch (e) { /* 이메일 없이 기록 */ }
  }
  return (RUNNER_EMAIL_ = email);
}

// ───────────────────────── 공통: 오류 메시지 → 고칠 방법 ─────────────────────────
const ERROR_HINTS = [
  [/75002|업로드 가능한 이미지 사이즈/, '이미지 규격이 카카오 기준과 다릅니다. 네이티브는 2:1(1200×600 이상)·1:1(500×500 이상)·9:16(720×1280 이상)·4:5(800×1000 이상), 500KB 이하'],
  [/\[Kakao 401[\/\]]/, '카카오 토큰이 만료됐거나 잘못됐습니다. 카카오 메뉴 [인증 1) → 2)]로 다시 인증하세요'],
  [/\[Kakao 403[\/\]]/, '이 카카오 광고계정에 대한 권한이 없습니다. 비즈니스 인증한 카카오 계정의 광고계정 권한을 확인하세요'],
  [/\[Kakao 429[\/\]]/, '카카오 API 요청 제한에 걸렸습니다. 1~2분 뒤 다시 실행하세요'],
  [/\[Meta 190[\/\]]/, 'Meta 토큰이 만료됐거나 잘못됐습니다. Meta 메뉴 [토큰 설정]으로 다시 넣으세요'],
  [/\[Meta (10|200|294)[\/\]]/, 'Meta 토큰에 이 광고 계정 권한이 없습니다. 시스템 사용자에게 광고 계정 권한을 주세요'],
  [/\[Meta (4|17|32|613)[\/\]]|80004/, 'Meta 요청 한도에 걸렸습니다. 몇 분 뒤 다시 실행하세요'],
  [/1885183|development mode|개발 모드/i, 'Meta 앱이 개발 모드입니다. Meta for Developers에서 앱을 라이브(게시)로 바꾸세요'],
  [/1634005|개체가 누락/, '원본 광고의 추적 설정(웹사이트 이벤트 등)을 복사하지 못했습니다. 원본 광고의 추적 설정을 확인하세요']
];

function friendlyError_(msg) {
  msg = String(msg || '');
  for (let i = 0; i < ERROR_HINTS.length; i++) {
    const hint = ERROR_HINTS[i][1];
    if (ERROR_HINTS[i][0].test(msg) && msg.indexOf(hint) < 0) return `${hint} (원문: ${msg})`;
  }
  return msg;
}

// ───────────────────────── 공통: 작은 도구 ─────────────────────────
/** 같은 실행 안에서 같은 조회를 반복하지 않도록 결과(오류 포함)를 기억 */
function memo_() {
  const store = {};
  return (k, f) => {
    if (!(k in store)) { try { store[k] = { v: f() }; } catch (e) { store[k] = { e }; } }
    if (store[k].e) throw store[k].e;
    return store[k].v;
  };
}

/** 이미지 파일의 종류·가로·세로·용량 (PNG/JPEG 머리 부분만 읽음) */
function imgInfo_(blob) {
  const b = blob.getBytes(), u = i => b[i] & 0xFF;
  if (u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4E && u(3) === 0x47) {
    const u32 = o => ((u(o) << 24) | (u(o + 1) << 16) | (u(o + 2) << 8) | u(o + 3)) >>> 0;
    return { type: 'PNG', w: u32(16), h: u32(20), bytes: b.length };
  }
  if (u(0) === 0xFF && u(1) === 0xD8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (u(i) !== 0xFF) { i++; continue; }
      const m = u(i + 1);
      if (m === 0xFF) { i++; continue; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        return { type: 'JPEG', h: (u(i + 5) << 8) | u(i + 6), w: (u(i + 7) << 8) | u(i + 8), bytes: b.length };
      }
      i += 2 + ((u(i + 2) << 8) | u(i + 3));
    }
    return { type: 'JPEG', w: 0, h: 0, bytes: b.length };
  }
  return { type: 'OTHER', w: 0, h: 0, bytes: b.length };
}

function ratioIs_(w, h, r) { return w > 0 && h > 0 && Math.abs(w / h - r) / r <= 0.01; }

function fmtWon_(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }

/** 큰 파일(영상)은 내려받지 않고 드라이브에 있는지만 확인 */
function driveCheck_(url) {
  const m = String(url).match(/[?&]id=([\w-]+)/) || String(url).match(/\/d\/([\w-]+)/);
  if (!m) return;
  try { DriveApp.getFileById(m[1]).getName(); }
  catch (e) { throw new Error('드라이브 파일 접근 불가 (' + m[1] + '): 실행 계정에 공유됐는지 확인'); }
}
