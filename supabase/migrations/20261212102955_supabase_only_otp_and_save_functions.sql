-- Atomic OTP functions (service_role only)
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

-- Transactional RPCs (SECURITY INVOKER -> enforces RLS for authenticated users, service_role for server jobs)
CREATE OR REPLACE FUNCTION public.save_analysis_tx(
    p_user_id uuid,
    p_conversation_id uuid DEFAULT NULL,
    p_project_title text DEFAULT 'Untitled Project Brief',
    p_conversation_preview text DEFAULT '',
    p_attachment_names jsonb DEFAULT '[]'::jsonb,
    p_original_snapshot jsonb DEFAULT NULL,
    p_result_json jsonb DEFAULT '{}'::jsonb,
    p_brief_edited boolean DEFAULT false,
    p_provider_used text DEFAULT '',
    p_checklist_items jsonb DEFAULT '[]'::jsonb,
    p_analysis_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := COALESCE(auth.uid(), p_user_id);
    v_analysis_id uuid := COALESCE(p_analysis_id, gen_random_uuid());
BEGIN
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    INSERT INTO public.brief_analyses (
        id, user_id, conversation_id, project_title, conversation_preview,
        attachment_names, original_snapshot, result_json, brief_edited, provider_used
    )
    VALUES (
        v_analysis_id,
        v_uid,
        p_conversation_id,
        LEFT(COALESCE(NULLIF(trim(p_project_title), ''), 'Untitled Project Brief'), 255),
        COALESCE(p_conversation_preview, ''),
        COALESCE(p_attachment_names, '[]'::jsonb),
        p_original_snapshot,
        COALESCE(p_result_json, '{}'::jsonb),
        COALESCE(p_brief_edited, false),
        COALESCE(p_provider_used, '')
    );

    INSERT INTO public.checklist_items (
        id, analysis_id, user_id, title, description, category, priority, status,
        source_requirement_id, reason, is_manual, is_new, sort_order
    )
    SELECT
        COALESCE(NULLIF(trim(elem ->> 'id'), ''), 'chk-' || (ord::integer)),
        v_analysis_id,
        v_uid,
        LEFT(COALESCE(NULLIF(trim(elem ->> 'title'), ''), 'Task ' || (ord::integer)), 255),
        COALESCE(elem ->> 'description', ''),
        CASE WHEN elem ->> 'category' IN ('deliverable', 'pending_decision', 'missing_requirement')
             THEN elem ->> 'category' ELSE 'deliverable' END,
        CASE WHEN elem ->> 'priority' IN ('high', 'medium', 'low')
             THEN elem ->> 'priority' ELSE 'medium' END,
        CASE WHEN elem ->> 'status' IN ('pending', 'in_progress', 'completed')
             THEN elem ->> 'status' ELSE 'pending' END,
        NULLIF(trim(COALESCE(elem ->> 'sourceRequirementId', '')), ''),
        LEFT(COALESCE(elem ->> 'reason', ''), 500),
        COALESCE((elem ->> 'isManual')::boolean, false),
        COALESCE((elem ->> 'isNew')::boolean, false),
        (ord - 1)::integer
    FROM jsonb_array_elements(COALESCE(p_checklist_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord);

    RETURN v_analysis_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_chat_exchange_tx(
    p_user_id uuid,
    p_conversation_id uuid DEFAULT NULL,
    p_title text DEFAULT 'New Chat',
    p_attachment_names jsonb DEFAULT '[]'::jsonb,
    p_analysis_id uuid DEFAULT NULL,
    p_user_message_content text DEFAULT 'Project requirements',
    p_assistant_content text DEFAULT '{}'
)
RETURNS TABLE (
    conversation_id uuid,
    conversation_title text,
    conversation_created_at timestamptz,
    conversation_updated_at timestamptz,
    user_msg_id uuid,
    user_msg_created_at timestamptz,
    assistant_msg_id uuid,
    assistant_msg_created_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := COALESCE(auth.uid(), p_user_id);
    v_conv public.chat_conversations%ROWTYPE;
    v_user_time timestamptz := clock_timestamp();
    v_assistant_time timestamptz := v_user_time + interval '1 millisecond';
    v_user_msg_id uuid := gen_random_uuid();
    v_assistant_msg_id uuid := gen_random_uuid();
BEGIN
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    IF p_conversation_id IS NOT NULL THEN
        SELECT *
        INTO v_conv
        FROM public.chat_conversations c
        WHERE c.id = p_conversation_id
          AND c.user_id = v_uid
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'CONVERSATION_NOT_FOUND';
        END IF;
    ELSE
        INSERT INTO public.chat_conversations (id, user_id, title, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            v_uid,
            LEFT(COALESCE(NULLIF(trim(p_title), ''), 'New Chat'), 120),
            v_user_time,
            v_assistant_time
        )
        RETURNING * INTO v_conv;
    END IF;

    INSERT INTO public.chat_messages (
        id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at
    )
    VALUES
        (
            v_user_msg_id, v_conv.id, v_uid, 'user',
            COALESCE(p_user_message_content, 'Project requirements'),
            COALESCE(p_attachment_names, '[]'::jsonb),
            NULL,
            v_user_time
        ),
        (
            v_assistant_msg_id, v_conv.id, v_uid, 'assistant',
            COALESCE(p_assistant_content, '{}'),
            COALESCE(p_attachment_names, '[]'::jsonb),
            p_analysis_id,
            v_assistant_time
        );

    UPDATE public.chat_conversations
    SET updated_at = v_assistant_time
    WHERE id = v_conv.id
      AND user_id = v_uid
    RETURNING * INTO v_conv;

    RETURN QUERY SELECT
        v_conv.id,
        v_conv.title,
        v_conv.created_at,
        v_conv.updated_at,
        v_user_msg_id,
        v_user_time,
        v_assistant_msg_id,
        v_assistant_time;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_analysis_with_chat_exchange_tx(
    p_user_id uuid,
    p_conversation_id uuid DEFAULT NULL,
    p_conversation_title text DEFAULT 'New Chat',
    p_project_title text DEFAULT 'Untitled Project Brief',
    p_conversation_preview text DEFAULT '',
    p_attachment_names jsonb DEFAULT '[]'::jsonb,
    p_original_snapshot jsonb DEFAULT NULL,
    p_result_json jsonb DEFAULT '{}'::jsonb,
    p_brief_edited boolean DEFAULT false,
    p_provider_used text DEFAULT '',
    p_user_message_content text DEFAULT 'Project requirements',
    p_assistant_payload jsonb DEFAULT '{}'::jsonb,
    p_checklist_items jsonb DEFAULT '[]'::jsonb,
    p_analysis_id uuid DEFAULT NULL
)
RETURNS TABLE (
    analysis_id uuid,
    conversation_id uuid,
    conversation_title text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := COALESCE(auth.uid(), p_user_id);
    v_conv_id uuid;
    v_conv_title text;
    v_analysis_id uuid := COALESCE(p_analysis_id, gen_random_uuid());
    v_user_time timestamptz := clock_timestamp();
    v_assistant_time timestamptz := v_user_time + interval '1 millisecond';
    v_assistant_json jsonb;
BEGIN
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    IF p_conversation_id IS NOT NULL THEN
        SELECT c.id, c.title
        INTO v_conv_id, v_conv_title
        FROM public.chat_conversations c
        WHERE c.id = p_conversation_id
          AND c.user_id = v_uid
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'CONVERSATION_NOT_FOUND';
        END IF;
    ELSE
        v_conv_id := gen_random_uuid();
        v_conv_title := LEFT(COALESCE(NULLIF(trim(p_conversation_title), ''), 'New Chat'), 120);
        INSERT INTO public.chat_conversations (id, user_id, title, created_at, updated_at)
        VALUES (v_conv_id, v_uid, v_conv_title, v_user_time, v_assistant_time);
    END IF;

    INSERT INTO public.brief_analyses (
        id, user_id, conversation_id, project_title, conversation_preview,
        attachment_names, original_snapshot, result_json, brief_edited, provider_used,
        created_at, updated_at
    )
    VALUES (
        v_analysis_id,
        v_uid,
        v_conv_id,
        LEFT(COALESCE(NULLIF(trim(p_project_title), ''), 'Untitled Project Brief'), 255),
        COALESCE(p_conversation_preview, ''),
        COALESCE(p_attachment_names, '[]'::jsonb),
        p_original_snapshot,
        COALESCE(p_result_json, '{}'::jsonb),
        COALESCE(p_brief_edited, false),
        COALESCE(p_provider_used, ''),
        v_user_time,
        v_assistant_time
    );

    INSERT INTO public.checklist_items (
        id, analysis_id, user_id, title, description, category, priority, status,
        source_requirement_id, reason, is_manual, is_new, sort_order
    )
    SELECT
        COALESCE(NULLIF(trim(elem ->> 'id'), ''), 'chk-' || (ord::integer)),
        v_analysis_id,
        v_uid,
        LEFT(COALESCE(NULLIF(trim(elem ->> 'title'), ''), 'Task ' || (ord::integer)), 255),
        COALESCE(elem ->> 'description', ''),
        CASE WHEN elem ->> 'category' IN ('deliverable', 'pending_decision', 'missing_requirement')
             THEN elem ->> 'category' ELSE 'deliverable' END,
        CASE WHEN elem ->> 'priority' IN ('high', 'medium', 'low')
             THEN elem ->> 'priority' ELSE 'medium' END,
        CASE WHEN elem ->> 'status' IN ('pending', 'in_progress', 'completed')
             THEN elem ->> 'status' ELSE 'pending' END,
        NULLIF(trim(COALESCE(elem ->> 'sourceRequirementId', '')), ''),
        LEFT(COALESCE(elem ->> 'reason', ''), 500),
        COALESCE((elem ->> 'isManual')::boolean, false),
        COALESCE((elem ->> 'isNew')::boolean, false),
        (ord - 1)::integer
    FROM jsonb_array_elements(COALESCE(p_checklist_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord);

    v_assistant_json := COALESCE(p_assistant_payload, '{}'::jsonb) || jsonb_build_object('analysisId', v_analysis_id);

    INSERT INTO public.chat_messages (
        id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at
    )
    VALUES
        (
            gen_random_uuid(), v_conv_id, v_uid, 'user',
            COALESCE(p_user_message_content, 'Project requirements'),
            COALESCE(p_attachment_names, '[]'::jsonb),
            NULL,
            v_user_time
        ),
        (
            gen_random_uuid(), v_conv_id, v_uid, 'assistant',
            v_assistant_json::text,
            COALESCE(p_attachment_names, '[]'::jsonb),
            v_analysis_id,
            v_assistant_time
        );

    UPDATE public.chat_conversations
    SET updated_at = v_assistant_time
    WHERE id = v_conv_id
      AND user_id = v_uid;

    RETURN QUERY SELECT v_analysis_id, v_conv_id, v_conv_title;
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_analysis_idempotency_tx(
    p_user_id uuid,
    p_idempotency_key text,
    p_request_fingerprint text,
    p_ttl_ms integer DEFAULT 86400000,
    p_stale_ms integer DEFAULT 120000
)
RETURNS TABLE (
    action text,
    response_json jsonb
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := COALESCE(auth.uid(), p_user_id);
    v_now timestamptz := clock_timestamp();
    v_existing public.analysis_idempotency%ROWTYPE;
    v_expires_at timestamptz := v_now + make_interval(secs => GREATEST(1, p_ttl_ms / 1000.0));
    v_stale_cutoff timestamptz := v_now - make_interval(secs => GREATEST(1, p_stale_ms / 1000.0));
BEGIN
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_uid::text || ':' || p_idempotency_key));

    SELECT *
    INTO v_existing
    FROM public.analysis_idempotency i
    WHERE i.user_id = v_uid
      AND i.idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF NOT FOUND
       OR v_existing.expires_at < v_now
       OR (v_existing.status = 'in_progress' AND v_existing.updated_at < v_stale_cutoff) THEN
        IF FOUND THEN
            UPDATE public.analysis_idempotency
            SET
                request_fingerprint = p_request_fingerprint,
                status = 'in_progress',
                response_json = NULL,
                expires_at = v_expires_at,
                updated_at = v_now
            WHERE user_id = v_uid
              AND idempotency_key = p_idempotency_key;
        ELSE
            INSERT INTO public.analysis_idempotency (
                id, user_id, idempotency_key, request_fingerprint,
                status, response_json, expires_at, created_at, updated_at
            )
            VALUES (
                gen_random_uuid(), v_uid, p_idempotency_key, p_request_fingerprint,
                'in_progress', NULL, v_expires_at, v_now, v_now
            );
        END IF;

        RETURN QUERY SELECT 'proceed'::text, NULL::jsonb;
        RETURN;
    END IF;

    IF v_existing.request_fingerprint <> p_request_fingerprint THEN
        RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
        RETURN;
    END IF;

    IF v_existing.status = 'completed' AND v_existing.response_json IS NOT NULL THEN
        RETURN QUERY SELECT 'replay'::text, v_existing.response_json;
        RETURN;
    END IF;

    RETURN QUERY SELECT 'in_progress'::text, NULL::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.save_analysis_tx(uuid, uuid, text, text, jsonb, jsonb, jsonb, boolean, text, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_chat_exchange_tx(uuid, uuid, text, jsonb, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_analysis_with_chat_exchange_tx(uuid, uuid, text, text, text, jsonb, jsonb, jsonb, boolean, text, text, jsonb, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.begin_analysis_idempotency_tx(uuid, text, text, integer, integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.save_analysis_tx(uuid, uuid, text, text, jsonb, jsonb, jsonb, boolean, text, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_chat_exchange_tx(uuid, uuid, text, jsonb, uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_analysis_with_chat_exchange_tx(uuid, uuid, text, text, text, jsonb, jsonb, jsonb, boolean, text, text, jsonb, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.begin_analysis_idempotency_tx(uuid, text, text, integer, integer) TO authenticated, service_role;
