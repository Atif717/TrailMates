export const CHECKPOINT_XP = 50;

const BADGES = [
  { id: 'first-find', title: 'First Find', description: 'Claim your first checkpoint', claimsRequired: 1 },
  { id: 'trail-scout', title: 'Trail Scout', description: 'Claim 3 checkpoints', claimsRequired: 3 },
  { id: 'cache-collector', title: 'Cache Collector', description: 'Claim 5 checkpoints', claimsRequired: 5 }
];

export function getMemberProgress(claimsByCheckpoint, userId) {
  const claimed = Object.values(claimsByCheckpoint || {})
    .filter((members) => members?.[userId])
    .length;
  return {
    claims: claimed,
    xp: claimed * CHECKPOINT_XP,
    badges: BADGES.filter((badge) => claimed >= badge.claimsRequired)
  };
}
