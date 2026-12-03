package domestic

import (
	"context"
	"testing"
	"time"
)

func TestWallDefensesBuildAndCapacity(t *testing.T) {
	now := time.Unix(1800000000, 0)
	h := NewHub(func() time.Time { return now })
	city := &CityState{ID: 1, PlayerID: 7, LastSettleAt: now, Buildings: map[string]*BuildingInstance{
		"hall": {CfgID: 1, Level: 3}, "wall": {CfgID: 7, Level: 2},
	}, Wallet: Resources{10000, 10000, 10000, 10000}}
	if err := h.RegisterCity(city); err != nil {
		t.Fatal(err)
	}
	rows, area, used, err := h.WallDefenses(context.Background(), 1)
	if err != nil || len(rows) != 5 || area != 40 || used != 0 {
		t.Fatalf("initial: %+v %d %d %v", rows, area, used, err)
	}
	rows, area, used, err = h.BuildWallDefense(context.Background(), 1, 1, 1)
	if err != nil || rows[0].Count != 1 || used != 1 {
		t.Fatalf("trap: %+v %d %d %v", rows, area, used, err)
	}
	rows, _, used, err = h.BuildWallDefense(context.Background(), 1, 3, 7)
	if err != nil || rows[2].Count != 7 || used != 36 {
		t.Fatalf("tower batch: %+v %d %v", rows, used, err)
	}
	if _, _, _, err = h.BuildWallDefense(context.Background(), 1, 3, 1); err != ErrWallCapacity {
		t.Fatalf("capacity: %v", err)
	}
	if want := (Resources{Food: 9120, Wood: 9240, Stone: 9440, Iron: 9650}); city.Wallet != want {
		t.Fatalf("wallet after successful and rejected batches = %+v, want %+v", city.Wallet, want)
	}
}

func TestWallDefensesRequireWall(t *testing.T) {
	h := NewHub(nil)
	city := &CityState{ID: 1, PlayerID: 7, Buildings: map[string]*BuildingInstance{"hall": {CfgID: 1, Level: 1}},
		Wallet: Resources{1000, 1000, 1000, 1000}}
	if err := h.RegisterCity(city); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := h.BuildWallDefense(context.Background(), 1, 1, 1); err != ErrWallUnavailable {
		t.Fatalf("without wall: %v", err)
	}
}
