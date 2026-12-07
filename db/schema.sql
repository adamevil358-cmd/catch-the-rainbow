-- Safe to run on every start.
CREATE TABLE IF NOT EXISTS rooms (
  id           BIGSERIAL PRIMARY KEY,
  slug         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  capacity     INT  NOT NULL CHECK (capacity >= 2),
  message_seq  BIGINT NOT NULL DEFAULT 0,
  is_closed    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS participants (
  id                BIGSERIAL PRIMARY KEY,
  room_id           BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  token_hash        TEXT NOT NULL,
  pseudonym         TEXT,                 -- NULL while not in the room
  is_active         BOOLEAN NOT NULL DEFAULT FALSE,
  disconnected_at   TIMESTAMPTZ,          -- set during the grace period
  visible_after_seq BIGINT NOT NULL,      -- history starts after this message
  joined_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, token_hash)
);
CREATE UNIQUE INDEX IF NOT EXISTS participants_name_unique
  ON participants (room_id, pseudonym) WHERE pseudonym IS NOT NULL;

CREATE TABLE IF NOT EXISTS messages (
  id             BIGSERIAL PRIMARY KEY,
  room_id        BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  seq            BIGINT NOT NULL,
  participant_id BIGINT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  pseudonym      TEXT NOT NULL,           -- frozen when the message is accepted
  kind           TEXT NOT NULL CHECK (kind IN ('text','image','video')),
  body           TEXT,
  media_key      TEXT,
  media_mime     TEXT,
  client_id      TEXT NOT NULL,           -- stops duplicates when a send is retried
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, seq),
  UNIQUE (participant_id, client_id)
);
CREATE INDEX IF NOT EXISTS messages_created_idx ON messages (created_at);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Random integer from 1 to n, based on the secure UUID generator.
CREATE OR REPLACE FUNCTION secure_rand(n INT) RETURNS INT LANGUAGE sql VOLATILE AS $$
  SELECT 1 + (('x' || substr(gen_random_uuid()::text, 1, 8))::bit(32)::bigint % n)::int
$$;

-- Join (or return to) a room. The room row lock makes capacity and names race-free.
CREATE OR REPLACE FUNCTION join_room(p_room BIGINT, p_token TEXT, p_names TEXT[], p_grace INT)
RETURNS TABLE (participant_id BIGINT, error TEXT) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  r rooms%ROWTYPE;
  me participants%ROWTYPE;
  free_name TEXT;
BEGIN
  SELECT * INTO r FROM rooms WHERE id = p_room FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::BIGINT, 'not_found'; RETURN; END IF;
  IF r.is_closed THEN RETURN QUERY SELECT NULL::BIGINT, 'closed'; RETURN; END IF;

  UPDATE participants SET is_active = FALSE, pseudonym = NULL, disconnected_at = NULL
   WHERE room_id = p_room AND is_active AND token_hash <> p_token
     AND disconnected_at <= clock_timestamp() - make_interval(secs => p_grace);

  SELECT * INTO me FROM participants WHERE room_id = p_room AND token_hash = p_token;
  IF me.id IS NOT NULL AND me.is_active THEN
    UPDATE participants SET disconnected_at = NULL WHERE id = me.id;
    RETURN QUERY SELECT me.id, NULL::TEXT; RETURN;
  END IF;

  IF (SELECT count(*) FROM participants WHERE room_id = p_room AND is_active) >= r.capacity THEN
    RETURN QUERY SELECT NULL::BIGINT, 'full'; RETURN;
  END IF;

  SELECT n INTO free_name FROM unnest(p_names) AS n
   WHERE n NOT IN (SELECT pseudonym FROM participants WHERE room_id = p_room AND pseudonym IS NOT NULL)
   ORDER BY gen_random_uuid() LIMIT 1;
  IF free_name IS NULL THEN RETURN QUERY SELECT NULL::BIGINT, 'full'; RETURN; END IF;

  IF me.id IS NULL THEN
    INSERT INTO participants (room_id, token_hash, pseudonym, is_active, visible_after_seq)
    VALUES (p_room, p_token, free_name, TRUE, r.message_seq) RETURNING * INTO me;
  ELSE
    UPDATE participants SET pseudonym = free_name, is_active = TRUE, disconnected_at = NULL
     WHERE id = me.id;
  END IF;
  RETURN QUERY SELECT me.id, NULL::TEXT;
END $$;

-- Accept one message and rotate identities, all in one transaction.
CREATE OR REPLACE FUNCTION accept_message(
  p_room BIGINT, p_participant BIGINT, p_kind TEXT, p_body TEXT,
  p_media_key TEXT, p_media_mime TEXT, p_client_id TEXT)
RETURNS TABLE (message_id BIGINT, duplicate BOOLEAN, error TEXT) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  r rooms%ROWTYPE;
  me participants%ROWTYPE;
  existing BIGINT;
  new_id BIGINT;
  ids BIGINT[];
  names TEXT[];
  n INT; i INT; j INT;
  tmp TEXT;
BEGIN
  SELECT * INTO r FROM rooms WHERE id = p_room FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::BIGINT, FALSE, 'not_found'; RETURN; END IF;
  IF r.is_closed THEN RETURN QUERY SELECT NULL::BIGINT, FALSE, 'closed'; RETURN; END IF;

  SELECT * INTO me FROM participants WHERE id = p_participant AND room_id = p_room AND is_active;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::BIGINT, FALSE, 'not_joined'; RETURN; END IF;

  SELECT id INTO existing FROM messages WHERE participant_id = me.id AND client_id = p_client_id;
  IF existing IS NOT NULL THEN RETURN QUERY SELECT existing, TRUE, NULL::TEXT; RETURN; END IF;

  UPDATE rooms SET message_seq = message_seq + 1 WHERE id = p_room;
  INSERT INTO messages (room_id, seq, participant_id, pseudonym, kind, body, media_key, media_mime, client_id)
  VALUES (p_room, r.message_seq + 1, me.id, me.pseudonym, p_kind, p_body, p_media_key, p_media_mime, p_client_id)
  RETURNING id INTO new_id;

  SELECT array_agg(id ORDER BY id), array_agg(pseudonym ORDER BY id) INTO ids, names
    FROM participants WHERE room_id = p_room AND is_active;
  n := coalesce(array_length(ids, 1), 0);

  IF n >= 2 THEN
    -- Sattolo shuffle: one big cycle, so nobody keeps the same name.
    FOR i IN REVERSE n..2 LOOP
      j := secure_rand(i - 1);
      tmp := names[i]; names[i] := names[j]; names[j] := tmp;
    END LOOP;
    UPDATE participants SET pseudonym = NULL WHERE id = ANY(ids);
    FOR i IN 1..n LOOP
      UPDATE participants SET pseudonym = names[i] WHERE id = ids[i];
    END LOOP;
  END IF;

  RETURN QUERY SELECT new_id, FALSE, NULL::TEXT;
END $$;

-- Accept a message and return everything needed to deliver it, in one round trip to the database.
CREATE OR REPLACE FUNCTION send_message(
  p_room BIGINT, p_participant BIGINT, p_kind TEXT, p_body TEXT,
  p_media_key TEXT, p_media_mime TEXT, p_client_id TEXT)
RETURNS TABLE (duplicate BOOLEAN, error TEXT, message JSONB, members JSONB) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  res RECORD;
BEGIN
  SELECT * INTO res FROM accept_message(p_room, p_participant, p_kind, p_body, p_media_key, p_media_mime, p_client_id);
  IF res.error IS NOT NULL OR res.duplicate THEN
    RETURN QUERY SELECT res.duplicate, res.error, NULL::JSONB, NULL::JSONB; RETURN;
  END IF;
  RETURN QUERY SELECT FALSE, NULL::TEXT,
    (SELECT jsonb_build_object('id', m.id::TEXT, 'seq', m.seq, 'participant_id', m.participant_id::TEXT,
              'pseudonym', m.pseudonym, 'kind', m.kind, 'body', m.body, 'media_key', m.media_key,
              'created_at', m.created_at)
       FROM messages m WHERE m.id = res.message_id),
    (SELECT jsonb_agg(jsonb_build_object('id', p.id::TEXT, 'pseudonym', p.pseudonym))
       FROM participants p WHERE p.room_id = p_room AND p.is_active);
END $$;
