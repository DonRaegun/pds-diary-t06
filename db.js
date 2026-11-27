// DB 구조. 날짜(YYYY-MM-DD)는 한국 시간(Asia/Seoul) 기준 달력 날짜, 시각(*_at)은 UTC ISO 문자열.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(file = process.env.DB_FILE || './data/pds.db') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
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
      weather TEXT NOT NULL DEFAULT '',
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
  return db;
}
