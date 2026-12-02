package domestic

import "context"

// Warehouse building config ID from the R2 blueprint building tree.
const warehouseCfgID int32 = 16

// StorehouseCapacityBonus is the extra per-resource storage granted by one
// warehouse level. The legacy curve is level*(level+1)*5000.
func StorehouseCapacityBonus(level int32) int64 {
	if level <= 0 {
		return 0
	}
	return int64(level) * int64(level+1) * 5000
}

// StorehouseProtectionPercent is the bounded project policy for R2-S6: four
// percent per warehouse level, capped at sixty percent so at least forty
// percent of each resource remains lootable. R4-S3's raiding skill can reduce
// this percentage when player-city looting is implemented.
func StorehouseProtectionPercent(level int32) int32 {
	if level <= 0 {
		return 0
	}
	pct := level * 4
	if pct > 60 {
		pct = 60
	}
	return pct
}

// StorehouseLevel returns the single warehouse level of a city.
func StorehouseLevel(c *CityState) int32 {
	if c == nil {
		return 0
	}
	var level int32
	for _, b := range c.Buildings {
		if b != nil && b.CfgID == warehouseCfgID && b.Level > level {
			level = b.Level
		}
	}
	return level
}

// StorehouseProtected returns the amount of each resource protected from
// looting at the city's current warehouse level.
func StorehouseProtected(wallet Resources, level int32) Resources {
	pct := StorehouseProtectionPercent(level)
	if pct <= 0 {
		return Resources{}
	}
	protected := func(amount int64) int64 {
		return amount/100*int64(pct) + amount%100*int64(pct)/100
	}
	return Resources{Food: protected(wallet.Food), Wood: protected(wallet.Wood),
		Stone: protected(wallet.Stone), Iron: protected(wallet.Iron)}
}

func productionStorageCapacity(c *CityState) int64 {
	capacity := int64(whCapBase) + whCapPerLvl*int64(mainHallLvl(c)) + StorehouseCapacityBonus(StorehouseLevel(c))
	if pct := TechnicBonus(c, "storage_pct"); pct > 0 {
		capacity = capacity * (100 + pct) / 100
	}
	return capacity
}

// StorehouseView is the warehouse panel snapshot.
type StorehouseView struct {
	Level               int32
	CapacityBonus       int64
	CapacityPerResource int64
	ProtectionPercent   int32
	Protected           Resources
	Wallet              Resources
}

// Storehouse reads the warehouse level, capacity bonus and protected amounts
// from one committed Hub snapshot.
func (h *Hub) Storehouse(ctx context.Context, cityID int64) (StorehouseView, error) {
	if h == nil {
		return StorehouseView{}, ErrCityNotFound
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	c := h.cities[cityID]
	if c == nil {
		return StorehouseView{}, ErrCityNotFound
	}
	level := StorehouseLevel(c)
	return StorehouseView{
		Level:               level,
		CapacityBonus:       StorehouseCapacityBonus(level),
		CapacityPerResource: productionStorageCapacity(c),
		ProtectionPercent:   StorehouseProtectionPercent(level),
		Protected:           StorehouseProtected(c.Wallet, level),
		Wallet:              c.Wallet,
	}, nil
}
