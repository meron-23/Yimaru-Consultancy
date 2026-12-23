CREATE OR REPLACE FUNCTION public.normalize_website_lead_phone(phone_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  WITH digits AS (
    SELECT pg_catalog.regexp_replace(coalesce(phone_value, ''), '[^0-9]', '', 'g') AS value
  )
  SELECT CASE
    WHEN value = '' THEN ''
    WHEN pg_catalog.left(value, 2) = '00' THEN pg_catalog.substr(value, 3)
    WHEN pg_catalog.left(value, 1) = '0' THEN '251' || pg_catalog.substr(value, 2)
    WHEN pg_catalog.length(value) = 9 THEN '251' || value
    ELSE value
  END
  FROM digits;
$$;

CREATE INDEX IF NOT EXISTS idx_leads_normalized_phone
  ON public.leads (public.normalize_website_lead_phone(phone))
  WHERE phone IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leads_normalized_email
  ON public.leads (pg_catalog.lower(pg_catalog.btrim(email)))
  WHERE email IS NOT NULL;

CREATE OR REPLACE FUNCTION public.submit_website_lead(p_lead jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  normalized_phone text := public.normalize_website_lead_phone(p_lead ->> 'phone');
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_lead ->> 'email', '')));
  lock_key text;
  new_lead_id uuid;
BEGIN
  IF normalized_phone = '' AND normalized_email = '' THEN
    RAISE EXCEPTION 'Phone or email is required';
  END IF;

  FOR lock_key IN
    SELECT contact_key
    FROM pg_catalog.unnest(
      pg_catalog.array_remove(
        ARRAY[
          CASE WHEN normalized_phone <> '' THEN 'phone:' || normalized_phone END,
          CASE WHEN normalized_email <> '' THEN 'email:' || normalized_email END
        ],
        NULL
      )
    ) AS contact_keys(contact_key)
    ORDER BY contact_key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lock_key, 0));
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM public.leads existing
    WHERE (normalized_phone <> ''
           AND public.normalize_website_lead_phone(existing.phone) = normalized_phone)
       OR (normalized_email <> ''
           AND pg_catalog.lower(pg_catalog.btrim(coalesce(existing.email, ''))) = normalized_email)
  ) THEN
    RETURN pg_catalog.jsonb_build_object('duplicate', true);
  END IF;

  INSERT INTO public.leads (
    name, email, phone, city, pref, language, level, want, field, intake,
    countries, scholarship, answers, result, summary, consent, source, status
  )
  VALUES (
    coalesce(p_lead ->> 'name', ''),
    NULLIF(pg_catalog.btrim(p_lead ->> 'email'), ''),
    coalesce(p_lead ->> 'phone', ''),
    NULLIF(p_lead ->> 'city', ''),
    coalesce(p_lead ->> 'pref', 'tg'),
    coalesce(p_lead ->> 'language', 'en'),
    NULLIF(p_lead ->> 'level', ''),
    NULLIF(p_lead ->> 'want', ''),
    NULLIF(p_lead ->> 'field', ''),
    NULLIF(p_lead ->> 'intake', ''),
    CASE WHEN pg_catalog.jsonb_typeof(p_lead -> 'countries') = 'array'
      THEN p_lead -> 'countries' ELSE '[]'::jsonb END,
    NULLIF(p_lead ->> 'scholarship', ''),
    CASE WHEN pg_catalog.jsonb_typeof(p_lead -> 'answers') = 'object'
      THEN p_lead -> 'answers' ELSE '{}'::jsonb END,
    CASE WHEN pg_catalog.jsonb_typeof(p_lead -> 'result') = 'array'
      THEN p_lead -> 'result' ELSE '[]'::jsonb END,
    coalesce(p_lead ->> 'summary', ''),
    coalesce((p_lead ->> 'consent')::boolean, false),
    coalesce(p_lead ->> 'source', 'website'),
    'new'
  )
  RETURNING id INTO new_lead_id;

  RETURN pg_catalog.jsonb_build_object('duplicate', false, 'lead_id', new_lead_id);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_website_lead(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_website_lead(jsonb) TO service_role;
