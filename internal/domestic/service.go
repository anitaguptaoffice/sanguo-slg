package domestic

import (
	"context"
	"errors"
	"math"
	"math/big"
	"sort"
	"sync"
	"time"
)

var (
	ErrCityNotFound      = errors.New("domestic: city not found")
	ErrUnknownBuilding   = errors.New("domestic: unknown building_cfg_id")
	ErrInsufficientRes   = errors.New("domestic: insufficient resources")
	ErrJobNotFound       = errors.New("domestic: build job not found")
	ErrInvalidUpgrade    = errors.New("domestic: invalid upgrade target")
	ErrPrereqMainHall    = errors.New("domestic: building level exceeds main hall")
	ErrPrereqBarracks    = errors.New("domestic: barracks requires main hall level 2")
	ErrPrereqWall        = errors.New("domestic: wall requires main hall level 3")
	ErrPrereqMainHallLow = errors.New("domestic: main hall level below other buildings")
	ErrPrereqBuilding    = errors.New("domestic: required building level missing")
	ErrBuildingMaxLevel  = errors.New("domestic: building already at max level")
	ErrCannotDemolish    = errors.New("domestic: cannot demolish this building")
	ErrUnknownTechnic    = errors.New("domestic: unknown technic")
	ErrResearchBusy      = errors.New("domestic: academy research already active")
	ErrTechnicPrereq     = errors.New("domestic: technic prerequisite missing")
)

const (
	whCapBase, whCapPerLvl        = 50000, 25000
	prodBonus, costGrow, timeGrow = 0.05, 1.60, 1.50
	buildSlots                    = 1
	offlineCap                    = 24 * time.Hour
	mainHallID                    = 1
)

type QueueStatus int8

const (
	QueueWaiting QueueStatus = 0
	QueueActive  QueueStatus = 1
	QueueDone    QueueStatus = 2
)

type Resources struct{ Food, Wood, Stone, Iron int64 }

func (a *Resources) Sub(b Resources) bool {
	if a.Food < b.Food || a.Wood < b.Wood || a.Stone < b.Stone || a.Iron < b.Iron {
		return false
	}
	a.Food, a.Wood, a.Stone, a.Iron = a.Food-b.Food, a.Wood-b.Wood, a.Stone-b.Stone, a.Iron-b.Iron
	return true
}

type BuildingSpec struct {
	ID          int32
	BaseTimeSec int64
	BaseCost    Resources
	ProdPerHour int64
	ProdRes     int8 // ProdRes 0..3, ProdPerHour 0 = non-producer
}

func DefaultCatalog() map[int32]BuildingSpec {
	return map[int32]BuildingSpec{
		1: {1, 60, Resources{200, 200, 100, 50}, 0, 0},
		2: {2, 45, Resources{50, 150, 30, 0}, 120, 0},
		3: {3, 45, Resources{50, 100, 50, 0}, 100, 1},
		4: {4, 50, Resources{80, 80, 100, 0}, 80, 2},
		5: {5, 55, Resources{100, 80, 80, 50}, 60, 3},
		6: {6, 90, Resources{150, 200, 150, 100}, 0, 0},
		7: {7, 120, Resources{100, 100, 300, 150}, 0, 0},
	}
}

// FullCatalog is the R2-S1 20-building runtime catalog. DefaultCatalog stays
// the frozen seven-building fresh-template contract used by older fixtures.
func FullCatalog() map[int32]BuildingSpec {
	cat := DefaultCatalog()
	for id, spec := range map[int32]BuildingSpec{
		8:  {8, 100, Resources{120, 180, 80, 40}, 0, 0},
		9:  {9, 95, Resources{160, 160, 120, 80}, 0, 0},
		10: {10, 70, Resources{100, 120, 60, 20}, 0, 0},
		11: {11, 85, Resources{140, 160, 90, 40}, 0, 0},
		12: {12, 80, Resources{120, 150, 100, 30}, 0, 0},
		13: {13, 110, Resources{100, 140, 180, 160}, 0, 0},
		14: {14, 105, Resources{110, 170, 140, 110}, 0, 0},
		15: {15, 115, Resources{150, 180, 100, 90}, 0, 0},
		16: {16, 75, Resources{90, 200, 120, 50}, 0, 0},
		17: {17, 130, Resources{160, 150, 120, 60}, 0, 0},
		18: {18, 100, Resources{120, 140, 90, 40}, 0, 0},
		19: {19, 90, Resources{100, 120, 220, 60}, 0, 0},
		20: {20, 40, Resources{60, 80, 40, 0}, 0, 0},
	} {
		cat[id] = spec
	}
	return cat
}

type BuildingInstance struct{ CfgID, Level int32 }
type BuildJob struct {
	ID            int64
	Slot          string
	CfgID, Target int32
	Status        QueueStatus
	StartedAt     time.Time
	FinishAt      time.Time
}
type CityState struct {
	ID                int64
	PlayerID          int64
	Name              string
	Gold              int64
	OfficeProdPct     int64
	OfficeBuildPct    int64
	OfficeResearchPct int64
	Wall              [5]int32
	goldBase          int64
	goldSaved         bool
	Civic             CivicState
	Wallet            Resources
	LastSettleAt      time.Time
	Buildings         map[string]*BuildingInstance
	BuildJobs         []*BuildJob
	Research          map[int32]int32
	ResearchJob       *ResearchJob
	walletBase        Resources
	walletSaved       bool
	nextJobID         int64
	// Resource-nanoseconds modulo one hour; cloned with the transactional city.
	// Persistence requires the separate production checkpoint contract.
	productionRemainder [4]int64
}
type UpgradeResult struct {
	JobID      int64
	StartedAt  time.Time
	FinishAt   time.Time
	Wallet     Resources
	InProgress bool
}

// DemolishResult reports one downgrade or removal.
type DemolishResult struct {
	Slot    string
	CfgID   int32
	Level   int32
	Removed bool
	Refund  Resources
	Wallet  Resources
}

// DemolishBuilding downgrades one building by one level, refunding 25% of the
// removed level's cost. A level-1 non-hall building is removed entirely.
func (h *Hub) DemolishBuilding(ctx context.Context, cityID int64, slot string) (res DemolishResult, err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	err = h.updateCityLocked(ctx, cityID, func(c *CityState) error {
		h.settle(ctx, c)
		for _, job := range c.BuildJobs {
			if job.Slot == slot && (job.Status == QueueWaiting || job.Status == QueueActive) {
				return ErrInvalidUpgrade
			}
		}
		inst := slotB(c, slot)
		if inst == nil {
			return ErrUnknownBuilding
		}
		if inst.CfgID == mainHallID && inst.Level <= 1 {
			return ErrCannotDemolish
		}
		sp, ok := h.cat[inst.CfgID]
		if !ok {
			return ErrUnknownBuilding
		}
		cost := upCost(sp, inst.Level)
		refund := Resources{
			Food:  cost.Food * 25 / 100,
			Wood:  cost.Wood * 25 / 100,
			Stone: cost.Stone * 25 / 100,
			Iron:  cost.Iron * 25 / 100,
		}
		res = DemolishResult{Slot: slot, CfgID: inst.CfgID, Level: inst.Level, Refund: refund}
		if inst.Level <= 1 {
			delete(c.Buildings, slot)
			res.Removed = true
			res.Level = 0
		} else {
			inst.Level--
			res.Level = inst.Level
		}
		w := c.Wallet
		w.Food += refund.Food
		w.Wood += refund.Wood
		w.Stone += refund.Stone
		w.Iron += refund.Iron
		c.Wallet = w
		res.Wallet = w
		return nil
	})
	if err != nil {
		return DemolishResult{}, err
	}
	return res, nil
}

func mainHallLvl(c *CityState) int32 {
	for _, b := range c.Buildings {
		if b != nil && b.CfgID == mainHallID {
			return b.Level
		}
	}
	return 0
}

// settleProduction keeps the historical signature for pure callers without
// field bonuses.
func settleProduction(c *CityState, cat map[int32]BuildingSpec, now time.Time) {
	settleProductionWithBonus(c, cat, now, [4]int64{})
}

// settleProductionWithBonus applies owned-field percentages on top of the
// building rates. Percent order is food, wood, stone, iron.
func settleProductionWithBonus(c *CityState, cat map[int32]BuildingSpec, now time.Time, fieldBonus [4]int64) {
	// Invalid wallets must not mint capped credit via an overflowing cap-balance.
	// Store-backed callers reject them; the pure calculation leaves them untouched.
	if c.Wallet.Food < 0 || c.Wallet.Wood < 0 || c.Wallet.Stone < 0 || c.Wallet.Iron < 0 {
		return
	}
	if c.LastSettleAt.IsZero() {
		c.LastSettleAt = now
		return
	}
	el := now.Sub(c.LastSettleAt)
	if el > offlineCap {
		el = offlineCap
	}
	if el <= 0 {
		return
	}
	mh := mainHallLvl(c)
	cap := productionStorageCapacity(c)
	earned := hourlyProduction(c, cat, mh, fieldBonus)
	elapsed, denominator := big.NewInt(int64(el)), big.NewInt(int64(time.Hour))
	wallet := []*int64{&c.Wallet.Food, &c.Wallet.Wood, &c.Wallet.Stone, &c.Wallet.Iron}
	for i, balance := range wallet {
		if *balance >= cap {
			c.productionRemainder[i] = 0 // Never bank production while storage is full.
			continue                     // Preserve rewards above the production cap, including MaxInt64.
		}
		earned[i].Mul(&earned[i], elapsed)
		earned[i].Add(&earned[i], big.NewInt(c.productionRemainder[i]))
		var whole, remainder big.Int
		whole.QuoRem(&earned[i], denominator, &remainder)
		if whole.Cmp(big.NewInt(cap-*balance)) >= 0 {
			*balance, c.productionRemainder[i] = cap, 0
		} else {
			*balance += whole.Int64()
			c.productionRemainder[i] = remainder.Int64()
		}
	}
	c.LastSettleAt = now
}

func hourlyProduction(c *CityState, cat map[int32]BuildingSpec, hallLevel int32, resourceBonus [4]int64) [4]big.Int {
	bonus := 1.0
	if hallLevel > 1 {
		bonus += prodBonus * float64(hallLevel-1)
	}
	var rates [4]big.Int
	for _, inst := range c.Buildings {
		if inst == nil {
			continue
		}
		sp, ok := cat[inst.CfgID]
		if !ok || sp.ProdPerHour < 1 || inst.Level < 1 || sp.ProdRes < 0 || sp.ProdRes >= 4 {
			continue
		}
		// Preserve the floor for each building and accumulate exactly before applying city modifiers.
		rate, _ := new(big.Float).SetFloat64(math.Floor(float64(sp.ProdPerHour) * float64(inst.Level) * bonus)).Int(nil)
		rates[sp.ProdRes].Add(&rates[sp.ProdRes], rate)
	}
	workRate := EffectiveWorkRate(c)
	for i := range rates {
		if resourceBonus[i] > 0 {
			rates[i].Mul(&rates[i], big.NewInt(100+resourceBonus[i]))
			rates[i].Quo(&rates[i], big.NewInt(100))
		}
		if workRate < 100 {
			rates[i].Mul(&rates[i], big.NewInt(int64(workRate)))
			rates[i].Quo(&rates[i], big.NewInt(100))
		}
	}
	return rates
}

func slotB(c *CityState, slot string) *BuildingInstance {
	if c.Buildings == nil {
		c.Buildings = make(map[string]*BuildingInstance)
	}
	return c.Buildings[slot]
}

func ValidateUpgrade(c *CityState, cat map[int32]BuildingSpec, slot string, cfgID, tgt int32) error {
	if _, ok := cat[cfgID]; !ok {
		return ErrUnknownBuilding
	}
	if tgt < 1 {
		return ErrInvalidUpgrade
	}
	inst := slotB(c, slot)
	cur := int32(0)
	if inst != nil {
		if inst.CfgID != cfgID {
			return ErrInvalidUpgrade
		}
		cur = inst.Level
	}
	if tgt != cur+1 {
		return ErrInvalidUpgrade
	}
	def, hasDef := DefaultBuildingTree()[cfgID]
	if hasDef {
		if tgt > def.MaxLevel {
			return ErrBuildingMaxLevel
		}
		row := def.Level(tgt)
		if row == nil {
			return ErrBuildingMaxLevel
		}
		mh := mainHallLvl(c)
		if cfgID != mainHallID && row.HallLevel > 0 && mh < row.HallLevel {
			return ErrPrereqMainHall
		}
		for _, req := range row.Prereqs {
			if buildingLevel(c, req.CfgID) < req.Level {
				return ErrPrereqBuilding
			}
		}
	}
	if cfgID == mainHallID {
		for _, b := range c.Buildings {
			if b.CfgID != mainHallID && b.Level > tgt {
				return ErrPrereqMainHallLow
			}
		}
	}
	return nil
}

func upCost(sp BuildingSpec, lvl int32) Resources {
	if def, ok := DefaultBuildingTree()[sp.ID]; ok {
		if row := def.Level(lvl); row != nil {
			return row.Cost
		}
	}
	e := math.Pow(costGrow, float64(lvl-1))
	s := func(v int64) int64 { return int64(math.Floor(float64(v) * e)) }
	c := sp.BaseCost
	return Resources{s(c.Food), s(c.Wood), s(c.Stone), s(c.Iron)}
}
func upDurFor(c *CityState, sp BuildingSpec, lvl int32) time.Duration {
	d := upDur(sp, lvl)
	pct := TechnicBonus(c, "build_speed_pct") + c.OfficeBuildPct
	if pct > 0 {
		if pct > 90 {
			pct = 90
		}
		d = d * time.Duration(100-pct) / 100
		if d < time.Second {
			d = time.Second
		}
	}
	return d
}

func upDur(sp BuildingSpec, lvl int32) time.Duration {
	if def, ok := DefaultBuildingTree()[sp.ID]; ok {
		if row := def.Level(lvl); row != nil {
			return time.Duration(row.TimeSec) * time.Second
		}
	}
	sec := int64(math.Floor(float64(sp.BaseTimeSec) * math.Pow(timeGrow, float64(lvl-1))))
	return time.Duration(sec) * time.Second
}

func startUpgrade(c *CityState, cat map[int32]BuildingSpec, now time.Time, slot string, cfgID int32) (UpgradeResult, *BuildJob, error) {
	return startUpgradeWithAllocator(c, cat, now, slot, cfgID, func() (int64, error) { c.nextJobID++; return c.nextJobID, nil })
}

func startUpgradeWithAllocator(c *CityState, cat map[int32]BuildingSpec, now time.Time, slot string, cfgID int32, allocate func() (int64, error)) (UpgradeResult, *BuildJob, error) {
	sp, ok := cat[cfgID]
	if !ok {
		return UpgradeResult{}, nil, ErrUnknownBuilding
	}
	for _, pending := range c.BuildJobs {
		if pending.Slot == slot && (pending.Status == QueueWaiting || pending.Status == QueueActive) {
			return UpgradeResult{}, nil, ErrInvalidUpgrade
		}
	}
	inst := slotB(c, slot)
	tgt := int32(1)
	if inst != nil {
		tgt = inst.Level + 1
	}
	if err := ValidateUpgrade(c, cat, slot, cfgID, tgt); err != nil {
		return UpgradeResult{}, nil, err
	}
	cost := upCost(sp, tgt)
	w := c.Wallet
	if !w.Sub(cost) {
		return UpgradeResult{}, nil, ErrInsufficientRes
	}
	id, err := allocate()
	if err != nil {
		return UpgradeResult{}, nil, err
	}
	c.Wallet = w
	job := &BuildJob{ID: id, Slot: slot, CfgID: cfgID, Target: tgt, Status: QueueWaiting}
	dur := upDurFor(c, sp, tgt)
	active, last := 0, time.Time{}
	for _, j := range c.BuildJobs {
		if j.Status == QueueActive {
			active++
		}
		if (j.Status == QueueWaiting || j.Status == QueueActive) && j.FinishAt.After(last) {
			last = j.FinishAt
		}
	}
	if active < buildSlots {
		job.Status = QueueActive
		job.StartedAt = now
		job.FinishAt = now.Add(dur)
	} else {
		if last.Before(now) {
			last = now
		}
		job.FinishAt = last.Add(dur)
	}
	c.BuildJobs = append(c.BuildJobs, job)
	return UpgradeResult{JobID: job.ID, StartedAt: job.StartedAt, FinishAt: job.FinishAt, Wallet: c.Wallet, InProgress: job.Status == QueueActive}, job, nil
}

func completeBuild(c *CityState, cat map[int32]BuildingSpec, jobID int64, now time.Time) (*BuildJob, error) {
	var job *BuildJob
	for _, j := range c.BuildJobs {
		if j.ID == jobID {
			job = j
			break
		}
	}
	if job == nil {
		return nil, ErrJobNotFound
	}
	if job.Status != QueueActive {
		return nil, ErrInvalidUpgrade
	}
	job.Status = QueueDone
	inst := slotB(c, job.Slot)
	if inst == nil {
		inst = &BuildingInstance{job.CfgID, 0}
		c.Buildings[job.Slot] = inst
	}
	inst.Level = job.Target
	active := 0
	for _, j := range c.BuildJobs {
		if j.Status == QueueActive {
			active++
		}
	}
	if active >= buildSlots {
		return nil, nil
	}
	for _, j := range c.BuildJobs {
		if j.Status != QueueWaiting {
			continue
		}
		sp, ok := cat[j.CfgID]
		if !ok {
			continue
		}
		j.Status = QueueActive
		j.StartedAt = now
		j.FinishAt = now.Add(upDurFor(c, sp, j.Target))
		return j, nil
	}
	return nil, nil
}

type schedEvent struct {
	due time.Time
	fn  func()
}
type scheduler struct {
	mu sync.Mutex
	q  []schedEvent
}

func (s *scheduler) add(due time.Time, fn func()) {
	s.mu.Lock()
	s.q = append(s.q, schedEvent{due, fn})
	sort.Slice(s.q, func(i, j int) bool { return s.q[i].due.Before(s.q[j].due) })
	s.mu.Unlock()
}
func (s *scheduler) poll(now time.Time) int {
	s.mu.Lock()
	var run []func()
	for len(s.q) > 0 && !s.q[0].due.After(now) {
		run = append(run, s.q[0].fn)
		s.q = s.q[1:]
	}
	s.mu.Unlock()
	for _, fn := range run {
		fn()
	}
	return len(run)
}

type Hub struct {
	mu          sync.Mutex
	sched       scheduler
	cat         map[int32]BuildingSpec
	cities      map[int64]*CityState
	now         func() time.Time
	store       *PGStore
	serverID    int32
	flushEvery  time.Duration
	lastFlush   time.Time
	troops      func(cityID int64) int64
	officeBonus func(ctx context.Context, serverID int32, cityID int64) (prod, build, research int64)
	fieldBonus  func(ctx context.Context, serverID int32, cityID int64) [4]int64
}

// UseFieldBonus installs the owned-field production bonus provider. Percent
// order is food, wood, stone, iron.
func (h *Hub) UseFieldBonus(provider func(ctx context.Context, serverID int32, cityID int64) [4]int64) {
	h.fieldBonus = provider
}

func (h *Hub) settle(ctx context.Context, c *CityState) {
	var bonus [4]int64
	if h.fieldBonus != nil {
		bonus = h.fieldBonus(ctx, h.serverID, c.ID)
	}
	troops := int64(0)
	if h.troops != nil {
		troops = h.troops(c.ID)
	}
	now := h.now()
	settleCivic(c, now, troops)
	settleProductionWithBonus(c, h.cat, now, productionBonuses(c, bonus))
}

func productionBonuses(c *CityState, bonus [4]int64) [4]int64 {
	bonus[0] += TechnicBonus(c, "food_pct")
	bonus[1] += TechnicBonus(c, "wood_pct")
	bonus[2] += TechnicBonus(c, "stone_pct")
	bonus[3] += TechnicBonus(c, "iron_pct")
	if c.OfficeProdPct > 0 {
		for i := range bonus {
			bonus[i] += c.OfficeProdPct
		}
	}
	return bonus
}

// ProductionRatesPerHour returns hourly output for a city snapshot, before storage limits and troop upkeep.
func (h *Hub) ProductionRatesPerHour(c *CityState, fieldBonus [4]int64) Resources {
	if c == nil {
		return Resources{}
	}
	rates := hourlyProduction(c, h.cat, mainHallLvl(c), productionBonuses(c, fieldBonus))
	var result [4]int64
	for i := range rates {
		if rates[i].IsInt64() {
			result[i] = rates[i].Int64()
		} else {
			result[i] = math.MaxInt64
		}
	}
	return Resources{Food: result[0], Wood: result[1], Stone: result[2], Iron: result[3]}
}

func NewHub(now func() time.Time) *Hub {
	return NewHubWithCatalog(now, DefaultCatalog())
}

// NewHubWithCatalog builds a hub with an explicit catalog; the production
// runtime passes FullCatalog while frozen fixtures keep DefaultCatalog.
func NewHubWithCatalog(now func() time.Time, catalog map[int32]BuildingSpec) *Hub {
	if now == nil {
		now = time.Now
	}
	return &Hub{cat: catalog, cities: make(map[int64]*CityState), now: now}
}

// UseStore enables PostgreSQL snapshots (optional). flushEvery<=0 defaults to 30s.
// UseOfficeBonus installs the招贤馆 office bonus provider.
func (h *Hub) UseOfficeBonus(provider func(ctx context.Context, serverID int32, cityID int64) (prod, build, research int64)) {
	h.officeBonus = provider
}

func (h *Hub) applyOffice(ctx context.Context, c *CityState) {
	if h == nil || c == nil || h.officeBonus == nil {
		return
	}
	c.OfficeProdPct, c.OfficeBuildPct, c.OfficeResearchPct = h.officeBonus(ctx, h.serverID, c.ID)
}

// UseTroopCount installs the ready-troop provider used for food upkeep.
func (h *Hub) UseTroopCount(provider func(cityID int64) int64) {
	h.troops = provider
}

func (h *Hub) UseStore(store *PGStore, serverID int32, flushEvery time.Duration) {
	h.store = store
	h.serverID = serverID
	if flushEvery <= 0 {
		flushEvery = 30 * time.Second
	}
	h.flushEvery = flushEvery
	if store != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, _ = store.bindQueueIdentity(ctx, serverID)
	}
}

// RegisterCity is the legacy memory-only registration port.
// Durable creation must use RegisterNewCity and propagate its error.
func (h *Hub) RegisterCity(c *CityState) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.store != nil {
		return ErrNewCityRegistrationRequired
	}
	if c == nil {
		return ErrCityNotFound
	}
	h.registerCityLocked(c)
	h.settle(context.Background(), c)
	return nil
}

// RegisterNewCity initializes a genuinely new city's durable checkpoint at the
// operation time. Call only after fresh world creation, never as load fallback.
func (h *Hub) RegisterNewCity(ctx context.Context, c *CityState) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c == nil || c.ID <= 0 {
		return ErrCityNotFound
	}
	if h.cities[c.ID] != nil {
		return ErrCityAlreadyRegistered
	}
	work, now := cloneCity(c), h.now()
	work.LastSettleAt, work.productionRemainder = now, [4]int64{}
	work.walletBase, work.walletSaved = Resources{}, false
	if _, err := reconcileWallet(work.Wallet, Resources{}, Resources{}); err != nil {
		return err
	}
	if h.store != nil {
		if err := h.store.saveCity(ctx, h.serverID, work, h.cat, now, nil, true); err != nil {
			return err
		}
	}
	*c = *work
	h.registerCityLocked(c)
	return nil
}

func (h *Hub) registerCityLocked(c *CityState) {
	if c.Buildings == nil {
		c.Buildings = make(map[string]*BuildingInstance)
	}
	if c.LastSettleAt.IsZero() {
		c.LastSettleAt = h.now()
	}
	h.cities[c.ID] = c
	h.rescheduleJobsLocked(c.ID, c)
}

// LoadCity loads state from PG and registers the city (re-schedules active build jobs).
func (h *Hub) LoadCity(ctx context.Context, cityID, playerID int64) (*CityState, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.store == nil {
		return nil, errors.New("domestic: persistence not configured")
	}
	c, err := h.store.LoadCity(ctx, h.serverID, cityID, playerID)
	if err != nil {
		return nil, err
	}
	h.registerCityLocked(c)
	return c, nil
}

func (h *Hub) rescheduleJobsLocked(cityID int64, c *CityState) {
	for _, j := range c.BuildJobs {
		if j.Status == QueueActive {
			h.sched.add(j.FinishAt, func() { h.onDone(cityID, j.ID) })
		}
	}
	if job := c.ResearchJob; job != nil && job.CityID == cityID && job.Status == QueueActive {
		h.sched.add(job.FinishAt, func() { h.onResearchDone(cityID, job.ID) })
	}
}

func (h *Hub) persistCity(cityID int64) {
	_, _ = h.SettleCity(context.Background(), cityID)
}

func (h *Hub) maybeFlushAll() {
	h.mu.Lock()
	if h.store == nil || h.flushEvery <= 0 {
		h.mu.Unlock()
		return
	}
	now := h.now()
	if !h.lastFlush.IsZero() && now.Sub(h.lastFlush) < h.flushEvery {
		h.mu.Unlock()
		return
	}
	h.lastFlush = now
	ids := make([]int64, 0, len(h.cities))
	for id, c := range h.cities {
		if c.PlayerID != 0 {
			ids = append(ids, id)
		}
	}
	h.mu.Unlock()
	for _, id := range ids {
		h.persistCity(id)
	}
}
func (h *Hub) onDone(cityID, jobID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	var next *BuildJob
	err := h.updateCityLocked(context.Background(), cityID, func(city *CityState) error {
		settleProduction(city, h.cat, h.now())
		var err error
		next, err = completeBuild(city, h.cat, jobID, h.now())
		return err
	})
	if err != nil {
		if !errors.Is(err, ErrCityNotFound) && !errors.Is(err, ErrJobNotFound) {
			h.sched.add(h.now().Add(time.Second), func() { h.onDone(cityID, jobID) })
		}
		return
	}
	if next != nil {
		h.sched.add(next.FinishAt, func() { h.onDone(cityID, next.ID) })
	}
}

// HasPendingBuildJob reports whether the city has a waiting or active build queue entry.
func HasPendingBuildJob(c *CityState) bool {
	return pickBuildSpeedupTarget(c) != nil
}

// ActiveUpgradeBySlot indexes active build jobs from a city snapshot.
func ActiveUpgradeBySlot(c *CityState) map[string]*BuildJob {
	active := make(map[string]*BuildJob)
	for _, job := range c.BuildJobs {
		if job.Status == QueueActive {
			active[job.Slot] = job
		}
	}
	return active
}

func pickBuildSpeedupTarget(c *CityState) *BuildJob {
	for _, j := range c.BuildJobs {
		if j.Status == QueueActive {
			return j
		}
	}
	var earliest *BuildJob
	for _, j := range c.BuildJobs {
		if j.Status != QueueWaiting {
			continue
		}
		if earliest == nil || j.FinishAt.Before(earliest.FinishAt) {
			earliest = j
		}
	}
	return earliest
}

type buildSpeedupOutcome struct {
	AppliedSec  int64
	JobID       int64
	CompleteNow bool
	ScheduleAt  time.Time
	Schedule    bool
}

func speedupBuildJob(c *CityState, now time.Time, sec int64) buildSpeedupOutcome {
	job := pickBuildSpeedupTarget(c)
	if job == nil || sec <= 0 {
		return buildSpeedupOutcome{}
	}
	remaining := job.FinishAt.Sub(now)
	if remaining < 0 {
		remaining = 0
	}
	applied := sec
	maxSec := int64(remaining / time.Second)
	if maxSec == 0 && remaining > 0 {
		maxSec = 1
	}
	if applied > maxSec {
		applied = maxSec
	}
	if applied <= 0 {
		return buildSpeedupOutcome{JobID: job.ID}
	}
	delta := time.Duration(applied) * time.Second
	oldFinish := job.FinishAt
	job.FinishAt = job.FinishAt.Add(-delta)
	if job.FinishAt.Before(now) {
		job.FinishAt = now
	}
	shift := oldFinish.Sub(job.FinishAt)
	for _, j := range c.BuildJobs {
		if j.Status == QueueDone || j == job {
			continue
		}
		if !j.FinishAt.Before(oldFinish) {
			j.FinishAt = j.FinishAt.Add(-shift)
			if j.FinishAt.Before(now) {
				j.FinishAt = now
			}
		}
	}
	out := buildSpeedupOutcome{AppliedSec: applied, JobID: job.ID}
	if job.Status == QueueActive {
		if !job.FinishAt.After(now) {
			out.CompleteNow = true
		} else {
			out.Schedule = true
			out.ScheduleAt = job.FinishAt
		}
	}
	return out
}

// ApplyBuildSpeedup shortens the active (or earliest waiting) build job by up to sec seconds.
// Returns seconds actually applied (0 if no pending build job).
func (h *Hub) ApplyBuildSpeedup(cityID int64, sec int64) int64 {
	if sec <= 0 {
		return 0
	}
	h.mu.Lock()
	var out buildSpeedupOutcome
	err := h.updateCityLocked(context.Background(), cityID, func(city *CityState) error {
		settleProduction(city, h.cat, h.now())
		out = speedupBuildJob(city, h.now(), sec)
		return nil
	})
	h.mu.Unlock()
	if err != nil {
		return 0
	}
	if out.AppliedSec <= 0 {
		return 0
	}
	if out.CompleteNow {
		h.onDone(cityID, out.JobID)
	} else if out.Schedule {
		h.sched.add(out.ScheduleAt, func() { h.onDone(cityID, out.JobID) })
	}
	return out.AppliedSec
}

func (h *Hub) StartBuildingUpgrade(cityID int64, slot string, cfgID int32) (UpgradeResult, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	var res UpgradeResult
	var job *BuildJob
	var err error
	if city := h.cities[cityID]; city != nil {
		h.applyOffice(context.Background(), city)
	}
	if h.store != nil {
		city := h.cities[cityID]
		if city == nil {
			return UpgradeResult{}, ErrCityNotFound
		}
		res, job, err = h.store.startBuildingUpgrade(context.Background(), h.serverID, city, h.cat, h.now(), slot, cfgID)
	} else {
		err = h.updateCityLocked(context.Background(), cityID, func(city *CityState) error {
			settleProduction(city, h.cat, h.now())
			res, job, err = startUpgrade(city, h.cat, h.now(), slot, cfgID)
			return err
		})
	}
	if err != nil {
		return UpgradeResult{}, err
	}
	if job.Status == QueueActive {
		h.sched.add(job.FinishAt, func() { h.onDone(cityID, job.ID) })
	}
	return res, nil
}

func (h *Hub) Tick() int {
	n := h.sched.poll(h.now())
	h.maybeFlushAll()
	return n
}
