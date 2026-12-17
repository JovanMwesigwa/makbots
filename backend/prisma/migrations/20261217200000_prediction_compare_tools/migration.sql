-- Prediction venues' read permission now also compares venues and finds
-- a bet's best price: agents that could search get both.
UPDATE "connection_grants"
SET "tools" = "tools" || ARRAY['prediction_compare', 'prediction_best_price']
WHERE "integration" IN ('polymarket', 'limitless')
  AND 'prediction_search' = ANY("tools")
  AND NOT ('prediction_compare' = ANY("tools"));
