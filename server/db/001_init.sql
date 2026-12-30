-- In "public" by name, so that removing another schema, such as the one of the evaluation, cannot remove it.
CREATE EXTENSION IF NOT EXISTS vector SCHEMA public;

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  format text NOT NULL CHECK (format IN ('markdown', 'text')),
  text text NOT NULL CHECK (text <> ''),
  text_sha256 text NOT NULL UNIQUE,
  version int NOT NULL DEFAULT 1,
  source text, -- Path of a bundled document. NULL if a person added it.
  index_key text NOT NULL, -- Search model revision and splitting rules used for the passages.

  -- Without this, a replacement that forgets the hash would let the same text in twice.
  CONSTRAINT hash_is_of_text CHECK (text_sha256 = encode(sha256(convert_to(text, 'UTF8')), 'hex'))
);

-- Derived from documents: can be deleted and made again at any time.
CREATE TABLE passages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
  position int NOT NULL,
  heading text NOT NULL, -- Empty before the first heading.
  -- JavaScript string indexes, which count an emoji as 2. Never slice with them in SQL.
  start_at int NOT NULL,
  end_at int NOT NULL,
  body text NOT NULL,
  embedding public.vector(384) NOT NULL,
  words tsvector GENERATED ALWAYS AS (to_tsvector('english', heading || ' ' || body)) STORED,

  UNIQUE (document_id, position),
  CONSTRAINT start_before_end CHECK (start_at >= 0 AND start_at < end_at)
);

CREATE INDEX passages_words ON passages USING gin (words);
