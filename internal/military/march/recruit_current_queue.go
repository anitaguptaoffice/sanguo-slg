package march

import (
	"context"
	"math"
	"time"

	"github.com/anitaguptaoffice/sanguo-slg/internal/platform/recruittx"
)

const currentRecruitQueueLimit = 64

type CurrentRecruitJob struct {
	QueueID           int64
	UnitCfgID, Count  int32
	Status            int16
	StartAt, FinishAt time.Time
}

type CurrentRecruitRule struct {
	RecruitRule
	MaxCount int32
}

type CurrentRecruitQueue struct {
	Jobs      []CurrentRecruitJob
	HasMore   bool
	ServerNow time.Time
	Rules     []CurrentRecruitRule
}

// ReadCurrentRecruitQueue projects the current pending prefix after validating
// the complete set. The caller authenticates the actor, pins MIL and holds the
// selected WORLD city barrier. This read cannot advance a job or allocate IDs.
func (p *RecruitParticipant) ReadCurrentRecruitQueue(ctx context.Context, a *recruittx.Access, serverID int32, playerID, cityID int64) (CurrentRecruitQueue, error) {
	var out CurrentRecruitQueue
	if playerID <= 0 || cityID <= 0 {
		return out, ErrRecruitUnavailable
	}
	s, err := p.pinnedRecruitReadSource(ctx, a, serverID)
	if err != nil {
		return out, err
	}
	scope := recruitScope{server: serverID, player: playerID, city: cityID}
	snapshot, err := readRecruitPending(ctx, a, s, scope)
	if err != nil {
		return out, err
	}
	rows, err := snapshot.decodeRows(scope, p.catalog)
	if err != nil {
		return out, err
	}
	summary, err := validateRecruitPending(scope, snapshot.stock, rows, p.catalog)
	if err != nil {
		return out, ErrRecruitUnavailable
	}
	if len(rows) > 0 {
		evidenceScope := RecruitScope{ServerID: serverID, PlayerID: playerID}
		if err = validateRecruitPendingEvidence(ctx, a, s, evidenceScope, cityID, snapshot.ids); err != nil {
			return out, err
		}
	}
	if s.retired.Load() {
		return out, ErrRecruitUnavailable
	}
	if err = recruitHistoryRead(ctx, a, s, `SELECT pg_catalog.clock_timestamp()`, nil, &out.ServerNow); err != nil {
		return CurrentRecruitQueue{}, err
	}
	for i, reserved := range summary.reserved {
		evidence, ruleErr := p.catalog.Current(int32(i + 1))
		if ruleErr != nil {
			return CurrentRecruitQueue{}, ruleErr
		}
		rule := evidence.Rule()
		maxCount := min(math.MaxInt32-reserved, (math.MaxInt64/int64(time.Second))/rule.SecondsPerUnit)
		out.Rules = append(out.Rules, CurrentRecruitRule{RecruitRule: rule, MaxCount: int32(maxCount)})
	}
	out.HasMore = len(rows) > currentRecruitQueueLimit
	for _, row := range rows[:min(len(rows), currentRecruitQueueLimit)] {
		out.Jobs = append(out.Jobs, CurrentRecruitJob{QueueID: row.id, UnitCfgID: row.payload.Unit,
			Count: row.payload.Count, Status: row.status, StartAt: row.start, FinishAt: row.finish})
	}
	return out, nil
}
