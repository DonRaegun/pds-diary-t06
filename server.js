import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { openDb } from './db.js';

const PUBLIC = join(import.meta.dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

const now = () => new Date().toISOString();
export const seoulToday = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);

export const MOODS = ['', 'great', 'good', 'soso', 'tired', 'sad'];
export const WEATHERS = ['', 'sunny', 'cloudy', 'rainy', 'snowy', 'windy'];

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };

// 입력 검사: 신뢰 경계
function text(v, name, { required = true, max = 200 } = {}) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) bad(`${name}을(를) 입력하세요`);
  if (s.length > max) bad(`${name}은(는) ${max}자 이하로 입력하세요`);
  return s;
}
function date(v, name) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T00:00:00Z')) || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v)
    bad(`${name}은(는) YYYY-MM-DD 형식의 실제 날짜여야 합니다`);
  return v;
}
function minutes(v, name, min = 0) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > 10000) bad(`${name}은(는) ${min}~10000 사이의 정수(분)여야 합니다`);
  return n;
}

export function createApp(db) {
  const q = (sql) => db.prepare(sql);
  const plan = (id) => q('SELECT * FROM plans WHERE id = ?').get(id) ?? (() => { throw new HttpError(404, '없는 계획입니다'); })();
  const task = (id) => q('SELECT * FROM tasks WHERE id = ?').get(id) ?? (() => { throw new HttpError(404, '없는 할 일입니다'); })();
  const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  function planInput(b) {
    const p = { title: text(b.title, '계획 이름'), goal: text(b.goal, '목표', { required: false, max: 1000 }), start_date: date(b.start_date, '시작일'), end_date: date(b.end_date, '종료일') };
    if (p.end_date < p.start_date) bad('종료일은 시작일보다 빠를 수 없습니다');
    return p;
  }

  // 할 일 목록 + 상태(완료·지연·막힘·실제 분)
  function tasksWhere(where, ...params) {
    const today = seoulToday();
    return q(`SELECT t.*, p.title AS plan_title, c.done_date, c.completed_at,
                COALESCE((SELECT SUM(minutes) FROM work_logs w WHERE w.task_id = t.id), 0) AS actual_min,
                (SELECT COUNT(*) FROM work_logs w WHERE w.task_id = t.id AND w.blocked_reason <> '') AS blocked_count
              FROM tasks t LEFT JOIN completions c ON c.task_id = t.id LEFT JOIN plans p ON p.id = t.plan_id
              WHERE ${where} ORDER BY t.due_date, t.id`).all(...params).map((t) => ({
      ...t,
      done: !!t.done_date,
      delayed: t.done_date ? t.done_date > t.due_date : t.due_date < today,
      blocked: t.blocked_count > 0,
    }));
  }

  const METRICS = {
    planned: () => true, done: (t) => t.done, delayed: (t) => t.delayed, blocked: (t) => t.blocked,
    estimate: (t) => t.estimate_min > 0, actual: (t) => t.actual_min > 0,
  };
  const tasksOf = (planId) => tasksWhere('t.plan_id = ?', planId);
  const tasksOn = (day) => tasksWhere('t.due_date = ?', day);
  function review(ts) {
    return {
      planned: ts.length,
      done: ts.filter(METRICS.done).length,
      delayed: ts.filter(METRICS.delayed).length,
      blocked: ts.filter(METRICS.blocked).length,
      estimate: ts.reduce((s, t) => s + t.estimate_min, 0),
      actual: ts.reduce((s, t) => s + t.actual_min, 0),
      as_of: seoulToday(),
    };
  }

  const routes = [
    ['GET', /^\/api\/plans$/, () => q('SELECT * FROM plans ORDER BY start_date DESC, id DESC').all()],
    ['POST', /^\/api\/plans$/, (_, b) => tx(() => {
      const p = planInput(b), t = now();
      const { lastInsertRowid: id } = q('INSERT INTO plans (title, goal, start_date, end_date, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(p.title, p.goal, p.start_date, p.end_date, t, t);
      q('INSERT INTO plan_revisions (plan_id, before_json, after_json, reason, changed_at) VALUES (?, NULL, ?, ?, ?)').run(id, JSON.stringify(p), '처음 계획', t);
      return [201, plan(id)];
    })],
    ['GET', /^\/api\/plans\/(\d+)$/, ([id]) => ({
      ...plan(id),
      revisions: q('SELECT * FROM plan_revisions WHERE plan_id = ? ORDER BY id').all(id),
      tasks: tasksOf(id),
      review: review(tasksOf(id)),
    })],
    ['PUT', /^\/api\/plans\/(\d+)$/, ([id], b) => tx(() => {
      const old = plan(id), p = planInput(b), t = now();
      const before = { title: old.title, goal: old.goal, start_date: old.start_date, end_date: old.end_date };
      if (JSON.stringify(before) === JSON.stringify(p)) bad('바뀐 내용이 없습니다');
      q('UPDATE plans SET title=?, goal=?, start_date=?, end_date=?, updated_at=? WHERE id=?').run(p.title, p.goal, p.start_date, p.end_date, t, id);
      q('INSERT INTO plan_revisions (plan_id, before_json, after_json, reason, changed_at) VALUES (?,?,?,?,?)').run(id, JSON.stringify(before), JSON.stringify(p), text(b.reason, '고친 이유', { max: 500 }), t);
      return plan(id);
    })],
    ['POST', /^\/api\/tasks$/, (_, b) => {
      const due = date(b.due_date, '할 날짜');
      const planId = b.plan_id ? plan(Number(b.plan_id)).id : null;
      if (planId) { const p = plan(planId); if (due < p.start_date || due > p.end_date) bad('할 날짜는 고른 계획 기간 안이어야 합니다'); }
      const r = q('INSERT INTO tasks (plan_id, title, due_date, estimate_min, created_at) VALUES (?,?,?,?,?)').run(planId, text(b.title, '할 일 이름'), due, minutes(b.estimate_min, '예상 시간'), now());
      return [201, task(r.lastInsertRowid)];
    }],
    // 하루 일기 한 장: 그날의 계획(할 일)·한 일(실행 기록)·돌아보기
    ['GET', /^\/api\/days\/([\d-]+)$/, ([d]) => {
      date(d, '날짜');
      const tasks = tasksOn(d);
      return {
        date: d, tasks, review: review(tasks),
        overdue: d === seoulToday() ? tasksWhere('t.due_date < ? AND c.id IS NULL', d) : [],
        logs: q('SELECT w.*, t.title AS task_title FROM work_logs w JOIN tasks t ON t.id = w.task_id WHERE w.work_date = ? ORDER BY w.id').all(d),
        entry: q('SELECT * FROM diary_entries WHERE entry_date = ?').get(d) ?? null,
      };
    }],
    ['GET', /^\/api\/days\/([\d-]+)\/review\/(\w+)$/, ([d, metric]) => {
      date(d, '날짜');
      if (!METRICS[metric]) throw new HttpError(404, '없는 돌아보기 항목입니다');
      return tasksOn(d).filter(METRICS[metric]);
    }],
    // 하루 일기 한 장 쓰기/고치기 (같은 날 다시 저장하면 덮어씀)
    ['PUT', /^\/api\/days\/([\d-]+)\/entry$/, ([d], b) => {
      date(d, '날짜');
      const mood = b.mood ?? '', weather = b.weather ?? '';
      if (!MOODS.includes(mood)) bad('기분 값이 올바르지 않습니다');
      if (!WEATHERS.includes(weather)) bad('날씨 값이 올바르지 않습니다');
      const e = { title: text(b.title, '제목', { required: false, max: 100 }), body: text(b.body, '일기', { required: false, max: 10000 }),
        went_well: text(b.went_well, '잘된 점', { required: false, max: 2000 }), to_change: text(b.to_change, '바꿀 점', { required: false, max: 2000 }) };
      if (!e.title && !e.body && !e.went_well && !e.to_change) bad('일기에 한 글자라도 적어 주세요');
      const t = now();
      q(`INSERT INTO diary_entries (entry_date, mood, weather, title, body, went_well, to_change, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(entry_date) DO UPDATE SET mood=excluded.mood, weather=excluded.weather, title=excluded.title, body=excluded.body,
           went_well=excluded.went_well, to_change=excluded.to_change, updated_at=excluded.updated_at`)
        .run(d, mood, weather, e.title, e.body, e.went_well, e.to_change, t, t);
      return q('SELECT * FROM diary_entries WHERE entry_date = ?').get(d);
    }],
    // 한 달 일기 목록: 날짜별 일기 요약 + 할 일/완료/기록 수
    ['GET', /^\/api\/calendar\/(\d{4}-\d{2})$/, ([m]) => {
      date(m + '-01', '달');
      const rows = {};
      const row = (d) => (rows[d] ??= { date: d, tasks: 0, done: 0, logs: 0, entry: null });
      const add = (sql, key) => q(sql).all(m + '-%').forEach((r) => { row(r.d)[key] = r.n; });
      add('SELECT due_date d, COUNT(*) n FROM tasks WHERE due_date LIKE ? GROUP BY d', 'tasks');
      add('SELECT t.due_date d, COUNT(*) n FROM tasks t JOIN completions c ON c.task_id = t.id WHERE t.due_date LIKE ? GROUP BY d', 'done');
      add('SELECT work_date d, COUNT(*) n FROM work_logs WHERE work_date LIKE ? GROUP BY d', 'logs');
      q('SELECT entry_date d, mood, weather, title, substr(body, 1, 120) AS excerpt FROM diary_entries WHERE entry_date LIKE ?').all(m + '-%')
        .forEach(({ d, ...e }) => { row(d).entry = e; });
      return Object.values(rows).sort((a, b) => b.date.localeCompare(a.date));
    }],
    ['POST', /^\/api\/tasks\/(\d+)\/logs$/, ([id], b) => {
      task(id);
      const r = q('INSERT INTO work_logs (task_id, work_date, minutes, note, blocked_reason, created_at) VALUES (?,?,?,?,?,?)')
        .run(id, date(b.work_date, '한 날짜'), minutes(b.minutes, '걸린 시간', 1), text(b.note, '한 일', { required: false, max: 1000 }), text(b.blocked_reason, '막힌 이유', { required: false, max: 500 }), now());
      return [201, q('SELECT * FROM work_logs WHERE id = ?').get(r.lastInsertRowid)];
    }],
    ['GET', /^\/api\/tasks\/(\d+)\/logs$/, ([id]) => (task(id), q('SELECT * FROM work_logs WHERE task_id = ? ORDER BY work_date, id').all(id))],
    // 완료: 요청 키 + task_id 유일 인덱스로 두 번 눌러도 한 번만 기록
    ['POST', /^\/api\/tasks\/(\d+)\/complete$/, ([id], b) => {
      task(id);
      const key = text(b.request_key, '요청 키', { max: 100 });
      const r = q('INSERT INTO completions (task_id, request_key, done_date, completed_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').run(id, key, date(b.done_date ?? seoulToday(), '완료일'), now());
      const c = q('SELECT * FROM completions WHERE task_id = ?').get(id);
      return r.changes ? [201, { ...c, message: '완료로 바꿨습니다' }] : [200, { ...c, message: '이미 완료로 기록되어 있습니다' }];
    }],
    ['GET', /^\/api\/plans\/(\d+)\/review\/(\w+)$/, ([id, metric]) => {
      plan(id);
      if (!METRICS[metric]) throw new HttpError(404, '없는 돌아보기 항목입니다');
      return tasksOf(id).filter(METRICS[metric]);
    }],
    ['GET', /^\/api\/export$/, () => {
      const all = (t) => q(`SELECT * FROM ${t} ORDER BY id`).all();
      return { schema: 'pds-schema-v2', exported_at: now(), timezone: 'Asia/Seoul',
        plans: all('plans'), plan_revisions: all('plan_revisions'), tasks: all('tasks'), work_logs: all('work_logs'),
        completions: all('completions'), diary_entries: all('diary_entries'),
        reviews: all('plans').map((p) => ({ plan_id: p.id, ...review(tasksOf(p.id)) })) };
    }],
  ];

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname.startsWith('/api/')) {
        const matches = routes.map(([m, re, fn]) => [m, url.pathname.match(re), fn]).filter(([, m]) => m);
        if (!matches.length) return send(404, { error: '없는 주소입니다' });
        const hit = matches.find(([m]) => m === req.method);
        if (!hit) return send(405, { error: '허용되지 않는 요청입니다' }, { Allow: matches.map(([m]) => m).join(', ') });
        let body = {};
        if (req.method !== 'GET') {
          let raw = '';
          for await (const chunk of req) { raw += chunk; if (raw.length > 100_000) throw new HttpError(413, '요청이 너무 큽니다'); }
          try { body = raw ? JSON.parse(raw) : {}; } catch { bad('JSON 형식이 잘못되었습니다'); }
          if (!body || typeof body !== 'object') bad('JSON 객체를 보내 주세요');
        }
        const out = hit[2](hit[1].slice(1), body);
        const [status, data] = Array.isArray(out) && typeof out[0] === 'number' ? out : [200, out];
        const extra = url.pathname === '/api/export' ? { 'Content-Disposition': `attachment; filename="pds-export-${seoulToday()}.json"` } : {};
        return send(status, data, extra);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: '허용되지 않는 요청입니다' });
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!/^[\w.-]+$/.test(file)) return send(404, { error: '없는 주소입니다' });
      const data = await readFile(join(PUBLIC, file)).catch(() => null);
      if (!data) return send(404, { error: '없는 주소입니다' });
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com", 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      console.error(e);
      send(500, { error: '서버 오류가 났습니다' });
    }
  };
}

if (import.meta.main) {
  const port = Number(process.env.PORT || 3000);
  createServer(createApp(openDb())).listen(port, () => console.log(`http://localhost:${port}`));
}
