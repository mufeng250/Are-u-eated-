CREATE TABLE IF NOT EXISTS public.personal_settings(user_id text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true, reset_at timestamptz NOT NULL DEFAULT '-infinity');
-- statement-break
CREATE TABLE IF NOT EXISTS public.personal_events(id uuid NOT NULL,user_id text NOT NULL,mode text NOT NULL CHECK(mode IN ('demo','live')),dish_id text NOT NULL,kind text NOT NULL CHECK(kind IN ('view','cart')),created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,id));
-- statement-break
CREATE INDEX IF NOT EXISTS personal_events_user_time ON public.personal_events(user_id,mode,created_at DESC);
-- statement-break
ALTER TABLE public.personal_settings ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.personal_events ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.personal_settings,public.personal_events FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.personal_settings,public.personal_events TO service_role;
-- statement-break
-- statement-break
CREATE OR REPLACE FUNCTION public.record_personal_event(p_user text,p_id uuid,p_mode text,p_dish text,p_kind text) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE n integer; cap integer;
BEGIN
 IF p_mode NOT IN ('live','demo') OR p_kind NOT IN ('view','cart') THEN RAISE EXCEPTION 'INVALID_EVENT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user,17));
 IF EXISTS(SELECT 1 FROM personal_settings WHERE user_id=p_user AND NOT enabled) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM menu_items WHERE id=p_dish AND data->>'dataset'=p_mode) THEN RAISE EXCEPTION 'INVALID_DISH'; END IF;
 IF EXISTS(SELECT 1 FROM personal_events WHERE user_id=p_user AND id=p_id) THEN RETURN false; END IF;
 SELECT count(*) INTO n FROM personal_events WHERE user_id=p_user AND mode=p_mode AND dish_id=p_dish AND kind=p_kind AND created_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai';
 cap:=CASE WHEN p_kind='view' THEN 1 ELSE 2 END;
 IF n>=cap THEN RETURN false; END IF;
 DELETE FROM personal_events WHERE user_id=p_user AND created_at<now()-interval '180 days';
 INSERT INTO personal_events(id,user_id,mode,dish_id,kind) VALUES(p_id,p_user,p_mode,p_dish,p_kind);
 RETURN true;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.record_personal_event(text,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.record_personal_event(text,uuid,text,text,text) TO service_role;

-- statement-break
CREATE OR REPLACE FUNCTION public.reset_personal_history(p_user text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user,17));
 INSERT INTO personal_settings(user_id,reset_at) VALUES(p_user,clock_timestamp()) ON CONFLICT(user_id) DO UPDATE SET reset_at=excluded.reset_at;
 DELETE FROM personal_events WHERE user_id=p_user;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.reset_personal_history(text) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.reset_personal_history(text) TO service_role;
-- statement-break
NOTIFY pgrst,'reload schema';
