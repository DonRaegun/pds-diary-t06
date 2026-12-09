// DB 구조. 날짜(YYYY-MM-DD)는 한국 시간(Asia/Seoul) 기준 달력 날짜, 시각(*_at)은 UTC ISO 문자열.
// 저장소: Turso(libSQL). TURSO_DATABASE_URL이 없으면 로컬 파일(file:./data/pds.db)을 쓴다.
import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export async function openDb(url = process.env.TURSO_DATABASE_URL || 'file:./data/pds.db', authToken = process.env.TURSO_AUTH_TOKEN) {
  if (url.startsWith('file:')) mkdirSync(dirname(url.slice(5)), { recursive: true });
  const client = createClient({ url, authToken });
  await client.executeMultiple(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS plan_revisions (
      id INTEGER PRIMARY KEY,
      plan_id INTEGER NOT NULL REFERENCES plans(id),
      before_json TEXT,            -- NULL이면 처음 만든 계획
      after_json TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      changed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      plan_id INTEGER REFERENCES plans(id),   -- NULL이면 계획에 묶이지 않은 그날의 할 일
      title TEXT NOT NULL,
      due_date TEXT NOT NULL,
      estimate_min INTEGER NOT NULL CHECK (estimate_min >= 0),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS work_logs (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      work_date TEXT NOT NULL,
      minutes INTEGER NOT NULL CHECK (minutes > 0),
      note TEXT NOT NULL DEFAULT '',
      blocked_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS completions (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL UNIQUE REFERENCES tasks(id),  -- 할 일 하나에 완료는 한 번
      request_key TEXT NOT NULL UNIQUE,
      done_date TEXT NOT NULL,
      completed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS diary_entries (
      id INTEGER PRIMARY KEY,
      entry_date TEXT NOT NULL UNIQUE,  -- 하루에 일기 한 장
      mood TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      went_well TEXT NOT NULL DEFAULT '',
      to_change TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS logs_date ON work_logs(work_date);
  `);
  // 이미 만들어진 DB(배포된 Turso 등)에는 새 항목을 덧붙인다. 새 DB는 위 CREATE 뒤에 같은 길로 채운다.
  const has = async (t, c) => (await client.execute(`PRAGMA table_info(${t})`)).rows.some((r) => r[1] === c);
  const add = async (t, c, def) => { if (!(await has(t, c))) await client.execute(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
  await add('plans', 'priority', 'INTEGER NOT NULL DEFAULT 2 CHECK (priority IN (1,2,3))');
  await add('plans', 'success_criteria', "TEXT NOT NULL DEFAULT ''");
  await add('plans', 'estimate_min', 'INTEGER NOT NULL DEFAULT 0 CHECK (estimate_min >= 0)');
  await add('plans', 'improvement', "TEXT NOT NULL DEFAULT ''");              // 이 계획 회고에서 정한 개선점 한 줄
  await add('plans', 'carried_improvement', "TEXT NOT NULL DEFAULT ''");      // 지난 계획 회고에서 가져온 개선점
  await add('plans', 'carried_from_plan_id', 'INTEGER REFERENCES plans(id)');
  await add('plans', 'closed_at', 'TEXT');   // 끝낸(보관한) 계획. 다시 열면 NULL
  await add('plans', 'deleted_at', 'TEXT');  // 삭제 표시. 할 일도 같은 시각으로 함께 표시한다
  await add('tasks', 'priority', 'INTEGER NOT NULL DEFAULT 2 CHECK (priority IN (1,2,3))');
  await add('tasks', 'updated_at', 'TEXT');
  await add('tasks', 'deleted_at', 'TEXT');                                    // 지우면 값을 넣는다(집계에서만 빠짐)
  await add('work_logs', 'started_at', 'TEXT');                                // UTC ISO
  await add('work_logs', 'ended_at', 'TEXT');
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS task_tags (
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      tag TEXT NOT NULL,
      PRIMARY KEY (task_id, tag)
    ) WITHOUT ROWID;   -- 넣어도 last_insert_rowid()가 바뀌지 않아 할 일 + 태그를 한 번에 저장할 수 있다
    CREATE INDEX IF NOT EXISTS tags_tag ON task_tags(tag);
  `);
  // 결과 행을 평범한 객체로 (JSON 내보내기·스프레드에 그대로 쓰도록)
  const rows = (r) => r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
  const exec = (sql, args) => client.execute({ sql, args });
  return {
    q: (sql) => ({
      all: async (...args) => rows(await exec(sql, args)),
      get: async (...args) => rows(await exec(sql, args))[0],
      run: async (...args) => { const r = await exec(sql, args); return { changes: r.rowsAffected, lastInsertRowid: Number(r.lastInsertRowid) }; },
    }),
    // 여러 문장을 한 트랜잭션으로: [[sql, ...args], ...]
    batch: (stmts) => client.batch(stmts.map(([sql, ...args]) => ({ sql, args })), 'write'),
    close: () => client.close(),
  };
}
