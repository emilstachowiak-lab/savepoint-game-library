import { coverKey } from './cover-key.mjs';
import { now, randomId, rows, sql } from './http.mjs';

const coversPerRun = 20;
// Cloudflare limits a scheduled invocation to 15 minutes of wall time.
// Reserve twice that time so a crashed or ambiguous R2 deletion cannot
// overlap a later game write after the claim expires.
const cronMaxSeconds = 15 * 60;
const coverClaimSeconds = 2 * cronMaxSeconds;
const noCoverReferences = `NOT EXISTS (
  SELECT 1 FROM games WHERE cover_url = cover_gc.cover_url AND cover_url <> ''
)`;

async function collectOrphanedCovers(db, bucket) {
  const claim = randomId();
  const candidates = await rows(sql(db, `UPDATE cover_gc
    SET claim = ?, claim_until = unixepoch() + ?
    WHERE cover_url IN (
      SELECT cover_url FROM cover_gc
      WHERE delete_after <= unixepoch() AND claim_until <= unixepoch() AND ${noCoverReferences}
      ORDER BY delete_after, cover_url LIMIT ?
    ) AND NOT EXISTS (SELECT 1 FROM cover_claims WHERE key = 'active' AND expires > unixepoch())
    RETURNING cover_url`, claim, coverClaimSeconds, coversPerRun));
  if (!candidates.length) return;
  const keys = await Promise.all(candidates.map(({ cover_url: url }) => coverKey(url)));
  const safe = await sql(db, `SELECT count(*) AS count FROM cover_gc
    WHERE claim = ? AND claim_until > unixepoch() + ? AND ${noCoverReferences}`, claim, cronMaxSeconds).first();
  if (safe?.count !== keys.length) return;

  // Keep the claim if R2 throws. The next eligible run retries after expiry,
  // even when we could not tell whether the previous delete completed.
  await bucket.delete(keys);
  await db.batch([
    sql(db, 'DELETE FROM cover_gc WHERE claim = ?', claim),
    db.prepare('UPDATE cover_usage SET checked_at = 0 WHERE id = 1'),
  ]);
}

export default {
  async scheduled(_controller, env) {
    const time = now();
    await env.DB.batch([
      sql(env.DB, 'DELETE FROM uploads WHERE expires <= ?', time),
      sql(env.DB, 'DELETE FROM sessions WHERE activity_at <= ? OR authenticated_at <= ?', time - 1800, time - 28800),
      sql(env.DB, 'DELETE FROM rate_limits WHERE started_at < ?', time - 86400),
      sql(env.DB, 'DELETE FROM cover_claims WHERE expires <= ?', time),
      sql(env.DB, 'DELETE FROM collection_undo WHERE expires <= ?', time),
    ]);
    if (!env.COVERS) throw new Error('Savepoint cleanup requires the COVERS binding.');
    await collectOrphanedCovers(env.DB, env.COVERS);
  },
};
