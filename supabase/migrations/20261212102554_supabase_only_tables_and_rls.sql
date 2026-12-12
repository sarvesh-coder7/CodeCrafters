-- 1. Evolve public.profiles (preserve existing rows)
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS dob text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS gender text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS college text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS year_of_study text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS address text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS photo text NOT NULL DEFAULT '';

ALTER TABLE public.profiles
    ALTER COLUMN full_name SET DEFAULT '',
    ALTER COLUMN phone SET DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_profiles_email
    ON public.profiles(email);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can view own profile') THEN
        ALTER POLICY "Users can view own profile" ON public.profiles TO authenticated USING ((select auth.uid()) = id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_select_own') THEN
        CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated USING ((select auth.uid()) = id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can update own profile') THEN
        ALTER POLICY "Users can update own profile" ON public.profiles TO authenticated USING ((select auth.uid()) = id) WITH CHECK ((select auth.uid()) = id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_update_own') THEN
        CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE TO authenticated USING ((select auth.uid()) = id) WITH CHECK ((select auth.uid()) = id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_insert_own') THEN
        CREATE POLICY "profiles_insert_own" ON public.profiles FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_delete_own') THEN
        CREATE POLICY "profiles_delete_own" ON public.profiles FOR DELETE TO authenticated USING ((select auth.uid()) = id);
    END IF;
END $$;

-- Harden handle_new_user() trigger function (null-safe & idempotent)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, phone)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, ''),
        COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
        COALESCE(NEW.raw_user_meta_data ->> 'phone', '')
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- 2. Evolve public.chat_conversations indexes & RLS
CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
    ON public.chat_conversations(user_id, updated_at DESC);

ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'Users can view their conversations') THEN
        ALTER POLICY "Users can view their conversations" ON public.chat_conversations TO authenticated USING ((select auth.uid()) = user_id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'chat_conversations_select_own') THEN
        CREATE POLICY "chat_conversations_select_own" ON public.chat_conversations FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'Users can create conversations') THEN
        ALTER POLICY "Users can create conversations" ON public.chat_conversations TO authenticated WITH CHECK ((select auth.uid()) = user_id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'chat_conversations_insert_own') THEN
        CREATE POLICY "chat_conversations_insert_own" ON public.chat_conversations FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'Users can update their conversations') THEN
        ALTER POLICY "Users can update their conversations" ON public.chat_conversations TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'chat_conversations_update_own') THEN
        CREATE POLICY "chat_conversations_update_own" ON public.chat_conversations FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'Users can delete their conversations') THEN
        ALTER POLICY "Users can delete their conversations" ON public.chat_conversations TO authenticated USING ((select auth.uid()) = user_id);
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_conversations' AND policyname = 'chat_conversations_delete_own') THEN
        CREATE POLICY "chat_conversations_delete_own" ON public.chat_conversations FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
END $$;

-- 3. Create public.brief_analyses
CREATE TABLE IF NOT EXISTS public.brief_analyses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conversation_id uuid NULL REFERENCES public.chat_conversations(id) ON DELETE SET NULL,
    project_title text NOT NULL,
    conversation_preview text NOT NULL DEFAULT '',
    attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb,
    original_snapshot jsonb NULL,
    result_json jsonb NOT NULL,
    brief_edited boolean NOT NULL DEFAULT false,
    provider_used text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_brief_analyses_user_created
    ON public.brief_analyses(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_brief_analyses_conversation
    ON public.brief_analyses(conversation_id);

ALTER TABLE public.brief_analyses ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'brief_analyses' AND policyname = 'brief_analyses_select_own') THEN
        CREATE POLICY "brief_analyses_select_own"
            ON public.brief_analyses FOR SELECT TO authenticated
            USING ((select auth.uid()) = user_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'brief_analyses' AND policyname = 'brief_analyses_insert_own') THEN
        CREATE POLICY "brief_analyses_insert_own"
            ON public.brief_analyses FOR INSERT TO authenticated
            WITH CHECK (
                (select auth.uid()) = user_id
                AND (
                    conversation_id IS NULL
                    OR EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid()))
                )
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'brief_analyses' AND policyname = 'brief_analyses_update_own') THEN
        CREATE POLICY "brief_analyses_update_own"
            ON public.brief_analyses FOR UPDATE TO authenticated
            USING ((select auth.uid()) = user_id)
            WITH CHECK (
                (select auth.uid()) = user_id
                AND (
                    conversation_id IS NULL
                    OR EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid()))
                )
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'brief_analyses' AND policyname = 'brief_analyses_delete_own') THEN
        CREATE POLICY "brief_analyses_delete_own"
            ON public.brief_analyses FOR DELETE TO authenticated
            USING ((select auth.uid()) = user_id);
    END IF;
END $$;

-- 4. Evolve public.chat_messages (preserve existing rows)
ALTER TABLE public.chat_messages
    ADD COLUMN IF NOT EXISTS attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS analysis_id uuid NULL REFERENCES public.brief_analyses(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created
    ON public.chat_messages(conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id
    ON public.chat_messages(user_id);

CREATE INDEX IF NOT EXISTS idx_chat_messages_analysis_id
    ON public.chat_messages(analysis_id);

ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'Users can view their messages') THEN
        ALTER POLICY "Users can view their messages" ON public.chat_messages TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'chat_messages_select_own') THEN
        CREATE POLICY "chat_messages_select_own" ON public.chat_messages FOR SELECT TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'Users can insert their messages') THEN
        ALTER POLICY "Users can insert their messages" ON public.chat_messages TO authenticated
            WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'chat_messages_insert_own') THEN
        CREATE POLICY "chat_messages_insert_own" ON public.chat_messages FOR INSERT TO authenticated
            WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'chat_messages_update_own') THEN
        CREATE POLICY "chat_messages_update_own" ON public.chat_messages FOR UPDATE TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())))
            WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'Users can delete their messages') THEN
        ALTER POLICY "Users can delete their messages" ON public.chat_messages TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_messages' AND policyname = 'chat_messages_delete_own') THEN
        CREATE POLICY "chat_messages_delete_own" ON public.chat_messages FOR DELETE TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = conversation_id AND c.user_id = (select auth.uid())));
    END IF;
END $$;

-- 5. Create public.checklist_items
CREATE TABLE IF NOT EXISTS public.checklist_items (
    id text NOT NULL,
    analysis_id uuid NOT NULL REFERENCES public.brief_analyses(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    category text NOT NULL DEFAULT 'deliverable' CHECK (category IN ('deliverable', 'pending_decision', 'missing_requirement')),
    priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
    source_requirement_id text NULL,
    reason text NOT NULL DEFAULT '',
    is_manual boolean NOT NULL DEFAULT false,
    is_new boolean NOT NULL DEFAULT false,
    sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (analysis_id, id)
);

CREATE INDEX IF NOT EXISTS idx_checklist_items_user_id
    ON public.checklist_items(user_id);

CREATE INDEX IF NOT EXISTS idx_checklist_items_analysis_sort
    ON public.checklist_items(analysis_id, sort_order ASC);

ALTER TABLE public.checklist_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'checklist_items' AND policyname = 'checklist_items_select_own') THEN
        CREATE POLICY "checklist_items_select_own" ON public.checklist_items FOR SELECT TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.brief_analyses a WHERE a.id = analysis_id AND a.user_id = (select auth.uid())));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'checklist_items' AND policyname = 'checklist_items_insert_own') THEN
        CREATE POLICY "checklist_items_insert_own" ON public.checklist_items FOR INSERT TO authenticated
            WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.brief_analyses a WHERE a.id = analysis_id AND a.user_id = (select auth.uid())));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'checklist_items' AND policyname = 'checklist_items_update_own') THEN
        CREATE POLICY "checklist_items_update_own" ON public.checklist_items FOR UPDATE TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.brief_analyses a WHERE a.id = analysis_id AND a.user_id = (select auth.uid())))
            WITH CHECK ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.brief_analyses a WHERE a.id = analysis_id AND a.user_id = (select auth.uid())));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'checklist_items' AND policyname = 'checklist_items_delete_own') THEN
        CREATE POLICY "checklist_items_delete_own" ON public.checklist_items FOR DELETE TO authenticated
            USING ((select auth.uid()) = user_id AND EXISTS (SELECT 1 FROM public.brief_analyses a WHERE a.id = analysis_id AND a.user_id = (select auth.uid())));
    END IF;
END $$;

-- 6. Create public.otp_challenges (server-only)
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

-- 7. Create public.analysis_idempotency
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

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_idempotency' AND policyname = 'analysis_idempotency_select_own') THEN
        CREATE POLICY "analysis_idempotency_select_own" ON public.analysis_idempotency FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_idempotency' AND policyname = 'analysis_idempotency_insert_own') THEN
        CREATE POLICY "analysis_idempotency_insert_own" ON public.analysis_idempotency FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_idempotency' AND policyname = 'analysis_idempotency_update_own') THEN
        CREATE POLICY "analysis_idempotency_update_own" ON public.analysis_idempotency FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_idempotency' AND policyname = 'analysis_idempotency_delete_own') THEN
        CREATE POLICY "analysis_idempotency_delete_own" ON public.analysis_idempotency FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
END $$;
