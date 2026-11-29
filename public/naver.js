// 관리자 > 네이버 리뷰 답글 탭: 붙여넣기 → 초안 → 검토 경고 → 승인 → 복사 → 등록 기록
window.NaverTab = function ({ h, api }) {
  const root = h('div', {});
  const ok = (...a) => a.flat().filter(Boolean);
  const RESP = window.RESPONDERS || [{ name: '원장', tone: 'warm' }];
  let items = [], aiEnabled = false, lastMsg = '', filter = 'todo', respIdx = Number(sessionStorage.getItem('respIdx') || 0) || 0;
  const STATUS = { draft: '검토 대기', approved: '승인됨(등록 전)', hold: '보류', posted: '네이버 등록 완료' };

  async function load() {
    const j = await api('/naver'); items = j.items; aiEnabled = j.aiEnabled; draw();
  }
  function copy(text, btn) {
    const done = () => { const o = btn.textContent; btn.textContent = '복사됨 ✓'; setTimeout(() => (btn.textContent = o), 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
    function fallback() {
      const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select();
      try { document.execCommand('copy'); done(); } catch { btn.textContent = '길게 눌러 직접 복사하세요'; } t.remove();
    }
  }
  async function patch(id, body) {
    const r = await fetch('/api/admin/naver/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('admin-token') }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: await r.json() };
  }

  function addBox() {
    const ta = h('textarea', { rows: 5, placeholder: '네이버 리뷰 내용을 붙여넣으세요.\n여러 개를 한 번에 넣으려면 리뷰 사이에 --- 한 줄을 넣어주세요.' });
    const sel = h('select', { onchange: (e) => { respIdx = Number(e.target.value); sessionStorage.setItem('respIdx', respIdx); } },
      RESP.map((r, i) => h('option', { value: i, selected: i === respIdx }, `${r.name} (${{ formal: '격식', warm: '따뜻', friendly: '친근' }[r.tone] || r.tone})`)));
    const msg = h('span', { class: 'meta' }, lastMsg);
    const btn = h('button', { class: 'sbtn p', onclick: async () => {
      const reviews = ta.value.split(/\n\s*---+\s*\n/).map((s) => s.trim()).filter(Boolean);
      if (!reviews.length) { msg.textContent = '리뷰를 붙여넣어 주세요.'; return; }
      btn.disabled = true; msg.textContent = '초안 만드는 중…';
      const r = await fetch('/api/admin/naver', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('admin-token') }, body: JSON.stringify({ reviews, responder: RESP[respIdx] }) });
      const j = await r.json(); btn.disabled = false;
      if (!r.ok) { msg.textContent = j.error || '실패'; return; }
      ta.value = ''; lastMsg = `${j.created.length}개 만들었어요.` + (j.duplicates.length ? ` (이미 있는 리뷰 ${j.duplicates.length}개는 건너뜀)` : '');
      await load();
    } }, '답글 초안 만들기');
    return h('div', { class: 'panel' }, h('h3', {}, '새 리뷰 붙여넣기'),
      h('p', { class: 'sub' }, '리뷰 글만 붙여넣으세요. 작성자 닉네임은 빼는 걸 권해요. 초안은 원장님 승인 전에는 어디에도 게시되지 않아요.'),
      ta, h('div', { class: 'row' }, h('label', {}, '답변자 ', sel), btn, msg),
      h('p', { class: 'meta' }, aiEnabled ? '🤖 AI(Claude)로 초안을 만들어요. 리뷰 원문이 AI 서비스로 전송돼요.' : '✍️ 문구 규칙으로 초안을 만들어요. 리뷰 원문은 외부로 전송되지 않아요.'));
  }

  function card(it) {
    const ta = h('textarea', { rows: 6, maxlength: 1500, disabled: it.status === 'posted' });
    ta.value = it.finalText;
    const flagsBox = h('div', {});
    const msg = h('span', { class: 'meta' });
    const force = h('input', { type: 'checkbox' });
    const drawFlags = () => {
      flagsBox.replaceChildren(...ok(
        it.reviewInfo && it.reviewInfo.sensitive && h('div', { class: 'flag medium' }, '🔒 후기에 병력·질환 내용이 있어요. 답글에는 병명을 쓰지 않도록 주의하세요.'),
        ...it.flags.map((f) => h('div', { class: 'flag ' + f.level }, `${f.level === 'high' ? '🚫' : '⚠️'} ${f.label}: "${f.match}" — ${f.tip}`)),
        !it.flags.length && h('div', { class: 'flag ok' }, '✅ 자동 검토에서 걸린 항목이 없어요. (그래도 최종 확인은 원장님이 해주세요)')));
    };
    drawFlags();
    const hasHigh = () => it.flags.some((f) => f.level === 'high');
    let t;
    ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
      const r = await patch(it.id, { finalText: ta.value }); if (r.ok) { Object.assign(it, r.data); drawFlags(); msg.textContent = '저장됨'; draw2(); } }, 600); });
    const act = h('div', { class: 'row' });
    const draw2 = () => {
      const posted = it.status === 'posted';
      act.replaceChildren(...ok(
        !posted && h('button', { class: 'sbtn p', onclick: async () => {
          const r = await patch(it.id, { finalText: ta.value, status: 'approved', force: force.checked });
          if (!r.ok) { msg.textContent = r.data.error || '실패'; if (r.data.flags) { it.flags = r.data.flags; drawFlags(); } return; }
          Object.assign(it, r.data); filter = 'approved'; draw();
        } }, '✅ 승인'),
        !posted && h('button', { class: 'sbtn', onclick: async () => { const r = await patch(it.id, { status: 'hold' }); Object.assign(it, r.data); draw(); } }, '⏸ 보류'),
        !posted && h('button', { class: 'sbtn', onclick: async () => { msg.textContent = '다시 만드는 중…'; const r = await patch(it.id, { regenerate: true }); Object.assign(it, r.data); draw(); } }, '🔄 다시 만들기'),
        it.status === 'approved' && h('button', { class: 'sbtn', onclick: (e) => copy(it.finalText, e.currentTarget) }, '📋 답글 복사'),
        it.status === 'approved' && h('button', { class: 'sbtn p', onclick: async () => { const r = await patch(it.id, { status: 'posted', force: force.checked }); if (!r.ok) { msg.textContent = r.data.error; return; } Object.assign(it, r.data); filter = 'posted'; draw(); } }, '네이버에 등록했어요'),
        posted && h('button', { class: 'sbtn', onclick: (e) => copy(it.finalText, e.currentTarget) }, '📋 복사'),
        h('button', { class: 'sbtn d', onclick: async () => { if (!confirmDelete()) return; await fetch('/api/admin/naver/' + it.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + sessionStorage.getItem('admin-token') } }); items = items.filter((x) => x !== it); draw(); } }, '삭제'),
        msg));
    };
    draw2();
    return h('article', { class: 'rv' + (it.status === 'draft' ? ' new' : '') },
      h('div', { class: 'meta' }, h('span', {}, new Date(it.createdAt).toLocaleString('ko-KR') + ' · ' + it.responder.name + ' · ' + (it.source === 'ai' ? 'AI 초안' : '규칙 초안')),
        h('span', { class: 'tag' + (it.status === 'hold' ? ' bad' : '') }, STATUS[it.status] + (it.postedAt ? ' ' + new Date(it.postedAt).toLocaleDateString('ko-KR') : ''))),
      h('div', { class: 'q' }, h('small', {}, '📝 리뷰 원문'), it.reviewText),
      h('div', { class: 'q' }, h('small', {}, '💬 답글 (직접 고칠 수 있어요)')), ta, flagsBox,
      (hasHigh() && it.status !== 'posted') && h('label', { class: 'meta' }, force, ' 빨간 경고를 확인했고, 그대로 승인합니다 '),
      act);
  }
  const confirmDelete = () => { try { return window.confirm('이 항목을 삭제할까요? 리뷰 원문도 함께 지워져요.'); } catch { return true; } };

  function draw() {
    const f = { todo: (x) => x.status === 'draft' || x.status === 'hold', approved: (x) => x.status === 'approved', posted: (x) => x.status === 'posted', all: () => true }[filter];
    const cnt = (k) => items.filter({ todo: (x) => x.status === 'draft' || x.status === 'hold', approved: (x) => x.status === 'approved', posted: (x) => x.status === 'posted' }[k]).length;
    const tabs = h('div', { class: 'tabs' }, [['todo', `검토 대기 (${cnt('todo')})`], ['approved', `승인·등록 전 (${cnt('approved')})`], ['posted', `등록 완료 (${cnt('posted')})`], ['all', '전체']].map(([k, l]) =>
      h('button', { class: filter === k ? 'on' : '', onclick: () => { filter = k; draw(); } }, l)));
    const shown = items.filter(f);
    root.replaceChildren(addBox(), tabs, ...(shown.length ? shown.map((x) => card(x)) : [h('p', { class: 'sub' }, '해당하는 항목이 없어요.')]),
      h('p', { class: 'meta' }, '※ 네이버는 리뷰를 자동으로 가져오거나 답글을 대신 올려주는 공식 API를 제공하지 않아요. 그래서 "붙여넣기 → 승인 → 복사 → 네이버 사장님 화면에서 등록" 순서로 쓰고, 등록 후 "등록했어요"를 눌러 기록(중복 방지)해요. 자동 검토는 참고용이며 의료광고 적합성의 최종 판단은 원장님·전문가 몫이에요.'));
  }
  load().catch(() => {}); draw();
  return root;
};
