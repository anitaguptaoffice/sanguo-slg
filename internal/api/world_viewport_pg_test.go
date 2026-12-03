package api

import (
	"context"
	"strings"
	"testing"
	"time"

	worldv1 "github.com/anitaguptaoffice/sanguo-slg/internal/api/pb/sanguo/world/v1"
	"github.com/anitaguptaoffice/sanguo-slg/internal/platform/db/pgfixture"
	commonv1 "github.com/anitaguptaoffice/sanguo-slg/internal/platform/gateway/pb/sanguo/common/v1"
	"github.com/anitaguptaoffice/sanguo-slg/internal/world"
)

func TestPGWorldViewportGateway(t *testing.T) {
	pool := pgfixture.OpenFullSpecDB(t)
	ctx := context.Background()
	store := world.NewPGStore(pool)
	svc := world.NewService(store)
	wild, err := world.LoadWildConfig("../../spec/data/generated/world_wild.json")
	if err != nil {
		t.Fatal(err)
	}
	svc.Wild = wild
	if err := store.SaveChunk(ctx, 1, []world.Cell{
		{X: 20, Y: 20, Terrain: world.TerrainForest, Level: 5, MaxLevel: 10, ProvinceID: 2, NpcKind: 1},
		{X: 21, Y: 20, Terrain: world.TerrainPlain, Level: 3, MaxLevel: 10, ProvinceID: 2, OwnerCityID: 4},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO account(account_id, login_name, password_hash) OVERRIDING SYSTEM VALUE VALUES (1, 'vp', 'x');
		INSERT INTO player(server_id, player_id, account_id, display_name) VALUES (1, 7, 1, '领主');
		INSERT INTO player_city(server_id, city_id, player_id, name, x, y, is_capital) VALUES (1, 4, 7, '主城', 21, 20, true);
		INSERT INTO city_building(server_id, city_id, slot_key, building_cfg_id, level) VALUES (1, 4, 'hall', 1, 4);
		INSERT INTO field_army(server_id, army_id, owner_player_id, x, y) VALUES
			(1,1,7,10,20), (1,2,8,30,20), (1,3,7,10,20), (1,4,7,10,20), (1,5,7,10,20);
		INSERT INTO march_order(server_id,march_id,army_id,from_x,from_y,to_x,to_y,purpose,depart_at,arrive_at,status,return_finish_at,origin_city_id)
		SELECT 1, id, id, 10, 20, 30, 20, 1, '2026-11-10 00:00Z', '2026-11-10 00:10Z', phase, finish::timestamptz, 4
		FROM (VALUES (1,1,NULL), (2,3,'2026-11-10 00:18Z'), (3,2,NULL), (4,4,NULL),
		             (5,3,'2026-11-10 00:12Z')) AS v(id,phase,finish);
		INSERT INTO scout_report(server_id,player_id,x,y,tier,target_name,detail) VALUES
		    (1,7,21,20,1,'早期观察','{"defender_troops":20}'),
		    (1,7,21,20,2,'最近观察','{"defender_troops":40}'),
		    (1,8,21,20,4,'他人的观察','{"defender_troops":80}'),
		    (1,7,20,20,4,'其他地点','{"defender_troops":90}')`); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(nil, pool, svc, nil, nil)
	srv.BindSession("sess", 1, 7, 1)

	reply := srv.GatewayRouter().Dispatch(ctx, &commonv1.ClientPacket{
		Route: RouteGetWorldViewport, SessionId: "sess", ServerId: 1, TraceId: "vp",
		Payload: mustProto(&worldv1.GetWorldViewportRequest{CenterX: 20, CenterY: 20, RadiusX: 1, RadiusY: 0}),
	})
	if reply.GetCode() != 0 {
		t.Fatalf("viewport failed: %+v", reply)
	}
	var view worldv1.GetWorldViewportResponse
	if err := unmarshal(reply.GetData(), &view); err != nil {
		t.Fatal(err)
	}
	if len(view.GetTiles()) != 2 {
		t.Fatalf("viewport tiles %d, want 2", len(view.GetTiles()))
	}
	marches := view.GetMarches()
	if len(marches) != 3 {
		t.Fatalf("wanted only active routes crossing the viewport: %+v", marches)
	}
	depart := time.Date(2026, 11, 10, 0, 0, 0, 0, time.UTC)
	outbound, returning, oldRecall := marches[0], marches[1], marches[2]
	if outbound.GetMarchId() != 1 || outbound.GetPhase() != 2 || outbound.GetDepartAtMs() != depart.UnixMilli() ||
		outbound.GetArriveAtMs() != depart.Add(10*time.Minute).UnixMilli() || outbound.GetReturnFinishAtMs() != 0 ||
		outbound.ReturnStartProgress != nil {
		t.Fatalf("outbound wire timeline: %v", outbound)
	}
	if returning.GetMarchId() != 2 || returning.GetPhase() != 4 || returning.GetFromX() != 10 || returning.GetToX() != 30 ||
		returning.GetReturnStartAtMs() != outbound.GetArriveAtMs() || returning.GetReturnStartProgress() != 1 ||
		returning.GetReturnFinishAtMs() != depart.Add(18*time.Minute).UnixMilli() {
		t.Fatalf("return wire timeline: %v", returning)
	}
	if oldRecall.GetMarchId() != 5 || oldRecall.GetReturnStartAtMs() != depart.Add(6*time.Minute).UnixMilli() ||
		oldRecall.GetReturnStartProgress() != 0.6 {
		t.Fatalf("legacy recall waypoint: %v", oldRecall)
	}
	if outbound.GetOriginCityId() != 4 || outbound.GetPurpose() != 1 ||
		returning.GetOriginCityId() != 0 || returning.GetPurpose() != 0 {
		t.Fatalf("private tracking fields: own %v, other %v", outbound, returning)
	}
	if len(view.GetProvinces()) != world.ProvinceCount {
		t.Fatalf("viewport provinces %d, want %d", len(view.GetProvinces()), world.ProvinceCount)
	}
	if view.GetProvinces()[0].GetName() == "" || view.GetProvinces()[0].GetProvinceId() == 0 {
		t.Fatalf("province centre: %+v", view.GetProvinces()[0])
	}
	if view.GetTiles()[0].GetProvinceName() == "" || view.GetTiles()[0].GetNpcKind() != 1 {
		t.Fatalf("tile summary: %+v", view.GetTiles()[0])
	}

	detail := srv.GatewayRouter().Dispatch(ctx, &commonv1.ClientPacket{
		Route: RouteGetWorldTileDetail, SessionId: "sess", ServerId: 1, TraceId: "detail",
		Payload: mustProto(&worldv1.GetWorldTileDetailRequest{X: 21, Y: 20}),
	})
	if detail.GetCode() != 0 {
		t.Fatalf("detail failed: %+v", detail)
	}
	var tile worldv1.GetWorldTileDetailResponse
	if err := unmarshal(detail.GetData(), &tile); err != nil {
		t.Fatal(err)
	}
	if tile.GetTile().GetOwnerPlayerId() != 7 || tile.GetDistanceFromCapital() != 0 {
		t.Fatalf("detail ownership/distance: %+v", &tile)
	}
	if tile.GetTile().GetCityLevel() != 4 {
		t.Fatalf("detail city level: %+v", tile.GetTile())
	}
	if len(tile.GetActions()) == 0 {
		t.Fatal("detail actions empty")
	}
	if scout := tile.GetRecentScout(); scout.GetTier() != 2 || scout.GetCreatedAtMs() <= 0 ||
		!strings.Contains(scout.GetDetail(), "40") {
		t.Fatalf("expected only the viewer's latest observation at this tile: %v", scout)
	}

	out := srv.GatewayRouter().Dispatch(ctx, &commonv1.ClientPacket{
		Route: RouteGetWorldTileDetail, SessionId: "sess", ServerId: 1, TraceId: "oob",
		Payload: mustProto(&worldv1.GetWorldTileDetailRequest{X: -1, Y: 0}),
	})
	if out.GetCode() != int32(commonv1.ErrorCode_COMMON_INVALID_PACKET) {
		t.Fatalf("out of bounds code %d", out.GetCode())
	}
}
