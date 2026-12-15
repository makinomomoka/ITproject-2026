-- チャットメッセージ保存テーブル
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id TEXT NOT NULL DEFAULT 'default',
  user_name TEXT NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 20),
  comment TEXT NOT NULL CHECK (char_length(comment) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id_id
  ON chat_messages (room_id, id DESC);

-- アクティブ参加者管理テーブル（全台合計5名制御・認可検証用）
CREATE TABLE IF NOT EXISTS chat_participants (
  participant_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL DEFAULT 'default',
  instance_id TEXT NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_participants_room_last_seen
  ON chat_participants (room_id, last_seen_at);