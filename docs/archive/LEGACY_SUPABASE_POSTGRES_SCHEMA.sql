-- ============================================================================
-- ARCHIVED LEGACY DRAFT — INACTIVE / DO NOT APPLY IN PRODUCTION
-- Superseded by backend/migrations/001_initial_mysql_schema.sql (MySQL 8.0+).
-- Supabase is now used strictly for user identity (Supabase Auth), not Postgres app tables.
-- ============================================================================

-- BriefReady Initial Persistent Production Schema (Supabase PostgreSQL)
-- Apply via Supabase SQL Editor or `supabase db push` / `psql`.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. PROFILES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_delete_own" ON public.profiles;
CREATE POLICY "profiles_delete_own"
    ON public.profiles FOR DELETE
    TO authenticated
    USING (auth.uid() = id);

-- ============================================================================
-- 2. CHAT CONVERSATIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL DEFAULT 'New Chat',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
    ON public.chat_conversations(user_id, updated_at DESC);

ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat_conversations_select_own" ON public.chat_conversations;
CREATE POLICY "chat_conversations_select_own"
    ON public.chat_conversations FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "chat_conversations_insert_own" ON public.chat_conversations;
CREATE POLICY "chat_conversations_insert_own"
    ON public.chat_conversations FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "chat_conversations_update_own" ON public.chat_conversations;
CREATE POLICY "chat_conversations_update_own"
    ON public.chat_conversations FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "chat_conversations_delete_own" ON public.chat_conversations;
CREATE POLICY "chat_conversations_delete_own"
    ON public.chat_conversations FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 3. CHAT MESSAGES (Enforces both user_id AND parent conversation ownership)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created
    ON public.chat_messages(conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id
    ON public.chat_messages(user_id);

ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat_messages_select_own" ON public.chat_messages;
CREATE POLICY "chat_messages_select_own"
    ON public.chat_messages FOR SELECT
    TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.chat_conversations c
            WHERE c.id = conversation_id
              AND c.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "chat_messages_insert_own" ON public.chat_messages;
CREATE POLICY "chat_messages_insert_own"
    ON public.chat_messages FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.chat_conversations c
            WHERE c.id = conversation_id
              AND c.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "chat_messages_update_own" ON public.chat_messages;
CREATE POLICY "chat_messages_update_own"
    ON public.chat_messages FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.chat_conversations c
            WHERE c.id = conversation_id
              AND c.user_id = auth.uid()
        )
    )
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.chat_conversations c
            WHERE c.id = conversation_id
              AND c.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "chat_messages_delete_own" ON public.chat_messages;
CREATE POLICY "chat_messages_delete_own"
    ON public.chat_messages FOR DELETE
    TO authenticated
    USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.chat_conversations c
            WHERE c.id = conversation_id
              AND c.user_id = auth.uid()
        )
    );

-- ============================================================================
-- 4. BRIEF ANALYSES (Canonical Analysis History)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.brief_analyses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id uuid NULL REFERENCES public.chat_conversations(id) ON DELETE SET NULL,
    project_title text NOT NULL,
    conversation_preview text NOT NULL DEFAULT '',
    attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb,
    result_json jsonb NOT NULL,
    provider_used text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_brief_analyses_user_created
    ON public.brief_analyses(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_brief_analyses_conversation
    ON public.brief_analyses(conversation_id);

ALTER TABLE public.brief_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "brief_analyses_select_own" ON public.brief_analyses;
CREATE POLICY "brief_analyses_select_own"
    ON public.brief_analyses FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "brief_analyses_insert_own" ON public.brief_analyses;
CREATE POLICY "brief_analyses_insert_own"
    ON public.brief_analyses FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = user_id
        AND (
            conversation_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.chat_conversations c
                WHERE c.id = conversation_id
                  AND c.user_id = auth.uid()
            )
        )
    );

DROP POLICY IF EXISTS "brief_analyses_update_own" ON public.brief_analyses;
CREATE POLICY "brief_analyses_update_own"
    ON public.brief_analyses FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "brief_analyses_delete_own" ON public.brief_analyses;
CREATE POLICY "brief_analyses_delete_own"
    ON public.brief_analyses FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 5. OTP CHALLENGES (Server-only; never readable by anon/authenticated)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.otp_challenges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    email text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('registration', 'login')),
    otp_salt text NOT NULL,
    otp_hash text NOT NULL,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
    expires_at timestamptz NOT NULL,
    last_sent_at timestamptz NOT NULL DEFAULT now(),
    sealed_session text NOT NULL DEFAULT '',
    invalidated boolean NOT NULL DEFAULT false,
    consumed_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_email_purpose_created
    ON public.otp_challenges(email, purpose, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_user_id
    ON public.otp_challenges(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_otp_active_email_purpose
    ON public.otp_challenges(email, purpose)
    WHERE consumed_at IS NULL AND invalidated = false;

ALTER TABLE public.otp_challenges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.otp_challenges FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 6. ANALYSIS IDEMPOTENCY (Persistent Duplicate-Submission Guard)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.analysis_idempotency (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    idempotency_key text NOT NULL,
    request_fingerprint text NOT NULL,
    status text NOT NULL CHECK (status IN ('in_progress', 'completed')),
    response_json jsonb NULL,
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_idempotency_user_key
    ON public.analysis_idempotency(user_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_analysis_idempotency_expires
    ON public.analysis_idempotency(expires_at);

ALTER TABLE public.analysis_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "analysis_idempotency_select_own" ON public.analysis_idempotency;
CREATE POLICY "analysis_idempotency_select_own"
    ON public.analysis_idempotency FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "analysis_idempotency_insert_own" ON public.analysis_idempotency;
CREATE POLICY "analysis_idempotency_insert_own"
    ON public.analysis_idempotency FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "analysis_idempotency_update_own" ON public.analysis_idempotency;
CREATE POLICY "analysis_idempotency_update_own"
    ON public.analysis_idempotency FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "analysis_idempotency_delete_own" ON public.analysis_idempotency;
CREATE POLICY "analysis_idempotency_delete_own"
    ON public.analysis_idempotency FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

-- ============================================================================
-- 7. ATOMIC OTP FUNCTIONS (Race-Condition Safe, service_role only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_otp_challenge_atomic(
    p_user_id uuid,
    p_email text,
    p_purpose text,
    p_otp_salt text,
    p_otp_hash text,
    p_max_attempts integer DEFAULT 5,
    p_expiry_ms integer DEFAULT 300000,
    p_hourly_limit integer DEFAULT 10,
    p_sealed_session text DEFAULT ''
)
RETURNS TABLE (
    id uuid,
    expires_at timestamptz,
    last_sent_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email text := lower(trim(p_email));
    v_now timestamptz := now();
    v_hourly_count integer;
    v_expires_at timestamptz := v_now + make_interval(secs => GREATEST(1, p_expiry_ms / 1000.0));
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(v_email || ':' || p_purpose));

    SELECT COUNT(*)
    INTO v_hourly_count
    FROM public.otp_challenges c
    WHERE lower(c.email) = v_email
      AND c.purpose = p_purpose
      AND c.created_at >= (v_now - interval '1 hour');

    IF v_hourly_count >= p_hourly_limit THEN
        RAISE EXCEPTION 'HOURLY_LIMIT_EXCEEDED';
    END IF;

    UPDATE public.otp_challenges c
    SET invalidated = true
    WHERE lower(c.email) = v_email
      AND c.purpose = p_purpose
      AND c.consumed_at IS NULL
      AND c.invalidated = false;

    RETURN QUERY
    INSERT INTO public.otp_challenges (
        user_id, email, purpose, otp_salt, otp_hash,
        attempts, max_attempts, expires_at, last_sent_at,
        sealed_session, invalidated, consumed_at, created_at
    )
    VALUES (
        p_user_id, v_email, p_purpose, p_otp_salt, p_otp_hash,
        0, p_max_attempts, v_expires_at, v_now,
        COALESCE(p_sealed_session, ''), false, NULL, v_now
    )
    RETURNING otp_challenges.id, otp_challenges.expires_at, otp_challenges.last_sent_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.resend_otp_challenge_atomic(
    p_challenge_id uuid,
    p_email text,
    p_purpose text,
    p_otp_salt text,
    p_otp_hash text,
    p_max_attempts integer DEFAULT 5,
    p_expiry_ms integer DEFAULT 300000,
    p_cooldown_ms integer DEFAULT 60000,
    p_hourly_limit integer DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    expires_at timestamptz,
    last_sent_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email text := lower(trim(p_email));
    v_now timestamptz := now();
    v_existing public.otp_challenges%ROWTYPE;
    v_elapsed_ms double precision;
    v_wait_seconds integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(v_email || ':' || p_purpose));

    SELECT *
    INTO v_existing
    FROM public.otp_challenges c
    WHERE c.id = p_challenge_id
      AND lower(c.email) = v_email
      AND c.purpose = p_purpose
    FOR UPDATE;

    IF NOT FOUND OR v_existing.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'CHALLENGE_NOT_FOUND';
    END IF;

    v_elapsed_ms := EXTRACT(EPOCH FROM (v_now - v_existing.last_sent_at)) * 1000.0;
    IF v_elapsed_ms < p_cooldown_ms THEN
        v_wait_seconds := CEIL((p_cooldown_ms - v_elapsed_ms) / 1000.0)::integer;
        RAISE EXCEPTION 'COOLDOWN_ACTIVE:%', GREATEST(1, v_wait_seconds);
    END IF;

    RETURN QUERY
    SELECT *
    FROM public.create_otp_challenge_atomic(
        v_existing.user_id,
        v_email,
        p_purpose,
        p_otp_salt,
        p_otp_hash,
        p_max_attempts,
        p_expiry_ms,
        p_hourly_limit,
        v_existing.sealed_session
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_failed_otp_attempt(
    p_challenge_id uuid,
    p_email text,
    p_purpose text
)
RETURNS TABLE (
    attempts integer,
    max_attempts integer,
    invalidated boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email text := lower(trim(p_email));
BEGIN
    RETURN QUERY
    UPDATE public.otp_challenges c
    SET
        attempts = c.attempts + 1,
        invalidated = CASE WHEN c.attempts + 1 >= c.max_attempts THEN true ELSE c.invalidated END
    WHERE c.id = p_challenge_id
      AND lower(c.email) = v_email
      AND c.purpose = p_purpose
      AND c.consumed_at IS NULL
      AND c.invalidated = false
    RETURNING c.attempts, c.max_attempts, c.invalidated;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_otp_challenge(
    p_challenge_id uuid,
    p_email text,
    p_purpose text
)
RETURNS TABLE (
    user_id uuid,
    email text,
    sealed_session text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email text := lower(trim(p_email));
    v_row public.otp_challenges%ROWTYPE;
BEGIN
    SELECT *
    INTO v_row
    FROM public.otp_challenges c
    WHERE c.id = p_challenge_id
      AND lower(c.email) = v_email
      AND c.purpose = p_purpose
      AND c.consumed_at IS NULL
      AND c.invalidated = false
      AND c.expires_at >= now()
      AND c.attempts < c.max_attempts
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE public.otp_challenges
    SET
        consumed_at = now(),
        invalidated = true,
        sealed_session = ''
    WHERE id = v_row.id;

    RETURN QUERY SELECT v_row.user_id, v_row.email, v_row.sealed_session;
END;
$$;

REVOKE ALL ON FUNCTION public.create_otp_challenge_atomic(uuid, text, text, text, text, integer, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resend_otp_challenge_atomic(uuid, text, text, text, text, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_failed_otp_attempt(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_otp_challenge(uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_otp_challenge_atomic(uuid, text, text, text, text, integer, integer, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.resend_otp_challenge_atomic(uuid, text, text, text, text, integer, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_failed_otp_attempt(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_otp_challenge(uuid, text, text) TO service_role;

