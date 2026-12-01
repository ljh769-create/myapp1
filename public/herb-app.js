// 한약 진행 관리 (직원용 화면)
(() => {
  const $app = document.getElementById('app');
  const LS = { token: 'herbToken', me: 'herbMe' };
  let S = { orders: [], stock: [], staff: [], statuses: {}, next: {} };
  let tab = 'board';
  let q = '';
  let showSent = false;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const me = () => localStorage.getItem(LS.me) || '';
  const fmt = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const isToday = (iso) => iso && new Date(iso).toDateString() === new Date().toDateString();
  const packs = () => S.stock.filter((x) => x.cat === '포장재');
  const low = () => S.stock.filter((x) => x.min > 0 ? x.qty <= x.min : x.qty <= 0);
  // 조제/발송 때 쓴 포장재 입력칸 (직전에 쓴 값을 기억)
  const USE_KEY = (kind) => 'herbUse_' + kind;
  function useHTML(kind, defaults) {
    const saved = JSON.parse(localStorage.getItem(USE_KEY(kind)) || '{}');
    const items = packs();
    if (!items.length) return '';
    return `<div class="f"><span>사용한 포장재 (재고에서 자동 차감)</span><div class="uses">${items.map((x) => {
      const v = saved[x.id] ?? defaults(x) ?? '';
      return `<label class="use"><em>${esc(x.name)}</em><input type="number" min="0" inputmode="numeric" data-use="${x.id}" value="${esc(v)}"><small>${esc(x.unit)} · 남은 ${x.qty}</small></label>`;
    }).join('')}</div></div>`;
  }
  function readUse(el, kind) {
    const use = [], keep = {};
    el.querySelectorAll('[data-use]').forEach((i) => { keep[i.dataset.use] = i.value; const q = Number(i.value); if (q > 0) use.push({ id: i.dataset.use, qty: q }); });
    localStorage.setItem(USE_KEY(kind), JSON.stringify(keep));
    return use;
  }
  const roundTxt = (o) => (o.round ? `${o.round}${o.total ? '/' + o.total : '회차'}` : '');

  function toast(msg, err) {
    document.querySelectorAll('.toast').forEach((x) => x.remove());
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' e' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), err ? 4500 : 2200);
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (localStorage.getItem(LS.token) || ''),
        'X-Staff': encodeURIComponent(me()),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { localStorage.removeItem(LS.token); render(); throw new Error('다시 로그인해 주세요.'); }
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.blob();
    if (!res.ok) { const e = new Error(data.error || '오류가 났어요.'); e.data = data; e.status = res.status; throw e; }
    return data;
  }

  async function load() {
    try { S = await api('GET', '/api/herb/state'); if (!document.querySelector('.sheet')) render(); openPending(); } catch (e) { if (localStorage.getItem(LS.token)) toast(e.message, true); }
  }

  // ---------- 화면 ----------
  function render() {
    if (!localStorage.getItem(LS.token)) return renderLogin();
    if (!me()) return renderPickMe();
    const counts = Object.fromEntries(Object.keys(S.statuses).map((k) => [k, S.orders.filter((o) => o.status === k).length]));
    $app.innerHTML = `
      <div class="hw">
        <div class="htop">
          <h1>🌿 한약 진행</h1>
          <div class="me">지금 사용자: <b>${esc(me())}</b> · <a href="#" data-a="whoami">바꾸기</a></div>
        </div>
        <div class="htabs">
          ${[['board', `진행판`], ['today', '오늘 요약(단톡용)'], ['stock', '상비 재고'], ['herbs', '약재·처방'], ['settings', '설정']]
            .map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
        </div>
        <div id="body"></div>
      </div>
      ${tab === 'board' ? '<button class="fab" data-a="new">＋ 새 한약</button>' : ''}`;
    const body = $app.querySelector('#body');
    if (tab === 'board') body.innerHTML = boardHTML(counts);
    if (tab === 'today') body.innerHTML = todayHTML();
    if (tab === 'stock') body.innerHTML = stockHTML();
    if (tab === 'herbs') { body.innerHTML = herbsHTML(); bindHerbs(body); }
    if (tab === 'settings') body.innerHTML = settingsHTML();
    const s = body.querySelector('.search');
    if (s) { s.value = q; s.oninput = () => { q = s.value.trim(); const pos = s.selectionStart; render(); const n = $app.querySelector('.search'); n.focus(); n.setSelectionRange(pos, pos); }; }
  }

  function renderLogin() {
    $app.innerHTML = `
      <div class="loginbox">
        <h1>🌿 한약 진행</h1>
        <p class="lead">직원 공용 비밀번호를 입력하세요.</p>
        <form id="lf">
          <label class="f"><input type="password" name="pw" autocomplete="current-password" placeholder="비밀번호" required></label>
          <div class="err" id="le"></div>
          <button class="ab p" style="width:100%;min-height:50px;font-size:17px">들어가기</button>
        </form>
      </div>`;
    $app.querySelector('#lf').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const { token } = await api('POST', '/api/herb/login', { password: e.target.pw.value });
        localStorage.setItem(LS.token, token);
        await load();
        render();
      } catch (err) { $app.querySelector('#le').textContent = err.message; }
    };
  }

  function renderPickMe() {
    $app.innerHTML = `
      <div class="loginbox">
        <h1>누구세요?</h1>
        <p class="lead">조제·발송 기록에 이 이름이 남습니다. 이 휴대폰은 본인만 쓰세요.</p>
        <div class="seg" style="margin:16px 0">
          ${S.staff.map((n) => `<button data-me="${esc(n)}">${esc(n)}</button>`).join('')}
        </div>
        <p class="hint">이름이 없으면 <b>설정</b>에서 추가할 수 있어요. 먼저 아무 이름이나 골라 들어간 뒤 바꿔 주세요.</p>
      </div>`;
  }

  // ---------- 진행판 ----------
  const COLS = ['need_rx', 'rx_ready', 'compounding', 'done', 'recall', 'hold'];
  const match = (o) => !q || [o.patient, o.formula, o.note, o.assignee, o.location].some((v) => (v || '').includes(q));

  function boardHTML(counts) {
    const sent = S.orders.filter((o) => o.status === 'sent' && match(o)).sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));
    const lw = low();
    const hl = (S.herbs || []).filter((h) => h.use !== false && h.proper > 0 && h.qty < h.proper);
    return `
      ${hl.length ? `<div class="warnbox" data-tab="herbs" style="cursor:pointer">🌿 <b>약재 적정재고 미달 ${hl.length}종</b> — ${hl.slice(0, 8).map((h) => esc(h.name)).join(', ')}${hl.length > 8 ? ' 외' : ''}</div>` : ''}
      ${lw.length ? `<div class="warnbox" data-tab="stock" style="cursor:pointer">⚠ <b>재고 부족 — 주문/제작 필요</b><br>${lw.map((x) => `${esc(x.name)} ${x.qty}${esc(x.unit)}${x.min ? ` (최소 ${x.min})` : ''}`).join(' · ')}</div>` : ''}
      <div class="rule"><b>규칙</b> ① 조제 전에 <b>조제 시작</b>을 눌러 내 이름을 건다 ② 처방전 없으면 조제 버튼이 안 나온다 ③ <b>조제완료</b>(보관 위치 기록)가 된 약만 발송할 수 있다</div>
      <input class="search" type="search" placeholder="환자 이름·처방·메모 검색">
      <div class="cols">
        ${COLS.filter((k) => k !== 'hold' && k !== 'recall' || counts[k]).map((k) => {
          const list = S.orders.filter((o) => o.status === k && match(o)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
          return `<div class="col ${k}"><h2>${esc(S.statuses[k])} <span>${list.length}</span></h2>
            ${list.map(cardHTML).join('') || '<div class="empty">없음</div>'}</div>`;
        }).join('')}
      </div>
      <p style="margin-top:18px"><button class="ab" data-a="togglesent">${showSent ? '▲ 발송·수령 완료 숨기기' : `▼ 발송·수령 완료 보기 (${sent.length})`}</button></p>
      ${showSent ? `<div class="cols"><div class="col sent">${sent.slice(0, 100).map(cardHTML).join('') || '<div class="empty">없음</div>'}</div></div>` : ''}`;
  }

  function cardHTML(o) {
    const same = S.orders.filter((x) => x.id !== o.id && x.patient === o.patient && x.round === o.round && x.round && x.status !== 'sent');
    const mine = o.assignee === me();
    let acts = '';
    const b = (to, label, cls = '') => `<button class="ab ${cls}" data-move="${o.id}" data-to="${to}">${label}</button>`;
    switch (o.status) {
      case 'need_rx': acts = b('rx_ready', '처방전 받음', 'p') + b('hold', '보류'); break;
      case 'rx_ready': acts = b('compounding', '조제 시작 (내가 함)', 'p') + b('need_rx', '처방전 없음'); break;
      case 'compounding':
        acts = mine ? b('done', '조제완료', 'p') + b('rx_ready', '조제 취소') : b('done', `${esc(o.assignee)}님 대신 완료처리`);
        break;
      case 'done': acts = b('sent', o.delivery === '택배' ? '택배 발송함' : '환자 수령함', 'p') + b('hold', '보류'); break;
      case 'sent': acts = b('recall', '회수 필요', 'w'); break;
      case 'hold': acts = b('need_rx', '처방전 필요로') + b('rx_ready', '처방전 받음으로') + b('done', '조제완료로'); break;
      case 'recall': acts = b('done', '회수함 → 보관', 'p') + b('need_rx', '처방전 필요로') + b('hold', '보류'); break;
    }
    return `<div class="hcard ${o.status}">
      <div><a href="#" class="nm" data-open="${o.id}">${esc(o.patient)}</a><span class="rd">${esc(roundTxt(o))}</span>
        <span class="badge">${esc(o.kind)}</span><span class="badge">${esc(o.delivery)}</span>
        ${same.length ? '<span class="badge r">⚠ 같은 회차 중복</span>' : ''}</div>
      <div class="meta">${esc(o.formula || '처방 미기재')}${rxSummary(o) ? ' · ' + esc(rxSummary(o)) : ''}${o.location ? ' · 📦 ' + esc(o.location) : ''} · ${fmt(o.updatedAt)}</div>
      ${o.assignee ? `<div class="who">조제: <b>${esc(o.assignee)}</b></div>` : ''}
      ${o.status === 'sent' ? `<div class="who">${esc(o.delivery)} ${fmt(o.sentAt)} · ${esc(o.history[o.history.length - 1]?.by || '')}</div>` : ''}
      ${o.note ? `<div class="note">${esc(o.note)}</div>` : ''}
      <div class="acts">${acts}</div>
    </div>`;
  }

  // ---------- 오늘 요약 ----------
  function summaryText() {
    const d = new Date();
    const wd = '일월화수목금토'[d.getDay()];
    const by = (k) => S.orders.filter((o) => o.status === k);
    const line = (o, extra = '') => `${o.patient} ${roundTxt(o)}${o.formula ? ' ' + o.formula : ''}${rxSummary(o) ? ' ' + rxSummary(o) : ''}${extra}`;
    const sec = (title, list) => `- ${title}\n${list.length ? list.join('\n') : '(없음)'}`;
    const sentToday = S.orders.filter((o) => o.status === 'sent' && isToday(o.sentAt));
    const madeToday = S.orders.filter((o) => o.history.some((h) => h.to === 'done' && isToday(h.at) && h.from === 'compounding'));
    return [
      `< ${String(d.getFullYear()).slice(2)}. ${d.getMonth() + 1}. ${d.getDate()}. ${wd} >`,
      '',
      sec('필요처방전', by('need_rx').map((o) => line(o, o.note ? ` → ${o.note}` : ''))),
      '',
      sec('처방전 받음 (조제 전)', by('rx_ready').map((o) => line(o))),
      '',
      sec('조제중', by('compounding').map((o) => line(o, ` (${o.assignee})`))),
      '',
      sec('오늘 조제완료', madeToday.map((o) => {
        const h = [...o.history].reverse().find((x) => x.to === 'done' && x.from === 'compounding');
        return line(o, ` - ${o.assignee || h?.by || ''} 조제`);
      })),
      '',
      sec('보관 중 (발송 대기)', by('done').map((o) => line(o, ` [${o.location}] ${o.delivery}`))),
      '',
      '------------------------------',
      '보낸약',
      '',
      sec('택배', sentToday.filter((o) => o.delivery === '택배').map((o) => line(o))),
      '',
      sec('직수/내원', sentToday.filter((o) => o.delivery !== '택배').map((o) => line(o))),
      ...(by('recall').length ? ['', sec('⚠ 회수 필요', by('recall').map((o) => line(o, o.note ? ` → ${o.note}` : '')))] : []),
      '',
      '------------------------------',
      '상비 탕약재고',
      S.stock.filter((s) => s.cat !== '포장재').map((s) => `${s.name} ${s.qty}`).join(' / '),
      '',
      '포장재',
      packs().map((s) => `${s.name} ${s.qty}${s.unit}`).join(' / '),
      ...(low().length ? ['', '⚠ 부족 (주문/제작 필요): ' + low().map((s) => `${s.name} ${s.qty}${s.unit}`).join(', ')] : []),
    ].join('\n');
  }
  function todayHTML() {
    return `<p class="sub">매일 손으로 복사하던 단톡방 양식을 앱이 대신 만들어요. 복사해서 단톡방에 붙여넣기만 하세요.</p>
      <p><button class="ab p" data-a="copy">📋 복사하기</button></p>
      <pre class="sum">${esc(summaryText())}</pre>`;
  }

  // ---------- 재고 ----------
  function stockHTML() {
    const row = (s) => {
      const isLow = s.min > 0 ? s.qty <= s.min : s.qty <= 0;
      return `<tr class="${isLow ? 'lowrow' : ''}">
        <td><b>${esc(s.name)}</b>${isLow ? ' <span class="badge r">부족</span>' : ''}<br><small style="color:var(--mut)">최소 ${s.min || '-'} ${esc(s.unit)} · <a href="#" data-stockmin="${s.id}">최소 설정</a></small></td>
        <td><div class="qty"><button class="ab" data-stock="${s.id}" data-d="-1">−</button><b class="${s.qty <= 0 ? 'zero' : ''}">${s.qty}</b><button class="ab" data-stock="${s.id}" data-d="1">＋</button></div>
          <div class="acts" style="margin-top:4px"><button class="ab" data-stockin="${s.id}">입고</button><button class="ab" data-stockset="${s.id}">실사</button></div></td>
        <td style="font-size:13px;color:var(--mut)">${s.updatedAt ? fmt(s.updatedAt) + '<br>' + esc(s.by) : '-'}</td></tr>`;
    };
    const table = (title, list) => `<h3 style="margin:16px 4px 8px">${title}</h3><table class="tbl"><tr><th>품목</th><th>수량</th><th>최근</th></tr>${list.map(row).join('') || '<tr><td colspan="3" class="empty">없음</td></tr>'}</table>`;
    return `<p class="sub">파우치·박스는 <b>조제완료/택배 발송 때 입력한 만큼 자동으로 빠져요.</b> 새로 들어오면 <b>입고</b>, 직접 세어 맞출 땐 <b>실사</b>. 최소 수량 아래로 내려가면 진행판 맨 위에 경고가 떠요.</p>
      ${table('📦 포장재', S.stock.filter((x) => x.cat === '포장재'))}
      ${table('🍵 상비 탕약', S.stock.filter((x) => x.cat !== '포장재'))}
      <p><button class="ab" data-a="addstock">＋ 품목 추가</button></p>
      <h3 style="margin:16px 4px 8px">최근 재고 변동</h3>
      <div class="hist">${(S.stockLog || []).slice(0, 40).map((l) => `<div><time>${fmt(l.at)}</time><b>${esc(l.by)}</b> ${esc(l.name)} ${l.delta > 0 ? '+' : ''}${l.delta} → ${l.after} · ${esc(l.reason)}</div>`).join('') || '<div class="empty">기록 없음</div>'}</div>`;
  }

  // ---------- 약재·처방 ----------
  const findRecipe = (name) => { const n = (name || '').replace(/\s/g, ''); return n ? (S.recipes || []).find((r) => r.name.replace(/\s/g, '') === n) : null; };
  const herbByName = (n) => (S.herbs || []).find((h) => h.name === n);
  function herbDeductHTML(o) {
    const rc = o.items?.length ? { name: o.formula || '개별처방', items: o.items } : findRecipe(o.formula);
    if (!rc) return `<div class="hint">처방 상세에 약재가 없고, 처방 목록에 '${esc(o.formula || '-')}'가 없어 약재는 차감되지 않아요.</div>`;
    if (!o.cheop) return '<div class="hint">첩수가 없어 약재는 차감되지 않아요. (카드 이름을 눌러 첩수 입력)</div>';
    if (o.herbsDeducted) return '<div class="hint">이 카드는 이미 약재를 차감했어요.</div>';
    return `<label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="dh" checked style="width:auto"> 약재 자동 차감: ${esc(rc.name)} × ${o.cheop}첩</label>
      <div class="hint" style="margin-top:-6px">${rc.items.map((i) => { const h = herbByName(i.herb); return `${esc(i.herb)} ${+(i.dose * o.cheop).toFixed(2)}${h ? esc(h.unit) : 'g <b style="color:#b3261e">(미등록)</b>'}`; }).join(' · ')}</div>`;
  }
  let hq = '', showRecipes = false;
  function herbsHTML() {
    const hs = (S.herbs || []).filter((h) => !hq || h.name.includes(hq)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const rcs = (S.recipes || []).filter((r) => !hq || r.name.includes(hq) || r.items.some((i) => i.herb.includes(hq)));
    const isLow = (h) => h.proper > 0 && h.qty < h.proper;
    return `<p class="sub">차트에서 뽑은 <b>약재 재고 엑셀</b>과 <b>처방 구성 엑셀</b>을 올리면 한 번에 맞춰져요. 인수인계 때마다 다시 올려도 됩니다 (올리기 전에 바뀌는 내용을 보여줘요). 조제완료 때 <b>처방 × 첩수</b>만큼 약재가 자동으로 빠져요.</p>
      <div class="acts" style="margin-bottom:10px">
        <button class="ab p" data-import="herbs">📥 약재 재고 엑셀 올리기</button>
        <button class="ab p" data-import="recipes">📥 처방 구성 엑셀 올리기</button>
        <input type="file" id="impfile" accept=".xlsx,.csv,.txt" hidden>
      </div>
      <input class="search" id="hq" type="search" placeholder="약재·처방 검색" value="${esc(hq)}">
      <h3 style="margin:12px 4px 8px">🌿 약재 ${S.herbs?.length || 0}종 ${(S.herbs || []).filter(isLow).length ? `<span class="badge r">미달 ${(S.herbs || []).filter(isLow).length}</span>` : ''}</h3>
      <table class="tbl"><tr><th>약재</th><th>재고</th><th>적정</th><th></th></tr>
        ${hs.map((h) => `<tr class="${isLow(h) ? 'lowrow' : ''}"><td><b>${esc(h.name)}</b>${h.use === false ? ' <small style="color:var(--mut)">(미사용)</small>' : ''}</td>
          <td><b class="${h.qty < 0 ? 'zero' : ''}">${h.qty}</b>${esc(h.unit)}</td><td>${h.proper || '-'}</td>
          <td><div class="acts" style="margin:0"><button class="ab" data-hin="${h.id}">입고</button><button class="ab" data-hset="${h.id}">실사</button><button class="ab" data-hmin="${h.id}">적정</button></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">아직 없어요. 엑셀을 올려 주세요.</td></tr>'}
      </table>
      <h3 style="margin:16px 4px 8px">📜 처방 ${S.recipes?.length || 0}개 <button class="ab" data-a="togglerc">${showRecipes || hq ? '접기' : '펼치기'}</button></h3>
      ${showRecipes || hq ? rcs.slice(0, 300).map((r) => `<div class="hcard"><b>${esc(r.name)}</b> <span class="badge">${r.items.length}종</span>
        <div class="meta">${r.items.map((i) => `${esc(i.herb)} ${i.dose}${herbByName(i.herb) ? '' : '<b style="color:#b3261e">?</b>'}`).join(' · ')}</div></div>`).join('') : ''}
      <h3 style="margin:16px 4px 8px">최근 약재 변동</h3>
      <div class="hist">${(S.herbLog || []).slice(0, 40).map((l) => `<div><time>${fmt(l.at)}</time><b>${esc(l.by)}</b> ${esc(l.name)} ${l.delta > 0 ? '+' : ''}${l.delta} → ${l.after} · ${esc(l.reason)}</div>`).join('') || '<div class="empty">기록 없음</div>'}</div>`;
  }
  function bindHerbs(body) {
    const s = body.querySelector('#hq');
    s.oninput = () => { hq = s.value.trim(); const pos = s.selectionStart; render(); const n = $app.querySelector('#hq'); n.focus(); n.setSelectionRange(pos, pos); };
    const fi = body.querySelector('#impfile');
    body.querySelectorAll('[data-import]').forEach((b) => (b.onclick = () => { fi.dataset.kind = b.dataset.import; fi.value = ''; fi.click(); }));
    fi.onchange = async () => {
      const file = fi.files[0]; if (!file) return;
      try {
        const rows = (await window.readSheetFile(file)).map((r) => r.map((c) => String(c ?? '').trim()));
        fi.dataset.kind === 'herbs' ? previewHerbs(rows) : previewRecipes(rows);
      } catch (e) { toast(e.message, true); }
    };
  }
  // 머리글 줄 찾기: 위쪽 20줄 안에서 조건에 맞는 줄
  function findHeader(rows, test) {
    for (let i = 0; i < Math.min(rows.length, 20); i++) if (test(rows[i].map((c) => c.replace(/\s/g, '')))) return i;
    return -1;
  }
  const col = (hdr, ...res) => { for (const re of res) { const i = hdr.findIndex((h) => re.test(h)); if (i >= 0) return i; } return -1; };
  const toNum = (v) => { const n = Number(String(v).replace(/[,\s]/g, '')); return v !== '' && Number.isFinite(n) ? n : null; };

  function previewHerbs(rows) {
    const hi = findHeader(rows, (r) => r.some((c) => /^(약재명|약재|본초명|품명)$/.test(c)));
    if (hi < 0) return toast('머리글(약재명)을 찾지 못했어요. 첫 줄에 "약재명" 칸이 있는 엑셀인지 확인해 주세요.', true);
    const hdr = rows[hi].map((c) => c.replace(/\s/g, ''));
    const ci = {
      name: col(hdr, /^약재명$/, /^약재$/, /^품명$/, /^본초명$/),
      qty: col(hdr, /^(오늘재고|현재고|현재재고|재고량|재고수량|재고)$/),
      proper: col(hdr, /^적정재고$/, /적정/),
      unit: col(hdr, /^단위$/),
      price: col(hdr, /입고평균단가/, /평균단가/, /^단가$/),
      use: col(hdr, /^사용(여부)?$/),
    };
    const data = rows.slice(hi + 1).filter((r) => r[ci.name]).map((r) => ({
      name: r[ci.name], qty: ci.qty >= 0 ? toNum(r[ci.qty]) : null, proper: ci.proper >= 0 ? toNum(r[ci.proper]) : null,
      unit: ci.unit >= 0 ? r[ci.unit] : '', price: ci.price >= 0 ? toNum(r[ci.price]) : null,
      use: ci.use >= 0 ? !/^(n|아니오|미사용|x)$/i.test(r[ci.use]) : undefined,
    }));
    if (!data.length) return toast('가져올 약재가 없어요.', true);
    const isNew = (d) => !herbByName(d.name);
    const changed = data.filter((d) => !isNew(d) && d.qty != null && d.qty !== herbByName(d.name).qty);
    const found = Object.entries(ci).filter(([, v]) => v >= 0).map(([k, v]) => `${{ name: '약재명', qty: '재고', proper: '적정재고', unit: '단위', price: '단가', use: '사용' }[k]}←"${rows[hi][v]}"`).join(', ');
    sheet(`<h3>약재 재고 가져오기 확인</h3>
      <p class="sub">읽은 칸: ${esc(found)}${ci.qty < 0 ? '<br><b style="color:#b3261e">재고 칸을 못 찾았어요 — 목록과 적정재고만 들어갑니다.</b>' : ''}</p>
      <p>총 <b>${data.length}</b>종 · 새 약재 <b>${data.filter(isNew).length}</b> · 재고 숫자 바뀜 <b>${changed.length}</b></p>
      <table class="tbl"><tr><th>약재</th><th>지금</th><th>엑셀</th><th>적정</th></tr>
        ${data.slice(0, 300).map((d) => { const h = herbByName(d.name); return `<tr class="${!h ? '' : h.qty !== d.qty && d.qty != null ? 'lowrow' : ''}"><td>${esc(d.name)}${!h ? ' <span class="badge">새로</span>' : ''}</td><td>${h ? h.qty : '-'}</td><td><b>${d.qty ?? '-'}</b> ${esc(d.unit)}</td><td>${d.proper ?? '-'}</td></tr>`; }).join('')}
      </table>
      <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sync" checked style="width:auto"> 현재 재고를 엑셀 숫자로 맞추기 (끄면 목록·적정재고·단가만 갱신)</label>
      <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok">가져오기</button></div>`, (el) => {
      el.querySelector('#ok').onclick = async () => {
        try { const r = await api('POST', '/api/herb/herbs/import', { rows: data, syncQty: el.querySelector('#sync').checked }); el.remove(); toast(`약재 ${r.added}종 추가, ${r.updated}종 갱신`); load(); }
        catch (e) { toast(e.message, true); }
      };
    });
  }

  function previewRecipes(rows) {
    const hi = findHeader(rows, (r) => r.some((c) => /^(처방명|처방)$/.test(c)));
    if (hi < 0) return toast('머리글(처방명)을 찾지 못했어요.', true);
    const hdr = rows[hi].map((c) => c.replace(/\s/g, ''));
    const ci = {
      name: col(hdr, /^처방명$/, /^처방$/),
      herb: col(hdr, /^약재명$/, /^약재$/, /^본초명$/),
      dose: col(hdr, /1첩/, /첩당/, /^용량/, /^중량/, /^(g|량|수량)$/),
      comp: col(hdr, /구성/, /조성/, /^내용$/),
    };
    const map = new Map();
    let cur = '';
    for (const r of rows.slice(hi + 1)) {
      if (r[ci.name]) cur = r[ci.name];
      if (!cur) continue;
      if (!map.has(cur)) map.set(cur, []);
      if (ci.herb >= 0 && r[ci.herb] && ci.dose >= 0) {
        const d = toNum(r[ci.dose]); if (d > 0) map.get(cur).push({ herb: r[ci.herb], dose: d });
      } else if (ci.comp >= 0 && r[ci.comp]) {
        // "감초 4, 당귀 8g" 같은 한 칸짜리 구성
        for (const m of r[ci.comp].matchAll(/([가-힣A-Za-z()]+)\s*([\d.]+)\s*g?/g)) map.get(cur).push({ herb: m[1], dose: Number(m[2]) });
      }
    }
    const recipes = [...map].map(([name, items]) => ({ name, items })).filter((r) => r.items.length);
    if (!recipes.length) return toast('처방 구성을 읽지 못했어요. "처방명 / 약재명 / 1첩 용량" 칸이 있는지 확인해 주세요.', true);
    const unknown = [...new Set(recipes.flatMap((r) => r.items.map((i) => i.herb)).filter((h) => !herbByName(h)))];
    sheet(`<h3>처방 구성 가져오기 확인</h3>
      <p>처방 <b>${recipes.length}</b>개 · 새 처방 <b>${recipes.filter((r) => !findRecipe(r.name)).length}</b> · 기존 처방은 구성이 엑셀 내용으로 바뀝니다.</p>
      ${unknown.length ? `<div class="warnbox">약재 목록에 없는 이름 ${unknown.length}개: ${unknown.slice(0, 30).map(esc).join(', ')}${unknown.length > 30 ? ' …' : ''}<br>약재 엑셀을 먼저 올리거나 이름을 맞춰야 이 약재는 자동 차감돼요.</div>` : '<p>✅ 모든 약재가 약재 목록과 맞아요.</p>'}
      ${recipes.slice(0, 15).map((r) => `<div class="hcard"><b>${esc(r.name)}</b> <span class="badge">${r.items.length}종</span><div class="meta">${r.items.map((i) => `${esc(i.herb)} ${i.dose}`).join(' · ')}</div></div>`).join('')}
      ${recipes.length > 15 ? `<p class="hint">…외 ${recipes.length - 15}개</p>` : ''}
      <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok">가져오기</button></div>`, (el) => {
      el.querySelector('#ok').onclick = async () => {
        try { const r = await api('POST', '/api/herb/recipes/import', { recipes }); el.remove(); toast(`처방 ${r.added}개 추가, ${r.updated}개 갱신`); load(); }
        catch (e) { toast(e.message, true); }
      };
    });
  }

  // ---------- 설정 ----------
  function settingsHTML() {
    return `<div class="panel" style="background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px">
        <h3>직원 이름</h3>
        <p class="sub">쉼표로 구분해서 적으세요.</p>
        <input id="staffin" class="search" value="${esc(S.staff.join(', '))}">
        <button class="ab p" data-a="savestaff">저장</button>
      </div>
      <p><a class="ab p" href="/herb-link.html" style="display:inline-block;text-decoration:none">🔗 오케이차트 연결 버튼 설치</a></p>
      <p><button class="ab" data-a="csv">⬇ 전체 목록 엑셀(CSV) 받기</button></p>
      <p><button class="ab w" data-a="logout">로그아웃</button></p>`;
  }

  // ---------- 시트(팝업) ----------
  function sheet(html, onMount) {
    const el = document.createElement('div');
    el.className = 'sheet';
    el.innerHTML = `<div class="in">${html}</div>`;
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) el.remove(); });
    document.body.appendChild(el);
    onMount && onMount(el);
    return el;
  }
  const segHTML = (name, opts, val) => `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(v) === String(val) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  function bindSeg(el) {
    el.querySelectorAll('[data-seg]').forEach((g) => g.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      g.dispatchEvent(new Event('change'));
    }));
  }
  const segVal = (el, name) => el.querySelector(`[data-seg="${name}"] .on`)?.dataset.v;

  // ---------- 처방 상세 (차트 처방 화면과 같은 항목) ----------
  const itemsToText = (items) => (items || []).map((i) => `${i.herb} ${i.dose}`).join(' ');
  const parseItems = (t) => [...String(t || '').matchAll(/([가-힣A-Za-z()]+)\s*([\d.]+)\s*g?/g)].map((m) => ({ herb: m[1], dose: Number(m[2]) })).filter((i) => i.dose > 0);
  const rxSummary = (o) => (o.cheop ? `${o.cheop}첩${o.packs ? `, ${o.packs}팩` : ''}${o.packsPerDay || o.days || o.cc ? ` (${[o.packsPerDay && `1일${o.packsPerDay}팩`, o.days && `${o.days}일`, o.cc && `${o.cc}cc`].filter(Boolean).join(', ')})` : ''}` : '');
  function rxHTML(o = {}, open = false) {
    return `<details class="rxbox" ${open ? 'open' : ''}><summary>📜 처방 상세 <small>(약재·팩수·복용법 — 처방전 출력과 약재 차감에 쓰여요)</small></summary>
      <label class="f"><span>약재 (1첩 g) — 차트처럼 입력: 인삼 4 당귀 5 감초 6</span><textarea name="itemsText" rows="2" placeholder="예: 숙지황 4 천궁 4 당귀 4 백작약 4">${esc(itemsToText(o.items))}</textarea></label>
      <div class="rxgrid"></div>
      <div class="two">
        <label class="f"><span>1일 팩</span><input name="packsPerDay" type="number" inputmode="numeric" value="${o.packsPerDay ?? ''}"></label>
        <label class="f"><span>복용일</span><input name="days" type="number" inputmode="numeric" value="${o.days ?? ''}"></label>
      </div>
      <div class="two">
        <label class="f"><span>팩수</span><input name="packs" type="number" inputmode="numeric" value="${o.packs ?? ''}"></label>
        <label class="f"><span>1팩 용량(cc)</span><input name="cc" type="number" inputmode="numeric" value="${o.cc ?? ''}"></label>
      </div>
      <div class="two">
        <label class="f"><span>복용법</span><input name="dosage" value="${esc(o.dosage || '')}" placeholder="예: (1/2) 하루3번"></label>
        <label class="f"><span>진단(항목)</span><input name="diag" value="${esc(o.diag || '')}" placeholder="예: 보약, 타박"></label>
      </div></details>`;
  }
  function bindRx(el, f) {
    const grid = el.querySelector('.rxgrid');
    let packsTouched = !!f.packs.value;
    const draw = () => {
      const items = parseItems(f.itemsText.value);
      const ch = Number(f.cheop.value) || 0;
      const sum = items.reduce((a, i) => a + i.dose, 0);
      grid.innerHTML = items.length ? `<table class="tbl"><tr><th>약재</th><th>1첩</th><th>${ch ? ch + '첩' : '총량'}</th><th>재고</th></tr>
        ${items.map((i) => { const h = herbByName(i.herb); const tot = +(i.dose * ch).toFixed(2); return `<tr class="${h && ch && h.qty < tot ? 'lowrow' : ''}"><td>${esc(i.herb)}${h ? '' : ' <b style="color:#b3261e">(미등록)</b>'}</td><td>${i.dose}g</td><td>${ch ? tot + 'g' : '-'}</td><td>${h ? h.qty + esc(h.unit) : '-'}</td></tr>`; }).join('')}
        <tr><th>${items.length}종</th><th>${+sum.toFixed(2)}g</th><th>${ch ? +(sum * ch).toFixed(1) + 'g' : ''}</th><th></th></tr></table>` : '';
    };
    const autoPacks = () => { if (!packsTouched && f.packsPerDay.value && f.days.value) f.packs.value = Number(f.packsPerDay.value) * Number(f.days.value); };
    f.packs.addEventListener('input', () => { packsTouched = true; });
    f.packsPerDay.addEventListener('input', autoPacks); f.days.addEventListener('input', autoPacks);
    f.itemsText.addEventListener('input', draw); f.cheop.addEventListener('input', draw);
    // 처방 목록에서 고르면 기본 구성을 채움 (가미는 여기서 고치면 됨)
    f.formula.addEventListener('change', () => {
      const rc = findRecipe(f.formula.value);
      if (rc && !f.itemsText.value.trim()) { f.itemsText.value = itemsToText(rc.items); if (rc.cat && !f.diag.value) f.diag.value = rc.cat; el.querySelector('.rxbox').open = true; draw(); }
    });
    draw();
  }
  const readRx = (f) => ({
    items: parseItems(f.itemsText.value), packsPerDay: f.packsPerDay.value || null, days: f.days.value || null,
    packs: f.packs.value || null, cc: f.cc.value || null, dosage: f.dosage.value, diag: f.diag.value,
  });

  function openNew(pre = {}) {
    const chips = (name, list) => (list && list.length > 1 ? `<div class="seg cand" data-cand="${name}">${list.slice(0, 8).map((v) => `<button type="button">${esc(v)}</button>`).join('')}</div>` : '');
    sheet(`<h3>새 한약 카드</h3>
      ${pre.fromChart ? '<div class="warnbox" style="background:var(--gl);color:var(--gd)">차트 화면에서 읽어 왔어요. <b>이름·처방이 맞는지 확인</b>하고, 후보가 여러 개면 맞는 것을 눌러 주세요.</div>' : ''}
      <form id="nf">
        <label class="f"><span>환자 이름 *</span><input name="patient" required autocomplete="off" value="${esc(pre.patient || '')}"></label>${chips('patient', pre.patients)}
        <div id="dupwarn"></div>
        <label class="f"><span>처방</span><input name="formula" placeholder="예: 당귀수산" list="formulas" value="${esc(pre.formula || '')}"></label>${chips('formula', pre.formulas)}
        <datalist id="formulas">${[...(S.recipes || []).map((r) => r.name), ...S.stock.map((s) => s.name)].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="two">
          <label class="f"><span>이번 회차</span><input name="round" type="number" min="1" max="99" inputmode="numeric"></label>
          <label class="f"><span>총 회차</span><input name="total" type="number" min="1" max="99" inputmode="numeric" value="6"></label>
        </div>
        <label class="f"><span>첩수 (약재 자동 차감용)</span><input name="cheop" type="number" min="1" max="200" inputmode="numeric" placeholder="예: 20"></label>
        <div id="rcinfo" class="hint" style="margin-top:-4px"></div>
        ${rxHTML({ items: pre.items }, !!(pre.items && pre.items.length))}
        <div class="f"><span>처방전</span>${segHTML('rx', [['0', '아직 없음'], ['1', '받았음']], pre.fromChart ? '1' : '0')}</div>
        <div class="f"><span>구분</span>${segHTML('kind', [['비급여', '비급여'], ['자보', '자보'], ['기타', '기타']], '비급여')}</div>
        <div class="f"><span>받는 방법</span>${segHTML('delivery', [['택배', '택배'], ['직수', '직수'], ['내원', '내원']], '택배')}</div>
        <label class="f"><span>메모</span><textarea name="note" rows="2" placeholder="예: 전화로 지을 예정, 처방전 있는지 확인">${esc(pre.note || '')}</textarea></label>
        <div class="err" id="ne"></div>
        <div class="okrow"><button type="button" class="ab" data-close>취소</button><button class="ab p">만들기</button></div>
      </form>`, (el) => {
      bindSeg(el);
      const f = el.querySelector('#nf');
      const warn = () => {
        const nm = f.patient.value.trim();
        const list = nm ? S.orders.filter((o) => o.patient === nm && o.status !== 'sent') : [];
        el.querySelector('#dupwarn').innerHTML = list.length
          ? `<div class="warnbox">⚠ ${esc(nm)}님 진행 중 카드가 이미 있어요:<br>${list.map((o) => `${esc(roundTxt(o) || '회차 없음')} ${esc(o.formula)} — <b>${esc(S.statuses[o.status])}</b>`).join('<br>')}<br>새로 만들지 말고 기존 카드를 쓰세요.</div>` : '';
      };
      // 이미 진행했던 환자면 다음 회차·처방·받는 방법을 자동으로 채움
      const fillNext = () => {
        const nm = f.patient.value.trim();
        const past = S.orders.filter((o) => o.patient === nm).sort((a, b) => (b.round || 0) - (a.round || 0) || b.updatedAt.localeCompare(a.updatedAt))[0];
        if (!past) return;
        if (!f.round.value && past.round && (!past.total || past.round < past.total)) f.round.value = past.round + 1;
        if (past.total) f.total.value = past.total;
        if (!f.cheop.value && past.cheop) f.cheop.value = past.cheop;
        // 지난 회차 처방 그대로 이어받기 (가미 포함)
        if (!f.itemsText.value.trim() && past.items?.length) {
          f.itemsText.value = itemsToText(past.items);
          ['packsPerDay', 'days', 'packs', 'cc', 'dosage', 'diag'].forEach((k) => { if (past[k] != null && !f[k].value) f[k].value = past[k]; });
          f.itemsText.dispatchEvent(new Event('input'));
        }
        if (!f.formula.value && past.formula) f.formula.value = past.formula;
        const setSeg = (n, v) => el.querySelectorAll(`[data-seg="${n}"] button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v));
        setSeg('delivery', past.delivery); setSeg('kind', past.kind);
      };
      el.querySelectorAll('[data-cand]').forEach((g) => g.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        f[g.dataset.cand].value = b.textContent;
        g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        if (g.dataset.cand === 'patient') { warn(); fillNext(); }
      }));
      const rcInfo = () => {
        const rc = findRecipe(f.formula.value);
        el.querySelector('#rcinfo').innerHTML = f.formula.value ? (rc ? `✅ 등록된 처방: ${esc(rc.name)} (약재 ${rc.items.length}종)` : '⚠ 처방 목록에 없는 이름이에요. 약재 자동 차감이 안 됩니다.') : '';
      };
      f.formula.addEventListener('input', rcInfo); rcInfo();
      bindRx(el, f);
      f.patient.addEventListener('input', warn);
      f.patient.addEventListener('change', fillNext);
      if (f.patient.value) { warn(); fillNext(); }
      f.onsubmit = async (e) => {
        e.preventDefault();
        const body = {
          patient: f.patient.value, formula: f.formula.value, round: f.round.value || null, total: f.total.value || null, cheop: f.cheop.value || null, ...readRx(f),
          hasRx: segVal(el, 'rx') === '1', kind: segVal(el, 'kind'), delivery: segVal(el, 'delivery'), note: f.note.value,
        };
        try { await api('POST', '/api/herb/orders', body); el.remove(); toast('카드를 만들었어요'); load(); }
        catch (err) {
          if (err.status === 409 && err.data?.dupId) {
            el.querySelector('#ne').innerHTML = `${esc(err.message)}<br><button type="button" class="ab w" id="force">그래도 새로 만들기</button>`;
            el.querySelector('#force').onclick = async () => {
              try { await api('POST', '/api/herb/orders', { ...body, force: true }); el.remove(); load(); } catch (e2) { toast(e2.message, true); }
            };
          } else el.querySelector('#ne').textContent = err.message;
        }
      };
      if (!f.patient.value) f.patient.focus();
    });
  }

  // 차트 버튼(북마클릿)이 #new=... 으로 보낸 내용 받기. 주소 뒤 # 부분은 서버로 전송되지 않음
  let pendingNew = null;
  try {
    const m = location.hash.match(/^#new=(.+)$/);
    if (m) { pendingNew = { ...JSON.parse(decodeURIComponent(m[1])), fromChart: true }; history.replaceState(null, '', location.pathname); }
  } catch { pendingNew = null; }
  function openPending() {
    if (!pendingNew || !localStorage.getItem(LS.token) || !me() || !S.staff.length) return;
    const p = pendingNew; pendingNew = null;
    tab = 'board'; render();
    const clean = (a) => [...new Set((a || []).filter((x) => x != null).map((x) => String(x).trim()).filter(Boolean))];
    const patients = clean([p.patient, ...(p.patients || [])]);
    const formulas = clean([p.formula, ...(p.formulas || [])]);
    // 재고 목록에 있는 처방명을 우선
    formulas.sort((a, b) => S.stock.some((s) => s.name === b) - S.stock.some((s) => s.name === a));
    openNew({ fromChart: true, items: Array.isArray(p.items) ? p.items : [], patient: patients[0] || '', patients, formula: formulas[0] || '', formulas, note: p.chartNo ? `차트번호 ${p.chartNo}` : '' });
  }

  async function move(id, to) {
    const o = S.orders.find((x) => x.id === id);
    if (!o) return;
    const body = { to, version: o.version };
    if (to === 'done') {
      return sheet(`<h3>${esc(o.patient)} ${esc(roundTxt(o))} 조제완료</h3>
        ${o.status === 'compounding' && o.assignee && o.assignee !== me() ? `<div class="warnbox">${esc(o.assignee)}님이 조제중인 카드예요. 정말 완료된 걸 확인했나요?</div>` : ''}
        <label class="f"><span>보관 위치 *</span><input id="loc" value="${esc(o.location)}" placeholder="예: 냉동 A칸, 택배 선반"></label>
        <div class="seg" style="margin-bottom:6px">${['냉동', '냉장', '택배 선반', '데스크'].map((x) => `<button type="button" data-loc="${x}">${x}</button>`).join('')}</div>
        ${o.status === 'compounding' ? useHTML('done', () => '') : ''}
        ${o.status === 'compounding' ? herbDeductHTML(o) : ''}
        <label class="f"><span>메모 (선택)</span><input id="mn"></label>
        <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok">완료</button></div>`, (el) => {
        el.querySelectorAll('[data-loc]').forEach((b) => (b.onclick = () => { el.querySelector('#loc').value = b.dataset.loc; }));
        el.querySelector('#ok').onclick = async () => {
          try { await api('POST', `/api/herb/orders/${id}/move`, { ...body, location: el.querySelector('#loc').value, note: el.querySelector('#mn').value, use: readUse(el, 'done'), deductHerbs: el.querySelector('#dh') ? el.querySelector('#dh').checked : false }); el.remove(); toast('조제완료'); load(); }
          catch (e) { toast(e.message, true); if (e.status === 409) { el.remove(); load(); } }
        };
      });
    }
    if (to === 'sent') {
      // 잘못 보내는 사고 방지: 보내기 직전 한 번 더 확인
      return sheet(`<h3>보내기 전 확인</h3>
        <div class="warnbox" style="background:var(--gl);color:var(--gd)">
          환자: <b style="font-size:18px">${esc(o.patient)}</b><br>
          처방: <b>${esc(o.formula || '미기재')}</b> · 회차: <b>${esc(roundTxt(o) || '-')}</b><br>
          보관 위치: <b>${esc(o.location || '-')}</b> · 조제: ${esc(o.assignee || '-')}<br>
          방법: <b>${esc(o.delivery)}</b></div>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="chk" style="width:auto"> 약 봉투의 이름·처방이 위와 같은 것을 눈으로 확인했어요</label>
        ${o.delivery === '택배' ? useHTML('sent', (x) => (x.name === '택배 박스' ? 1 : '')) : ''}
        <label class="f"><span>메모 (송장번호 등)</span><input id="mn"></label>
        <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok" disabled>${o.delivery === '택배' ? '발송 완료' : '수령 완료'}</button></div>`, (el) => {
        const ok = el.querySelector('#ok');
        el.querySelector('#chk').onchange = (e) => { ok.disabled = !e.target.checked; };
        ok.onclick = async () => {
          try {
            const r = await api('POST', `/api/herb/orders/${id}/move`, { ...body, note: el.querySelector('#mn').value, use: o.delivery === '택배' ? readUse(el, 'sent') : [] });
            el.remove(); toast(r.nextCard ? `발송 완료 · ${o.patient}님 ${r.nextCard.round}회차 카드 자동 생성` : '발송 기록 완료'); load();
          }
          catch (e) { toast(e.message, true); if (e.status === 409) { el.remove(); load(); } }
        };
      });
    }
    let note = '';
    if (to === 'recall' || to === 'hold') {
      note = prompt(to === 'recall' ? '회수 사유를 적어 주세요 (예: 처방전 없이 발송됨)' : '보류 사유');
      if (note === null) return;
    }
    if (to === 'rx_ready' && o.status === 'compounding' && !confirm('조제를 취소하고 처방전 받음 상태로 돌릴까요?')) return;
    try { await api('POST', `/api/herb/orders/${id}/move`, { ...body, note }); toast(`${o.patient}님 → ${S.statuses[to]}`); load(); }
    catch (e) { toast(e.message, true); load(); }
  }

  // 처방전 출력: 차트 처방 화면의 가운데(처방전) 부분만. 받은 양식이 오면 이 틀만 바꾸면 됨
  function printRx(o) {
    const items = o.items || [];
    if (!items.length) return toast('처방 상세에 약재가 없어요. 카드를 눌러 약재를 입력해 주세요.', true);
    const ch = o.cheop || 0;
    const sum = items.reduce((a, i) => a + i.dose, 0);
    const d = new Date();
    const w = window.open('', '_blank');
    if (!w) return toast('팝업이 막혔어요. 브라우저에서 팝업을 허용해 주세요.', true);
    w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>처방전 ${esc(o.patient)}</title>
      <style>body{font-family:'Malgun Gothic',sans-serif;margin:24px;color:#111}h1{font-size:22px;text-align:center;margin:0 0 14px}
      table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border:1px solid #444;padding:6px 8px;font-size:14px}th{background:#eee}
      .r{text-align:right}.info td{border:1px solid #444}.foot{margin-top:18px;font-size:13px;color:#444}@media print{button{display:none}}</style></head><body>
      <h1>처 방 전</h1>
      <table class="info"><tr><th>환자</th><td>${esc(o.patient)}</td><th>회차</th><td>${esc(roundTxt(o) || '-')}</td><th>발행일</th><td>${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}</td></tr>
        <tr><th>처방명</th><td colspan="3">${esc(o.formula || '개별처방')}</td><th>진단</th><td>${esc(o.diag || '')}</td></tr>
        ${o.note ? `<tr><th>메모</th><td colspan="5">${esc(o.note)}</td></tr>` : ''}</table>
      <table><tr><th>No</th><th>약재</th><th class="r">1첩 용량</th><th class="r">${ch ? ch + '첩 총량' : '총량'}</th></tr>
        ${items.map((i, k) => `<tr><td>${k + 1}</td><td>${esc(i.herb)}</td><td class="r">${i.dose} g</td><td class="r">${ch ? +(i.dose * ch).toFixed(2) + ' g' : ''}</td></tr>`).join('')}
        <tr><th colspan="2">${items.length}종</th><th class="r">${+sum.toFixed(2)} g</th><th class="r">${ch ? +(sum * ch).toFixed(1) + ' g' : ''}</th></tr></table>
      <table><tr><th>수량</th><td>${ch || '-'} 첩</td><th>1일</th><td>${o.packsPerDay ?? '-'} 팩</td><th>복용일</th><td>${o.days ?? '-'} 일</td></tr>
        <tr><th>팩수</th><td>${o.packs ?? '-'} 팩</td><th>1팩 용량</th><td>${o.cc ?? '-'} cc</td><th>받는 방법</th><td>${esc(o.delivery)}</td></tr>
        <tr><th>복용법</th><td colspan="5">${esc(o.dosage || '')}</td></tr></table>
      <div class="foot">조제: ${esc(o.assignee || '')} &nbsp; 출력: ${esc(me())}</div>
      <p><button onclick="print()">인쇄</button></p></body></html>`);
    w.document.close();
    setTimeout(() => { try { w.print(); } catch {} }, 300);
  }

  function openDetail(id) {
    const o = S.orders.find((x) => x.id === id);
    if (!o) return;
    sheet(`<h3>${esc(o.patient)} <span class="badge">${esc(S.statuses[o.status])}</span></h3>
      <form id="ef">
        <div class="two">
          <label class="f"><span>환자 이름</span><input name="patient" value="${esc(o.patient)}"></label>
          <label class="f"><span>처방</span><input name="formula" value="${esc(o.formula)}"></label>
        </div>
        <div class="two">
          <label class="f"><span>회차</span><input name="round" type="number" value="${o.round ?? ''}"></label>
          <label class="f"><span>총 회차</span><input name="total" type="number" value="${o.total ?? ''}"></label>
        </div>
        <label class="f"><span>첩수</span><input name="cheop" type="number" value="${o.cheop ?? ''}"></label>
        ${rxHTML(o, true)}
        <div class="f"><span>구분</span>${segHTML('kind', [['비급여', '비급여'], ['자보', '자보'], ['기타', '기타']], o.kind)}</div>
        <div class="f"><span>받는 방법</span>${segHTML('delivery', [['택배', '택배'], ['직수', '직수'], ['내원', '내원']], o.delivery)}</div>
        <label class="f"><span>보관 위치</span><input name="location" value="${esc(o.location)}"></label>
        <label class="f"><span>메모</span><textarea name="note" rows="2">${esc(o.note)}</textarea></label>
        <div class="okrow"><button type="button" class="ab" data-close>닫기</button><button class="ab p">수정 저장</button></div>
      </form>
      <h4 style="margin:18px 0 6px">기록</h4>
      <div class="hist">${[...o.history].reverse().map((h) => `<div><time>${fmt(h.at)}</time><b>${esc(h.by)}</b> ${h.from && h.from !== h.to ? esc(S.statuses[h.from]) + ' → ' : ''}${esc(S.statuses[h.to])}${h.note ? ' · ' + esc(h.note) : ''}</div>`).join('')}</div>
      <p><button class="ab p" id="print">🖨 처방전 출력</button></p>
      ${['need_rx', 'rx_ready'].includes(o.status) ? '<p><button class="ab w" id="del">잘못 만든 카드 삭제</button></p>' : ''}`, (el) => {
      bindSeg(el);
      const f = el.querySelector('#ef');
      bindRx(el, f);
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('PATCH', `/api/herb/orders/${id}`, {
            version: o.version, patient: f.patient.value, formula: f.formula.value, round: f.round.value || null, total: f.total.value || null, cheop: f.cheop.value || null, ...readRx(f),
            kind: segVal(el, 'kind'), delivery: segVal(el, 'delivery'), location: f.location.value, note: f.note.value,
          });
          el.remove(); toast('저장했어요'); load();
        } catch (err) { toast(err.message, true); }
      };
      el.querySelector('#print').onclick = () => printRx(o);
      const del = el.querySelector('#del');
      if (del) del.onclick = async () => {
        if (!confirm(`${o.patient}님 카드를 삭제할까요?`)) return;
        try { await api('DELETE', `/api/herb/orders/${id}`); el.remove(); load(); } catch (err) { toast(err.message, true); }
      };
    });
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-a],[data-move],[data-open],[data-me],[data-stock],[data-stockset],[data-stockin],[data-stockmin],[data-hin],[data-hset],[data-hmin]');
    if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
    if (t.dataset.me) { localStorage.setItem(LS.me, t.dataset.me); render(); openPending(); return; }
    if (t.dataset.move) return move(t.dataset.move, t.dataset.to);
    if (t.dataset.open) return openDetail(t.dataset.open);
    const hid = t.dataset.hin || t.dataset.hset || t.dataset.hmin;
    if (hid) {
      const h = S.herbs.find((x) => x.id === hid);
      let body;
      if (t.dataset.hin) { const v = prompt(`${h.name} 입고량 (${h.unit})`); if (!v) return; body = { delta: Number(v), reason: '입고' }; }
      else if (t.dataset.hset) { const v = prompt(`${h.name} 직접 잰 재고 (${h.unit})`, h.qty); if (v === null || v === '') return; body = { qty: Number(v) }; }
      else { const v = prompt(`${h.name} 적정재고 (${h.unit})`, h.proper || ''); if (v === null) return; body = { proper: Number(v) || 0 }; }
      try { await api('PATCH', `/api/herb/herbs/${h.id}`, body); load(); } catch (err) { toast(err.message, true); }
      return;
    }
    const sid = t.dataset.stock || t.dataset.stockset || t.dataset.stockin || t.dataset.stockmin;
    if (sid) {
      const s = S.stock.find((x) => x.id === sid);
      let body;
      if (t.dataset.stockset) { const v = prompt(`${s.name} 직접 센 수량 (${s.unit})`, s.qty); if (v === null || v === '') return; body = { qty: Number(v) }; }
      else if (t.dataset.stockin) { const v = prompt(`${s.name} 몇 ${s.unit} 들어왔나요?`); if (!v) return; body = { delta: Number(v), reason: '입고' }; }
      else if (t.dataset.stockmin) { const v = prompt(`${s.name} 최소 수량 (이 아래면 부족 경고)`, s.min || ''); if (v === null) return; body = { min: Number(v) || 0 }; }
      else body = { delta: Number(t.dataset.d), reason: Number(t.dataset.d) > 0 ? '+1' : '−1' };
      try { await api('PATCH', `/api/herb/stock/${s.id}`, body); load(); } catch (err) { toast(err.message, true); }
      return;
    }
    switch (t.dataset.a) {
      case 'whoami': localStorage.removeItem(LS.me); render(); break;
      case 'new': openNew(); break;
      case 'togglerc': showRecipes = !showRecipes; render(); break;
      case 'togglesent': showSent = !showSent; render(); break;
      case 'copy':
        try { await navigator.clipboard.writeText(summaryText()); toast('복사했어요. 단톡방에 붙여넣으세요'); }
        catch { toast('복사가 안 되면 글자를 길게 눌러 복사하세요', true); }
        break;
      case 'addstock': {
        const name = prompt('품목 이름 (예: 아이스팩, 녹용접골탕)'); if (!name) return;
        const pack = confirm('포장재인가요? (확인 = 포장재, 취소 = 탕약)');
        const unit = prompt('단위 (예: 장, 개, 박스)', pack ? '개' : '박스') || '';
        try { await api('POST', '/api/herb/stock', { name, qty: 0, cat: pack ? '포장재' : '탕약', unit }); load(); } catch (err) { toast(err.message, true); }
        break;
      }
      case 'savestaff': {
        const staff = $app.querySelector('#staffin').value.split(',').map((s) => s.trim()).filter(Boolean);
        try { await api('PUT', '/api/herb/staff', { staff }); toast('저장했어요'); load(); } catch (err) { toast(err.message, true); }
        break;
      }
      case 'csv': {
        try {
          const blob = await api('GET', '/api/herb/export.csv');
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = `한약진행_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
        } catch (err) { toast(err.message, true); }
        break;
      }
      case 'logout': localStorage.removeItem(LS.token); render(); break;
    }
  });

  // 다른 직원이 바꾼 내용을 자주 반영
  setInterval(() => { if (!document.hidden && !document.querySelector('.sheet') && localStorage.getItem(LS.token)) load(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && localStorage.getItem(LS.token)) load(); });

  render();
  if (localStorage.getItem(LS.token)) load();
})();
