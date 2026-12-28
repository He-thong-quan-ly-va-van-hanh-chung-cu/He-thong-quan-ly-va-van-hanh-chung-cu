-- Safe legacy category normalization for Budget and ExpenseVoucher.
-- Fully deterministic, locale-independent canonical expression (UTF-8, PG 13+):
--   1. normalize(..., NFC) -- built-in Unicode NFC table
--   2. regexp_replace(..., explicit 25-codepoint whitespace class, ' ', 'g') -- NO POSIX [[:space:]]
--   3. btrim(..., ' ') -- trims collapsed spaces
--   4. translate(..., lower93, upper93) -- NO locale-dependent upper()
-- Aborts BEFORE any UPDATE without modifying, merging, or deleting any rows if
-- canonical normalization would produce a duplicate (fiscalYear, period, canonical_category) in "Budget".
DO $$
DECLARE
  v_conflict_count INTEGER;
  v_samples TEXT;
BEGIN
  WITH conflicts AS (
    SELECT
      "fiscalYear",
      "period",
      translate(
        btrim(
          regexp_replace(
            normalize("category", NFC),
            E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
            ' ',
            'g'
          ),
          ' '
        ),
        'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
        'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
      ) AS canonical_category,
      COUNT(*) AS row_count
    FROM "Budget"
    GROUP BY
      "fiscalYear",
      "period",
      translate(
        btrim(
          regexp_replace(
            normalize("category", NFC),
            E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
            ' ',
            'g'
          ),
          ' '
        ),
        'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
        'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
      )
    HAVING COUNT(*) > 1
  ),
  sampled AS (
    SELECT format('(%s, %s, %s -> %s rows)', "fiscalYear", "period", canonical_category, row_count) AS conflict_key
    FROM conflicts
    ORDER BY "fiscalYear", "period", canonical_category
    LIMIT 10
  )
  SELECT
    (SELECT COUNT(*) FROM conflicts),
    (SELECT string_agg(conflict_key, ', ') FROM sampled)
  INTO v_conflict_count, v_samples;

  IF v_conflict_count > 0 THEN
    RAISE EXCEPTION
      'FINANCE_CATEGORY_NORMALIZATION_CONFLICT: Detected % duplicate Budget scope(s) after canonical normalization% [%]. Automatic merge/delete is forbidden; resolve conflicts manually and re-run migration.',
      v_conflict_count,
      CASE WHEN v_conflict_count > 10 THEN ' (showing first 10)' ELSE '' END,
      COALESCE(v_samples, '');
  END IF;

  UPDATE "Budget"
  SET "category" = translate(
    btrim(
      regexp_replace(
        normalize("category", NFC),
        E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
        ' ',
        'g'
      ),
      ' '
    ),
    'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
  )
  WHERE "category" <> translate(
    btrim(
      regexp_replace(
        normalize("category", NFC),
        E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
        ' ',
        'g'
      ),
      ' '
    ),
    'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
  );

  UPDATE "ExpenseVoucher"
  SET "category" = translate(
    btrim(
      regexp_replace(
        normalize("category", NFC),
        E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
        ' ',
        'g'
      ),
      ' '
    ),
    'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
  )
  WHERE "category" <> translate(
    btrim(
      regexp_replace(
        normalize("category", NFC),
        E'[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+',
        ' ',
        'g'
      ),
      ' '
    ),
    'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
  );
END $$;
