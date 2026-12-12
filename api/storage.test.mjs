import { test } from 'node:test'
import assert from 'node:assert/strict'
import { database } from './storage.mjs'

test('payment updates and reads are atomic on SQLite', async () => {
  const db = database(':memory:')
  try {
    db.exec('CREATE TABLE orders(id TEXT PRIMARY KEY, status TEXT NOT NULL)')
    const insert = db
      .prepare('INSERT INTO orders VALUES (?,?)')
      .bind('id1', 'pending')
    assert.equal((await insert.run()).meta.changes, 1)
    const read = db.prepare('SELECT * FROM orders WHERE id=?').bind('id1')
    const pay = db
      .prepare(
        "UPDATE orders SET status='paid' WHERE id=? AND status='pending'",
      )
      .bind('id1')
    assert.throws(() => db.batch([pay, insert]), /UNIQUE/)
    assert.equal((await read.first()).status, 'pending')
    const results = await db.batch([pay, read, pay])
    assert.equal(results[0].meta.changes, 1)
    assert.equal(results[1].results[0].status, 'paid')
    assert.equal(results[2].meta.changes, 0)
  } finally {
    db.close()
  }
})
