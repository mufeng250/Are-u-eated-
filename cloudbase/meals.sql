CREATE TABLE IF NOT EXISTS public.campus_meal_presets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id text NOT NULL,name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 20),composition jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
-- statement-break
ALTER TABLE public.campus_meal_presets ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.campus_meal_presets FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.campus_meal_presets TO service_role;
-- statement-break
CREATE INDEX IF NOT EXISTS campus_presets_user ON public.campus_meal_presets(user_id,updated_at DESC);
-- statement-break
CREATE OR REPLACE FUNCTION public.save_campus_meal_preset(p_user text,p_name text,p_composition jsonb,p_id uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE result uuid; k text; n integer; total integer:=0;
BEGIN
 IF coalesce(p_user,'')='' OR char_length(trim(p_name)) NOT BETWEEN 1 AND 20 OR jsonb_typeof(p_composition) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_PRESET'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_composition))<>5 THEN RAISE EXCEPTION 'INVALID_PRESET'; END IF;
 FOREACH k IN ARRAY ARRAY['main','snack','drink','soup','dessert'] LOOP
  IF NOT p_composition ? k OR (p_composition->>k) !~ '^[0-6]$' THEN RAISE EXCEPTION 'INVALID_PRESET'; END IF;
  n:=(p_composition->>k)::integer; total:=total+n;
 END LOOP;
 IF total NOT BETWEEN 1 AND 6 THEN RAISE EXCEPTION 'INVALID_PRESET'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('campus-presets:'||p_user,0));
 IF p_id IS NULL THEN
  IF (SELECT count(*) FROM campus_meal_presets WHERE user_id=p_user)>=10 THEN RAISE EXCEPTION 'PRESET_LIMIT'; END IF;
  INSERT INTO campus_meal_presets(user_id,name,composition) VALUES(p_user,trim(p_name),p_composition) RETURNING id INTO result;
 ELSE
  UPDATE campus_meal_presets SET name=trim(p_name),composition=p_composition,updated_at=now() WHERE id=p_id AND user_id=p_user RETURNING id INTO result;
  IF result IS NULL THEN RAISE EXCEPTION 'PRESET_NOT_FOUND'; END IF;
 END IF;
 RETURN result;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.save_campus_meal_preset(text,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.save_campus_meal_preset(text,text,jsonb,uuid) TO service_role;
-- statement-break
NOTIFY pgrst,'reload schema';
