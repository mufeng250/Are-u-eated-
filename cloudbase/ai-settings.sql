CREATE TABLE IF NOT EXISTS public.user_ai_settings(user_id text PRIMARY KEY,secret text NOT NULL,revision uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),tested_at timestamptz);
-- statement-break
ALTER TABLE public.user_ai_settings ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.user_ai_settings FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.user_ai_settings TO service_role;
-- statement-break
NOTIFY pgrst,'reload schema';
