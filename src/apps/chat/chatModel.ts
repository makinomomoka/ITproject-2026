import { pool } from '../../../db';

export interface ChatMessageRow {
  id: number;
  room_id: string;
  user_name: string;
  comment: string;
  created_at: Date | string;
}

export const DEFAULT_ROOM_ID = 'default';
export const MAX_ROOM_PARTICIPANTS = 5;
export const PARTICIPANT_TTL_SECONDS = 45;

export const chatModel = {
  // メッセージ保存（保存結果を即座に返却）
  async insertMessage(
    roomId: string,
    userName: string,
    comment: string
  ): Promise<ChatMessageRow> {
    const sql = `
      INSERT INTO chat_messages (room_id, user_name, comment)
      VALUES ($1, $2, $3)
      RETURNING id, room_id, user_name, comment, created_at;
    `;
    const result = await pool.query<ChatMessageRow>(sql, [roomId, userName, comment]);
    return result.rows[0];
  },

  // 最新20件を抽出し、表示用に古い順（id ASC）へ並べ替えて取得
  async findLatestMessages(roomId: string, limit = 20): Promise<ChatMessageRow[]> {
    const sql = `
      WITH latest AS (
        SELECT id, room_id, user_name, comment, created_at
        FROM chat_messages
        WHERE room_id = $1
        ORDER BY id DESC
        LIMIT $2
      )
      SELECT id, room_id, user_name, comment, created_at
      FROM latest
      ORDER BY id ASC;
    `;
    const result = await pool.query<ChatMessageRow>(sql, [roomId, limit]);
    return result.rows;
  },

  // 期限切れセッション削除＋現在の有効人数カウント（1クエリ完結）
  async cleanupAndCountActive(roomId: string): Promise<number> {
    const sql = `
      WITH deleted AS (
        DELETE FROM chat_participants
        WHERE room_id = $1
          AND last_seen_at < NOW() - ($2 * INTERVAL '1 second')
      )
      SELECT COUNT(*)::int AS count
      FROM chat_participants
      WHERE room_id = $1
        AND last_seen_at >= NOW() - ($2 * INTERVAL '1 second');
    `;
    const result = await pool.query<{ count: number }>(sql, [
      roomId,
      PARTICIPANT_TTL_SECONDS,
    ]);
    return result.rows[0]?.count ?? 0;
  },

  // 原子的（アトミック）な席確保（最大5名）
  async acquireSeat(
    participantId: string,
    roomId: string,
    instanceId: string
  ): Promise<{ acquired: boolean; roomCount: number }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // ルーム単位のトランザクション排他ロック
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1));', [roomId]);

      // 期限切れセッションを掃除
      await client.query(
        `DELETE FROM chat_participants
         WHERE room_id = $1
           AND last_seen_at < NOW() - ($2 * INTERVAL '1 second');`,
        [roomId, PARTICIPANT_TTL_SECONDS]
      );

      // 既に自身のトークンが存在すれば更新、なければ5名未満の場合のみ挿入
      const upsertSql = `
        INSERT INTO chat_participants (participant_id, room_id, instance_id, last_seen_at)
        SELECT $1, $2, $3, NOW()
        WHERE (
          SELECT COUNT(*)
          FROM chat_participants
          WHERE room_id = $2
            AND participant_id <> $1
        ) < $4
        ON CONFLICT (participant_id)
        DO UPDATE SET last_seen_at = NOW(), instance_id = EXCLUDED.instance_id
        RETURNING participant_id;
      `;
      const insertRes = await client.query(upsertSql, [
        participantId,
        roomId,
        instanceId,
        MAX_ROOM_PARTICIPANTS,
      ]);

      const countRes = await client.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM chat_participants WHERE room_id = $1;',
        [roomId]
      );

      await client.query('COMMIT');
      return {
        acquired: (insertRes.rowCount ?? 0) > 0,
        roomCount: countRes.rows[0]?.count ?? 0,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  // ハートビート更新
  async updateHeartbeat(participantId: string): Promise<boolean> {
    const sql = `
      UPDATE chat_participants
      SET last_seen_at = NOW()
      WHERE participant_id = $1
        AND last_seen_at >= NOW() - ($2 * INTERVAL '1 second');
    `;
    const result = await pool.query(sql, [participantId, PARTICIPANT_TTL_SECONDS]);
    return (result.rowCount ?? 0) > 0;
  },

  // 参加資格検証（API履歴取得用）
  async isParticipantActive(participantId: string, roomId: string): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM chat_participants
      WHERE participant_id = $1
        AND room_id = $2
        AND last_seen_at >= NOW() - ($3 * INTERVAL '1 second')
      LIMIT 1;
    `;
    const result = await pool.query(sql, [
      participantId,
      roomId,
      PARTICIPANT_TTL_SECONDS,
    ]);
    return (result.rowCount ?? 0) > 0;
  },

  // 切断時の席解放
  async releaseSeat(participantId: string): Promise<void> {
    await pool.query('DELETE FROM chat_participants WHERE participant_id = $1;', [
      participantId,
    ]);
  },
};