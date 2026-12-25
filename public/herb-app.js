// 한약 진행 관리 (직원용 화면)
(() => {
  const $app = document.getElementById('app');
  const LS = { token: 'herbToken', me: 'herbMe' };
  let S = { orders: [], stock: [], staff: [], statuses: {}, next: {}, followups: [] };
  let tab = 'alarm';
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
  const contact = (n) => (S.contacts && S.contacts[n]) || { phone: '', consent: false };
  const needTrack = (o) => o.delivery === '택배' && !o.tracking && ['compounding', 'done'].includes(o.status);
  const maskPhone = (p) => (p ? p.replace(/^(\d{3})\d+(\d{4})$/, '$1-****-$2') : '');
  const msgWhy = (n) => { const c = contact(n); return !S.alimtalk ? '알림톡 미설정' : !c.phone ? '연락처 없음' : !c.consent ? '수신동의 없음' : ''; };
  // 송장번호 입력 (휴대폰 크롬은 카메라로 바코드 스캔 가능)
  function openTrack(id, after) {
    const o = S.orders.find((x) => x.id === id);
    if (!o) return;
    sheet(`<h3>${esc(o.patient)} ${esc(roundTxt(o))} 로젠 송장번호</h3>
      <p class="sub">로젠 앱에서 접수한 뒤 송장번호를 넣어 주세요. 송장이 있어야 발송할 수 있어요.</p>
      <label class="f"><span>송장번호</span><input id="trk" inputmode="numeric" autocomplete="off" value="${esc(o.tracking || '')}" placeholder="숫자만"></label>
      ${'BarcodeDetector' in window ? '<p><button type="button" class="ab" id="scan">📷 바코드 스캔</button></p><video id="cam" playsinline style="display:none;width:100%;border-radius:12px"></video>' : ''}
      <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok">저장</button></div>`, (el) => {
      let stream;
      const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
      el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) stop(); });
      const scan = el.querySelector('#scan');
      if (scan) scan.onclick = async () => {
        try {
          const det = new BarcodeDetector({ formats: ['code_128', 'code_39', 'itf', 'ean_13', 'qr_code'] });
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
          const v = el.querySelector('#cam'); v.srcObject = stream; v.style.display = 'block'; await v.play();
          const tick = async () => {
            if (!el.isConnected || !stream.active) return;
            const r = await det.detect(v).catch(() => []);
            const hit = r.map((x) => x.rawValue.replace(/[^0-9]/g, '')).find((x) => x.length >= 8);
            if (hit) { el.querySelector('#trk').value = hit; stop(); v.style.display = 'none'; toast('스캔했어요: ' + hit); } else requestAnimationFrame(tick);
          };
          tick();
        } catch { toast('카메라를 쓸 수 없어요. 직접 입력해 주세요.', true); }
      };
      el.querySelector('#ok').onclick = async () => {
        try { await api('PATCH', `/api/herb/orders/${id}`, { version: o.version, tracking: el.querySelector('#trk').value }); stop(); el.remove(); toast('송장번호 저장'); await load(); after && after(); }
        catch (e) { toast(e.message, true); }
      };
    });
  }
  // 사진을 긴 변 1600px JPEG로 줄여 base64로
  function shrink(file, max = 1600) {
    return new Promise((ok, no) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('사진을 열 수 없어요.')); };
      img.src = url;
    });
  }
  const photoInput = (id) => `<label class="ab" style="display:block;text-align:center;min-height:48px;line-height:30px;cursor:pointer">📷 한약 사진 찍기<input type="file" accept="image/*" capture="environment" multiple id="${id}" hidden></label><div class="thumbs" id="${id}-prev"></div>`;
  function bindPhotoInput(el, id) {
    const inp = el.querySelector('#' + id), prev = el.querySelector('#' + id + '-prev'), files = [];
    if (!inp) return () => [];
    inp.onchange = () => {
      for (const f of inp.files) if (files.length < 4) files.push(f);
      prev.innerHTML = files.map((f) => `<img src="${URL.createObjectURL(f)}">`).join('') + (files.length ? `<small>${files.length}장 · 더 찍으려면 다시 누르세요</small>` : '');
      inp.value = '';
    };
    return () => files;
  }
  async function uploadPhotos(id, files, notify = true, scaleFiles = [], weight = null) {
    const enc = async (arr) => { const out = []; for (const f of arr) out.push(typeof f === 'string' ? f : await shrink(f, 1280)); return out; };
    return api('POST', `/api/herb/orders/${id}`, { photos: await enc(files), scalePhotos: await enc(scaleFiles), weight, notify });
  }
  const msgToast = (m, okText) => (m ? (m.ok ? okText : m.error === '알림톡 미설정' ? '' : ` · 카톡 안 보냄(${m.error})`) : '');
  const md2 = (d) => (d ? `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}` : '');
  // 복용법: 하루 몇 번 + 언제(식전/식후/식간/자기 전) + 1회량 + 보관 → 문장 자동 작성
  const DOSE = {
    times: [['1', '하루 1번'], ['2', '하루 2번'], ['3', '하루 3번']],
    when: [['식전 30분', '식전 30분'], ['식후 30분', '식후 30분'], ['식간(식후 2시간)', '식간'], ['자기 전', '자기 전'], ['공복', '공복']],
    amount: [['1팩', '1팩'], ['반 팩', '반 팩'], ['1환', '1환']],
  };
  const doseHTML = (val) => `<div class="f"><span>💊 복용법 (환자 카톡·사진 페이지에 나가요)</span>
      ${segHTML('dtimes', DOSE.times, '')}<div style="height:6px"></div>${segHTML('dwhen', DOSE.when, '')}<div style="height:6px"></div>${segHTML('damt', DOSE.amount, '')}
      <label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" data-dcold checked style="width:auto"> 냉장 보관, 따뜻하게 데워서</label>
      <textarea name="dosage" rows="2" maxlength="300" placeholder="위에서 고르면 자동으로 써져요 (직접 고쳐도 돼요)">${esc(val || '')}</textarea></div>`;
  function bindDose(el, f) {
    const make = () => {
      const t = segVal(el, 'dtimes'), w = segVal(el, 'dwhen'), a = segVal(el, 'damt');
      if (!t && !w && !a) return;
      const parts = [t ? `하루 ${t}번` : '', w || '', a ? `${a}씩` : ''].filter(Boolean).join(', ');
      f.dosage.value = `${parts} 드세요.${el.querySelector('[data-dcold]').checked ? ' 냉장 보관하고 따뜻하게 데워 드세요.' : ''}`;
    };
    ['dtimes', 'dwhen', 'damt'].forEach((k) => el.querySelector(`[data-seg="${k}"]`).addEventListener('change', make));
    el.querySelector('[data-dcold]').addEventListener('change', make);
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

  window.HerbNaver && window.HerbNaver.init({ api: (m, u, b) => api(m, u, b), toast: (m, e) => toast(m, e), me });
  async function load() {
    window.HerbNaver && window.HerbNaver.refresh();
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
          ${[['alarm', `⏰ 15일 알람${dueCount() ? ` (${dueCount()})` : ''}`], ['overview', '📊 현황'], ['board', `진행판`], ['patients', '환자'], ['today', '오늘 요약(단톡용)'], ['stock', '상비 재고'], ['naver', `🗨 네이버 답글${window.HerbNaver && window.HerbNaver.pending() ? ` (${window.HerbNaver.pending()})` : ''}`], ['herbs', '약재·처방'], ['settings', '설정']]
            .map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
        </div>
        <div id="body"></div>
      </div>
      ${tab === 'board' ? `<button class="fab" data-a="new">＋ 새 한약</button>${S.photoRead ? '<button class="fab fab2" data-a="batch">📷 조제 사진</button>' : ''}` : ''}
      ${tab === 'alarm' ? '<button class="fab" data-a="depart">＋ 출발 등록</button>' : ''}`;
    const body = $app.querySelector('#body');
    if (tab === 'alarm') body.innerHTML = alarmHTML();
    if (tab === 'board') body.innerHTML = boardHTML(counts);
    if (tab === 'today') body.innerHTML = todayHTML();
    if (tab === 'stock') body.innerHTML = stockHTML();
    if (tab === 'herbs') { body.innerHTML = herbsHTML(); bindHerbs(body); }
    if (tab === 'patients') body.innerHTML = patientsHTML();
    if (tab === 'overview') body.innerHTML = overviewHTML();
    if (tab === 'naver') body.replaceChildren(window.HerbNaver.el());
    if (tab === 'settings') body.innerHTML = settingsHTML();
    if (tab === 'settings') pushStatus();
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

  // ---------- 15일 알람 ----------
  const dueCount = () => (S.followups || []).filter((x) => x.due).length;
  const md = (d) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;
  const smsText = (x) => `[${S.clinicName || '한의원'}] ${x.patient}님, 한약 보내드린 지 ${x.days}일 되었어요. 드시면서 불편한 점은 없으신가요? 편하게 연락 주세요.`;
  function followCard(x) {
    const k = esc(x.patient);
    return `<div class="hcard ${x.due ? 'recall' : 'done'}">
      <div><span class="nm">${k}</span>${x.round ? `<span class="rd">${x.round}${x.total ? '/' + x.total : ''}회차</span>` : ''}
        <span class="badge ${x.due ? 'r' : ''}">${x.due ? (x.late ? `${x.late}일 지남` : '오늘 확인') : `${x.left}일 남음`}</span></div>
      <div class="meta">출발 ${md(x.base)} · 오늘 ${x.days}일째 · 알람일 ${md(x.dueDate)}${x.ackBy ? ' · 지난 확인 ' + esc(x.ackBy) : ''}</div>
      ${x.kakaoAt ? `<div class="who">💬 안부·설문 카톡 ${fmt(x.kakaoAt)}</div>` : ''}
      ${x.survey ? (x.survey.answer
        ? `<div class="note" style="${x.survey.alert ? 'background:#fde5e2' : ''}">${x.survey.alert ? '⚠ <b>연락 필요</b> · ' : '📝 '}설문 ${fmt(x.survey.answeredAt)}<br>복용: ${esc(x.survey.answer.taking)} · 상태: ${esc(x.survey.answer.feel)} · 불편: ${esc(x.survey.answer.side)}${x.survey.answer.call === 'yes' ? ' · <b>전화 원함</b>' : ''}${x.survey.answer.memo ? '<br>' + esc(x.survey.answer.memo) : ''}</div>`
        : '<div class="who">📝 설문 아직 답 없음</div>') : ''}
      <div class="acts">
        ${x.due ? `<button class="ab p" data-follow="ack" data-p="${k}">확인 완료</button>` : ''}
        ${!x.phone ? `<button class="ab" data-follow="phone" data-p="${k}">연락처 넣기</button>`
          : S.kakaoFollow ? (contact(x.patient).consent ? `<button class="ab" data-follow="kakao" data-p="${k}">💬 카톡 보내기</button>` : `<button class="ab" data-pcontact="${k}">수신동의 넣기</button>`)
          : `<a class="ab" href="sms:${esc(x.phone)}?&body=${encodeURIComponent(smsText(x))}">📱 문자 보내기</a>`}
        <button class="ab" data-follow="copy" data-p="${k}">문구 복사</button>
        <button class="ab" data-follow="again" data-p="${k}">새로 출발</button>
        <button class="ab w" data-follow="stop" data-p="${k}">알람 끝내기</button>
        ${x.phone ? `<button class="ab" data-follow="phone" data-p="${k}">번호 수정</button>` : ''}
      </div></div>`;
  }
  function alarmHTML() {
    const list = S.followups || [], due = list.filter((x) => x.due), later = list.filter((x) => !x.due);
    return `<div class="rule">한약이 <b>출발한 날</b>부터 <b>${S.cycle || 15}일마다</b> 알람이 떠요. 환자에게 연락한 뒤 <b>확인 완료</b>를 누르면 다음 ${S.cycle || 15}일 뒤에 다시 알려드려요. 진행판에서 발송한 약은 자동으로 들어와요.</div>
      <div class="cols">
        <div class="col need_rx"><h2>지금 확인할 환자 <span>${due.length}</span></h2>${due.map(followCard).join('') || '<div class="empty">없음</div>'}</div>
        <div class="col"><h2>다음 알람 대기 <span>${later.length}</span></h2>${later.map(followCard).join('') || '<div class="empty">없음</div>'}</div>
      </div>`;
  }
  function openDepart(name = '') {
    sheet(`<h3>한약 출발 등록</h3>
      <form id="df">
        <label class="f"><span>환자 이름 *</span><input name="patient" required maxlength="30" autocomplete="off" value="${esc(name)}"></label>
        <label class="f"><span>한약 출발일 (이름 넣는 날이 아니라 약이 나간 날)</span><input name="date" type="date" required max="${S.today}" value="${S.today}"></label>
        <label class="f"><span>휴대폰 번호 (선택 · 문자 보낼 때만)</span><input name="phone" type="tel" maxlength="20"></label>
        <div class="err" id="de"></div>
        <div class="okrow"><button type="button" class="ab" data-close>취소</button><button class="ab p">등록</button></div>
      </form>`, (el) => {
      const f = el.querySelector('#df');
      f.onsubmit = async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/herb/follow', { patient: f.patient.value, date: f.date.value, phone: f.phone.value }); el.remove(); toast('등록했어요'); load(); }
        catch (err) { el.querySelector('#de').textContent = err.message; }
      };
    });
  }
  async function follow(act, name) {
    const x = (S.followups || []).find((y) => y.patient === name);
    if (!x) return load();
    if (act === 'again') return openDepart(name);
    if (act === 'copy') {
      try { await navigator.clipboard.writeText(smsText(x)); toast('문구를 복사했어요'); } catch { prompt('아래 문구를 복사하세요', smsText(x)); }
      return;
    }
    const body = { patient: name, base: x.base, dueDate: x.dueDate };
    if (act === 'kakao') {
      try { await api('POST', '/api/herb/follow/kakao', { patient: name }); toast(`${name}님께 카톡을 보냈어요. 답이 오면 확인 완료를 눌러 주세요.`); }
      catch (e) { toast(e.message, true); }
      return;
    }
    if (act === 'phone') { const v = prompt(`${name}님 휴대폰 번호 (비우면 삭제)`, x.phone); if (v === null) return; body.phone = v; }
    if (act === 'stop' && !confirm(`${name}님 알람을 끝낼까요? (다시 출발 등록하면 새로 시작돼요)`)) return;
    try { await api('POST', `/api/herb/follow/${act}`, body); toast(act === 'ack' ? '확인했어요' : act === 'stop' ? '알람을 끝냈어요' : '저장했어요'); }
    catch (e) { toast(e.message, true); }
    load();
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
      ${(() => { const t = S.orders.filter(needTrack); return t.length ? `<div class="warnbox">📦 <b>로젠 접수할 택배 ${t.length}건</b>: ${t.map((o) => `<a href="#" data-track="${o.id}">${esc(o.patient)} ${esc(roundTxt(o))}</a>`).join(' · ')}</div>` : ''; })()}
      ${S.photoRead ? `<div class="two" style="margin-bottom:10px"><button class="ab p" data-a="newphoto" style="min-height:50px">📷 사진으로 새 카드</button><button class="ab p" data-a="batch" style="min-height:50px">🏷 조제 사진 한꺼번에</button></div>` : ''}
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
        if (o.delivery === '택배') acts += `<button class="ab" data-track="${o.id}">${o.tracking ? '송장 수정' : '📦 송장 입력'}</button>`;
        break;
      case 'done':
        acts = needTrack(o)
          ? `<button class="ab p" data-track="${o.id}">📦 로젠 송장 입력</button>` + b('hold', '보류')
          : b('sent', o.delivery === '택배' ? '택배 발송함' : '환자 수령함', 'p') + (o.delivery === '택배' ? `<button class="ab" data-track="${o.id}">송장 수정</button>` : '') + b('hold', '보류');
        break;
      case 'sent': acts = b('recall', '회수 필요', 'w'); break;
      case 'hold': acts = b('need_rx', '처방전 필요로') + b('rx_ready', '처방전 받음으로') + b('done', '조제완료로'); break;
      case 'recall': acts = b('done', '회수함 → 보관', 'p') + b('need_rx', '처방전 필요로') + b('hold', '보류'); break;
    }
    return `<div class="hcard ${o.status}">
      <div><a href="#" class="nm" data-open="${o.id}">${esc(o.patient)}</a><span class="rd">${esc(roundTxt(o))}</span>
        <span class="badge">${esc(o.kind)}</span><span class="badge">${esc(o.delivery)}</span>
        ${same.length ? '<span class="badge r">⚠ 같은 회차 중복</span>' : ''}
        ${needTrack(o) ? '<span class="badge r">📦 로젠 접수 필요</span>' : ''}
        ${o.tracking ? `<span class="badge">✅ 송장 ${esc(o.tracking.slice(-4))}</span>` : ''}
        ${o.dueDate && ['need_rx', 'rx_ready'].includes(o.status) ? (o.dueDate > S.today ? `<span class="badge">📅 ${md2(o.dueDate)} 조제 예정</span>` : '<span class="badge r">📅 조제할 차례</span>') : ''}
        ${(o.photos || []).length ? `<span class="badge">📷 ${o.photos.length}</span>` : ''}
        ${o.weight ? `<span class="badge">⚖️ ${o.weight}g</span>` : ''}
        ${o.delivery === '택배' && o.status !== 'sent' && msgWhy(o.patient) === '연락처 없음' ? '<span class="badge">📵 연락처 없음</span>' : ''}</div>
      <div class="meta">${esc(o.formula || '처방 미기재')}${rxSummary(o) ? ' · ' + esc(rxSummary(o)) : ''}${o.pkgDays ? ` · 🗓 ${o.pkgDays}일 패키지(~${md2(o.pkgEnd)})` : ''}${o.location ? ' · 📦 ' + esc(o.location) : ''} · ${fmt(o.updatedAt)}</div>
      ${o.assignee ? `<div class="who">조제: <b>${esc(o.assignee)}</b></div>` : ''}
      ${o.status === 'sent' ? `<div class="who">${esc(o.delivery)} ${fmt(o.sentAt)} · ${esc(o.history[o.history.length - 1]?.by || '')}${(() => { const m = (o.messages || []).slice(-1)[0]; return m ? (m.ok ? ' · 💬 알림톡 보냄' : ` · <span style="color:#b3261e">💬 안 보냄(${esc(m.error)})</span>`) : ''; })()}</div>` : ''}
      ${o.dosage ? `<div class="who">💊 ${esc(o.dosage.length > 40 ? o.dosage.slice(0, 40) + '…' : o.dosage)}</div>` : ''}
      ${o.note ? `<div class="note">${esc(o.note)}</div>` : ''}
      <div class="acts">${acts}${['done', 'sent'].includes(o.status) ? `<button class="ab" data-photo="${o.id}">📷 사진</button>` : ''}</div>
    </div>`;
  }
  function openPhoto(id) {
    const o = S.orders.find((x) => x.id === id); if (!o) return;
    const n = (o.photos || []).length;
    sheet(`<h3>${esc(o.patient)} ${esc(roundTxt(o))} 한약 사진</h3>
      ${n ? `<p class="sub">지금 ${n}장 · <a href="/p/${esc(o.photoToken)}" target="_blank">환자에게 보이는 화면 보기</a></p>` : ''}
      ${photoInput('aph')}
      ${S.kakaoPhoto ? (msgWhy(o.patient) ? `<div class="warnbox">💬 카톡 안 보냄: ${esc(msgWhy(o.patient))}</div>` : `<label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sendph" style="width:auto" checked> 환자에게 카톡으로 보내기 (${esc(maskPhone(contact(o.patient).phone))})</label>`) : '<p class="sub">카톡 사진 안내는 알림톡 설정 후 사용할 수 있어요.</p>'}
      <div class="okrow"><button class="ab" data-close>닫기</button>${n && S.kakaoPhoto && !msgWhy(o.patient) ? '<button class="ab" id="resendph">기존 사진 다시 보내기</button>' : ''}<button class="ab p" id="ok">저장</button></div>`, (el) => {
      const getPh = bindPhotoInput(el, 'aph');
      const send = !!el.querySelector('#sendph');
      el.querySelector('#ok').onclick = async () => {
        if (!getPh().length) return toast('사진을 먼저 찍어 주세요.', true);
        try { const r = await uploadPhotos(id, getPh(), send && el.querySelector('#sendph').checked); el.remove(); toast(`사진 ${r.photos}장 저장` + msgToast(r.msg, ' · 카톡 보냄'), r.msg && !r.msg.ok && r.msg.error !== '알림톡 미설정'); load(); }
        catch (e) { toast(e.message, true); }
      };
      const rs = el.querySelector('#resendph');
      if (rs) rs.onclick = async () => {
        try { const r = await api('POST', `/api/herb/orders/${id}`, { photos: [], sendOnly: true }); el.remove(); toast(r.msg && r.msg.ok ? '카톡 보냄' : '안 보냄: ' + (r.msg ? r.msg.error : ''), !(r.msg && r.msg.ok)); load(); }
        catch (e) { toast(e.message, true); }
      };
    });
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
      ...(dueCount() ? [sec('⏰ 15일 확인', S.followups.filter((x) => x.due).map((x) => `${x.patient} (출발 ${md(x.base)}, ${x.days}일째)`)), ''] : []),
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
      sec('택배', sentToday.filter((o) => o.delivery === '택배').map((o) => line(o, o.tracking ? ` (로젠 ${o.tracking})` : ''))),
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

  // ---------- 환자 (진행 중 / 진행 끝) ----------
  const OPEN_ST = ['need_rx', 'rx_ready', 'compounding', 'done', 'hold', 'recall'];
  function patientList() {
    const by = new Map();
    for (const o of S.orders) { if (!by.has(o.patient)) by.set(o.patient, []); by.get(o.patient).push(o); }
    return [...by].map(([name, list]) => {
      const sent = list.filter((o) => o.status === 'sent').sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));
      const last = sent[0];
      const open = list.some((o) => OPEN_ST.includes(o.status));
      // 끝: 진행 중 카드가 없고, 마지막 발송이 마지막 회차(또는 회차 정보 없음)
      const done = !open && !!last && (!last.total || !last.round || last.round >= last.total);
      return { name, list, last, open, done, formulas: [...new Set(list.map((o) => o.formula).filter(Boolean))], c: contact(name) };
    });
  }
  const quarter = (d = new Date()) => `${d.getFullYear()}년 ${Math.floor(d.getMonth() / 3) + 1}분기`;
  function patientsHTML() {
    const all = patientList().filter((x) => !q || x.name.includes(q));
    const active = all.filter((x) => !x.done), done = all.filter((x) => x.done).sort((a, b) => (b.last.sentAt || '').localeCompare(a.last.sentAt || ''));
    const ev = done.filter((x) => x.c.phone && x.c.adConsent);
    const row = (x) => `<div class="hcard ${x.done ? 'sent' : 'rx_ready'}">
      <div><b class="nm">${esc(x.name)}</b> ${x.last ? `<span class="rd">${esc(roundTxt(x.last))}</span>` : ''}
        ${x.c.phone ? `<span class="badge">📱 ${esc(maskPhone(x.c.phone))}</span>` : '<span class="badge">📵 연락처 없음</span>'}
        ${x.c.adConsent ? '<span class="badge">이벤트 동의</span>' : ''}</div>
      <div class="meta">${esc(x.formulas.join(', ') || '처방 미기재')}${(() => { const pk = [...x.list].reverse().find((o) => o.pkgDays); return pk ? ` · 🗓 ${pk.pkgDays}일 (~${md2(pk.pkgEnd)})` : ''; })()} · 카드 ${x.list.length}장${x.last ? ` · 마지막 발송 ${fmt(x.last.sentAt)}` : ''}</div>
      ${profileLine(x.name)}
      <div class="acts"><button class="ab p" data-profile="${esc(x.name)}">📋 한눈에 보기</button><button class="ab" data-pcontact="${esc(x.name)}">연락처·동의</button>${x.done ? `<button class="ab" data-again="${esc(x.name)}">재처방 카드 만들기</button>` : ''}</div>
    </div>`;
    const quiet = active.filter((x) => quietDays(x.name) != null);
    return `<input class="search" type="search" placeholder="환자 이름 검색">
      ${quiet.length ? `<div class="warnbox">📵 <b>${S.noContactDays || 7}일 넘게 연락 기록이 없는 환자 ${quiet.length}명</b>: ${quiet.map((x) => `<a href="#" data-profile="${esc(x.name)}">${esc(x.name)} (${quietDays(x.name)}일)</a>`).join(' · ')}<br><small>카톡방 캡처를 올리거나 직접 기록을 남기면 사라져요.</small></div>` : ''}
      <div class="rule"><b>${quarter()} 이벤트 안내 대상</b>: 진행이 끝났고 <b>이벤트 수신 동의</b>를 받은 환자 <b>${ev.length}명</b>
        <br>이벤트·할인 안내는 광고라서 <b>이벤트 수신 동의</b>를 따로 받은 환자에게만 보낼 수 있어요. 문구는 의료광고 심의 기준을 지켜야 해요.
        <p style="margin:8px 0 0"><button class="ab p" data-a="evcsv" ${ev.length ? '' : 'disabled'}>⬇ 대상 명단 받기 (솔라피 대량발송용)</button></p></div>
      <div class="cols">
        <div class="col compounding"><h2>진행 중 <span>${active.length}</span></h2>${active.map(row).join('') || '<div class="empty">없음</div>'}</div>
        <div class="col"><h2>진행 끝 <span>${done.length}</span></h2>${done.map(row).join('') || '<div class="empty">없음</div>'}</div>
      </div>`;
  }
  function openContact(name) {
    const c = contact(name);
    sheet(`<h3>${esc(name)} 연락처·동의</h3>
      <form id="pc">
        <label class="f"><span>휴대폰 번호</span><input name="phone" type="tel" value="${esc(c.phone)}" placeholder="01012345678"></label>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="consent" style="width:auto" ${c.consent ? 'checked' : ''}> 알림톡(조제·배송 안내) 수신 동의</label>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="ad" style="width:auto" ${c.adConsent ? 'checked' : ''}> 이벤트·할인 안내(광고) 수신 동의 <small>(따로 받은 경우만)</small></label>
        <div class="okrow"><button type="button" class="ab" data-close>닫기</button><button class="ab p">저장</button></div>
      </form>`, (el) => {
      const f = el.querySelector('#pc');
      f.onsubmit = async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/herb/contact', { patient: name, phone: f.phone.value, consent: f.consent.checked, adConsent: f.ad.checked }); el.remove(); toast('저장했어요'); load(); }
        catch (err) { toast(err.message, true); }
      };
    });
  }

  // ---------- 환자 한눈에 보기 (주소·결제·치료내용·진행·카톡 소식) ----------
  const prof = (n) => (S.profiles && S.profiles[n]) || {};
  const won = (a) => (a ? Number(a).toLocaleString('ko-KR') + '원' : '');
  const daysAgo = (d) => (d ? Math.round((Date.parse(S.today) - Date.parse(d)) / 86400000) : null);
  // 진행 중 환자의 마지막 연락이 기준일을 넘었으면 지난 일수, 아니면 null
  function quietDays(n) {
    const first = S.orders.filter((o) => o.patient === n).map((o) => (o.createdAt || '').slice(0, 10)).sort()[0];
    const d = daysAgo(prof(n).lastContact || first);
    return d != null && d > (S.noContactDays || 7) ? d : null;
  }
  function profileLine(n) {
    const pf = prof(n), last = (pf.log || [])[pf.log ? pf.log.length - 1 : 0];
    const bits = [pf.amount ? `💳 ${won(pf.amount)}${pf.payDate ? ` (${md2(pf.payDate)})` : ''}` : '', pf.address ? `🏠 ${esc(pf.address.slice(0, 18))}${pf.address.length > 18 ? '…' : ''}` : '',
      pf.lastContact ? `💬 마지막 연락 ${md2(pf.lastContact)} (${daysAgo(pf.lastContact)}일 전)` : ''].filter(Boolean);
    return (bits.length ? `<div class="meta">${bits.join(' · ')}</div>` : '') + (last ? `<div class="meta">${last.action ? '⚠ ' : ''}${esc(md2(last.date))} ${esc(last.text)}</div>` : '');
  }
  function progressOf(n) {
    const list = S.orders.filter((o) => o.patient === n).sort((a, b) => (a.round || 0) - (b.round || 0) || a.createdAt.localeCompare(b.createdAt));
    const total = Math.max(0, ...list.map((o) => o.total || 0));
    const sent = list.filter((o) => o.status === 'sent');
    const pk = [...list].reverse().find((o) => o.pkgDays);
    return { list, total, sent: sent.length, pk };
  }
  function openProfile(name) {
    const pf = prof(name), c = contact(name), g = progressOf(name);
    const pct = g.total ? Math.min(100, Math.round((g.sent / g.total) * 100)) : 0;
    const stLine = (o) => `<div class="hist-row"><b>${esc(roundTxt(o) || '회차?')}</b> ${esc(o.formula || '')} — <b>${esc(S.statuses[o.status])}</b>
      ${o.sentAt ? ` · 발송 ${fmt(o.sentAt)}` : o.dueDate && ['need_rx', 'rx_ready'].includes(o.status) ? ` · 조제 예정 ${md2(o.dueDate)}` : ''}
      ${o.delivery === '택배' ? (o.tracking ? ` · 📦 <a href="${esc((S.trackUrl || '') + o.tracking)}" target="_blank" rel="noopener">${esc(o.tracking)} 배송조회</a>` : ' · 📦 송장 없음') : ` · ${esc(o.delivery)}`}
      <button class="ab" data-open="${o.id}" style="min-height:30px;padding:2px 10px">카드</button></div>`;
    const logRow = (l) => `<div><time>${esc(md2(l.date))}</time> <span class="badge">${esc(l.kind)}</span> ${l.action ? '⚠ ' : ''}${esc(l.text)} <small style="color:var(--mut)">${esc(l.source)}·${esc(l.by)}</small> <a href="#" data-rmlog="${esc(l.id)}" style="color:var(--mut)">지우기</a></div>`;
    sheet(`<h3>📋 ${esc(name)}</h3>
      <div class="rule">
        <b>진행</b> ${g.total ? `${g.total}회 중 <b>${g.sent}회 발송</b>` : `발송 ${g.sent}회`}${g.pk ? ` · 🗓 ${g.pk.pkgDays}일 패키지 (${md2(g.pk.pkgStart)}~${md2(g.pk.pkgEnd)})` : ''}
        ${g.total ? `<div style="background:#e5ebe8;border-radius:8px;height:12px;margin:8px 0"><div style="width:${pct}%;background:var(--g,#2f6f5e);height:12px;border-radius:8px"></div></div>` : ''}
        <div style="margin-top:6px;line-height:1.9">${g.list.map(stLine).join('') || '<span class="empty">카드 없음</span>'}</div>
      </div>
      <div class="rule"><b>💬 카톡방 소식</b>${pf.lastContact ? ` · 마지막 연락 <b>${md2(pf.lastContact)}</b> (${daysAgo(pf.lastContact)}일 전)` : ' · 연락 기록 없음'}
        ${pf.chatUrl ? ` · <a href="${esc(pf.chatUrl)}" target="_blank" rel="noopener">카톡방 열기</a>` : ''}
        ${pf.summary ? `<p style="margin:6px 0">📝 ${esc(pf.summary)}</p>` : ''}
        <p style="margin:8px 0 4px"><label class="ab p" style="display:inline-block;cursor:pointer">📷 카톡방 캡처 올리기 (여러 장)<input type="file" accept="image/*" multiple id="chatimg" hidden></label>
        <label class="ab" style="display:inline-block;cursor:pointer">📄 대화 내보내기 파일<input type="file" accept=".txt,.csv,text/plain" id="chattxt" hidden></label></p>
        <div id="chatmsg"></div>
        <form id="lg" class="two" style="align-items:end;margin-top:6px">
          <label class="f"><span>직접 기록</span><input name="text" placeholder="예: 통화함, 약 잘 받았다고 함"></label>
          <label class="f"><span>날짜</span><input name="date" type="date" value="${esc(S.today)}"></label>
          <label class="f" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="contacted" style="width:auto" checked> 환자와 연락됨</label>
          <button class="ab">기록 추가</button>
        </form>
        <div class="hist" style="margin-top:8px">${[...(pf.log || [])].reverse().map(logRow).join('') || '<div class="empty">아직 소식이 없어요</div>'}</div>
      </div>
      <form id="pf">
        <h3 style="margin:14px 0 6px">환자 정보</h3>
        <div class="meta" style="margin-bottom:6px">📱 ${esc(c.phone || '연락처 없음')} <a href="#" data-pcontact="${esc(name)}">바꾸기</a></div>
        ${S.photoRead ? `<p><label class="ab" style="display:inline-block;cursor:pointer">📷 스샷으로 한번에 입력 (여러 장)<input type="file" accept="image/*" multiple id="pfphoto" hidden></label></p><div id="pfmsg"></div>` : ''}
        <label class="f"><span>주소</span><input name="address" value="${esc(pf.address || '')}"></label>
        <div class="two">
          <label class="f"><span>결제액 (원)</span><input name="amount" inputmode="numeric" value="${esc(pf.amount || '')}"></label>
          <label class="f"><span>결제일</span><input name="payDate" type="date" value="${esc(pf.payDate || '')}"></label>
        </div>
        <label class="f"><span>치료 내용</span><textarea name="treatment" rows="3">${esc(pf.treatment || '')}</textarea></label>
        <label class="f"><span>카톡방 링크</span><input name="chatUrl" type="url" placeholder="https://open.kakao.com/..." value="${esc(pf.chatUrl || '')}"></label>
        <div class="okrow"><button type="button" class="ab" data-close>닫기</button><button class="ab p">저장</button></div>
      </form>`, (el) => {
      const reopen = async (msg) => { el.remove(); await load(); openProfile(name); if (msg) toast(msg); };
      const f = el.querySelector('#pf');
      f.onsubmit = async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/herb/profile', { patient: name, address: f.address.value, amount: f.amount.value, payDate: f.payDate.value, treatment: f.treatment.value, chatUrl: f.chatUrl.value }); reopen('저장했어요'); }
        catch (err) { toast(err.message, true); }
      };
      const lg = el.querySelector('#lg');
      lg.onsubmit = async (e) => {
        e.preventDefault(); if (!lg.text.value.trim()) return;
        try { await api('POST', '/api/herb/profile', { patient: name, logText: lg.text.value, logDate: lg.date.value, logKind: '연락', contacted: lg.contacted.checked }); reopen('기록했어요'); }
        catch (err) { toast(err.message, true); }
      };
      el.querySelectorAll('[data-rmlog]').forEach((a) => (a.onclick = async (e) => {
        e.preventDefault(); if (!confirm('이 기록을 지울까요?')) return;
        try { await api('POST', '/api/herb/profile', { patient: name, removeLog: a.dataset.rmlog }); reopen(); } catch (err) { toast(err.message, true); }
      }));
      const msg = el.querySelector('#chatmsg');
      const sendChat = async (body) => {
        msg.innerHTML = '<div class="warnbox" style="background:var(--gl);color:var(--gd)">⏳ 대화 읽는 중… (10~30초)</div>';
        try { const r = await api('POST', '/api/herb/chat', { patient: name, ...body }); reopen(r.added ? `새 소식 ${r.added}개 기록했어요` : '새로운 소식은 없었어요'); }
        catch (err) { msg.innerHTML = `<div class="warnbox">${esc(err.message)}</div>`; }
      };
      el.querySelector('#chatimg').onchange = async (e) => {
        const files = [...e.target.files].slice(0, 10); if (!files.length) return;
        sendChat({ images: await Promise.all(files.map((x) => shrink(x, 1800))) });
      };
      el.querySelector('#chattxt').onchange = async (e) => { const file = e.target.files[0]; if (file) sendChat({ text: await file.text() }); };
      const pfp = el.querySelector('#pfphoto');
      if (pfp) pfp.onchange = async () => {
        const files = [...pfp.files].slice(0, 8); if (!files.length) return;
        const m2 = el.querySelector('#pfmsg');
        m2.innerHTML = `<div class="warnbox" style="background:var(--gl);color:var(--gd)">⏳ 사진 ${files.length}장 읽는 중… (10~30초)</div>`;
        try {
          const d = await api('POST', '/api/herb/scan', { images: await Promise.all(files.map((x) => shrink(x))) });
          // 읽은 내용으로 바로 저장 (비어 있는 값은 기존 값 유지)
          const body = { patient: name };
          if (d.address) body.address = d.address; if (d.amount) body.amount = d.amount; if (d.payDate) body.payDate = d.payDate;
          if (d.treatment) body.treatment = f.treatment.value && !f.treatment.value.includes(d.treatment) ? f.treatment.value + '\n' + d.treatment : d.treatment;
          if (d.phone && !c.phone) await api('POST', '/api/herb/contact', { patient: name, phone: d.phone });
          if (Object.keys(body).length === 1 && !d.phone) { m2.innerHTML = '<div class="warnbox">스샷에서 주소·결제·치료내용을 찾지 못했어요.</div>'; pfp.value = ''; return; }
          await api('POST', '/api/herb/profile', body);
          reopen('스샷 내용을 저장했어요. 틀린 곳은 고쳐서 저장하세요');
        } catch (err) { m2.innerHTML = `<div class="warnbox">${esc(err.message)}</div>`; }
        pfp.value = '';
      };
    });
  }

  // ---------- 📊 현황: 진행 중 환자 전체의 진행·배송·연락·카톡 발송을 한 화면에 ----------
  function kakaoOf(n, list) {
    const out = [];
    for (const o of list) for (const m of o.messages || []) out.push({ at: m.at, type: m.type + (o.round ? ` ${o.round}회` : ''), ok: m.ok, error: m.error });
    const fu = (S.followups || []).find((x) => x.patient === n);
    if (fu && fu.kakaoAt) out.push({ at: fu.kakaoAt, type: '15일 안부', ok: true, error: '' });
    if (fu && fu.survey && fu.survey.answeredAt) out.push({ at: fu.survey.answeredAt, type: fu.survey.alert ? '설문 응답 ⚠' : '설문 응답', ok: !fu.survey.alert, error: fu.survey.alert ? '연락 필요' : '', reply: true });
    return out.sort((a, b) => a.at.localeCompare(b.at));
  }
  function overviewHTML() {
    const rows = patientList().filter((x) => !x.done && (!q || x.name.includes(q))).map((x) => {
      const g = progressOf(x.name), pf = prof(x.name);
      const cur = g.list.find((o) => OPEN_ST.includes(o.status));
      const kakao = kakaoOf(x.name, g.list);
      const fail = kakao.filter((k) => !k.ok && k.error !== '알림톡 미설정');
      const quiet = quietDays(x.name);
      const lastLog = (pf.log || []).slice(-1)[0];
      const alert = fail.length || quiet != null || (lastLog && lastLog.action) || (cur && cur.status === 'recall');
      return { x, g, pf, cur, kakao, fail, quiet, lastLog, alert };
    }).sort((a, b) => (b.alert ? 1 : 0) - (a.alert ? 1 : 0) || a.x.name.localeCompare(b.x.name));
    const nKakaoFail = rows.filter((r) => r.fail.length).length, nQuiet = rows.filter((r) => r.quiet != null).length;
    const nShip = rows.filter((r) => r.cur && needTrack(r.cur)).length;
    const chip = (k) => `<span class="badge" title="${esc(k.error || '')}" style="${k.ok ? '' : 'background:#fde8e6;color:#b3261e'}">${k.ok ? '✅' : '❌'} ${esc(k.type)} ${esc(md2((k.at || '').slice(0, 10)))}${k.ok ? '' : ` (${esc(k.error)})`}</span>`;
    const row = (r) => {
      const pct = r.g.total ? Math.min(100, Math.round((r.g.sent / r.g.total) * 100)) : 0;
      return `<div class="hcard ${r.alert ? 'recall' : 'rx_ready'}" style="cursor:pointer" data-profile="${esc(r.x.name)}">
        <div><b class="nm">${esc(r.x.name)}</b> <span class="rd">${r.g.total ? `${r.g.sent}/${r.g.total}회 발송` : `발송 ${r.g.sent}회`}</span>
          ${r.pf.amount ? `<span class="badge">💳 ${won(r.pf.amount)}</span>` : ''}</div>
        ${r.g.total ? `<div style="background:#e5ebe8;border-radius:6px;height:8px;margin:6px 0"><div style="width:${pct}%;background:var(--g,#2f6f5e);height:8px;border-radius:6px"></div></div>` : ''}
        <div class="meta">${r.cur ? `지금: <b>${esc(roundTxt(r.cur))} ${esc(S.statuses[r.cur.status])}</b>${r.cur.dueDate && ['need_rx', 'rx_ready'].includes(r.cur.status) ? ` (조제 예정 ${md2(r.cur.dueDate)})` : ''}${needTrack(r.cur) ? ' · 📦 로젠 접수 필요' : ''}` : '진행 중 카드 없음 (다음 회차 대기)'}
          ${(() => { const s2 = [...r.g.list].reverse().find((o) => o.status === 'sent'); return s2 ? ` · 마지막 발송 ${fmt(s2.sentAt)}${s2.tracking ? ` 📦${esc(s2.tracking.slice(-4))}` : ''}` : ''; })()}</div>
        <div class="meta">${r.pf.lastContact ? `💬 마지막 연락 ${md2(r.pf.lastContact)} (${daysAgo(r.pf.lastContact)}일 전)` : '💬 연락 기록 없음'}${r.quiet != null ? ` · <b style="color:#b3261e">📵 ${r.quiet}일째 연락 없음</b>` : ''}</div>
        ${r.lastLog ? `<div class="meta">${r.lastLog.action ? '⚠ ' : ''}${esc(md2(r.lastLog.date))} ${esc(r.lastLog.text)}</div>` : ''}
        <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">${r.kakao.length ? r.kakao.slice(-6).map(chip).join('') : '<span class="badge">카톡 발송 기록 없음</span>'}</div>
      </div>`;
    };
    return `<input class="search" type="search" placeholder="환자 이름 검색">
      <div class="rule"><b>진행 중 ${rows.length}명</b> · 확인 필요 <b>${rows.filter((r) => r.alert).length}명</b>
        <br>❌ 카톡 안 간 환자 ${nKakaoFail}명 · 📵 ${S.noContactDays || 7}일 넘게 연락 없음 ${nQuiet}명 · 📦 로젠 접수 대기 ${nShip}건
        ${S.alimtalk ? '' : '<br><small>알림톡(솔라피)이 설정되지 않아 자동 카톡은 나가지 않아요.</small>'}
        <br><small>카톡 칸: ✅ 보냄 / ❌ 못 보냄(이유). 시작인사·발송안내·조제사진·15일 안부·설문 응답이 시간순으로 나와요. 누르면 환자 한눈에 보기.</small></div>
      ${rows.map(row).join('') || '<div class="empty">진행 중인 환자가 없어요</div>'}`;
  }

  // ---------- 푸시 알림 ----------
  const pushOK = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = /iPhone|iPad/.test(navigator.userAgent);
  const b64ToBytes = (b) => { const s = atob((b + '='.repeat((4 - (b.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  async function mySub() { const r = await navigator.serviceWorker.ready; return r.pushManager.getSubscription(); }
  async function pushStatus() {
    const el = document.getElementById('pushstat'); if (!el) return;
    if (!pushOK()) { el.innerHTML = isIOS ? '아이폰은 <b>홈 화면에 앱으로 설치한 뒤</b> 그 앱에서 켤 수 있어요 (iOS 16.4 이상).' : '이 브라우저는 알림을 지원하지 않아요. 크롬을 써 주세요.'; return; }
    if (Notification.permission === 'denied') { el.innerHTML = '알림이 <b>차단</b>되어 있어요. 폰 설정 → 앱/사이트 알림에서 허용해 주세요.'; return; }
    const sub = await mySub().catch(() => null);
    el.innerHTML = sub
      ? '✅ 이 폰은 알림을 받고 있어요. <button class="ab" data-a="pushtest">테스트 보내기</button> <button class="ab w" data-a="pushoff">끄기</button>'
      : '<button class="ab p" data-a="pushon">🔔 이 폰 알림 켜기</button>';
  }
  async function pushOn() {
    try {
      if (await Notification.requestPermission() !== 'granted') { toast('알림을 허용해야 받을 수 있어요.', true); return pushStatus(); }
      const reg = await navigator.serviceWorker.ready;
      const { key } = await api('GET', '/api/herb/push/key');
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))) !== btoa(String.fromCharCode(...b64ToBytes(key)))) { await sub.unsubscribe(); sub = null; }
      sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      await api('POST', '/api/herb/push/subscribe', { sub: sub.toJSON() });
      toast('알림을 켰어요'); await load(); pushStatus();
    } catch (e) { toast('알림을 켜지 못했어요: ' + e.message, true); }
  }

  // ---------- 조제 사진 한꺼번에 올리기 ----------
  // 단톡방에 올리던 사진(라벨 → 저울 순서)을 그대로 골라 올리면, 라벨 이름으로 카드에 나눠 붙이고 한 번에 조제완료
  function openBatch() {
    sheet(`<h3>🏷 조제 사진 한꺼번에 올리기</h3>
      <p class="sub">여러 환자의 <b>라벨 사진 → 저울 사진</b>을 찍은 순서대로 고르세요. 앱이 라벨의 이름을 읽어 카드에 나눠 붙여요.</p>
      <div class="two"><label class="ab p" style="text-align:center;min-height:48px;line-height:30px;cursor:pointer">🖼 사진 고르기<input type="file" accept="image/*" multiple id="bpick" hidden></label>
      <label class="ab" style="text-align:center;min-height:48px;line-height:30px;cursor:pointer">📷 바로 찍기<input type="file" accept="image/*" capture="environment" multiple id="bcam" hidden></label></div>
      <div id="bbody"></div>`, (el) => {
      const files = [];
      const start = async () => {
        const body = el.querySelector('#bbody');
        body.innerHTML = `<div class="warnbox" style="background:var(--gl);color:var(--gd)">⏳ 사진 ${files.length}장 읽는 중… <span id="bprog">0</span>/${files.length}</div>`;
        const items = files.map((f) => ({ f, data: null, r: null }));
        let done = 0, i = 0;
        const worker = async () => {
          while (i < items.length) {
            const it = items[i++];
            try { it.data = await shrink(it.f, 1280); it.r = await api('POST', '/api/herb/scan-label', { image: it.data }); }
            catch (e) { it.r = { kind: 'other', name: '', weight: null, error: e.message }; }
            el.querySelector('#bprog') && (el.querySelector('#bprog').textContent = ++done);
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        // 순서대로 묶기: 라벨이 나오면 새 환자, 저울/기타는 바로 앞 환자에 붙임
        const groups = []; let cur = null;
        for (const it of items) {
          if (it.r.kind === 'label' && it.r.name && (!cur || cur.name !== it.r.name)) { cur = { name: it.r.name, labels: [], scales: [], weight: null }; groups.push(cur); }
          if (!cur) { cur = { name: '', labels: [], scales: [], weight: null }; groups.push(cur); }
          if (it.r.kind === 'scale') { cur.scales.push(it.data); if (it.r.weight) cur.weight = it.r.weight; }
          else cur.labels.push(it.data);
        }
        renderReview(el, groups);
      };
      const add = (inp) => (inp.onchange = () => { for (const f of inp.files) if (files.length < 40) files.push(f); inp.value = ''; if (files.length) start(); });
      add(el.querySelector('#bpick')); add(el.querySelector('#bcam'));
    });
  }
  function renderReview(el, groups) {
    const cands = S.orders.filter((o) => ['compounding', 'rx_ready', 'done', 'need_rx'].includes(o.status));
    const rank = { compounding: 0, rx_ready: 1, done: 2, need_rx: 3 };
    for (const g of groups) {
      const m = cands.filter((o) => o.patient === g.name).sort((a, b) => rank[a.status] - rank[b.status] || (a.round || 0) - (b.round || 0))[0];
      g.card = m ? m.id : '';
    }
    const opt = (g) => `<option value="">— 건너뛰기 —</option>` + cands.map((o) => `<option value="${o.id}" ${o.id === g.card ? 'selected' : ''}>${esc(o.patient)} ${esc(roundTxt(o))} · ${esc(S.statuses[o.status])}</option>`).join('');
    el.querySelector('#bbody').innerHTML = `
      ${groups.map((g, k) => `<div class="hcard ${g.card ? 'done' : 'recall'}" data-g="${k}">
        <div><b class="nm">${esc(g.name || '이름 못 읽음')}</b> <span class="badge">🏷 ${g.labels.length}</span> <span class="badge">⚖️ ${g.scales.length}</span></div>
        <div class="thumbs">${[...g.labels, ...g.scales].slice(0, 6).map((d) => `<img src="data:image/jpeg;base64,${d}">`).join('')}</div>
        <label class="f"><span>붙일 카드</span><select data-card>${opt(g)}</select></label>
        <div data-warn></div>
        <label class="f"><span>무게 (g)</span><input data-wt type="number" inputmode="numeric" value="${g.weight || ''}"></label>
      </div>`).join('')}
      <div class="f"><span>보관 위치 (모두)</span><div class="seg" id="bloc">${['냉동', '냉장', '택배 선반', '데스크'].map((x, i) => `<button type="button" class="${i === 0 ? 'on' : ''}" data-v="${x}">${x}</button>`).join('')}</div></div>
      ${S.kakaoPhoto ? '<label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="bsend" checked style="width:auto"> 라벨 사진을 환자에게 카톡으로 보내기 (수신동의 환자만)</label>' : ''}
      <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="bok">확인 · 한 번에 조제완료</button></div>`;
    const warn = (box) => {
      const o = S.orders.find((x) => x.id === box.querySelector('[data-card]').value);
      box.className = `hcard ${o ? (o.status === 'need_rx' ? 'recall' : 'done') : 'hold'}`;
      box.querySelector('[data-warn]').innerHTML = o && o.status === 'need_rx' ? '<div class="warnbox">⛔ 처방전이 없는 카드예요. 처방전 받음 처리 후 올려 주세요.</div>' : '';
    };
    el.querySelectorAll('[data-g]').forEach((box) => { warn(box); box.querySelector('[data-card]').onchange = () => warn(box); });
    bindSeg(el);
    el.querySelector('#bloc').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; el.querySelectorAll('#bloc button').forEach((x) => x.classList.toggle('on', x === b)); };
    el.querySelector('#bok').onclick = async () => {
      const btn = el.querySelector('#bok'); btn.disabled = true;
      const loc = el.querySelector('#bloc .on')?.dataset.v || '냉동';
      const send = !!el.querySelector('#bsend')?.checked;
      const res = [];
      for (const box of el.querySelectorAll('[data-g]')) {
        const g = groups[Number(box.dataset.g)], id = box.querySelector('[data-card]').value;
        if (!id) continue;
        await load();
        let o = S.orders.find((x) => x.id === id);
        try {
          if (!o) throw new Error('카드를 찾을 수 없어요');
          if (o.status === 'need_rx') throw new Error('처방전 없음');
          if (o.status === 'rx_ready') o = await api('POST', `/api/herb/orders/${id}/move`, { to: 'compounding', version: o.version });
          if (o.status === 'compounding') o = await api('POST', `/api/herb/orders/${id}/move`, { to: 'done', version: o.version, location: loc });
          const r = await uploadPhotos(id, g.labels, send, g.scales, Number(box.querySelector('[data-wt]').value) || null);
          res.push(`✅ ${o.patient} ${roundTxt(o)}${r.weight ? ` ${r.weight}g` : ''}${msgToast(r.msg, ' · 카톡')}`);
        } catch (e) { res.push(`❌ ${g.name || '이름 없음'}: ${e.message}`); }
      }
      el.querySelector('#bbody').innerHTML = `<div class="hist">${res.map((x) => `<div>${esc(x)}</div>`).join('') || '<div>처리한 카드가 없어요</div>'}</div><div class="okrow"><button class="ab p" data-close>닫기</button></div>`;
      load();
    };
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
      <div class="rule" id="pushbox"><b>🔔 이 폰으로 알림 받기</b><br>
        조제할 약, 로젠 접수 필요, 회수, 재고 부족, 15일 확인 환자(아침 1회)를 알려 줘요. 잠금화면에는 이름이 가려져 보여요 (김○수).<br>
        <span id="pushstat">확인 중…</span><br>
        <small>지금 알림 받는 폰: ${(S.pushDevices || []).length ? esc((S.pushDevices || []).join(', ')) : '없음'}</small></div>
      <div class="rule"><b>📱 휴대폰에 앱으로 설치</b><br>
        ${matchMedia('(display-mode: standalone)').matches ? '✅ 지금 앱으로 쓰고 있어요.'
          : installEvt ? '<button class="ab p" data-a="install">홈 화면에 앱 설치</button>'
          : /iPhone|iPad/.test(navigator.userAgent) ? '사파리 아래 <b>공유(□↑)</b> → <b>홈 화면에 추가</b>'
          : '크롬 오른쪽 위 <b>⋮</b> → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>'}</div>
      <div class="panel" style="background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0">
        <h3>📋 하루 업무 보고 (텔레그램)</h3>
        <p class="sub">매일 저녁 자동으로 텔레그램에 보내요. 환자 이름은 가려서(김○수) 나가요.</p>
        <button class="ab" data-a="reportview">미리보기</button> <button class="ab p" data-a="reportsend">지금 보내기</button>
        <pre class="sum" id="reportbox" style="display:none"></pre>
      </div>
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
        ${S.photoRead ? `<label class="ab p" style="cursor:pointer">📷 약재 재고 스샷 올리기 (여러 장)<input type="file" id="herbshots" accept="image/*" multiple hidden></label>` : ''}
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
    const hs = body.querySelector('#herbshots');
    if (hs) hs.onchange = async () => {
      const files = [...hs.files].slice(0, 30); hs.value = ''; if (!files.length) return;
      const all = new Map(); const errs = []; let done = 0;
      toast(`스샷 ${files.length}장 읽는 중… (장당 10~30초)`);
      const queue = [...files];
      const worker = async () => { while (queue.length) { const f = queue.shift();
        try { const r = await api('POST', '/api/herb/scan-herbs', { image: await shrink(f, 2000) }); for (const x of r.rows) all.set(x.name, { ...(all.get(x.name) || {}), ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== '')) }); }
        catch (e) { errs.push(`${f.name}: ${e.message}`); }
        toast(`스샷 읽는 중… ${++done}/${files.length}`); } };
      await Promise.all([worker(), worker()]);
      if (!all.size) return toast('약재를 읽지 못했어요. ' + (errs[0] || ''), true);
      // 엑셀과 같은 미리보기 화면으로 보냄 → 확인 후 가져오기
      const rows = [['약재명', '단위', '오늘재고', '적정재고', '입고평균단가'], ...[...all.values()].map((x) => [x.name, x.unit || 'g', x.qty ?? '', x.proper ?? '', x.price ?? ''].map(String))];
      previewHerbs(rows);
      if (errs.length) toast(`${errs.length}장은 못 읽었어요. 다시 찍어 올려 주세요.`, true);
    };
    const fi = body.querySelector('#impfile');
    body.querySelectorAll('[data-import]').forEach((b) => (b.onclick = () => { fi.dataset.kind = b.dataset.import; fi.value = ''; fi.click(); }));
    fi.onchange = async () => {
      const file = fi.files[0]; if (!file) return;
      try {
        const rows = Array.from(await window.readSheetFile(file), (r) => Array.from(r || [], (c) => String(c ?? '').trim()));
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
      <p class="hint">숫자가 틀려 보이는 줄은 가져온 뒤 그 약재의 <b>실사</b>로 고치면 돼요.</p>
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

  // ---------- 처방 상세 (차트 처방 화면과 같은 항목) ----------
  const itemsToText = (items) => (items || []).map((i) => `${i.herb} ${i.dose}`).join(' ');
  const parseItems = (t) => [...String(t || '').matchAll(/([가-힣A-Za-z()]+)\s*([\d.]+)\s*g?/g)].map((m) => ({ herb: m[1], dose: Number(m[2]) })).filter((i) => i.dose > 0);
  const rxSummary = (o) => (o.cheop ? `${o.cheop}첩${o.packs ? `, ${o.packs}팩` : ''}${o.packsPerDay || o.days || o.cc ? ` (${[o.packsPerDay && `1일${o.packsPerDay}팩`, o.days && `${o.days}일`, o.cc && `${o.cc}cc`].filter(Boolean).join(', ')})` : ''}` : '');
  function rxHTML(o = {}, open = false) {
    return `<details class="rxbox" ${open ? 'open' : ''}><summary>📜 처방 상세 <small>(약재·팩수·복용법 — 처방전 출력과 약재 차감에 쓰여요)</small></summary>
      ${S.photoRead && o.id ? `<label class="ab" style="display:block;text-align:center;cursor:pointer;margin:6px 0">📷 차트 스샷으로 약재 다시 채우기<input type="file" accept="image/*" id="rxphoto" hidden></label><div id="rxphotomsg"></div>` : ''}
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
  // 사진 읽기 결과(약재·첩·팩·복용법)를 폼에 채움. 처방 상세를 열어 바로 확인하게 함
  function fillRxFromScan(el, f, d) {
    if (d.items?.length) f.itemsText.value = itemsToText(d.items);
    [['cheop', d.cheop], ['packsPerDay', d.packsPerDay], ['days', d.days], ['packs', d.packs], ['cc', d.cc]].forEach(([k, v]) => { if (v && f[k]) f[k].value = v; });
    if (d.dosage && f.dosage && !f.dosage.value) f.dosage.value = d.dosage;
    const box = el.querySelector('.rxbox'); if (box && d.items?.length) box.open = true;
    f.itemsText.dispatchEvent(new Event('input'));
  }
  // 이미 있는 카드: 차트 스샷으로 처방 상세만 다시 채우기 (다음 회차에 처방이 바뀌었을 때)
  function bindRxScan(el, f) {
    const inp = el.querySelector('#rxphoto'); if (!inp) return;
    inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      const msg = el.querySelector('#rxphotomsg');
      msg.innerHTML = '<div class="hint">⏳ 스샷 읽는 중… (5~15초)</div>';
      try {
        const d = await api('POST', '/api/herb/scan', { image: await shrink(file) });
        if (d.patient && f.patient.value && d.patient !== f.patient.value) msg.innerHTML = `<div class="warnbox">⚠ 스샷의 환자는 <b>${esc(d.patient)}</b>님인데 이 카드는 <b>${esc(f.patient.value)}</b>님이에요. 맞는 스샷인지 확인하세요.</div>`;
        else msg.innerHTML = `<div class="hint">✅ 약재 ${d.items.length}종 읽음. 용량이 맞는지 확인하고 저장하세요.</div>`;
        fillRxFromScan(el, f, d);
      } catch (err) { msg.innerHTML = `<div class="warnbox">${esc(err.message)}</div>`; }
      inp.value = '';
    };
  }
  const readRx = (f) => ({
    items: parseItems(f.itemsText.value), packsPerDay: f.packsPerDay.value || null, days: f.days.value || null,
    packs: f.packs.value || null, cc: f.cc.value || null, diag: f.diag.value,
  });

  function openNew(pre = {}) {
    const chips = (name, list) => (list && list.length > 1 ? `<div class="seg cand" data-cand="${name}">${list.slice(0, 8).map((v) => `<button type="button">${esc(v)}</button>`).join('')}</div>` : '');
    sheet(`<h3>새 한약 카드</h3>
      ${S.photoRead ? `<p><label class="ab p" style="display:block;text-align:center;font-size:17px;min-height:50px;line-height:32px;cursor:pointer">📷 스샷으로 한번에 채우기 (여러 장 선택)<input type="file" accept="image/*" multiple id="photo" hidden></label></p><p style="margin:-4px 0 8px;color:var(--mut);font-size:14px">차트·처방전·결제 내역·주소 메시지 스샷을 한꺼번에 고르면 이름·처방·약재·연락처·주소·결제·치료내용을 모두 채워요.</p><div id="photomsg"></div>` : ''}
      ${pre.fromChart ? '<div class="warnbox" style="background:var(--gl);color:var(--gd)">차트 화면에서 읽어 왔어요. <b>이름·처방이 맞는지 확인</b>하고, 후보가 여러 개면 맞는 것을 눌러 주세요.</div>' : ''}
      <form id="nf">
        <label class="f"><span>환자 이름 *</span><input name="patient" required autocomplete="off" value="${esc(pre.patient || '')}"></label>${chips('patient', pre.patients)}
        <div id="dupwarn"></div>
        <label class="f"><span>처방</span><input name="formula" placeholder="예: 당귀수산" list="formulas" value="${esc(pre.formula || '')}"></label>${chips('formula', pre.formulas)}
        ${doseHTML('')}
        <datalist id="formulas">${[...(S.recipes || []).map((r) => r.name), ...S.stock.map((s) => s.name)].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="f"><span>결제한 패키지 일수 (총 회차 자동 · 1회차 = ${S.cycle || 15}일)</span>
          ${segHTML('pkg', (S.pkgPresets || []).map((d) => [d, `${d}일`]), '')}
          <input name="pkgDays" type="number" min="15" max="730" inputmode="numeric" placeholder="직접 입력 (일)" style="margin-top:6px"><small id="pkginfo" style="color:var(--mut)"></small></div>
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
        <label class="f"><span>휴대폰 번호 (알림톡용 · 선택)</span><input name="phone" type="tel" placeholder="01012345678"></label>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="consent" style="width:auto"> 알림톡 수신 동의 받음</label>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="adConsent" style="width:auto"> 이벤트·할인 안내(광고) 수신 동의 받음</label>
        <label class="f"><span>주소</span><input name="address" autocomplete="off"></label>
        <div class="two">
          <label class="f"><span>결제액 (원)</span><input name="amount" inputmode="numeric"></label>
          <label class="f"><span>결제일</span><input name="payDate" type="date"></label>
        </div>
        <label class="f"><span>치료 내용</span><textarea name="treatment" rows="2" placeholder="증상·치료 목적"></textarea></label>
        <label class="f"><span>카톡방 링크 (선택)</span><input name="chatUrl" type="url" placeholder="https://open.kakao.com/..."></label>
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
          ['packsPerDay', 'days', 'packs', 'cc', 'diag'].forEach((k) => { if (past[k] != null && !f[k].value) f[k].value = past[k]; });
          f.itemsText.dispatchEvent(new Event('input'));
        }
        if (!f.formula.value && past.formula) f.formula.value = past.formula;
        const setSeg = (n, v) => el.querySelectorAll(`[data-seg="${n}"] button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v));
        setSeg('delivery', past.delivery); setSeg('kind', past.kind);
        const pf = prof(nm); for (const k of ['address', 'amount', 'payDate', 'treatment', 'chatUrl']) if (pf[k] && !f[k].value) f[k].value = pf[k];
        const c = contact(nm); if (c.phone && !f.phone.value) f.phone.value = c.phone; if (c.consent) f.consent.checked = true; if (c.adConsent) f.adConsent.checked = true;
      };
      const pkgApply = () => {
        const d = Number(f.pkgDays.value);
        const info = el.querySelector('#pkginfo');
        if (d >= 15) {
          f.total.value = Math.ceil(d / (S.cycle || 15)); if (!f.round.value) f.round.value = 1;
          const end = new Date(Date.parse(S.today) + d * 86400000).toISOString().slice(0, 10);
          info.textContent = ` → 총 ${f.total.value}회차 · 종료 ${md2(end)}`;
        } else info.textContent = '';
      };
      el.querySelector('[data-seg="pkg"]').addEventListener('change', () => { f.pkgDays.value = segVal(el, 'pkg') || ''; pkgApply(); });
      f.pkgDays.addEventListener('input', () => { el.querySelectorAll('[data-seg="pkg"] button').forEach((x) => x.classList.toggle('on', x.dataset.v === f.pkgDays.value)); pkgApply(); });
      bindDose(el, f);
      // 처방을 고르면 그 처방의 지난 복용법 자동 채움
      f.formula.addEventListener('change', () => { const d = (S.dosageByFormula || {})[f.formula.value.trim()]; if (d && !f.dosage.value) f.dosage.value = d; });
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
      const ph = el.querySelector('#photo');
      if (ph) ph.onchange = async () => {
        const files = [...ph.files].slice(0, 8); if (!files.length) return;
        const msg = el.querySelector('#photomsg');
        msg.innerHTML = `<div class="warnbox" style="background:var(--gl);color:var(--gd)">⏳ 사진 ${files.length}장 읽는 중… (10~30초)</div>`;
        try {
          const d = await api('POST', '/api/herb/scan', { images: await Promise.all(files.map((x) => shrink(x))) });
          const set = (k, v) => { if (v) f[k].value = v; };
          set('patient', d.patient); set('formula', d.formula); set('round', d.round); set('total', d.total); set('phone', d.phone);
          set('address', d.address); set('amount', d.amount); set('payDate', d.payDate); set('treatment', d.treatment);
          if (d.chartNo && !f.note.value.includes(d.chartNo)) f.note.value = [f.note.value, `차트번호 ${d.chartNo}`, d.memo].filter(Boolean).join(' / ');
          else if (d.memo) f.note.value = [f.note.value, d.memo].filter(Boolean).join(' / ');
          if (d.delivery) el.querySelectorAll('[data-seg="delivery"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.delivery));
          fillRxFromScan(el, f, d);
          const others = d.otherNames.filter((n) => n !== d.patient);
          msg.innerHTML = `<div class="warnbox" style="background:var(--gl);color:var(--gd)">📷 사진에서 읽었어요${d.items?.length ? ` (약재 ${d.items.length}종)` : ''}. <b>이름·처방·회차·약재 용량이 맞는지 꼭 확인</b>하세요.${d.patient ? '' : '<br><b>환자 이름을 못 읽었어요.</b> 직접 넣어 주세요.'}</div>`
            + (others.length ? `<div class="seg cand">${others.map((n) => `<button type="button" data-pick="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : '');
          msg.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { f.patient.value = b.dataset.pick; warn(); fillNext(); }));
          warn(); fillNext();
        } catch (err) { msg.innerHTML = `<div class="warnbox">${esc(err.message)}</div>`; }
        ph.value = '';
      };
      if (f.patient.value) { warn(); fillNext(); }
      f.onsubmit = async (e) => {
        e.preventDefault();
        const body = {
          patient: f.patient.value, formula: f.formula.value, round: f.round.value || null, total: f.total.value || null, cheop: f.cheop.value || null, ...readRx(f),
          hasRx: segVal(el, 'rx') === '1', kind: segVal(el, 'kind'), delivery: segVal(el, 'delivery'), note: f.note.value,
          phone: f.phone.value, consent: f.consent.checked, adConsent: f.adConsent.checked, pkgDays: Number(f.pkgDays.value) || 0, dosage: f.dosage.value,
          address: f.address.value, amount: f.amount.value, payDate: f.payDate.value, treatment: f.treatment.value, chatUrl: f.chatUrl.value,
        };
        try {
          const r = await api('POST', '/api/herb/orders', body);
          el.remove(); toast('카드를 만들었어요' + msgToast(r.welcome, ' · 시작 인사 카톡 보냄'), r.welcome && !r.welcome.ok && r.welcome.error !== '알림톡 미설정' && r.welcome.error !== '연락처 없음'); load();
        }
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
        <div class="f"><span>🏷 라벨 사진 (환자에게 카톡으로 가요)</span>${photoInput('dph')}</div>
        <div class="f"><span>⚖️ 저울 사진 (내부 기록용, 환자에게 안 감)</span>${photoInput('dsc')}</div>
        <label class="f"><span>무게 (g)</span><input id="wt" type="number" inputmode="numeric" min="1" max="20000" placeholder="예: 868"></label>
        ${S.kakaoPhoto ? `<label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sendph" style="width:auto" checked ${msgWhy(o.patient) ? 'disabled' : ''}> 사진을 환자에게 카톡으로 보내기 ${msgWhy(o.patient) ? `<small>(${esc(msgWhy(o.patient))})</small>` : `<small>${esc(maskPhone(contact(o.patient).phone))}</small>`}</label>` : ''}
        ${o.status === 'compounding' ? useHTML('done', () => '') : ''}
        ${o.status === 'compounding' ? herbDeductHTML(o) : ''}
        <label class="f"><span>메모 (선택)</span><input id="mn"></label>
        <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok">완료</button></div>`, (el) => {
        el.querySelectorAll('[data-loc]').forEach((b) => (b.onclick = () => { el.querySelector('#loc').value = b.dataset.loc; }));
        const getPh = bindPhotoInput(el, 'dph'), getSc = bindPhotoInput(el, 'dsc');
        el.querySelector('#ok').onclick = async () => {
          try {
            await api('POST', `/api/herb/orders/${id}/move`, { ...body, location: el.querySelector('#loc').value, note: el.querySelector('#mn').value, use: readUse(el, 'done'), deductHerbs: el.querySelector('#dh') ? el.querySelector('#dh').checked : false });
            el.remove();
            let extra = '';
            const wt = Number(el.querySelector('#wt').value) || null;
            if (getPh().length || getSc().length || wt) {
              toast('조제완료 · 사진 올리는 중…');
              const r = await uploadPhotos(id, getPh(), !!el.querySelector('#sendph')?.checked, getSc(), wt);
              extra = ` · 라벨 ${r.photos}장${r.weight ? ` · ${r.weight}g` : ''}` + msgToast(r.msg, ' · 카톡 보냄');
            }
            toast('조제완료' + extra); load();
          }
          catch (e) { toast(e.message, true); if (e.status === 409) { el.remove(); load(); } }
        };
      });
    }
    if (to === 'sent' && needTrack(o)) return openTrack(id, () => move(id, to));
    if (to === 'sent') {
      // 잘못 보내는 사고 방지: 보내기 직전 한 번 더 확인
      return sheet(`<h3>보내기 전 확인</h3>
        <div class="warnbox" style="background:var(--gl);color:var(--gd)">
          환자: <b style="font-size:18px">${esc(o.patient)}</b><br>
          처방: <b>${esc(o.formula || '미기재')}</b> · 회차: <b>${esc(roundTxt(o) || '-')}</b><br>
          보관 위치: <b>${esc(o.location || '-')}</b> · 조제: ${esc(o.assignee || '-')}<br>
          방법: <b>${esc(o.delivery)}</b>${o.tracking ? ` · 송장 <b>${esc(o.tracking)}</b>` : ''}</div>
        ${o.delivery === '택배' ? (msgWhy(o.patient)
          ? `<div class="warnbox">💬 환자 알림톡 <b>안 보냄</b>: ${esc(msgWhy(o.patient))}. <a href="#" data-open="${o.id}">연락처·동의 넣기</a></div>`
          : `<div class="warnbox" style="background:var(--gl);color:var(--gd)">💬 발송 완료를 누르면 <b>${esc(maskPhone(contact(o.patient).phone))}</b>로 배송 안내 알림톡이 갑니다.</div>`) : ''}
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="chk" style="width:auto"> 약 봉투의 이름·처방이 위와 같은 것을 눈으로 확인했어요</label>
        ${o.delivery === '택배' ? useHTML('sent', (x) => (x.name === '택배 박스' ? 1 : '')) : ''}
        <label class="f"><span>메모</span><input id="mn"></label>
        <div class="okrow"><button class="ab" data-close>취소</button><button class="ab p" id="ok" disabled>${o.delivery === '택배' ? '발송 완료' : '수령 완료'}</button></div>`, (el) => {
        const ok = el.querySelector('#ok');
        el.querySelector('#chk').onchange = (e) => { ok.disabled = !e.target.checked; };
        ok.onclick = async () => {
          try {
            const r = await api('POST', `/api/herb/orders/${id}/move`, { ...body, note: el.querySelector('#mn').value, use: o.delivery === '택배' ? readUse(el, 'sent') : [] });
            const mt = r.msg ? (r.msg.ok ? ' · 알림톡 보냄' : ` · 알림톡 안 보냄(${r.msg.error})`) : '';
            el.remove(); toast((r.nextCard ? `발송 완료 · ${r.nextCard.round}회차 카드 자동 생성` : '발송 기록 완료') + mt, r.msg && !r.msg.ok && r.msg.error !== '알림톡 미설정'); load();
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
    sheet(`<h3>${esc(o.patient)} <span class="badge">${esc(S.statuses[o.status])}</span> <button type="button" class="ab" data-profile="${esc(o.patient)}" style="min-height:32px">📋 한눈에 보기</button></h3>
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
        <label class="f"><span>패키지 일수${o.pkgStart ? ` (결제 ${md2(o.pkgStart)} → 종료 ${md2(o.pkgEnd)})` : ''} · 비우면 없음</span><input name="pkgDays" type="number" min="15" max="730" inputmode="numeric" value="${o.pkgDays || ''}"></label>
        <div class="f"><span>구분</span>${segHTML('kind', [['비급여', '비급여'], ['자보', '자보'], ['기타', '기타']], o.kind)}</div>
        <div class="f"><span>받는 방법</span>${segHTML('delivery', [['택배', '택배'], ['직수', '직수'], ['내원', '내원']], o.delivery)}</div>
        ${doseHTML(o.dosage)}
        <label class="f"><span>보관 위치</span><input name="location" value="${esc(o.location)}"></label>
        ${['need_rx', 'rx_ready'].includes(o.status) ? `<label class="f"><span>조제 예정일 (이 날 알림)</span><input name="dueDate" type="date" value="${esc(o.dueDate || '')}"></label>` : ''}
        ${o.delivery === '택배' ? `<label class="f"><span>로젠 송장번호</span><input name="tracking" inputmode="numeric" value="${esc(o.tracking || '')}"></label>` : ''}
        <label class="f"><span>메모</span><textarea name="note" rows="2">${esc(o.note)}</textarea></label>
        <div class="okrow"><button type="button" class="ab" data-close>닫기</button><button class="ab p">수정 저장</button></div>
      </form>
      <h4 style="margin:18px 0 6px">환자 연락 (알림톡)</h4>
      <form id="cf">
        <label class="f"><span>휴대폰 번호</span><input name="phone" type="tel" value="${esc(contact(o.patient).phone)}" placeholder="01012345678"></label>
        <label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="consent" style="width:auto" ${contact(o.patient).consent ? 'checked' : ''}> 환자가 카카오 알림톡(진료·배송 안내) 수신에 <b>동의</b>했어요</label>
        <button class="ab">연락처 저장</button>
        ${o.status === 'sent' && o.tracking ? '<button type="button" class="ab" id="resend">💬 배송 안내 다시 보내기</button>' : ''}
      </form>
      ${(o.messages || []).length ? `<div class="hist">${[...o.messages].reverse().map((m) => `<div><time>${fmt(m.at)}</time>${esc(m.type)} ${m.ok ? '✅ 보냄' : '❌ ' + esc(m.error)}</div>`).join('')}</div>` : ''}
      <h4 style="margin:18px 0 6px">기록</h4>
      <div class="hist">${[...o.history].reverse().map((h) => `<div><time>${fmt(h.at)}</time><b>${esc(h.by)}</b> ${h.from && h.from !== h.to ? esc(S.statuses[h.from]) + ' → ' : ''}${esc(S.statuses[h.to])}${h.note ? ' · ' + esc(h.note) : ''}</div>`).join('')}</div>
      <p><button class="ab p" id="print">🖨 처방전 출력</button></p>
      ${['need_rx', 'rx_ready'].includes(o.status) ? '<p><button class="ab w" id="del">잘못 만든 카드 삭제</button></p>' : ''}`, (el) => {
      bindSeg(el);
      const f = el.querySelector('#ef');
      bindRx(el, f); bindRxScan(el, f);
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('PATCH', `/api/herb/orders/${id}`, {
            version: o.version, patient: f.patient.value, formula: f.formula.value, round: f.round.value || null, total: f.total.value || null, cheop: f.cheop.value || null, ...readRx(f),
            kind: segVal(el, 'kind'), delivery: segVal(el, 'delivery'), location: f.location.value, note: f.note.value,
            pkgDays: Number(f.pkgDays.value) || 0, dosage: f.dosage.value,
            ...(f.tracking ? { tracking: f.tracking.value } : {}),
            ...(f.dueDate && f.dueDate.value ? { dueDate: f.dueDate.value } : {}),
          });
          el.remove(); toast('저장했어요'); load();
        } catch (err) { toast(err.message, true); }
      };
      el.querySelector('#print').onclick = () => printRx(o);
      bindDose(el, f);
      const cf = el.querySelector('#cf');
      cf.onsubmit = async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/herb/contact', { patient: o.patient, phone: cf.phone.value, consent: cf.consent.checked }); toast('연락처 저장'); load(); }
        catch (err) { toast(err.message, true); }
      };
      const rs = el.querySelector('#resend');
      if (rs) rs.onclick = async () => {
        try { const r = await api('POST', `/api/herb/orders/${id}`, { resend: true }); toast(r.msg.ok ? '알림톡 보냄' : '안 보냄: ' + r.msg.error, !r.msg.ok); el.remove(); load(); }
        catch (err) { toast(err.message, true); }
      };
      const del = el.querySelector('#del');
      if (del) del.onclick = async () => {
        if (!confirm(`${o.patient}님 카드를 삭제할까요?`)) return;
        try { await api('DELETE', `/api/herb/orders/${id}`); el.remove(); load(); } catch (err) { toast(err.message, true); }
      };
    });
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-a],[data-move],[data-open],[data-me],[data-stock],[data-stockset],[data-stockin],[data-stockmin],[data-follow],[data-track],[data-pcontact],[data-again],[data-photo],[data-hin],[data-hset],[data-hmin],[data-profile]');
    if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
    if (t.dataset.me) { localStorage.setItem(LS.me, t.dataset.me); render(); openPending(); return; }
    if (t.dataset.photo) return openPhoto(t.dataset.photo);
    if (t.dataset.pcontact) return openContact(t.dataset.pcontact);
    if (t.dataset.profile) { document.querySelectorAll('.sheet').forEach((x) => x.remove()); return openProfile(t.dataset.profile); }
    if (t.dataset.again) { tab = 'board'; render(); openNew(); const f = document.querySelector('#nf'); f.patient.value = t.dataset.again; f.round.value = 1; f.patient.dispatchEvent(new Event('input')); f.patient.dispatchEvent(new Event('change')); return; }
    if (t.dataset.track) { document.querySelectorAll('.sheet').forEach((x) => x.remove()); return openTrack(t.dataset.track); }
    if (t.dataset.follow) return follow(t.dataset.follow, t.dataset.p);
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
      case 'reportview': {
        try { const r = await api('GET', '/api/herb/report'); const bx = $app.querySelector('#reportbox'); bx.style.display = 'block'; bx.textContent = r.text + (r.telegram ? `\n\n(매일 ${r.hour}시 자동 전송)` : '\n\n⚠ 텔레그램이 설정되지 않아 자동 전송이 꺼져 있어요.'); }
        catch (err) { toast(err.message, true); }
        break;
      }
      case 'reportsend': {
        try { await api('POST', '/api/herb/report'); toast('텔레그램으로 보냈어요'); } catch (err) { toast(err.message, true); }
        break;
      }
      case 'togglerc': showRecipes = !showRecipes; render(); break;
      case 'pushon': pushOn(); break;
      case 'pushoff': { const sub = await mySub(); if (sub) { await api('POST', '/api/herb/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); } toast('알림을 껐어요'); await load(); pushStatus(); break; }
      case 'pushtest': { const sub = await mySub(); try { await api('POST', '/api/herb/push/test', { endpoint: sub.endpoint }); toast('보냈어요. 잠시 후 알림이 와요'); } catch (e) { toast(e.message, true); } break; }
      case 'install': if (installEvt) { installEvt.prompt(); installEvt = null; } break;
      case 'evcsv': {
        const ev = patientList().filter((x) => x.done && x.c.phone && x.c.adConsent);
        const rows = [['이름', '휴대폰', '마지막 처방', '마지막 발송일'], ...ev.map((x) => [x.name, x.c.phone, x.last.formula || '', (x.last.sentAt || '').slice(0, 10)])];
        const csv = '\ufeff' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `이벤트대상_${quarter().replace(/\s/g, '')}.csv`; a.click();
        break;
      }
      case 'batch': openBatch(); break;
      case 'newphoto': openNew(); document.querySelector('#photo')?.click(); break;
      case 'depart': openDepart(); break;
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

  // 앱으로 설치 (안드로이드 크롬: 설치 버튼 / 아이폰 사파리: 공유 → 홈 화면에 추가)
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (tab === 'settings') render(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  render();
  if (localStorage.getItem(LS.token)) load();
})();
