/**
 * 카카오모먼트 디스플레이 광고 세팅 자동화 (Kakao_Works / Kakao_Templates 시트 → 카카오모먼트 오픈API)
 *
 * 같은 Apps Script 프로젝트의 Meta 스크립트와 함께 동작합니다 (이름 충돌을 피하려고 모든 이름에 K/kakao 접두사 사용).
 * 드라이브 파일 읽기는 Meta 스크립트의 driveBlob_() 를 같이 씁니다.
 *
 * 동작 요약
 *  - Kakao_Works 에서 요청 상태 = '검토 완료' 이고 '결과 소재 ID'가 빈 행만 처리
 *  - 메뉴 [세팅 실행] → 요약 확인창 → [진행]. 계획 세우기·확인창·실행 기록은 Meta 스크립트의 공통 함수 사용
 *  - 캠페인 구분 (기존/신규)
 *      기존: 대상 캠페인 ID → 비어 있으면 템플릿 원본 광고그룹이 속한 캠페인
 *      신규: 템플릿 원본 캠페인 설정(유형·목표·전환 추적·일예산)을 복사해 새 캠페인 생성 → 세팅 캠페인명 반영 (광고그룹 구분도 신규여야 함)
 *  - 광고그룹 구분 (기존/신규)
 *      기존: 대상 기존 광고그룹 ID → 비어 있으면 템플릿의 원본 광고그룹
 *      신규: 템플릿 원본 광고그룹 설정(타겟·게재지면·입찰 등)을 그대로 복사해 새 광고그룹 생성 → 이름·일정·일예산 반영
 *    기존은 대상 ID → 같은 요청의 신규 중 같은 이름 → 계정에서 같은 이름 순서로 찾음 (못 찾으면 진행 불가)
 *    신규는 행마다 따로 만든다 (이름이 같아도 합치지 않음). 기존 광고그룹의 일정·일예산은 바꾸지 않음
 *  - 세팅은 메뉴 [검토 완료 건 세팅 실행]으로만 한다 (요청 상태를 바꿔도 자동 실행되지 않음)
 *  - 요청 상태·구분 드롭다운과 색상은 Meta 스크립트의 COMMON 값으로 두 시트가 똑같이 맞춰짐
 *  - 소재: 비즈보드(IMAGE_BANNER) / 이미지 네이티브(IMAGE_NATIVE) / 동영상 네이티브(VIDEO_NATIVE)
 *      빈 칸(프로필명·프로필 이미지·행동유도버튼 등)은 템플릿의 원본 소재 값으로 채움
 *  - 새 캠페인·광고그룹·소재는 OFF 로 전환 (검수 통과 후 직접 ON)
 *
 * 최초 설정: [카카오 세팅] > [시트 만들기] → [카카오 앱 정보 설정] → [인증 1) 동의 링크 열기] → [인증 2) 코드 입력] → [연결 테스트]
 */

const KCONFIG = {
  BASE: 'https://apis.moment.kakao.com/openapi/v4',
  WORKS: 'Kakao_Works',
  TEMPLATES: 'Kakao_Templates',
  TZ: 'Asia/Seoul',
  READY: '검토 완료',                // Meta 와 같은 값 (드롭다운·색상은 Meta 스크립트 COMMON.STATUS)
  DONE: '세팅 완료',
  FAIL: '세팅 실패',
  NEW_CONFIG: 'OFF',                 // 새 광고그룹·소재 상태
  SCOPES: 'moment_management',       // 광고계정 운영 (광고그룹·소재 생성/조회). moment_create(광고계정 생성)은 불필요 + KOE233 원인
  RUN_TIME_BUDGET_MS: 5 * 60 * 1000,
  FORMAT_LIST: ['비즈보드', '이미지 네이티브', '동영상 네이티브'],
  BUTTONS: { '바로가기': 'LINK', '알아보기': 'MORE', '예약하기': 'RESERVATION', '구매하기': 'PURCHASE', '신청하기': 'REQUEST', '문의하기': 'INQUIRE', '설치하기': 'INSTALL', '실행하기': 'RUN', '다운로드': 'DOWNLOAD' }
};
const KFORMAT = { '비즈보드': 'IMAGE_BANNER', '이미지 네이티브': 'IMAGE_NATIVE', '동영상 네이티브': 'VIDEO_NATIVE' };

// Kakao_Works 헤더 (Meta Works 와 같은 순서: 광고 세트 → 광고그룹, 광고 → 소재)
// 프로필 이미지·프로필명·행동유도버튼은 시트에 없음 → 항상 템플릿 원본 소재 값 사용
const KH = {
  status: '요청 상태',
  template: '템플릿',
  campaignSplit: '캠페인 구분',
  groupSplit: '광고그룹 구분',
  campaignName: '세팅 캠페인명',          // 신규 캠페인일 때 새 캠페인 이름 (기존이면 참고용)
  adGroupName: '세팅 광고그룹명',          // 신규 광고그룹일 때 새 그룹 이름 (행마다 새로 만듦)
  name: '새 소재명',
  url: '새 랜딩 URL',
  campaignId: '대상 캠페인 ID',
  adGroupId: '대상 기존 광고그룹 ID',
  begin: '광고그룹 시작일',
  end: '광고그룹 종료일',
  budget: '광고그룹 일예산(원)',
  title: '새 타이틀 (25자)',
  description: '새 홍보문구 (45자)',
  altText: '새 소재 설명 (30자)',
  format: '새 소재 유형',
  image: '홍보 이미지 URL (비즈보드 960×300 PNG / 네이티브)',
  video: '동영상 URL',
  rCampaign: '결과 캠페인 ID',
  rAdGroup: '결과 광고그룹 ID',
  rCreative: '결과 소재 ID',
  rTime: '처리 일시',
  rMsg: '처리 메시지'
};
const K_RESULT = [KH.rCampaign, KH.rAdGroup, KH.rCreative, KH.rTime, KH.rMsg];

// Kakao_Templates 헤더 (A~E: 템플릿, G~J: 드롭다운 목록)
const KT = ['템플릿명', '광고계정 ID', '원본 광고그룹 ID', '원본 소재명', '원본 소재 ID', '메모'];
const KT_LISTS = ['소재 유형', '행동유도버튼'];   // H열부터 (G열은 비움)

// ───────────────────────── 메뉴 (Meta 스크립트의 onOpen 에서 호출) ─────────────────────────
function kakaoMenu_() {
  SpreadsheetApp.getUi().createMenu('카카오 세팅')
    .addItem('세팅 실행 (요약 확인 후 진행)', 'kakaoPreview')
    .addSeparator()
    .addItem('시트 만들기 (Kakao_Works / Kakao_Templates)', 'kakaoCreateSheets')
    .addItem('카카오 앱 정보 설정', 'kakaoSetApp')
    .addItem('인증 1) 동의 링크 열기', 'kakaoAuthLink')
    .addItem('인증 2) 코드 입력', 'kakaoAuthCode')
    .addItem('연결 테스트', 'kakaoTest')
    .addToUi();
}

// ───────────────────────── 인증 ─────────────────────────
function kakaoSetApp() {
  const ui = SpreadsheetApp.getUi();
  const p = PropertiesService.getScriptProperties();
  const ask = (title, msg, key) => {
    const r = ui.prompt(title, msg + (p.getProperty(key) ? '\n(비워 두면 기존 값 유지)' : ''), ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) throw new Error('취소');
    const v = r.getResponseText().trim();
    if (v) p.setProperty(key, v);
  };
  try {
    ask('REST API 키', '카카오디벨로퍼스 > 내 애플리케이션 > 앱 키 > REST API 키', 'KAKAO_REST_KEY');
    ask('Client Secret', '[보안] 메뉴의 Client Secret 코드 (사용 안 함이면 비워 두세요)', 'KAKAO_CLIENT_SECRET');
    ask('비즈니스 인증 Redirect URI', '앱 설정에 등록한 비즈니스 인증 Redirect URI와 똑같이 (예: https://localhost)', 'KAKAO_REDIRECT_URI');
    ui.alert('저장했습니다. 다음: [인증 1) 동의 링크 열기]');
  } catch (e) { /* 취소 */ }
}

function kakaoAuthLink() {
  const p = PropertiesService.getScriptProperties();
  const key = p.getProperty('KAKAO_REST_KEY'), redirect = p.getProperty('KAKAO_REDIRECT_URI');
  if (!key || !redirect) return SpreadsheetApp.getUi().alert('먼저 [카카오 앱 정보 설정]을 하세요.');
  const url = 'https://kauth.kakao.com/oauth/business/authorize?client_id=' + encodeURIComponent(key) +
    '&redirect_uri=' + encodeURIComponent(redirect) + '&response_type=code&scope=' + encodeURIComponent(KCONFIG.SCOPES);
  const html = HtmlService.createHtmlOutput(
    '<div style="font:14px sans-serif;line-height:1.6">' +
    '<p>1. 아래 링크를 열어 카카오 계정으로 동의하세요.</p>' +
    '<p><a href="' + url + '" target="_blank">카카오 비즈니스 인증 열기</a></p>' +
    '<p>2. 동의 후 이동한 페이지 주소창의 전체 주소(<code>?code=...</code> 포함)를 복사해<br>[인증 2) 코드 입력]에 붙여넣으세요.<br>페이지가 열리지 않아도 주소창만 복사하면 됩니다.</p></div>'
  ).setWidth(460).setHeight(220);
  SpreadsheetApp.getUi().showModalDialog(html, '카카오 비즈니스 인증');
}

function kakaoAuthCode() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('카카오 인증 코드', '동의 후 이동한 주소 전체 또는 code 값을 붙여넣으세요.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const txt = r.getResponseText().trim();
  const m = txt.match(/[?&]code=([^&#]+)/);
  const code = m ? decodeURIComponent(m[1]) : txt;
  const p = PropertiesService.getScriptProperties();
  const payload = {
    grant_type: 'authorization_code',
    client_id: p.getProperty('KAKAO_REST_KEY'),
    redirect_uri: p.getProperty('KAKAO_REDIRECT_URI'),
    code: code
  };
  if (p.getProperty('KAKAO_CLIENT_SECRET')) payload.client_secret = p.getProperty('KAKAO_CLIENT_SECRET');
  const res = UrlFetchApp.fetch('https://kauth.kakao.com/oauth/business/token', { method: 'post', payload, muteHttpExceptions: true });
  let json = {};
  try { json = JSON.parse(res.getContentText()); } catch (e) { /* */ }
  if (!json.access_token) return ui.alert('토큰 발급 실패: ' + res.getContentText().slice(0, 300));
  kSaveToken_(json);
  ui.alert('비즈니스 토큰을 저장했습니다. [연결 테스트]로 확인하세요.\n권한: ' + (json.scope || '') +
    (json.expires_in ? '\n만료: ' + Utilities.formatDate(new Date(Date.now() + json.expires_in * 1000), KCONFIG.TZ, 'yyyy-MM-dd HH:mm') : ''));
}

function kakaoTest() {
  const ui = SpreadsheetApp.getUi();
  try {
    const t = kakaoTemplates_();
    const ids = [...new Set(Object.values(t).map(x => x.accountId).filter(Boolean))];
    if (!ids.length) return ui.alert('Kakao_Templates 에 광고계정 ID가 없습니다.');
    const lines = ids.map(id => {
      try { const a = kApi('GET', '/adAccounts/' + id, id); return `✅ ${id} ${a.name || ''}`; }
      catch (e) { return `❌ ${id} ${e.message}`; }
    });
    const exp = Number(PropertiesService.getScriptProperties().getProperty('KAKAO_TOKEN_EXP') || 0);
    lines.push('', exp ? '토큰 만료: ' + Utilities.formatDate(new Date(exp), KCONFIG.TZ, 'yyyy-MM-dd HH:mm') : '토큰 만료 시각: 알 수 없음 (다음 인증부터 기록)');
    ui.alert(lines.join('\n'));
  } catch (e) { ui.alert('연결 실패: ' + friendlyError_(e.message)); }
}

// ───────────────────────── API ─────────────────────────
/** body 가 있으면 JSON, files 가 있으면 multipart(form) 로 전송 */
function kApi(method, path, adAccountId, body, form) {
  const token = PropertiesService.getScriptProperties().getProperty('KAKAO_TOKEN');
  if (!token) throw new Error('카카오 토큰이 없습니다. [인증 1) → 2)]를 먼저 하세요.');
  const opt = { method: method.toLowerCase(), muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token, adAccountId: String(adAccountId) } };
  if (form) opt.payload = form;                          // multipart (Blob 포함 시 자동)
  else if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch(KCONFIG.BASE + path, opt);
  const code = res.getResponseCode();
  const text = res.getContentText();
  let json = null;
  try { json = text ? JSON.parse(text) : {}; } catch (e) { /* */ }
  if (code >= 400) {
    const ex = (json && json.extras) || {};
    throw new Error(`[Kakao ${code}${json && json.code ? '/' + json.code : ''}${ex.detailCode ? '/' + ex.detailCode : ''}] ${ex.detailMsg || (json && json.msg) || text.slice(0, 200)}`);
  }
  return json || {};
}

// ───────────────────────── 메인 ─────────────────────────
// 예전 메뉴 이름으로 눌러도 새 흐름(요약 확인 → 진행)으로 연결
function kakaoRun() { kakaoPreview(); }
function kakaoValidateOnly() { kakaoPreview(); }

/** 메뉴 [세팅 실행]: 카카오에는 아무것도 만들지 않고 계획만 세워 확인창으로 보여준다 */
function kakaoPreview() {
  const ui = SpreadsheetApp.getUi();
  removeLegacyTriggers_();
  applyAllCommonFormats_();
  const sh = SpreadsheetApp.getActive().getSheetByName(KCONFIG.WORKS);
  if (!sh) return ui.alert('Kakao_Works 시트가 없습니다. [시트 만들기]를 먼저 하세요.');
  const tok = kTokenCheck_();
  if (tok.err) return ui.alert(tok.err);
  const col = kCols_(sh);
  const templates = kakaoTemplates_();
  const pending = kPending_(sh, col);
  if (!pending.length) return ui.alert('세팅할 행이 없습니다.\n\n요청 상태가 \'검토 완료\'이고 [결과 소재 ID]가 빈 행만 세팅합니다.');
  const ad = kAdapter_();
  const plan = resolvePlan_(pending.map(p => kItem_(p, templates, ad)), ad);
  plan.media = 'kakao';
  plan.notes = tok.warn ? [tok.warn] : [];
  plan.fp = sheetFingerprint_(sh, pending.map(p => p.rowNum));
  showPlanDialog_(plan, ad, 'kakaoExecutePlan');
}

/** 확인창의 [진행] 버튼이 호출 */
function kakaoExecutePlan(token) { return executeFromDialog_(token, kakaoContext_); }

/** 세팅 대기 행: 요청 상태 '검토 완료' + 결과 소재 ID 비어 있음 */
function kPending_(sh, col) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const rng = sh.getRange(2, 1, last - 1, sh.getLastColumn());
  const vals = rng.getValues(), disp = rng.getDisplayValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    const row = kRow_(vals[i], disp[i], col);
    if (row.status === KCONFIG.READY && !row.rCreative) out.push({ rowNum: i + 2, row });
  }
  return out;
}

function kItem_(p, templates, ad) {
  const row = p.row;
  const it = { row: p.rowNum, template: row.template, adName: row.name || row.title, warnings: [] };
  it.n = {
    cSplit: row.campaignSplit, sSplit: row.groupSplit, cName: row.campaignName, sName: row.adGroupName,
    cId: row.campaignId, sId: row.adGroupId, rC: row.rCampaign, rS: row.rAdGroup
  };
  it.hasSchedule = !!(row.begin || row.end || kNum_(row.budget));
  try {
    const t = templates[row.template];
    if (!t) throw new Error(`Kakao_Templates 에 '${row.template}' 템플릿이 없습니다.`);
    it.acc = t.accountId;
    it.tpl = ad.tpl(row.template, t);       // 템플릿 원본 광고그룹 점검
  } catch (e) { it.err = e.message; return it; }
  try {
    it.plan = kPlan_(row, templates);
    if (it.plan.format !== 'IMAGE_BANNER') ad.checkProfile(row.template, templates[row.template]);   // 템플릿 프로필 이미지 받아지는지
  } catch (e) { it.err = e.message; }
  return it;
}

/** 실행 단계에서 쓰는 카카오 전용 동작 */
function kakaoContext_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(KCONFIG.WORKS);
  const col = kCols_(sheet);
  const templates = kakaoTemplates_();
  const ad = kAdapter_();
  const rows = {};
  kPending_(sheet, col).forEach(p => { rows[p.rowNum] = p.row; });
  let lastGroupAt = 0;
  return {
    media: '카카오', setLabel: '광고그룹', sheet,
    pendingRows: () => kPending_(sheet, col).map(p => p.rowNum),
    write: (rowNum, r) => kWrite_(sheet, rowNum, col, {
      campaignId: r.campaignId, adGroupId: r.setId, creativeId: r.creativeId, status: r.status, msg: r.msg, flag: r.flag
    }),
    /** 신규 캠페인: 템플릿 원본 캠페인 설정(유형·목표·목표 대상·일예산) 복사 → OFF */
    createCampaign: (e, o, saveId) => {
      const src = kApi('GET', '/campaigns/' + o.tpl.campaignId, o.acc);
      const created = kApi('POST', '/campaigns', o.acc, kCampaignBody_(src, { campaignName: e.name }));
      const id = String(created.id || '');
      if (!id) throw new Error('캠페인 생성 응답에 ID가 없습니다: ' + JSON.stringify(created).slice(0, 200));
      saveId(id);
      Utilities.sleep(1100);
      kOff_('/campaigns/onOff', id, o.acc, o.plan);
      return id;
    },
    /** 신규 광고그룹: 템플릿 원본 광고그룹 설정 복사 → 이름·일정·일예산(행을 만든 신규 행 기준) → OFF */
    createSet: (e, campaignId, o, saveId) => {
      const wait = 5200 - (Date.now() - lastGroupAt);          // 광고그룹 생성은 5초에 1번
      if (wait > 0) Utilities.sleep(wait);
      const src = kApi('GET', '/adGroups/' + o.tpl.setId, o.acc);
      const body = kAdGroupBody_(src, rows[o.row], o.plan, campaignId);
      body.name = e.name;
      const created = kApi('POST', '/adGroups', o.acc, body);
      lastGroupAt = Date.now();
      const id = String(created.id || '');
      if (!id) throw new Error('광고그룹 생성 응답에 ID가 없습니다: ' + JSON.stringify(created).slice(0, 200));
      saveId(id);
      Utilities.sleep(1100);
      kOff_('/adGroups/onOff', id, o.acc, o.plan);
      return id;
    },
    createAd: (it, setId, campaignId) => {
      const base = ad.base(it.template, templates[it.template]);
      const r = kCreateCreative_(it.plan, rows[it.row], setId, base, creativeId => kWrite_(sheet, it.row, col, { adGroupId: setId, creativeId }));
      return { campaignId, setId, creativeId: r.creativeId, ids: r.creativeId, altered: r.altered };
    }
  };
}

// ───────────────────────── 검증·계획 ─────────────────────────
function kPlan_(row, templates) {
  const tpl = templates[row.template];
  if (!tpl) throw new Error(`Kakao_Templates 에 '${row.template}' 템플릿이 없습니다.`);
  if (!/^\d+$/.test(tpl.accountId)) throw new Error('템플릿의 광고계정 ID가 비었거나 숫자가 아닙니다.');
  if (!/^\d+$/.test(tpl.adGroupId)) throw new Error('템플릿의 원본 광고그룹 ID가 비었거나 숫자가 아닙니다 (Kakao_Templates).');
  const newCampaign = splitValue_(row.campaignSplit, KH.campaignSplit);
  const newGroup = splitValue_(row.groupSplit, KH.groupSplit);
  if (newCampaign && !newGroup) throw new Error('신규 캠페인에는 기존 광고그룹을 넣을 수 없습니다. 광고그룹 구분을 신규로 하세요.');
  if (newCampaign && !row.campaignName) throw new Error('신규 캠페인은 세팅 캠페인명이 필요합니다.');
  if (newCampaign && row.campaignName.length > 150) throw new Error('신규 캠페인명은 150자 이내');
  if (newCampaign && row.campaignId) throw new Error('캠페인 구분이 신규인데 대상 캠페인 ID가 입력돼 있습니다. 둘 중 하나만 쓰세요.');
  const format = KFORMAT[row.format];
  if (!format) throw new Error(`소재 유형 값 오류: '${row.format}'`);
  if (!row.url || !/^https?:\/\//.test(row.url)) throw new Error('랜딩 URL이 비었거나 http(s):// 로 시작하지 않습니다.');

  // 광고그룹 일정·일예산은 신규 광고그룹에만 적용 (기존 그룹은 건드리지 않음)
  let begin = '', end = '', budget = 0;
  if (newGroup) {
    if (!row.adGroupName) throw new Error('신규 광고그룹은 세팅 광고그룹명이 필요합니다.');
    if (row.adGroupName.length > 50) throw new Error('신규 광고그룹명은 50자 이내');
    begin = kDate_(row.begin, KH.begin);
    end = kDate_(row.end, KH.end);
    if (begin && end && end < begin) throw new Error('광고그룹 종료일이 시작일보다 빠릅니다.');
    budget = kNum_(row.budget);
    if (budget && (budget < 10000 || budget % 10)) throw new Error('일예산은 10,000원 이상, 10원 단위여야 합니다.');
  }

  const len = (v, n, label) => { if (v && v.length > n) throw new Error(`${label}은(는) ${n}자 이내 (현재 ${v.length}자)`); };
  len(row.name, 50, '소재명'); len(row.altText, 30, '소재 설명');
  if (format !== 'IMAGE_BANNER') { len(row.title, 25, '타이틀'); len(row.description, 45, '홍보문구'); }

  // 파일 접근·규격 미리 확인
  if (format === 'VIDEO_NATIVE') {
    if (!row.video) throw new Error('동영상 네이티브는 동영상 URL이 필요합니다.');
    driveCheck_(row.video);
  } else {
    if (!row.image) throw new Error('홍보 이미지 URL이 비어 있습니다.');
    kCheckImage_(driveBlob_(row.image), format);
  }

  return {
    accountId: tpl.accountId, tplAdGroupId: tpl.adGroupId, tplCreativeId: tpl.creativeId,
    newCampaign, newGroup, format, begin, end, budget,
    describe: `${newCampaign ? '신규 캠페인 · ' : ''}${newGroup ? '신규 광고그룹' : '기존 광고그룹'} · ${row.format}`
  };
}

/** 카카오 이미지 규격 (실제 픽셀·비율·용량 확인) */
const K_NATIVE_RATIOS = [
  { label: '2:1', r: 2, minW: 1200, minH: 600 },
  { label: '1:1', r: 1, minW: 500, minH: 500 },
  { label: '9:16', r: 9 / 16, minW: 720, minH: 1280 },
  { label: '4:5', r: 4 / 5, minW: 800, minH: 1000 }
];
function kCheckImage_(blob, kind) {
  const i = imgInfo_(blob);
  const kb = Math.round(i.bytes / 1024);
  const now = i.w ? `${i.w}×${i.h}` : '크기 확인 불가';
  if (kind === 'IMAGE_BANNER') {
    if (i.type !== 'PNG') throw new Error('비즈보드 이미지는 PNG 파일이어야 합니다.');
    if (i.bytes > 300 * 1024) throw new Error(`비즈보드 이미지는 300KB 이하 (현재 ${kb}KB)`);
    if (i.w !== 960 || i.h !== 300) throw new Error(`비즈보드 이미지는 960×300 (현재 ${now})`);
    return;
  }
  if (i.type === 'OTHER') throw new Error('홍보 이미지는 JPG/PNG 파일이어야 합니다.');
  if (i.bytes > 500 * 1024) throw new Error(`홍보 이미지는 500KB 이하 (현재 ${kb}KB)`);
  const hit = K_NATIVE_RATIOS.find(x => ratioIs_(i.w, i.h, x.r));
  if (!hit) throw new Error(`홍보 이미지 비율이 맞지 않습니다 (현재 ${now}). 가능: 2:1(1200×600↑) · 1:1(500×500↑) · 9:16(720×1280↑) · 4:5(800×1000↑)`);
  if (i.w < hit.minW || i.h < hit.minH) throw new Error(`${hit.label} 홍보 이미지는 ${hit.minW}×${hit.minH} 이상 (현재 ${now})`);
}

// ───────────────────────── 카카오 조회 (계획 단계, 읽기만) ─────────────────────────
function kAdapter_() {
  const memo = memo_();
  const list = j => Array.isArray(j) ? j : (j.content || j.data || j.list || []);
  const alive = x => String(x.config || '').toUpperCase() !== 'DEL';
  const cidOf = g => String((g.campaign && (g.campaign.id || g.campaign.campaignId)) || g.campaignId || '');
  return {
    media: '카카오', setLabel: '광고그룹', adLabel: '소재', scheduleLabel: '시작일·종료일·일예산',
    setDetail: o => [
      ['시작일', o.plan.begin || '실행일(오늘)'],
      ['종료일', o.plan.end || '없음'],
      ['일예산', o.plan.budget ? fmtWon_(o.plan.budget) : '원본 그룹과 동일']
    ],
    /** 템플릿 원본 광고그룹 점검 + 캠페인 정보 */
    tpl: (name, t) => memo('t' + name, () => {
      let g;
      try { g = kApi('GET', '/adGroups/' + t.adGroupId, t.accountId); }
      catch (e) { throw new Error(`템플릿 '${name}'의 원본 광고그룹(${t.adGroupId})을 읽을 수 없습니다: ${e.message}`); }
      if (!alive(g)) throw new Error(`템플릿 '${name}'의 원본 광고그룹이 삭제됐습니다. 템플릿을 바꾸세요.`);
      const c = kApi('GET', '/campaigns/' + cidOf(g), t.accountId);
      return { campaignId: cidOf(g), campaignName: c.name, setId: String(g.id), setName: g.name };
    }),
    /** 템플릿 원본 소재 (프로필명·프로필 이미지·행동유도버튼 등 기본값) */
    base: (name, t) => memo('b' + name, () => {
      if (!t.creativeId) return {};
      try { return kApi('GET', '/creatives/' + t.creativeId, t.accountId); }
      catch (e) { throw new Error(`템플릿 '${name}'의 원본 소재(${t.creativeId})를 읽을 수 없습니다: ${e.message}`); }
    }),
    checkProfile: function (name, t) {
      const b = this.base(name, t);
      return memo('p' + name, () => {
        if (!b.profileName) throw new Error(`템플릿 '${name}'의 원본 소재에 프로필명이 없습니다 (원본 소재 ID 확인).`);
        if (!(b.profileImage && b.profileImage.url)) throw new Error(`템플릿 '${name}'의 원본 소재에 프로필 이미지가 없습니다.`);
        kProfileBlob_(b.profileImage.url);
        return true;
      });
    },
    getCampaign: (acc, id) => memo('c' + id, () => {
      const c = kApi('GET', '/campaigns/' + id, acc);
      if (!alive(c)) throw new Error(`캠페인 ${id}이(가) 삭제됐습니다.`);
      return { id: String(c.id), name: c.name };
    }),
    findCampaigns: (acc, name) => memo('fc' + acc + '|' + name, () =>
      list(kApi('GET', '/campaigns', acc)).filter(c => alive(c) && String(c.name).trim() === name).map(c => ({ id: String(c.id), name: c.name }))),
    getSet: (acc, id) => memo('s' + id, () => {
      const g = kApi('GET', '/adGroups/' + id, acc);
      if (!alive(g)) throw new Error(`광고그룹 ${id}이(가) 삭제됐습니다.`);
      return { id: String(g.id), name: g.name, campaignId: cidOf(g) };
    }),
    findSets: (acc, campaignId, name) => memo('fs' + campaignId + '|' + name, () =>
      list(kApi('GET', '/adGroups?campaignId=' + campaignId, acc)).filter(g => alive(g) && String(g.name).trim() === name)
        .map(g => ({ id: String(g.id), name: g.name, campaignId })))
  };
}

// ───────────────────────── 실행: 소재 생성 ─────────────────────────
function kCreateCreative_(plan, row, adGroupId, base, saveCreative) {
  plan.altered = [];
  const acc = plan.accountId;
  const form = kCreativeForm_(plan, row, adGroupId, base || {});
  const created = kApi('POST', '/creatives', acc, null, form);
  const creativeId = String(created.id || created.creativeId || '');
  if (!creativeId) throw new Error('소재 생성 응답에 ID가 없습니다: ' + JSON.stringify(created).slice(0, 200));
  saveCreative(creativeId);

  Utilities.sleep(1100);
  const c = kApi('GET', '/creatives/' + creativeId, acc);
  if (JSON.stringify(c).indexOf(row.url.split('?')[0]) < 0) plan.altered.push('조회 결과에 랜딩 URL이 안 보임(광고관리자에서 확인)');
  Utilities.sleep(1100);
  kOff_('/creatives/onOff', creativeId, acc, plan);
  return { creativeId, altered: plan.altered };
}

/** 템플릿 프로필 이미지 받기 (카카오 응답 URL이 'http:////t1.kakaocdn.net/...' 처럼 깨져 오는 경우가 있어 https:// 로 정리) */
function kProfileBlob_(url) {
  const fixed = 'https://' + String(url).trim().replace(/^(https?:)?\/+/i, '');
  const r = UrlFetchApp.fetch(fixed, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error(`템플릿 프로필 이미지 다운로드 실패(${r.getResponseCode()}): ${fixed}`);
  const ext = (fixed.split('?')[0].match(/\.(png|jpe?g)$/i) || [, 'png'])[1].toLowerCase();
  return r.getBlob().setName('profile.' + ext);
}

// ───────────────────────── 토큰 만료 관리 ─────────────────────────
function kSaveToken_(j) {
  const p = PropertiesService.getScriptProperties();
  p.setProperty('KAKAO_TOKEN', j.access_token);
  if (j.expires_in) p.setProperty('KAKAO_TOKEN_EXP', String(Date.now() + Number(j.expires_in) * 1000));
  else p.deleteProperty('KAKAO_TOKEN_EXP');
  if (j.refresh_token) p.setProperty('KAKAO_REFRESH_TOKEN', j.refresh_token);
}

/** {err} = 진행 불가, {warn} = 확인창 상단 경고 */
function kTokenCheck_() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('KAKAO_TOKEN')) return { err: '카카오 토큰이 없습니다. 카카오 메뉴 [인증 1) → 2)]를 먼저 하세요.' };
  const exp = Number(p.getProperty('KAKAO_TOKEN_EXP') || 0);
  if (!exp) return {};                                  // 만료 시각을 모르는 예전 토큰: 실제 호출에서 401이면 안내
  const left = exp - Date.now();
  if (left <= 0) {
    if (kRefreshToken_()) return {};
    return { err: '카카오 토큰이 만료됐습니다. 카카오 메뉴 [인증 1) → 2)]로 다시 인증하세요.' };
  }
  if (left < 3 * 864e5) return { warn: `카카오 토큰이 ${Math.ceil(left / 864e5)}일 뒤 만료됩니다. 미리 카카오 메뉴 [인증 1) → 2)]로 다시 인증하세요.` };
  return {};
}

function kRefreshToken_() {
  const p = PropertiesService.getScriptProperties();
  const rt = p.getProperty('KAKAO_REFRESH_TOKEN');
  if (!rt) return false;
  const payload = { grant_type: 'refresh_token', client_id: p.getProperty('KAKAO_REST_KEY'), refresh_token: rt };
  if (p.getProperty('KAKAO_CLIENT_SECRET')) payload.client_secret = p.getProperty('KAKAO_CLIENT_SECRET');
  try {
    const res = UrlFetchApp.fetch('https://kauth.kakao.com/oauth/business/token', { method: 'post', payload, muteHttpExceptions: true });
    const j = JSON.parse(res.getContentText());
    if (!j.access_token) return false;
    kSaveToken_(j);
    return true;
  } catch (e) { return false; }
}

/** 원본 캠페인 조회 결과 → 생성 요청 본문 (유형·목표·목표 대상·일예산 복사, 이름만 교체) */
function kCampaignBody_(src, row) {
  if (!src.campaignTypeGoal) throw new Error('원본 캠페인의 유형·목표(campaignTypeGoal)를 읽지 못했습니다.');
  const body = {
    name: row.campaignName,
    campaignTypeGoal: { campaignType: src.campaignTypeGoal.campaignType, goal: src.campaignTypeGoal.goal }
  };
  if (src.objective && src.objective.type) {
    body.objective = { type: src.objective.type };
    if (src.objective.detailType) body.objective.detailType = src.objective.detailType;
    if (src.objective.value) body.objective.value = src.objective.value;
  }
  if (src.dailyBudgetAmount) body.dailyBudgetAmount = src.dailyBudgetAmount;
  // 전환 목표는 trackId 가 목표 대상에 맞춰 자동 지정되므로 보내지 않음
  if (src.trackId && body.campaignTypeGoal.goal !== 'CONVERSION') body.trackId = src.trackId;
  return body;
}

/** 원본 광고그룹 조회 결과 → 생성 요청 본문 (요청에 쓰는 필드만 골라 복사) */
function kAdGroupBody_(src, row, plan, newCampaignId) {
  const keep = ['placements', 'deviceTypes', 'targeting', 'dailyBudgetAmount', 'bidStrategy', 'pricingType', 'bidAmount',
    'pacing', 'schedule', 'adServingCategories', 'sectionCategories', 'allAvailableDeviceType', 'allAvailablePlacement',
    'adult', 'bidStrategyTarget', 'type'];
  const body = {};
  keep.forEach(k => { if (src[k] !== undefined && src[k] !== null) body[k] = JSON.parse(JSON.stringify(src[k])); });
  // 카테고리는 code 값 배열로
  ['adServingCategories', 'sectionCategories'].forEach(k => {
    if (Array.isArray(body[k])) body[k] = body[k].map(x => (x && typeof x === 'object') ? (x.code || x.id) : x).filter(Boolean);
  });
  const campaignId = newCampaignId || row.campaignId || (src.campaign && (src.campaign.id || src.campaign.campaignId));
  if (!campaignId) throw new Error('캠페인 ID를 알 수 없습니다 (대상 캠페인 ID를 입력하세요).');
  body.campaign = { id: Number(campaignId) };
  body.name = row.adGroupName;

  // 일정: 시작일 = 입력값 또는 오늘, 종료일 = 입력값(없으면 종료일 없음)
  const today = Utilities.formatDate(new Date(), KCONFIG.TZ, 'yyyy-MM-dd');
  body.schedule = body.schedule || {};
  body.schedule.beginDate = plan.begin || today;
  if (plan.end) body.schedule.endDate = plan.end; else delete body.schedule.endDate;
  if (plan.budget) body.dailyBudgetAmount = plan.budget;
  if (body.bidStrategy === 'AUTOBID') { body.bidAmount = 0; body.pacing = 'NONE'; }
  return body;
}

/** 소재 생성 multipart 폼 (빈 칸은 원본 소재 값 → 기본값 순으로 채움) */
function kCreativeForm_(plan, row, adGroupId, base) {
  const f = {
    adGroupId: String(adGroupId),
    format: plan.format,
    name: row.name || row.title || ('소재_' + Utilities.formatDate(new Date(), KCONFIG.TZ, 'yyMMdd_HHmm')),
    altText: row.altText || base.altText || (row.title || row.name || '').slice(0, 30) || '광고 이미지'
  };
  if (plan.format === 'IMAGE_BANNER') {
    f.imageFile = driveBlob_(row.image);
    f.mobileLandingUrl = row.url;
    f.rspvLandingUrl = row.url;
    return f;
  }
  // 네이티브 공통
  f.title = row.title || base.title || '';
  f.description = row.description || base.description || '';
  f.profileName = base.profileName || '';
  f.actionButton = base.actionButton || 'MORE';
  f.rspvLandingUrl = row.url;
  if (!f.title || !f.description || !f.profileName) throw new Error('네이티브 소재는 타이틀·홍보문구·프로필명이 필요합니다 (시트 또는 템플릿 원본 소재).');

  // 프로필 이미지·프로필명·행동유도버튼은 항상 템플릿 원본 소재 값
  const purl = base.profileImage && base.profileImage.url;
  if (!purl) throw new Error('템플릿 원본 소재에 프로필 이미지가 없습니다.');
  f.profileImageFile = kProfileBlob_(purl);
  if (plan.format === 'IMAGE_NATIVE') f.imageFile = driveBlob_(row.image);
  else {
    f.videoFile = driveBlob_(row.video);
    if (row.image) f.uploadThumbnailImageFile = driveBlob_(row.image); // 이미지 칸 = 썸네일(선택)
  }
  return f;
}

function kOff_(path, id, acc, plan) {
  if (KCONFIG.NEW_CONFIG !== 'OFF') return;
  try { kApi('PUT', path, acc, { id: Number(id), config: 'OFF' }); }
  catch (e) {
    const what = path.indexOf('creatives') >= 0 ? '소재' : path.indexOf('campaigns') >= 0 ? '캠페인' : '광고그룹';
    (plan.altered = plan.altered || []).push(`${what} OFF 전환 실패(광고관리자에서 직접 OFF): ${e.message}`);
  }
}

// ───────────────────────── 시트 ─────────────────────────
function kakaoCreateSheets() {
  const ss = SpreadsheetApp.getActive();
  let t = ss.getSheetByName(KCONFIG.TEMPLATES);
  if (!t) {
    t = ss.insertSheet(KCONFIG.TEMPLATES);
    t.getRange(1, 1, 1, KT.length).setValues([KT]).setFontWeight('bold');
    t.getRange(1, 8, 1, KT_LISTS.length).setValues([KT_LISTS]).setFontWeight('bold');
    const lists = [KCONFIG.FORMAT_LIST, Object.keys(KCONFIG.BUTTONS)];
    lists.forEach((l, i) => t.getRange(2, 8 + i, l.length, 1).setValues(l.map(x => [x])));
    t.getRange('B:C').setNumberFormat('@');
    t.getRange('E:E').setNumberFormat('@');
    t.setFrozenRows(1);
  }
  let w = ss.getSheetByName(KCONFIG.WORKS);
  if (!w) {
    w = ss.insertSheet(KCONFIG.WORKS);
    const heads = Object.values(KH);
    w.getRange(1, 1, 1, heads.length).setValues([heads]).setFontWeight('bold');
    w.setFrozenRows(1);
    const col = n => heads.indexOf(n) + 1;
    const dv = (name, a1) => w.getRange(2, col(name), 998, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange(a1), true).setAllowInvalid(false).build());
    dv(KH.format, '$H$2:$H');   // 요청 상태·캠페인/광고그룹 구분 드롭다운은 applyAllCommonFormats_ 가 적용
    w.getRange(2, col(KH.template), 998, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange('$A$2:$A'), true).setAllowInvalid(false).build());
    [KH.begin, KH.end].forEach(n => w.getRange(2, col(n), 998, 1).setNumberFormat('yyyy-mm-dd')
      .setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText('예: 2026-11-25 (두 번 클릭하면 달력)').build()));
    [KH.campaignId, KH.adGroupId, KH.rCampaign, KH.rAdGroup, KH.rCreative].forEach(n => w.getRange(2, col(n), 998, 1).setNumberFormat('@'));
  }
  applyAllCommonFormats_();
  SpreadsheetApp.getUi().alert('Kakao_Works / Kakao_Templates 시트를 준비했습니다.\nKakao_Templates 에 템플릿(광고계정 ID·원본 광고그룹 ID·원본 소재 ID)을 먼저 채우세요.');
}

function kakaoTemplates_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(KCONFIG.TEMPLATES);
  if (!sh) throw new Error('Kakao_Templates 시트가 없습니다. [시트 만들기]를 먼저 하세요.');
  const d = sh.getDataRange().getDisplayValues();
  // 열 순서가 바뀌어도 되도록 헤더 이름으로 찾기
  const head = d[0].map(h => String(h).trim());
  const find = (prefix, fallback) => { const i = head.findIndex(h => h.indexOf(prefix) === 0); return i >= 0 ? i : fallback; };
  const cName = find('템플릿명', 0), cAcc = find('광고계정 ID', 1), cGrp = find('원본 광고그룹 ID', 2), cCre = find('원본 소재 ID', -1);
  const out = {};
  d.slice(1).forEach(r => {
    const name = String(r[cName] || '').trim();
    if (!name) return;
    out[name] = {
      accountId: String(r[cAcc] || '').trim(),
      adGroupId: String(r[cGrp] || '').trim(),
      creativeId: cCre >= 0 ? String(r[cCre] || '').trim() : ''
    };
  });
  return out;
}

function kCols_(sh) {
  let head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  K_RESULT.forEach(h => {
    if (head.indexOf(h) < 0) {
      const c = sh.getLastColumn() + 1;
      if (c > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
      sh.getRange(1, c).setValue(h);
      head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    }
  });
  const col = {};
  Object.keys(KH).forEach(k => {
    const i = head.indexOf(KH[k]);
    if (i < 0 && K_RESULT.indexOf(KH[k]) < 0) throw new Error(`Kakao_Works 에 '${KH[k]}' 열이 없습니다.`);
    col[k] = i;
  });
  return col;
}

function kRow_(vals, disp, col) {
  const o = {};
  Object.keys(col).forEach(k => {
    const i = col[k];
    o[k] = i < 0 ? '' : (['begin', 'end', 'budget'].indexOf(k) >= 0 ? vals[i] : String(disp[i]).trim());
  });
  return o;
}

function kWrite_(sh, rowNum, col, r) {
  const set = (k, v) => { if (v !== undefined && col[k] >= 0) sh.getRange(rowNum, col[k] + 1).setValue(v); };
  set('rCampaign', r.campaignId);
  set('rAdGroup', r.adGroupId);
  set('rCreative', r.creativeId);
  set('rMsg', r.msg);
  if (r.msg !== undefined || r.creativeId) set('rTime', Utilities.formatDate(new Date(), KCONFIG.TZ, 'yyyy-MM-dd HH:mm:ss'));
  if (r.status) set('status', r.status);
  if (r.msg !== undefined && col.rMsg >= 0) sh.getRange(rowNum, col.rMsg + 1).setBackground(r.flag ? '#FCE8B2' : null);
}

function kDate_(v, label) {
  if (v === '' || v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, KCONFIG.TZ, 'yyyy-MM-dd');
  const m = String(v).trim().match(/^(\d{4})[-./]\s?(\d{1,2})[-./]\s?(\d{1,2})/);
  if (!m) throw new Error(`${label} 형식 오류: '${v}' (예: 2026-11-25)`);
  return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
}

function kNum_(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return isNaN(n) ? 0 : Math.round(n);
}

// ───────────────────────── 템플릿 ID 채우기 (원본 소재명 → 광고그룹 ID·소재 ID) ─────────────────────────
// Kakao_Templates 의 '원본 소재명'으로 카카오모먼트 API를 조회해 '원본 광고그룹 ID'·'원본 소재 ID'를 채운다.
// 같은 이름이 여러 개면 ON 상태 → 최신 ID 순으로 고르고, 후보 전체를 '메모'에 남긴다. (편집기에서 실행 가능, 결과는 시트에 기록)
function kakaoFillTemplateIds() {
  const sh = SpreadsheetApp.getActive().getSheetByName(KCONFIG.TEMPLATES);
  const d = sh.getDataRange().getDisplayValues();
  const head = d[0].map(h => String(h).trim());
  const c = p => head.findIndex(h => h.indexOf(p) === 0);
  const cName = c('템플릿명'), cAcc = c('광고계정 ID'), cGrp = c('원본 광고그룹 ID'), cCreName = c('원본 소재명'), cCre = c('원본 소재 ID'), cMemo = c('메모');
  if (cCreName < 0 || cCre < 0) throw new Error("Kakao_Templates 에 '원본 소재명'·'원본 소재 ID' 열이 필요합니다.");
  const list = j => Array.isArray(j) ? j : (j.content || j.data || j.list || []);
  const cache = {};
  const groupsOf = acc => {
    if (cache[acc]) return cache[acc];
    const groups = [];
    list(kApi('GET', '/campaigns', acc)).forEach(cp => {
      Utilities.sleep(300);
      list(kApi('GET', '/adGroups?campaignId=' + cp.id, acc)).forEach(g => groups.push({ id: String(g.id), name: g.name, campaign: cp.name }));
    });
    return (cache[acc] = groups);
  };
  const log = [];
  for (let i = 1; i < d.length; i++) {
    const r = d[i], acc = String(r[cAcc] || '').trim(), want = String(r[cCreName] || '').trim();
    if (!r[cName] || !acc || !want) continue;
    try {
      const search = groups => {
        const hits = [];
        groups.forEach(g => {
          Utilities.sleep(300);
          list(kApi('GET', '/creatives?adGroupId=' + g.id, acc)).forEach(cr => {
            if (String(cr.name).trim() === want) hits.push({ id: String(cr.id), adGroupId: String(g.id), config: cr.config || cr.status || '' });
          });
        });
        return hits;
      };
      const known = String(r[cGrp] || '').trim();
      let hits = search(known ? [{ id: known }] : groupsOf(acc));
      if (!hits.length && known) hits = search(groupsOf(acc)); // 지정 그룹에 없으면 계정 전체에서 다시 찾기
      if (!hits.length) throw new Error('해당 이름의 소재가 없습니다');
      hits.sort((a, b) => (b.config === 'ON') - (a.config === 'ON') || Number(b.id) - Number(a.id));
      const pick = hits[0];
      sh.getRange(i + 1, cGrp + 1).setValue(pick.adGroupId);
      sh.getRange(i + 1, cCre + 1).setValue(pick.id);
      if (cMemo >= 0) sh.getRange(i + 1, cMemo + 1).setValue(
        `API 조회 ${Utilities.formatDate(new Date(), KCONFIG.TZ, 'MM-dd HH:mm')}` +
        (hits.length > 1 ? ` · 같은 이름 ${hits.length}개: ` + hits.map(h => `${h.id}(${h.config || '?'}, 그룹 ${h.adGroupId})`).join(', ') : ''));
      log.push(`${r[cName]}: 그룹 ${pick.adGroupId} / 소재 ${pick.id} (${hits.length}건 중)`);
    } catch (e) {
      if (cMemo >= 0) sh.getRange(i + 1, cMemo + 1).setValue('API 조회 실패: ' + e.message);
      log.push(`${r[cName]}: 실패 ${e.message}`);
    }
  }
  console.log(log.join('\n'));
  try { SpreadsheetApp.getUi().alert(log.join('\n') || '채울 행이 없습니다.'); } catch (e) { /* 편집기에서 실행하면 팝업 없음 */ }
}
