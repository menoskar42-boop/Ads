CREATE TABLE IF NOT EXISTS messenger_ai_conversations (
  id text PRIMARY KEY,
  user_id text NOT NULL UNIQUE
    REFERENCES messenger_profiles(user_id) ON DELETE CASCADE,
  response_mode text NOT NULL DEFAULT 'auto'
    CHECK (response_mode IN ('auto', 'text', 'voice')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messenger_ai_messages (
  id text PRIMARY KEY,
  conversation_id text NOT NULL
    REFERENCES messenger_ai_conversations(id) ON DELETE CASCADE,
  role text NOT NULL
    CHECK (role IN ('user', 'assistant')),
  content text NOT NULL
    CHECK (length(content) BETWEEN 1 AND 8000),
  input_type text NOT NULL DEFAULT 'text'
    CHECK (input_type IN ('text', 'voice')),
  response_type text
    CHECK (response_type IS NULL OR response_type IN ('text', 'voice')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messenger_ai_messages_conversation_created_idx
  ON messenger_ai_messages (conversation_id, created_at);
