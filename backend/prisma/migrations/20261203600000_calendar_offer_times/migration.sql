-- "Add events" now also lets an agent offer times to pick from
-- (calendar_offer_times): grants that have it get the new function.
UPDATE "connection_grants"
SET "tools" = array_append("tools", 'calendar_offer_times')
WHERE 'calendar_create_event' = ANY ("tools")
  AND NOT ('calendar_offer_times' = ANY ("tools"));
