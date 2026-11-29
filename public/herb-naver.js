// 한약 진행 앱 > 🗨 네이버 답글 탭
// 리뷰 붙여넣기 → 초안 → 자동 검토 → 승인 → 복사 → 등록 기록. (네이버는 공식 연동 API가 없어 붙여넣기/복사 방식)
(() => {
  let api, toast, me;
  const root = document.createElement('div');   // 한 번 만든 화면을 재사용: 20초마다 앱이 다시 그려져도 입력 중인 내용이 유지됨
  root.className = 'nv';
  const RESP = window.RESPONDERS || [{ name: '원장', tone: 'warm' }];
  let items = [], ai = false, approvers = [], canApprove = true, filter = 'todo', loaded = false;
  let respIdx = Number(localStorage.getItem('nvResp') || 0) || 0;
  let lastMsg = '';
  const TONE = { formal: '격식', warm: '따뜻', friendly: '친근' };
  const STATUS = { draft: '검토 대기', approved: '승인됨(등록 전)', hold: '보류', posted: '네이버 등록 완료' };
  const todo = (x) => x.status === 'draft' || x.status === 'hold';

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const ok = (...a) => a.flat().filter(Boolean);
  const when = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  async function refresh(quiet) {
    try {
      const j = await api('GET', '/api/herb/naver');
      items = j.items; ai = j.aiEnabled; approvers = j.approvers || []; canApprove = j.canApprove; loaded = true;
      const busy = root.contains(document.activeElement) && /TEXTAREA|SELECT|INPUT/.test(document.activeElement.tagName);
      if (!quiet || !busy) draw();
    } catch (e) { if (!quiet) toast(e.message, true); }
  }

  function copy(text, btn) {
    const done = () => { const o = btn.textContent; btn.textContent = '복사됨 ✓'; setTimeout(() => (btn.textContent = o), 1500); };
    const fallback = () => {
      const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select();
      try { document.execCommand('copy'); done(); } catch { btn.textContent = '길게 눌러 직접 복사'; } t.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }

  // 붙여넣기 칸은 한 번만 만들어 재사용 (입력 내용 보존)
  const paste = h('textarea', { rows: 5, placeholder: '네이버 리뷰 내용을 붙여넣으세요.\n여러 개를 한 번에 넣으려면 리뷰 사이에 --- 한 줄을 넣어주세요.' });

  function addBox() {
    const sel = h('select', { onchange: (e) => { respIdx = Number(e.target.value); localStorage.setItem('nvResp', respIdx); } },
      RESP.map((r, i) => h('option', { value: i, selected: i === respIdx }, `${r.name} (${TONE[r.tone] || r.tone})`)));
    const msg = h('span', { class: 'sub' }, lastMsg);
    const btn = h('button', { class: 'ab p', onclick: async () => {
      const reviews = paste.value.split(/\n\s*---+\s*\n/).map((s) => s.trim()).filter(Boolean);
      if (!reviews.length) { msg.textContent = '리뷰를 붙여넣어 주세요.'; return; }
      btn.disabled = true; msg.textContent = '초안 만드는 중…';
      try {
        const j = await api('POST', '/api/herb/naver', { reviews, responder: RESP[respIdx] });
        paste.value = '';
        lastMsg = `${j.created.length}개 만들었어요.` + (j.duplicates.length ? ` (이미 있는 리뷰 ${j.duplicates.length}개는 건너뜀)` : '');
        filter = 'todo'; await refresh();
      } catch (e) { msg.textContent = e.message; } btn.disabled = false;
    } }, '답글 초안 만들기');
    return h('div', { class: 'panel' }, h('h3', {}, '새 리뷰 붙여넣기'),
      h('p', { class: 'sub' }, '리뷰 글만 붙여넣으세요(작성자 닉네임은 빼는 걸 권해요). 초안은 승인 전에는 어디에도 게시되지 않아요.'),
      paste, h('div', { class: 'acts', style: 'align-items:center' }, h('label', {}, '답변자 ', sel), btn, msg),
      h('p', { class: 'sub', style: 'margin-top:8px' }, ai ? '🤖 AI(Claude)로 초안을 만들어요. 리뷰 원문이 AI 서비스로 전송돼요.' : '✍️ 문구 규칙으로 초안을 만들어요. 리뷰 원문은 외부로 전송되지 않아요.'),
      approvers.length ? h('p', { class: 'sub' }, `승인 권한: ${approvers.join(', ')}` + (canApprove ? '' : ' — 지금 사용자는 승인할 수 없어요.')) : null);
  }

  function card(it) {
    const posted = it.status === 'posted';
    const ta = h('textarea', { rows: 6, maxlength: 1500, disabled: posted });
    ta.value = it.finalText;
    const flagsBox = h('div', {}), msg = h('span', { class: 'sub' }), force = h('input', { type: 'checkbox', style: 'width:auto' });
    const drawFlags = () => flagsBox.replaceChildren(...ok(
      it.reviewInfo && it.reviewInfo.sensitive && h('div', { class: 'flag medium' }, '🔒 후기에 병력·질환 내용이 있어요. 답글에는 병명을 쓰지 않도록 주의하세요.'),
      ...it.flags.map((f) => h('div', { class: 'flag ' + f.level }, `${f.level === 'high' ? '🚫' : '⚠️'} ${f.label}: "${f.match}" — ${f.tip}`)),
      !it.flags.length && h('div', { class: 'flag ok' }, '✅ 자동 검토에서 걸린 항목이 없어요. (그래도 최종 확인은 사람이 해주세요)')));
    drawFlags();
    const patch = (body) => api('PATCH', '/api/herb/naver/' + it.id, body);
    let t;
    ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
      try { Object.assign(it, await patch({ finalText: ta.value })); drawFlags(); msg.textContent = '저장됨'; } catch (e) { msg.textContent = e.message; } }, 600); });
    const hasHigh = it.flags.some((f) => f.level === 'high');
    const act = (label, cls, fn) => h('button', { class: 'ab ' + cls, onclick: async (e) => { clearTimeout(t); try { await fn(e.currentTarget); } catch (err) { msg.textContent = err.message; if (err.data && err.data.flags) { it.flags = err.data.flags; drawFlags(); } } } }, label);
    return h('div', { class: 'hcard ' + it.status },
      h('div', { class: 'nvmeta' },
        h('span', {}, `${when(it.createdAt)} · ${it.responder.name} · ${it.source === 'ai' ? 'AI 초안' : '규칙 초안'}${it.createdBy ? ' · 등록 ' + it.createdBy : ''}`),
        h('span', { class: 'badge' }, STATUS[it.status])),
      h('div', { class: 'q' }, h('small', {}, '📝 리뷰 원문'), it.reviewText),
      h('div', { class: 'q' }, h('small', {}, posted ? '💬 등록한 답글' : '💬 답글 (직접 고칠 수 있어요)')), ta, flagsBox,
      (hasHigh && !posted) && h('label', { class: 'sub' }, force, ' 빨간 경고를 확인했고, 그대로 승인합니다'),
      it.approvedBy && h('div', { class: 'sub' }, `승인: ${it.approvedBy} (${when(it.approvedAt)})`),
      it.postedBy && h('div', { class: 'sub' }, `등록 기록: ${it.postedBy} (${when(it.postedAt)})`),
      h('div', { class: 'acts' }, ...ok(
        !posted && it.status !== 'approved' && act('✅ 승인', 'p', async () => { Object.assign(it, await patch({ finalText: ta.value, status: 'approved', force: force.checked })); filter = 'approved'; draw(); }),
        !posted && it.status !== 'hold' && act('⏸ 보류', '', async () => { Object.assign(it, await patch({ status: 'hold' })); draw(); }),
        !posted && act('🔄 다시 만들기', '', async (b) => { b.textContent = '만드는 중…'; Object.assign(it, await patch({ regenerate: true })); draw(); }),
        it.status === 'approved' && act('📋 답글 복사', 'p', async (b) => copy(it.finalText, b)),
        it.status === 'approved' && act('네이버에 등록했어요', '', async () => { Object.assign(it, await patch({ status: 'posted' })); filter = 'posted'; draw(); toast('등록 기록을 남겼어요'); }),
        posted && act('📋 복사', '', async (b) => copy(it.finalText, b)),
        !posted && act('삭제', 'w', async () => {
          let yes = true; try { yes = window.confirm('이 항목을 삭제할까요? 리뷰 원문도 함께 지워져요.'); } catch { /* 팝업이 막힌 환경 */ }
          if (!yes) return; await api('DELETE', '/api/herb/naver/' + it.id); items = items.filter((x) => x !== it); draw();
        })), msg));
  }

  function draw() {
    const F = { todo, approved: (x) => x.status === 'approved', posted: (x) => x.status === 'posted', all: () => true };
    const n = (k) => items.filter(F[k]).length;
    const tabs = h('div', { class: 'seg', style: 'margin:10px 0' }, [['todo', `검토 대기 (${n('todo')})`], ['approved', `승인·등록 전 (${n('approved')})`], ['posted', `등록 완료 (${n('posted')})`], ['all', '전체']].map(([k, l]) =>
      h('button', { type: 'button', class: filter === k ? 'on' : '', onclick: () => { filter = k; draw(); } }, l)));
    const shown = items.filter(F[filter]);
    root.replaceChildren(addBox(), tabs, ...(shown.length ? shown.map((x) => card(x)) : [h('p', { class: 'empty' }, loaded ? '해당하는 항목이 없어요.' : '불러오는 중…')]),
      h('p', { class: 'sub', style: 'margin-top:14px' }, '※ 네이버는 리뷰를 자동으로 가져오거나 답글을 대신 올려주는 공식 API를 제공하지 않아요. "붙여넣기 → 승인 → 복사 → 네이버 사장님 화면에서 등록" 순서로 쓰고, 등록 후 "등록했어요"를 눌러 기록(중복 방지)해요. 자동 검토는 참고용이며 의료광고 적합성의 최종 판단은 원장님·전문가 몫이에요.'));
  }

  window.HerbNaver = {
    init(deps) { ({ api, toast, me } = deps); },
    el() { if (!loaded) { draw(); refresh(); } return root; },
    refresh: () => refresh(true),
    pending: () => items.filter(todo).length,
  };
})();
