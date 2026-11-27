// 화면 글자는 전부 textContent로 넣는다(innerHTML 금지) → 입력한 <script>도 글자 그대로 보임.
const $ = (s) => document.querySelector(s);
const book = $('#book');

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false && v !== null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false && k !== '').map((k) => (k instanceof Node ? k : String(k))));
  return el;
}

function toast(msg, ok = true) {
  const t = h('div', { class: ok ? 'toast ok' : 'toast err', role: ok ? 'status' : 'alert' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 4000);
}

async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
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
const fmtTime = (iso) => new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
const formData = (form) => Object.fromEntries(new FormData(form));

const MOODS = { great: ['😄', '최고'], good: ['🙂', '좋음'], soso: ['😐', '보통'], tired: ['😪', '피곤'], sad: ['😢', '우울'] };
const WEATHERS = { sunny: ['☀️', '맑음'], cloudy: ['☁️', '흐림'], rainy: ['🌧️', '비'], snowy: ['❄️', '눈'], windy: ['🌬️', '바람'] };

// 주소: #day/날짜[/항목] · #archive/YYYY-MM · #plans/ID[/항목]
function route() {
  const [view, a = '', b = ''] = location.hash.slice(1).split('/');
  if (view === 'archive') return { view, month: /^\d{4}-\d{2}$/.test(a) ? a : today().slice(0, 7) };
  if (view === 'plans') return { view, planId: a, metric: b };
  return { view: 'day', date: /^\d{4}-\d{2}-\d{2}$/.test(a) ? a : today(), metric: b };
}

function submitter(fn) {
  return async (e) => {
    e.preventDefault();
    try { await fn(formData(e.target), e.target); } catch (err) { toast(err.message, false); }
  };
}

async function render() {
  const r = route();
  document.querySelectorAll('.tabs [data-view]').forEach((a) => a.classList.toggle('on', a.dataset.view === r.view));
  try {
    const [left, right] = r.view === 'archive' ? await archiveView(r) : r.view === 'plans' ? await plansView(r) : await dayView(r);
    book.replaceChildren(h('section', { class: 'page left' }, left), h('div', { class: 'spine', 'aria-hidden': true }), h('section', { class: 'page right' }, right));
  } catch (err) {
    book.replaceChildren(h('section', { class: 'page left' }, h('div', { class: 'error' }, h('p', {}, '화면을 불러오지 못했습니다: ' + err.message), h('button', { class: 'stamp', onclick: render }, '다시 시도'))));
  }
}

const field = (label, input, cls = '') => h('label', { class: 'field ' + cls }, h('span', {}, label), input);
const chooser = (name, options, value, formId) => h('div', { class: 'chooser', role: 'radiogroup', 'aria-label': name === 'mood' ? '오늘 기분' : '오늘 날씨' },
  Object.entries(options).map(([k, [icon, label]]) => h('label', { class: 'chip', title: label },
    h('input', { type: 'radio', name, value: k, checked: value === k, form: formId }), h('span', { class: 'icon' }, icon), h('small', {}, label))));

/* ───────── 오늘: 왼쪽 = 일기, 오른쪽 = Plan·Do·See ───────── */

async function dayView({ date, metric }) {
  const [day, plans] = await Promise.all([api('/days/' + date), api('/plans')]);
  const e = day.entry ?? {};
  const activePlans = plans.filter((p) => p.start_date <= date && date <= p.end_date);

  const left = [
    h('header', { class: 'date-head' },
      h('a', { class: 'turn', href: '#day/' + addDays(date, -1), 'aria-label': '전날 일기' }, '‹'),
      h('div', {}, h('p', { class: 'year' }, date.slice(0, 4)), h('h2', {}, md(date), h('span', { class: 'dow' }, ` ${dow(date)}요일`))),
      h('a', { class: 'turn', href: '#day/' + addDays(date, 1), 'aria-label': '다음날 일기' }, '›')),
    date !== today() && h('p', { class: 'center' }, h('a', { href: '#day/' + today() }, '오늘 일기로 돌아가기')),
    h('form', { id: 'entry', class: 'entry', onsubmit: submitter(async (d) => {
      await api(`/days/${date}/entry`, { mood: d.mood ?? '', weather: d.weather ?? '', title: d.title, body: d.body, went_well: d.went_well, to_change: d.to_change }, 'PUT');
      toast('일기를 저장했습니다'); render();
    }) },
    h('div', { class: 'moodline' }, h('span', { class: 'hand-label' }, '날씨'), chooser('weather', WEATHERS, e.weather, 'entry')),
    h('div', { class: 'moodline' }, h('span', { class: 'hand-label' }, '기분'), chooser('mood', MOODS, e.mood, 'entry')),
    h('input', { class: 'title-line', name: 'title', maxlength: 100, value: e.title ?? '', placeholder: '오늘의 제목', 'aria-label': '일기 제목' }),
    h('textarea', { class: 'ruled', name: 'body', maxlength: 10000, rows: 12, placeholder: '오늘 있었던 일을 자유롭게 적어 보세요…', 'aria-label': '일기 본문' }, e.body ?? ''),
    h('div', { class: 'entry-foot' },
      e.updated_at && h('small', {}, '마지막 저장 ' + fmtTime(e.updated_at)),
      h('button', { class: 'stamp' }, day.entry ? '일기 고쳐 저장' : '일기 저장'))),
  ];

  const openTasks = [...day.tasks, ...day.overdue].filter((t) => !t.done);
  const right = [
    h('h2', { class: 'page-title' }, '오늘의 계획과 기록'),
    activePlans.length > 0 && h('p', { class: 'small' }, '진행 중인 계획 · ', activePlans.map((p) => h('a', { class: 'tag', href: '#plans/' + p.id }, p.title))),

    h('section', { class: 'block' },
      h('h3', {}, h('mark', {}, 'Plan'), ' 할 일'),
      day.tasks.length ? h('ul', { class: 'checklist' }, day.tasks.map(taskLine)) : h('p', { class: 'empty' }, '아직 적은 할 일이 없어요.'),
      day.overdue.length > 0 && h('div', { class: 'overdue' }, h('p', { class: 'small' }, `지난 날 밀린 일 ${day.overdue.length}개`), h('ul', { class: 'checklist' }, day.overdue.map(taskLine))),
      h('form', { class: 'addline', onsubmit: submitter(async (d, f) => {
        await api('/tasks', { ...d, due_date: date }); f.reset(); toast('할 일을 적었습니다'); render();
      }) },
      h('input', { name: 'title', required: true, maxlength: 200, placeholder: '+ 할 일 적기', 'aria-label': '할 일' }),
      h('input', { type: 'number', name: 'estimate_min', required: true, min: 0, step: 1, value: 30, class: 'min', 'aria-label': '예상 시간(분)' }), h('span', { class: 'unit' }, '분'),
      activePlans.length > 0 && h('select', { name: 'plan_id', 'aria-label': '묶을 계획' }, h('option', { value: '' }, '계획 없음'), activePlans.map((p) => h('option', { value: p.id }, p.title))),
      h('button', { class: 'pen', 'aria-label': '할 일 추가' }, '적기'))),

    h('section', { class: 'block' },
      h('h3', {}, h('mark', {}, 'Do'), ' 실제로 한 일'),
      day.logs.length ? h('ul', { class: 'timeline' }, day.logs.map((l) => h('li', {},
        h('b', {}, l.task_title), h('span', { class: 'mins' }, `${l.minutes}분`),
        l.note && h('p', {}, l.note), l.blocked_reason && h('p', { class: 'blocked' }, '막힌 점 · ' + l.blocked_reason)))) : h('p', { class: 'empty' }, '한 일을 남기면 여기에 쌓여요.'),
      openTasks.length + day.tasks.length > 0 && h('details', { class: 'logbox' }, h('summary', {}, '+ 한 일 남기기'),
        h('form', { onsubmit: submitter(async (d, f) => {
          const { task_id, ...rest } = d;
          await api(`/tasks/${task_id}/logs`, { ...rest, work_date: date }); f.reset(); toast('한 일을 남겼습니다'); render();
        }) },
        h('div', { class: 'row' },
          field('어떤 할 일', h('select', { name: 'task_id', required: true }, [...day.tasks, ...day.overdue].map((t) => h('option', { value: t.id }, t.title))), 'grow'),
          field('걸린 시간(분)', h('input', { type: 'number', name: 'minutes', required: true, min: 1, step: 1 }), 'narrow')),
        field('무엇을 했나요', h('input', { name: 'note', maxlength: 1000 })),
        field('막힌 점 (있으면)', h('input', { name: 'blocked_reason', maxlength: 500 })),
        h('button', { class: 'stamp' }, '남기기')))),

    h('section', { class: 'block' },
      h('h3', {}, h('mark', {}, 'See'), ' 돌아보기'),
      stats(day.review, `#day/${date}`, metric),
      metric in LABELS ? await evidence(`/days/${date}/review/${metric}`, metric) : null,
      field('잘된 점', h('textarea', { class: 'ruled short', name: 'went_well', form: 'entry', maxlength: 2000 }, e.went_well ?? '')),
      field('다음에 바꿀 점', h('textarea', { class: 'ruled short', name: 'to_change', form: 'entry', maxlength: 2000 }, e.to_change ?? '')),
      h('p', { class: 'small' }, '돌아보기는 왼쪽 「일기 저장」을 누를 때 함께 저장됩니다.'),
      h('button', { class: 'stamp', form: 'entry' }, '돌아보기까지 저장')),
  ];
  return [left, right];
}

function badges(t) {
  return [t.plan_title && h('span', { class: 'tag' }, t.plan_title),
    t.delayed && h('span', { class: 'tag late' }, `지연 · 마감 ${md(t.due_date)}`), t.blocked && h('span', { class: 'tag block' }, '막힘')];
}

function taskLine(t) {
  const key = crypto.randomUUID(); // 같은 버튼을 여러 번 눌러도 같은 요청 키
  return h('li', { class: t.done ? 'done' : '' },
    t.done ? h('span', { class: 'box on', role: 'img', 'aria-label': '완료됨' }, '✓')
      : h('button', { class: 'box', 'aria-label': `완료로 표시: ${t.title}`, title: '완료', onclick: async () => {
        try { const r = await api(`/tasks/${t.id}/complete`, { request_key: key, done_date: today() }); toast(r.message); setTimeout(render, 300); } catch (e) { toast(e.message, false); }
      } }),
    h('span', { class: 'what' }, t.title), badges(t),
    h('small', { class: 'mins' }, `${t.estimate_min}분 예상 · ${t.actual_min}분 함`));
}

/* ───────── 돌아보기 숫자 + 근거 ───────── */

const LABELS = { planned: '할 일', done: '완료', delayed: '지연', blocked: '막힘', estimate: '예상 분', actual: '실제 분' };

function stats(r, base, metric) {
  return h('div', { class: 'stats' }, Object.keys(LABELS).map((k) =>
    h('a', { class: 'stat' + (k === metric ? ' on' : ''), href: k === metric ? base : `${base}/${k}`, 'aria-label': `${LABELS[k]} ${r[k]} · 근거 보기` }, h('b', {}, r[k]), h('span', {}, LABELS[k]))));
}

async function evidence(path, metric) {
  const rows = await api(path);
  const sumKey = { estimate: 'estimate_min', actual: 'actual_min' }[metric];
  return h('div', { class: 'evidence' },
    h('p', { class: 'hand-label' }, `${LABELS[metric]}의 근거 — ${sumKey ? rows.reduce((s, t) => s + t[sumKey], 0) + '분' : rows.length + '건'}`),
    rows.length ? h('ul', {}, rows.map((t) => h('li', {}, h('a', { href: '#day/' + t.due_date }, t.title), ' ', badges(t),
      h('small', {}, ` ${md(t.due_date)} · 예상 ${t.estimate_min}분 · 실제 ${t.actual_min}분${t.done ? ' · 완료 ' + md(t.done_date) : ''}`)))) : h('p', { class: 'empty' }, '해당하는 할 일이 없어요.'));
}

/* ───────── 지난 일기 ───────── */

async function archiveView({ month }) {
  const rows = await api('/calendar/' + month);
  const prev = addDays(month + '-01', -1).slice(0, 7), next = addDays(month + '-28', 5).slice(0, 7);
  const y = month.slice(0, 4), m = Number(month.slice(5));
  const written = rows.filter((r) => r.entry).length;
  const left = [
    h('header', { class: 'date-head' },
      h('a', { class: 'turn', href: '#archive/' + prev, 'aria-label': '이전 달' }, '‹'),
      h('div', {}, h('p', { class: 'year' }, y), h('h2', {}, `${m}월의 일기`)),
      h('a', { class: 'turn', href: '#archive/' + next, 'aria-label': '다음 달' }, '›')),
    h('p', { class: 'center hand' }, `이번 달 일기 ${written}장 · 할 일 ${rows.reduce((s, r) => s + r.tasks, 0)}개 중 ${rows.reduce((s, r) => s + r.done, 0)}개 완료`),
    monthGrid(month, rows),
  ];
  const right = [
    h('h2', { class: 'page-title' }, '일기 목록'),
    rows.length ? h('ol', { class: 'archive' }, rows.map((r) => h('li', {}, h('a', { href: '#day/' + r.date },
      h('span', { class: 'when' }, h('b', {}, Number(r.date.slice(8))), h('small', {}, dow(r.date))),
      h('span', { class: 'what' },
        h('span', { class: 'line1' }, r.entry?.weather && WEATHERS[r.entry.weather]?.[0], r.entry?.mood && MOODS[r.entry.mood]?.[0], ' ', r.entry?.title || (r.entry ? '(제목 없음)' : '일기 없음')),
        r.entry?.excerpt && h('span', { class: 'excerpt' }, r.entry.excerpt),
        h('small', {}, `할 일 ${r.done}/${r.tasks} · 기록 ${r.logs}`)))))) : h('p', { class: 'empty' }, '이 달에는 아직 적은 것이 없어요.'),
  ];
  return [left, right];
}

function monthGrid(month, rows) {
  const by = Object.fromEntries(rows.map((r) => [r.date, r]));
  const first = month + '-01', start = addDays(first, -new Date(first + 'T00:00:00Z').getUTCDay());
  const cells = [];
  for (let d = start; d.slice(0, 7) <= month || cells.length % 7; d = addDays(d, 1)) {
    const r = by[d], inMonth = d.slice(0, 7) === month;
    cells.push(h('a', { href: '#day/' + d, class: ['cell', !inMonth && 'out', d === today() && 'today'].filter(Boolean).join(' '), 'aria-label': `${md(d)}${r?.entry ? ' 일기 있음' : ''}` },
      h('span', {}, Number(d.slice(8))), h('i', {}, r?.entry ? (MOODS[r.entry.mood]?.[0] ?? '✎') : r?.tasks ? '·' : '')));
  }
  return h('div', { class: 'grid' }, WEEK.map((w) => h('span', { class: 'wd' }, w)), cells);
}

/* ───────── 계획 노트 ───────── */

function planFields(p = {}) {
  return [
    field('계획 이름', h('input', { name: 'title', required: true, maxlength: 200, value: p.title ?? '', placeholder: '예: 12월 기말고사 준비' })),
    field('목표', h('textarea', { class: 'ruled short', name: 'goal', maxlength: 1000 }, p.goal ?? '')),
    h('div', { class: 'row' },
      field('시작일', h('input', { type: 'date', name: 'start_date', required: true, value: p.start_date ?? today() })),
      field('종료일', h('input', { type: 'date', name: 'end_date', required: true, value: p.end_date ?? addDays(today(), 7) }))),
  ];
}

async function plansView({ planId, metric }) {
  const plans = await api('/plans');
  const create = h('form', { class: 'sheet', onsubmit: submitter(async (d, f) => {
    const p = await api('/plans', d); f.reset(); toast('계획을 세웠습니다'); location.hash = '#plans/' + p.id;
  }) }, h('h3', {}, '새 계획 세우기'), planFields(), h('button', { class: 'stamp' }, '계획 세우기'));
  const left = [
    h('h2', { class: 'page-title' }, '계획 노트'),
    h('p', { class: 'small' }, '며칠~몇 주짜리 큰 계획을 적어 두세요. 매일 일기의 할 일을 이 계획에 묶으면 여기서 한꺼번에 돌아볼 수 있어요.'),
    plans.length ? h('ul', { class: 'plan-list' }, plans.map((p) => h('li', { class: String(p.id) === planId ? 'on' : '' },
      h('a', { href: '#plans/' + p.id }, h('b', {}, p.title), h('small', {}, `${md(p.start_date)} ~ ${md(p.end_date)}`))))) : h('p', { class: 'empty' }, '아직 세운 계획이 없어요.'),
    planId ? h('details', {}, h('summary', {}, '+ 새 계획 세우기'), create) : create,
  ];
  if (!planId) return [left, [h('p', { class: 'empty center pad' }, '왼쪽에서 계획을 고르거나 새로 세워 보세요.')]];

  const plan = await api('/plans/' + planId);
  const show = (j) => { const o = JSON.parse(j); return `${o.title} · ${o.start_date}~${o.end_date}${o.goal ? ' · 목표: ' + o.goal : ''}`; };
  const right = [
    h('h2', { class: 'page-title' }, plan.title),
    h('p', { class: 'small' }, `${plan.start_date} ~ ${plan.end_date}`, plan.goal && ` · ${plan.goal}`),
    h('section', { class: 'block' }, h('h3', {}, h('mark', {}, 'See'), ' 이 계획 돌아보기'),
      stats(plan.review, `#plans/${plan.id}`, metric),
      metric in LABELS ? await evidence(`/plans/${plan.id}/review/${metric}`, metric) : null),
    h('section', { class: 'block' }, h('h3', {}, '묶인 할 일'),
      plan.tasks.length ? h('ul', { class: 'checklist' }, plan.tasks.map((t) => h('li', { class: t.done ? 'done' : '' },
        h('span', { class: 'box' + (t.done ? ' on' : '') }, t.done ? '✓' : ''), h('a', { class: 'what', href: '#day/' + t.due_date }, `${md(t.due_date)} · ${t.title}`), badges(t)))) : h('p', { class: 'empty' }, '일기에서 할 일을 적을 때 이 계획을 고르면 여기에 모여요.')),
    h('section', { class: 'block' }, h('h3', {}, '수정 이력'),
      h('ol', { class: 'history' }, plan.revisions.map((r) => h('li', {},
        h('small', {}, fmtTime(r.changed_at)), ' ', h('b', {}, r.reason),
        r.before_json && h('div', { class: 'before' }, show(r.before_json)),
        h('div', {}, (r.before_json ? '→ ' : '') + show(r.after_json)))))),
    h('details', { class: 'block' }, h('summary', {}, '계획 고치기 (이력에 남아요)'),
      h('form', { class: 'sheet', onsubmit: submitter(async (d) => { await api('/plans/' + plan.id, d, 'PUT'); toast('계획을 고쳤습니다. 수정 이력에 남았습니다'); render(); }) },
        planFields(plan), field('고친 이유', h('input', { name: 'reason', required: true, maxlength: 500, placeholder: '예: 시험 날짜가 바뀜' })),
        h('button', { class: 'stamp' }, '고친 내용 저장'))),
  ];
  return [left, right];
}

addEventListener('hashchange', render);
render();
