// 네이버 리뷰 답글 관리 (한약 진행 관리 앱 안의 한 탭). herb.js 의 직원 로그인 뒤에서 호출됩니다.
// 리뷰 원문 붙여넣기 → 초안 → 자동 검토 → 승인 → 복사 → "네이버에 등록했어요" 기록
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const reply = require('./reply');

module.exports = function createNaver({ dataDir, send, readBody, approvers = [] }) {
  const FILE = path.join(dataDir, 'naver.json');
  let items = [];
  try { items = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { items = []; }
  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
    fs.renameSync(tmp, FILE);
  }
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const recent = (excludeId) => items
    .filter((x) => x.id !== excludeId && (x.status === 'approved' || x.status === 'posted'))
    .slice(-30).map((x) => x.finalText || x.draft);
  const hashText = (t) => crypto.createHash('sha256').update(t.replace(/\s+/g, '')).digest('hex').slice(0, 16);
  const cleanResponder = (r) => ({ name: str(r && r.name, 20) || '원장', tone: reply.TONES.includes(r && r.tone) ? r.tone : 'warm' });
  const canApprove = (by) => !approvers.length || approvers.includes(by);

  // by: 화면에서 고른 직원 이름 (X-Staff). 승인 권한 제한은 이름 선택 기준이라 "실수 방지" 수준입니다.
  async function handle(req, res, url, by) {
    const p = url.pathname;

    if (p === '/api/herb/naver' && req.method === 'GET') {
      return send(res, 200, { aiEnabled: reply.aiEnabled(), approvers, canApprove: canApprove(by), items: items.slice().reverse() });
    }

    if (p === '/api/herb/naver' && req.method === 'POST') {
      const b = await readBody(req, 100_000);
      const responder = cleanResponder(b.responder);
      const texts = (Array.isArray(b.reviews) ? b.reviews : []).slice(0, 10).map((t) => str(t, 2000)).filter((t) => t.length >= 5);
      if (!texts.length) return send(res, 400, { error: '리뷰 내용을 붙여넣어 주세요. (5자 이상)' });
      const created = [], duplicates = [];
      for (const text of texts) {
        const h = hashText(text);
        if (items.some((x) => x.hash === h)) { duplicates.push(text.slice(0, 30)); continue; }
        const d = await reply.generateDraft(text, responder, recent());
        const item = {
          id: crypto.randomBytes(6).toString('hex'), hash: h, createdAt: new Date().toISOString(), createdBy: by,
          reviewText: text, responder, draft: d.text, finalText: d.text, source: d.source,
          flags: reply.checkDraft(d.text, recent()), reviewInfo: reply.analyzeReview(text),
          status: 'draft', approvedBy: '', approvedAt: null, postedBy: '', postedAt: null,
        };
        items.push(item); created.push(item);
      }
      save();
      return send(res, 201, { created, duplicates });
    }

    const m = p.match(/^\/api\/herb\/naver\/([a-f0-9]+)$/);
    if (!m) return send(res, 404, { error: 'not found' });
    const it = items.find((x) => x.id === m[1]);
    if (!it) return send(res, 404, { error: 'not found' });

    if (req.method === 'DELETE') {
      if (it.status === 'posted') return send(res, 409, { error: '등록 완료된 항목은 중복 등록 방지 기록이라 지울 수 없어요.' });
      items = items.filter((x) => x !== it); save();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'PATCH') {
      const b = await readBody(req, 20_000);
      if (it.status === 'posted') return send(res, 409, { error: '이미 등록한 답글이에요. 중복 등록을 막기 위해 수정할 수 없어요.' });
      if (b.responder) it.responder = cleanResponder(b.responder);
      if (b.regenerate) {
        const d = await reply.generateDraft(it.reviewText, it.responder, recent(it.id));
        it.draft = it.finalText = d.text; it.source = d.source; it.status = 'draft'; it.approvedBy = ''; it.approvedAt = null;
      }
      if (typeof b.finalText === 'string') {
        it.finalText = str(b.finalText, 1500);
        if (it.status === 'approved') { it.status = 'draft'; it.approvedBy = ''; it.approvedAt = null; } // 고치면 다시 승인 필요
      }
      it.flags = reply.checkDraft(it.finalText, recent(it.id));
      if (b.status) {
        if (!['draft', 'approved', 'hold', 'posted'].includes(b.status)) return send(res, 400, { error: 'bad status' });
        if (b.status === 'approved' || b.status === 'posted') {
          if (b.status === 'approved' && !canApprove(by)) return send(res, 403, { error: `승인은 ${approvers.join(', ')} 만 할 수 있어요. 지금 사용자: ${by || '선택 안 함'}` });
          if (b.status === 'posted' && it.status !== 'approved') return send(res, 409, { error: '먼저 승인해 주세요.' });
          if (b.status === 'approved' && it.flags.some((f) => f.level === 'high') && !b.force) {
            return send(res, 422, { error: '경고(빨간색)가 남아 있어요. 내용을 고치거나, 확인했다고 체크한 뒤 승인해 주세요.', flags: it.flags });
          }
        }
        it.status = b.status;
        if (b.status === 'approved') { it.approvedBy = by; it.approvedAt = new Date().toISOString(); }
        if (b.status === 'posted') { it.postedBy = by; it.postedAt = new Date().toISOString(); }
        if (b.status === 'draft' || b.status === 'hold') { it.approvedBy = ''; it.approvedAt = null; }
      }
      save();
      return send(res, 200, it);
    }
    return send(res, 404, { error: 'not found' });
  }

  return { handle };
};
