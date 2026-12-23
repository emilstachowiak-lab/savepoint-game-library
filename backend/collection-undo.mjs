import { sessionGuard } from './auth.mjs';
import { check, fail, failedCheck, now, randomId, sql } from './http.mjs';

const undoSeconds = 30;
const columns = ['id', 'title', 'platform', 'edition', 'cover_url', 'status', 'created_at'];
const values = game => columns.map(column => game[column]);
const stale = () => fail(409, 'collection_undo_stale');

// Reserve the restored revisions in the receipt so a retry can distinguish
// a successful undo from a later edit to either game.
export function makeUndo(db, session, { removed, survivor = null, expectedRevision = null }) {
  const undo = { token: randomId(24), expiresAt: now() + undoSeconds };
  const statement = sql(db, `INSERT INTO collection_undo(token, owner, expires, removed_id, removed_revision,
      removed, survivor, expected_revision, restored_revision, survivor_restored_revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  undo.token, session.token, undo.expiresAt, removed.id, removed.revision,
  JSON.stringify(removed), survivor ? JSON.stringify(survivor) : null, expectedRevision,
  randomId(32), survivor ? randomId(32) : null);
  return { undo, statement };
}

export async function previousDeleteUndo(db, session, id, revision) {
  const receipt = await sql(db, `SELECT token, expires FROM collection_undo WHERE owner = ?
    AND removed_id = ? AND removed_revision = ? AND survivor IS NULL AND expires > ? AND applied = 0
    ORDER BY expires DESC LIMIT 1`, session.token, id, revision, now()).first();
  return receipt ? { token: receipt.token, expiresAt: receipt.expires } : undefined;
}

const exactGame = (db, id) => sql(db, 'SELECT * FROM games WHERE id = ? COLLATE BINARY', id);

async function replayUndo(db, session, receipt, removed, survivor) {
  const [, ...results] = await db.batch([sessionGuard(db, session), exactGame(db, removed.id),
    ...(survivor ? [exactGame(db, survivor.id)] : [])]);
  const restored = results.map(result => result.results[0]);
  if (restored[0]?.revision !== receipt.restored_revision
      || (survivor && restored[1]?.revision !== receipt.survivor_restored_revision)) stale();
  return restored;
}

export async function undoMutation(db, session, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) fail(422, 'collection_undo_invalid');
  const receipt = await sql(db, 'SELECT * FROM collection_undo WHERE token = ? AND owner = ? AND expires > ?',
    token, session.token, now()).first();
  if (!receipt) stale();
  const removed = JSON.parse(receipt.removed);
  const survivor = receipt.survivor ? JSON.parse(receipt.survivor) : null;
  if (receipt.applied) return replayUndo(db, session, receipt, removed, survivor);

  const commands = [
    sessionGuard(db, session),
    check(db, `EXISTS(SELECT 1 FROM collection_undo WHERE token = ? AND owner = ? AND expires > unixepoch() AND applied = 0)
      AND NOT EXISTS(SELECT 1 FROM games WHERE id = ?)`, token, session.token, removed.id),
  ];
  if (survivor) {
    commands.push(check(db, 'EXISTS(SELECT 1 FROM games WHERE id = ? COLLATE BINARY AND revision = ?)',
      survivor.id, receipt.expected_revision));
    commands.push(sql(db, `UPDATE games SET ${columns.slice(1).map(column => column + ' = ?').join(', ')}, revision = ?
      WHERE id = ? COLLATE BINARY`, ...values(survivor).slice(1), receipt.survivor_restored_revision, survivor.id));
  }
  commands.push(sql(db, `INSERT INTO games(${columns.join(', ')}, revision) VALUES (?,?,?,?,?,?,?,?)`,
    ...values(removed), receipt.restored_revision));
  commands.push(sql(db, 'UPDATE collection_undo SET applied = 1 WHERE token = ?', token));
  const reads = [exactGame(db, removed.id), ...(survivor ? [exactGame(db, survivor.id)] : [])];
  try {
    const result = await db.batch([...commands, ...reads]);
    return result.slice(-reads.length).map(item => item.results[0]);
  } catch (error) {
    if (!failedCheck(error)) throw error;
    // A concurrent retry may have committed between the receipt read and batch.
    const replay = await sql(db, 'SELECT applied FROM collection_undo WHERE token = ? AND owner = ? AND expires > ?',
      token, session.token, now()).first();
    if (replay?.applied) return replayUndo(db, session, receipt, removed, survivor);
    await sessionGuard(db, session).run();
    return stale();
  }
}
