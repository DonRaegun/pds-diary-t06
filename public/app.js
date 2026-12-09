// 화면 글자는 전부 textContent로 넣는다(innerHTML 금지) → 입력한 <script>도 글자 그대로 보임.
const $ = (s) => document.querySelector(s);
const app = $('#app');

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false && v !== null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== '').map((k) => (k instanceof Node ? k : String(k))));
  return el;
}

function toast(msg, ok = true) {
  const t = h('div', { class: ok ? 'toast ok' : 'toast err', role: ok ? 'status' : 'alert' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 4000);
}

async function api(path, body, method = body ? 'POST' : 'GET', opts = {}) {
  const res = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body), ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패 (${res.status})`);
  return data;
}

// 날짜는 'YYYY-MM-DD' 문자열(한국 시간 달력 날짜)
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dow = (d) => WEEK[new Date(d + 'T00:00:00Z').getUTCDay()];
const md = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
const ymd = (d) => (d.slice(0, 4) === today().slice(0, 4) ? '' : d.slice(0, 4) + '년 ') + md(d); // 올해가 아니면 연도도
const dayOfYear = (d) => Math.round((Date.parse(d) - Date.parse(d.slice(0, 4) + '-01-01')) / 864e5) + 1;
const fmtTime = (iso) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
const formData = (form) => Object.fromEntries(new FormData(form));

const PRIORITY = { 1: '높음', 2: '보통', 3: '낮음' };
const hhmm = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const prioSelect = (v = 2) => h('select', { name: 'priority', 'aria-label': '우선순위' }, Object.entries(PRIORITY).map(([k, t]) => h('option', { value: k, selected: String(v) === k }, '우선순위 ' + t)));
const MOODS = { great: '최고', good: '좋음', soso: '보통', tired: '피곤', sad: '우울' };

// 주소: #day/날짜[/항목] · #plans[/ID|new[/항목]]
function route() {
  const [view, a = '', b = ''] = location.hash.slice(1).split('/');
  if (view === 'plans') return { view, planId: a, metric: b };
  if (view === 'calendar') return { view, month: /^\d{4}-\d{2}$/.test(a) ? a : (lastDay ?? today()).slice(0, 7) };
  return { view: 'day', date: /^\d{4}-\d{2}-\d{2}$/.test(a) ? a : today(), metric: b };
}

function submitter(fn) {
  return async (e) => {
    e.preventDefault();
    try { await fn(formData(e.target), e.target); } catch (err) { toast(err.message, false); }
  };
}

/* ───────── 일기 자동 저장 ───────── */

let saveTimer = null;
const setSaveState = (text) => { const s = document.getElementById('save-state'); if (s) s.textContent = text; };
async function saveEntry(opts = {}) {
  clearTimeout(saveTimer); saveTimer = null;
  const f = document.getElementById('entry');
  if (!f) return;
  const d = formData(f); // form="entry"로 묶인 오른쪽 쪽의 잘된 점·바꿀 점도 함께 담긴다
  const body = { mood: d.mood ?? '', title: d.title ?? '', body: d.body ?? '', went_well: d.went_well ?? '', to_change: d.to_change ?? '' };
  if (![body.title, body.body, body.went_well, body.to_change].some((v) => v.trim())) return setSaveState('쓰기 시작하면 자동으로 저장됩니다'); // 서버는 빈 일기를 거절
  setSaveState('저장 중…');
  try { const e = await api(`/days/${f.dataset.date}/entry`, body, 'PUT', opts); setSaveState('저장됨 · ' + fmtTime(e.updated_at)); }
  catch (err) { setSaveState('저장하지 못했습니다'); toast(err.message, false); }
}
document.addEventListener('input', (e) => {
  if (e.target.form?.id !== 'entry') return;
  setSaveState('입력 중…');
  clearTimeout(saveTimer); saveTimer = setTimeout(saveEntry, 800);
});
addEventListener('pagehide', () => { if (saveTimer) saveEntry({ keepalive: true }); });

// 책갈피 아이콘(선 그림)
function icon(d) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', d); s.append(p);
  return s;
}
const ICONS = {
  day: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  plans: 'M10 6h10M10 12h10M10 18h10M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17',
};

const page = (side, body, folio) => h('section', { class: 'page ' + side }, h('div', { class: 'page-body' }, body), folio && h('p', { class: 'folio' }, folio));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce), (max-width: 900px)').matches;

// 책장 넘기기: 종이를 세로 띠 10개로 나눠, 바깥 모서리부터 들리며 휘어져 넘어가게 한다(GPT 제안 바탕)
const STRIPS = 10, FLIP_MS = 1000, MAX_BEND = 65 * Math.PI / 180;
// 애니메이션용 복제본: 진짜 화면과 id·양식이 겹치지 않게 끊는다
function inertClone(source) {
  const clone = source.cloneNode(true);
  for (const el of [clone, ...clone.querySelectorAll('*')]) {
    el.removeAttribute('id');
    // 복제한 라디오가 진짜 일기 양식의 기분 선택을 바꾸지 않도록 양식 연결을 끊는다
    if (el.matches('input, select, textarea')) { el.removeAttribute('name'); el.removeAttribute('form'); }
  }
  clone.inert = true;
  return clone;
}
function flipFace(source, cls, cropX, W, H, carry = true) {
  const clone = inertClone(source);
  if (!carry) clone.querySelector('.page-ribbon')?.remove(); // 리본을 싣고 가지 않는 장이면 복제본에서 뺀다
  clone.style.width = W + 'px'; clone.style.height = H + 'px'; clone.style.left = -cropX + 'px';
  const face = h('div', { class: 'flip-face ' + cls });
  face.append(clone);
  return face;
}
async function flip(spread, oldL, oldR, newL, newR, next, sheets = 1, ms = FLIP_MS, carry = false) {
  // 넘어가는 종이 밑에 깔릴 쪽: 다음 = 옛 왼쪽 | 새 오른쪽, 이전 = 새 왼쪽 | 옛 오른쪽
  spread.replaceChildren(next ? oldL : newL, next ? newR : oldR);
  const under = next ? newR : newL; // 넘어가는 종이와 같은 자리
  const r = under.getBoundingClientRect(), s = spread.getBoundingClientRect();
  const W = r.width, H = r.height, sw = W / STRIPS, dir = next ? 1 : -1;
  if (!W || !H) return spread.replaceChildren(newL, newR);
  const front = next ? oldR : oldL, back = next ? newL : newR;
  const spine = (next ? r.left : r.right) - s.left;
  const shadow = h('div', { class: 'flip-shadow' });
  Object.assign(shadow.style, { left: spine - W * 0.9 + 'px', top: r.top - s.top + H * 0.02 + 'px', width: W * 1.8 + 'px', height: H * 0.98 + 'px' });
  // 여러 장을 넘길 때: 맨 앞 장(휘는 종이)이 먼저 가고 빈 종이들이 GAP ms씩 늦게 따라온다.
  // 새 왼쪽 쪽은 마지막에 내려앉는 종이의 뒷면에 붙인다(실제 책처럼 맨 뒤 장이 맨 위에 덮인다).
  const GAP = 40, extra = sheets - 1, dur = ms - extra * GAP;
  const blank = () => h('div', { class: 'flip-face sheet-blank' });
  const followers = Array.from({ length: extra }, (_, k) => {
    const last = k === extra - 1;
    const sheet = h('div', { class: 'flip-sheet' }, blank(), last ? flipFace(back, 'flip-back', 0, W, H, carry) : h('div', { class: 'flip-face flip-back sheet-blank' }));
    Object.assign(sheet.style, { width: W + 'px', height: H + 'px', left: (next ? spine : spine - W) + 'px', top: r.top - s.top + 'px', transformOrigin: next ? 'left center' : 'right center' });
    return sheet;
  });
  const strips = Array.from({ length: STRIPS }, (_, i) => {
    const strip = h('div', { class: 'flip-strip' },
      flipFace(front, 'flip-front', next ? i * sw : W - (i + 1) * sw, W, H, carry),
      extra ? h('div', { class: 'flip-face flip-back sheet-blank' }) // 뒤따르는 종이가 있으면 맨 앞 장의 뒷면은 빈 종이
        : flipFace(back, 'flip-back', next ? W - (i + 1) * sw : i * sw, W, H, carry)); // 뒷면은 거울처럼 반대 순서로 자른다
    Object.assign(strip.style, { width: sw + 1 + 'px', height: H + 'px', left: (next ? spine : spine - sw) + 'px', top: r.top - s.top + 'px', transformOrigin: next ? 'left center' : 'right center' });
    return strip;
  });
  const layer = h('div', { class: 'flip-layer', 'aria-hidden': true }, shadow, followers.reverse(), strips);
  followers.reverse();
  spread.append(layer);

  const ease = (t) => Math.PI * (1 - Math.cos(Math.PI * t)) / 2;
  const draw = (ms) => {
    const t = Math.min(ms / dur, 1);
    followers.forEach((sheet, k) => {
      // 놓여 있을 땐 맨 앞 장 밑(-z), 넘어간 뒤엔 뒤에 온 종이일수록 위(+z)로 쌓이게 회전과 함께 z를 둔다
      const a = ease(Math.min(Math.max((ms - (k + 1) * GAP) / dur, 0), 1));
      sheet.style.transform = `rotateY(${-dir * a}rad) translateZ(${-(k + 1) * 0.6}px)`;
      sheet.style.setProperty('--flip-shade', (0.12 * Math.abs(Math.sin(a))).toFixed(3));
    });
    const base = Math.PI * (1 - Math.cos(Math.PI * t)) / 2;  // easeInOutSine으로 0→180도
    const bendT = Math.sin(Math.PI * t) ** 2;                // 처음·끝은 평평, 중간에 가장 많이 휨
    let x = 0, z = 0;
    strips.forEach((strip, i) => {
      const u = (i + 0.5) / STRIPS;                          // 책등 0 → 바깥 모서리 1
      const a = Math.min(Math.PI, base + MAX_BEND * bendT * u ** 1.7); // 바깥 띠일수록 먼저 들린다
      strip.style.transform = `translate3d(${dir * x}px,0,${z}px) rotateY(${-dir * a}rad)`; // 앞 띠 끝에 이어 붙임
      strip.style.setProperty('--flip-shade', (0.14 * Math.abs(Math.sin(a)) + 0.06 * bendT * u).toFixed(3));
      x += sw * Math.cos(a); z += sw * Math.sin(a);
    });
    shadow.style.opacity = (0.65 * Math.sin(Math.PI * t) ** 1.5).toFixed(3);
  };
  draw(0);
  const total = dur + extra * GAP, ctl = drag; // 모서리를 끌고 있으면 손 위치가 진행도를 정한다
  const done = await new Promise((resolve) => {
    let over = false, guard;
    const finish = (ok) => { if (!over) { over = true; clearTimeout(guard); resolve(ok); } };
    const play = (from, to, len) => { // from→to(0~1)로 len ms 동안 재생
      const start = performance.now();
      const frame = (now) => {
        if (over) return;
        const k = Math.min((now - start) / len, 1), p = from + (to - from) * k;
        draw(p * total);
        k < 1 ? requestAnimationFrame(frame) : finish(to === 1);
      };
      requestAnimationFrame(frame);
      guard = setTimeout(() => { draw(to * total); finish(to === 1); }, len + 400); // 탭이 가려져 프레임이 멈춰도 갇히지 않게
    };
    if (!ctl) return play(0, 1, total);
    const follow = () => {
      if (over) return;
      if (!ctl.released) { draw(ctl.t * total); return requestAnimationFrame(follow); }
      const to = ctl.t > 0.35 ? 1 : 0; // 1/3 넘게 끌었으면 넘기고, 아니면 제자리로
      play(ctl.t, to, Math.max(Math.abs(to - ctl.t) * total, 120));
    };
    requestAnimationFrame(follow);
  });
  if (ctl) drag = null;
  spread.replaceChildren(done ? newL : oldL, done ? newR : oldR);
  return done;
}

// 표지 넘김: 닫힌 책(오른쪽 반)의 표지가 책등을 축으로 왼쪽으로 열린다.
// 표지 뒷면에는 펼친 책 왼쪽 절반의 복제본을 붙여, 내려앉는 순간 진짜 화면과 그대로 이어진다(GPT 제안).
function openBook(book) {
  const copy = inertClone(book);
  copy.classList.add('cover-copy');
  copy.style.width = book.offsetWidth + 'px'; copy.style.height = book.offsetHeight + 'px';
  const back = h('div', { class: 'cover-back' });
  back.append(copy);
  const cover = h('div', { class: 'cover', 'aria-hidden': true },
    h('div', { class: 'cover-front' }, h('b', {}, 'PDS Diary'), h('small', {}, today().slice(0, 4))), back);
  book.append(cover);
  book.classList.add('opening');
  return new Promise((done) => {
    const end = () => { if (!cover.isConnected) return; cover.remove(); book.classList.remove('opening'); done(); };
    cover.addEventListener('animationend', (e) => e.target === cover && end());
    setTimeout(end, 1900); // 애니메이션 이벤트가 안 와도 끝낸다
  });
}

let quiet = false, prevHash = location.hash;
let lastStack = null;
// 종이 단면(GPT 제안): 옆면과 밑단을 하나의 윤곽으로 그린다. 옆 두께 L/R → 밑단 0.85배+1px,
// 바깥 모서리는 둥글게 돌아 밑단으로 이어지고, 책등 쪽 44px 구간에서 곡선으로 3px까지 얇아진다.
// 종이 결은 같은 윤곽을 안쪽으로 겹겹이 그린 선이라 모서리에서 세로줄이 가로줄로 자연스럽게 돈다.
const SVGNS = 'http://www.w3.org/2000/svg', PAD = 24;
function stackSide(W, H, T, q, right, c) { // c = 책등에서 양쪽이 만나는 밑단 두께
  const M = W / 2, b = (0.85 * T + 1) * q, rr = 1 + 4 * q, s = right ? 1 : -1;
  const x = PAD + (right ? W + T * q : -T * q), cx = PAD + M, y = H + b, inner = cx + s * 60; // 책등에서 바깥쪽으로 60px 구간에서 완만하게
  const edge = PAD + (right ? W : 0), top = Math.min(Math.max(4 + 1.6 * T * q, 10 * q), 28); // GPT: 10~28px로 묶어 두꺼운 쪽이 벌어져 보이지 않게 // 위쪽은 쪽 모서리 밑에서 곡선으로 부드럽게 빠져나온다
  return `M${cx} 2 L${edge - s * 6} 2 Q${x} 2 ${x} ${top} L${x} ${y - rr} Q${x} ${y} ${x - s * rr} ${y} ` +
    `L${inner} ${y} C${inner - s * 30} ${y} ${cx + s * 22} ${H + c * q} ${cx} ${H + c * q} Z`;
}
function drawStack(svg, spread, [L, R]) {
  const W = spread.offsetWidth, H = spread.offsetHeight;
  if (!W || !H) return;
  Object.assign(svg.style, { left: spread.offsetLeft - PAD + 'px', top: spread.offsetTop + 'px', width: W + 2 * PAD + 'px', height: H + PAD + 'px' });
  svg.setAttribute('viewBox', `0 0 ${W + 2 * PAD} ${H + PAD}`);
  const path = (d, cls) => { const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); p.setAttribute('class', cls); return p; };
  const kids = [], c = 0.75 * (0.85 * (L + R) / 2 + 1); // 양쪽이 같은 높이에서 만나 책등에 틈·계단이 없다
  for (const [T, right] of [[L, false], [R, true]]) {
    kids.push(path(stackSide(W, H, T, 1, right, c), 'stack-fill'));
    const n = Math.max(2, Math.round(T / 1.8));
    for (let k = 1; k < n; k++) kids.push(path(stackSide(W, H, T, k / n, right, c), 'stack-line'));
    kids.push(path(stackSide(W, H, T, 1, right, c), 'stack-rim'));
  }
  svg.replaceChildren(...kids);
}
function animateStack(svg, spread, from, to, ms) { // 넘기는 시간 동안 두께가 조금씩 옮겨 간다
  const start = performance.now();
  const step = (now) => {
    const k = Math.min((now - start) / ms, 1), e = k * k * (3 - 2 * k);
    if (!svg.isConnected) return;
    drawStack(svg, spread, [0, 1].map((i) => from[i] + (to[i] - from[i]) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
addEventListener('resize', () => { const svg = app.querySelector('.stack-edge'), sp = app.querySelector('.spread'); if (svg && sp && lastStack) drawStack(svg, sp, lastStack); });
let lastDay = null, lastView = null, lastMonth = null, lastRibbon = null, drag = null, turning = Promise.resolve();
async function render() {
  await turning; // 넘기는 중에 또 누르면 넘김이 끝난 뒤 차례로 처리
  if (saveTimer) await saveEntry(); // 다른 날로 넘기기 전에 쓰던 일기부터 저장
  const r = route();
  const still = quiet; quiet = false; // 끌다 되돌린 직후엔 넘김 없이 다시 그린다
  try {
    const { left, right, folio } = r.view === 'plans' ? await plansView(r) : r.view === 'calendar' ? await calendarView(r) : await dayView(r);
    const newL = page('left', left, folio?.[0]), newR = page('right', right, folio?.[1]);
    // 오늘 쪽에는 리본이 종이 위에 놓여 있다: 쪽의 일부라 넘길 때 종이와 함께 넘어간다
    // 리본은 종이의 일부로 그린다(GPT 제안): 오늘 = 오른쪽 쪽 위에 몸통+아래 끝, 미래(달력·계획 포함) = 왼쪽 쪽 밑으로 끝만,
    // 과거 = 오른쪽 쪽 밑으로 끝만. 그래서 리본이 넘어가는 종이에 실려 함께 넘어가고, 끊기거나 바닥을 미끄러지지 않는다.
    const ribbonAt = r.view !== 'day' ? 'future' : r.date === today() ? 'today' : r.date > today() ? 'future' : 'past';
    (ribbonAt === 'future' ? newL : newR).append(h('a', { class: 'page-ribbon ' + ribbonAt, href: '#day/' + today(), 'aria-label': '오늘 일기로', title: '오늘로 이동' }, h('span', { class: 'ribbon-tip' }, '오늘로')));
    // 리본이 책등 반대편으로 옮겨 갈 때만 넘어가는 종이가 리본을 싣고 간다(아니면 리본은 더 깊은 쪽에 그대로)
    const carry = lastRibbon !== null && (lastRibbon === 'future') !== (ribbonAt === 'future');
    lastRibbon = ribbonAt;
    if (r.view !== 'plans') { // 끌어 넘길 수 있는 모서리 (키보드는 날짜 줄·화살표로 이동)
      newL.append(h('i', { class: 'corner prev', title: '끌어서 이전 쪽으로', 'aria-hidden': true }));
      newR.append(h('i', { class: 'corner next', title: '끌어서 다음 쪽으로', 'aria-hidden': true }));
    }
    const oldSpread = app.querySelector('.spread');
    const oldL = oldSpread?.querySelector(':scope > .page.left'), oldR = oldSpread?.querySelector(':scope > .page.right');
    const prevDay = lastDay, prevView = lastView, prevMonth = lastMonth;
    if (r.view === 'calendar') lastMonth = r.month;
    if (r.view === 'day') lastDay = r.date; // 달력·일기 책갈피가 마지막으로 본 날을 기억
    lastView = r.view;
    const spread = h('div', { class: 'spread' });
    // 종이 단면 두께: 한 해 중 지금 쪽의 위치만큼 왼쪽(넘긴 쪽)이 두꺼워지고 오른쪽이 얇아진다
    // 책 구성 = 책갈피 순서: 앞쪽 일기(4~38%, 날짜 순) → 가운데 달력(50%) → 맨 뒤 계획(94%)
    // 일기는 늘 왼쪽이 얇고 오른쪽이 두껍다, 달력은 양쪽 비슷, 계획은 왼쪽이 두껍다
    const f = r.view === 'calendar' ? 0.5 : r.view === 'plans' ? 0.94 : 0.04 + 0.34 * (dayOfYear(r.date) - 1) / 364, stack = [Math.round(3 + 15 * f), Math.round(3 + 15 * (1 - f))];
    const book = h('div', { class: 'book' });
    const edge = document.createElementNS(SVGNS, 'svg');
    edge.setAttribute('class', 'stack-edge'); edge.setAttribute('aria-hidden', 'true');
    book.append(edge, 
      h('nav', { class: 'bookmarks', 'aria-label': '책갈피' }, [['day', '일기', '#day/' + (lastDay ?? today())], ['calendar', '달력', '#calendar'], ['plans', '계획', '#plans']].map(([k, label, href]) =>
        h('a', { href, class: k === r.view ? 'on' : '', 'aria-current': k === r.view ? 'page' : null }, icon(ICONS[k]), h('span', {}, label)))),
      spread);
    app.replaceChildren(book);
    const prevStack = lastStack ?? stack;
    lastStack = stack;
    // 책갈피로 다른 곳을 펼치거나 다른 날짜로 갈 때 책장을 넘긴다(책갈피 순서·날짜 순서대로 방향)
    const order = ['day', 'calendar', 'plans']; // 책 속 위치 순서 = 책갈피 순서
    const next = prevView !== r.view ? order.indexOf(r.view) > order.indexOf(prevView) : r.view === 'calendar' ? r.month > prevMonth : r.date > prevDay;
    const turned = prevView !== r.view || (r.view === 'day' && prevDay !== r.date) || (r.view === 'calendar' && prevMonth !== r.month);
    if (oldL && oldR && turned && !still && !reduceMotion()) {
      // 하루 = 1장 0.5초, 며칠·한 주 = 2장 0.65초, 책갈피 = 5장 0.8초 (자주 넘기므로 짧게)
      const gap = prevView !== r.view ? 2 : r.view === 'day' && Math.abs((new Date(r.date) - new Date(prevDay)) / 864e5) > 1 ? 1 : 0;
      const ms = [500, 650, 800][gap];
      book.style.setProperty('--turn-ms', ms + 'ms');
      animateStack(edge, spread, prevStack, stack, ms);
      const from = prevHash;
      turning = flip(spread, oldL, oldR, newL, newR, next, [1, 2, 5][gap], ms, carry).then((ok) => {
        if (!ok) { quiet = true; location.replace(from); } // 끌다 놓아 되돌아갔으면 주소도 원래 쪽으로(넘김 없이)
      });
    } else { drag = null; spread.replaceChildren(newL, newR); drawStack(edge, spread, stack); }
    // 이 탭에서 처음 들어왔을 때만: 닫힌 다이어리 표지가 열리며 펼쳐진다 (새로고침 때는 생략)
    if (!sessionStorage.getItem('opened')) {
      sessionStorage.setItem('opened', '1');
      if (!reduceMotion()) turning = openBook(app.querySelector('.book'));
    }
  } catch (err) {
    app.replaceChildren(h('div', { class: 'book' }, h('div', { class: 'spread' }, page('left', [h('p', { class: 'error' }, '화면을 불러오지 못했습니다: ' + err.message), h('button', { class: 'btn', onclick: render }, '다시 시도')]), page('right', []))));
  }
}

const field = (label, input, cls = '') => h('label', { class: 'field ' + cls }, h('span', {}, label), input);
const section = (kicker, title, ...body) => h('section', { class: 'part' }, h('h3', {}, h('span', { class: 'kicker' }, kicker), title), body);
const pills = (name, label, options, value) => h('fieldset', { class: 'pills' }, h('legend', {}, label),
  Object.entries(options).map(([k, text]) => h('label', {}, h('input', { type: 'radio', name, value: k, checked: value === k, form: 'entry' }), h('span', {}, text))));

/* ───────── 일기: 왼쪽 = 일기, 오른쪽 = Plan·Do·See ───────── */

async function weekStrip(date) {
  const start = addDays(date, -new Date(date + 'T00:00:00Z').getUTCDay());
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const by = Object.fromEntries((await Promise.all(months.map((m) => api('/calendar/' + m)))).flat().map((r) => [r.date, r]));
  return h('nav', { class: 'week', 'aria-label': '이번 주' },
    h('a', { class: 'arrow', href: '#day/' + addDays(date, -7), 'aria-label': '지난주' }, '‹'),
    days.map((d) => {
      const r = by[d];
      return h('a', { href: '#day/' + d, class: ['wk', d === date && 'sel', d === today() && 'today'].filter(Boolean).join(' '), 'aria-current': d === date ? 'date' : null,
        'aria-label': md(d) + (r?.entry ? ' · 일기 있음' : '') + (r?.tasks ? ` · 할 일 ${r.done}/${r.tasks}` : '') },
      h('small', {}, dow(d)), h('b', {}, Number(d.slice(8))), h('i', { class: r?.entry ? 'dot on' : r?.tasks ? 'dot' : 'dot none' }));
    }),
    h('a', { class: 'arrow', href: '#day/' + addDays(date, 7), 'aria-label': '다음 주' }, '›'));
}

async function dayView({ date, metric }) {
  const [day, plans, top] = await Promise.all([api('/days/' + date), api('/plans'), weekStrip(date)]);
  const e = day.entry ?? {};
  const activePlans = plans.filter((p) => !p.closed_at && p.start_date <= date && date <= p.end_date);
  const allTasks = [...day.tasks, ...day.overdue];
  const when = date === today() ? '오늘' : '이날';
  // 할 일 줄의 「기록」 버튼: 실행 기록 폼을 열고 그 할 일을 미리 골라 준다
  const openLog = (taskId) => {
    const d = document.querySelector('.do-log'); if (!d) return;
    const sel = d.querySelector('[name=task_id]');
    if (sel.value !== String(taskId)) d.querySelector('form').reset(); // 다른 할 일로 바꾸면 먼저 적던 값·완료 체크는 지운다
    d.hidden = false; sel.value = String(taskId);
    d.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); d.querySelector('[name=minutes]').focus({ preventScroll: true });
  };

  const left = [
    top, // 한 주 날짜 줄: 종이와 함께 넘어가도록 왼쪽 쪽 맨 위에
    h('header', { class: 'page-head' }, h('h1', {}, `${md(date)} ${dow(date)}요일`)),
    h('form', { id: 'entry', class: 'entry', 'data-date': date, onsubmit: (ev) => { ev.preventDefault(); saveEntry(); } },
    h('div', { class: 'meta' }, pills('mood', '기분', MOODS, e.mood)),
    h('input', { class: 'entry-title', name: 'title', maxlength: 100, value: e.title ?? '', placeholder: '제목', 'aria-label': '일기 제목' }),
    h('textarea', { class: 'entry-body', name: 'body', maxlength: 10000, rows: 14, placeholder: '오늘 있었던 일을 적어 보세요. 쓰는 대로 저장됩니다.', 'aria-label': '일기 본문' }, e.body ?? '')),
  ];
  left.push(h('p', { id: 'save-state', class: 'save-state', role: 'status' }, e.updated_at ? '저장됨 · ' + fmtTime(e.updated_at) : '쓰기 시작하면 자동으로 저장됩니다'));

  const right = [
    h('header', { class: 'page-head' }, h('p', { class: 'kicker' }, 'Plan · Do · See'), h('h2', {}, `${when}의 계획과 기록`), h('p', { class: 'muted small how' }, '할 일을 정하고, 실행한 내용을 기록하고, 하루를 돌아보세요.'),
      activePlans.length > 0 && h('p', { class: 'muted small' }, '진행 중인 계획 ', activePlans.map((p) => h('a', { class: 'chip', href: '#plans/' + p.id }, p.title)))),

    section('01 Plan · 계획', `${when} 할 일 ${day.tasks.filter((t) => t.done).length}/${day.tasks.length}`,
      h('p', { class: 'muted small how' }, '해야 할 일을 정하고, 얼마나 했는지는 「기록」 버튼으로 남겨요. 기록하면서 끝냈다고 표시할 수도 있어요.'),
      day.tasks.length ? h('ul', { class: 'tasks' }, day.tasks.map((t) => taskLine(t, { onLog: openLog }))) : h('p', { class: 'muted' }, '이날 할 일이 없습니다.'),
      day.overdue.length > 0 && h('details', { class: 'overdue' }, h('summary', { class: 'label warn' }, `밀린 할 일 ${day.overdue.length}개`), h('ul', { class: 'tasks' }, day.overdue.map((t) => taskLine(t, { onLog: openLog })))),
      h('form', { class: 'add', onsubmit: submitter(async (d, f) => { await api('/tasks', { ...d, due_date: date }); f.reset(); toast('할 일을 추가했습니다'); render(); }) },
        h('input', { name: 'title', required: true, maxlength: 200, placeholder: '+ 할 일 추가', 'aria-label': '할 일' }),
        h('button', { class: 'link-btn' }, '추가'),
        // 예상 시간·계획은 할 일을 적기 시작할 때만 펼친다
        h('div', { class: 'add-extra' },
          h('label', {}, '예상 ', h('input', { type: 'number', name: 'estimate_min', required: true, min: 0, step: 1, value: 30, class: 'min', 'aria-label': '예상 시간(분)' }), '분'),
          prioSelect(),
          h('input', { name: 'tags', maxlength: 120, placeholder: '태그 (쉼표로 구분)', 'aria-label': '태그', class: 'tags-in' }),
          activePlans.length > 0 && h('select', { name: 'plan_id', 'aria-label': '계획' }, h('option', { value: '' }, '계획 없음'), activePlans.map((p) => h('option', { value: p.id }, p.title)))))),

    section('02 Do · 실행', `실행 기록 ${day.logs.reduce((s, l) => s + l.minutes, 0)}분`,
      h('p', { class: 'muted small how' }, '실제로 무엇을 했고 얼마나 걸렸는지 남겨 보세요.'),
      day.logs.length ? h('ul', { class: 'logs' }, day.logs.map((l) => h('li', {},
        h('div', { class: 'row-between' }, h('b', {}, l.task_title), h('span', { class: 'muted small' }, (l.started_at ? `${hhmm(l.started_at)}–${hhmm(l.ended_at)} · ` : '') + `${l.minutes}분`)),
        l.note && h('p', {}, l.note), l.blocked_reason && h('p', { class: 'blocked' }, '막힌 점: ' + l.blocked_reason)))) : h('p', { class: 'muted' }, allTasks.length ? '아직 실행 기록이 없습니다. 위 할 일의 「기록」 버튼을 눌러 남겨 보세요.' : '아직 실행 기록이 없습니다.'),
      allTasks.length ? h('div', { class: 'do-log', hidden: true }, // 위 할 일 줄의 「기록」 버튼을 누르면 나타난다
        h('form', { class: 'stack', onsubmit: submitter(async (d, f) => {
          const { task_id, mark_done, ...rest } = d;
          const btn = f.querySelector('button:not([type=button])');
          if (btn.disabled) return; // 연속으로 눌러도 기록이 두 번 저장되지 않게
          btn.disabled = true;
          try {
            // 시작·종료 시각은 보고 있는 일기 날짜 안에서만(서버는 시작 시각의 날짜에 저장하므로)
            if (rest.started_at && rest.started_at.slice(0, 10) !== date) throw new Error(`시작 시각은 이 일기 날짜(${md(date)})로 적어 주세요. 다른 날짜는 그 날의 일기에 저장됩니다`);
            await api(`/tasks/${task_id}/logs`, { ...rest, work_date: date });
          } catch (e) { btn.disabled = false; throw e; }
          // 기록하면서 끝났다고 표시하면 기존 완료 처리를 그대로 부른다(이미 완료된 할 일은 건너뜀)
          const t = allTasks.find((x) => String(x.id) === task_id), finish = mark_done && t && !t.done;
          let finished = false;
          if (finish) {
            try { await api(`/tasks/${task_id}/complete`, { request_key: crypto.randomUUID(), done_date: today() }); finished = true; }
            catch (e) { toast('기록은 저장했지만 완료 처리는 되지 않았어요. 할 일 앞 체크로 완료해 주세요', false); }
          }
          f.reset(); btn.disabled = false; if (!finish || finished) toast(finished ? '기록하고 완료로 표시했습니다' : '기록했습니다'); render();
        }) },
        field('할 일', h('select', { name: 'task_id', required: true }, allTasks.map((t) => h('option', { value: t.id }, t.title)))),
        h('div', { class: 'grid2' },
          field('시작 시각', h('input', { type: 'datetime-local', name: 'started_at', value: '', min: date + 'T00:00', max: date + 'T23:59' })),
          field('종료 시각', h('input', { type: 'datetime-local', name: 'ended_at', value: '', min: date + 'T00:00', max: addDays(date, 1) + 'T23:59' }))),
        field('걸린 시간(분) — 시작·종료를 적으면 비워도 됩니다', h('input', { type: 'number', name: 'minutes', min: 1, step: 1 })),
        field('무엇을 했나요', h('input', { name: 'note', maxlength: 1000 })),
        field('막힌 점 (선택)', h('input', { name: 'blocked_reason', maxlength: 500 })),
        h('label', { class: 'check-line' }, h('input', { type: 'checkbox', name: 'mark_done' }), ' 이 할 일을 끝냈어요 (완료로 표시)'),
        h('div', { class: 'row-between' }, h('button', { type: 'button', class: 'link-btn muted', onclick: (e) => { e.target.closest('.do-log').hidden = true; } }, '닫기'), h('button', { class: 'link-btn' }, '+ 기록 남기기')))) : h('p', { class: 'muted small' }, '할 일을 먼저 추가하면 기록할 수 있습니다.')),

    section('03 See · 점검', `${when} 하루 돌아보기`,
      stats(day.review, `#day/${date}`, metric),
      metric in LABELS ? await evidence(`/days/${date}/review/${metric}`, metric) : null,
      h('label', { class: 'note' }, h('span', {}, '잘된 점'), h('textarea', { class: 'lined', name: 'went_well', form: 'entry', rows: 2, maxlength: 2000 }, e.went_well ?? '')),
      h('label', { class: 'note' }, h('span', {}, '다음에는'), h('textarea', { class: 'lined', name: 'to_change', form: 'entry', rows: 2, maxlength: 2000 }, e.to_change ?? ''))),
  ];
  const n = dayOfYear(date);
  return { left, right, folio: [`— ${n * 2 - 1} —`, `— ${n * 2} —`] };
}

// 할 일 한 줄: 체크(완료 ↔ 되돌리기) · 이름 · 표시 · 수정/삭제
function taskLine(t, { link = false, onLog = null } = {}) {
  const refresh = render;
  const key = crypto.randomUUID(); // 같은 버튼을 여러 번 눌러도 같은 요청 키
  const run = async (fn) => { try { await fn(); setTimeout(refresh, 300); } catch (e) { toast(e.message, false); } };
  const edit = h('form', { class: 'task-edit', hidden: true, onsubmit: submitter(async (d) => { await api('/tasks/' + t.id, d, 'PUT'); toast('할 일을 수정했습니다'); refresh(); }) },
    field('할 일', h('input', { name: 'title', required: true, maxlength: 200, value: t.title })),
    h('div', { class: 'grid2' }, field('마감일', h('input', { type: 'date', name: 'due_date', required: true, value: t.due_date })),
      field('예상(분)', h('input', { type: 'number', name: 'estimate_min', required: true, min: 0, step: 1, value: t.estimate_min }))),
    h('div', { class: 'grid2' }, field('우선순위', prioSelect(t.priority)), field('태그 (쉼표로 구분)', h('input', { name: 'tags', maxlength: 120, value: t.tags.join(', ') }))),
    h('div', { class: 'row-between' },
      h('button', { type: 'button', class: 'link-btn danger-text', onclick: () => confirm('이 할 일을 삭제할까요?\n(집계에서 빠지고, 내보내기 파일에는 삭제 표시로 남습니다)') && run(async () => { toast((await api('/tasks/' + t.id, undefined, 'DELETE')).message); }) }, '삭제'),
      h('button', { class: 'link-btn' }, '저장')));
  return h('li', { class: t.done ? 'done' : '' },
    t.done ? h('button', { class: 'check on', 'aria-label': `완료 취소: ${t.title}`, title: '누르면 진행 중으로 되돌립니다', onclick: () => run(async () => { toast((await api(`/tasks/${t.id}/complete`, undefined, 'DELETE')).message); }) })
      : h('button', { class: 'check', 'aria-label': `완료: ${t.title}`, title: '완료', onclick: () => run(async () => { toast((await api(`/tasks/${t.id}/complete`, { request_key: key, done_date: today() })).message); }) }),
    h(link ? 'a' : 'span', { class: 'what', href: link ? '#day/' + t.due_date : null }, t.title), badges(t, !link),
    h('span', { class: 'muted small mins' }, `${t.actual_min}/${t.estimate_min}분`),
    onLog && h('button', { type: 'button', class: 'link-btn small', 'aria-label': `실행 기록 남기기: ${t.title}`, title: '이 할 일을 얼마나 했는지 기록', onclick: () => onLog(t.id) }, '기록'),
    h('button', { type: 'button', class: 'link-btn small', 'aria-label': `수정: ${t.title}`, onclick: () => { edit.hidden = !edit.hidden; } }, '수정'),
    edit);
}

function badges(t, withPlan = true) {
  return [withPlan && t.plan_title && h('span', { class: 'chip' }, t.plan_title),
    h('span', { class: 'chip prio' + t.priority, title: '우선순위' }, PRIORITY[t.priority]),
    t.tags?.map((g) => h('span', { class: 'chip tag' }, '#' + g)),
    t.delayed && h('span', { class: 'chip warn' }, `지연 · ${md(t.due_date)}`), t.blocked && h('span', { class: 'chip danger' }, '막힘')];
}

/* ───────── 돌아보기 숫자 + 근거 ───────── */

const LABELS = { planned: '할 일', done: '완료', delayed: '지연', blocked: '막힘', estimate: '예상(분)', actual: '실제(분)' };

// 돌아보기 숫자를 문장으로. 숫자마다 근거 목록 링크(과제 요구)
function stats(r, base, metric, scope = '이날 마감인 할 일', tag = '하루 기준') {
  const n = (k) => h('a', { class: 'num' + (k === metric ? ' on' : ''), href: k === metric ? base : `${base}/${k}`, 'aria-label': `${LABELS[k]} ${r[k]} · 근거 보기` }, r[k]);
  const basis = h('p', { class: 'basis' }, h('b', { class: 'basis-tag' }, tag), ` ${scope}을 기준으로 집계합니다.`);
  if (!r.planned) { // 집계할 할 일이 없으면 0만 늘어놓지 않고 이유를 알려 준다
    return h('div', { class: 'summary empty' }, basis, h('p', { class: 'empty-note' }, `${scope}이 없습니다.`),
      h('p', { class: 'hint' }, scope.startsWith('이날') ? '다른 날 마감인 할 일의 실행 기록은 위 「실행 기록」에서 확인할 수 있습니다.' : '「할 일」 탭에서 이 계획의 할 일을 추가해 보세요.'));
  }
  const gap = r.diff === 0 ? '예상과 같았어요' : `예상보다 ${Math.abs(r.diff)}분 ${r.diff > 0 ? '더 걸렸어요' : '덜 걸렸어요'}`;
  // 일부만 끝났는데 전체 예상과 비교하면 「덜 걸렸어요」로 오해되므로, 모두 끝났을 때만 시간 비교 문장을 보여 준다
  const all = r.done === r.planned;
  const key = all ? `할 일을 모두 완료했어요.${r.actual > 0 ? ' ' + gap + '.' : ''}` : `할 일 ${r.planned}개 중 ${r.done}개를 완료했어요. 아직 ${r.planned - r.done}개가 남았어요.`;
  return h('div', { class: 'summary' }, basis, h('p', { class: 'key-line' }, key),
    h('p', {}, '할 일 ', n('planned'), '개 중 ', n('done'), '개 완료', h('span', { class: 'dim' }, ' · 지연 '), n('delayed'), h('span', { class: 'dim' }, ' · 막힘 '), n('blocked')),
    h('p', {}, '예상 ', n('estimate'), '분', h('span', { class: 'dim' }, ' / '), '실제 ', n('actual'), '분'),
    h('p', { class: 'diff' }, '시간 차이 ', h('b', {}, (r.diff > 0 ? '+' : '') + r.diff + '분'), h('span', { class: 'dim' }, ' (실제 − 예상)')),
    h('p', { class: 'hint' }, '밑줄 친 숫자를 누르면 관련 기록을 볼 수 있습니다.'),
    h('p', { class: 'terms' }, '지연: 마감일이 지났는데 끝나지 않은 할 일 · 막힘: 실행 기록에 막힌 점을 적은 할 일'));
}

async function evidence(path, metric) {
  const rows = await api(path);
  const sumKey = { estimate: 'estimate_min', actual: 'actual_min' }[metric];
  return h('div', { class: 'evidence' },
    h('p', { class: 'label' }, `${LABELS[metric]} 근거 · ${sumKey ? rows.reduce((s, t) => s + t[sumKey], 0) + '분' : rows.length + '건'}`),
    rows.length ? h('ul', {}, rows.map((t) => h('li', {}, h('a', { href: '#day/' + t.due_date }, t.title), ' ', badges(t),
      h('span', { class: 'muted small' }, ` ${md(t.due_date)} · 예상 ${t.estimate_min}분 · 실제 ${t.actual_min}분${t.done ? ' · 완료 ' + md(t.done_date) : ''}`)))) : h('p', { class: 'muted' }, '해당 없음'));
}

/* ───────── 달력: 왼쪽 = 한 달 격자, 오른쪽 = 한 해 12달 ───────── */

const addMonths = (m, n) => { const x = new Date(m + '-01T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 7); };

async function calendarView({ month }) {
  const year = month.slice(0, 4);
  const [rows, months] = await Promise.all([api('/calendar/' + month), api('/year/' + year)]);
  const by = Object.fromEntries(rows.map((r) => [r.date, r]));
  const first = month + '-01', start = addDays(first, -new Date(first + 'T00:00:00Z').getUTCDay());
  const cells = [];
  for (let d = start; d.slice(0, 7) <= month || cells.length % 7; d = addDays(d, 1)) {
    const r = by[d];
    cells.push(h('a', { href: '#day/' + d, class: ['cell', d.slice(0, 7) !== month && 'out', d === today() && 'today', d === lastDay && 'sel'].filter(Boolean).join(' '),
      'aria-label': md(d) + (r?.entry ? ' · 일기 있음' : '') + (r?.tasks ? ` · 할 일 ${r.done}/${r.tasks}` : '') },
    h('b', {}, Number(d.slice(8))),
    r?.entry?.title && h('span', { class: 'cell-title' }, r.entry.title),
    h('span', { class: 'cell-meta' }, r?.entry && h('i', { class: 'dot on' }), r?.tasks ? `${r.done}/${r.tasks}` : '')));
  }
  const left = [
    h('header', { class: 'page-head cal-head' },
      h('a', { class: 'arrow', href: '#calendar/' + addMonths(month, -1), 'aria-label': '이전 달' }, '‹'),
      h('div', {}, h('p', { class: 'kicker' }, `Calendar · ${year}`), h('h1', {}, `${Number(month.slice(5))}월`)),
      h('a', { class: 'arrow', href: '#calendar/' + addMonths(month, 1), 'aria-label': '다음 달' }, '›')),
    h('div', { class: 'month-grid' }, WEEK.map((w) => h('span', { class: 'wd' }, w)), cells),
    h('p', { class: 'legend' }, h('i', { class: 'dot on' }), ' 일기 쓴 날 · 숫자는 할 일 완료/전체 · 날짜를 누르면 그날로 넘어갑니다'),
  ];
  const right = [
    h('header', { class: 'page-head cal-head' },
      h('a', { class: 'arrow', href: `#calendar/${Number(year) - 1}-${month.slice(5)}`, 'aria-label': '이전 해' }, '‹'),
      h('div', {}, h('p', { class: 'kicker' }, 'Year'), h('h2', {}, `${year}년`)),
      h('a', { class: 'arrow', href: `#calendar/${Number(year) + 1}-${month.slice(5)}`, 'aria-label': '다음 해' }, '›')),
    h('div', { class: 'year-grid' }, Array.from({ length: 12 }, (_, i) => {
      const m = `${year}-${String(i + 1).padStart(2, '0')}`, s = months.find((x) => x.month === m);
      return h('a', { href: '#calendar/' + m, class: ['mon', m === month && 'sel', m === today().slice(0, 7) && 'now'].filter(Boolean).join(' ') },
        h('b', {}, `${i + 1}월`), h('span', {}, s ? `일기 ${s.entries}장` : '—'), s?.tasks ? h('span', {}, `할 일 ${s.done}/${s.tasks}`) : null);
    })),
    h('p', { class: 'center' }, h('a', { class: 'btn small', href: '#day/' + today() }, '오늘 일기로')),
  ];
  return { left, right };
}

/* ───────── 계획: 왼쪽 = 목록·새 계획, 오른쪽 = 선택한 계획 ───────── */

function planFields(p = {}) {
  return [
    h('p', { class: 'req-note' }, '* 표시는 꼭 입력해야 하는 칸입니다.'),
    field('계획 이름', h('input', { name: 'title', required: true, maxlength: 200, value: p.title ?? '', placeholder: '예: 12월 기말고사 준비' })),
    field('목표 (선택)', h('textarea', { name: 'goal', rows: 2, maxlength: 1000 }, p.goal ?? '')),
    field('성공 기준 (어떻게 되면 성공인가요?)', h('textarea', { name: 'success_criteria', rows: 2, required: true, maxlength: 1000, placeholder: '예: 모의고사 80점 이상' }, p.success_criteria ?? '')),
    h('div', { class: 'grid2' },
      field('우선순위', prioSelect(p.priority ?? 2)),
      field('예상 시간(분)', h('input', { type: 'number', name: 'estimate_min', required: true, min: 0, max: 100000, step: 1, value: p.estimate_min ?? 0 }))),
    h('div', { class: 'grid2' },
      field('시작일', h('input', { type: 'date', name: 'start_date', required: true, value: p.start_date ?? today() })),
      field('종료일', h('input', { type: 'date', name: 'end_date', required: true, value: p.end_date ?? addDays(today(), 7) }))),
  ];
}

// 할 일 검색·거르기·정렬 (서버가 처리). 고른 값은 계획을 옮기기 전까지 기억한다
const TF0 = { q: '', status: '', tag: '', priority: '', sort: 'due', dir: 'asc' };
let tf = { ...TF0 }, tfPlan = null, tfPage = 1;
let planQ = '', planPage = 1, planStatus = 'open'; // 계획 목록 검색어·쪽
let planTab = 0, planTabFor = null, addOpen = false; // 계획 화면에서 보던 탭·할 일 추가 칸(추가해도 그대로)
const PER_PAGE = 3; // 한 쪽에 보이는 할 일 수
const SORT_LABEL = { due: ['마감일', '빠른 순', '늦은 순'], priority: ['우선순위', '높은 것 먼저', '낮은 것 먼저'], estimate: ['예상 시간', '짧은 순', '긴 순'], title: ['이름', '가나다 순', '가나다 거꾸로'], created: ['등록', '오래된 순', '최근 순'] };

async function taskBrowser(plan) {
  if (tfPlan !== plan.id) { tf = { ...TF0 }; tfPlan = plan.id; tfPage = 1; }
  const list = h('ul', { class: 'tasks' }), pager = h('nav', { class: 'pager', 'aria-label': '할 일 쪽 넘기기' }), note = h('p', { class: 'muted small sort-note' }), count = h('span', { class: 'muted small' });
  async function load() {
    const rows = await api('/tasks?' + new URLSearchParams({ plan_id: plan.id, ...Object.fromEntries(Object.entries(tf).filter(([, v]) => v)) }));
    const [name, up, down] = SORT_LABEL[tf.sort];
    note.textContent = `정렬 기준: ${name} ${tf.dir === 'asc' ? up : down} → 같으면 ${tf.sort === 'due' ? '' : '마감일 → '}${tf.sort === 'priority' ? '' : '우선순위 → '}번호 순`;
    count.textContent = `${rows.length}개 보임`;
    const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    tfPage = Math.min(Math.max(1, tfPage), pages); // 삭제·거르기로 쪽이 줄면 마지막 쪽으로
    const go = (n) => () => { tfPage = n; load().catch((err) => toast(err.message, false)); };
    list.replaceChildren(...(rows.length ? rows.slice((tfPage - 1) * PER_PAGE, tfPage * PER_PAGE).map((t) => taskLine(t, { link: true })) : [h('li', { class: 'muted' }, '조건에 맞는 할 일이 없습니다.')]));
    pager.hidden = pages < 2;
    pager.replaceChildren(h('button', { type: 'button', 'aria-label': '이전 쪽', disabled: tfPage <= 1, onclick: go(tfPage - 1) }, '‹'), h('span', { 'aria-live': 'polite' }, `${tfPage} / ${pages}`), h('button', { type: 'button', 'aria-label': '다음 쪽', disabled: tfPage >= pages, onclick: go(tfPage + 1) }, '›'));
  }
  let timer;
  const set = (k, delay = 0) => (e) => { tf[k] = e.target.value; tfPage = 1; clearTimeout(timer); timer = setTimeout(() => load().catch((err) => toast(err.message, false)), delay); };
  const sel = (k, label, opts) => h('select', { 'aria-label': label, onchange: set(k) }, opts.map(([v, t]) => h('option', { value: v, selected: tf[k] === v }, t)));
  const tags = [...new Set(plan.tasks.flatMap((t) => t.tags))].sort();
  const tools = h('form', { class: 'task-tools', onsubmit: (e) => e.preventDefault(), role: 'search' },
    h('input', { type: 'search', placeholder: '검색 (이름·태그)', 'aria-label': '할 일 검색', value: tf.q, oninput: set('q', 250) }),
    sel('status', '상태', [['', '모든 상태'], ['open', '진행 중'], ['done', '완료'], ['delayed', '지연'], ['blocked', '막힘']]),
    sel('tag', '태그', [['', '모든 태그'], ...tags.map((g) => [g, '#' + g])]),
    sel('priority', '우선순위', [['', '모든 우선순위'], ...Object.entries(PRIORITY).map(([k, t]) => [k, t])]),
    sel('sort', '정렬', Object.entries(SORT_LABEL).map(([k, [name]]) => [k, '정렬: ' + name])),
    sel('dir', '정렬 방향', [['asc', '오름차순 ↑'], ['desc', '내림차순 ↓']]),
    count);
  // 이 계획에 할 일 더하기 (날짜는 계획 기간 안)
  const dayIn = today() < plan.start_date ? plan.start_date : today() > plan.end_date ? plan.end_date : today();
  const add = h('form', { class: 'plan-add', onsubmit: submitter(async (d, f) => { await api('/tasks', { ...d, plan_id: plan.id }); toast('할 일을 추가했습니다'); addOpen = true; render(); }) },
    h('input', { name: 'title', required: true, maxlength: 200, placeholder: '할 일 이름', 'aria-label': '할 일 이름' }),
    h('div', { class: 'add-row' },
      h('input', { type: 'date', name: 'due_date', required: true, min: plan.start_date, max: plan.end_date, value: dayIn, 'aria-label': '마감일' }),
      h('label', {}, '예상 ', h('input', { type: 'number', name: 'estimate_min', required: true, min: 0, step: 1, value: 30, class: 'min', 'aria-label': '예상 시간(분)' }), '분'),
      prioSelect(), h('input', { name: 'tags', maxlength: 120, placeholder: '태그 (쉼표로 구분)', 'aria-label': '태그', class: 'tags-in' }),
      h('button', { class: 'link-btn' }, '추가')));
  await load();
  if (addOpen) setTimeout(() => document.querySelector('.plan-add [name=title]')?.focus({ preventScroll: true }), 0);
  return h('div', {}, h('details', { class: 'more add-fold', open: addOpen || plan.tasks.length === 0 }, h('summary', {}, '+ 이 계획에 할 일 추가'), add), tools, note, list, pager);
}

async function plansView({ planId, metric }) {
  const [plans, trashed] = await Promise.all([api('/plans'), api('/plans?status=deleted')]);
  const fromId = planId === 'new' ? /^from-(\d+)$/.exec(metric)?.[1] : null;
  const from = fromId ? await api('/plans/' + fromId) : null;
  const create = h('form', { class: 'stack', onsubmit: submitter(async (d) => { const p = await api('/plans', { ...d, ...(from && { from_plan_id: from.id }) }); toast('계획을 만들었습니다'); location.hash = '#plans/' + p.id; }) },
    planFields(), h('footer', { class: 'page-foot' }, h('span'), h('button', { class: 'btn primary' }, '만들기')));
  const left = [
    h('header', { class: 'page-head' }, h('p', { class: 'kicker' }, 'Plans'), h('h1', {}, '계획')),
    h('p', { class: 'muted small' }, '며칠~몇 주짜리 계획입니다. 일기에서 할 일을 추가할 때 계획을 고르면 오른쪽 목록에 모입니다.'),
    section('New', '새 계획', from && h('p', { class: 'carry-note' }, `「${from.title}」 회고의 개선점이 이 계획에 함께 기록됩니다: ${from.improvement}`), create),
  ];
  // 계획 목록: 진행 중/끝남/삭제함 + 제목 검색 + 쪽당 6개 페이지 넘김 (계획이 늘어도 스크롤 없이)
  const PLANS_PER = 6;
  const groups = { open: plans.filter((p) => !p.closed_at), closed: plans.filter((p) => p.closed_at), deleted: trashed };
  const GROUP_NAME = { open: '진행 중', closed: '끝남', deleted: '삭제함' };
  const ul = h('ul', { class: 'plan-list' }), pg = h('nav', { class: 'pager', 'aria-label': '계획 쪽 넘기기' });
  const statusBar = h('div', { class: 'tabs plan-status', role: 'tablist' }, Object.keys(GROUP_NAME).map((k) => h('button', { type: 'button', role: 'tab', 'data-k': k, class: 'tab', onclick: () => { planStatus = k; planPage = 1; drawPlans(); } }, `${GROUP_NAME[k]} ${groups[k].length}`)));
  const drawPlans = () => {
    [...statusBar.children].forEach((b) => b.classList.toggle('on', b.dataset.k === planStatus));
    const hit = groups[planStatus].filter((p) => p.title.toLowerCase().includes(planQ.toLowerCase()));
    const pages = Math.max(1, Math.ceil(hit.length / PLANS_PER));
    planPage = Math.min(Math.max(1, planPage), pages);
    const go = (n) => () => { planPage = n; drawPlans(); };
    const info = (p) => h('span', { class: 'muted small' }, `${ymd(p.start_date)} – ${ymd(p.end_date)}`);
    const row = (p) => planStatus === 'deleted'
      ? h('li', {}, h('div', { class: 'row-between trash-row' }, h('b', {}, p.title), info(p),
        h('button', { type: 'button', class: 'link-btn', onclick: async () => { try { const back = await api(`/plans/${p.id}/restore`, {}); toast('계획을 복구했습니다. 할 일도 함께 돌아왔습니다'); planStatus = back.closed_at ? 'closed' : 'open'; render(); } catch (e) { toast(e.message, false); } } }, '복구')))
      : h('li', {}, h('a', { href: '#plans/' + p.id, class: String(p.id) === planId ? 'on' : '' }, h('b', {}, p.title), info(p)));
    const none = plans.length || trashed.length ? (planQ ? '찾는 계획이 없습니다.' : `${GROUP_NAME[planStatus]} 계획이 없습니다.`) : '아직 계획이 없습니다. 왼쪽에서 새로 만들어 보세요.';
    ul.replaceChildren(...(hit.length ? hit.slice((planPage - 1) * PLANS_PER, planPage * PLANS_PER).map(row) : [h('li', { class: 'muted' }, none)]));
    pg.hidden = pages < 2;
    pg.replaceChildren(h('button', { type: 'button', 'aria-label': '이전 쪽', disabled: planPage <= 1, onclick: go(planPage - 1) }, '‹'), h('span', { 'aria-live': 'polite' }, `${planPage} / ${pages}`), h('button', { type: 'button', 'aria-label': '다음 쪽', disabled: planPage >= pages, onclick: go(planPage + 1) }, '›'));
  };
  drawPlans();
  const list = section('List', `내 계획 ${plans.length}개`, h('p', { class: 'muted small list-hint' }, '계획을 고르면 오른쪽에 자세히 나옵니다.'),
    statusBar, h('input', { type: 'search', class: 'plan-search', placeholder: '계획 검색 (제목)', 'aria-label': '계획 검색', value: planQ, oninput: (e) => { planQ = e.target.value; planPage = 1; drawPlans(); } }), ul, pg);
  list.classList.add('plan-list-page');
  if (!planId || planId === 'new') return { left, right: [list, from && h('p', { class: 'carry-note' }, `「${from.title}」에서 정한 개선점을 반영한 다음 계획을 만듭니다.`)] };

  const plan = await api('/plans/' + planId);
  const show = (j) => { const o = JSON.parse(j); return `${o.title} · ${o.start_date}~${o.end_date}${o.goal ? ' · 목표: ' + o.goal : ''}${o.success_criteria ? ' · 성공 기준: ' + o.success_criteria : ''}${o.priority ? ' · 우선순위 ' + PRIORITY[o.priority] : ''}${o.estimate_min != null ? ' · 예상 ' + o.estimate_min + '분' : ''}`; };
  if (planTabFor !== plan.id) { planTab = plan.tasks.length ? 0 : 1; planTabFor = plan.id; addOpen = false; } if (metric in LABELS) planTab = 0; // 빈 계획은 「할 일」 탭부터
  const reviewPanel = h('div', { class: 'tab-panel' },
    section('See', '이 계획 전체 돌아보기', stats(plan.review, `#plans/${plan.id}`, metric, `이 계획에 속한 할 일 전체(${plan.start_date.slice(5).replace('-','/')}~${plan.end_date.slice(5).replace('-','/')})`, '계획 전체 기준'), metric in LABELS ? await evidence(`/plans/${plan.id}/review/${metric}`, metric) : null,
      h('form', { class: 'improve', onsubmit: submitter(async (d) => { await api(`/plans/${plan.id}/improvement`, d, 'PUT'); toast('개선점을 저장했습니다'); render(); }) },
        field('다음에는 어떻게 개선할까요? 이번 계획에서 아쉬웠던 점을 한 줄로 남겨 보세요', h('input', { name: 'improvement', required: true, maxlength: 300, value: plan.improvement, placeholder: '예: 예상 시간에 여유를 10분 더 두기' })),
        h('div', { class: 'row-between' }, plan.improvement ? h('div', {}, h('a', { class: 'btn small', href: `#plans/new/from-${plan.id}` }, '개선점을 반영해 다음 계획 작성'), h('p', { class: 'muted small tight' }, '저장한 개선점을 다음 계획 작성 폼으로 가져옵니다. 바로 만들어지지는 않아요.')) : h('span', { class: 'muted small' }, '저장하면 다음 계획으로 이어 만들 수 있습니다'), h('button', { class: 'link-btn' }, '저장')))));
  const tasksPanel = h('div', { class: 'tab-panel', hidden: true }, await taskBrowser(plan));
  const historyPanel = h('div', { class: 'tab-panel', hidden: true },
    section('History', `수정 이력 ${plan.revisions.length}건`, h('ol', { class: 'history' }, plan.revisions.map((r) => h('li', {},
      h('div', { class: 'row-between' }, h('b', {}, r.reason), h('span', { class: 'muted small' }, fmtTime(r.changed_at))),
      r.before_json && h('p', { class: 'before' }, show(r.before_json)),
      h('p', {}, show(r.after_json)))))),
    h('div', { class: 'plan-actions' },
      h('button', { type: 'button', class: 'btn small', onclick: async () => { try { await api(`/plans/${plan.id}/${plan.closed_at ? 'reopen' : 'close'}`, {}); toast(plan.closed_at ? '계획을 다시 열었습니다' : '계획을 끝냈습니다. 「끝남」에서 볼 수 있습니다'); planStatus = plan.closed_at ? 'open' : 'closed'; location.hash = '#plans'; } catch (e) { toast(e.message, false); } } }, plan.closed_at ? '계획 다시 열기' : '계획 끝내기'),
      h('button', { type: 'button', class: 'link-btn danger-text', onclick: async () => { if (!confirm(`「${plan.title}」 계획을 삭제할까요?
할 일도 함께 사라지지만 「삭제함」에서 복구할 수 있고, 내보내기 파일에는 삭제 표시로 남습니다.`)) return; try { await api('/plans/' + plan.id, undefined, 'DELETE'); toast('계획을 삭제했습니다. 「삭제함」에서 복구할 수 있습니다'); planStatus = 'deleted'; location.hash = '#plans'; } catch (e) { toast(e.message, false); } } }, '계획 삭제')),
    h('details', { class: 'more' }, h('summary', {}, '계획 수정하기 (이력에 남습니다)'),
      h('form', { class: 'stack', onsubmit: submitter(async (d) => { await api('/plans/' + plan.id, d, 'PUT'); toast('계획을 수정했습니다. 수정 이력에 남았습니다'); render(); }) },
        planFields(plan), field('수정 이유', h('input', { name: 'reason', required: true, maxlength: 500, placeholder: '예: 시험 날짜 변경' })),
        h('footer', { class: 'page-foot' }, h('span'), h('button', { class: 'btn primary' }, '저장')))));
  const panels = [['돌아보기', reviewPanel], [`할 일 ${plan.tasks.length}`, tasksPanel], ['이력·수정', historyPanel]];
  panels.forEach(([, p], n) => { p.hidden = n !== planTab; });
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, panels.map(([name, el], k) => h('button', { type: 'button', role: 'tab', class: 'tab' + (k === planTab ? ' on' : ''), onclick: (e) => {
    planTab = k; panels.forEach(([, p], n) => { p.hidden = n !== k; }); [...e.target.parentNode.children].forEach((b, n) => b.classList.toggle('on', n === k));
  } }, name)));
  const picker = h('select', { class: 'plan-pick', 'aria-label': '계획 고르기', onchange: (e) => { location.hash = '#plans/' + e.target.value; } },
    plans.map((p) => h('option', { value: p.id, selected: String(p.id) === planId }, `${p.title} (${ymd(p.start_date)} – ${ymd(p.end_date)})`)));
  const right = [
    h('div', { class: 'plan-nav' }, h('a', { class: 'btn small back-btn', href: '#plans', 'aria-label': '계획 목록으로 돌아가기' }, '‹ 목록'), picker),
    h('header', { class: 'page-head' }, h('p', { class: 'kicker' }, `${plan.start_date} – ${plan.end_date}`), h('h2', {}, plan.title, plan.closed_at && h('span', { class: 'chip closed-chip' }, '끝남')), plan.goal && h('p', { class: 'muted' }, plan.goal),
      h('p', { class: 'plan-facts small' }, h('span', { class: 'chip prio' + plan.priority }, '우선순위 ' + PRIORITY[plan.priority]), h('span', { class: 'chip' }, `예상 ${plan.estimate_min}분`), plan.success_criteria && h('span', {}, ' 성공 기준: ', h('b', {}, plan.success_criteria))),
      plan.carried_improvement && h('p', { class: 'carry-note' }, `지난 회고(「${plan.carried_from_title}」)에서 가져온 개선점: ${plan.carried_improvement}`)),
    tabs, reviewPanel, tasksPanel, historyPanel,
  ];
  return { left, right };
}

addEventListener('hashchange', (e) => { prevHash = new URL(e.oldURL).hash || '#'; render(); });

// 모서리 끌어 넘기기: 오른쪽 쪽 아래 모서리를 왼쪽으로 끌면 다음, 왼쪽 쪽 모서리를 오른쪽으로 끌면 이전
app.addEventListener('pointerdown', (e) => {
  const corner = e.target.closest?.('.corner');
  if (!corner || e.button !== 0 || drag || reduceMotion()) return;
  const r = route(), next = corner.classList.contains('next'), n = next ? 1 : -1;
  const target = r.view === 'day' ? '#day/' + addDays(r.date, n) : r.view === 'calendar' ? '#calendar/' + addMonths(r.month, n) : null;
  if (!target) return;
  e.preventDefault();
  const x0 = e.clientX, W = corner.closest('.page').offsetWidth;
  const ctl = drag = { t: 0, released: false };
  const move = (ev) => { ctl.t = Math.min(Math.max((next ? x0 - ev.clientX : ev.clientX - x0) / (W * 1.6), 0), 1); };
  const up = () => { ctl.released = true; removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  location.hash = target;
});
render();
