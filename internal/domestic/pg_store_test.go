package domestic

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPGStoreRoundTripQueuedBuild(t *testing.T) {
	pool := domesticWorkPool(t)
	ctx := context.Background()
	applyDomesticSchema(t, pool)
	store := NewPGStore(pool)

	clock := time.Unix(1_700_000_000, 0)
	now := func() time.Time { return clock }
	h1 := NewHub(now)
	h1.UseStore(store, 1, 0)

	c := &CityState{
		ID: 9001, PlayerID: 42, LastSettleAt: clock,
		Wallet:    Resources{1e4, 1e4, 1e4, 1e4},
		Buildings: map[string]*BuildingInstance{"hall": {1, 3}, "farm": {2, 1}},
	}
	seedDomesticOwner(t, pool, c)
	if err := h1.RegisterNewCity(ctx, c); err != nil {
		t.Fatal(err)
	}

	res, err := h1.StartBuildingUpgrade(9001, "farm", 2)
	if err != nil || !res.InProgress || !res.StartedAt.Equal(clock) {
		t.Fatalf("active build: %+v, err=%v", res, err)
	}
	if _, err := h1.StartBuildingUpgrade(9001, "lumber", 3); err != nil {
		t.Fatal(err)
	}

	h2 := NewHub(now)
	h2.UseStore(store, 1, 0)
	loaded, err := h2.LoadCity(ctx, 9001, 42)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Wallet.Food != c.Wallet.Food || len(loaded.BuildJobs) != 2 {
		t.Fatalf("wallet/jobs: food=%d jobs=%d", loaded.Wallet.Food, len(loaded.BuildJobs))
	}
	var active, waiting int
	for _, j := range loaded.BuildJobs {
		if j.Status == QueueActive {
			active++
			if !j.StartedAt.Equal(res.StartedAt) {
				t.Fatalf("loaded start=%v want=%v", j.StartedAt, res.StartedAt)
			}
		}
		if j.Status == QueueWaiting {
			waiting++
			if !j.StartedAt.IsZero() {
				t.Fatalf("waiting build has a start: %v", j.StartedAt)
			}
		}
	}
	if active != 1 || waiting != 1 {
		t.Fatalf("queue states active=%d waiting=%d", active, waiting)
	}

	clock = res.FinishAt
	if h2.Tick() != 1 || loaded.Buildings["farm"].Level != 2 {
		t.Fatal("farm upgrade after reload")
	}
	for _, j := range loaded.BuildJobs {
		if j.CfgID == 3 && j.Status == QueueActive {
			if !j.StartedAt.Equal(clock) {
				t.Fatalf("promoted build start=%v want=%v", j.StartedAt, clock)
			}
			clock = j.FinishAt
		}
	}
	if h2.Tick() != 1 || loaded.Buildings["lumber"].Level != 1 {
		t.Fatal("queued lumber after reload")
	}
}

func seedDomesticOwner(t *testing.T, pool *pgxpool.Pool, c *CityState) {
	t.Helper()
	var accountID int64
	err := pool.QueryRow(context.Background(), `INSERT INTO account(login_name,password_hash) VALUES ($1,'unused') RETURNING account_id`, fmt.Sprintf("domestic_%d_%d", c.PlayerID, c.ID)).Scan(&accountID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO player(server_id,player_id,account_id,display_name) VALUES (1,$1,$2,'fixture') ON CONFLICT DO NOTHING`, c.PlayerID, accountID); err != nil {
		t.Fatal(err)
	}

	if _, err := pool.Exec(context.Background(), `INSERT INTO player_city (server_id,city_id,player_id,name,x,y) VALUES (1,$1,$2,'fixture',$3,1)`, c.ID, c.PlayerID, int32(c.ID)); err != nil {
		t.Fatal(err)
	}
}
