"use client";

import {
  cloneElement,
  createContext,
  isValidElement,
  memo,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import {
  ArrowRight,
  Bot,
  Copy,
  Minus,
  Plus,
  RefreshCw,
  Settings,
  Share2,
  Smile,
  Trophy,
} from "lucide-react";

import {
  applyOptimism,
  FLIP_HOLD_MS,
  LAND_MS,
  remoteVisual,
  type Optimism,
  type OptimisticView,
} from "@/lib/skyjo/motion";
import {
  opponentMotion,
  type OpponentMotion,
} from "@/lib/skyjo/opponent-motion";
import {
  isReactionEmoji,
  REACTION_EMOJI,
  REACTION_MS,
  REACTION_PHRASES,
  reactionToken,
  type LiveReaction,
} from "@/lib/skyjo/reactions";
import { useSkyjoSettings, type SkyjoSettings } from "@/lib/skyjo/settings";
import type {
  Action,
  GameView,
  RevealCard,
  ViewCell,
  ViewPlayer,
} from "@/lib/skyjo/types";
import {
  botLevelLabel,
  BotLevelPicker,
} from "@/components/skyjo/BotLevelPicker";
import { CardFace } from "@/components/skyjo/CardFace";

const BOT_GAP_MS = 420;

type ShownReaction = { id: string; token: string };

const ReactionsContext = createContext<{
  bubbles: Record<string, ShownReaction>;
  names: Record<string, string>;
  send: (token: string) => void;
} | null>(null);

type PlayAction = (
  action: Action
) => GameView | null | Promise<GameView | null>;

export const GameScreen = memo(function GameScreen({
  view,
  onAction,
  onQuit,
  onRefresh,
  busy = false,
  error,
  onCalm,
  onReact,
  reaction = null,
}: {
  view: GameView;
  onAction: PlayAction;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  busy?: boolean;
  error?: string | null;
  onCalm?: (calm: boolean) => void;
  onReact?: (reaction: { id: string; token: string }) => void;
  reaction?: LiveReaction | null;
}) {
  const { settings, ready, update } = useSkyjoSettings();
  const previousRef = useRef<GameView | null>(null);
  const [revealRound, setRevealRound] = useState<string | null>(null);
  const ending = view.phase === "between" || view.phase === "over";
  const roundKey = `${view.code}:${view.round}`;
  const previous = previousRef.current;
  const canReveal =
    ending &&
    revealRound !== roundKey &&
    previous !== null &&
    previous.phase !== "between" &&
    previous.phase !== "over" &&
    previous.round === view.round &&
    (view.uncovered ?? []).length > 0;
  if (!ending) previousRef.current = view;
  const [bubbles, setBubbles] = useState<Record<string, ShownReaction>>({});
  const seenReaction = useRef(new Set<string>());
  const reactionTimers = useRef(new Map<string, number>());
  const sentAt = useRef(0);
  const present = useCallback((playerId: string, token: string, id: string) => {
    if (seenReaction.current.has(id)) return;
    seenReaction.current.add(id);
    if (seenReaction.current.size > 40) {
      const first = seenReaction.current.values().next().value;
      if (first) seenReaction.current.delete(first);
    }
    setBubbles((current) => ({ ...current, [playerId]: { id, token } }));
    const previousTimer = reactionTimers.current.get(playerId);
    if (previousTimer) window.clearTimeout(previousTimer);
    reactionTimers.current.set(
      playerId,
      window.setTimeout(() => {
        setBubbles((current) => {
          if (current[playerId]?.id !== id) return current;
          const next = { ...current };
          delete next[playerId];
          return next;
        });
        reactionTimers.current.delete(playerId);
      }, REACTION_MS)
    );
  }, []);
  const sendReaction = useCallback(
    (token: string) => {
      const known = reactionToken(token);
      if (!known) return;
      const now = Date.now();
      if (now - sentAt.current < 700) return;
      sentAt.current = now;
      const id = crypto.randomUUID();
      present(view.youId, known, id);
      onReact?.({ id, token: known });
    },
    [onReact, present, view.youId]
  );
  useEffect(() => {
    if (!reaction) return;
    present(reaction.playerId, reaction.token, reaction.id);
  }, [present, reaction]);
  useEffect(() => {
    const timers = reactionTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);
  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const player of view.players) map[player.id] = player.name;
    return map;
  }, [view.players]);
  const reactions = useMemo(
    () => ({ bubbles, names, send: sendReaction }),
    [bubbles, names, sendReaction]
  );

  let body: ReactNode;
  if (canReveal && previous) {
    body = (
      <RoundReveal
        previous={previous}
        view={view}
        settings={settings}
        onSettings={update}
        onQuit={onQuit}
        onRefresh={onRefresh}
        onDone={() => setRevealRound(roundKey)}
      />
    );
  } else if (view.phase === "lobby") {
    body = (
      <Lobby
        view={view}
        onAction={onAction}
        onQuit={onQuit}
        onRefresh={onRefresh}
        busy={busy}
        error={error}
        settings={settings}
        onSettings={update}
      />
    );
  } else if (view.phase === "between" || view.phase === "over") {
    body = (
      <Summary
        view={view}
        onAction={onAction}
        onQuit={onQuit}
        onRefresh={onRefresh}
        busy={busy}
        settings={settings}
        onSettings={update}
      />
    );
  } else {
    body = (
      <Board
        view={view}
        onAction={onAction}
        onQuit={onQuit}
        onRefresh={onRefresh}
        busy={busy}
        error={error}
        onCalm={onCalm}
        settings={settings}
        settingsReady={ready}
        onSettings={update}
      />
    );
  }
  return (
    <ReactionsContext.Provider value={reactions}>{body}</ReactionsContext.Provider>
  );
});

function useTurnCallout(active: boolean, duration = 1600) {
  const [visible, setVisible] = useState(false);
  const seen = useRef(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      seen.current = false;
      return;
    }
    if (seen.current) return;
    seen.current = true;
    setVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setVisible(false);
      hideTimer.current = null;
    }, duration);
  }, [active, duration]);

  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, []);

  return visible;
}

function ReactionMark({
  playerId,
  compact = false,
}: {
  playerId: string;
  compact?: boolean;
}) {
  const reactions = useContext(ReactionsContext);
  const shown = reactions?.bubbles[playerId];
  if (!shown) return null;
  const emoji = isReactionEmoji(shown.token);
  if (compact && !emoji) return null;
  return (
    <span
      key={shown.id}
      aria-hidden
      className={`skyjo-reaction pointer-events-none absolute bottom-full left-0 z-20 mb-0.5 ${
        emoji
          ? "text-2xl leading-none"
          : "rounded-full bg-amber-300 px-2 py-0.5 text-xs font-extrabold whitespace-nowrap text-[#1a1405]"
      }`}
    >
      {shown.token}
    </span>
  );
}

function Shell({
  children,
  code,
  onQuit,
  onRefresh,
  felt = false,
  status,
  yours = false,
  callout = null,
  settings,
  onSettings,
}: {
  children: ReactNode;
  code?: string;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  felt?: boolean;
  status?: string;
  yours?: boolean;
  callout?: { title: string; detail?: string; tone: "turn" | "finale" } | null;
  settings: SkyjoSettings;
  onSettings: (patch: Partial<SkyjoSettings>) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [options, setOptions] = useState(false);
  const [picker, setPicker] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const reactions = useContext(ReactionsContext);
  const online = Boolean(code && code !== "LOCAL");
  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }
  return (
    <main
      className={`relative mx-auto flex h-dvh w-full max-w-lg flex-col overflow-hidden px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white ${
        felt ? "skyjo-table" : ""
      }`}
    >
      <div className="mb-2 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2">
        <p className="truncate text-base font-extrabold tracking-tight">
          Skyjo
          {online ? ` - ${code}` : ""}
        </p>
        {status ? (
          <p
            className={`justify-self-center rounded-full px-3 py-1 text-sm font-extrabold ${
              yours
                ? "bg-amber-300 text-[#1a1405]"
                : "bg-white/10 text-white/80"
            }`}
          >
            {status}
          </p>
        ) : (
          <span />
        )}
        <div className="flex items-center justify-self-end">
          {reactions ? (
            <button
              type="button"
              className="grid size-9 place-items-center rounded-full text-white/75"
              aria-label="Réagir"
              aria-expanded={picker}
              onClick={() => setPicker((open) => !open)}
            >
              <Smile className="size-4" />
            </button>
          ) : null}
          <button
            type="button"
            className="grid size-9 place-items-center rounded-full text-white/75 disabled:opacity-40"
            aria-label="Rafraîchir"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw
              className={`size-4 ${refreshing ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            className="grid size-9 place-items-center rounded-full text-white/75"
            aria-label="Options"
            onClick={() => setOptions(true)}
          >
            <Settings className="size-4" />
          </button>
          <button
            type="button"
            className="rounded-full px-3 py-2 text-sm text-white/75"
            onClick={() => setConfirm(true)}
          >
            Quitter
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {children}
      </div>
      {reactions && Object.keys(reactions.bubbles).length > 0 ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-x-0 top-14 z-30 flex flex-col items-center gap-1 px-4"
        >
          {Object.entries(reactions.bubbles).map(([playerId, shown]) => (
            <p
              key={shown.id}
              className="skyjo-reaction rounded-full bg-[#0b3a28]/95 px-3 py-1 text-sm font-extrabold shadow-lg ring-1 ring-white/15"
            >
              <span className="text-white/70">
                {reactions.names[playerId] ?? "Joueur"}
              </span>{" "}
              {shown.token}
            </p>
          ))}
        </div>
      ) : null}
      {reactions && picker ? (
        <>
          <button
            type="button"
            aria-label="Fermer les réactions"
            className="absolute inset-0 z-30"
            onClick={() => setPicker(false)}
          />
          <div className="absolute top-14 left-1/2 z-40 w-[min(23.25rem,calc(100%-1rem))] -translate-x-1/2 rounded-3xl bg-[#0b3a28] p-3 shadow-2xl ring-1 ring-white/15">
            <div className="grid grid-cols-8 gap-1">
              {REACTION_EMOJI.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`Envoyer ${emoji}`}
                  className="grid aspect-square place-items-center rounded-xl text-xl"
                  onClick={() => {
                    reactions.send(emoji);
                    setPicker(false);
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {REACTION_PHRASES.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  className="rounded-full bg-white/10 px-2.5 py-1.5 text-xs font-bold"
                  onClick={() => {
                    reactions.send(phrase);
                    setPicker(false);
                  }}
                >
                  {phrase}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
      {callout ? (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute inset-0 z-40 grid place-items-center bg-[#041910]/55 px-6 ${
            callout.tone === "turn" ? "skyjo-callout-short" : "skyjo-callout"
          }`}
        >
          <div
            className={`w-full max-w-xs rounded-3xl px-6 py-5 text-center shadow-2xl ${
              callout.tone === "finale"
                ? "bg-[#3a140c] text-white ring-2 ring-rose-200"
                : "bg-amber-300 text-[#1a1405]"
            }`}
          >
            <p className="text-2xl font-extrabold">{callout.title}</p>
            {callout.detail ? (
              <p
                className={`mt-1 text-sm font-bold ${
                  callout.tone === "finale"
                    ? "text-white/80"
                    : "text-[#1a1405]/75"
                }`}
              >
                {callout.detail}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {options ? (
        <div className="absolute inset-0 z-50 grid place-items-center bg-black/65 px-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="options-title"
            className="w-full max-w-xs rounded-3xl bg-[#0b3a28] p-5 shadow-2xl ring-1 ring-white/15"
          >
            <p id="options-title" className="text-lg font-extrabold">
              Options
            </p>
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-sm font-bold">Message « À toi de jouer »</p>
              <button
                type="button"
                role="switch"
                aria-checked={settings.turnCallout}
                aria-label="Message À toi de jouer"
                onClick={() =>
                  onSettings({ turnCallout: !settings.turnCallout })
                }
                className={`relative h-7 w-12 shrink-0 rounded-full ${
                  settings.turnCallout ? "bg-amber-300" : "bg-white/20"
                }`}
              >
                <span
                  className={`absolute top-0.5 size-6 rounded-full bg-[#1a1405] transition ${
                    settings.turnCallout ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </div>
            <button
              type="button"
              className="mt-5 h-12 w-full rounded-2xl bg-white/10 font-extrabold"
              onClick={() => setOptions(false)}
            >
              Fermer
            </button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <div className="absolute inset-0 z-50 grid place-items-center bg-black/65 px-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quit-title"
            className="w-full max-w-xs rounded-3xl bg-[#0b3a28] p-5 text-center shadow-2xl ring-1 ring-white/15"
          >
            <p id="quit-title" className="text-lg font-extrabold">
              Quitter la partie ?
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="h-12 rounded-2xl bg-white/10 font-extrabold"
                onClick={() => setConfirm(false)}
              >
                Non
              </button>
              <button
                type="button"
                className="h-12 rounded-2xl bg-amber-300 font-extrabold text-[#1a1405]"
                onClick={onQuit}
              >
                Oui
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function Lobby({
  view,
  onAction,
  onQuit,
  onRefresh,
  busy,
  error,
  settings,
  onSettings,
}: {
  view: GameView;
  onAction: PlayAction;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  busy: boolean;
  error?: string | null;
  settings: SkyjoSettings;
  onSettings: (patch: Partial<SkyjoSettings>) => void;
}) {
  const [notice, setNotice] = useState<"code" | "link" | "error" | null>(null);
  const noticeTimer = useRef(0);
  const link =
    typeof window === "undefined"
      ? view.code
      : `${window.location.origin}/partie/${view.code}`;

  function flash(next: "code" | "link" | "error") {
    setNotice(next);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2000);
  }

  function copyWithCommand(text: string) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  async function copyText(text: string) {
    // Pendant le clic : le presse-papiers moderne est souvent bloqué
    // (page en http sur le téléphone, ou permission refusée).
    if (copyWithCommand(text)) return true;
    if (!navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function share() {
    const invitation = `Rejoins ma partie Skyjo : ${view.code}`;
    // Sur Android, beaucoup d’applis ignorent le champ url et n’envoient
    // que le texte. Le lien est donc dans le message. Ailleurs, le champ
    // url garde l’aperçu du lien sans le répéter.
    const android = /Android/i.test(navigator.userAgent);
    const payload = android
      ? { title: "Skyjo", text: `${invitation}\n${link}` }
      : { title: "Skyjo", text: invitation, url: link };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
      }
    }
    flash((await copyText(`${invitation}\n${link}`)) ? "link" : "error");
  }

  async function copyCode() {
    flash((await copyText(view.code)) ? "code" : "error");
  }

  return (
    <Shell
      code={view.code}
      onQuit={onQuit}
      onRefresh={onRefresh}
      settings={settings}
      onSettings={onSettings}
    >
      <p className="text-center text-sm text-white/60">Code de la partie</p>
      <p className="mt-1 text-center text-5xl font-extrabold tracking-[0.28em]">
        {view.code}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          className={secondaryButton}
          onClick={() => void share()}
        >
          <Share2 className="size-4" />
          {notice === "link" ? "Lien copié" : "Partager"}
        </button>
        <button
          type="button"
          className={secondaryButton}
          onClick={() => void copyCode()}
        >
          <Copy className="size-4" />
          {notice === "code" ? "Copié" : "Copier"}
        </button>
      </div>
      {notice === "error" ? (
        <p className="mt-2 text-center text-sm text-rose-200">
          Copie impossible
        </p>
      ) : null}
      <ul className="mt-6 flex flex-col gap-2">
        {view.players.map((player) => (
          <li
            key={player.id}
            className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3"
          >
            <span className="relative flex min-w-0 items-center gap-2 font-bold">
              <ReactionMark playerId={player.id} />
              <Presence player={player} />
              {player.isBot ? <Bot className="size-4" /> : null}
              <span className="truncate">{player.name}</span>
              {player.isBot ? (
                <span className="shrink-0 text-xs font-semibold text-white/55">
                  {botLevelLabel(player.botLevel)}
                </span>
              ) : null}
              <PresenceNote player={player} />
              {player.id === view.hostId ? (
                <span className="text-xs font-semibold text-amber-200">
                  Hôte
                </span>
              ) : null}
            </span>
            {view.youAreHost && player.isBot ? (
              <button
                type="button"
                aria-label={`Retirer ${player.name}`}
                className="rounded-full bg-white/10 p-2"
                onClick={() =>
                  onAction({ type: "remove-bot", playerId: player.id })
                }
              >
                <Minus className="size-4" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {view.youAreHost ? (
        <div className="mt-4">
          <BotLevelPicker
            value={settings.botLevel}
            onChange={(botLevel) => onSettings({ botLevel })}
          />
        </div>
      ) : null}
      {view.youAreHost ? (
        <button
          type="button"
          className={`${secondaryButton} mt-3`}
          disabled={!view.actions.addBot || busy}
          onClick={() =>
            onAction({ type: "add-bot", level: settings.botLevel })
          }
        >
          <Plus className="size-4" />
          Ajouter un bot
        </button>
      ) : (
        <p className="mt-4 text-center text-sm text-white/60">
          En attente de l’hôte…
        </p>
      )}
      <p className="mt-4 min-h-5 text-center text-sm text-amber-100">
        {view.hint}
      </p>
      {error ? (
        <p className="text-center text-sm text-rose-200">{error}</p>
      ) : null}
      {view.youAreHost ? (
        <button
          type="button"
          className={`${primaryButton} mt-auto`}
          disabled={!view.actions.start || busy}
          onClick={() => onAction({ type: "start" })}
        >
          Lancer la partie
        </button>
      ) : null}
    </Shell>
  );
}

function Board({
  view,
  onAction,
  onQuit,
  onRefresh,
  busy,
  error,
  onCalm,
  settings,
  settingsReady,
  onSettings,
}: {
  view: GameView;
  onAction: PlayAction;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  busy: boolean;
  error?: string | null;
  onCalm?: (calm: boolean) => void;
  settings: SkyjoSettings;
  settingsReady: boolean;
  onSettings: (patch: Partial<SkyjoSettings>) => void;
}) {
  const [scene, setScene] = useState(view);
  const sceneRef = useRef(view);
  const passthrough = useMemo<OptimisticView>(
    () => ({ ...view, optimism: null }),
    [view]
  );
  const [optimistic, addOptimism] = useOptimistic(passthrough, applyOptimism);
  const behind = scene.revision !== view.revision;
  const table = useMemo(
    () => (behind ? withPresence(scene, view) : optimistic),
    [behind, scene, view, optimistic]
  );
  const optimism = table.optimism ?? null;
  const you = useMemo(
    () => table.players.find((player) => player.isYou),
    [table.players]
  );
  const others = useMemo(
    () => table.players.filter((player) => !player.isYou),
    [table.players]
  );
  const presenceKey = others
    .map((player) => `${player.id}:${player.connected}:${player.left}`)
    .join("|");

  const current = table.players.find((player) => player.current);
  const spotlight = table.phase !== "opening";
  const holding = table.hand !== null || table.opponentHolding;
  const revealedHold = table.hand ?? table.opponentHand;
  const taken = holding && !table.holdFromDeck;
  const listRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const discardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<CardDrag | null>(null);
  const pickTask = useRef<Promise<GameView | null> | null>(null);
  const blockClick = useRef(false);
  const stopListeners = useRef<(() => void) | null>(null);
  const flightSeq = useRef(0);
  const sending = useRef(false);
  const viewRef = useRef(table);
  const onActionRef = useRef(onAction);
  const busyRef = useRef(busy);
  const beginRef = useRef<
    (action: Action, optimism: Optimism | null) => Promise<GameView | null>
  >(async () => null);
  viewRef.current = table;
  onActionRef.current = onAction;
  busyRef.current = busy;
  const placeRef = useRef<(index: number, element: HTMLElement) => void>(
    () => {}
  );
  const playAt = useCallback((index: number, element: HTMLElement) => {
    if (viewRef.current.actions.swap) {
      placeRef.current(index, element);
      return;
    }
    if (busyRef.current || sending.current) return;
    sending.current = true;
    holdMotionRef.current(FLIP_HOLD_MS);
    const result = beginRef.current(
      { type: "flip", index },
      { kind: "flip", index }
    );
    void result.finally(() => {
      sending.current = false;
    });
  }, []);
  const [rows, setRows] = useState(1);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [covered, setCovered] = useState<CoveredCell | null>(null);
  const [settled, setSettled] = useState<number | null>(null);
  const [hideHold, setHideHold] = useState(false);
  const [drag, setDrag] = useState<CardDrag | null>(null);
  const [locking, setLocking] = useState<null | "deck" | "discard">(null);
  const [veil, setVeil] = useState<null | "deck" | "discard">(null);
  const [frozenDiscard, setFrozenDiscard] = useState<{
    top: number | null;
  } | null>(null);
  const [oppMask, setOppMask] = useState<{
    playerId: string;
    cells: (ViewCell | undefined)[];
  } | null>(null);
  const seenRevision = useRef(view.revision);
  const liveRef = useRef(view);
  const snapRef = useRef(false);
  liveRef.current = view;
  const queueRef = useRef<GameView[]>([]);
  const playingRef = useRef(false);
  const flightsRef = useRef<Flight[]>([]);
  const motionUntil = useRef(0);
  const resumeTimer = useRef(0);
  const holdMotionRef = useRef<(ms: number) => void>(() => {});
  const [presenting, setPresenting] = useState(false);
  const [motionLocked, setMotionLocked] = useState(false);
  const [queued, setQueued] = useState(0);
  const remoteTimers = useRef<number[]>([]);
  const presentRemoteRef = useRef<
    (motion: OpponentMotion, done: () => void) => void
  >(() => {});
  const drainRef = useRef<() => void>(() => {});
  const adoptRef = useRef<(next: GameView, remote: boolean) => void>(() => {});
  const discardTop = frozenDiscard ? frozenDiscard.top : table.discardTop;
  const awaitingDraw = optimism?.kind === "draw" && table.hand === null;
  const drawn = (holding && table.holdFromDeck) || awaitingDraw;
  const deckCount = table.deckCount;
  const closer = table.players.find((player) => player.id === table.closerId);
  const finale = useTurnCallout(table.lastRound);
  const turn = useTurnCallout(
    settingsReady &&
      settings.turnCallout &&
      table.yourTurn &&
      table.phase === "choose",
    900
  );
  const closingLine = closer?.isYou
    ? "Tu as tout retourné"
    : `${closer?.name ?? "Un joueur"} a tout retourné`;
  const callout = finale
    ? {
        tone: "finale" as const,
        title: "Dernier tour",
        detail:
          table.yourTurn && settings.turnCallout
            ? `${closingLine}. À toi de jouer.`
            : closingLine,
      }
    : turn
      ? { tone: "turn" as const, title: "À toi de jouer" }
      : null;

  useLayoutEffect(() => {
    const list = listRef.current;
    const bottom = bottomRef.current;
    const frame = list?.parentElement;
    if (!list || !bottom || !frame) return;

    const measure = () => {
      const cards = [...list.querySelectorAll("article")];
      const card = cards.reduce<Element | null>((tallest, item) => {
        if (!tallest) return item;
        return item.getBoundingClientRect().height >
          tallest.getBoundingClientRect().height
          ? item
          : tallest;
      }, null);
      if (!card || others.length < 2) {
        setRows(1);
        return;
      }
      const styles = getComputedStyle(list);
      const gap = Number.parseFloat(styles.columnGap) || 8;
      const pad =
        (Number.parseFloat(styles.paddingLeft) || 0) +
        (Number.parseFloat(styles.paddingRight) || 0);
      const cardBox = card.getBoundingClientRect();
      const columns = Math.max(
        1,
        Math.floor((list.clientWidth - pad + gap) / (cardBox.width + gap))
      );
      const twoRows =
        cardBox.height * 2 + gap + 14 + bottom.offsetHeight <=
        frame.clientHeight;
      setRows(others.length > columns && twoRows ? 2 : 1);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(bottom);
    return () => observer.disconnect();
  }, [others.length, presenceKey]);

  const duel = others.length === 1;
  useLayoutEffect(() => {
    const list = listRef.current;
    const bottom = bottomRef.current;
    const frame = list?.parentElement;
    if (!duel || !list || !bottom || !frame) return;

    const fit = () => {
      const article = list.querySelector("article");
      const mine = bottom.querySelector(":scope > section");
      const piles = bottom.firstElementChild;
      const opponentHead = article?.querySelector(":scope > p");
      const myHead = mine?.querySelector(":scope > div");
      const grid = article?.querySelector(":scope > .grid");
      if (!article || !mine || !piles || !opponentHead || !myHead || !grid) {
        return;
      }
      const extra = (element: Element) => {
        const style = getComputedStyle(element);
        return (
          (Number.parseFloat(style.paddingTop) || 0) +
          (Number.parseFloat(style.paddingBottom) || 0) +
          (Number.parseFloat(style.marginTop) || 0) +
          (Number.parseFloat(style.marginBottom) || 0)
        );
      };
      const gridStyle = getComputedStyle(grid);
      const gapX = Number.parseFloat(gridStyle.columnGap) || 0;
      const gapY = Number.parseFloat(gridStyle.rowGap) || 0;
      const articleStyle = getComputedStyle(article);
      const gridWidth =
        article.clientWidth -
        (Number.parseFloat(articleStyle.paddingLeft) || 0) -
        (Number.parseFloat(articleStyle.paddingRight) || 0);
      const byWidth = (gridWidth - gapX * 3) / 4;
      const fixed =
        opponentHead.getBoundingClientRect().height +
        extra(opponentHead) +
        myHead.getBoundingClientRect().height +
        extra(myHead) +
        piles.getBoundingClientRect().height +
        extra(article) +
        extra(mine) +
        extra(list) +
        gapY * 2 * 2;
      const byHeight = ((frame.clientHeight - fixed) / 6) * 0.75;
      const card = Math.max(40, Math.min(byWidth, byHeight));
      if (Number.isFinite(card)) {
        frame.style.setProperty(
          "--duel-card",
          `${Math.floor(card * 10) / 10}px`
        );
      }
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => {
      observer.disconnect();
      frame.style.removeProperty("--duel-card");
    };
  }, [duel]);

  presentRemoteRef.current = (motion, done) => {
    const fly = (
      value: number | null,
      faceUp: boolean,
      from: Box,
      to: Box,
      reveal = false
    ) => {
      const id = flightSeq.current + 1;
      flightSeq.current = id;
      setFlights((list) => [...list, { id, value, faceUp, from, to, reveal }]);
      remoteTimers.current.push(
        window.setTimeout(
          () => {
            setFlights((list) => list.filter((item) => item.id !== id));
          },
          reveal ? FLIP_HOLD_MS + LAND_MS : LAND_MS
        )
      );
    };
    const later = (delay: number, run: () => void) => {
      remoteTimers.current.push(window.setTimeout(run, delay));
    };
    playRemoteMotion(motion, done, {
      fly,
      reveal: (value, from, to) => fly(value, false, from, to, true),
      later,
      mask: (playerId, cells) => setOppMask({ playerId, cells }),
      clearMask: () => setOppMask(null),
      veil: setVeil,
      hideHold: setHideHold,
    });
  };

  flightsRef.current = flights;
  const calm =
    flights.length === 0 && !presenting && !motionLocked && queued === 0;
  useEffect(() => {
    onCalm?.(calm);
  }, [calm, onCalm]);

  function holdMotion(ms: number) {
    motionUntil.current = Math.max(motionUntil.current, performance.now() + ms);
    setMotionLocked(true);
    window.clearTimeout(resumeTimer.current);
    const wait = Math.max(16, motionUntil.current - performance.now());
    resumeTimer.current = window.setTimeout(() => {
      resumeTimer.current = 0;
      if (performance.now() + 20 < motionUntil.current) {
        holdMotion(motionUntil.current - performance.now());
        return;
      }
      setMotionLocked(false);
      drainRef.current();
    }, wait);
  }
  holdMotionRef.current = holdMotion;

  function visualsBusy() {
    return (
      playingRef.current ||
      flightsRef.current.length > 0 ||
      performance.now() < motionUntil.current
    );
  }

  function resumeDrain() {
    if (resumeTimer.current) return;
    const wait = Math.max(32, motionUntil.current - performance.now());
    resumeTimer.current = window.setTimeout(() => {
      resumeTimer.current = 0;
      drainRef.current();
    }, wait);
  }

  function releaseRemote() {
    playingRef.current = false;
    setPresenting(false);
    remoteTimers.current.push(
      window.setTimeout(() => drainRef.current(), BOT_GAP_MS)
    );
  }

  function applySnap(next: GameView) {
    queueRef.current = [];
    playingRef.current = false;
    motionUntil.current = 0;
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = 0;
    for (const id of remoteTimers.current) window.clearTimeout(id);
    remoteTimers.current = [];
    seenRevision.current = next.revision;
    setFlights([]);
    setCovered(null);
    setSettled(null);
    setHideHold(false);
    setVeil(null);
    setFrozenDiscard(null);
    setOppMask(null);
    setLocking(null);
    clearDrag();
    setPresenting(false);
    setMotionLocked(false);
    setQueued(0);
    adopt(next, true);
  }

  async function refreshBoard() {
    snapRef.current = true;
    try {
      await onRefresh();
    } finally {
      applySnap(liveRef.current);
      window.requestAnimationFrame(() => {
        snapRef.current = false;
      });
    }
  }

  function adopt(next: GameView, remote: boolean) {
    sceneRef.current = next;
    setScene(next);
    if (!remote) return;
    setOppMask(null);
    setHideHold(false);
    setVeil(null);
  }

  function drain() {
    if (playingRef.current) return;
    const next = queueRef.current[0];
    if (!next) {
      setQueued(0);
      return;
    }
    const prev = sceneRef.current;
    const ownMove = !opponentMotion(prev, next) && !remoteVisual(prev, next);
    if (!ownMove && visualsBusy()) {
      resumeDrain();
      return;
    }
    queueRef.current.shift();
    setQueued(queueRef.current.length);
    if (next.revision <= prev.revision) {
      drain();
      return;
    }
    if (
      next.round !== prev.round ||
      next.phase === "between" ||
      next.phase === "over" ||
      next.phase === "lobby" ||
      prev.phase === "lobby" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      adopt(next, false);
      drain();
      return;
    }
    const motion = opponentMotion(prev, next);
    if (motion) {
      playingRef.current = true;
      setPresenting(true);
      presentRemoteRef.current(motion, () => {
        adopt(next, true);
        releaseRemote();
      });
      return;
    }
    adopt(next, false);
    if (!remoteVisual(prev, next)) {
      drain();
      return;
    }
    playingRef.current = true;
    setPresenting(true);
    remoteTimers.current.push(
      window.setTimeout(() => releaseRemote(), FLIP_HOLD_MS)
    );
  }
  drainRef.current = drain;
  adoptRef.current = adopt;

  useLayoutEffect(() => {
    if (snapRef.current) {
      snapRef.current = false;
      applySnap(view);
      return;
    }
    if (view.revision < seenRevision.current) return;
    if (view.revision === seenRevision.current) {
      if (sceneRef.current.revision === view.revision && !playingRef.current) {
        adoptRef.current(view, false);
      }
      return;
    }
    seenRevision.current = view.revision;
    queueRef.current.push(view);
    if (queueRef.current.length > 8) {
      queueRef.current.splice(0, queueRef.current.length - 8);
    }
    setQueued(queueRef.current.length);
    drainRef.current();
  }, [view]);

  useEffect(() => {
    if (flights.length === 0) drainRef.current();
  }, [flights.length]);

  useEffect(
    () => () => {
      stopListeners.current?.();
      window.clearTimeout(resumeTimer.current);
      for (const id of remoteTimers.current) window.clearTimeout(id);
    },
    []
  );

  function resolveAction(
    result: GameView | null | Promise<GameView | null>
  ): Promise<GameView | null> {
    return Promise.resolve(result).then((next) => next ?? null);
  }

  function placeCard(index: number, target: HTMLElement) {
    if (busyRef.current || sending.current) return;
    const value = viewRef.current.hand;
    const source = document.querySelector("[data-skyjo-held]");
    sending.current = true;
    const result = begin(
      { type: "swap", index },
      value === null ? null : { kind: "swap", index, value }
    );
    void result.finally(() => {
      sending.current = false;
    });
    if (value === null || !(source instanceof HTMLElement)) return;
    replaceCard(
      index,
      value,
      source.getBoundingClientRect(),
      target.getBoundingClientRect(),
      result,
      viewRef.current.discardTop
    );
  }
  placeRef.current = placeCard;

  function launchCard(
    index: number | null,
    value: number,
    from: Box,
    to: Box,
    options?: { freezeDiscard?: boolean; holdCover?: boolean }
  ) {
    const freezeDiscard = options?.freezeDiscard ?? false;
    const holdCover = options?.holdCover ?? false;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (reduce) return (_ok: boolean) => {};
    holdMotion(LAND_MS);
    const id = flightSeq.current + 1;
    flightSeq.current = id;
    const previous =
      index === null
        ? null
        : viewRef.current.players.find((player) => player.isYou)?.grid[index];
    const started = performance.now();
    setFlights((list) => [...list, { id, value, faceUp: true, from, to }]);
    if (previous && !previous.empty && index !== null) {
      setCovered({
        index,
        faceUp: previous.faceUp,
        value: previous.value,
        empty: previous.empty,
      });
    }
    if (freezeDiscard) setFrozenDiscard({ top: viewRef.current.discardTop });
    setHideHold(true);
    if (index !== null) setSettled(index);
    let cancelled = false;
    const flightTimer = window.setTimeout(() => {
      if (cancelled) return;
      setFlights((list) => list.filter((item) => item.id !== id));
      setHideHold(false);
    }, LAND_MS);
    return (ok: boolean) => {
      const clearCover = () => {
        if (freezeDiscard) setFrozenDiscard(null);
        if (index === null) return;
        setCovered((current) => (current?.index === index ? null : current));
        setSettled((current) => (current === index ? null : current));
      };
      if (!ok) {
        cancelled = true;
        window.clearTimeout(flightTimer);
        setFlights((list) => list.filter((item) => item.id !== id));
        setHideHold(false);
        clearCover();
        return;
      }
      if (holdCover) return;
      const elapsed = performance.now() - started;
      window.setTimeout(clearCover, Math.max(0, LAND_MS - elapsed));
    };
  }

  function replaceCard(
    index: number,
    incoming: number,
    from: Box,
    to: Box,
    result: GameView | null | Promise<GameView | null>,
    pinnedDiscard: number | null
  ) {
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (reduce) return;
    const cell = viewRef.current.players.find((player) => player.isYou)?.grid[
      index
    ];
    const shown = cell && !cell.empty && cell.faceUp ? cell.value : null;
    const started = performance.now();
    setFrozenDiscard({ top: pinnedDiscard });
    const finishIn = launchCard(index, incoming, from, to, { holdCover: true });
    const showPlaced = () => {
      setCovered((current) => (current?.index === index ? null : current));
      setSettled(index);
      window.setTimeout(() => {
        setSettled((current) => (current === index ? null : current));
      }, 80);
    };
    const depart = (value: number) => {
      const source = raisedCard(cellBox(index) ?? to);
      const pile = discardRef.current?.querySelector(
        "[role='button'], [role='img']"
      );
      showPlaced();
      if (pile instanceof HTMLElement) {
        const finishOut = launchCard(
          null,
          value,
          source,
          pile.getBoundingClientRect()
        );
        finishOut(true);
      }
      window.setTimeout(() => setFrozenDiscard(null), LAND_MS);
    };
    void Promise.resolve(result).then(
      (next) => {
        const exchange =
          next?.exchange && next.exchange.index === index
            ? next.exchange
            : null;
        const outgoing =
          shown ??
          exchange?.value ??
          (next &&
          next.players.find((player) => player.isYou)?.grid[index]?.empty ===
            false
            ? next.discardTop
            : null);
        if (!next || outgoing == null) {
          finishIn(false);
          setFrozenDiscard(null);
          return;
        }
        const hidden = shown == null && (exchange?.hidden ?? true);
        const waitLand = Math.max(0, started + LAND_MS - performance.now());
        holdMotion(
          hidden ? waitLand + FLIP_HOLD_MS + LAND_MS : waitLand + LAND_MS
        );
        if (!hidden) {
          window.setTimeout(() => depart(outgoing), waitLand);
          return;
        }
        window.setTimeout(() => {
          showPlaced();
          const source = raisedCard(cellBox(index) ?? to);
          const pile = discardRef.current?.querySelector(
            "[role='button'], [role='img']"
          );
          if (pile instanceof HTMLElement) {
            revealFlight(outgoing, source, pile.getBoundingClientRect());
          }
          window.setTimeout(
            () => setFrozenDiscard(null),
            FLIP_HOLD_MS + LAND_MS
          );
        }, waitLand);
      },
      () => {
        finishIn(false);
        setFrozenDiscard(null);
      }
    );
  }

  function revealFlight(value: number, from: Box, to: Box) {
    holdMotion(FLIP_HOLD_MS + LAND_MS);
    const id = flightSeq.current + 1;
    flightSeq.current = id;
    setFlights((list) => [
      ...list,
      { id, value, faceUp: false, from, to, reveal: true },
    ]);
    window.setTimeout(() => {
      setFlights((list) => list.filter((item) => item.id !== id));
    }, FLIP_HOLD_MS + LAND_MS);
  }

  function discardFlight(value: number, from: Box) {
    const target = discardRef.current?.querySelector(
      "[role='button'], [role='img']"
    );
    if (!(target instanceof HTMLElement)) return null;
    return launchCard(null, value, from, target.getBoundingClientRect(), {
      freezeDiscard: true,
    });
  }

  function occupied(index: number) {
    const cell = viewRef.current.players.find((player) => player.isYou)?.grid[
      index
    ];
    return Boolean(cell && !cell.empty);
  }

  function cellAt(x: number, y: number) {
    const direct = document
      .elementFromPoint(x, y)
      ?.closest("[data-skyjo-cell]");
    const directIndex = direct
      ? Number(direct.getAttribute("data-skyjo-cell"))
      : null;
    if (directIndex !== null && occupied(directIndex)) return directIndex;
    let best: { index: number; distance: number } | null = null;
    for (const node of document.querySelectorAll<HTMLElement>(
      "[data-skyjo-cell]"
    )) {
      const index = Number(node.getAttribute("data-skyjo-cell"));
      if (!occupied(index)) continue;
      const card = node.querySelector("[role='button'], [role='img']");
      if (!(card instanceof HTMLElement)) continue;
      const box = card.getBoundingClientRect();
      const pad = 10;
      if (
        x < box.left - pad ||
        x > box.right + pad ||
        y < box.top - pad ||
        y > box.bottom + pad
      ) {
        continue;
      }
      const distance = Math.hypot(
        x - (box.left + box.width / 2),
        y - (box.top + box.height / 2)
      );
      if (!best || distance < best.distance) best = { index, distance };
    }
    return best?.index ?? null;
  }

  function hitDiscard(x: number, y: number) {
    const zones = [
      discardRef.current,
      document.querySelector("[data-skyjo-discard-drop]"),
    ];
    return zones.some((node) => {
      if (!node) return false;
      const box = node.getBoundingClientRect();
      const pad = 12;
      return (
        x >= box.left - pad &&
        x <= box.right + pad &&
        y >= box.top - pad &&
        y <= box.bottom + pad
      );
    });
  }

  function cellBox(index: number) {
    const slot = document.querySelector(`[data-skyjo-cell="${index}"]`);
    const card = slot?.querySelector("[role='button'], [role='img']");
    return card instanceof HTMLElement ? card.getBoundingClientRect() : null;
  }

  function rememberDrag(next: CardDrag) {
    dragRef.current = next;
    setDrag(next);
  }

  function clearDrag() {
    dragRef.current = null;
    pickTask.current = null;
    setDrag(null);
  }

  function begin(action: Action, optimism: Optimism | null) {
    let resolve: (value: GameView | null) => void = () => {};
    const done = new Promise<GameView | null>((settle) => {
      resolve = settle;
    });
    startTransition(async () => {
      if (optimism) addOptimism(optimism);
      try {
        resolve((await Promise.resolve(onActionRef.current(action))) ?? null);
      } catch (error) {
        resolve(null);
        throw error;
      }
    });
    return done;
  }
  beginRef.current = begin;

  function pickDeck() {
    if (pickTask.current) return pickTask.current;
    const task = begin(
      { type: "draw" },
      { kind: "draw", deckCount: viewRef.current.deckCount }
    ).then((next) => {
      const origin = dragRef.current;
      if (origin?.source === "deck" && next?.hand != null) {
        rememberDrag({ ...origin, value: next.hand, faceUp: true });
      }
      return next;
    });
    pickTask.current = task;
    return task;
  }

  function startDrag(
    source: DragSource,
    event: ReactPointerEvent<HTMLElement>
  ) {
    if (
      event.button !== 0 ||
      busyRef.current ||
      sending.current ||
      dragRef.current
    )
      return;
    const current = viewRef.current;
    if (source === "deck" && (!current.actions.draw || current.hand !== null)) {
      return;
    }
    if (source === "discard" && !current.actions.takeDiscard) return;
    if (
      source === "drawn" &&
      (current.hand === null ||
        !current.holdFromDeck ||
        (!current.actions.swap && !current.actions.discardDrawn))
    ) {
      return;
    }
    if (
      source === "taken" &&
      (current.hand === null || current.holdFromDeck || !current.actions.swap)
    ) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const value =
      source === "discard"
        ? current.discardTop
        : source === "deck"
          ? null
          : current.hand;
    rememberDrag({
      pointerId: event.pointerId,
      source,
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      overCell: null,
      overDiscard: false,
      value,
      faceUp: value !== null,
    });
    const move = (pointer: PointerEvent) => {
      const origin = dragRef.current;
      if (!origin || origin.pointerId !== pointer.pointerId) return;
      const moved =
        origin.moved ||
        Math.hypot(
          pointer.clientX - origin.startX,
          pointer.clientY - origin.startY
        ) > 8;
      if (moved && pointer.cancelable) pointer.preventDefault();
      if (moved && !origin.moved) blockClick.current = true;
      const overCell = moved ? cellAt(pointer.clientX, pointer.clientY) : null;
      const canDiscard = origin.source === "deck" || origin.source === "drawn";
      const latest = dragRef.current ?? origin;
      rememberDrag({
        ...origin,
        value: latest.value,
        faceUp: latest.faceUp,
        x: pointer.clientX - origin.dx,
        y: pointer.clientY - origin.dy,
        moved,
        overCell,
        overDiscard:
          moved &&
          overCell === null &&
          canDiscard &&
          hitDiscard(pointer.clientX, pointer.clientY),
      });
      if (moved && origin.source === "deck") void pickDeck();
    };
    const end = (pointer: PointerEvent) => {
      if (dragRef.current?.pointerId !== pointer.pointerId) return;
      stop();
      window.setTimeout(() => {
        blockClick.current = false;
      }, 0);
      void dropDrag(pointer, pointer.type === "pointercancel");
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (stopListeners.current === stop) stopListeners.current = null;
    };
    stopListeners.current = stop;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  async function dropDrag(pointer: PointerEvent, cancelled: boolean) {
    const origin = dragRef.current;
    if (!origin) return;
    const moved =
      origin.moved ||
      Math.hypot(
        pointer.clientX - origin.startX,
        pointer.clientY - origin.startY
      ) > 8;
    if (!moved || cancelled || sending.current) {
      clearDrag();
      return;
    }
    sending.current = true;
    try {
      await finishDrop(pointer, origin);
    } finally {
      sending.current = false;
    }
  }

  async function finishDrop(pointer: PointerEvent, origin: CardDrag) {
    const overCell = cellAt(pointer.clientX, pointer.clientY);
    const canDiscard = origin.source === "deck" || origin.source === "drawn";
    const overDiscard =
      overCell === null &&
      canDiscard &&
      hitDiscard(pointer.clientX, pointer.clientY);
    const from = {
      left: pointer.clientX - origin.dx,
      top: pointer.clientY - origin.dy,
      width: origin.width,
      height: origin.height,
    };
    if (overDiscard) {
      const drawn =
        origin.source === "deck" ? await pickDeck() : viewRef.current;
      if (drawn?.hand == null || !drawn.actions.discardDrawn) {
        clearDrag();
        return;
      }
      const finish = discardFlight(drawn.hand, from);
      clearDrag();
      const next = await begin(
        { type: "discard-drawn" },
        { kind: "discard", value: drawn.hand }
      );
      finish?.(next != null);
      if (!finish && next == null) setHideHold(false);
      return;
    }
    if (overCell === null) {
      clearDrag();
      return;
    }
    const target = cellBox(overCell);
    if (!target) {
      clearDrag();
      return;
    }
    if (origin.source === "discard") {
      if (origin.value === null) {
        clearDrag();
        return;
      }
      const value = origin.value;
      setLocking("discard");
      clearDrag();
      const swapped = begin(
        { type: "take-discard" },
        { kind: "take", value }
      ).then((taken) => {
        if (taken?.hand == null) return null;
        return begin(
          { type: "swap", index: overCell },
          { kind: "swap", index: overCell, value }
        );
      });
      replaceCard(overCell, value, from, target, swapped, null);
      try {
        await swapped;
      } finally {
        setLocking(null);
      }
      return;
    }
    if (origin.source === "deck") {
      const drawn = await pickDeck();
      if (drawn?.hand == null) {
        clearDrag();
        return;
      }
      clearDrag();
      const swapped = begin(
        { type: "swap", index: overCell },
        { kind: "swap", index: overCell, value: drawn.hand }
      );
      replaceCard(
        overCell,
        drawn.hand,
        from,
        target,
        swapped,
        viewRef.current.discardTop
      );
      await swapped;
      return;
    }
    if (origin.value === null) {
      clearDrag();
      return;
    }
    clearDrag();
    const swapped = begin(
      { type: "swap", index: overCell },
      { kind: "swap", index: overCell, value: origin.value }
    );
    replaceCard(
      overCell,
      origin.value,
      from,
      target,
      swapped,
      viewRef.current.discardTop
    );
    await swapped;
  }

  function guarded(
    action: () => GameView | null | Promise<GameView | null> | void
  ) {
    if (blockClick.current) {
      blockClick.current = false;
      return;
    }
    if (busyRef.current || sending.current) return;
    sending.current = true;
    try {
      const result = action();
      void Promise.resolve(result ?? null).finally(() => {
        sending.current = false;
      });
    } catch (error) {
      sending.current = false;
      throw error;
    }
  }

  return (
    <Shell
      code={table.code}
      onQuit={onQuit}
      onRefresh={refreshBoard}
      felt
      yours={table.yourTurn}
      status={table.yourTurn ? "À toi" : `Tour de ${current?.name ?? "…"}`}
      callout={callout}
      settings={settings}
      onSettings={onSettings}
    >
      {others.length > 0 ? (
        <div
          ref={listRef}
          className={`skyjo-opponents grid shrink-0 pt-4 pb-2.5 ${
            others.length === 1
              ? "grid-cols-1"
              : `auto-cols-max grid-flow-col gap-2 overflow-x-auto px-1 ${
                  rows === 2 ? "grid-rows-2" : "grid-rows-1"
                }`
          }`}
        >
          {others.map((player) => (
            <Opponent
              key={player.id}
              player={player}
              playerCount={others.length + 1}
              active={spotlight && player.current}
              quiet={spotlight && !player.current}
              mask={oppMask?.playerId === player.id ? oppMask.cells : null}
            />
          ))}
        </div>
      ) : null}
      <div ref={bottomRef} className="mt-auto shrink-0">
        <div className="flex items-stretch gap-2">
          <section className="flex min-w-0 flex-1 flex-col justify-center rounded-2xl bg-black/40 px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]">
            <p className="text-[10px] font-extrabold tracking-[0.14em] text-amber-100/75 uppercase">
              Consigne
            </p>
            <p
              className={`mt-1 line-clamp-2 min-h-10 text-sm leading-5 font-bold ${
                error ? "text-rose-200" : "text-white"
              }`}
            >
              {error ?? table.hint}
            </p>
            <p className="mt-1 h-4 truncate text-[11px] text-white/50">
              {table.lastEvent}
            </p>
          </section>
          <section className="flex shrink-0 items-end gap-1.5 rounded-2xl bg-[#02150f]/80 px-2 pt-3 pb-1.5 shadow-[inset_0_0_0_1px_rgba(252,211,77,0.5)]">
            <Pile
              mark="deck"
              title="Pioche"
              detail={String(deckCount)}
              lifted={
                drawn ? (
                  <CardFace
                    faceUp={!awaitingDraw && revealedHold !== null}
                    value={awaitingDraw ? null : revealedHold}
                    label={
                      revealedHold === null
                        ? "Carte piochée, cachée"
                        : `Carte piochée ${revealedHold}`
                    }
                  />
                ) : null
              }
              secret={drawn && revealedHold === null && !awaitingDraw}
              hideLift={hideHold}
              sourceHidden={
                (drag?.moved === true && drag.source === "deck") ||
                locking === "deck" ||
                veil === "deck"
              }
              heldHidden={
                drag?.moved === true &&
                (drag.source === "drawn" || drag.source === "deck")
              }
              heldLabel="Glisser la carte piochée sur ton jeu ou vers la défausse"
              heldDrag={
                table.hand !== null &&
                table.holdFromDeck &&
                (table.actions.swap || table.actions.discardDrawn)
                  ? {
                      onPointerDown: (event) => startDrag("drawn", event),
                    }
                  : undefined
              }
              onPointerDown={
                table.actions.draw && table.hand === null
                  ? (event) => startDrag("deck", event)
                  : undefined
              }
              enabled={table.actions.draw}
              onClick={() =>
                guarded(() => {
                  const current = viewRef.current;
                  if (!current.actions.draw || current.hand !== null) return;
                  return begin(
                    { type: "draw" },
                    { kind: "draw", deckCount: current.deckCount }
                  );
                })
              }
              label={
                table.actions.draw
                  ? `Piocher, ${deckCount} cartes`
                  : `Pioche, ${deckCount} cartes`
              }
            >
              <CardFace
                faceUp={false}
                value={null}
                label={`Pioche, ${deckCount} cartes`}
              />
            </Pile>
            <div className="flex w-8 flex-col items-center">
              <div className="flex h-16 items-center">
                <button
                  type="button"
                  data-skyjo-discard-drop
                  aria-label="Défausser la carte piochée"
                  disabled={!table.actions.discardDrawn}
                  onClick={() =>
                    guarded(() => {
                      const value = viewRef.current.hand;
                      const source =
                        document.querySelector("[data-skyjo-held]");
                      const finish =
                        value !== null && source instanceof HTMLElement
                          ? discardFlight(value, source.getBoundingClientRect())
                          : null;
                      const result = begin(
                        { type: "discard-drawn" },
                        value === null ? null : { kind: "discard", value }
                      );
                      if (finish) {
                        void result.then(
                          (next) => finish(next != null),
                          () => finish(false)
                        );
                      }
                      return result;
                    })
                  }
                  className={`grid size-8 place-items-center rounded-full bg-amber-300 text-[#1a1405] shadow-md ${
                    table.actions.discardDrawn
                      ? "skyjo-arrow"
                      : "pointer-events-none invisible"
                  }`}
                >
                  <ArrowRight className="size-4" strokeWidth={2.5} />
                </button>
              </div>
              <p
                className="invisible mt-1 h-3 text-[9px] leading-3"
                aria-hidden="true"
              >
                ·
              </p>
            </div>
            <Pile
              mark="discard"
              pileRef={discardRef}
              hot={drag?.moved === true && drag.overDiscard}
              title="Défausse"
              lifted={
                taken ? (
                  <CardFace
                    faceUp={revealedHold !== null}
                    value={revealedHold}
                    label={
                      revealedHold === null
                        ? "Carte prise, cachée"
                        : `Carte prise ${revealedHold}`
                    }
                  />
                ) : null
              }
              secret={taken && revealedHold === null}
              hideLift={hideHold}
              sourceHidden={
                (drag?.moved === true && drag.source === "discard") ||
                locking === "discard" ||
                veil === "discard" ||
                optimism?.kind === "take"
              }
              heldHidden={drag?.moved === true && drag.source === "taken"}
              heldLabel="Glisser la carte prise sur ton jeu"
              heldDrag={
                table.hand !== null && !table.holdFromDeck && table.actions.swap
                  ? {
                      onPointerDown: (event) => startDrag("taken", event),
                    }
                  : undefined
              }
              onPointerDown={
                table.actions.takeDiscard
                  ? (event) => startDrag("discard", event)
                  : undefined
              }
              enabled={table.actions.takeDiscard}
              onClick={() =>
                guarded(() => {
                  const current = viewRef.current;
                  if (current.discardTop === null) return;
                  return begin(
                    { type: "take-discard" },
                    { kind: "take", value: current.discardTop }
                  );
                })
              }
              label={
                table.actions.takeDiscard
                  ? `Prendre la défausse ${discardTop}`
                  : discardTop === null
                    ? "Défausse vide"
                    : `Défausse ${discardTop}`
              }
            >
              {discardTop === null ? (
                <CardFace
                  empty
                  settle
                  faceUp={false}
                  value={null}
                  label="Défausse vide"
                />
              ) : (
                <CardFace
                  settle
                  faceUp
                  value={discardTop}
                  label={`Défausse ${discardTop}`}
                />
              )}
            </Pile>
          </section>
        </div>
        {you ? (
          <section
            className={`mt-3 rounded-[1.6rem] px-2.5 pt-2.5 pb-3 ${
              table.yourTurn
                ? "bg-black/30 shadow-[inset_0_0_0_1.5px_rgba(252,211,77,0.75)]"
                : "bg-black/20"
            }`}
          >
            <div className="mb-2 flex items-center gap-2 px-1">
              <h2 className="relative flex min-w-0 flex-1 items-center gap-1.5 text-sm font-extrabold">
                <ReactionMark playerId={you.id} />
                <Presence player={you} />
                <span className="truncate">{you.name}</span>
                <PresenceNote player={you} rejoin />
              </h2>
              <div className="flex shrink-0 items-center rounded-full bg-black/40 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]">
                <p className="px-2.5 py-1 text-base leading-none font-bold tabular-nums">
                  <RoundScore
                    value={you.visible}
                    label={`Score visible ${you.visible}`}
                    idleClass="text-white/65"
                    popClass="text-xs"
                  />
                </p>
                <span className="h-5 w-px bg-white/30" aria-hidden="true" />
                <p
                  className="px-2.5 py-1 text-lg leading-none font-extrabold tabular-nums"
                  aria-label={`Score total ${you.total}`}
                >
                  {you.total}
                </p>
              </div>
            </div>
            <div
              className={`grid gap-x-3 gap-y-2.5 ${
                duel ? "justify-center" : "grid-cols-4"
              }`}
              style={
                duel
                  ? {
                      gridTemplateColumns:
                        "repeat(4, var(--duel-card, minmax(0, 1fr)))",
                    }
                  : undefined
              }
            >
              {you.grid.map((cell, index) => {
                const shown = covered?.index === index ? covered : cell;
                const canSwap =
                  table.actions.swap && !cell.empty && covered === null;
                const canFlip =
                  table.actions.flip && !cell.empty && !cell.faceUp;
                return (
                  <PlayCard
                    key={`${you.id}-${index}`}
                    cell={shown}
                    index={index}
                    interactive={canSwap || canFlip}
                    armed={canFlip}
                    highlight={drag?.moved === true && drag.overCell === index}
                    settle={settled === index}
                    turning={
                      optimism?.kind === "flip" &&
                      optimism.index === index &&
                      !shown.faceUp
                    }
                    onPlay={playAt}
                  />
                );
              })}
            </div>
          </section>
        ) : null}
        {drag?.moved ? (
          <div
            aria-hidden
            className="pointer-events-none fixed z-30"
            style={{
              left: drag.x,
              top: drag.y,
              width: drag.width,
              height: drag.height,
            }}
          >
            <CardFace
              faceUp={drag.faceUp}
              value={drag.value}
              label="Carte en cours de déplacement"
            />
          </div>
        ) : null}
        {flights.map((flight) => (
          <FlyingCard key={flight.id} flight={flight} />
        ))}
      </div>
    </Shell>
  );
}

type CoveredCell = {
  index: number;
  faceUp: boolean;
  value: number | null;
  empty: boolean;
};

type DragSource = "deck" | "discard" | "drawn" | "taken";

type Box = { left: number; top: number; width: number; height: number };

type CardDrag = {
  pointerId: number;
  source: DragSource;
  x: number;
  y: number;
  width: number;
  height: number;
  dx: number;
  dy: number;
  startX: number;
  startY: number;
  moved: boolean;
  overCell: number | null;
  overDiscard: boolean;
  value: number | null;
  faceUp: boolean;
};

type Flight = {
  id: number;
  value: number | null;
  faceUp: boolean;
  from: Box;
  to: Box;
  reveal?: boolean;
};

function withPresence(scene: GameView, live: GameView): OptimisticView {
  return {
    ...scene,
    optimism: null,
    players: scene.players.map((player) => {
      const fresh = live.players.find((item) => item.id === player.id);
      if (!fresh) return player;
      return { ...player, connected: fresh.connected, left: fresh.left };
    }),
  };
}

function holdBox(pile: "deck" | "discard"): Box | null {
  const held = document.querySelector(
    `[data-skyjo-pile="${pile}"] [data-skyjo-held]`
  );
  if (held instanceof HTMLElement) {
    const rect = held.getBoundingClientRect();
    if (rect.width > 2) return rect;
  }
  const card = cardRect(`[data-skyjo-pile="${pile}"] button`);
  if (!card) return null;
  if (pile === "deck") return { ...card, top: card.top - card.height * 0.7 };
  return { ...card, left: card.left - 2, top: card.top - 8 };
}

function playRemoteMotion(
  motion: OpponentMotion,
  done: () => void,
  api: {
    fly: (value: number | null, faceUp: boolean, from: Box, to: Box) => void;
    reveal: (value: number, from: Box, to: Box) => void;
    later: (delay: number, run: () => void) => void;
    mask: (playerId: string, cells: (ViewCell | undefined)[]) => void;
    clearMask: () => void;
    veil: (pile: "deck" | "discard" | null) => void;
    hideHold: (hidden: boolean) => void;
  }
) {
  if (motion.kind === "draw") {
    const from = cardRect('[data-skyjo-pile="deck"] button');
    const to = holdBox("deck");
    if (!from || !to) {
      done();
      return;
    }
    api.fly(null, false, from, to);
    api.later(LAND_MS, done);
    return;
  }
  if (motion.kind === "take") {
    const from = cardRect('[data-skyjo-pile="discard"] button');
    const to = holdBox("discard");
    api.veil("discard");
    if (from && to) api.fly(motion.value, true, from, to);
    api.later(LAND_MS, done);
    return;
  }
  if (motion.kind === "discard") {
    const from = holdBox("deck");
    const to = cardRect('[data-skyjo-pile="discard"] button');
    api.hideHold(true);
    if (from && to) api.fly(motion.value, true, from, to);
    api.later(LAND_MS, done);
    return;
  }
  const target = cardRect(oppCellSelector(motion.playerId, motion.index));
  const deck = cardRect('[data-skyjo-pile="deck"] button');
  const discard = cardRect('[data-skyjo-pile="discard"] button');
  const origin = motion.held
    ? holdBox(motion.fromDeck ? "deck" : "discard")
    : motion.fromDiscard
      ? discard
      : deck;
  if (!target || !origin) {
    done();
    return;
  }
  const cells: (ViewCell | undefined)[] = [];
  cells[motion.index] = motion.before;
  for (const card of motion.cleared) {
    if (card.index === motion.index) continue;
    cells[card.index] = { empty: false, faceUp: true, value: card.value };
  }
  api.mask(motion.playerId, cells);
  if (motion.held) api.hideHold(true);
  if (!motion.held && motion.fromDiscard) api.veil("discard");
  api.fly(motion.incoming, true, origin, target);
  api.later(LAND_MS, () => {
    const depart = () => {
      const source = raisedCard(
        cardRect(oppCellSelector(motion.playerId, motion.index)) ?? target
      );
      const pile = cardRect('[data-skyjo-pile="discard"] button');
      if (pile) api.fly(motion.outgoing, true, source, pile);
      const placed = cells.slice();
      placed[motion.index] = {
        empty: false,
        faceUp: true,
        value: motion.incoming,
      };
      api.mask(motion.playerId, placed);
      if (motion.cleared.length === 0) {
        api.later(LAND_MS, done);
        return;
      }
      api.later(LAND_MS, () => {
        const destination = cardRect('[data-skyjo-pile="discard"] button');
        if (destination) {
          for (const card of motion.cleared) {
            const box =
              cardRect(oppCellSelector(motion.playerId, card.index)) ?? source;
            api.fly(card.value, true, box, destination);
          }
        }
        const emptied = placed.slice();
        for (const card of motion.cleared) {
          emptied[card.index] = { empty: true, faceUp: false, value: null };
        }
        api.mask(motion.playerId, emptied);
        api.later(LAND_MS, done);
      });
    };
    if (!motion.hidden) {
      depart();
      return;
    }
    const placedNow = cells.slice();
    placedNow[motion.index] = {
      empty: false,
      faceUp: true,
      value: motion.incoming,
    };
    api.mask(motion.playerId, placedNow);
    const lifted = raisedCard(
      cardRect(oppCellSelector(motion.playerId, motion.index)) ?? target
    );
    const discardPile = cardRect('[data-skyjo-pile="discard"] button');
    if (discardPile) api.reveal(motion.outgoing, lifted, discardPile);
    api.later(FLIP_HOLD_MS + LAND_MS, () => {
      if (motion.cleared.length === 0) {
        done();
        return;
      }
      const destination = cardRect('[data-skyjo-pile="discard"] button');
      if (destination) {
        for (const card of motion.cleared) {
          const box =
            cardRect(oppCellSelector(motion.playerId, card.index)) ?? target;
          api.fly(card.value, true, box, destination);
        }
      }
      const emptied = placedNow.slice();
      for (const card of motion.cleared) {
        emptied[card.index] = { empty: true, faceUp: false, value: null };
      }
      api.mask(motion.playerId, emptied);
      api.later(LAND_MS, done);
    });
  });
}

function oppCellSelector(playerId: string, index: number) {
  return `[data-skyjo-opp-cell="${CSS.escape(playerId)}:${index}"]`;
}

function cardRect(selector: string): Box | null {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) return null;
  const card = node.matches("[role='img'], [role='button']")
    ? node
    : node.querySelector("[role='img'], [role='button']");
  if (!(card instanceof HTMLElement)) return null;
  const rect = card.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  return rect;
}

function FlyingCard({ flight }: { flight: Flight }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(!flight.reveal);

  useEffect(() => {
    if (!flight.reveal) return;
    const timer = window.setTimeout(() => setOpen(true), 30);
    return () => window.clearTimeout(timer);
  }, [flight.reveal]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const place = (box: Box) => {
      node.style.left = `${box.left}px`;
      node.style.top = `${box.top}px`;
      node.style.width = `${box.width}px`;
      node.style.height = `${box.height}px`;
    };
    node.style.transition = "none";
    place(flight.from);
    if (flight.reveal) node.style.rotate = "-4deg";
    let follow = 0;
    const frame = requestAnimationFrame(() => {
      follow = requestAnimationFrame(() => {
        if (flight.reveal) return;
        node.style.transition = "";
        place(flight.to);
      });
    });
    const timer = flight.reveal
      ? window.setTimeout(() => {
          node.style.transition = "";
          node.style.rotate = "0deg";
          place(flight.to);
        }, FLIP_HOLD_MS)
      : 0;
    return () => {
      cancelAnimationFrame(frame);
      if (follow) cancelAnimationFrame(follow);
      if (timer) window.clearTimeout(timer);
    };
  }, [flight]);

  return (
    <div
      ref={ref}
      aria-hidden
      className="skyjo-flight pointer-events-none fixed z-30"
    >
      <CardFace
        faceUp={flight.reveal ? open : flight.faceUp}
        value={
          flight.reveal
            ? open
              ? flight.value
              : null
            : flight.faceUp
              ? flight.value
              : null
        }
        settle={!flight.reveal}
        label="Carte en mouvement"
      />
    </div>
  );
}

function raisedCard(box: Box): Box {
  const nudge = box.width * 0.14;
  const towardLeft = box.left + box.width + nudge > window.innerWidth - 8;
  return {
    width: box.width,
    height: box.height,
    left: box.left + (towardLeft ? -nudge : nudge),
    top: box.top - box.height * 0.52,
  };
}

function Presence({ player }: { player: ViewPlayer }) {
  if (player.isBot) return null;
  const online = player.connected && !player.left;
  const label = player.left
    ? "A quitté la partie"
    : online
      ? "En ligne"
      : "Hors ligne";
  return (
    <span
      className={`inline-block size-2 shrink-0 rounded-full ring-1 ring-black/40 ${
        online ? "bg-emerald-400" : "bg-rose-500"
      }`}
      title={label}
      aria-label={label}
    />
  );
}

function PresenceNote({
  player,
  rejoin = false,
  compact = false,
}: {
  player: ViewPlayer;
  rejoin?: boolean;
  compact?: boolean;
}) {
  if (player.isBot || (player.connected && !player.left)) return null;
  return (
    <span
      className={`shrink-0 font-semibold text-rose-200 ${
        compact ? "text-[9px]" : "text-xs"
      }`}
    >
      {player.left ? (rejoin ? "Retour 2 min" : "A quitté") : "Hors ligne"}
    </span>
  );
}

const PlayCard = memo(function PlayCard({
  cell,
  index,
  interactive,
  armed,
  highlight,
  settle,
  turning,
  onPlay,
}: {
  cell: ViewCell;
  index: number;
  interactive: boolean;
  armed: boolean;
  highlight: boolean;
  settle: boolean;
  turning: boolean;
  onPlay: (index: number, element: HTMLElement) => void;
}) {
  const column = (index % 4) + 1;
  const row = Math.floor(index / 4) + 1;
  return (
    <div data-skyjo-cell={index} className="contents">
      <CardFace
        value={cell.value}
        faceUp={cell.faceUp}
        empty={cell.empty}
        indices
        framed
        settle={settle}
        anticipate={turning}
        armed={armed}
        highlight={highlight}
        interactive={interactive}
        onClick={interactive ? (element) => onPlay(index, element) : undefined}
        label={
          cell.empty
            ? `Colonne ${column}, ligne ${row}, vide`
            : cell.faceUp
              ? `Colonne ${column}, ligne ${row}, ${cell.value}`
              : `Colonne ${column}, ligne ${row}, cachée`
        }
      />
    </div>
  );
}, samePlayCard);

function samePlayCard(
  prev: {
    cell: ViewCell;
    index: number;
    interactive: boolean;
    armed: boolean;
    highlight: boolean;
    settle: boolean;
    turning: boolean;
  },
  next: {
    cell: ViewCell;
    index: number;
    interactive: boolean;
    armed: boolean;
    highlight: boolean;
    settle: boolean;
    turning: boolean;
  }
) {
  return (
    prev.index === next.index &&
    prev.interactive === next.interactive &&
    prev.armed === next.armed &&
    prev.highlight === next.highlight &&
    prev.settle === next.settle &&
    prev.turning === next.turning &&
    sameCell(prev.cell, next.cell)
  );
}

function sameCell(prev: ViewCell, next: ViewCell) {
  return (
    prev.empty === next.empty &&
    prev.faceUp === next.faceUp &&
    prev.value === next.value
  );
}

function RoundScore({
  value,
  label,
  idleClass,
  popClass,
  className = "",
}: {
  value: number;
  label: string;
  idleClass: string;
  popClass: string;
  className?: string;
}) {
  const shownRef = useRef(value);
  const [shown, setShown] = useState(value);
  const [tone, setTone] = useState<"up" | "down" | null>(null);
  const [burst, setBurst] = useState<{ id: number; delta: number } | null>(
    null
  );
  const burstId = useRef(0);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    const delta = value - from;
    const id = burstId.current + 1;
    burstId.current = id;
    setBurst({ id, delta });
    setTone(delta > 0 ? "up" : "down");
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    let frame = 0;
    if (reduce) {
      shownRef.current = value;
      setShown(value);
    } else {
      const started = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - started) / 480);
        const eased = 1 - (1 - progress) ** 3;
        const next = progress < 1 ? Math.round(from + delta * eased) : value;
        shownRef.current = next;
        setShown(next);
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
    const toneTimer = window.setTimeout(() => setTone(null), 560);
    const burstTimer = window.setTimeout(() => {
      setBurst((current) => (current?.id === id ? null : current));
    }, 900);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(toneTimer);
      window.clearTimeout(burstTimer);
    };
  }, [value]);

  return (
    <span className={`relative inline-block ${className}`}>
      <span
        className={
          tone === "up"
            ? "text-rose-300"
            : tone === "down"
              ? "text-emerald-300"
              : idleClass
        }
        aria-label={label}
      >
        {shown}
      </span>
      {burst ? (
        <span
          key={burst.id}
          className={`skyjo-score-pop pointer-events-none absolute bottom-full left-1/2 z-10 font-extrabold whitespace-nowrap tabular-nums ${popClass} ${
            burst.delta > 0 ? "text-rose-300" : "text-emerald-300"
          }`}
        >
          {burst.delta > 0 ? `+${burst.delta}` : String(burst.delta)}
        </span>
      ) : null}
    </span>
  );
}

const Opponent = memo(function Opponent({
  player,
  playerCount,
  active,
  quiet,
  mask,
}: {
  player: ViewPlayer;
  playerCount: number;
  active: boolean;
  quiet: boolean;
  mask?: (ViewCell | undefined)[] | null;
}) {
  const duel = playerCount === 2;
  return (
    <article
      className={`shrink-0 ring-2 ring-inset ${
        duel
          ? "w-full rounded-[1.6rem] px-2.5 pt-2.5 pb-3"
          : "w-[7rem] rounded-2xl p-1.5"
      } ${
        active ? "bg-amber-200/20 ring-amber-300" : "bg-black/25 ring-white/30"
      }`}
    >
      <p
        className={`relative flex items-center leading-none ${
          duel ? "mb-2 gap-2 px-1 text-sm" : "gap-1 text-[10px]"
        }`}
      >
        <ReactionMark playerId={player.id} compact={!duel} />
        <Presence player={player} />
        <span
          className={`min-w-0 flex-1 truncate font-extrabold ${
            duel ? "text-sm" : "text-[11px]"
          } ${
            player.left
              ? "text-rose-200"
              : active
                ? "text-amber-100"
                : "text-white/75"
          }`}
        >
          {player.name}
        </span>
        <PresenceNote player={player} rejoin compact={!duel} />
        <RoundScore
          value={player.visible}
          label={`Score visible ${player.visible}`}
          idleClass="text-white/60"
          popClass={duel ? "text-xs" : "text-[10px]"}
          className="shrink-0 font-bold"
        />
        <span
          className="shrink-0 font-extrabold tabular-nums"
          aria-label={`Score total ${player.total}`}
        >
          {player.total}
        </span>
      </p>
      <div
        className={`grid grid-cols-4 ${
          duel ? "justify-center gap-x-3 gap-y-2.5" : "mt-1 gap-0.5"
        } ${quiet ? "opacity-45" : ""}`}
        style={
          duel
            ? {
                gridTemplateColumns:
                  "repeat(4, var(--duel-card, minmax(0, 1fr)))",
              }
            : undefined
        }
      >
        {player.grid.map((cell, index) => {
          const shown = mask?.[index] ?? cell;
          const revealed =
            mask?.[index] != null &&
            shown.faceUp &&
            (cell.empty || !cell.faceUp || cell.value !== shown.value);
          return (
            <div
              key={`${player.id}-${index}`}
              data-skyjo-opp-cell={`${player.id}:${index}`}
              className="contents"
            >
              <CardFace
                size={duel ? "md" : "sm"}
                value={shown.value}
                faceUp={shown.faceUp}
                empty={shown.empty}
                settle={revealed}
                label={`${player.name} carte ${index + 1}`}
              />
            </div>
          );
        })}
      </div>
    </article>
  );
}, sameOpponent);

function sameOpponent(
  prev: {
    player: ViewPlayer;
    playerCount: number;
    active: boolean;
    quiet: boolean;
    mask?: (ViewCell | undefined)[] | null;
  },
  next: {
    player: ViewPlayer;
    playerCount: number;
    active: boolean;
    quiet: boolean;
    mask?: (ViewCell | undefined)[] | null;
  }
) {
  return (
    prev.playerCount === next.playerCount &&
    prev.active === next.active &&
    prev.quiet === next.quiet &&
    sameMask(prev.mask, next.mask) &&
    prev.player.id === next.player.id &&
    prev.player.name === next.player.name &&
    prev.player.connected === next.player.connected &&
    prev.player.left === next.player.left &&
    prev.player.total === next.player.total &&
    prev.player.visible === next.player.visible &&
    prev.player.current === next.player.current &&
    sameGrid(prev.player.grid, next.player.grid)
  );
}

function sameMask(
  prev?: (ViewCell | undefined)[] | null,
  next?: (ViewCell | undefined)[] | null
) {
  if (!prev && !next) return true;
  if (!prev || !next || prev.length !== next.length) return false;
  for (let index = 0; index < prev.length; index += 1) {
    const left = prev[index];
    const right = next[index];
    if (left === right) continue;
    if (!left || !right || !sameCell(left, right)) return false;
  }
  return true;
}

function sameGrid(prev: ViewCell[], next: ViewCell[]) {
  if (prev.length !== next.length) return false;
  for (let index = 0; index < prev.length; index += 1) {
    const left = prev[index];
    const right = next[index];
    if (!left || !right || !sameCell(left, right)) return false;
  }
  return true;
}

function Pile({
  pileRef,
  mark,
  title,
  detail,
  lifted,
  secret = false,
  hideLift = false,
  sourceHidden = false,
  heldHidden = false,
  heldLabel,
  heldDrag,
  hot = false,
  enabled,
  onPointerDown,
  onClick,
  label,
  children,
}: {
  pileRef?: Ref<HTMLDivElement>;
  mark?: "deck" | "discard";
  title: string;
  detail?: string;
  lifted: ReactNode;
  secret?: boolean;
  hideLift?: boolean;
  sourceHidden?: boolean;
  heldHidden?: boolean;
  heldLabel?: string;
  heldDrag?: {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  };
  hot?: boolean;
  enabled: boolean;
  onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      ref={pileRef}
      data-skyjo-pile={mark}
      className="flex w-12 flex-col items-center"
    >
      <div className="relative w-full">
        <button
          type="button"
          disabled={!enabled}
          onPointerDown={onPointerDown}
          onClick={onClick}
          aria-label={label}
          className={`relative z-10 block w-full touch-none ${
            sourceHidden ? "opacity-0" : ""
          }`}
        >
          {isValidElement(children)
            ? cloneElement(children as ReactElement<{ highlight?: boolean }>, {
                highlight: enabled || hot,
              })
            : children}
        </button>
        {lifted && !hideLift ? (
          <div
            data-skyjo-held
            role={heldDrag ? "button" : undefined}
            aria-label={heldDrag ? heldLabel : undefined}
            onPointerDown={heldDrag?.onPointerDown}
            className={`absolute inset-0 z-20 touch-none ${
              heldDrag
                ? "cursor-grab active:cursor-grabbing"
                : "pointer-events-none"
            } ${heldHidden ? "opacity-0" : ""} ${
              secret
                ? "translate-y-[-70%] -rotate-6"
                : "-translate-x-0.5 -translate-y-2"
            }`}
          >
            {lifted}
          </div>
        ) : null}
      </div>
      <p className="mt-1 h-3 truncate text-[9px] leading-3 font-bold tracking-wide text-white/55 uppercase">
        {title}
        {detail ? ` ${detail}` : ""}
      </p>
    </div>
  );
}

function Summary({
  view,
  onAction,
  onQuit,
  onRefresh,
  busy,
  settings,
  onSettings,
}: {
  view: GameView;
  onAction: PlayAction;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  busy: boolean;
  settings: SkyjoSettings;
  onSettings: (patch: Partial<SkyjoSettings>) => void;
}) {
  const finished = view.phase === "over";
  const [boards, setBoards] = useState(false);
  const placed = ranked(view.players);
  const spotlight = finished ? gameWinners(view) : roundWinners(view);
  const spotlightScore = finished
    ? (spotlight[0]?.total ?? 0)
    : roundPoints(view, spotlight[0]?.id);
  const you = placed.find((entry) => entry.player.isYou);
  return (
    <Shell
      code={view.code}
      onQuit={onQuit}
      onRefresh={onRefresh}
      settings={settings}
      onSettings={onSettings}
    >
      <p className="text-center text-sm font-bold text-white/60">
        {finished ? "Partie terminée" : `Manche ${view.round}`}
      </p>
      <div className="mt-3 rounded-3xl border border-amber-200/30 bg-gradient-to-b from-amber-300/25 to-white/5 px-5 py-5 text-center">
        <Trophy className="mx-auto size-8 text-amber-300" aria-hidden />
        <p className="mt-2 text-xs font-bold tracking-[0.22em] text-amber-100/80">
          {finished
            ? spotlight.length > 1
              ? "VAINQUEURS"
              : "VAINQUEUR"
            : "MEILLEURE MANCHE"}
        </p>
        <p className="mt-1 text-3xl leading-tight font-extrabold tracking-tight text-balance">
          {joinNames(spotlight.map((player) => player.name))}
        </p>
        <p className="mt-1 text-lg font-bold text-amber-100">
          {spotlightScore} pts
        </p>
        {spotlight.some((player) => player.isYou) ? (
          <p className="mt-1 text-sm font-bold text-amber-200">
            {spotlight.length > 1
              ? "Tu partages la première place"
              : "C’est toi"}
          </p>
        ) : null}
      </div>
      {you && !boards ? (
        <p className="mt-3 text-center text-sm font-extrabold text-amber-100">
          {standingLine(you, placed)}
        </p>
      ) : null}
      <p className="mt-5 text-center text-xs font-bold tracking-[0.22em] text-white/45">
        {boards ? "JEUX DE LA MANCHE" : "CLASSEMENT"}
      </p>
      {boards ? (
        <div className="mt-3 flex flex-col gap-4">
          {placed.map(({ player }) => {
            const score = view.summary?.find(
              (entry) => entry.playerId === player.id
            );
            return (
              <section
                key={player.id}
                className={`rounded-2xl p-2.5 ${
                  player.isYou
                    ? "border-2 border-amber-300 bg-amber-300/15"
                    : "border-2 border-transparent bg-white/10"
                }`}
              >
                <p className="relative mb-2 flex items-center gap-2 text-sm font-extrabold">
                  <ReactionMark playerId={player.id} />
                  <span className="truncate">{player.name}</span>
                  {player.isYou ? (
                    <span className="shrink-0 rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-[#1a1405]">
                      TOI
                    </span>
                  ) : null}
                  <span className="ml-auto shrink-0 tabular-nums">
                    {score ? `Manche ${score.points}` : `${player.total} pts`}
                  </span>
                </p>
                <EndGrid player={player} />
              </section>
            );
          })}
        </div>
      ) : (
        <ol className="mt-2 flex flex-col gap-2">
          {placed.map(({ player, place }) => {
            const score = view.summary?.find(
              (entry) => entry.playerId === player.id
            );
            const color =
              AVATAR[
                view.players.findIndex((entry) => entry.id === player.id)
              ] ?? AVATAR[0];
            return (
              <li
                key={player.id}
                className={`flex items-center gap-3 rounded-2xl p-2.5 ${
                  player.isYou
                    ? "border-2 border-amber-300 bg-amber-300/15"
                    : "border-2 border-transparent bg-white/10"
                }`}
              >
                <RankBadge place={place} />
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-extrabold ${color}`}
                  aria-hidden
                >
                  {initial(player.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="relative flex min-w-0 items-center gap-1.5 font-extrabold">
                    <ReactionMark playerId={player.id} />
                    <Presence player={player} />
                    <span className="truncate">{player.name}</span>
                    {player.isYou ? (
                      <span className="shrink-0 rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-[#1a1405]">
                        TOI
                      </span>
                    ) : null}
                    <PresenceNote
                      player={player}
                      rejoin={view.phase === "between"}
                    />
                  </p>
                  {score?.doubled ? (
                    <p className="text-xs font-semibold text-amber-100/80">
                      {score.raw} ×2 cette manche
                    </p>
                  ) : null}
                </div>
                <div className="text-right">
                  <p className="text-base font-extrabold tabular-nums">
                    {player.total} pts
                  </p>
                  {score ? (
                    <p className="text-[11px] font-semibold text-white/50 tabular-nums">
                      Manche {score.points}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div className="mt-auto flex flex-col gap-2 pt-4">
        <button
          type="button"
          className={secondaryButton}
          onClick={() => setBoards((open) => !open)}
        >
          {boards ? "Classement" : "Voir les jeux"}
        </button>
        {view.phase === "between" ? (
          <button
            type="button"
            className={primaryButton}
            disabled={busy}
            onClick={() => onAction({ type: "next-round" })}
          >
            Manche suivante
          </button>
        ) : view.youAreHost ? (
          <button
            type="button"
            className={primaryButton}
            disabled={!view.actions.rematch || busy}
            onClick={() => onAction({ type: "rematch" })}
          >
            Nouvelle partie
          </button>
        ) : (
          <p className="text-center text-sm font-bold text-white/60">
            L’hôte peut relancer la partie
          </p>
        )}
        {view.phase === "over" ? (
          <button type="button" className={secondaryButton} onClick={onQuit}>
            Retour à l’accueil
          </button>
        ) : null}
      </div>
    </Shell>
  );
}

const AVATAR = [
  "bg-amber-300 text-[#1a1405]",
  "bg-emerald-400 text-[#052117]",
  "bg-sky-400 text-[#041820]",
  "bg-rose-400 text-[#2a0810]",
  "bg-violet-400 text-[#160826]",
  "bg-orange-400 text-[#2a1204]",
  "bg-teal-300 text-[#04201c]",
  "bg-fuchsia-400 text-[#240818]",
];

function EndGrid({ player }: { player: ViewPlayer }) {
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-2">
      {player.grid.map((cell, index) => (
        <CardFace
          key={index}
          size="sm"
          value={cell.value}
          faceUp={cell.faceUp}
          empty={cell.empty}
          framed={player.isYou}
          indices={player.isYou}
          settle
          label={
            cell.empty
              ? `Colonne retirée, case ${index + 1}`
              : `${player.name}, ${cell.value ?? "carte"}, case ${index + 1}`
          }
        />
      ))}
    </div>
  );
}

const REVEAL_STEP_MS = 1100;
const REVEAL_HOLD_MS = 1800;

function RoundReveal({
  previous,
  view,
  settings,
  onSettings,
  onQuit,
  onRefresh,
  onDone,
}: {
  previous: GameView;
  view: GameView;
  settings: SkyjoSettings;
  onSettings: (patch: Partial<SkyjoSettings>) => void;
  onQuit: () => void;
  onRefresh: () => void | Promise<void>;
  onDone: () => void;
}) {
  const steps = useMemo(() => revealSteps(previous, view), [previous, view]);
  const beats = useMemo(() => revealBeats(steps), [steps]);
  const basePlayers = useMemo(
    () => gridsAtReveal(previous, view),
    [previous, view]
  );
  const [tick, setTick] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const { beat, flipped, cleared } = revealProgress(beats, tick);
  const playerId =
    beat?.kind === "flip" ? steps[beat.step]?.playerId : beat?.playerId;
  const grids = gridsAfter(basePlayers, steps, flipped, cleared);
  const player = view.players.find((entry) => entry.id === playerId);
  const before = previous.players.find((entry) => entry.id === playerId);
  const grid = playerId ? grids.get(playerId) : undefined;
  const running = grid ? visibleScore(grid) : 0;
  const mine = steps.filter((step) => step.playerId === playerId);
  const shown = mine.filter((step) =>
    steps.slice(0, flipped).some((doneStep) => doneStep === step)
  ).length;

  useEffect(() => {
    if (beats.length === 0 || tick >= beats.length) {
      const pause = window.setTimeout(() => done.current(), REVEAL_HOLD_MS);
      return () => window.clearTimeout(pause);
    }
    const timer = window.setTimeout(
      () => setTick((current) => current + 1),
      REVEAL_STEP_MS
    );
    return () => window.clearTimeout(timer);
  }, [beats.length, tick]);

  return (
    <Shell
      code={view.code}
      onQuit={onQuit}
      onRefresh={onRefresh}
      felt
      status="Fin de manche"
      settings={settings}
      onSettings={onSettings}
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-6">
        <p className="text-center text-xs font-bold tracking-[0.22em] text-white/45">
          RETOUR DES CARTES
        </p>
        <p className="text-center text-2xl font-extrabold" aria-live="polite">
          {player?.name ?? ""}
        </p>
        {player ? (
          <div className="pt-3">
            <div className="flex items-center rounded-full bg-black/40 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)]">
              <p className="px-3 py-1.5 text-base leading-none font-bold tabular-nums">
                <RoundScore
                  key={player.id}
                  value={running}
                  label={`Score visible ${running}`}
                  idleClass="text-white/70"
                  popClass="text-sm"
                />
              </p>
              <span className="h-5 w-px bg-white/30" aria-hidden="true" />
              <p
                className="px-3 py-1.5 text-lg leading-none font-extrabold tabular-nums"
                aria-label={`Score total ${before?.total ?? player.total}`}
              >
                {before?.total ?? player.total}
              </p>
            </div>
          </div>
        ) : null}
        <p className="text-center text-sm font-bold text-white/60">
          {shown} / {mine.length}
        </p>
        {view.players.map((entry) => (
          <div
            key={entry.id}
            className={`w-full max-w-xs ${entry.id === playerId ? "" : "hidden"}`}
          >
            <div className="grid grid-cols-4 gap-x-3 gap-y-2.5">
              {(grids.get(entry.id) ?? entry.grid).map((cell, index) => (
                <CardFace
                  key={index}
                  value={cell.value}
                  faceUp={cell.faceUp}
                  empty={cell.empty}
                  framed={entry.isYou}
                  indices={entry.isYou}
                  label={
                    cell.empty
                      ? `Case ${index + 1} retirée`
                      : cell.faceUp
                        ? `${cell.value}, case ${index + 1}`
                        : `Carte cachée, case ${index + 1}`
                  }
                />
              ))}
            </div>
          </div>
        ))}
        <button
          type="button"
          className={`${secondaryButton} mt-2 max-w-xs`}
          onClick={() => done.current()}
        >
          Passer
        </button>
      </div>
    </Shell>
  );
}

type RevealBeat =
  | { kind: "show" | "settle"; playerId: string }
  | { kind: "flip"; step: number };

function revealBeats(steps: RevealCard[]) {
  const beats: RevealBeat[] = [];
  let previous: string | null = null;
  steps.forEach((step, index) => {
    if (step.playerId !== previous) {
      beats.push({ kind: "show", playerId: step.playerId });
      previous = step.playerId;
    }
    beats.push({ kind: "flip", step: index });
    const next = steps[index + 1];
    if (!next || next.playerId !== step.playerId) {
      beats.push({ kind: "settle", playerId: step.playerId });
    }
  });
  return beats;
}

function revealProgress(beats: RevealBeat[], tick: number) {
  const cursor =
    beats.length === 0 ? 0 : Math.min(tick, beats.length - 1);
  let flipped = 0;
  let cleared = 0;
  beats.forEach((beat, index) => {
    if (beat.kind !== "flip") return;
    if (index <= cursor) flipped += 1;
    if (index < cursor) cleared += 1;
  });
  return { beat: beats[cursor], flipped, cleared };
}

function visibleScore(grid: ViewCell[]) {
  return grid.reduce(
    (total, cell) =>
      total + (cell.faceUp && !cell.empty ? (cell.value ?? 0) : 0),
    0
  );
}

function gridsAtReveal(previous: GameView, view: GameView) {
  const placed = view.placed;
  if (!placed) return previous.players;
  return previous.players.map((player) => {
    if (player.id !== placed.playerId) return player;
    const final = view.players.find((entry) => entry.id === player.id);
    const column = placed.index % 4;
    const slots = [column, column + 4, column + 8];
    const alreadyGone =
      slots.every((slot) => final?.grid[slot]?.empty) &&
      slots.every((slot) => {
        if (slot === placed.index) return true;
        const cell = player.grid[slot];
        return !cell || cell.empty || cell.faceUp;
      });
    return {
      ...player,
      grid: player.grid.map((cell, index) => {
        if (alreadyGone && slots.includes(index)) {
          return { empty: true, faceUp: false, value: null };
        }
        if (index !== placed.index) return cell;
        const now = final?.grid[index];
        if (now && !now.empty && now.faceUp) return { ...now };
        return { empty: false, faceUp: true, value: placed.value };
      }),
    };
  });
}

function revealSteps(previous: GameView, view: GameView) {
  const steps = [...(view.uncovered ?? [])];
  const known = new Set(steps.map((step) => `${step.playerId}:${step.index}`));
  for (const player of previous.players) {
    const final = view.players.find((entry) => entry.id === player.id);
    player.grid.forEach((cell, index) => {
      const key = `${player.id}:${index}`;
      if (
        known.has(key) ||
        cell.empty ||
        cell.faceUp ||
        (view.placed?.playerId === player.id && view.placed.index === index)
      ) {
        return;
      }
      const now = final?.grid[index];
      if (!now || now.empty || !now.faceUp || now.value == null) return;
      const place = steps.findIndex(
        (step) => step.playerId === player.id && step.index > index
      );
      const card = { playerId: player.id, index, value: now.value };
      if (place >= 0) {
        steps.splice(place, 0, card);
      } else {
        const order = previous.players.map((entry) => entry.id);
        const mine = order.indexOf(player.id);
        const lastOwn = steps.findLastIndex(
          (step) => step.playerId === player.id
        );
        const insertAt =
          lastOwn >= 0
            ? lastOwn + 1
            : steps.findIndex((step) => order.indexOf(step.playerId) > mine);
        steps.splice(insertAt >= 0 ? insertAt : steps.length, 0, card);
      }
      known.add(key);
    });
  }
  return steps;
}

function gridsAfter(
  players: ViewPlayer[],
  steps: RevealCard[],
  flipped: number,
  cleared: number
) {
  const grids = new Map<string, ViewCell[]>(
    players.map((player) => [
      player.id,
      player.grid.map((cell) => ({ ...cell })),
    ])
  );
  steps.slice(0, flipped).forEach((step, index) => {
    const grid = grids.get(step.playerId);
    const cell = grid?.[step.index];
    if (!grid || !cell) return;
    grid[step.index] = { empty: false, faceUp: true, value: step.value };
    if (index < cleared) clearShownColumn(grid, step.index);
  });
  return grids;
}

function clearShownColumn(grid: ViewCell[], index: number) {
  const column = index % 4;
  const slots = [column, column + 4, column + 8].map((slot) => grid[slot]);
  const value = slots[0]?.value;
  if (
    slots.some((slot) => !slot || slot.empty || !slot.faceUp) ||
    value === null ||
    value === undefined ||
    slots.some((slot) => slot?.value !== value)
  ) {
    return;
  }
  for (const slot of [column, column + 4, column + 8]) {
    grid[slot] = { empty: true, faceUp: false, value: null };
  }
}

function RankBadge({ place }: { place: number }) {
  const tone =
    place === 1
      ? "bg-amber-300 text-[#1a1405]"
      : place === 2
        ? "bg-zinc-300 text-[#1a1405]"
        : place === 3
          ? "bg-orange-400 text-[#2a1204]"
          : "bg-white/15 text-white/80";
  return (
    <span
      className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${tone}`}
    >
      {place}
    </span>
  );
}

function ranked(players: ViewPlayer[]) {
  const sorted = [...players].sort(
    (a, b) => a.total - b.total || a.name.localeCompare(b.name, "fr")
  );
  let place = 1;
  return sorted.map((player, index) => {
    if (index > 0 && player.total !== sorted[index - 1]?.total) {
      place = index + 1;
    }
    return { player, place };
  });
}

function gameWinners(view: GameView) {
  const winners = view.players.filter((player) =>
    view.winners.includes(player.id)
  );
  return winners.length > 0 ? winners : view.players.slice(0, 1);
}

function roundWinners(view: GameView) {
  const scores = view.summary ?? [];
  if (scores.length === 0) return gameWinners(view);
  const best = Math.min(...scores.map((score) => score.points));
  const ids = new Set(
    scores
      .filter((score) => score.points === best)
      .map((score) => score.playerId)
  );
  const winners = view.players.filter((player) => ids.has(player.id));
  return winners.length > 0 ? winners : gameWinners(view);
}

function roundPoints(view: GameView, playerId: string | undefined) {
  return (
    view.summary?.find((score) => score.playerId === playerId)?.points ?? 0
  );
}

function standingLine(
  you: { player: ViewPlayer; place: number },
  placed: { player: ViewPlayer; place: number }[]
) {
  const shared =
    placed.filter((entry) => entry.player.total === you.player.total).length >
    1;
  if (you.place === 1) {
    return shared ? "Tu partages la première place" : "Tu es en tête";
  }
  const gap = you.player.total - (placed[0]?.player.total ?? you.player.total);
  return `Tu es ${placeLabel(you.place)} · ${gap} pts du premier`;
}

function placeLabel(place: number) {
  return place === 1 ? "1er" : `${place}e`;
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} et ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} et ${names.at(-1)}`;
}

function initial(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

const primaryButton =
  "flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-amber-300 text-lg font-extrabold text-[#1a1405] disabled:opacity-40";
const secondaryButton =
  "flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/10 font-bold disabled:opacity-40";
