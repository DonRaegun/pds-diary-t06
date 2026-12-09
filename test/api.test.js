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

const plan = { title: '기말 준비', goal: '수학 정리', success_criteria: '모의고사 80점', priority: 1, estimate_min: 600, start_date: '2026-11-01', end_date: '2026-12-31' };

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
  await call(`/api/tasks/${t1.id}/complete`, { request_key: 'r1', done_date: '2026-11-07' }); // 마감 뒤 완료해도 지연으로 세지 않는다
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
  // 지연 = 미완료이면서 마감이 오늘(서울)보다 앞. B는 미완료·마감 지남 → 지연, A는 완료라 지연 아님
  assert.equal(body.review.delayed, seoulToday() > '2026-11-06' ? 1 : 0);
  assert.equal(body.review.diff, 55 - 65); // 차이 = 실제 − 예상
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

const mkTask = (extra = {}) => call('/api/tasks', { title: '할 일', due_date: '2026-11-10', estimate_min: 10, ...extra }).then((r) => r.body);

test('계획에 우선순위·성공 기준·예상 시간이 저장되고 수정 이력에도 남는다', async () => {
  const { status, body: p } = await call('/api/plans', plan);
  assert.equal(status, 201);
  assert.deepEqual([p.priority, p.success_criteria, p.estimate_min], [1, '모의고사 80점', 600]);
  assert.equal((await call('/api/plans', { ...plan, success_criteria: '' })).status, 400);
  assert.equal((await call('/api/plans', { ...plan, priority: 4 })).status, 400);
  await call(`/api/plans/${p.id}`, { ...plan, priority: 3, success_criteria: '70점', estimate_min: 300, reason: '현실적으로' }, 'PUT');
  const { body } = await call(`/api/plans/${p.id}`);
  assert.deepEqual(JSON.parse(body.revisions[1].before_json).priority, 1);
  assert.equal(JSON.parse(body.revisions[1].after_json).success_criteria, '70점');
});

test('할 일: 우선순위·태그 저장, 수정, 완료 취소, 삭제', async () => {
  const t = await mkTask({ priority: 1, tags: '수학, 시험,수학' });
  assert.deepEqual([t.priority, t.tags], [1, ['수학', '시험']]);
  assert.equal((await call('/api/tasks', { title: 'x', due_date: '2026-11-10', estimate_min: 1, tags: 'a,b,c,d,e,f' })).status, 400);
  assert.equal((await call('/api/tasks', { title: 'x', due_date: '2026-11-10', estimate_min: 1, priority: 9 })).status, 400);
  const e = await call(`/api/tasks/${t.id}`, { title: '고침', due_date: '2026-11-12', estimate_min: 25, priority: 3, tags: '영어' }, 'PUT');
  assert.deepEqual([e.body.title, e.body.due_date, e.body.estimate_min, e.body.priority, e.body.tags], ['고침', '2026-11-12', 25, 3, ['영어']]);
  await call(`/api/tasks/${t.id}/complete`, { request_key: 'u1' });
  assert.equal((await call(`/api/days/2026-11-12`)).body.review.done, 1);
  assert.equal((await call(`/api/tasks/${t.id}/complete`, undefined, 'DELETE')).body.message, '진행 중으로 되돌렸습니다');
  assert.equal((await call(`/api/days/2026-11-12`)).body.review.done, 0);
  assert.equal((await call(`/api/tasks/${t.id}/complete`, { request_key: 'u2' })).status, 201); // 다시 완료할 수 있다
  assert.equal((await call(`/api/tasks/${t.id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await call(`/api/days/2026-11-12`)).body.tasks.length, 0); // 목록·집계에서 빠진다
  assert.equal((await call(`/api/tasks/${t.id}/logs`, { work_date: '2026-11-12', minutes: 5 })).status, 404);
  const ex = (await call('/api/export')).body;
  assert.ok(ex.tasks.find((x) => x.id === t.id)?.deleted_at); // 내보내기에는 기록이 남는다
  assert.ok(ex.task_tags.some((x) => x.tag === '영어'));
});

test('할 일 검색·거르기·정렬은 서버에서 하고 같은 값은 보조 기준으로 정해진다', async () => {
  const { body: p } = await call('/api/plans', { ...plan, start_date: '2026-09-01', end_date: '2026-09-30' });
  const mk = (title, due, est, pr, tags) => mkTask({ plan_id: p.id, title, due_date: due, estimate_min: est, priority: pr, tags });
  const a = await mk('수학 문제', '2026-09-03', 30, 2, '수학'), b = await mk('영어 단어', '2026-09-03', 20, 1, '영어');
  const c = await mk('수학 오답', '2026-09-01', 50, 3, '수학,복습'), d = await mk('운동', '2026-09-20', 40, 2, '');
  await call(`/api/tasks/${b.id}/complete`, { request_key: 'f1' });
  const list = async (qs) => (await call(`/api/tasks?plan_id=${p.id}&${qs}`)).body.map((t) => t.id);
  assert.deepEqual(await list(''), [c.id, b.id, a.id, d.id]); // 마감일 → (같으면) 우선순위 → 번호
  assert.deepEqual(await list('sort=priority'), [b.id, a.id, d.id, c.id]);
  assert.deepEqual(await list('sort=estimate&dir=desc'), [c.id, d.id, a.id, b.id]);
  assert.deepEqual(await list('q=수학'), [c.id, a.id]);
  assert.deepEqual(await list('q=복습'), [c.id]); // 태그도 검색된다
  assert.deepEqual(await list('tag=영어'), [b.id]);
  assert.deepEqual(await list('status=done'), [b.id]);
  assert.deepEqual(await list('status=open&priority=2'), [a.id, d.id]);
  assert.equal((await list('q=%25')).length, 0); // % 는 글자 그대로 찾는다
  assert.equal((await call(`/api/tasks?sort=zzz`)).status, 400);
  assert.equal((await call(`/api/tasks?status=zzz`)).status, 400);
});

test('실행 기록: 시작·종료 시각 저장, 걸린 시간 계산, 계획 값은 그대로', async () => {
  const t = await mkTask({ estimate_min: 60 });
  const r = await call(`/api/tasks/${t.id}/logs`, { started_at: '2026-11-10T14:00', ended_at: '2026-11-10T15:30', note: 'n', blocked_reason: '막힘' });
  assert.equal(r.status, 201);
  assert.equal(r.body.minutes, 90);
  assert.equal(r.body.started_at, '2026-11-10T05:00:00.000Z'); // 서울 14:00 = UTC 05:00
  assert.equal(r.body.work_date, '2026-11-10');
  assert.equal((await call(`/api/tasks/${t.id}/logs`, { started_at: '2026-11-10T14:00' })).status, 400);
  assert.equal((await call(`/api/tasks/${t.id}/logs`, { started_at: '2026-11-10T15:00', ended_at: '2026-11-10T14:00' })).status, 400);
  assert.equal((await call(`/api/tasks/${t.id}/logs`, { started_at: '2026-11-10T14:00', ended_at: '2026-11-10T15:00', minutes: 40 })).body.minutes, 40);
  const after = (await call(`/api/days/2026-11-10`)).body.tasks.find((x) => x.id === t.id);
  assert.equal(after.estimate_min, 60); // 예상 시간은 그대로
  assert.equal(after.actual_min, 130);
});

test('회고 개선점 한 줄이 다음 계획에 반영된다', async () => {
  const { body: p } = await call('/api/plans', plan);
  assert.equal((await call('/api/plans', { ...plan, from_plan_id: p.id })).status, 400); // 개선점을 정하기 전
  assert.equal((await call(`/api/plans/${p.id}/improvement`, { improvement: '' }, 'PUT')).status, 400);
  await call(`/api/plans/${p.id}/improvement`, { improvement: '마감 전날 30분 여유 두기' }, 'PUT');
  const next = await call('/api/plans', { ...plan, title: '다음 계획', from_plan_id: p.id });
  assert.equal(next.status, 201);
  assert.equal(next.body.carried_improvement, '마감 전날 30분 여유 두기');
  assert.equal(next.body.carried_from_title, '기말 준비');
});

test('스키마 계약(contracts/pds-schema-v2.json)의 표·항목이 실제 DB와 같다', async () => {
  const { readFileSync } = await import('node:fs');
  const c = JSON.parse(readFileSync(new URL('../contracts/pds-schema-v2.json', import.meta.url), 'utf8'));
  for (const [table, cols] of Object.entries(c.tables)) {
    const real = (await db.q(`PRAGMA table_info(${table})`).all()).map((r) => r.name).sort();
    assert.ok(real.length, `${table} 표가 없습니다`);
    assert.deepEqual(Object.keys(cols).filter((k) => !k.startsWith('_')).sort(), real, table);
  }
});

test('계획 끝내기·다시 열기·삭제 표시·복구', async () => {
  const mk = async (title) => (await call('/api/plans', { ...plan, title })).body;
  const a = await mk('A 계획'), b = await mk('B 계획');
  const t = await mkTask({ plan_id: a.id, title: 'A의 할 일', due_date: '2026-11-03' });
  const names = async (qs = '') => (await call('/api/plans' + qs)).body.filter((p) => [a.id, b.id].includes(p.id)).map((p) => p.title); // 다른 시험이 만든 계획은 제외
  // 끝내기 → 끝남에만 보이고, 기록은 그대로
  assert.ok((await call(`/api/plans/${a.id}/close`, {})).body.closed_at);
  assert.deepEqual(await names('?status=open'), ['B 계획']);
  assert.deepEqual(await names('?status=closed'), ['A 계획']);
  assert.equal((await call(`/api/plans/${a.id}`)).body.tasks.length, 1);
  assert.equal((await call(`/api/plans/${a.id}/reopen`, {})).body.closed_at, null);
  assert.equal((await names('?status=closed')).length, 0);
  // 삭제 표시 → 목록·상세·할 일 집계에서 빠지고 삭제한 계획에 남는다
  assert.equal((await call(`/api/plans/${a.id}`, undefined, 'DELETE')).status, 200);
  assert.deepEqual(await names(), ['B 계획']);
  assert.deepEqual(await names('?status=deleted'), ['A 계획']);
  assert.equal((await call(`/api/plans/${a.id}`)).status, 404);
  assert.equal((await call(`/api/days/2026-11-03`)).body.tasks.some((x) => x.id === t.id), false);
  assert.equal((await call('/api/plans/' + a.id, undefined, 'DELETE')).status, 404); // 두 번 지울 수 없다
  // 내보내기에는 삭제 표시와 함께 남는다
  const ex = (await call('/api/export')).body;
  assert.ok(ex.plans.find((p) => p.id === a.id).deleted_at && ex.tasks.find((x) => x.id === t.id).deleted_at);
  // 복구 → 계획과 함께 지워진 할 일도 되살아난다. 따로 지운 할 일은 그대로 지워져 있다
  const own = await mkTask({ plan_id: b.id, title: '따로 지움', due_date: '2026-11-03' });
  await call(`/api/tasks/${own.id}`, undefined, 'DELETE');
  await call(`/api/plans/${b.id}`, undefined, 'DELETE');
  await call(`/api/plans/${b.id}/restore`, {});
  assert.equal((await call(`/api/plans/${b.id}`)).body.tasks.length, 0);
  assert.equal((await call(`/api/plans/${a.id}/restore`, {})).status, 200);
  assert.equal((await call(`/api/plans/${a.id}`)).body.tasks.length, 1);
  assert.equal((await call(`/api/plans/${a.id}/restore`, {})).status, 404); // 이미 복구됨
  assert.equal((await call('/api/plans?status=zzz')).status, 400);
});

test('지난 계획이 삭제돼도 개선점을 가져온 계획은 그대로 보인다', async () => {
  const a = (await call('/api/plans', { ...plan, title: '출처 A' })).body;
  await call(`/api/plans/${a.id}/improvement`, { improvement: '일찍 시작하기' }, 'PUT');
  const b = (await call('/api/plans', { ...plan, title: '이어받은 B', from_plan_id: a.id })).body;
  await call(`/api/plans/${a.id}`, undefined, 'DELETE');
  const got = await call(`/api/plans/${b.id}`);
  assert.equal(got.status, 200);
  assert.deepEqual([got.body.carried_from_title, got.body.carried_improvement], ['출처 A', '일찍 시작하기']);
  assert.equal((await call(`/api/plans/${b.id}`, { ...plan, title: '이어받은 B 수정', reason: '확인' }, 'PUT')).status, 200);
  const ex = (await call('/api/export')).body;
  assert.ok(ex.plans.some((p) => p.id === a.id && p.deleted_at)); // 내보내기에는 남지만
  assert.ok(!ex.reviews.some((r) => r.plan_id === a.id)); // 돌아보기 숫자에서는 빠진다
});

test('계획을 동시에 여러 번 삭제해도 복구하면 할 일이 모두 돌아온다', async () => {
  const p = (await call('/api/plans', { ...plan, title: '동시 삭제' })).body;
  const t = await mkTask({ plan_id: p.id, title: '묶인 할 일', due_date: '2026-11-03' });
  const r = await Promise.all([1, 2, 3].map(() => call(`/api/plans/${p.id}`, undefined, 'DELETE')));
  assert.ok(r.some((x) => x.status === 200) && r.every((x) => x.status === 200 || x.status === 404), r.map((x) => x.status).join());
  await call(`/api/plans/${p.id}/restore`, {});
  assert.equal((await call(`/api/plans/${p.id}`)).body.tasks.some((x) => x.id === t.id), true);
});

test('끝난 계획을 삭제했다 복구하면 끝난 상태로 돌아온다', async () => {
  const p = (await call('/api/plans', { ...plan, title: '끝난 뒤 삭제' })).body;
  await call(`/api/plans/${p.id}/close`, {});
  await call(`/api/plans/${p.id}`, undefined, 'DELETE');
  assert.ok((await call(`/api/plans/${p.id}/restore`, {})).body.closed_at);
});
