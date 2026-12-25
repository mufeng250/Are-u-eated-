CREATE TABLE IF NOT EXISTS public.dish_feedback(dish_id text REFERENCES public.menu_items(id) ON DELETE CASCADE,user_id text NOT NULL,reaction smallint NOT NULL DEFAULT 0 CHECK(reaction IN (-1,0,1)),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(dish_id,user_id));
-- statement-break
CREATE TABLE IF NOT EXISTS public.dish_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),label text NOT NULL,key text NOT NULL UNIQUE,status text NOT NULL CHECK(status IN ('pending','approved','rejected','merged')),merged_into uuid REFERENCES public.dish_tags(id),preset boolean NOT NULL DEFAULT false,created_by text,created_at timestamptz NOT NULL DEFAULT now(),CHECK(char_length(label) BETWEEN 2 AND 12));
-- statement-break
CREATE TABLE IF NOT EXISTS public.dish_tag_votes(dish_id text REFERENCES public.menu_items(id) ON DELETE CASCADE,user_id text NOT NULL,tag_id uuid REFERENCES public.dish_tags(id),PRIMARY KEY(dish_id,user_id,tag_id));
-- statement-break
CREATE TABLE IF NOT EXISTS public.campus_user_sessions(id text PRIMARY KEY,user_id text NOT NULL,secret text NOT NULL,expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
-- statement-break
ALTER TABLE public.dish_feedback ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.dish_tags ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.dish_tag_votes ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.campus_user_sessions ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.dish_feedback,public.dish_tags,public.dish_tag_votes,public.campus_user_sessions FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.dish_feedback,public.dish_tags,public.dish_tag_votes,public.campus_user_sessions TO service_role;
-- statement-break
CREATE INDEX IF NOT EXISTS campus_tag_votes_dish ON public.dish_tag_votes(dish_id,tag_id);
-- statement-break
CREATE INDEX IF NOT EXISTS campus_sessions_expiry ON public.campus_user_sessions(expires_at);
-- statement-break
INSERT INTO public.dish_tags(label,key,status,preset) SELECT x,x,'approved',true FROM unnest(ARRAY['有点咸','偏淡','有点辣','偏油','分量足','分量少','性价比高','口感好']) x ON CONFLICT(key) DO NOTHING;
-- statement-break
CREATE OR REPLACE FUNCTION public.save_dish_feedback(p_dish text,p_user text,p_reaction integer DEFAULT NULL,p_labels jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE item jsonb; chosen public.dish_tags; chosen_id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('campus-feedback',0));
 IF p_user IS NULL OR length(p_user)=0 OR NOT EXISTS(SELECT 1 FROM menu_items WHERE id=p_dish) THEN RAISE EXCEPTION 'INVALID_DISH_OR_USER'; END IF;
 IF p_reaction IS NOT NULL AND p_reaction NOT IN (-1,0,1) THEN RAISE EXCEPTION 'INVALID_REACTION'; END IF;
 INSERT INTO dish_feedback(dish_id,user_id) VALUES(p_dish,p_user) ON CONFLICT DO NOTHING;
 IF p_reaction IS NOT NULL THEN UPDATE dish_feedback SET reaction=p_reaction,updated_at=now() WHERE dish_id=p_dish AND user_id=p_user; END IF;
 IF p_labels IS NOT NULL THEN
  IF jsonb_typeof(p_labels)<>'array' OR jsonb_array_length(p_labels)>3 THEN RAISE EXCEPTION 'TOO_MANY_TAGS'; END IF;
  DELETE FROM dish_tag_votes WHERE dish_id=p_dish AND user_id=p_user;
  FOR item IN SELECT value FROM jsonb_array_elements(p_labels) LOOP
   IF char_length(item->>'label') NOT BETWEEN 2 AND 12 OR coalesce(item->>'key','')='' THEN RAISE EXCEPTION 'INVALID_TAG'; END IF;
   INSERT INTO dish_tags(label,key,status,created_by) VALUES(item->>'label',item->>'key','pending',p_user) ON CONFLICT(key) DO NOTHING;
   SELECT * INTO chosen FROM dish_tags WHERE key=item->>'key';
   IF chosen.status='rejected' THEN RAISE EXCEPTION 'TAG_REJECTED'; END IF;
   chosen_id:=coalesce(chosen.merged_into,chosen.id);
   INSERT INTO dish_tag_votes(dish_id,user_id,tag_id) VALUES(p_dish,p_user,chosen_id) ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE dish_feedback SET updated_at=now() WHERE dish_id=p_dish AND user_id=p_user;
 END IF;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.save_dish_feedback(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.save_dish_feedback(text,text,integer,jsonb) TO service_role;
-- statement-break
CREATE OR REPLACE FUNCTION public.review_dish_tag(p_id uuid,p_action text,p_target uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE source public.dish_tags;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('campus-feedback',0));
 SELECT * INTO source FROM dish_tags WHERE id=p_id;
 IF source.id IS NULL OR source.preset THEN RAISE EXCEPTION 'INVALID_TAG_REVIEW'; END IF;
 IF p_action='approve' THEN UPDATE dish_tags SET status='approved',merged_into=NULL WHERE id=p_id;
 ELSIF p_action='reject' THEN UPDATE dish_tags SET status='rejected',merged_into=NULL WHERE id=p_id;
 ELSIF p_action='merge' THEN
  IF p_id=p_target OR NOT EXISTS(SELECT 1 FROM dish_tags WHERE id=p_target AND status='approved') THEN RAISE EXCEPTION 'INVALID_MERGE_TARGET'; END IF;
  UPDATE dish_tags SET merged_into=p_target WHERE merged_into=p_id;
  UPDATE dish_tags SET status='merged',merged_into=p_target WHERE id=p_id;
 ELSE RAISE EXCEPTION 'INVALID_TAG_REVIEW'; END IF;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.review_dish_tag(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.review_dish_tag(uuid,text,uuid) TO service_role;
-- statement-break
NOTIFY pgrst,'reload schema';
