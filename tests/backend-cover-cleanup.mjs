import assert from 'node:assert/strict';
import { test } from 'node:test';
import cleanup from '../backend/cleanup.mjs';
import { backupCover, coverKey } from '../backend/covers.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

const original = 'https://images.example.org/Game.png?v=A';
const other = 'https://images.example.org/Game.png?v=a';
const newCover = 'https://images.example.org/new.png';

function fixture(context) {
  const { db, sqlite } = d1Fixture();
  context.after(() => sqlite.close());
  const entries = new Set();
  const deletes = [];
  const bucket = {
    async delete(keys) {
      deletes.push(keys);
      for (const key of keys) entries.delete(key);
    },
  };
  const insert = (id, url) => sqlite.prepare(`INSERT INTO games (id,title,platform,edition,cover_url,status,created_at)
    VALUES (?,?,'PC','Cyfrowe',?,'Do ogrania',0)`).run(id, id, url);
  const remove = id => sqlite.prepare('DELETE FROM games WHERE id = ?').run(id);
  const update = (id, url) => sqlite.prepare('UPDATE games SET cover_url = ? WHERE id = ?').run(url, id);
  const queue = () => sqlite.prepare('SELECT * FROM cover_gc ORDER BY cover_url').all();
  const due = () => sqlite.exec('UPDATE cover_gc SET delete_after = 0');
  const tick = () => cleanup.scheduled({}, { DB: db, COVERS: bucket });
  return { db, sqlite, entries, deletes, bucket, insert, remove, update, queue, due, tick };
}

test('only the last exact reference queues a cover, and reusing it cancels the grace period', async context => {
  const state = fixture(context);
  state.insert('shared-one', original);
  state.insert('shared-two', original);
  state.insert('different-url', other);
  state.remove('shared-one');
  state.update('shared-two', original);
  assert.equal(state.queue().length, 0);

  state.update('shared-two', newCover);
  const [removed] = state.queue();
  const time = Math.floor(Date.now() / 1000);
  assert.equal(removed.cover_url, original);
  assert(removed.delete_after >= time + 86400 - 1);
  await state.tick();
  assert.equal(state.deletes.length, 0);

  state.due();
  state.update('different-url', original);
  assert.deepEqual(state.queue().map(row => row.cover_url), [other]);
  state.insert('restored', other);
  assert.equal(state.queue().length, 0);
  state.remove('restored');
  assert(state.queue()[0].delete_after >= time + 86400 - 1);
});

test('GC rechecks live references and fences writes while deleting only an exact key', async context => {
  const state = fixture(context);
  const originalKey = await coverKey(original);
  const otherKey = await coverKey(other);
  for (const key of [originalKey, otherKey, 'covers/not-managed.img']) state.entries.add(key);
  state.insert('expired', original);
  state.insert('active', other);
  state.remove('expired');
  // Keep a stale queue row to exercise the cleanup-side defense separately.
  state.sqlite.prepare('INSERT INTO cover_gc (cover_url, delete_after) VALUES (?, 0)').run(other);
  state.sqlite.exec('INSERT INTO cover_usage (id, bytes, checked_at) VALUES (1, 200, 1)');
  state.due();

  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const erase = state.bucket.delete;
  let deleting = false;
  state.bucket.delete = async keys => {
    assert.equal(deleting, false, 'Overlapping invocations must use disjoint claims');
    deleting = true;
    entered.resolve(keys);
    await resume.promise;
    await erase(keys);
  };
  const pending = state.tick();
  try {
    assert.deepEqual(await Promise.race([entered.promise, pending]), [originalKey]);
    assert.throws(() => state.insert('reused', original), /savepoint_cover_gc_in_progress/);
    assert.throws(() => state.update('active', original), /savepoint_cover_gc_in_progress/);
    state.insert('unrelated', newCover);
    await state.tick();
    assert.equal(state.deletes.length, 0, 'A second invocation cannot delete the first claim again');
  } finally {
    resume.resolve();
    await pending;
  }
  assert.deepEqual([...state.entries], [otherKey, 'covers/not-managed.img']);
  assert.equal(state.sqlite.prepare('SELECT checked_at FROM cover_usage').get().checked_at, 0);
  state.insert('reused', original);
  assert.deepEqual(state.queue().map(row => row.cover_url), [other]);
});

test('a live backup lease postpones GC and an ambiguous R2 failure retries after claim expiry', async context => {
  const state = fixture(context);
  const key = await coverKey(original);
  state.entries.add(key);
  state.insert('removed', original);
  state.remove('removed');
  state.due();
  state.sqlite.exec("INSERT INTO cover_claims VALUES ('active', 'in-progress', unixepoch() + 60)");
  await state.tick();
  assert.deepEqual(state.deletes, []);
  assert.equal(state.queue()[0].claim, null);
  state.sqlite.exec("DELETE FROM cover_claims WHERE key = 'active'");

  const erase = state.bucket.delete;
  state.bucket.delete = async keys => {
    await erase(keys);
    throw new Error('Uncertain storage response');
  };
  await assert.rejects(state.tick(), /Uncertain storage response/);
  assert.equal(state.entries.has(key), false);
  assert.throws(() => state.insert('reused', original), /savepoint_cover_gc_in_progress/);
  state.bucket.delete = erase;
  await state.tick();
  assert.deepEqual(state.deletes, [[key]]);

  state.sqlite.exec('UPDATE cover_gc SET claim_until = 0');
  await state.tick();
  assert.deepEqual(state.deletes, [[key], [key]]);
  assert.equal(state.queue().length, 0);
});

test('cleanup batches only a bounded number and a stale backup cannot recreate a removed cover', async context => {
  const state = fixture(context);
  for (let i = 0; i < 25; i++) state.insert('cover-' + i, `https://images.example.org/${i}.png`);
  state.sqlite.exec('DELETE FROM games');
  state.due();
  await state.tick();
  await state.tick();
  assert.deepEqual(state.deletes.map(keys => keys.length), [20, 5]);
  assert.equal(new Set(state.deletes.flat()).size, 25);

  state.insert('stale-backup', original);
  const result = await backupCover(state.db, {
    async head() { state.remove('stale-backup'); return null; },
    async get() { assert.fail('A source without a reference cannot be backed up'); },
  }, 'stale-backup', 'savepoint.pages.dev', 'images.example.org');
  assert.deepEqual(result, { backup: { status: 'busy' } });
});
