export const REACTION_EMOJI = [
  "😂",
  "😮",
  "👏",
  "🔥",
  "😅",
  "👍",
  "😱",
  "🎉",
  "🤔",
  "😎",
  "❤️",
  "😢",
  "👋",
  "😘",
  "💋",
  "😉",
] as const;

export const REACTION_PHRASES = [
  "Bien joué",
  "Aïe",
  "Pas mal",
  "Oh non",
  "Allez",
  "Bravo",
  "Merci",
  "Oups",
  "Chanceux",
] as const;

export const REACTION_MS = 2800;

const TOKENS = new Set<string>([...REACTION_EMOJI, ...REACTION_PHRASES]);

export type LiveReaction = {
  id: string;
  playerId: string;
  token: string;
};

export function reactionToken(value: unknown) {
  return typeof value === "string" && TOKENS.has(value) ? value : null;
}

export function isReactionEmoji(token: string) {
  return (REACTION_EMOJI as readonly string[]).includes(token);
}

export function parseReaction(payload: unknown): LiveReaction | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  const token = reactionToken(value.token);
  const id = typeof value.id === "string" ? value.id : "";
  const playerId = typeof value.playerId === "string" ? value.playerId : "";
  if (!token || !validReactionId(id) || !validPlayerId(playerId)) return null;
  return { id, playerId, token };
}

function validReactionId(value: string) {
  return value.length >= 8 && value.length <= 80 && /^[A-Za-z0-9-]+$/.test(value);
}

function validPlayerId(value: string) {
  return value.length >= 1 && value.length <= 80 && !/\s/.test(value);
}
