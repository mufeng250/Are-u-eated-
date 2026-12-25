-- Each block is one statement for the CloudBase SQL API.
CREATE TABLE IF NOT EXISTS public.menu_imports (id text PRIMARY KEY, data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'));
-- statement-break
CREATE TABLE IF NOT EXISTS public.menu_items (id text PRIMARY KEY, data jsonb NOT NULL CHECK (jsonb_typeof(data)='object' AND data->>'dataset' IN ('demo','live')));
-- statement-break
ALTER TABLE public.menu_imports ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.menu_items,public.menu_imports FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.menu_items,public.menu_imports TO service_role;
-- statement-break
CREATE INDEX IF NOT EXISTS campus_menu_dataset_verified ON public.menu_items ((data->>'dataset'),(data->>'verified_at') DESC);
-- statement-break
CREATE INDEX IF NOT EXISTS campus_import_created ON public.menu_imports ((data->>'created_at') DESC);
-- statement-break
CREATE OR REPLACE FUNCTION public.confirm_menu_import(p_id text,p_items jsonb,p_duplicates text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE draft jsonb; entry jsonb; payload jsonb; dataset text; written integer:=0; skipped integer:=0; affected integer; stamp text:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
 SELECT data INTO draft FROM public.menu_imports WHERE id=p_id FOR UPDATE;
 IF draft IS NULL OR draft->>'status'<>'draft' THEN RAISE EXCEPTION 'IMPORT_ALREADY_CONFIRMED' USING ERRCODE='P0001'; END IF;
 dataset:=draft->>'dataset';
 IF dataset NOT IN ('demo','live') OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR p_duplicates NOT IN ('skip','update') THEN RAISE EXCEPTION 'INVALID_IMPORT'; END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'DUPLICATE_IMPORT_ROWS'; END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'id' LOOP
  IF entry->>'id' !~ '^[a-f0-9]{64}$' OR coalesce(entry->'data'->>'name','')='' OR coalesce(entry->'data'->>'canteen','')='' THEN RAISE EXCEPTION 'INVALID_IMPORT_ROW'; END IF;
  IF entry->'data'->>'price' IS NOT NULL AND ((entry->'data'->>'price')::numeric<=0 OR (entry->'data'->>'price')::numeric>500) THEN RAISE EXCEPTION 'INVALID_IMPORT_PRICE'; END IF;
  payload:=(entry->'data') || jsonb_build_object('id',entry->>'id','dataset',dataset,'source_id',p_id,'source_label',CASE WHEN draft->>'kind'='photo' THEN '菜单照片' ELSE '表格导入' END || ' · ' || CASE WHEN dataset='demo' THEN '网络历史示例' ELSE '人工校对' END || ' · ' || left(stamp,10),'verified_at',stamp);
  IF p_duplicates='update' THEN
   INSERT INTO public.menu_items(id,data) VALUES(entry->>'id',payload) ON CONFLICT(id) DO UPDATE SET data=excluded.data;
  ELSE
   INSERT INTO public.menu_items(id,data) VALUES(entry->>'id',payload) ON CONFLICT(id) DO NOTHING;
  END IF;
  GET DIAGNOSTICS affected=ROW_COUNT;
  written:=written+affected; skipped:=skipped+1-affected;
 END LOOP;
 UPDATE public.menu_imports SET data=data || jsonb_build_object('status','confirmed','items',(SELECT jsonb_agg(x->'data') FROM jsonb_array_elements(p_items) x),'confirmed_at',stamp,'count',written,'skipped',skipped) WHERE id=p_id;
 RETURN jsonb_build_object('ok',true,'count',written,'skipped',skipped);
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.confirm_menu_import(text,jsonb,text) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.confirm_menu_import(text,jsonb,text) TO service_role;
-- statement-break
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='campus_sources_service_only') THEN
  EXECUTE 'CREATE POLICY campus_sources_service_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated USING (bucket_id <> ''menu-sources'') WITH CHECK (bucket_id <> ''menu-sources'')';
 END IF;
END $$;
-- statement-break
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='buckets' AND policyname='campus_source_bucket_service_only') THEN
  EXECUTE 'CREATE POLICY campus_source_bucket_service_only ON storage.buckets AS RESTRICTIVE FOR ALL TO anon,authenticated USING (id <> ''menu-sources'') WITH CHECK (id <> ''menu-sources'')';
 END IF;
END $$;
-- statement-break
NOTIFY pgrst, 'reload schema';
