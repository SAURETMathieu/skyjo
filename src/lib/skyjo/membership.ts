export type MembershipRow = {
  player_id: string;
  seen_at: string | null;
  left_at: string | null;
};

export type MembershipPresence = {
  seen: Record<string, number>;
  left: string[];
  leftAt: Record<string, number>;
};

export function membershipPresence(
  rows: MembershipRow[] | null | undefined
): MembershipPresence | null {
  if (!rows || rows.length === 0) return null;
  const seen: Record<string, number> = {};
  const left: string[] = [];
  const leftAt: Record<string, number> = {};
  for (const row of rows) {
    const seenAt = timestamp(row.seen_at);
    if (seenAt !== null) seen[row.player_id] = seenAt;
    const departed = timestamp(row.left_at);
    if (departed !== null) {
      left.push(row.player_id);
      leftAt[row.player_id] = departed;
    }
  }
  return { seen, left, leftAt };
}

function timestamp(value: string | null) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}
