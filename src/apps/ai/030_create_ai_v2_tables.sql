-- sql/ai/030_create_ai_v2_tables.sql
-- AI質問アプリ V2 用テーブル定義（会話スレッド・往復履歴）

CREATE TABLE IF NOT EXISTS ai_v2_conversations (
    id SERIAL PRIMARY KEY,
    title VARCHAR(100) NOT NULL DEFAULT '新しい会話',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ai_v2_turns (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_v2_conversations(id) ON DELETE CASCADE,
    turn_number INTEGER NOT NULL,
    user_message TEXT NOT NULL,
    ai_response TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (conversation_id, turn_number)
);

CREATE INDEX IF NOT EXISTS idx_ai_v2_turns_conversation_id_id
    ON ai_v2_turns (conversation_id, id DESC);