CREATE TABLE IF NOT EXISTS messenger_ai_reminders (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES messenger_profiles(user_id) ON DELETE CASCADE,
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','cancelled','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS messenger_ai_reminders_due_idx ON messenger_ai_reminders (status, due_at);
CREATE INDEX IF NOT EXISTS messenger_ai_reminders_user_idx ON messenger_ai_reminders (user_id, status);

CREATE TABLE IF NOT EXISTS messenger_ai_message_rules (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES messenger_profiles(user_id) ON DELETE CASCADE,
  conversation_id text NOT NULL REFERENCES messenger_conversations(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('ring','reply')),
  reply_text text CHECK (reply_text IS NULL OR length(reply_text) BETWEEN 1 AND 300),
  repeat boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_fired_at timestamptz,
  CHECK ((action = 'reply') = (reply_text IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS messenger_ai_message_rules_conv_idx ON messenger_ai_message_rules (conversation_id);
