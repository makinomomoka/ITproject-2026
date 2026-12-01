import { pool } from '../../../../db';

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface Turn {
  id: number;
  conversation_id: number;
  turn_number: number;
  user_message: string;
  ai_response: string;
  created_at: string;
}

// 会話一覧を最終更新日時降順で取得
export const findAllConversations = async (): Promise<Conversation[]> => {
  const result = await pool.query<Conversation>(
    `SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     ORDER BY updated_at DESC, id DESC`
  );
  return result.rows;
};

// 新規会話スレッドの作成
export const createConversation = async (title?: string): Promise<Conversation> => {
  const cleanTitle = title && title.trim().length > 0
    ? title.trim().slice(0, 100)
    : '新しい会話';

  const result = await pool.query<Conversation>(
    `INSERT INTO ai_v2_conversations (title)
     VALUES ($1)
     RETURNING id, title, created_at, updated_at`,
    [cleanTitle]
  );
  return result.rows[0];
};

// 指定IDの会話を1件取得
export const findConversationById = async (id: number): Promise<Conversation | null> => {
  const result = await pool.query<Conversation>(
    `SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     WHERE id = $1`,
    [id]
  );
  return result.rows[0] || null;
};

// 画面表示用：直近20往復を取得（古い順＝時系列昇順で返却）
export const findRecentTurnsForDisplay = async (
  conversationId: number,
  limit: number = 20
): Promise<Turn[]> => {
  const result = await pool.query<Turn>(
    `SELECT * FROM (
       SELECT id, conversation_id, turn_number, user_message, ai_response, created_at
       FROM ai_v2_turns
       WHERE conversation_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) sub
     ORDER BY id ASC`,
    [conversationId, limit]
  );
  return result.rows;
};

// Gemini送信用の過去履歴：直近4往復を取得（時系列昇順で返却）
export const findRecentTurnsForContext = async (
  conversationId: number,
  limit: number = 4
): Promise<Turn[]> => {
  const result = await pool.query<Turn>(
    `SELECT * FROM (
       SELECT id, conversation_id, turn_number, user_message, ai_response, created_at
       FROM ai_v2_turns
       WHERE conversation_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) sub
     ORDER BY id ASC`,
    [conversationId, limit]
  );
  return result.rows;
};

// 1往復を保存し、親会話のupdated_at（および初回ターン時はtitle）を更新
export const saveTurnAndTouchConversation = async (
  conversationId: number,
  userMessage: string,
  aiResponse: string
): Promise<Turn> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 次のturn_numberを採番
    const numResult = await client.query<{ next_num: number }>(
      `SELECT COALESCE(MAX(turn_number), 0) + 1 AS next_num
       FROM ai_v2_turns
       WHERE conversation_id = $1`,
      [conversationId]
    );
    const nextTurnNumber = Number(numResult.rows[0].next_num);

    // 1往復をINSERT
    const turnResult = await client.query<Turn>(
      `INSERT INTO ai_v2_turns (conversation_id, turn_number, user_message, ai_response)
       VALUES ($1, $2, $3, $4)
       RETURNING id, conversation_id, turn_number, user_message, ai_response, created_at`,
      [conversationId, nextTurnNumber, userMessage, aiResponse]
    );

    // 初回ターンかつタイトルが「新しい会話」なら、質問の先頭30文字をタイトルに設定
    if (nextTurnNumber === 1) {
      const autoTitle = userMessage.trim().replace(/\s+/g, ' ').slice(0, 30);
      await client.query(
        `UPDATE ai_v2_conversations
         SET title = CASE WHEN title = '新しい会話' THEN $1 ELSE title END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [autoTitle || '新しい会話', conversationId]
      );
    } else {
      await client.query(
        `UPDATE ai_v2_conversations
         SET updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [conversationId]
      );
    }

    await client.query('COMMIT');
    return turnResult.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};