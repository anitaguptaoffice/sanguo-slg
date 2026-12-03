package domestic

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"sync"

	"github.com/jackc/pgx/v5"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const queueTypeBuild int16 = 1
const queueTypeResearch int16 = 2

// PGStore persists domestic state (spec/db/003_domestic.sql).
type PGStore struct {
	Pool          *pgxpool.Pool
	queueMu       sync.Mutex
	queueBound    bool
	queueIdentity *queueIdentity
	queueErr      error
}

// NewPGStore wraps a pool.
func NewPGStore(p *pgxpool.Pool) *PGStore { return &PGStore{Pool: p} }

type buildPayload struct {
	Slot   string `json:"slot"`
	CfgID  int32  `json:"cfg_id"`
	Target int32  `json:"target"`
	// Existing rows have an estimated start_at, so only trust it with this marker.
	HasStartedAt bool `json:"has_started_at,omitempty"`
}

type researchPayload struct {
	TID          int32 `json:"tid"`
	Target       int32 `json:"target"`
	HasStartedAt bool  `json:"has_started_at,omitempty"`
}

// SaveCity writes wallet snapshot, buildings, and pending build queue rows.
func (p *PGStore) SaveCity(ctx context.Context, sid int32, c *CityState, cat map[int32]BuildingSpec, now time.Time) error {
	return p.saveCity(ctx, sid, c, cat, now, nil, false)
}

// saveCity holds the authoritative wallet row lock through the local operation.
func (p *PGStore) saveCity(ctx context.Context, sid int32, c *CityState, cat map[int32]BuildingSpec, now time.Time, mutate func(*CityState) error, create bool) error {
	return p.saveCityWithWorld(ctx, sid, c, cat, now, mutate, create, nil)
}

func (p *PGStore) saveCityWithWorld(ctx context.Context, sid int32, c *CityState, cat map[int32]BuildingSpec, now time.Time, mutate func(*CityState) error, create bool, insertWorld NewCityWorldParticipant) error {
	return p.saveCityInTx(ctx, sid, c, cat, now, func(work *CityState, _ pgx.Tx) error {
		if mutate != nil {
			return mutate(work)
		}
		return nil
	}, create, insertWorld)
}

func (p *PGStore) saveCityInTx(ctx context.Context, sid int32, c *CityState, cat map[int32]BuildingSpec, now time.Time, mutate func(*CityState, pgx.Tx) error, create bool, insertWorld NewCityWorldParticipant) error {
	if c == nil || c.PlayerID == 0 {
		return errors.New("domestic: city missing player_id")
	}
	if insertWorld != nil && (!create || c.ID != 0) {
		return ErrAtomicCityCreation
	}
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	work := cloneCity(c)
	if create {
		if _, err := reconcileWallet(c.Wallet, Resources{}, Resources{}); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO player_wallet (server_id,player_id,food,wood,iron,stone,gold,updated_at)
 VALUES ($1,$2,$3,$4,$5,$6,0,$7) ON CONFLICT DO NOTHING`, sid, c.PlayerID, c.Wallet.Food, c.Wallet.Wood, c.Wallet.Iron, c.Wallet.Stone, now)
		if err != nil {
			return err
		}
	}

	var authoritative Resources
	var authoritativeGold int64
	err = tx.QueryRow(ctx, `SELECT food,wood,stone,iron,gold FROM player_wallet WHERE server_id=$1 AND player_id=$2 FOR UPDATE`, sid, c.PlayerID).Scan(&authoritative.Food, &authoritative.Wood, &authoritative.Stone, &authoritative.Iron, &authoritativeGold)
	if err != nil {
		return err
	}
	if _, err := reconcileWallet(authoritative, Resources{}, Resources{}); err != nil {
		return err
	}
	if insertWorld != nil {
		work.ID, err = insertWorld(ctx, tx)
		if err != nil {
			return err
		}
		if work.ID <= 0 {
			return ErrAtomicCityCreation
		}
	}
	if err := loadProductionCheckpoint(ctx, tx, sid, work, create, now); err != nil {
		return err
	}
	if c.walletSaved {
		authoritative, err = reconcileWallet(authoritative, c.Wallet, c.walletBase)
		if err != nil {
			return err
		}
	}
	work.Wallet = authoritative
	localGold := int64(0)
	if c.goldSaved {
		localGold = c.Gold - c.goldBase
	}
	if localGold > 0 && authoritativeGold > (1<<62)-localGold {
		return ErrInsufficientRes
	}
	work.Gold = authoritativeGold + localGold
	if mutate != nil {
		if err = mutate(work, tx); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE player_wallet SET food=$3,wood=$4,stone=$5,iron=$6,updated_at=$7,gold=$8 WHERE server_id=$1 AND player_id=$2`, sid, c.PlayerID, work.Wallet.Food, work.Wallet.Wood, work.Wallet.Stone, work.Wallet.Iron, now, work.Gold)
	if err != nil {
		return err
	}
	if err := saveProductionCheckpoint(ctx, tx, sid, work); err != nil {
		return err
	}
	if err := saveCivic(ctx, tx, sid, work, now); err != nil {
		return err
	}
	original := c
	c = work

	_, err = tx.Exec(ctx, `DELETE FROM city_building WHERE server_id=$1 AND city_id=$2`, sid, c.ID)
	if err != nil {
		return err
	}
	finishBySlot := activeFinishBySlot(c)
	for slot, inst := range c.Buildings {
		var finish *time.Time
		if t, ok := finishBySlot[slot]; ok {
			finish = &t
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO city_building (server_id, city_id, slot_key, building_cfg_id, level, upgrade_finish_at)
			VALUES ($1,$2,$3,$4,$5,$6)`,
			sid, c.ID, slot, inst.CfgID, inst.Level, finish)
		if err != nil {
			return err
		}
	}

	_, err = tx.Exec(ctx, `
		DELETE FROM work_queue
		WHERE server_id=$1 AND city_id=$2 AND queue_type=$3 AND status IN (0,1)`,
		sid, c.ID, queueTypeBuild)
	if err != nil {
		return err
	}
	for _, job := range c.BuildJobs {
		if job.Status != QueueWaiting && job.Status != QueueActive {
			continue
		}
		pl, err := json.Marshal(buildPayload{Slot: job.Slot, CfgID: job.CfgID, Target: job.Target, HasStartedAt: !job.StartedAt.IsZero()})
		if err != nil {
			return err
		}
		start := jobStartAt(cat, job)
		_, err = tx.Exec(ctx, `
			INSERT INTO work_queue (
				server_id, queue_id, player_id, city_id, queue_type, payload, start_at, finish_at, status
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			sid, job.ID, c.PlayerID, c.ID, queueTypeBuild, pl, start, job.FinishAt, int16(job.Status))
		if err != nil {
			return err
		}
	}

	if _, err = tx.Exec(ctx, `DELETE FROM work_queue
		WHERE server_id=$1 AND player_id=$2 AND queue_type=$3 AND city_id=$4 AND status IN (0,1)`,
		sid, c.PlayerID, queueTypeResearch, c.ID); err != nil {
		return err
	}
	if c.ResearchJob != nil && c.ResearchJob.CityID == c.ID {
		pl, err := json.Marshal(researchPayload{
			TID: c.ResearchJob.TID, Target: c.ResearchJob.Target, HasStartedAt: !c.ResearchJob.StartedAt.IsZero(),
		})
		if err != nil {
			return err
		}
		start := c.ResearchJob.StartedAt
		if start.IsZero() {
			start = c.ResearchJob.FinishAt
		}
		_, err = tx.Exec(ctx, `INSERT INTO work_queue (
			server_id, queue_id, player_id, city_id, queue_type, payload, start_at, finish_at, status
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			sid, c.ResearchJob.ID, c.PlayerID, c.ID, queueTypeResearch, pl, start, c.ResearchJob.FinishAt, int16(c.ResearchJob.Status))
		if err != nil {
			return err
		}
	}
	for tid, level := range c.Research {
		if _, err = tx.Exec(ctx, `INSERT INTO player_research(server_id,player_id,tech_cfg_id,level)
			VALUES($1,$2,$3,$4) ON CONFLICT (server_id,player_id,tech_cfg_id)
			DO UPDATE SET level=GREATEST(player_research.level, EXCLUDED.level)`,
			sid, c.PlayerID, tid, level); err != nil {
			return err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	c.walletBase, c.walletSaved = c.Wallet, true
	c.goldBase, c.goldSaved = c.Gold, true
	*original = *c
	return nil
}

// LoadCity restores wallet, buildings, and build queue for one city.
func (p *PGStore) LoadCity(ctx context.Context, sid int32, cityID, playerID int64) (*CityState, error) {
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var w Resources
	var gold int64
	err = tx.QueryRow(ctx, `SELECT food,wood,iron,stone,gold FROM player_wallet
 WHERE server_id=$1 AND player_id=$2 FOR UPDATE`, sid, playerID).Scan(&w.Food, &w.Wood, &w.Iron, &w.Stone, &gold)
	if err != nil {
		return nil, err
	}
	if _, err := reconcileWallet(w, Resources{}, Resources{}); err != nil {
		return nil, err
	}
	c := &CityState{ID: cityID, PlayerID: playerID, Wallet: w, Gold: gold, Buildings: make(map[string]*BuildingInstance)}
	if err := loadCityName(ctx, tx, sid, cityID, c); err != nil {
		return nil, err
	}
	if err := loadCivic(ctx, tx, sid, cityID, c); err != nil {
		return nil, err
	}
	if err := loadProductionCheckpoint(ctx, tx, sid, c, false, time.Time{}); err != nil {
		return nil, err
	}

	rows, err := tx.Query(ctx, `
		SELECT slot_key, building_cfg_id, level FROM city_building
		WHERE server_id=$1 AND city_id=$2`, sid, cityID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var slot string
		var inst BuildingInstance
		if err := rows.Scan(&slot, &inst.CfgID, &inst.Level); err != nil {
			return nil, err
		}
		c.Buildings[slot] = &inst
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	qrows, err := tx.Query(ctx, `
		SELECT queue_id, payload, start_at, finish_at, status FROM work_queue
		WHERE server_id=$1 AND city_id=$2 AND queue_type=$3 AND status IN (0,1)
		ORDER BY finish_at`, sid, cityID, queueTypeBuild)
	if err != nil {
		return nil, err
	}
	defer qrows.Close()
	var maxID int64
	for qrows.Next() {
		var id int64
		var raw []byte
		var start, finish time.Time
		var st int16
		if err := qrows.Scan(&id, &raw, &start, &finish, &st); err != nil {
			return nil, err
		}
		var pl buildPayload
		if err := json.Unmarshal(raw, &pl); err != nil {
			return nil, err
		}
		if !pl.HasStartedAt {
			start = time.Time{}
		}
		c.BuildJobs = append(c.BuildJobs, &BuildJob{
			ID: id, Slot: pl.Slot, CfgID: pl.CfgID, Target: pl.Target,
			Status: QueueStatus(st), StartedAt: start, FinishAt: finish,
		})
		if id > maxID {
			maxID = id
		}
	}
	if err := qrows.Err(); err != nil {
		return nil, err
	}
	if err := loadResearchLevels(ctx, tx, sid, c); err != nil {
		return nil, err
	}
	jrows, err := tx.Query(ctx, `SELECT queue_id, city_id, payload, start_at, finish_at, status FROM work_queue
		WHERE server_id=$1 AND player_id=$2 AND queue_type=$3 AND status IN (0,1)
		ORDER BY finish_at LIMIT 1`, sid, playerID, queueTypeResearch)
	if err != nil {
		return nil, err
	}
	defer jrows.Close()
	for jrows.Next() {
		var id, cityID int64
		var raw []byte
		var start, finish time.Time
		var st int16
		if err := jrows.Scan(&id, &cityID, &raw, &start, &finish, &st); err != nil {
			return nil, err
		}
		var pl researchPayload
		if err := json.Unmarshal(raw, &pl); err != nil {
			return nil, err
		}
		c.ResearchJob = &ResearchJob{ID: id, CityID: cityID, TID: pl.TID, Target: pl.Target, Status: QueueStatus(st), FinishAt: finish}
		if pl.HasStartedAt && start.Before(finish) {
			c.ResearchJob.StartedAt = start
		}
		if id > maxID {
			maxID = id
		}
	}
	if err := jrows.Err(); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	c.walletBase, c.walletSaved = c.Wallet, true
	c.goldBase, c.goldSaved = c.Gold, true
	c.nextJobID = maxID
	return c, nil
}

func loadResearchLevels(ctx context.Context, tx pgx.Tx, sid int32, c *CityState) error {
	rows, err := tx.Query(ctx, `SELECT tech_cfg_id, level FROM player_research
		WHERE server_id=$1 AND player_id=$2`, sid, c.PlayerID)
	if err != nil {
		return err
	}
	defer rows.Close()
	c.Research = make(map[int32]int32)
	for rows.Next() {
		var tid, level int32
		if err := rows.Scan(&tid, &level); err != nil {
			return err
		}
		c.Research[tid] = level
	}
	return rows.Err()
}

func activeFinishBySlot(c *CityState) map[string]time.Time {
	out := make(map[string]time.Time)
	for _, j := range c.BuildJobs {
		if j.Status == QueueActive {
			out[j.Slot] = j.FinishAt
		}
	}
	return out
}

func jobStartAt(cat map[int32]BuildingSpec, job *BuildJob) time.Time {
	if !job.StartedAt.IsZero() {
		return job.StartedAt
	}
	sp, ok := cat[job.CfgID]
	if !ok {
		return job.FinishAt
	}
	dur := upDur(sp, job.Target)
	start := job.FinishAt.Add(-dur)
	if start.After(job.FinishAt) {
		return job.FinishAt
	}
	return start
}

// Both snapshots are nonnegative; reject overflow and concurrent overspend.
func reconcileWallet(current, local, base Resources) (Resources, error) {
	a, b, d := []*int64{&current.Food, &current.Wood, &current.Stone, &current.Iron}, []int64{local.Food, local.Wood, local.Stone, local.Iron}, []int64{base.Food, base.Wood, base.Stone, base.Iron}
	for i, v := range a {
		if b[i] < 0 || d[i] < 0 || *v < 0 {
			return Resources{}, ErrInsufficientRes
		}
		delta := b[i] - d[i]
		if (delta > 0 && *v > math.MaxInt64-delta) || (delta < 0 && *v < -delta) {
			return Resources{}, ErrInsufficientRes
		}
		*v += delta
	}
	return current, nil
}

func loadCityName(ctx context.Context, tx pgx.Tx, sid int32, cityID int64, c *CityState) error {
	return tx.QueryRow(ctx, `SELECT name FROM player_city WHERE server_id=$1 AND city_id=$2`, sid, cityID).Scan(&c.Name)
}

func loadCivic(ctx context.Context, tx pgx.Tx, sid int32, cityID int64, c *CityState) error {
	err := tx.QueryRow(ctx, `SELECT population,morale,tax_rate,work_rate,last_civic_at,pop_remainder,tax_remainder,
		wall_trap,wall_stakes,wall_tower,wall_log,wall_rock
		FROM city_civic WHERE server_id=$1 AND city_id=$2`, sid, cityID).
		Scan(&c.Civic.Population, &c.Civic.Morale, &c.Civic.TaxRate, &c.Civic.WorkRate,
			&c.Civic.LastCivicAt, &c.Civic.popRemainder, &c.Civic.taxRemainder,
			&c.Wall[0], &c.Wall[1], &c.Wall[2], &c.Wall[3], &c.Wall[4])
	if errors.Is(err, pgx.ErrNoRows) {
		ensureCivic(c, time.Now())
		return nil
	}
	return err
}

func saveCivic(ctx context.Context, tx pgx.Tx, sid int32, c *CityState, now time.Time) error {
	ensureCivic(c, now)
	_, err := tx.Exec(ctx, `INSERT INTO city_civic(server_id,city_id,population,morale,tax_rate,work_rate,last_civic_at,pop_remainder,tax_remainder,wall_trap,wall_stakes,wall_tower,wall_log,wall_rock)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		ON CONFLICT (server_id,city_id) DO UPDATE SET population=EXCLUDED.population,morale=EXCLUDED.morale,
		tax_rate=EXCLUDED.tax_rate,work_rate=EXCLUDED.work_rate,last_civic_at=EXCLUDED.last_civic_at,
		pop_remainder=EXCLUDED.pop_remainder,tax_remainder=EXCLUDED.tax_remainder,
		wall_trap=EXCLUDED.wall_trap,wall_stakes=EXCLUDED.wall_stakes,wall_tower=EXCLUDED.wall_tower,
		wall_log=EXCLUDED.wall_log,wall_rock=EXCLUDED.wall_rock`,
		sid, c.ID, c.Civic.Population, c.Civic.Morale, c.Civic.TaxRate, c.Civic.WorkRate,
		c.Civic.LastCivicAt, c.Civic.popRemainder, c.Civic.taxRemainder,
		c.Wall[0], c.Wall[1], c.Wall[2], c.Wall[3], c.Wall[4])
	return err
}

func (p *PGStore) renameCity(ctx context.Context, sid int32, cityID, playerID int64, name string) error {
	tag, err := p.Pool.Exec(ctx, `UPDATE player_city SET name=$3 WHERE server_id=$1 AND city_id=$2 AND player_id=$4`,
		sid, cityID, name, playerID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrCityNotFound
	}
	return nil
}
