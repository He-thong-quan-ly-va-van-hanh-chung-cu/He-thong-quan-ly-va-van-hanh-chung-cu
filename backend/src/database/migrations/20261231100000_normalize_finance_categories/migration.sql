-- Safe legacy category normalization for Budget and ExpenseVoucher.
-- Aborts without modifying, merging, or deleting any rows if canonical normalization
-- would produce a duplicate (fiscalYear, period, canonical_category) in "Budget".
DO $$
DECLARE
  v_conflict_count INTEGER;
  v_samples TEXT;
BEGIN
  SELECT COUNT(*), string_agg(conflict_key, ', ')
  INTO v_conflict_count, v_samples
  FROM (
    SELECT format(
      '(%s, %s, %s -> %s rows)',
      "fiscalYear",
      "period",
      upper(regexp_replace(btrim("category"), '\s+', ' ', 'g')),
      COUNT(*)
    ) AS conflict_key
    FROM "Budget"
    GROUP BY "fiscalYear", "period", upper(regexp_replace(btrim("category"), '\s+', ' ', 'g'))
    HAVING COUNT(*) > 1
    LIMIT 10
  ) AS conflicts;

  IF v_conflict_count > 0 THEN
    RAISE EXCEPTION
      'FINANCE_CATEGORY_NORMALIZATION_CONFLICT: Detected % duplicate Budget scope(s) after canonical normalization [%]. Automatic merge/delete is forbidden; resolve conflicts manually and re-run migration.',
      v_conflict_count,
      COALESCE(v_samples, '');
  END IF;

  UPDATE "Budget"
  SET "category" = upper(regexp_replace(btrim("category"), '\s+', ' ', 'g'))
  WHERE "category" <> upper(regexp_replace(btrim("category"), '\s+', ' ', 'g'));

  UPDATE "ExpenseVoucher"
  SET "category" = upper(regexp_replace(btrim("category"), '\s+', ' ', 'g'))
  WHERE "category" <> upper(regexp_replace(btrim("category"), '\s+', ' ', 'g'));
END $$;
