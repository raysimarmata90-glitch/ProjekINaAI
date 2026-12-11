import type pg from 'pg';
import type { ConversationMessage } from '../rag/prompt.js';

/**
 * Memastikan record sesi ada di tabel conversation_sessions.
 */
export async function ensureSession(pool: pg.Pool, sessionId: string): Promise<void> {
  await pool.query(
    `INSERT INTO conversation_sessions (id)
     VALUES ($1)
     ON CONFLICT (id) DO UPDATE SET updated_at = NOW()`,
    [sessionId]
  );
}

/**
 * Memuat N pesan terakhir untuk sesi tertentu dalam urutan kronologis.
 */
export async function loadSessionHistory(
  pool: pg.Pool,
  sessionId: string,
  limit = 6
): Promise<ConversationMessage[]> {
  const res = await pool.query<{ role: 'user' | 'assistant'; content: string }>(
    `SELECT role, content
     FROM (
       SELECT id, role, content
       FROM conversation_messages
       WHERE session_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) sub
     ORDER BY id ASC`,
    [sessionId, limit]
  );

  return res.rows.map((r) => ({ role: r.role, content: r.content }));
}

/**
 * Menyimpan pasangan pesan user & assistant ke memori percakapan PostgreSQL.
 */
export async function appendSessionTurn(
  pool: pg.Pool,
  sessionId: string,
  userQuery: string,
  assistantAnswer: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO conversation_sessions (id)
       VALUES ($1)
       ON CONFLICT (id) DO UPDATE SET updated_at = NOW()`,
      [sessionId]
    );
    await client.query(
      `INSERT INTO conversation_messages (session_id, role, content, metadata)
       VALUES ($1, 'user', $2, '{}'::jsonb), ($1, 'assistant', $3, $4::jsonb)`,
      [sessionId, userQuery, assistantAnswer, JSON.stringify(metadata)]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
