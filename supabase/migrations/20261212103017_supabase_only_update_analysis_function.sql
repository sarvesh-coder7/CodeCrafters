CREATE OR REPLACE FUNCTION public.persist_updated_analysis_tx(
    p_user_id uuid,
    p_analysis_id uuid,
    p_project_title text,
    p_original_snapshot jsonb DEFAULT NULL,
    p_result_json jsonb DEFAULT '{}'::jsonb,
    p_brief_edited boolean DEFAULT false,
    p_checklist_items jsonb DEFAULT '[]'::jsonb,
    p_sync_chat boolean DEFAULT true
)
RETURNS TABLE (
    id uuid,
    conversation_id uuid,
    project_title text,
    conversation_preview text,
    attachment_names jsonb,
    provider_used text,
    created_at timestamptz,
    updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := COALESCE(auth.uid(), p_user_id);
    v_row public.brief_analyses%ROWTYPE;
    v_msg record;
    v_parsed jsonb;
    v_merged jsonb;
BEGIN
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    UPDATE public.brief_analyses a
    SET
        project_title = LEFT(COALESCE(NULLIF(trim(p_project_title), ''), a.project_title), 255),
        original_snapshot = COALESCE(a.original_snapshot, p_original_snapshot),
        result_json = COALESCE(p_result_json, a.result_json),
        brief_edited = COALESCE(p_brief_edited, a.brief_edited),
        updated_at = clock_timestamp()
    WHERE a.id = p_analysis_id
      AND a.user_id = v_uid
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    INSERT INTO public.checklist_items (
        id, analysis_id, user_id, title, description, category, priority, status,
        source_requirement_id, reason, is_manual, is_new, sort_order
    )
    SELECT
        COALESCE(NULLIF(trim(elem ->> 'id'), ''), 'chk-' || (ord::integer)),
        p_analysis_id,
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
    FROM jsonb_array_elements(COALESCE(p_checklist_items, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
    ON CONFLICT (analysis_id, id) DO UPDATE SET
        title = EXCLUDED.title,
        description = EXCLUDED.description,
        category = EXCLUDED.category,
        priority = EXCLUDED.priority,
        status = EXCLUDED.status,
        source_requirement_id = EXCLUDED.source_requirement_id,
        reason = EXCLUDED.reason,
        is_manual = EXCLUDED.is_manual,
        is_new = EXCLUDED.is_new,
        sort_order = EXCLUDED.sort_order,
        updated_at = clock_timestamp();

    IF p_sync_chat AND v_row.conversation_id IS NOT NULL THEN
        FOR v_msg IN
            SELECT m.id, m.content, m.analysis_id
            FROM public.chat_messages m
            WHERE m.conversation_id = v_row.conversation_id
              AND m.user_id = v_uid
              AND m.role = 'assistant'
            ORDER BY m.created_at DESC
        LOOP
            BEGIN
                v_parsed := v_msg.content::jsonb;
            EXCEPTION WHEN others THEN
                CONTINUE;
            END;

            IF COALESCE(v_parsed ->> 'analysisId', v_msg.analysis_id::text, '') = p_analysis_id::text THEN
                v_merged := v_parsed || COALESCE(p_result_json, '{}'::jsonb);
                IF v_parsed ? 'analysisId' THEN
                    v_merged := v_merged || jsonb_build_object('analysisId', v_parsed -> 'analysisId');
                END IF;
                IF v_parsed ? 'providerUsed' THEN
                    v_merged := v_merged || jsonb_build_object('providerUsed', v_parsed -> 'providerUsed');
                END IF;

                UPDATE public.chat_messages
                SET content = v_merged::text
                WHERE id = v_msg.id
                  AND user_id = v_uid;
                EXIT;
            END IF;
        END LOOP;
    END IF;

    RETURN QUERY SELECT
        v_row.id,
        v_row.conversation_id,
        v_row.project_title,
        v_row.conversation_preview,
        v_row.attachment_names,
        v_row.provider_used,
        v_row.created_at,
        v_row.updated_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_supabase_schema_ready()
RETURNS TABLE (
    schema_ready boolean,
    missing_tables text[],
    missing_functions text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_required_tables text[] := ARRAY[
        'profiles',
        'otp_challenges',
        'chat_conversations',
        'chat_messages',
        'brief_analyses',
        'checklist_items',
        'analysis_idempotency'
    ];
    v_required_functions text[] := ARRAY[
        'create_otp_challenge_atomic',
        'resend_otp_challenge_atomic',
        'record_failed_otp_attempt',
        'consume_otp_challenge',
        'save_analysis_tx',
        'save_chat_exchange_tx',
        'save_analysis_with_chat_exchange_tx',
        'persist_updated_analysis_tx',
        'begin_analysis_idempotency_tx'
    ];
    v_missing_tables text[];
    v_missing_functions text[];
BEGIN
    SELECT COALESCE(array_agg(req), ARRAY[]::text[])
    INTO v_missing_tables
    FROM unnest(v_required_tables) AS req
    WHERE NOT EXISTS (
        SELECT 1
        FROM information_schema.tables t
        WHERE t.table_schema = 'public'
          AND t.table_name = req
    );

    SELECT COALESCE(array_agg(req), ARRAY[]::text[])
    INTO v_missing_functions
    FROM unnest(v_required_functions) AS req
    WHERE NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = req
    );

    RETURN QUERY SELECT
        (cardinality(v_missing_tables) = 0 AND cardinality(v_missing_functions) = 0),
        v_missing_tables,
        v_missing_functions;
END;
$$;

REVOKE ALL ON FUNCTION public.persist_updated_analysis_tx(uuid, uuid, text, jsonb, jsonb, boolean, jsonb, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_supabase_schema_ready() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.persist_updated_analysis_tx(uuid, uuid, text, jsonb, jsonb, boolean, jsonb, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_supabase_schema_ready() TO service_role;
