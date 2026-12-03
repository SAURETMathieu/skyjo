import type { GameView, ViewCell } from "@/lib/skyjo/types";

export const FLIGHT_MS = 780;
export const LAND_MS = FLIGHT_MS + 80;
export const FLIP_SHUT_MS = 160;
export const FLIP_OPEN_MS = 260;
export const FLIP_READ_MS = 420;
export const FLIP_HOLD_MS = FLIP_SHUT_MS + FLIP_OPEN_MS + FLIP_READ_MS;

export type Optimism =
  | { kind: "draw"; deckCount: number }
  | { kind: "take"; value: number }
  | { kind: "discard"; value: number }
  | { kind: "flip"; index: number }
  | { kind: "swap"; index: number; value: number };

export type OptimisticView = GameView & { optimism: Optimism | null };

export function applyOptimism(
  current: OptimisticView,
  action: Optimism
): OptimisticView {
  const settled = { ...current, optimism: null };
  switch (action.kind) {
    case "draw":
      if (current.hand !== null || current.deckCount < action.deckCount) {
        return settled;
      }
      return {
        ...current,
        optimism: action,
        deckCount: Math.max(0, current.deckCount - 1),
        holdFromDeck: true,
        actions: { ...current.actions, draw: false, takeDiscard: false },
      };
    case "take":
      if (current.hand !== null) return settled;
      return {
        ...current,
        optimism: action,
        hand: action.value,
        holdFromDeck: false,
        actions: {
          ...current.actions,
          draw: false,
          takeDiscard: false,
          discardDrawn: false,
        },
      };
    case "discard":
      if (current.hand === null && current.discardTop === action.value) {
        return settled;
      }
      return {
        ...current,
        optimism: action,
        hand: null,
        holdFromDeck: false,
        discardTop: action.value,
        actions: {
          ...current.actions,
          draw: false,
          takeDiscard: false,
          swap: false,
          discardDrawn: false,
        },
      };
    case "flip": {
      const grid = current.players.find((player) => player.isYou)?.grid;
      if (grid?.[action.index]?.faceUp) return settled;
      return { ...current, optimism: action };
    }
    case "swap":
      if (current.hand === null) return settled;
      return {
        ...current,
        optimism: action,
        hand: null,
        actions: { ...current.actions, swap: false, discardDrawn: false },
      };
    default:
      return settled;
  }
}

export function remoteVisual(prev: GameView, next: GameView) {
  if (prev.revision === next.revision || prev.round !== next.round)
    return false;
  if (
    prev.phase === "lobby" ||
    next.phase === "lobby" ||
    prev.phase === "between" ||
    prev.phase === "over" ||
    next.phase === "between" ||
    next.phase === "over"
  ) {
    return false;
  }
  const actor = prev.currentPlayerId;
  if (!actor || actor === prev.youId) return false;
  const before = prev.players.find((player) => player.id === actor);
  const after = next.players.find((player) => player.id === actor);
  if (!before || !after) return false;
  if (prev.discardTop !== next.discardTop) return true;
  if (prev.opponentHolding !== next.opponentHolding) return true;
  if (prev.deckCount !== next.deckCount) return true;
  return gridsDiffer(before.grid, after.grid);
}

function gridsDiffer(before: ViewCell[], after: ViewCell[]) {
  const count = Math.max(before.length, after.length);
  for (let index = 0; index < count; index += 1) {
    const left = before[index];
    const right = after[index];
    if (
      !left ||
      !right ||
      left.empty !== right.empty ||
      left.faceUp !== right.faceUp ||
      left.value !== right.value
    ) {
      return true;
    }
  }
  return false;
}
