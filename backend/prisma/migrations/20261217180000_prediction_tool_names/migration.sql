-- Prediction venues share one set of tools (prediction_*): Polymarket's
-- grants named polymarket_* ones.
UPDATE "connection_grants"
SET "tools" = ARRAY(
  SELECT regexp_replace(t, '^polymarket_', 'prediction_')
  FROM unnest("tools") WITH ORDINALITY AS g(t, i)
  ORDER BY i
)
WHERE "integration" = 'polymarket'
  AND EXISTS (SELECT 1 FROM unnest("tools") AS t WHERE t LIKE 'polymarket\_%');
