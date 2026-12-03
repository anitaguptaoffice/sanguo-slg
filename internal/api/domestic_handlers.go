package api

import (
	"context"
	"errors"

	apicommon "github.com/anitaguptaoffice/sanguo-slg/internal/account/pb/sanguo/common/v1"
	domesticv1 "github.com/anitaguptaoffice/sanguo-slg/internal/api/pb/sanguo/domestic/v1"
	"github.com/anitaguptaoffice/sanguo-slg/internal/domestic"
	"github.com/anitaguptaoffice/sanguo-slg/internal/hero"
	"github.com/anitaguptaoffice/sanguo-slg/internal/military/march"
	commonv1 "github.com/anitaguptaoffice/sanguo-slg/internal/platform/gateway/pb/sanguo/common/v1"
	"github.com/anitaguptaoffice/sanguo-slg/internal/world"
)

func (s *Server) handleStartBuildingUpgrade(ctx context.Context, pkt *commonv1.ClientPacket) (*commonv1.ServerPacket, error) {
	pc, errPkt := s.playerCtx(ctx, pkt)
	if errPkt != nil {
		return errPkt, nil
	}
	var req domesticv1.StartBuildingUpgradeRequest
	if err := unmarshal(pkt.GetPayload(), &req); err != nil {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, "invalid payload"), nil
	}
	if !s.ownsCity(ctx, pc, req.GetCityId()) {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	city := s.citySnapshot(req.GetCityId())
	if city == nil || city.PlayerID != pc.PlayerID {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	res, err := s.domestic.StartBuildingUpgrade(req.GetCityId(), req.GetSlotKey(), req.GetBuildingCfgId())
	if err != nil {
		if errors.Is(err, domestic.ErrCityNotFound) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
		}
		if errors.Is(err, domestic.ErrInsufficientRes) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_DOMESTIC_INSUFFICIENT_RESOURCE, "insufficient resources"), nil
		}
		if errors.Is(err, domestic.ErrUnknownBuilding) || errors.Is(err, domestic.ErrInvalidUpgrade) ||
			errors.Is(err, domestic.ErrPrereqMainHall) || errors.Is(err, domestic.ErrPrereqBarracks) ||
			errors.Is(err, domestic.ErrPrereqWall) || errors.Is(err, domestic.ErrPrereqMainHallLow) ||
			errors.Is(err, domestic.ErrPrereqBuilding) || errors.Is(err, domestic.ErrBuildingMaxLevel) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_DOMESTIC_INVALID_BUILDING, err.Error()), nil
		}
		return nil, err
	}
	city = s.citySnapshot(req.GetCityId())
	level := int32(0)
	if city != nil {
		if inst := city.Buildings[req.GetSlotKey()]; inst != nil {
			level = inst.Level
		}
	}
	finishMS := int64(0)
	if !res.FinishAt.IsZero() {
		finishMS = res.FinishAt.UnixMilli()
	}
	startMS := int64(0)
	if !res.StartedAt.IsZero() {
		startMS = res.StartedAt.UnixMilli()
	}
	buildingFinishMS := int64(0)
	if res.InProgress {
		buildingFinishMS = finishMS
	}
	_ = s.prestigeService().Add(ctx, pc.ServerID, pc.PlayerID, 10)
	data, err := marshal(&domesticv1.StartBuildingUpgradeResponse{
		Building: &apicommon.CityBuilding{
			SlotKey:            req.GetSlotKey(),
			BuildingCfgId:      req.GetBuildingCfgId(),
			Level:              level,
			UpgradeFinishAtMs:  buildingFinishMS,
			UpgradeStartedAtMs: startMS,
		},
		Wallet:     walletProto(res.Wallet),
		QueueId:    res.JobID,
		FinishAtMs: finishMS,
	})
	if err != nil {
		return nil, err
	}
	if city := s.citySnapshot(req.GetCityId()); city != nil {
		s.questFlushBuildCompletions(ctx, pc.ServerID, city.PlayerID, city)
	}
	return okResp(pkt.GetTraceId(), data), nil
}

func (s *Server) handleGetCityState(ctx context.Context, pkt *commonv1.ClientPacket) (*commonv1.ServerPacket, error) {
	pc, errPkt := s.playerCtx(ctx, pkt)
	if errPkt != nil {
		return errPkt, nil
	}
	var req domesticv1.GetCityStateRequest
	if err := unmarshal(pkt.GetPayload(), &req); err != nil {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, "invalid payload"), nil
	}
	if !s.ownsCity(ctx, pc, req.GetCityId()) {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	city := s.citySnapshot(req.GetCityId())
	if city == nil || city.PlayerID != pc.PlayerID {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	var (
		garrison *domesticv1.CityGarrisonSnapshot
		queue    *domesticv1.CurrentRecruitQueue
		err      error
	)
	if s.preparedRecruit == nil {
		garrison, err = s.readyGarrison(city.ID, pc.PlayerID)
		if err != nil {
			return nil, err
		}
	} else {
		var view preparedCityMilitaryView
		view, err = s.preparedRecruit.readCityMilitary(ctx, pc, city.ID)
		if errors.Is(err, world.ErrRecruitCity) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
		}
		if err != nil {
			s.log.WarnContext(ctx, "prepared garrison unavailable", "server_id", pc.ServerID, "city_id", city.ID, "err", err)
		}
		garrison, queue = view.garrison, view.queue
	}
	if err := s.accrueCityWithQuest(ctx, pc.ServerID, city); err != nil {
		return nil, err
	}
	city = s.citySnapshot(req.GetCityId())
	if city == nil || city.PlayerID != pc.PlayerID {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	s.questFlushBuildCompletions(ctx, pc.ServerID, city.PlayerID, city)
	activeBySlot := domestic.ActiveUpgradeBySlot(city)
	buildings := make([]*apicommon.CityBuilding, 0, len(city.Buildings)+len(activeBySlot))
	for slot, inst := range city.Buildings {
		row := &apicommon.CityBuilding{SlotKey: slot, BuildingCfgId: inst.CfgID, Level: inst.Level}
		setBuildingUpgradeTimes(row, activeBySlot[slot])
		buildings = append(buildings, row)
	}
	for slot, job := range activeBySlot {
		if city.Buildings[slot] == nil {
			row := &apicommon.CityBuilding{SlotKey: slot, BuildingCfgId: job.CfgID}
			setBuildingUpgradeTimes(row, job)
			buildings = append(buildings, row)
		}
	}
	prod := s.domestic.ProductionRatesPerHour(city, s.ownedFieldBonus(ctx, pc.ServerID, city.ID))
	data, err := marshal(&domesticv1.GetCityStateResponse{
		Wallet:          walletProto(city.Wallet),
		Buildings:       buildings,
		ProductionRates: walletProto(prod),
		Garrison:        garrison,
		RecruitQueue:    queue,
		MarchPlanning:   cityMarchPlanning(city),
	})
	if err != nil {
		return nil, err
	}
	return okResp(pkt.GetTraceId(), data), nil
}

func cityMarchPlanning(city *domestic.CityState) *domesticv1.MarchPlanning {
	catalog := march.DefaultUnitCatalog()
	bonus := int32(domestic.TechnicBonus(city, "march_speed_pct"))
	var hall int32
	if building := city.Buildings["hall"]; building != nil {
		hall = building.Level
	}
	plan := &domesticv1.MarchPlanning{
		TravelSecondsNumerator: march.TravelSecondsNumerator,
		BaseCommandCapacity:    march.CommandCap(hall, int32(domestic.TechnicBonus(city, "command_add"))),
		TroopsPerCommand:       march.CommandCapacityPerStat,
		HeroForceCost:          hero.MarchForceMarchCost,
	}
	for id := int32(1); id <= 12; id++ { // The resident garrison and durable dispatch support these units.
		speed := march.SpeedWithBonus(catalog[id].Speed, bonus)
		plan.Units = append(plan.Units, &domesticv1.MarchUnitSpeed{UnitCfgId: id, Speed: int32(speed)})
	}
	return plan
}

func setBuildingUpgradeTimes(row *apicommon.CityBuilding, job *domestic.BuildJob) {
	if job == nil {
		return
	}
	row.UpgradeFinishAtMs = job.FinishAt.UnixMilli()
	if !job.StartedAt.IsZero() {
		row.UpgradeStartedAtMs = job.StartedAt.UnixMilli()
	}
}

func walletProto(w domestic.Resources) *apicommon.ResourceWallet {
	return &apicommon.ResourceWallet{
		Food: w.Food, Wood: w.Wood, Iron: w.Iron, Stone: w.Stone,
	}
}

func (s *Server) handleDemolishBuilding(ctx context.Context, pkt *commonv1.ClientPacket) (*commonv1.ServerPacket, error) {
	pc, errPkt := s.playerCtx(ctx, pkt)
	if errPkt != nil {
		return errPkt, nil
	}
	var req domesticv1.DemolishBuildingRequest
	if err := unmarshal(pkt.GetPayload(), &req); err != nil {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, "invalid payload"), nil
	}
	if !s.ownsCity(ctx, pc, req.GetCityId()) {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	city := s.citySnapshot(req.GetCityId())
	if city == nil || city.PlayerID != pc.PlayerID {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	res, err := s.domestic.DemolishBuilding(ctx, req.GetCityId(), req.GetSlotKey())
	if err != nil {
		if errors.Is(err, domestic.ErrCityNotFound) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
		}
		if errors.Is(err, domestic.ErrUnknownBuilding) || errors.Is(err, domestic.ErrInvalidUpgrade) ||
			errors.Is(err, domestic.ErrCannotDemolish) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_DOMESTIC_INVALID_BUILDING, err.Error()), nil
		}
		return nil, err
	}
	out := &domesticv1.DemolishBuildingResponse{
		Wallet:  walletProto(res.Wallet),
		Removed: res.Removed,
		Refund:  walletProto(res.Refund),
	}
	if !res.Removed {
		out.Building = &apicommon.CityBuilding{SlotKey: res.Slot, BuildingCfgId: res.CfgID, Level: res.Level}
	}
	data, err := marshal(out)
	if err != nil {
		return nil, err
	}
	return okResp(pkt.GetTraceId(), data), nil
}

func civicProto(v domestic.CivicView) *domesticv1.CityCivicView {
	return &domesticv1.CityCivicView{
		Name: v.Name, Population: v.Population, PopulationCap: v.PopulationCap,
		Morale: v.Morale, TaxRate: v.TaxRate, WorkRate: v.WorkRate,
		EffectiveWorkRate: v.EffectiveWork, IdlePopulation: v.IdlePopulation,
		Troops: v.Troops, FoodUpkeepPerHour: v.FoodUpkeepHour, GoldPerHour: v.GoldPerHour,
		Gold: v.Gold, TargetMorale: v.TargetMorale, PacifyGoldCost: v.PacifyGoldCost,
		PacifyMoraleGain: v.PacifyGain, LevyResourceGain: v.LevyGain, LevyMoraleLoss: v.LevyMoraleLoss,
	}
}

func (s *Server) handleGetCityCivic(ctx context.Context, pkt *commonv1.ClientPacket) (*commonv1.ServerPacket, error) {
	pc, errPkt := s.playerCtx(ctx, pkt)
	if errPkt != nil {
		return errPkt, nil
	}
	var req domesticv1.GetCityCivicRequest
	if err := unmarshal(pkt.GetPayload(), &req); err != nil {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, "invalid payload"), nil
	}
	if !s.ownsCity(ctx, pc, req.GetCityId()) {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	view, err := s.domestic.Civic(ctx, req.GetCityId())
	if err != nil {
		if errors.Is(err, domestic.ErrCityNotFound) {
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
		}
		return nil, err
	}
	data, err := marshal(&domesticv1.GetCityCivicResponse{Civic: civicProto(view)})
	if err != nil {
		return nil, err
	}
	return okResp(pkt.GetTraceId(), data), nil
}

func (s *Server) handleApplyCityDecree(ctx context.Context, pkt *commonv1.ClientPacket) (*commonv1.ServerPacket, error) {
	pc, errPkt := s.playerCtx(ctx, pkt)
	if errPkt != nil {
		return errPkt, nil
	}
	var req domesticv1.ApplyCityDecreeRequest
	if err := unmarshal(pkt.GetPayload(), &req); err != nil {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, "invalid payload"), nil
	}
	city := s.citySnapshot(req.GetCityId())
	if !s.ownsCity(ctx, pc, req.GetCityId()) || city == nil || city.PlayerID != pc.PlayerID {
		return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
	}
	view, err := s.domestic.ApplyCivicDecree(ctx, req.GetCityId(), req.GetDecree(), req.GetValue(), req.GetName())
	if err != nil {
		switch {
		case errors.Is(err, domestic.ErrInsufficientGold):
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_DOMESTIC_INSUFFICIENT_RESOURCE, "insufficient gold"), nil
		case errors.Is(err, domestic.ErrCivicInvalid):
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_COMMON_INVALID_PACKET, err.Error()), nil
		case errors.Is(err, domestic.ErrCityNotFound):
			return errResp(pkt.GetTraceId(), commonv1.ErrorCode_WORLD_CITY_NOT_FOUND, "city not found"), nil
		}
		return nil, err
	}
	city = s.citySnapshot(req.GetCityId())
	wallet := domestic.Resources{}
	if city != nil {
		wallet = city.Wallet
	}
	data, err := marshal(&domesticv1.ApplyCityDecreeResponse{Civic: civicProto(view), Wallet: walletProto(wallet)})
	if err != nil {
		return nil, err
	}
	return okResp(pkt.GetTraceId(), data), nil
}
