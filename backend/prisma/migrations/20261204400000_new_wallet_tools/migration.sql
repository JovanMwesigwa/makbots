-- New functions in existing permissions: grants that had the permission keep it.
-- Altana "view" adds altana_show_limits; Uniswap "quote" adds uniswap_list_tokens.
UPDATE "connection_grants"
SET "tools" = array_append("tools", 'altana_show_limits')
WHERE "integration" = 'altana'
  AND 'altana_get_balance' = ANY ("tools")
  AND NOT ('altana_show_limits' = ANY ("tools"));

UPDATE "connection_grants"
SET "tools" = array_append("tools", 'uniswap_list_tokens')
WHERE "integration" = 'uniswap'
  AND 'uniswap_get_quote' = ANY ("tools")
  AND NOT ('uniswap_list_tokens' = ANY ("tools"));
