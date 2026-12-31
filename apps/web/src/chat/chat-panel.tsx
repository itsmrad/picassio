import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Clapperboard, History, Plus, X } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { useAssets } from "../dock/assets.ts";
import { startsWithBrief } from "../dock/open.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { useKept } from "../lib/kept.ts";
import { RunLine, useRunNews } from "../runs/run-line.tsx";
import { useRun } from "../runs/server.ts";
import { openKeys } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { menuSurface } from "../ui/menu-items.tsx";
import { part } from "../ui/part.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { Composer } from "./composer.tsx";
import { useEdits } from "./edits.ts";
import { menuRow } from "./picker.tsx";
import { serverChat, toTurns, useEngines } from "./server.ts";
import { type ChatStore, createChat } from "./store.ts";
import { suggestions } from "./suggestions.ts";
import { offerIn, type TurnActions, TurnView } from "./turn.tsx";
import { type Chat, type Edit, isActive, type Mode, type Turn } from "./types.ts";
import { type Films, useFilms, waitsForFilms } from "./use-films.ts";

/** Loaded when it is first opened. Most visits only need the conversation. */
const MakeVideo = lazy(async () => ({
  default: (await import("../runs/make-video.tsx")).MakeVideo,
}));
const FilmSetup = part(async () => (await import("./films.tsx")).FilmSetup, null);
const NO_EDITS: Edit[] = [];

/** The conversation about the open project. */
export function ChatPanel() {
  const projectId = useEditor((s) => s.projectId);
  const [chat, setChat] = useState<ChatStore | null>(null);
  const [video, setVideo] = useState(startsWithBrief);
  const [wasOpen, setWasOpen] = useState(false);
  const newest = useRun(projectId);
  const { run } = newest;
  useRunNews(newest, video);
  const state = run && `${run.id} ${run.status} ${run.message ?? ""}`;
  const [seen, setSeen] = useKept<string>(`picassio.video.seen.${projectId}`, "");
  if (video && state && state !== seen) setSeen(state);
  useEffect(() => {
    const store = createChat(serverChat(projectId), projectId);
    setChat(store);
    return () => store.getState().close();
  }, [projectId]);
  return (
    <aside aria-label="Chat" className="flex h-full min-h-0 flex-col bg-bg-1">
      {video ? (
        <>
          <header className="flex h-9 flex-none items-center gap-0.5 pr-2 pl-4">
            <h2 className="flex-1 font-semibold">A whole video</h2>
            <Button
              size="sm"
              look="quiet"
              onClick={() => {
                // Or a reload would open the brief again.
                history.replaceState(null, "");
                setVideo(false);
                setWasOpen(true);
              }}
            >
              Back to chat
            </Button>
          </header>
          <Suspense fallback={null}>
            <MakeVideo {...newest} />
          </Suspense>
        </>
      ) : (
        chat && (
          <Conversation
            chat={chat}
            focused={wasOpen}
            line={<RunLine run={run} seen={state === seen} onOpen={() => setVideo(true)} />}
            onVideo={() => setVideo(true)}
          />
        )
      )}
    </aside>
  );
}

interface ConversationProps {
  chat: ChatStore;
  /** Starts with the keyboard in the message field. */
  focused: boolean;
  /** About the video that is being made. */
  line: React.ReactNode;
  /** Opens the screen that makes a whole video. */
  onVideo(): void;
}
function Conversation({ chat, focused, line, onVideo }: ConversationProps) {
  // Not the draft: a key press would draw the whole conversation again.
  const { messages, older, loading, error, chatId } = useStore(
    chat,
    useShallow(({ messages, older, loading, error, chatId }) => ({
      messages,
      older,
      loading,
      error,
      chatId,
    })),
  );
  const { open, write, stop } = chat.getState();
  const turns = useMemo(() => toTurns(messages), [messages]);
  const edits = useEdits();
  const editor = useEditorStore();
  const engines = useEngines();
  const [chosen, setModel] = useKept<string>("picassio.chat.model", "");
  const [picked, setPicked] = useState("");
  const [mode, setMode] = useKept<Mode>("picassio.chat.mode", "edit");
  const field = useRef<HTMLTextAreaElement>(null);
  const kept = engines.models.find((e) => e.id === chosen);
  // A choice from an earlier visit whose key is gone. Picked just now, it says what it needs.
  const lostKey = kept?.paidBy === "key" && kept.unavailable && picked !== chosen;
  const model = kept && !lostKey ? chosen : usualModel(engines);
  const busy = turns.some(isActive);
  const priced = turns.findLastIndex(offerIn);
  const isEmpty = useEditor((s) => s.doc.tracks.every((track) => !track.clips.length));
  const waits = waitsForFilms(turns.at(-1));
  // Whoever edits footage is not asked about films.
  const films = useFilms(waits || (isEmpty && !busy));
  const showFilms = !films?.ready || waits;
  const queries = useQueryClient();
  useEffect(() => {
    // An answer can use up a subscription, or show that it works again.
    if (!busy) void queries.invalidateQueries({ queryKey: ["chat-engines"] });
  }, [busy, queries]);
  useEffect(() => {
    if (focused) field.current?.focus();
  }, [focused]);

  const latest = useRef({ edits, model });
  latest.current = { edits, model };
  const actions = useMemo<TurnActions>(() => {
    const undo = (turn: Turn) => editor.getState().undo(turn.groupId);
    const { stop, retry, decide, send, answerOffer } = chat.getState();
    return {
      stop,
      retry: (turn) => retry(turn, latest.current.model),
      decide,
      answerOffer: (turn, step, accept) => answerOffer(turn, step, accept, latest.current.model),
      undo,
      async resend(turn, text, onArrived) {
        const { edits, model } = latest.current;
        const standing = edits.get(turn.groupId)?.some((e) => !e.undone);
        if (standing && !(await undo(turn))) return false;
        const { attachments, mode } = turn;
        return send({ text, attachments, mode, model }, onArrived);
      },
      openSettings: openKeys,
    };
  }, [chat, editor]);
  const stopAnswer = () => {
    const turn = turns.find(isActive);
    if (turn) void stop(turn);
  };
  useShortcut("/", "Write in the chat", () => field.current?.focus(), { group: "Chat" });
  useShortcut("mod+.", "Stop the answer", stopAnswer, { group: "Chat", enabled: busy });

  return (
    <>
      <header className="flex h-9 flex-none items-center gap-0.5 pr-2 pl-4">
        <h2 className="flex-1 font-semibold">Chat</h2>
        <IconButton label="Make a whole video" onClick={onVideo}>
          <Clapperboard aria-hidden />
        </IconButton>
        <PastChats chat={chat} />
        <IconButton
          label="New chat"
          disabled={!turns.length}
          onClick={() => {
            void open(null);
            field.current?.focus();
          }}
        >
          <Plus aria-hidden />
        </IconButton>
      </header>
      <Log key={chatId ?? "new"} count={turns.length}>
        {older && (
          <p className="text-sm text-text-2">Only the newest messages of this chat are shown.</p>
        )}
        {turns.map((turn, i) => (
          <TurnView
            key={turn.id}
            turn={turn}
            edits={edits.get(turn.groupId) ?? NO_EDITS}
            last={i === turns.length - 1}
            canAgree={i === priced && !busy}
            outdated={i < priced}
            actions={actions}
          />
        ))}
        {!turns.length && !loading && !error && (
          <Suggestions
            films={films}
            onVideo={onVideo}
            onPick={(idea) => {
              write({ text: idea });
              field.current?.focus();
            }}
          />
        )}
      </Log>
      {line}
      {films && showFilms && (
        <FilmSetup
          films={films}
          onGoOn={() => void chat.getState().send({ text: "Go on", attachments: [], mode, model })}
        />
      )}
      <Finished turn={turns.at(-1)} />
      <Waiting chat={chat} busy={busy} />
      {error && (
        <div role="alert" className="mx-4 flex items-center gap-2 py-2 text-sm">
          <CircleAlert size={14} className="flex-none text-danger" aria-hidden />
          <span className="flex-1">{error.text}</span>
          {error.retry && (
            <Button size="sm" onClick={error.retry}>
              Try again
            </Button>
          )}
        </div>
      )}
      <Composer
        chat={chat}
        field={field}
        busy={busy}
        onStop={stopAnswer}
        engines={engines.models}
        hint={engines.hint}
        model={model}
        onModel={(id) => {
          setPicked(id);
          setModel(id);
        }}
        mode={mode}
        onMode={setMode}
      />
    </>
  );
}

/** The first that can answer, when the usual one has no key. */
function usualModel({ default: usual, models }: ReturnType<typeof useEngines>) {
  const able = models.filter((m) => !m.unavailable);
  // A program on this computer needs no key, so it is the shortest way to a first answer.
  const next = able[0] ?? models.find((m) => m.tier === "own");
  return able.some((m) => m.id === usual) ? usual : (next?.id ?? usual);
}

/** Tells people who cannot see it that the answer they waited for is complete. */
function Finished({ turn }: { turn: Turn | undefined }) {
  const [watched, setWatched] = useState("");
  if (turn && isActive(turn) && watched !== turn.id) setWatched(turn.id);
  return (
    <p role="status" className="sr-only">
      {turn?.status === "done" && turn.id === watched && "The answer is finished."}
    </p>
  );
}

/** Messages written while an answer was in progress. */
function Waiting({ chat, busy }: { chat: ChatStore; busy: boolean }) {
  const queue = useStore(chat, (s) => s.queue);
  const { unqueue, sendNext } = chat.getState();
  if (!queue.length) return null;
  return (
    <section
      aria-label="Next"
      className="mx-4 flex flex-col gap-1 border-t border-bg-3 pt-2 text-sm"
    >
      <h3 className="flex h-6 items-center justify-between text-text-2">
        {busy ? "Next" : "Not sent yet"}
        {!busy && (
          <Button size="sm" onClick={() => void sendNext()}>
            Send now
          </Button>
        )}
      </h3>
      <ul className="max-h-24 overflow-y-auto">
        {queue.map(({ id, text }) => (
          <li key={id} className="flex items-center gap-2">
            <span className="flex-1 truncate">{text}</span>
            <IconButton size="sm" label="Remove this message" onClick={() => void unqueue(id)}>
              <X aria-hidden />
            </IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Follows new text while the reader is at the end, and leaves them alone when they scrolled up. */
function Log({ count, children }: { count: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const following = useRef(true);
  const toEnd = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (following.current) toEnd();
    });
    observer.observe(content.current!);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  // A message the person just sent is always shown.
  useEffect(() => {
    following.current = true;
    toEnd();
  }, [count]);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        role="log"
        aria-label="Conversation"
        // Steps and text change many times a second; turns say when they end.
        aria-live="off"
        className="h-full overflow-y-auto"
        onScroll={() => {
          const el = box.current!;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAtEnd(following.current);
        }}
      >
        <div ref={content} className="flex min-h-full flex-col justify-end gap-4 px-4 pt-1 pb-2">
          {children}
        </div>
      </div>
      {!atEnd && (
        <Button
          size="sm"
          className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-float"
          onClick={toEnd}
        >
          Jump to latest
        </Button>
      )}
    </div>
  );
}

interface SuggestionsProps {
  films: Films | undefined;
  onPick(idea: string): void;
  onVideo(): void;
}
function Suggestions({ films, onPick, onVideo }: SuggestionsProps) {
  const doc = useEditor((s) => s.doc);
  // The project itself only knows the files on its timeline.
  const { data: files } = useAssets(useEditor((s) => s.projectId));
  const ideas = suggestions(doc, !!files?.some((file) => file.status === "ready"));
  const empty = doc.tracks.every((t) => !t.clips.length);
  const idea = (text: string) => (
    <button
      type="button"
      className="w-full rounded-control bg-bg-2 px-3 py-1.5 touch:min-h-11 text-left hover:bg-bg-3"
      onClick={() => onPick(text)}
    >
      {text}
    </button>
  );
  return (
    <section aria-label="Suggestions" className="flex flex-col gap-2">
      {empty && films?.ready && (
        <>
          <p className="text-text-2">
            Ask for a film from nothing. It is free, and 30 seconds of film take about{" "}
            {films.minutes} minutes here. For example:
          </p>
          {idea("30 seconds about why an octopus has three hearts")}
        </>
      )}
      <p className="text-text-2">
        {ideas.length
          ? "Ask for a cut, captions, music, or a new look. For example:"
          : "Upload footage, then ask for a cut here. Or start from words:"}
      </p>
      <ul className="flex flex-col gap-1.5">
        {ideas.map((text) => (
          <li key={text}>{idea(text)}</li>
        ))}
        {empty && (
          <li>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-control bg-bg-2 px-3 py-1.5 text-left hover:bg-bg-3"
              onClick={onVideo}
            >
              <Clapperboard size={16} strokeWidth={1.5} aria-hidden /> Make a whole video from a
              brief
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

function PastChats({ chat }: { chat: ChatStore }) {
  const chats = useStore(chat, (s) => s.chats);
  const chatId = useStore(chat, (s) => s.chatId);
  const { open, remove } = chat.getState();
  const [removing, setRemoving] = useState<Chat | null>(null);
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <IconButton label="Past chats" disabled={!chats.length}>
            <History aria-hidden />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={`${menuSurface} w-72`}>
            {chats.map((c) => (
              <DropdownMenu.Item
                key={c.id}
                className={`${menuRow} flex justify-between gap-2 ${c.id === chatId ? "font-semibold" : ""}`}
                onSelect={() => void open(c.id)}
              >
                <span className="truncate">{c.title || "New chat"}</span>
                <time className="flex-none text-sm font-normal text-text-2" dateTime={c.updatedAt}>
                  {new Date(c.updatedAt).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "short",
                  })}
                </time>
              </DropdownMenu.Item>
            ))}
            {chatId && (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-bg-3" />
                <DropdownMenu.Item
                  className={`${menuRow} text-danger`}
                  onSelect={() => setRemoving(chats.find((c) => c.id === chatId) ?? null)}
                >
                  Delete this chat
                </DropdownMenu.Item>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete "${removing?.title || "New chat"}"?`}
        description="You can't get the conversation back. The edits it made stay in the project."
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              look="danger"
              onClick={() => {
                setRemoving(null);
                void remove(removing!.id);
              }}
            >
              Delete chat
            </Button>
          </>
        }
      />
    </>
  );
}
