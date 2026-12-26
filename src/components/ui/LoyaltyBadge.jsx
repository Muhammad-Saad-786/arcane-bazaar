import useAuthStore from "../../stores/useAuthStore";
import { getTierForPoints, getNextTierForPoints, getProgressForPoints } from "../../stores/useLoyaltyStore";

export default function LoyaltyBadge({ showProgress = false, size = "sm" }) {
  const profile = useAuthStore((s) => s.profile);
  const points = Number(profile?.loyalty_points || 0);
  const tier = getTierForPoints(points, profile?.loyalty_tier);
  const nextTier = getNextTierForPoints(points);
  const progress = getProgressForPoints(points);
  const TierIcon = tier.icon;
  const NextIcon = nextTier?.icon;

  return (
    <div className="space-y-2">
      {/* Tier Badge */}
      <div
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full ${tier.bg} ${tier.color}`}
      >
        <span>
          <TierIcon size={15} className="inline-block" />
        </span>
        <span className={`text-${size === "sm" ? "xs" : "sm"} font-semibold`}>
          {tier.name} Rank
        </span>
      </div>

      {/* Points */}
      <p className="text-xs text-text-muted tabular-nums">
        {points.toLocaleString()} points
      </p>

      {/* Progress Bar */}
      {showProgress && nextTier && (
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-text-muted">{tier.name}</span>
            <span className="text-text-muted">{nextTier.name}</span>
          </div>
          <div className="w-full h-2 bg-arcane-border rounded-full overflow-hidden">
            <div
              className="h-full bg-arcane-gold rounded-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-text-muted mt-1">
            {nextTier.pointsNeeded.toLocaleString()} points to {nextTier.name}{" "}
            {NextIcon && <NextIcon size={15} className="inline-block" />}
          </p>
        </div>
      )}
    </div>
  );
}
