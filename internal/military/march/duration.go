package march

import "math"

// TravelSecondsNumerator is the baseline of 72 seconds per cell at speed 50.
const TravelSecondsNumerator = 72 * 50
const CommandCapacityPerStat = 100

// MarchDurationSec computes one-way march time from grid distance and effective speed.
func MarchDurationSec(distance int, speed int) int64 {
	if distance <= 0 {
		return 0
	}
	if speed <= 0 {
		speed = 1
	}
	sec := float64(distance) * TravelSecondsNumerator / float64(speed)
	if sec < 1 {
		return 1
	}
	return int64(math.Ceil(sec))
}

// SpeedWithBonus applies the academy bonus with the same integer rounding as an order.
func SpeedWithBonus(speed int, percent int32) int {
	if percent > 0 {
		return speed * int(100+percent) / 100
	}
	return speed
}

// CommandCap is the troop ceiling one hero can lead: 200 per government level
// plus 100 per command (统率) point.
func CommandCap(governmentLevel, command int32) int64 {
	if governmentLevel < 1 {
		governmentLevel = 1
	}
	if command < 0 {
		command = 0
	}
	return int64(governmentLevel)*200 + int64(command)*CommandCapacityPerStat
}
