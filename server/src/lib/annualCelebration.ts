import { User } from "../models/User.js";

export function parseCalendarDay(value: unknown): Date | null {
  if (typeof value !== "string" || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function readCelebrationClaim(body, now = new Date()) {
  const { date, claimId } = body || {};
  if (claimId !== undefined && (typeof claimId !== "string" || claimId.length !== 32 || !/^[a-f0-9]{32}$/.test(claimId))) {
    return { error: "Invalid celebration claim" };
  }
  const localDay = parseCalendarDay(date);
  const utcDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  // A member's local date may lead or lag the server's UTC date.
  if (!localDay || Math.abs(utcDay - localDay.getTime()) > 86_400_000) {
    return { error: "Invalid celebration date" };
  }
  return { year: localDay.getUTCFullYear(), monthDay: date.slice(5), claimId };
}

type Celebration =
  | { kind: "birthday"; birthday: string }
  | { kind: "organizationAnniversary"; organizationStartDate: string };

export async function claimAnnualCelebration(userId, celebration: Celebration, year: number, claimId?: string) {
  const { kind, ...dateFilter } = celebration;
  const yearField = `${kind}CelebrationYear`;
  const claimField = `${kind}CelebrationClaimId`;
  const result = await User.updateOne({
    _id: userId,
    isAdmin: { $ne: true },
    ...dateFilter,
    $or: [
      { [yearField]: { $lt: year } },
      { [yearField]: { $exists: false } },
      // Recover a committed claim if this session lost the response.
      ...(claimId ? [{ [yearField]: year, [claimField]: claimId }] : []),
    ],
  }, { $set: { [yearField]: year, [claimField]: claimId ?? null } });
  return result.matchedCount === 1;
}
