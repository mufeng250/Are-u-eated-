CREATE TABLE IF NOT EXISTS public.campus_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id text NOT NULL,idempotency_key uuid NOT NULL,request_hash text NOT NULL,mode text NOT NULL CHECK(mode IN ('demo','live')),status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid_demo','cancelled')),data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),paid_at timestamptz,cancelled_at timestamptz,UNIQUE(user_id,idempotency_key));
-- statement-break
CREATE TABLE IF NOT EXISTS public.campus_order_items(order_id uuid REFERENCES public.campus_orders(id) ON DELETE CASCADE,dish_id text NOT NULL,data jsonb NOT NULL,PRIMARY KEY(order_id,dish_id));
-- statement-break
ALTER TABLE public.campus_orders ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE public.campus_order_items ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON public.campus_orders,public.campus_order_items FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT ALL ON public.campus_orders,public.campus_order_items TO service_role;
-- statement-break
CREATE INDEX IF NOT EXISTS campus_orders_user_date ON public.campus_orders(user_id,created_at DESC);
-- statement-break
CREATE OR REPLACE FUNCTION public.create_campus_order(p_user text,p_key uuid,p_hash text,p_snapshot jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE previous public.campus_orders; entry jsonb; menu jsonb; new_id uuid; subtotal integer:=0; fee integer;
BEGIN
 IF p_user IS NULL OR p_user='' OR p_key IS NULL THEN RAISE EXCEPTION 'INVALID_ORDER'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user||':'||p_key::text,0));
 SELECT * INTO previous FROM campus_orders WHERE user_id=p_user AND idempotency_key=p_key;
 IF previous.id IS NOT NULL THEN
  IF previous.request_hash<>p_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
  RETURN previous.id;
 END IF;
 IF coalesce(p_snapshot->>'mode','') NOT IN ('demo','live') OR coalesce(p_snapshot->>'fulfillment','') NOT IN ('pickup','delivery') OR jsonb_typeof(p_snapshot->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_snapshot->'items') NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'INVALID_ORDER'; END IF;
 IF p_snapshot->>'fulfillment'='delivery' AND (coalesce(trim(p_snapshot->'delivery'->>'building'),'')='' OR coalesce(trim(p_snapshot->'delivery'->>'room'),'')='') THEN RAISE EXCEPTION 'INVALID_ADDRESS'; END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_snapshot->'items') x)<>jsonb_array_length(p_snapshot->'items') THEN RAISE EXCEPTION 'INVALID_ORDER'; END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(p_snapshot->'items') ORDER BY value->>'id' LOOP
  SELECT data INTO menu FROM menu_items WHERE id=entry->>'id' FOR SHARE;
  IF menu IS NULL OR menu->>'dataset' IS DISTINCT FROM p_snapshot->>'mode' OR menu->>'canteen' IS DISTINCT FROM p_snapshot->>'canteen' OR coalesce(trim(menu->>'location'),'')='' OR menu->>'location' IS DISTINCT FROM p_snapshot->>'location' OR menu->>'name' IS DISTINCT FROM entry->>'name' THEN RAISE EXCEPTION 'MENU_CHANGED'; END IF;
  IF menu->>'price' IS NULL OR (menu->>'price')::numeric*100 IS DISTINCT FROM (entry->>'unitCents')::numeric OR (entry->>'unitCents')::integer<=0 THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
  IF (entry->>'quantity')::integer NOT BETWEEN 1 AND 99 OR (entry->>'subtotalCents')::integer<>(entry->>'quantity')::integer*(entry->>'unitCents')::integer THEN RAISE EXCEPTION 'INVALID_ORDER'; END IF;
  subtotal:=subtotal+(entry->>'subtotalCents')::integer;
 END LOOP;
 fee:=CASE WHEN p_snapshot->>'fulfillment'='delivery' THEN 200 ELSE 0 END;
 IF (p_snapshot->>'subtotalCents')::integer<>subtotal OR (p_snapshot->>'deliveryCents')::integer<>fee OR (p_snapshot->>'totalCents')::integer<>subtotal+fee THEN RAISE EXCEPTION 'INVALID_ORDER'; END IF;
 INSERT INTO campus_orders(user_id,idempotency_key,request_hash,mode,data) VALUES(p_user,p_key,p_hash,p_snapshot->>'mode',p_snapshot-'items') RETURNING id INTO new_id;
 INSERT INTO campus_order_items(order_id,dish_id,data) SELECT new_id,x->>'id',x FROM jsonb_array_elements(p_snapshot->'items') x;
 RETURN new_id;
END $$;
-- statement-break
REVOKE ALL ON FUNCTION public.create_campus_order(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
-- statement-break
GRANT EXECUTE ON FUNCTION public.create_campus_order(text,uuid,text,jsonb) TO service_role;
-- statement-break
NOTIFY pgrst, 'reload schema';
