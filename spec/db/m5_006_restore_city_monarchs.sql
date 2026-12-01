-- Keep a previously recruited monarch's identity, stats and equipment. The
-- lowest hero_id is stable even on an old installation containing duplicate templates.
WITH legacy AS (
    SELECT DISTINCT ON (h.server_id, h.player_id) h.server_id, h.hero_id
    FROM player_hero h
    WHERE h.template_cfg_id = 9900 AND NOT h.is_monarch
      AND EXISTS (SELECT 1 FROM player_city c WHERE c.server_id = h.server_id AND c.player_id = h.player_id)
      AND NOT EXISTS (SELECT 1 FROM player_hero m WHERE m.server_id = h.server_id AND m.player_id = h.player_id AND m.is_monarch)
    ORDER BY h.server_id, h.player_id, h.hero_id
)
UPDATE player_hero h SET is_monarch = true
FROM legacy
WHERE h.server_id = legacy.server_id AND h.hero_id = legacy.hero_id AND NOT h.is_monarch;

INSERT INTO player_hero (
    server_id, hero_id, player_id, template_cfg_id, display_name, level, exp, loyalty,
    force, intel, politics, command, status, created_at, is_monarch
)
SELECT p.server_id, nextval('player_hero_id_seq'), p.player_id, t.template_cfg_id,
       COALESCE(p.display_name, '君主') || '·君主', 1, 0, 100,
       (t.base_stats->>'force')::int, (t.base_stats->>'intel')::int,
       (t.base_stats->>'politics')::int, (t.base_stats->>'command')::int,
       1, now(), true
FROM player p JOIN cfg_hero_template t ON t.template_cfg_id = 9900
WHERE EXISTS (SELECT 1 FROM player_city c WHERE c.server_id = p.server_id AND c.player_id = p.player_id)
  AND NOT EXISTS (SELECT 1 FROM player_hero h WHERE h.server_id = p.server_id AND h.player_id = p.player_id AND (h.is_monarch OR h.template_cfg_id = 9900))
ON CONFLICT (server_id, player_id) WHERE is_monarch DO NOTHING;
