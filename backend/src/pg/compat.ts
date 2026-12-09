/**
 * PostgreSQL functions that reproduce the SQLite behaviour the app's SQL relies on. The translator (translate.ts) rewrites
 * the SQLite spelling to these names, so every query keeps exactly the meaning it had on SQLite.
 *
 * Applied on every connect (idempotent: CREATE OR REPLACE), so a database created from db/postgres/schema.sql only needs
 * the schema itself.
 */
export const COMPAT_SQL = `
-- SQLite strftime('%Y-%m-%dT%H:%M:%fZ','now'): the time of the current statement, UTC, millisecond ISO text.
CREATE OR REPLACE FUNCTION sax_now() RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS $f$
  SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$f$;

-- SQLite CAST(x AS INTEGER) for any value given as text: leading sign and digits, nothing numeric gives 0, clamps to int64.
-- (Reals are passed as their text form, so 3.7 gives 3 and -3.7 gives -3: truncation toward zero, as in SQLite.)
-- One expression (no FROM), so PostgreSQL inlines it into the query; plain digits take the fast path. NULL stays NULL.
CREATE OR REPLACE FUNCTION sax_cast_int(t text) RETURNS bigint LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE
    WHEN t IS NULL THEN NULL
    WHEN t ~ '^[0-9]{1,18}$' THEN t::bigint
    ELSE COALESCE(LEAST(GREATEST(substring(t from '^[ \\t\\n\\v\\f\\r]*([+-]?[0-9]+)')::numeric, -9223372036854775808::numeric), 9223372036854775807::numeric)::bigint, 0)
  END
$f$;

-- SQLite julianday(text): fractional days; NULL for text that is not a date (SQLite does not raise).
CREATE OR REPLACE FUNCTION sax_julianday(t text) RETURNS double precision LANGUAGE sql STABLE PARALLEL SAFE AS $f$
  SELECT CASE
    WHEN t IS NULL THEN NULL
    WHEN t = 'now' THEN extract(epoch FROM statement_timestamp())::double precision / 86400.0 + 2440587.5
    WHEN pg_input_is_valid(t, 'timestamptz') THEN extract(epoch FROM t::timestamptz)::double precision / 86400.0 + 2440587.5
  END
$f$;

-- SQLite round(): half away from zero, always a real. (PostgreSQL's round(double) rounds half to even.)
CREATE OR REPLACE FUNCTION sax_round(x double precision) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT round(x::numeric)::double precision
$f$;
CREATE OR REPLACE FUNCTION sax_round(x double precision, n integer) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT round(x::numeric, GREATEST(n, 0))::double precision
$f$;
CREATE OR REPLACE FUNCTION sax_round(x numeric) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT round(x)::double precision
$f$;
CREATE OR REPLACE FUNCTION sax_round(x numeric, n integer) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT round(x, GREATEST(n, 0))::double precision
$f$;

-- SQLite comparisons are 0 / 1 integers, so SUM(a = b) counts matches and AVG(a = b) is a share. NULLs are skipped and
-- an all-NULL input gives NULL, as for any SUM / AVG.
CREATE OR REPLACE FUNCTION sax_bool_sum(s bigint, b boolean) RETURNS bigint LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE WHEN b IS NULL THEN s ELSE COALESCE(s, 0) + CASE WHEN b THEN 1 ELSE 0 END END
$f$;
CREATE OR REPLACE AGGREGATE sum(boolean) (SFUNC = sax_bool_sum, STYPE = bigint);
CREATE OR REPLACE FUNCTION sax_bool_avg_step(s bigint[], b boolean) RETURNS bigint[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE WHEN b IS NULL THEN s ELSE ARRAY[COALESCE(s[1], 0) + CASE WHEN b THEN 1 ELSE 0 END, COALESCE(s[2], 0) + 1] END
$f$;
CREATE OR REPLACE FUNCTION sax_bool_avg_final(s bigint[]) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE WHEN s IS NULL OR s[2] = 0 THEN NULL ELSE s[1]::double precision / s[2] END
$f$;
CREATE OR REPLACE AGGREGATE avg(boolean) (SFUNC = sax_bool_avg_step, STYPE = bigint[], FINALFUNC = sax_bool_avg_final);

-- SQLite json_valid(text)
CREATE OR REPLACE FUNCTION sax_json_valid(t text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT t IS NOT NULL AND pg_input_is_valid(t, 'jsonb')
$f$;

-- SQLite json_extract(text, '$.a.b') for the numeric fields the app reads (winnerTeam, duration): numbers as numeric,
-- booleans as 1/0, anything else NULL. Invalid JSON raises, as in SQLite.
CREATE OR REPLACE FUNCTION sax_json_extract(t text, p text) RETURNS numeric LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $f$
DECLARE v jsonb;
BEGIN
  IF t IS NULL OR p IS NULL THEN RETURN NULL; END IF;
  IF p !~ '^\\$(\\.[A-Za-z_][A-Za-z0-9_]*)*$' THEN RAISE EXCEPTION 'sax_json_extract: unsupported path %', p; END IF;
  IF p = '$' THEN v := t::jsonb; ELSE v := t::jsonb #> string_to_array(substr(p, 3), '.'); END IF;
  IF v IS NULL THEN RETURN NULL; END IF;
  CASE jsonb_typeof(v)
    WHEN 'number' THEN RETURN (v #>> '{}')::numeric;
    WHEN 'boolean' THEN RETURN CASE WHEN v = 'true'::jsonb THEN 1 ELSE 0 END;
    ELSE RETURN NULL;
  END CASE;
END $f$;

-- SQLite json_each(text) over the app's JSON arrays of ids: key is the index, value the integer (non integers are NULL).
CREATE OR REPLACE FUNCTION sax_json_each(t text) RETURNS TABLE (key bigint, value bigint) LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT (e.ord - 1)::bigint,
         CASE WHEN jsonb_typeof(e.v) = 'number' AND (e.v #>> '{}') ~ '^-?[0-9]+$' THEN (e.v #>> '{}')::bigint END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t::jsonb) = 'array' THEN t::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY AS e(v, ord)
$f$;

-- sqlite_master as the app queries it (type + name of tables, indexes and views in the current schema).
CREATE OR REPLACE VIEW sqlite_master AS
  SELECT CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'table' WHEN 'i' THEN 'index' WHEN 'v' THEN 'view' END::text AS type,
         c.relname::text AS name,
         COALESCE(t.relname, c.relname)::text AS tbl_name,
         -- the table's constraints as text (never NULL), so code that looks for a CHECK value finds the current one
         COALESCE((SELECT string_agg(pg_get_constraintdef(k.oid), ' ' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = c.oid), '')::text AS sql
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_index i ON i.indexrelid = c.oid
  LEFT JOIN pg_class t ON t.oid = i.indrelid
  WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p', 'i', 'v') AND c.relname <> 'sqlite_master';
`;
