// 사진(차트 화면·처방전)에서 한약 카드 정보 읽기 — Claude API
// ANTHROPIC_API_KEY 가 없으면 꺼진 상태. 사진은 저장하지 않고 읽기 요청에만 쓰고 버립니다.
const sdk = require('@anthropic-ai/sdk');
const Anthropic = sdk.default || sdk;

const MODEL = process.env.PHOTO_READ_MODEL || 'claude-opus-5-5';
const enabled = () => !!process.env.ANTHROPIC_API_KEY;
let client = null;
const getClient = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 60_000 }));

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['patient', 'otherNames', 'formula', 'round', 'total', 'phone', 'chartNo', 'delivery', 'memo', 'address', 'amount', 'payDate', 'treatment'],
  properties: {
    patient: { type: 'string', description: '환자 이름(한글 2~5자). 확실하지 않으면 빈 문자열' },
    otherNames: { type: 'array', items: { type: 'string' }, description: '사진에 보이는 다른 환자 이름 후보' },
    formula: { type: 'string', description: '한약 처방명 (예: 당귀수산, 쌍화탕). 없으면 빈 문자열' },
    round: { type: 'integer', description: '이번 회차. 모르면 0' },
    total: { type: 'integer', description: '총 회차. 모르면 0' },
    phone: { type: 'string', description: '환자 휴대폰 번호 숫자만 (010…). 없으면 빈 문자열' },
    chartNo: { type: 'string', description: '차트번호 숫자. 없으면 빈 문자열' },
    delivery: { type: 'string', enum: ['택배', '직수', '내원', ''], description: '받는 방법이 적혀 있으면' },
    memo: { type: 'string', description: '조제·발송에 필요한 짧은 메모. 없으면 빈 문자열' },
    address: { type: 'string', description: '받는 주소(택배 주소) 전체. 없으면 빈 문자열' },
    amount: { type: 'integer', description: '결제 금액(원, 숫자만). 없으면 0' },
    payDate: { type: 'string', description: '결제일 YYYY-MM-DD. 없으면 빈 문자열' },
    treatment: { type: 'string', description: '치료 내용·증상·진단·처방 목적 요약. 없으면 빈 문자열' },
  },
};

const PROMPT = `이 사진은 한의원 직원이 찍은 전자차트(오케이차트) 화면, 한약 처방전, 결제(수납) 내역, 또는 환자와 주고받은 메시지 캡처입니다.
한약 조제·발송·결제 관리 카드에 넣을 정보를 골라 주세요.

- 사진에 실제로 보이는 글자만 옮기세요. 보이지 않거나 흐려서 확실하지 않으면 빈 값(숫자는 0)으로 두세요. 추측해서 채우지 마세요.
- 환자 이름이 여러 명 보이면 가장 중심이 되는(선택된/제목에 있는) 환자를 patient에, 나머지를 otherNames에 넣으세요.
- 회차는 "3/6", "3차", "3회차" 같은 표기에서 읽습니다.
- 주소, 결제 금액·결제일, 치료 내용(증상·진단·처방 목적)도 보이면 옮기세요. 주민등록번호는 옮기지 마세요.`;

// imageB64: base64 JPEG (data: 접두어 없이)
async function read(imageB64) {
  if (!enabled()) return { ok: false, error: '사진 읽기 미설정 (ANTHROPIC_API_KEY)' };
  try {
    const res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageB64 } },
          { type: 'text', text: PROMPT },
        ],
      }],
    });
    if (res.stop_reason === 'refusal') return { ok: false, error: '사진을 읽지 못했어요. 다시 찍어 주세요.' };
    if (res.stop_reason === 'max_tokens') return { ok: false, error: '읽기가 중간에 끊겼어요. 다시 시도해 주세요.' };
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const d = JSON.parse(text);
    return { ok: true, data: d };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: '요청이 많아요. 잠시 후 다시 해주세요.' };
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: '사진 읽기 키가 잘못됐어요 (관리자 확인).' };
    if (e instanceof Anthropic.BadRequestError) return { ok: false, error: '사진을 처리할 수 없어요. 다시 찍어 주세요.' };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `사진 읽기 서버 오류 (${e.status || '연결'})` };
    if (e instanceof SyntaxError) return { ok: false, error: '읽은 결과를 해석하지 못했어요. 다시 시도해 주세요.' };
    throw e;
  }
}

// 조제 사진 분류: 이름 라벨이 꽂힌 약재 사진 / 저울 무게 사진 / 기타
const LABEL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'name', 'weight', 'date'],
  properties: {
    kind: { type: 'string', enum: ['label', 'scale', 'other'], description: 'label: 환자 이름 라벨이 보이는 약재 사진, scale: 저울 숫자 사진, other: 그 밖' },
    name: { type: 'string', description: '라벨의 환자 이름 ("님" 빼고 한글만). 안 보이면 빈 문자열' },
    weight: { type: 'integer', description: '저울에 표시된 그램 숫자. 저울 사진이 아니거나 안 읽히면 0' },
    date: { type: 'string', description: '라벨의 조제일 YYYY-MM-DD. 없으면 빈 문자열' },
  },
};
const LABEL_PROMPT = `한의원에서 한약 조제를 마치고 찍은 사진입니다. 두 종류가 있어요.
- label: 약재가 담긴 봉투에 "OOO님 / 처방한의사 / 조제일" 라벨이 꽂힌 사진 → 환자 이름과 조제일을 읽으세요.
- scale: 디지털 저울(DRETEC 등)의 숫자 화면 → 표시된 그램 숫자를 읽으세요.
보이는 글자만 옮기고, 흐려서 확실하지 않으면 빈 값(숫자는 0)으로 두세요.`;

async function readLabel(imageB64) {
  if (!enabled()) return { ok: false, error: '사진 읽기 미설정 (ANTHROPIC_API_KEY)' };
  try {
    const res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: LABEL_SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageB64 } },
        { type: 'text', text: LABEL_PROMPT },
      ] }],
    });
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return { ok: false, error: '사진을 읽지 못했어요.' };
    return { ok: true, data: JSON.parse(res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')) };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: '요청이 많아요. 잠시 후 다시 해주세요.' };
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: '사진 읽기 키가 잘못됐어요 (관리자 확인).' };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `사진 읽기 서버 오류 (${e.status || '연결'})` };
    if (e instanceof SyntaxError) return { ok: false, error: '읽은 결과를 해석하지 못했어요.' };
    throw e;
  }
}

// 카톡방 캡처·대화 내보내기에서 진행 소식 정리
const CHAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['entries', 'lastContact', 'summary'],
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['date', 'text', 'kind', 'action'],
        properties: {
          date: { type: 'string', description: '그 일이 있었던 날 YYYY-MM-DD. 모르면 빈 문자열' },
          text: { type: 'string', description: '한 줄 요약 (예: 3회차 택배 받았다고 함, 속 불편하다고 함)' },
          kind: { type: 'string', enum: ['수령', '복용', '증상', '결제', '배송', '연락', '기타'] },
          action: { type: 'boolean', description: '한의원이 연락·조치해야 하는 내용이면 true' },
        },
      },
    },
    lastContact: { type: 'string', description: '환자가 마지막으로 말한 날 YYYY-MM-DD. 모르면 빈 문자열' },
    summary: { type: 'string', description: '지금 진행 상황 한두 문장' },
  },
};
const CHAT_PROMPT = (patient, today) => `한의원과 한약 환자${patient ? ` ${patient}님` : ''}(또는 보호자)의 카카오톡 대화입니다. 오늘은 ${today}입니다.
한약 진행 관리 기록에 남길 소식만 날짜별로 짧게 정리하세요: 약 수령, 복용 상황, 증상 변화·불편, 결제, 배송 문의, 연락 여부.
인사말이나 의미 없는 말은 빼세요. 대화에 실제로 있는 내용만 쓰고 추측하지 마세요. 날짜는 대화의 날짜 표시에서 읽고, 연도가 없으면 오늘 기준 가장 가까운 과거로 쓰세요.`;

async function readChat({ images = [], text = '', patient = '', today = '' }) {
  if (!enabled()) return { ok: false, error: '사진 읽기 미설정 (ANTHROPIC_API_KEY)' };
  const content = [
    ...images.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
    ...(text ? [{ type: 'text', text: `<대화>\n${text}\n</대화>` }] : []),
    { type: 'text', text: CHAT_PROMPT(patient, today) },
  ];
  try {
    const res = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: CHAT_SCHEMA } },
      messages: [{ role: 'user', content }],
    });
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return { ok: false, error: '대화를 정리하지 못했어요. 나눠서 올려 주세요.' };
    return { ok: true, data: JSON.parse(res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')) };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: '요청이 많아요. 잠시 후 다시 해주세요.' };
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: '사진 읽기 키가 잘못됐어요 (관리자 확인).' };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `읽기 서버 오류 (${e.status || '연결'})` };
    if (e instanceof SyntaxError) return { ok: false, error: '정리한 결과를 해석하지 못했어요.' };
    throw e;
  }
}

module.exports = { read, readLabel, readChat, enabled };
