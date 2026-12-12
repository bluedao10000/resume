import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

function open(file) {
  const db = new DatabaseSync(file)
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000',
  )
  return db
}

export function database(file) {
  const db = open(file)
  function prepare(sql, args = []) {
    function execute() {
      const statement = db.prepare(sql)
      const results = statement.all(...args)
      const meta = db
        .prepare(
          'SELECT changes() AS changes, last_insert_rowid() AS last_row_id',
        )
        .get()
      return { success: true, results, meta }
    }
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => db.prepare(sql).get(...args) ?? null,
      all: execute,
      run: execute,
    }
  }
  return {
    prepare,
    exec: (sql) => db.exec(sql),
    batch(statements) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const results = statements.map((statement) => statement.run())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close(),
  }
}

// One SQLite file per authenticated user/thread/request. The pi storage
// adapter serializes its SQL transactions. Alarms survive process restarts.
export function sessions(dir, Session, env) {
  const active = new Map()
  function load(id) {
    if (active.has(id)) return active.get(id)
    const db = open(join(dir, id + '.sqlite'))
    db.exec(
      'CREATE TABLE IF NOT EXISTS local_kv (key TEXT PRIMARY KEY, value TEXT)',
    )
    const read = (key) =>
      JSON.parse(
        db.prepare('SELECT value FROM local_kv WHERE key=?').get(key)?.value ??
          'null',
      )
    const write = (key, value) =>
      db
        .prepare('INSERT OR REPLACE INTO local_kv VALUES (?,?)')
        .run(key, JSON.stringify(value))
    let timer,
      ready,
      jobs = 0
    function schedule(at) {
      clearTimeout(timer)
      write('alarm', at)
      if (at != null)
        timer = setTimeout(
          async () => {
            try {
              await ready
              await session.alarm()
            } catch {
              console.error('session alarm failed')
              schedule(Date.now() + 60000)
            }
          },
          Math.max(1, Math.min(2147483647, at - Date.now())),
        )
    }
    const storage = {
      sql: {
        exec(sql, ...args) {
          const rows = db
            .prepare(sql)
            .all(
              ...args.map((value) =>
                value instanceof ArrayBuffer ? new Uint8Array(value) : value,
              ),
            )
          return {
            next: () => ({ done: !rows.length, value: rows.shift() }),
            toArray: () => rows,
          }
        },
      },
      async transaction(fn) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const result = await fn()
          db.exec('COMMIT')
          return result
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      get: read,
      put: write,
      setAlarm: schedule,
      deleteAlarm: () => schedule(null),
    }
    const ctx = {
      storage,
      blockConcurrencyWhile(fn) {
        ready = fn()
      },
      waitUntil(promise) {
        jobs++
        promise
          .catch(() => console.error('session task failed'))
          .finally(() => jobs--)
      },
    }
    const session = new Session(ctx, env)
    ready.catch(() => console.error('session initialization failed'))
    const stub = {
      async fetch(request) {
        jobs++
        try {
          await ready
          return await session.fetch(request)
        } finally {
          jobs--
        }
      },
    }
    active.set(id, stub)
    const idle = setInterval(() => {
      if (!jobs && !read('alarm')) {
        active.delete(id)
        clearInterval(idle)
        db.close()
      }
    }, 120000)
    return stub
  }
  for (const file of readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.sqlite$/.test(file)) continue
    const db = open(join(dir, file))
    const alarm = db
      .prepare("SELECT value FROM local_kv WHERE key='alarm'")
      .get()
    db.close()
    if (alarm && JSON.parse(alarm.value)) load(file.slice(0, -7))
  }
  return {
    idFromName: (name) => createHash('sha256').update(name).digest('hex'),
    get: load,
  }
}
