-- Registered players who founded their first city through the intent flow could
-- miss the monarch granted to city owners. Preserve existing heroes and equipment.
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
  AND NOT EXISTS (SELECT 1 FROM player_hero h WHERE h.server_id = p.server_id AND h.player_id = p.player_id AND h.is_monarch)
ON CONFLICT (server_id, player_id) WHERE is_monarch DO NOTHING;
