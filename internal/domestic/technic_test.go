package domestic

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/anitaguptaoffice/sanguo-slg/internal/platform/db/pgfixture"
)

func technicHub(t *testing.T) (*Hub, *CityState, *time.Time) {
	t.Helper()
	now := time.Unix(1799000000, 0)
	h := NewHub(func() time.Time { return now })
	city := &CityState{ID: 1, PlayerID: 7, Buildings: map[string]*BuildingInstance{
		"hall":    {CfgID: 1, Level: 5},
		"academy": {CfgID: 8, Level: 3},
	}, Wallet: Resources{10000, 10000, 10000, 10000}}
	if err := h.RegisterCity(city); err != nil {
		t.Fatal(err)
	}
	return h, city, &now
}

func TestPGResearchPersistsStartAndResumesAfterRestart(t *testing.T) {
	pool := pgfixture.OpenFullSpecDB(t)
	ctx := context.Background()
	now := time.Unix(1799000000, 0)
	if _, err := pool.Exec(ctx, `
		INSERT INTO account(account_id,login_name,password_hash) OVERRIDING SYSTEM VALUE VALUES (1,'research','x');
		INSERT INTO player(server_id,player_id,account_id,display_name) VALUES (1,7,1,'主公');
		INSERT INTO player_city(server_id,city_id,player_id,name,x,y) VALUES (1,1,7,'主城',60,60),(1,2,7,'分城',61,60);
		INSERT INTO city_building(server_id,city_id,slot_key,building_cfg_id,level) VALUES
			(1,1,'hall',1,3),(1,1,'academy',8,3),(1,2,'hall',1,3),(1,2,'academy',8,3);
		INSERT INTO player_wallet(server_id,player_id,food,wood,stone,iron) VALUES (1,7,10000,10000,10000,10000);
		INSERT INTO city_production_checkpoint(server_id,city_id,player_id,settled_at) VALUES (1,1,7,now()),(1,2,7,now());`); err != nil {
		t.Fatal(err)
	}
	load := func() *Hub {
		t.Helper()
		h := NewHubWithCatalog(func() time.Time { return now }, FullCatalog())
		h.UseStore(NewPGStore(pool), 1, 0)
		for _, id := range []int64{1, 2} {
			if _, err := h.LoadCity(ctx, id, 7); err != nil {
				t.Fatal(err)
			}
		}
		return h
	}
	hub := load()
	build, err := hub.StartBuildingUpgrade(2, "farm", 2)
	if err != nil {
		t.Fatal(err)
	}
	research, err := hub.StartTechnicResearch(ctx, 1, 1)
	if err != nil || research.Job.ID == build.JobID {
		t.Fatalf("research job: %+v %v", research, err)
	}
	if _, err := hub.StartTechnicResearch(ctx, 2, 2); !errors.Is(err, ErrResearchBusy) {
		t.Fatalf("second city bypassed existing job: %v", err)
	}
	now = now.Add(10 * time.Second)
	for _, id := range []int64{1, 2} {
		if _, err := hub.SettleCity(ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	reloaded := load()
	for _, id := range []int64{1, 2} {
		city, err := reloaded.SnapshotCity(id)
		if err != nil || city.ResearchJob == nil || !city.ResearchJob.StartedAt.Equal(research.Job.StartedAt) ||
			!city.ResearchJob.FinishAt.Equal(research.Job.FinishAt) {
			t.Fatalf("restored city %d: %+v %v", id, city, err)
		}
	}
	now = research.FinishAt.Add(time.Second)
	reloaded.Tick()
	var level int
	if err := pool.QueryRow(ctx, `SELECT level FROM player_research WHERE server_id=1 AND player_id=7 AND tech_cfg_id=1`).Scan(&level); err != nil || level != 1 {
		t.Fatalf("settled research level=%d error=%v", level, err)
	}
	for _, id := range []int64{1, 2} {
		city, err := reloaded.SnapshotCity(id)
		if err != nil || city.ResearchJob != nil || city.Research[1] != 1 {
			t.Fatalf("published city %d: %+v %v", id, city, err)
		}
	}
}

func TestTechnicCatalogCovers28With280Levels(t *testing.T) {
	tree := DefaultTechnicTree()
	if len(tree) != 28 {
		t.Fatalf("technics=%d", len(tree))
	}
	total := 0
	for _, def := range tree {
		if def.MaxLevel != 10 || len(def.Levels) != 10 {
			t.Fatalf("technic %d levels=%d", def.TID, len(def.Levels))
		}
		total += len(def.Levels)
	}
	if total != 280 {
		t.Fatalf("levels=%d", total)
	}
}

func TestTechnicResearchQueuesAndCompletes(t *testing.T) {
	h, city, now := technicHub(t)
	h.mu.Lock()
	city.Research = map[int32]int32{6: 5}
	h.mu.Unlock()
	res, err := h.StartTechnicResearch(context.Background(), 1, 1)
	if err != nil {
		t.Fatal(err)
	}
	if res.Target != 1 || city.ResearchJob == nil || city.Wallet.Food >= 10000 {
		t.Fatalf("research: %+v", res)
	}
	if _, err := h.StartTechnicResearch(context.Background(), 1, 2); err != ErrResearchBusy {
		t.Fatalf("second research: %v", err)
	}
	*now = res.FinishAt.Add(time.Second)
	if n := h.Tick(); n == 0 {
		t.Fatal("scheduler did not fire")
	}
	if city.Research[1] != 1 || city.ResearchJob != nil {
		t.Fatalf("completed research: %+v job=%+v", city.Research, city.ResearchJob)
	}
}

func TestTechnicPrerequisitesAndAcademyGate(t *testing.T) {
	h, city, _ := technicHub(t)
	if _, err := h.StartTechnicResearch(context.Background(), 1, 7); !errors.Is(err, ErrTechnicPrereq) {
		t.Fatalf("prereq accepted: %v", err)
	}
	h.mu.Lock()
	city.Research = map[int32]int32{6: 5}
	city.Buildings["academy"].Level = 2
	h.mu.Unlock()
	if _, err := h.StartTechnicResearch(context.Background(), 1, 7); !errors.Is(err, ErrTechnicPrereq) {
		t.Fatalf("academy gate accepted: %v", err)
	}
	city.Buildings["academy"].Level = 6
	if _, err := h.StartTechnicResearch(context.Background(), 1, 7); err != nil {
		t.Fatalf("tech 7 after gate: %v", err)
	}
}

func TestTechnicBonusIsPlayerGlobal(t *testing.T) {
	h, city, _ := technicHub(t)
	second := &CityState{ID: 2, PlayerID: 7, Buildings: map[string]*BuildingInstance{"hall": {CfgID: 1, Level: 5}}}
	h.mu.Lock()
	city.Research = map[int32]int32{1: 3, 28: 2}
	h.mu.Unlock()
	if err := h.RegisterCity(second); err != nil {
		t.Fatal(err)
	}
	if got := TechnicBonus(city, "food_pct"); got != 6+4 {
		t.Fatalf("food bonus=%d", got)
	}
	if got := TechnicBonus(city, "tax_pct"); got != 4 {
		t.Fatalf("tax bonus=%d", got)
	}
}
