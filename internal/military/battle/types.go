package battle

// TroopType matches spec/rules combat troop keys.
type TroopType string

const (
	TroopInfantry TroopType = "infantry"
	TroopCavalry  TroopType = "cavalry"
	TroopArcher   TroopType = "archer"
	TroopSiege    TroopType = "siege"
)

// AllTroopTypes is a stable iteration order for reports and tests.
var AllTroopTypes = []TroopType{
	TroopInfantry, TroopCavalry, TroopArcher, TroopSiege,
}

// Army is one side's snapshot at battle start (spec/rules combat.md §3).
type Army struct {
	Troops    map[TroopType]int
	HeroLevel int
	// HeroForce and HeroIntel feed the R1-S4 attack/defense multipliers.
	HeroForce int32
	HeroIntel int32
	// R2-S3 academy bonuses in percent.
	TechAttackPct  int32
	TechDefensePct int32
	Morale         float64
	// Tactics is the optional drill-ground preset per troop role.
	Tactics map[TroopType]Tactic
	// Units is the optional twelve-unit breakdown. When present, R3-S1 fights
	// per unit_cfg_id instead of aggregating into four roles.
	Units map[int32]int
	// UnitTactics is the optional drill-ground preset per unit_cfg_id.
	UnitTactics map[int32]Tactic
	// Defenses are city wall structures (R3-S1). They act last each round.
	Defenses []WallGroup
}

// BattleInput is the pure-function input; IDs break speed ties (§6).
type BattleInput struct {
	BattleID   string
	AttackerID string
	DefenderID string
	Attacker   Army
	Defender   Army
}

// Result is the battle outcome (§7).
type Result string

const (
	ResultAttackerWin Result = "attacker_win"
	ResultDefenderWin Result = "defender_win"
)

// RoundReport records one round's damage and troop snapshots after the round.
type RoundReport struct {
	Round           int
	AttackerTroops  map[TroopType]int
	DefenderTroops  map[TroopType]int
	AttackerToDefHP int
	DefenderToAttHP int
	// Distance is the remaining one-dimensional gap after the round (R3-S1).
	Distance int
	// Actions records group moves and attacks in action order (R3-S1).
	Actions  []RoundAction
	Defenses map[string]int
	// AttackerUnits/DefenderUnits preserve the twelve-unit breakdown.
	AttackerUnits map[int32]int
	DefenderUnits map[int32]int
}

// HeroSummary is the player-facing hero card stored in a battle report.
type HeroSummary struct {
	Name  string
	Level int32
	Force int32
	Intel int32
}

// LootItem is one awarded item stack.
type LootItem struct {
	ItemCfgID int32
	Count     int32
}

// Loot is the reward of a won wild/Yellow-Turban battle.
type Loot struct {
	Food, Wood, Stone, Iron, Gold int64
	Items                         []LootItem
	HeroExp                       int64
}

// BattleReport is the full deterministic output.
type BattleReport struct {
	Result Result
	// StartDistance is the opening one-dimensional gap (R3-S1).
	StartDistance      int
	Rounds             []RoundReport
	AttackerCasualties map[TroopType]int
	DefenderCasualties map[TroopType]int
	FinalAttacker      map[TroopType]int
	FinalDefender      map[TroopType]int
	// R1-S4 report metadata.
	TargetName   string
	AttackerHero HeroSummary
	DefenderHero HeroSummary
	Loot         Loot
	MarchID      int64 `json:"MarchID,omitempty"`
	MarchPurpose int16 `json:"MarchPurpose,omitempty"`
	// OccupyResult is "occupied", "cap_reached" or empty when the march did
	// not carry an occupation intent (R1-S5).
	OccupyResult string
	// FinalDefenses is the remaining wall structure count by code (R3-S1).
	FinalDefenses map[string]int
	// Twelve-unit final state and casualties (R3-S1).
	FinalAttackerUnits      map[int32]int
	FinalDefenderUnits      map[int32]int
	AttackerCasualtiesUnits map[int32]int
	DefenderCasualtiesUnits map[int32]int
}
