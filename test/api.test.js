import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db.js';
import { createApp, seoulToday } from '../server.js';

let server, base, db, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pds-test-')); // 테스트마다 빈 임시 DB 파일
  db = await openDb('file:' + join(dir, 'test.db').split(String.fromCharCode(92)).join('/')); // 윈도 경로도 file: URL로
  server = createServer(createApp(db));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {} // 윈도는 파일 잠금이 늦게 풀려 실패해도 임시 폴더라 무시
});

const call = async (path, body, method = body ? 'POST' : 'GET') => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json(), headers: res.headers };
};

const plan = { title: '기말 준비', goal: '수학 정리', start_date: '2026-11-01', end_date: '2026-12-31' };

test('계획 수정 시 처음 계획과 고친 내용이 이력에 남는다', async () => {
  const { body: p } = await call('/api/plans', plan);
  const r = await call(`/api/plans/${p.id}`, { ...plan, end_date: '2027-01-10', reason: '일정 변경' }, 'PUT');
  assert.equal(r.status, 200);
  const { body } = await call(`/api/plans/${p.id}`);
  assert.equal(body.revisions.length, 2);
  assert.equal(body.revisions[0].before_json, null);
  assert.equal(JSON.parse(body.revisions[1].before_json).end_date, '2026-12-31');
  assert.equal(JSON.parse(body.revisions[1].after_json).end_date, '2027-01-10');
});

test('입력 검사: 종료일 < 시작일, 없는 날짜, 기간 밖 마감일은 400', async () => {
  assert.equal((await call('/api/plans', { ...plan, end_date: '2026-10-01' })).body.error, '종료일은 시작일보다 빠를 수 없습니다');
  assert.equal((await call('/api/plans', { ...plan, start_date: '2026-02-30' })).status, 400);
  const { body: p } = await call('/api/plans', plan);
  assert.equal((await call(`/api/tasks`, { plan_id: p.id, title: 'x', due_date: '2027-05-01', estimate_min: 10 })).status, 400);
});

test('완료를 두 번 눌러도 한 번만 기록되고 돌아보기 완료 수는 1만 는다', async () => {
  const { body: p } = await call('/api/plans', plan);
  const { body: t } = await call(`/api/tasks`, { plan_id: p.id, title: '문제집 1장', due_date: '2026-12-01', estimate_min: 60 });
  const [a, b] = await Promise.all([1, 2].map(() => call(`/api/tasks/${t.id}/complete`, { request_key: 'k-' + t.id, done_date: '2026-11-20' })));
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  const c = await call(`/api/tasks/${t.id}/complete`, { request_key: 'other', done_date: '2026-11-21' });
  assert.equal(c.body.message, '이미 완료로 기록되어 있습니다');
  const { body } = await call(`/api/plans/${p.id}`);
  assert.equal(body.review.done, 1);
  const exp = (await call('/api/export')).body;
  assert.equal(exp.completions.filter((x) => x.task_id === t.id).length, 1);
});

test('돌아보기 숫자와 근거 목록이 일치한다', async () => {
  const { body: p } = await call('/api/plans', plan);
  const mk = (title, due, est) => call(`/api/tasks`, { plan_id: p.id, title, due_date: due, estimate_min: est }).then((r) => r.body);
  const t1 = await mk('A', '2026-11-05', 30), t2 = await mk('B', '2026-11-06', 20);
  await mk('C', '2026-12-31', 15);
  await call(`/api/tasks/${t1.id}/logs`, { work_date: '2026-11-05', minutes: 45, note: '했음' });
  await call(`/api/tasks/${t2.id}/logs`, { work_date: '2026-11-06', minutes: 10, blocked_reason: '자료 없음' });
  await call(`/api/tasks/${t1.id}/complete`, { request_key: 'r1', done_date: '2026-11-07' }); // 마감 뒤 완료 → 지연
  const { body } = await call(`/api/plans/${p.id}`);
  assert.equal(body.review.planned, 3);
  assert.equal(body.review.estimate, 65);
  assert.equal(body.review.actual, 55);
  for (const m of ['planned', 'done', 'delayed', 'blocked']) {
    assert.equal((await call(`/api/plans/${p.id}/review/${m}`)).body.length, body.review[m], m);
  }
  const sum = (rows, k) => rows.reduce((s, t) => s + t[k], 0);
  assert.equal(sum((await call(`/api/plans/${p.id}/review/estimate`)).body, 'estimate_min'), 65);
  assert.equal(sum((await call(`/api/plans/${p.id}/review/actual`)).body, 'actual_min'), 55);
  assert.equal(body.review.blocked, 1);
  // B: 미완료이고 마감(2026-11-06)이 오늘보다 앞이면 지연
  assert.equal(body.review.delayed, 1 + (seoulToday() > '2026-11-06' ? 1 : 0));
});

test('내보내기는 모든 자료를 파일 한 개로 준다', async () => {
  const r = await call('/api/export');
  assert.match(r.headers.get('content-disposition'), /attachment; filename="pds-export-/);
  for (const k of ['plans', 'plan_revisions', 'tasks', 'work_logs', 'completions', 'diary_entries', 'reviews']) assert.ok(Array.isArray(r.body[k]), k);
});

test('없는 주소 404, 허용 안 되는 메서드 405, 잘못된 JSON 400', async () => {
  assert.deepEqual((await call('/api/nope')).body, { error: '없는 주소입니다' });
  assert.equal((await call('/api/export', {}, 'POST')).status, 405);
  const res = await fetch(base + '/api/plans', { method: 'POST', body: '{bad' });
  assert.equal(res.status, 400);
  assert.equal((await fetch(base + '/../server.js')).status, 404);
});

test('스크립트 글자는 그대로 저장되고 화면은 CSP로 인라인 스크립트를 막는다', async () => {
  const { body } = await call('/api/plans', { ...plan, title: '<script>alert(1)</script>' });
  assert.equal(body.title, '<script>alert(1)</script>');
  const res = await fetch(base + '/');
  assert.match(res.headers.get('content-security-policy'), /^default-src 'self'/);
});

test('일기장 하루 페이지: 계획 없는 할 일·그날 한 일·일기·달력이 날짜로 모인다', async () => {
  const d = '2026-10-15';
  const { body: t } = await call('/api/tasks', { title: '영어 단어 50개', due_date: d, estimate_min: 20 });
  assert.equal(t.plan_id, null);
  await call(`/api/tasks/${t.id}/logs`, { work_date: d, minutes: 25, note: '30개만 함', blocked_reason: '시간 부족' });
  assert.equal((await call(`/api/days/${d}/entry`, {}, 'PUT')).status, 400);
  assert.equal((await call(`/api/days/${d}/entry`, { body: 'x', mood: 'angry' }, 'PUT')).status, 400);
  await call(`/api/days/${d}/entry`, { mood: 'good', title: '첫 일기', body: '오늘은 단어를 외웠다' }, 'PUT');
  const { body: e2 } = await call(`/api/days/${d}/entry`, { mood: 'tired', title: '첫 일기', body: '고쳐 씀', went_well: '아침에 시작함' }, 'PUT');
  assert.equal(e2.body, '고쳐 씀'); // 같은 날 다시 저장하면 한 장을 고친다
  const { body: day } = await call(`/api/days/${d}`);
  assert.deepEqual([day.tasks.length, day.logs.length, day.entry.mood], [1, 1, 'tired']);
  assert.equal(day.logs[0].task_title, '영어 단어 50개');
  assert.equal(day.review.blocked, 1);
  assert.equal((await call(`/api/days/${d}/review/blocked`)).body.length, 1);
  const cal = (await call('/api/calendar/2026-10')).body.find((x) => x.date === d);
  assert.deepEqual({ ...cal, entry: cal.entry.title }, { date: d, tasks: 1, done: 0, logs: 1, entry: '첫 일기' });
  assert.equal((await call('/api/days/2026-13-01')).status, 400);
});

test('한 해 달력: 달마다 일기 장수와 할 일 완료/전체', async () => {
  const { body: t } = await call('/api/tasks', { title: '연간 테스트', due_date: '2025-03-04', estimate_min: 10 });
  await call(`/api/tasks/${t.id}/complete`, { request_key: 'y-' + t.id, done_date: '2025-03-04' });
  await call('/api/days/2025-03-05/entry', { title: '3월 일기' }, 'PUT');
  const { body } = await call('/api/year/2025');
  assert.deepEqual(body.find((m) => m.month === '2025-03'), { month: '2025-03', entries: 1, tasks: 1, done: 1 });
});

test('계획 기간을 줄여 할 일이 밖으로 나가면 거부하고 이력도 남기지 않는다', async () => {
  const { body: p } = await call('/api/plans', { ...plan, start_date: '2027-05-01', end_date: '2027-05-31' });
  await call('/api/tasks', { title: '말일', due_date: '2027-05-31', estimate_min: 10, plan_id: p.id });
  const r = await call(`/api/plans/${p.id}`, { ...plan, start_date: '2027-05-01', end_date: '2027-05-15', reason: '단축' }, 'PUT');
  assert.equal(r.status, 400);
  assert.equal((await call(`/api/plans/${p.id}`)).body.revisions.length, 1);
  assert.equal((await call('/api/tasks', { title: 'x', due_date: '2027-05-02', estimate_min: 1, plan_id: 'abc' })).status, 400);
});

test('동시에 고치면 한 건만 반영되고 이력의 고치기 전 값이 이어진다', async () => {
  const { body: p } = await call('/api/plans', plan);
  const rs = await Promise.all([1, 2, 3].map((i) => call(`/api/plans/${p.id}`, { ...plan, title: '동시' + i, reason: 'r' + i }, 'PUT')));
  const ok = rs.filter((r) => r.status === 200).length;
  assert.ok(ok >= 1 && rs.every((r) => r.status === 200 || r.status === 409));
  const { body } = await call(`/api/plans/${p.id}`);
  assert.equal(body.revisions.length, 1 + ok);
  body.revisions.slice(1).forEach((rv, i) => assert.equal(JSON.parse(rv.before_json).title, JSON.parse(body.revisions[i].after_json).title));
});

test('다른 할 일에 쓴 요청 키로 완료하면 완료된 척하지 않는다', async () => {
  const day = '2027-06-01';
  const { body: a } = await call('/api/tasks', { title: 'A', due_date: day, estimate_min: 5 });
  const { body: b } = await call('/api/tasks', { title: 'B', due_date: day, estimate_min: 5 });
  assert.equal((await call(`/api/tasks/${a.id}/complete`, { request_key: 'same-key' })).status, 201);
  assert.equal((await call(`/api/tasks/${b.id}/complete`, { request_key: 'same-key' })).status, 409);
});
