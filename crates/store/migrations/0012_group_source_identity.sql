-- Keep ambiguous rows unchanged rather than merge two existing groups.
UPDATE "groups" AS g SET group_id = source_id
WHERE source_id IS NOT NULL AND source_id <> '' AND length(source_id) <= 30
  AND source_id NOT GLOB '*[^0-9]*' AND group_id <> source_id
  AND 1 = (SELECT count(*) FROM "groups" AS s
           WHERE s.slot = g.slot AND s.owner_id = g.owner_id AND s.source_id = g.source_id)
  AND NOT EXISTS (SELECT 1 FROM "groups" AS s
                  WHERE s.slot = g.slot AND s.owner_id = g.owner_id AND s.group_id = g.source_id);
