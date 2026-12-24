"use client";

import * as React from "react";
import { getToolName, isToolUIPart, type ReasoningUIPart } from "ai";
import {
  ArrowLeftRightIcon,
  BookmarkIcon,
  BrainIcon,
  CalendarClockIcon,
  CalendarIcon,
  CalendarPlusIcon,
  CalendarSyncIcon,
  CalendarX2Icon,
  CircleAlertIcon,
  CircleDotIcon,
  CircleStopIcon,
  CopyIcon,
  FileCodeIcon,
  FolderGit2Icon,
  GaugeIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  KeyRoundIcon,
  MailIcon,
  QrCodeIcon,
  RotateCcwIcon,
  SearchCodeIcon,
  UsersIcon,
  WalletIcon,
  WorkflowIcon,
  HistoryIcon,
  WrenchIcon,
  ChartCandlestickIcon,
} from "lucide-react";

import { AgentAvatar, AgentAvatarStack } from "@/components/agents/agent-avatar";
import { notOn, spendsFromWallet, useWalletKey } from "@/components/apps/agent-access";
import { isBusy, useRun } from "@/stores/session-store";
import { AppMark } from "@/components/apps/apps-catalog";
import { PlaybookReport } from "@/components/apps/playbooks-center";
import { ConnectRequest } from "@/components/agents/connect-request";
import { SetupRequest } from "@/components/agents/setup-request";
import {
  BridgeApproval,
  PositionApproval,
  positionOf,
  bridgeOf,
  LendingApproval,
  lendingOf,
  PaymentApproval,
  paymentOf,
  SwapApproval,
  swapOf,
} from "@/components/agents/transaction-approval";
import { WalletDeposit, depositOf, type Deposit } from "@/components/agents/wallet-deposit";
import { WalletLimits } from "@/components/agents/wallet-limits";
import { EmailApproval, draftOf } from "@/components/agents/email-approval";
import { CalendarOffer, offerOf } from "@/components/agents/calendar-offer";
import { ScheduleProposal, proposalOf } from "@/components/agents/schedule-proposal";
import {
  RulesProposal,
  rulesProposalOf,
  StrategyCard,
  strategyProposalOf,
  strategyStartedOf,
} from "@/components/agents/perps-cards";
import {
  IdeasCard,
  ideasOf,
  OpportunitiesCard,
  opportunitiesOf,
  type IdeasAnswer,
  type OpportunitiesAnswer,
} from "@/components/agents/idea-cards"
import {
  OddsCard,
  oddsOf,
  BetCard,
  betOf,
  PositionsCard,
  positionsOf,
  PredictionMarketCard,
  predictionMarketOf,
  type OddsAnswer,
  type BetAnswer,
  type PositionsAnswer,
  type PredictionMarketAnswer,
} from "@/components/agents/prediction-cards"
import { CompareCard, compareOf, type CompareAnswer } from "@/components/agents/compare-cards"
import { PlaybookOfferCard, playbookOfferOf } from "@/components/agents/playbook-offer"
import { ChatSenderProvider } from "@/components/agents/chat-sender";
import {
  BetApproval,
  betApprovalOf,
  PredictionRulesProposal,
  predictionRulesProposalOf,
} from "@/components/agents/prediction-approvals"
import {
  AccountCard,
  BookCard,
  CandlesCard,
  QuotesCard,
  bookOf,
  candlesOf,
  perpAccountOf,
  quotesOf,
  type AccountAnswer,
  type BookAnswer,
  type CandlesAnswer,
  type Quotes,
} from "@/components/agents/market-cards";
import { useWorkspace } from "@/components/agents/use-workspace";
import {
  AIHandoff,
  AIHandoffJoined,
  type HandoffStatus,
} from "@/components/kokonutui/ai-handoff";
import { AILoadingState } from "@/components/kokonutui/ai-loading";
import { AIPrompt, type PromptCommand } from "@/components/kokonutui/ai-prompt";
import {
  AIToolApproval,
  type ToolApprovalCall,
} from "@/components/kokonutui/ai-tool-approval";
import {
  AIToolCalls,
  type ToolCallItem,
} from "@/components/kokonutui/ai-tool-calls";
import { Markdown } from "@/components/agents/markdown";
import { useConversation } from "@/components/agents/use-conversation";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { toast } from "@/components/ui/toast";
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { useAnimation } from "@/hooks/use-animation";
import { displayName, modelName } from "@/lib/agents";
import { ApprovalSwitch } from "@/components/agents/agent-approvals";
import { AgentModelSelector } from "@/components/agents/agent-model-selector";
import { errorInfo } from "@/lib/api/errors";
import type { Agent, AltanaChainKey, ApprovalOutput, ChatMessage } from "@/lib/api/types";
import { EVERYONE, mentionPattern } from "@/lib/mentions";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";
import { marketCommandOptions, slashCommands, slashPrefixLength, type SlashActions } from "@/lib/slash-commands";
import { toolLabel } from "@/lib/tool-labels";

type Part = ChatMessage["parts"][number];

/**
 * A conversation with an agent: the thread and the composer. The agent
 * writes its replies in the background (they carry on if you close the tab)
 * and the thread follows them live (useConversation). The id is the
 * conversation's: a new chat picks one, and its first message creates it.
 */
export function ChatView({
  organisationId,
  agentId,
  conversationId,
  initialMessages,
  initialRunning,
  agentName,
  agentAvatar,
  agentRole,
  model,
  onStarted,
  onReplyFinished,
  group,
  slashActions,
  groupCommands,
  follow,
  footer,
  emptyExtra,
  placeholder,
  onWriting,
}: {
  organisationId: string;
  agentId: string;
  conversationId: string;
  initialMessages: ChatMessage[];
  /** A run was going when the conversation was loaded. */
  initialRunning?: boolean;
  agentName: string;
  /** The agent's character (Agent.avatar). */
  agentAvatar: string | null;
  agentRole: string;
  /** The model the agent runs on (its own or the default); null if none is set up. */
  model: string | null;
  /** The first message was sent: the conversation now exists. */
  onStarted?: () => void;
  /** A reply finished, stopped or failed: e.g. refresh the conversation list. */
  onReplyFinished?: () => void;
  /**
   * A team chat: its name and members. "@" names a member to talk to; the
   * agent (`agentId`) is its lead, who answers what names no one.
   */
  group?: { name: string; members: Agent[]; href?: string };
  /** What the "/" shortcuts that open something here do (a chat with one agent). */
  slashActions?: SlashActions;
  /** A team chat's own "/" shortcuts (e.g. /strategies). */
  groupCommands?: PromptCommand[];
  /** Others write here on their own now (a trading session): keep reading the thread. */
  follow?: boolean;
  /** Under the thread while no reply is being written (a trading session at work). */
  footer?: React.ReactNode;
  /** Under an empty chat's greeting (a team chat's strategies to start from). */
  emptyExtra?: React.ReactNode;
  /** The composer's hint while it's free to type in (e.g. how to steer a trading session). */
  placeholder?: string;
  /** Who is writing a reply now (by name, and which reply), or null: for the trading session's live view. */
  onWriting?: (writing: { name: string; messageId: string } | null) => void;
}) {
  const chat = useConversation({
    organisationId,
    agentId,
    conversationId,
    initialMessages,
    initialRunning,
    onStarted,
    onReplyFinished,
    follow,
  });
  const { messages } = chat;
  // The organisation's agents: a teammate's reply shows who wrote it.
  const { agents } = useWorkspace();
  const team = new Map(agents.map((a) => [a.id, a]));
  // In a team chat, the names a message can tag (kept the same between renders, for the Markdown's sake).
  const memberNames = group?.members.map((m) => displayName(m.name)).join("\n");
  const mentionNames = React.useMemo(
    () => (memberNames === undefined ? undefined : [...memberNames.split("\n"), ...EVERYONE]),
    [memberNames],
  );
  // Each reply that handed a task over → the teammate's reply taking it.
  const handedOver = new Map(
    messages.flatMap((m) =>
      m.metadata?.handoff ? [[m.metadata.handoff.of, m] as const] : [],
    ),
  );
  const lastAgentId = [...messages]
    .reverse()
    .find((m) => m.role === "assistant")?.id;
  const lastId = messages.at(-1)?.id;
  const lastUserId = [...messages].reverse().find((m) => m.role === "user")?.id;
  const viewportId = `messages-${React.useId()}`;
  const loaded = initialMessages.length;
  // The run isn't over (writing, waiting on you, or doing what you approved):
  // its last reply is still in progress.
  const run = useRun(conversationId);
  const inProgress = isBusy(run) || run.waiting;
  // What a card sends in this chat as the user (a bet's "Ask the agent").
  const sender = React.useMemo(
    () => ({ send: chat.send, agentName, agentAvatar }),
    [chat.send, agentName, agentAvatar],
  );
  // The reply being written now, and whose it is.
  const streaming = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && m.metadata?.status === "streaming");
  const writerName = streaming
    ? (team.get(streaming.metadata?.agentId ?? "")?.name ?? agentName)
    : null;
  const writingId = streaming?.id ?? null;
  React.useEffect(() => {
    onWriting?.(writerName && writingId ? { name: writerName, messageId: writingId } : null);
  }, [onWriting, writerName, writingId]);

  return (
    <ChatSenderProvider value={sender}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {messages.length === 0 ? (
          group ? (
            <TeamEmptyState
              members={group.members}
              lead={agentName}
              extra={emptyExtra}
            />
          ) : (
            <AgentEmptyState
              name={agentName}
              avatar={agentAvatar}
              role={agentRole}
            />
          )
        ) : (
          <MessageScrollerProvider autoScroll defaultScrollPosition="end">
            <FollowLatest lastUserId={lastUserId} viewportId={viewportId} />
            <MessageScroller className="flex-1">
              <MessageScrollerViewport id={viewportId}>
                <MessageScrollerContent className="mx-auto flex w-full max-w-(--g-chat-measure) flex-col gap-5 px-4 pt-8 pb-44">
                  {messages.map((message, index) => (
                    // History staggers in on open; new messages rise in at once.
                    <ThreadItem
                      key={message.id}
                      id={message.id}
                      index={index < loaded ? index : 0}
                    >
                      {message.role === "user" &&
                      message.metadata?.via === "session" ? (
                        <SessionNote message={message} names={mentionNames} />
                      ) : message.role === "user" ? (
                        <UserMessage
                          message={message}
                          names={mentionNames}
                          shortcuts={!group}
                        />
                      ) : (
                        <AgentTurn
                          message={message}
                          agentId={message.metadata?.agentId ?? agentId}
                          sender={
                            team.get(message.metadata?.agentId ?? "")?.name ??
                            agentName
                          }
                          senderAvatar={
                            message.metadata?.agentId
                              ? (team.get(message.metadata.agentId)?.avatar ??
                                null)
                              : agentAvatar
                          }
                          team={team}
                          mentions={mentionNames}
                          handedTo={handedOver.get(message.id)}
                          isLastMessage={message.id === lastId}
                          isLast={message.id === lastAgentId}
                          working={inProgress && message.id === lastAgentId}
                          onDecide={chat.decide}
                          // Back here from an app's consent screen.
                          returnTo={
                            group
                              ? (group.href ?? "/team")
                              : `/agents/${agentId}?c=${conversationId}`
                          }
                          // Only the conversation's last reply can be written again.
                          onRetry={
                            message.id === lastId
                              ? () => chat.retry(message.id)
                              : undefined
                          }
                        />
                      )}
                    </ThreadItem>
                  ))}
                  {footer && !inProgress && (
                    <ThreadItem id="footer" index={0}>
                      {footer}
                    </ThreadItem>
                  )}
                  {chat.error && (
                    <ThreadItem id="error" index={0}>
                      <ChatError
                        message={chat.error}
                        onDismiss={chat.clearError}
                      />
                    </ThreadItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton className="bottom-40" />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
        {messages.length === 0 && chat.error && (
          <div className="absolute inset-x-0 bottom-40 flex justify-center px-4">
            <ChatError message={chat.error} onDismiss={chat.clearError} />
          </div>
        )}
        <Composer
          organisationId={organisationId}
          agentId={agentId}
          agentName={agentName}
          model={model}
          conversationId={conversationId}
          stopping={chat.stopping}
          onSend={chat.send}
          onStop={chat.stop}
          group={group}
          slashActions={slashActions}
          groupCommands={groupCommands}
          placeholder={placeholder}
        />
      </div>
    </ChatSenderProvider>
  );
}

/** The text parts of a message, joined. */
function textOf(message: ChatMessage | undefined): string {
  return (message?.parts ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const timeOf = (message: ChatMessage) =>
  message.metadata?.createdAt
    ? timeFormat.format(new Date(message.metadata.createdAt))
    : null;

/** Within this of the bottom counts as at the bottom. */
const AT_END_PX = 48;

/**
 * Keeps the thread at its newest line: sending (Enter or the button)
 * scrolls to the bottom, and while the agent writes, the view follows the
 * reply as it grows (text, tool calls, cards). Scrolling up to read stops
 * following; back at the bottom, it follows again.
 */
function FollowLatest({
  lastUserId,
  viewportId,
}: {
  lastUserId?: string;
  /** This thread's viewport: two chats can be open side by side. */
  viewportId: string;
}) {
  const { scrollToEnd } = useMessageScroller();
  const following = React.useRef(true);
  // Scrolls this does itself don't count as the user scrolling away.
  const auto = React.useRef(false);

  const toEnd = React.useCallback(
    (behavior: ScrollBehavior) => {
      auto.current = true;
      scrollToEnd({ behavior });
      // Smooth scrolls end later; a jump has already happened.
      window.setTimeout(() => (auto.current = false), behavior === "smooth" ? 500 : 50);
    },
    [scrollToEnd],
  );

  // Sent: down to it, and follow the reply.
  const seen = React.useRef(lastUserId);
  React.useEffect(() => {
    if (lastUserId === seen.current) return;
    seen.current = lastUserId;
    following.current = true;
    requestAnimationFrame(() => toEnd("smooth"));
  }, [lastUserId, toEnd]);

  React.useEffect(() => {
    const viewport = document.getElementById(viewportId);
    const content = viewport?.querySelector('[data-slot="message-scroller-content"]');
    if (!viewport || !content) return;
    const onScroll = () => {
      if (auto.current) return;
      following.current =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < AT_END_PX;
    };
    // The thread grew (a streamed word, a tool call, a card): stay with it.
    const grew = new ResizeObserver(() => {
      if (following.current) toEnd("instant");
    });
    viewport.addEventListener("scroll", onScroll, { passive: true });
    grew.observe(content);
    return () => {
      viewport.removeEventListener("scroll", onScroll);
      grew.disconnect();
    };
  }, [toEnd, viewportId]);

  return null;
}

/** A row of the thread; rises in through useAnimation("rise"). */
function ThreadItem({
  id,
  index,
  children,
}: {
  id: string;
  index: number;
  children: React.ReactNode;
}) {
  const motion = useAnimation("rise", { index });
  return (
    <MessageScrollerItem messageId={id} {...motion}>
      {children}
    </MessageScrollerItem>
  );
}

/* ---------- Empty state ---------- */

function AgentEmptyState({
  name,
  avatar,
  role,
}: {
  name: string;
  avatar: string | null;
  role: string;
}) {
  const pop = useAnimation("pop");
  return (
    <Empty className="flex-1 pb-44">
      <EmptyHeader {...pop}>
        <EmptyMedia className="relative mb-3">
          <AgentAvatar name={name} avatar={avatar} className="size-24" />
          <span
            aria-hidden="true"
            className="avatar-floor absolute -bottom-2 left-1/2 h-4 w-20 -translate-x-1/2"
          />
        </EmptyMedia>
        <EmptyTitle className="t-title text-g-1">
          Say hi to {displayName(name)}
        </EmptyTitle>
        <EmptyDescription className="t-body text-g-3">{role}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** An empty team chat: its first members, how to talk to one of them, and what else to start with (`extra`). */
function TeamEmptyState({
  members,
  lead,
  extra,
}: {
  members: Agent[];
  lead: string;
  extra?: React.ReactNode;
}) {
  const pop = useAnimation("pop");
  return (
    <Empty className="min-h-0 flex-1 justify-center-safe overflow-y-auto pb-44 [scrollbar-width:thin]">
      <EmptyHeader {...pop}>
        <EmptyMedia className="relative mb-3">
          <AgentAvatarStack agents={members} className="size-24" />
          <span
            aria-hidden="true"
            className="avatar-floor absolute -bottom-2 left-1/2 h-4 w-20 -translate-x-1/2"
          />
        </EmptyMedia>
        <EmptyTitle className="t-title text-g-1">Say hi to the team</EmptyTitle>
        <EmptyDescription className="t-body text-g-3">
          Type @ to talk to one of them, or @all for everyone. Anything else
          goes to {displayName(lead)}.
        </EmptyDescription>
      </EmptyHeader>
      {extra}
    </Empty>
  );
}

/* ---------- Messages ---------- */

/** The text with each "@Name" of `names` in the accent colour. */
function withMentions(text: string, names: string[]): React.ReactNode {
  const pattern = mentionPattern(names);
  if (!pattern) return text;
  return text.split(pattern).map((piece, i) =>
    i % 2 === 1 ? (
      <span key={i} className="font-medium text-primary">
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

/**
 * The user's message. In a team chat, the members it names ("@Koko")
 * stand out; in an agent's chat, the "/" shortcut it starts with does, as
 * it did in the composer.
 */
function UserMessage({
  message,
  names,
  shortcuts,
}: {
  message: ChatMessage;
  names?: string[];
  shortcuts?: boolean;
}) {
  const text = textOf(message);
  const prefix = shortcuts ? slashPrefixLength(text) : 0;
  const rest = text.slice(prefix);
  return (
    <Message align="end">
      <MessageContent>
        <Bubble variant="muted" align="end">
          <BubbleContent className="whitespace-pre-wrap t-chat">
            {prefix > 0 && (
              <span className="rounded-[4px] bg-primary/10 px-1 py-px font-medium text-primary">
                {text.slice(0, prefix)}
              </span>
            )}
            {names?.length ? withMentions(rest, names) : rest}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

/**
 * A trading session's message in the group chat (a round that tags the
 * crew, or a stop hit): a note across the thread, not the user's bubble.
 */
function SessionNote({
  message,
  names,
}: {
  message: ChatMessage;
  names?: string[];
}) {
  return (
    <div className="flex items-start gap-2.5 border-l-2 border-primary/40 py-0.5 pl-3">
      <ChartCandlestickIcon
        aria-hidden="true"
        className="mt-1 size-3.5 shrink-0 text-g-4"
      />
      <div className="min-w-0 flex-1 t-side text-g-2">
        <span className="sr-only">Trading session: </span>
        <Markdown mentions={names}>{textOf(message)}</Markdown>
      </div>
    </div>
  );
}

function AgentHeader({
  sender,
  avatar,
  working = false,
}: {
  sender: string;
  avatar: string | null;
  working?: boolean;
}) {
  return (
    <MessageHeader className="gap-2 px-0">
      <AgentAvatar name={sender} avatar={avatar} working={working} className="size-6" />
      <span className="t-label text-g-1 capitalize">{sender}</span>
    </MessageHeader>
  );
}

/** A reply being written that has nothing to show yet. */
function Thinking() {
  return <AILoadingState label="Thinking" />;
}

/**
 * One reply, in the order the agent produced it: its reasoning and tool
 * calls as trace lines, its text as Markdown. While it's being written with
 * nothing yet, the agent is "thinking"; a stopped or failed reply says so,
 * with a way to write it again.
 */
function AgentTurn({
  message,
  agentId,
  sender,
  senderAvatar,
  isLast,
  onRetry,
  onDecide,
  returnTo,
  team,
  mentions,
  handedTo,
  isLastMessage,
  working,
}: {
  message: ChatMessage;
  /** Who wrote it: a teammate, or the conversation's agent. */
  agentId: string;
  sender: string;
  senderAvatar: string | null;
  isLast: boolean;
  /** The organisation's agents, by id. */
  team: Map<string, Agent>;
  /** In a team chat: the names to colour where they're tagged ("@Koko"). */
  mentions?: string[];
  /** The teammate's reply taking over a task this one handed off. */
  handedTo?: ChatMessage;
  /** The last message of the thread (a handoff from it may still be starting). */
  isLastMessage: boolean;
  /** The run it's part of isn't over yet (it may be waiting on you). */
  working: boolean;
  onRetry?: () => void;
  onDecide: Decide;
  /** This chat, to come back to after connecting an app. */
  returnTo: string;
}) {
  const status = message.metadata?.status ?? "done";
  const writing = status === "streaming";
  // Still going: no time or copy yet, and the agent's avatar keeps working.
  const inProgress = writing || working;
  const groups = groupParts(message.parts);
  const walletKey = useWalletKey();
  // Access that spends from the wallet (Uniswap's swaps, Aave's lending,
  // Altana's sending) needs the agent's own key: granted first, with the passkey.
  const decide: Decide = async (approvalId, approved, edit) => {
    const asked = approved
      ? message.parts.map(approvalOf).find((a) => a?.approvalId === approvalId)
      : undefined;
    const access =
      asked?.action === "request_access" || asked?.action === "request_connect"
        ? (asked.input as { integration?: string; permissions?: string[] } | undefined)
        : undefined;
    // A payment, swap or loan the wallet's key doesn't cover yet (or with a
    // token not added to the wallet): approving it sets the key up first.
    // Known by what it asks to approve, whichever tool asked.
    const bridge = asked ? bridgeOf(asked.input) : null;
    const onWallet = asked
      ? (swapOf(asked.input) ??
        lendingOf(asked.input) ??
        paymentOf(asked.input) ??
        (bridge?.needsKey ? { needsKey: bridge.needsKey, addToken: undefined, chain: bridge.from } : null))
      : null;
    const needsKey = onWallet?.needsKey;
    const addToken = onWallet?.addToken;
    if (
      needsKey ||
      addToken ||
      (access?.integration && spendsFromWallet(access.integration, access.permissions ?? []))
    ) {
      try {
        notOn(
          await walletKey({
            renew: needsKey === "renew",
            chain: onWallet?.chain.key as AltanaChainKey | undefined,
            add: addToken,
          }),
        );
      } catch (error) {
        toast.add({ title: "Couldn't let it spend", description: errorInfo(error).message, type: "error" });
        return false;
      }
    }
    return onDecide(approvalId, approved, edit);
  };
  const text = textOf(message);
  const time = timeOf(message);
  const handoff = message.metadata?.handoff;
  // Handed over: about to reply, replied, or never started (it failed, or too many handoffs).
  const handoffStatus: HandoffStatus = handedTo
    ? handedTo.metadata?.status === "failed"
      ? "failed"
      : "joined"
    : isLastMessage
      ? "handing"
      : "failed";
  return (
    <Message align="start" className="group/turn">
      <MessageContent className="relative gap-2.5">
        {handoff && (
          <AIHandoffJoined
            name={sender}
            avatar={<AgentAvatar name={sender} avatar={senderAvatar} />}
            from={team.get(handoff.fromAgentId)?.name}
            className="mb-1"
          />
        )}
        <AgentHeader sender={sender} avatar={senderAvatar} working={inProgress} />
        {writing && groups.length === 0 && <Thinking />}
        {groups.map((group, index) =>
          group.kind === "handoff" ? (
            <AIHandoff
              key={index}
              to={{
                name: group.handoff.name,
                role: group.handoff.role,
                avatar: (
                  <AgentAvatar
                    name={group.handoff.name}
                    avatar={team.get(group.handoff.agentId)?.avatar ?? null}
                  />
                ),
              }}
              shared={[group.handoff.task, ...group.handoff.details]}
              status={handoffStatus}
            />
          ) : group.kind === "offer" ? (
            <CalendarOffer
              key={group.approval.approvalId}
              approval={group.approval}
              offer={group.offer}
              onDecide={decide}
            />
          ) : group.kind === "schedule" ? (
            <ScheduleProposal
              key={group.approval.approvalId}
              approval={group.approval}
              proposal={group.proposal}
              onDecide={decide}
            />
          ) : group.kind === "strategy" ? (
            <StrategyCard
              key={group.approval?.approvalId ?? group.started?.strategyId ?? index}
              words={group.proposal?.words ?? group.started?.strategy ?? []}
              paper={
                group.proposal?.strategy.paper ??
                !!group.started?.strategy.some((l) => l.startsWith("Paper:"))
              }
              approval={group.approval}
              started={group.started}
              onDecide={decide}
            />
          ) : group.kind === "rules" ? (
            <RulesProposal
              key={group.approval.approvalId}
              approval={group.approval}
              proposal={group.rules}
              onDecide={decide}
            />
          ) : group.kind === "email" ? (
            <EmailApproval
              key={group.approval.approvalId}
              approval={group.approval}
              draft={group.draft}
              onDecide={decide}
            />
          ) : group.kind === "swap" ? (
            <SwapApproval
              key={group.approval.approvalId}
              approval={group.approval}
              swap={group.swap}
              onDecide={decide}
            />
          ) : group.kind === "lending" ? (
            <LendingApproval
              key={group.approval.approvalId}
              approval={group.approval}
              lending={group.lending}
              onDecide={decide}
            />
          ) : group.kind === "bridge" ? (
            <BridgeApproval
              key={group.approval.approvalId}
              approval={group.approval}
              bridge={group.bridge}
              onDecide={decide}
            />
          ) : group.kind === "position" ? (
            <PositionApproval
              key={group.approval.approvalId}
              approval={group.approval}
              position={group.position}
              onDecide={decide}
            />
          ) : group.kind === "payment" ? (
            <PaymentApproval
              key={group.approval.approvalId}
              approval={group.approval}
              payment={group.payment}
              onDecide={decide}
            />
          ) : group.kind === "report" ? (
            <PlaybookReport key={index} data={group.report} />
          ) : group.kind === "limits" ? (
            <WalletLimits key={index} agentId={agentId} agentName={sender} />
          ) : group.kind === "deposit" ? (
            <WalletDeposit key={index} deposit={group.deposit} />
          ) : group.kind === "quotes" ? (
            <QuotesCard key={index} quotes={group.quotes} />
          ) : group.kind === "candles" ? (
            <CandlesCard key={index} candles={group.candles} />
          ) : group.kind === "opportunities" ? (
            <OpportunitiesCard key={index} brief={group.brief} messageId={message.id} toolCallId={group.toolCallId} />
          ) : group.kind === "ideas" ? (
            <IdeasCard key={index} ideas={group.ideas} messageId={message.id} toolCallId={group.toolCallId} />
          ) : group.kind === "book" ? (
            <BookCard key={index} book={group.book} />
          ) : group.kind === "account" ? (
            <AccountCard key={index} account={group.account} />
          ) : group.kind === "compare" ? (
            <CompareCard key={index} answer={group.answer} card={{ messageId: message.id, toolCallId: group.toolCallId }} />
          ) : group.kind === "odds" ? (
            <OddsCard key={index} odds={group.odds} card={{ messageId: message.id, toolCallId: group.toolCallId }} />
          ) : group.kind === "prediction" ? (
            <PredictionMarketCard
              key={index}
              answer={group.answer}
              card={{ messageId: message.id, toolCallId: group.toolCallId }}
            />
          ) : group.kind === "bet" ? (
            <BetCard key={index} bet={group.bet} />
          ) : group.kind === "playbookOffer" ? (
            <PlaybookOfferCard key={index} offer={group.offer} />
          ) : group.kind === "positions" ? (
            <PositionsCard key={index} positions={group.positions} />
          ) : group.kind === "betApproval" ? (
            <BetApproval
              key={group.approval.approvalId}
              approval={group.approval}
              proposal={group.proposal}
              onDecide={decide}
            />
          ) : group.kind === "predictionRules" ? (
            <PredictionRulesProposal
              key={group.approval.approvalId}
              approval={group.approval}
              proposal={group.proposal}
              onDecide={decide}
            />
          ) : group.kind === "connect" ? (
            <ConnectRequest
              key={group.approval.approvalId}
              approval={group.approval}
              integration={group.integration}
              agentName={sender}
              agentAvatar={senderAvatar}
              returnTo={returnTo}
              onDecide={decide}
              repos={group.repos}
            />
          ) : group.kind === "setup" ? (
            <SetupRequest
              key={group.approval.approvalId}
              approval={group.approval}
              integration={group.integration}
              agentName={sender}
              agentAvatar={senderAvatar}
              onDecide={decide}
            />
          ) : group.kind === "approvals" ? (
            <AIToolApproval
              key={index}
              calls={group.approvals.map((a) => approvalCall(a, team, sender))}
              onRespond={(id, approved, choice, alwaysAllow) =>
                decide(
                  id,
                  approved,
                  choice || alwaysAllow ? { choice, alwaysAllow } : undefined,
                )
              }
            />
          ) : group.kind === "tools" ? (
            <AIToolCalls key={index} calls={group.parts.map(toolCall)} />
          ) : group.kind === "reasoning" ? (
            <Trace key={index}>
              {group.parts.map((part, i) => (
                <ReasoningLine key={i} part={part} />
              ))}
            </Trace>
          ) : (
            <Bubble key={index} variant="ghost">
              <BubbleContent className="flex flex-col gap-2 t-chat text-g-1">
                <Markdown mentions={mentions}>{group.text}</Markdown>
              </BubbleContent>
            </Bubble>
          ),
        )}
        {/* You've answered; the run is doing it (a payment going through). */}
        {message.metadata?.acting && <AILoadingState label="Working on it" />}

        {status === "failed" && (
          <ChatError
            message={message.metadata?.error ?? "The agent couldn't answer."}
            onRetry={onRetry}
          />
        )}
        {status === "stopped" && (
          <Marker className="flex-wrap">
            <MarkerIcon>
              <CircleStopIcon />
            </MarkerIcon>
            <MarkerContent className="t-meta text-g-3">Stopped</MarkerContent>
            {onRetry && (
              <Button variant="ghost" size="xs" onClick={onRetry}>
                <RotateCcwIcon data-icon="inline-start" />
                Write it again
              </Button>
            )}
          </Marker>
        )}

        {!inProgress && text && (
          <MessageFooter
            data-always={isLast || undefined}
            // Last reply: always shown. Older replies: on hover, floating in the gap below.
            className="gap-1 px-0 not-data-always:pointer-events-none not-data-always:absolute not-data-always:-bottom-6 not-data-always:left-0 not-data-always:opacity-0 transition-opacity group-hover/turn:pointer-events-auto group-hover/turn:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
          >
            {time && (
              <span className="t-meta text-g-4 tabular-nums">{time}</span>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Copy"
                    onClick={() => navigator.clipboard?.writeText(text)}
                  />
                }
              >
                <CopyIcon />
              </TooltipTrigger>
              <TooltipContent>Copy</TooltipContent>
            </Tooltip>
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  );
}

type ToolPart = Extract<Part, { toolCallId: string }>;
type Approval = { approval: ApprovalOutput; tool: string };

type PartGroup =
  | { kind: "reasoning"; parts: ReasoningUIPart[] }
  | { kind: "tools"; parts: ToolPart[] }
  | { kind: "text"; text: string }
  | { kind: "approvals"; approvals: Approval[] }
  /** An agent's wallet limits (altana_show_limits): a card to change them in the chat. */
  | { kind: "limits" }
  /** Depositing into a wallet (any wallet's deposit tool): its address as a QR code, to copy. */
  | { kind: "deposit"; deposit: Deposit }
  | { kind: "quotes"; quotes: Quotes }
  | { kind: "candles"; candles: CandlesAnswer }
  | { kind: "ideas"; ideas: IdeasAnswer; toolCallId: string }
  | { kind: "opportunities"; brief: OpportunitiesAnswer; toolCallId: string }
  | { kind: "book"; book: BookAnswer }
  | { kind: "odds"; odds: OddsAnswer; toolCallId: string }
  | { kind: "compare"; answer: CompareAnswer; toolCallId: string }
  | { kind: "prediction"; answer: PredictionMarketAnswer; toolCallId: string }
  | { kind: "bet"; bet: BetAnswer }
  /** A playbook the agent offers, filled in (playbook_offer): add it with a tap, or edit it first. */
  | { kind: "playbookOffer"; offer: NonNullable<ReturnType<typeof playbookOfferOf>> }
  | { kind: "positions"; positions: PositionsAnswer }
  /** A live bet waiting for the user (the agent's rules say to ask). */
  | { kind: "betApproval"; approval: ApprovalOutput; proposal: NonNullable<ReturnType<typeof betApprovalOf>> }
  /** Betting rules an agent proposed: a form to complete and save. */
  | {
      kind: "predictionRules";
      approval: ApprovalOutput;
      proposal: NonNullable<ReturnType<typeof predictionRulesProposalOf>>;
    }
  | { kind: "account"; account: AccountAnswer }
  /** An agent asking to connect an app (request_connect): a card of its own. */
  | { kind: "connect"; approval: ApprovalOutput; integration: string; repos?: boolean }
  /** An account on a connected app to set up there and then (request_setup). */
  | { kind: "setup"; approval: ApprovalOutput; integration: string }
  /** A task handed to a teammate (hand_off). */
  | { kind: "handoff"; handoff: HandedOver }
  /** A playbook's report (a `data-playbook` part): what it did, as a card. */
  | { kind: "report"; report: React.ComponentProps<typeof PlaybookReport>["data"] }
  /** Times offered for an event (calendar_offer_times): pick one to book it. */
  | {
      kind: "offer";
      approval: ApprovalOutput;
      offer: NonNullable<ReturnType<typeof offerOf>>;
    }
  /** Trading rules an agent proposed: a form to complete and save. */
  | { kind: "rules"; approval: ApprovalOutput; rules: NonNullable<ReturnType<typeof rulesProposalOf>> }
  /** A rule-based trading strategy: to approve (ask first), or started (autopilot). */
  | {
      kind: "strategy";
      approval?: ApprovalOutput;
      proposal?: NonNullable<ReturnType<typeof strategyProposalOf>>;
      started?: NonNullable<ReturnType<typeof strategyStartedOf>>;
    }
  /** A schedule an agent proposed (schedule_create): change it if you like, and create it. */
  | {
      kind: "schedule";
      approval: ApprovalOutput;
      proposal: NonNullable<ReturnType<typeof proposalOf>>;
    }
  /** An email to approve (gmail_send_email): a draft the user can reword. */
  | {
      kind: "email";
      approval: ApprovalOutput;
      draft: NonNullable<ReturnType<typeof draftOf>>;
    }
  /** A swap waiting for the user (uniswap_swap, textile_swap, relay_swap…): a checkout to approve. */
  | {
      kind: "swap";
      approval: ApprovalOutput;
      swap: NonNullable<ReturnType<typeof swapOf>>;
    }
  /** An Aave action waiting for the user (aave_supply, _withdraw, _borrow, _repay): a checkout to approve. */
  | {
      kind: "lending";
      approval: ApprovalOutput;
      lending: NonNullable<ReturnType<typeof lendingOf>>;
    }
  /** Moving money across chains waiting for the user (any bridge): a checkout to approve. */
  | {
      kind: "bridge";
      approval: ApprovalOutput;
      bridge: NonNullable<ReturnType<typeof bridgeOf>>;
    }
  /** A new perps position waiting for the user (any venue): a checkout to approve. */
  | {
      kind: "position";
      approval: ApprovalOutput;
      position: NonNullable<ReturnType<typeof positionOf>>;
    }
  /** A payment waiting for the user (any wallet's send tool): a checkout to approve. */
  | {
      kind: "payment";
      approval: ApprovalOutput;
      payment: NonNullable<ReturnType<typeof paymentOf>>;
    };

/** What hand_off answers: the teammate taking the task over. */
type HandedOver = {
  agentId: string;
  name: string;
  role: string;
  task: string;
  details: string[];
};

function handoffOf(part: Part): HandedOver | null {
  if (
    !isToolUIPart(part) ||
    getToolName(part) !== "hand_off" ||
    part.state !== "output-available"
  )
    return null;
  const handoff = (part.output as { handoff?: HandedOver } | null)?.handoff;
  return handoff?.agentId ? handoff : null;
}

/** A tool call whose output is a request for the user's approval. */
function approvalOf(part: Part): ApprovalOutput | null {
  if (!isToolUIPart(part) || part.state !== "output-available") return null;
  const output = part.output as Partial<ApprovalOutput> | null;
  return output &&
    typeof output.approvalId === "string" &&
    typeof output.status === "string"
    ? (output as ApprovalOutput)
    : null;
}

/**
 * Parts in the order they came, with neighbours of a kind together: the
 * reasoning, the tool calls, the text, and the approvals (one stack).
 */
function groupParts(parts: Part[]): PartGroup[] {
  const groups: PartGroup[] = [];
  for (const part of parts) {
    // Asked again while the first request still waits (the card above stands
    // for it), called after handing the task over (the teammate has it), or
    // handing over while the user still owes an answer (it waits for it).
    if (isToolUIPart(part)) {
      const output = part.output as
        | { alreadyAsked?: unknown; handedOver?: unknown; waitingForAnswer?: unknown }
        | null
        | undefined;
      if (output?.alreadyAsked === true || output?.handedOver === true || output?.waitingForAnswer === true)
        continue;
    }
    const previous = groups.at(-1);
    const data = part as { type: string; data?: unknown };
    if (data.type === "data-playbook" && data.data && typeof data.data === "object") {
      groups.push({ kind: "report", report: data.data as Extract<PartGroup, { kind: "report" }>["report"] });
      continue;
    }
    const approval = approvalOf(part);
    const handoff = handoffOf(part);
    if (handoff) {
      groups.push({ kind: "handoff", handoff });
      continue;
    }
    // The app: the request's own (asked for by any tool), else the call's.
    const integration =
      (approval?.input as { integration?: unknown } | undefined)?.integration ??
      (isToolUIPart(part) && (part.input as { integration?: unknown } | undefined)?.integration);
    if (
      approval?.action === "request_connect" &&
      typeof integration === "string"
    ) {
      groups.push({ kind: "connect", approval, integration });
    } else if (approval?.action === "request_setup" && typeof integration === "string") {
      groups.push({ kind: "setup", approval, integration });
    } else if (approval?.action === "github_choose_repos") {
      // No repositories visible: the same card, to choose some on GitHub.
      groups.push({ kind: "connect", approval, integration: "github", repos: true });
    } else if (
      approval?.action === "calendar_offer_times" &&
      offerOf(approval.input)
    ) {
      groups.push({
        kind: "offer",
        approval,
        offer: offerOf(approval.input)!,
      });
    } else if (approval?.action === "schedule_create" && proposalOf(approval.input)) {
      groups.push({ kind: "schedule", approval, proposal: proposalOf(approval.input)! });
    } else if (approval && strategyProposalOf(approval.input)) {
      groups.push({
        kind: "strategy",
        approval,
        proposal: strategyProposalOf(approval.input)!,
        started: strategyStartedOf(approval.result) ?? undefined,
      });
    } else if (approval && rulesProposalOf(approval.input)) {
      groups.push({ kind: "rules", approval, rules: rulesProposalOf(approval.input)! });
    } else if (approval && predictionRulesProposalOf(approval.input)) {
      groups.push({ kind: "predictionRules", approval, proposal: predictionRulesProposalOf(approval.input)! });
    } else if (approval && betApprovalOf(approval.input)) {
      groups.push({ kind: "betApproval", approval, proposal: betApprovalOf(approval.input)! });
    } else if (
      approval?.action === "gmail_send_email" &&
      isToolUIPart(part) &&
      draftOf(part.input)
    ) {
      groups.push({ kind: "email", approval, draft: draftOf(part.input)! });
    // Wallet cards come from what a tool answers or asks to approve, not
    // which tool it is: any wallet or app sending this shape gets them.
    } else if (approval && swapOf(approval.input)) {
      groups.push({ kind: "swap", approval, swap: swapOf(approval.input)! });
    } else if (approval && lendingOf(approval.input)) {
      groups.push({ kind: "lending", approval, lending: lendingOf(approval.input)! });
    } else if (approval && positionOf(approval.input)) {
      groups.push({ kind: "position", approval, position: positionOf(approval.input)! });
    } else if (approval && bridgeOf(approval.input)) {
      groups.push({ kind: "bridge", approval, bridge: bridgeOf(approval.input)! });
    } else if (approval && paymentOf(approval.input)) {
      groups.push({ kind: "payment", approval, payment: paymentOf(approval.input)! });
    } else if (
      isToolUIPart(part) &&
      getToolName(part) === "altana_show_limits" &&
      part.state === "output-available" &&
      (part.output as { shown?: unknown } | null)?.shown
    ) {
      groups.push({ kind: "limits" });
    } else if (
      isToolUIPart(part) &&
      part.state === "output-available" &&
      depositOf(part.output)
    ) {
      groups.push({ kind: "deposit", deposit: depositOf(part.output)! });
    // Market data a trading app answered: cards by the answer's shape.
    } else if (isToolUIPart(part) && part.state === "output-available" && quotesOf(part.output)) {
      groups.push({ kind: "quotes", quotes: quotesOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && opportunitiesOf(part.output)) {
      groups.push({ kind: "opportunities", brief: opportunitiesOf(part.output)!, toolCallId: part.toolCallId })
    } else if (isToolUIPart(part) && part.state === "output-available" && ideasOf(part.output)) {
      groups.push({ kind: "ideas", ideas: ideasOf(part.output)!, toolCallId: part.toolCallId })
    } else if (isToolUIPart(part) && part.state === "output-available" && candlesOf(part.output)) {
      groups.push({ kind: "candles", candles: candlesOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && bookOf(part.output)) {
      groups.push({ kind: "book", book: bookOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && strategyStartedOf(part.output)) {
      groups.push({ kind: "strategy", started: strategyStartedOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && compareOf(part.output)) {
      groups.push({ kind: "compare", answer: compareOf(part.output)!, toolCallId: part.toolCallId });
    } else if (isToolUIPart(part) && part.state === "output-available" && oddsOf(part.output)) {
      groups.push({ kind: "odds", odds: oddsOf(part.output)!, toolCallId: part.toolCallId });
    } else if (isToolUIPart(part) && part.state === "output-available" && predictionMarketOf(part.output)) {
      groups.push({ kind: "prediction", answer: predictionMarketOf(part.output)!, toolCallId: part.toolCallId });
    } else if (isToolUIPart(part) && part.state === "output-available" && positionsOf(part.output)) {
      groups.push({ kind: "positions", positions: positionsOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && betOf(part.output)) {
      groups.push({ kind: "bet", bet: betOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && playbookOfferOf(part.output)) {
      groups.push({ kind: "playbookOffer", offer: playbookOfferOf(part.output)! });
    } else if (isToolUIPart(part) && part.state === "output-available" && perpAccountOf(part.output)) {
      groups.push({ kind: "account", account: perpAccountOf(part.output)! });
    } else if (approval && isToolUIPart(part)) {
      const item = { approval, tool: getToolName(part) };
      if (previous?.kind === "approvals") previous.approvals.push(item);
      else groups.push({ kind: "approvals", approvals: [item] });
    } else if (part.type === "text") {
      if (!part.text) continue;
      if (previous?.kind === "text") previous.text += part.text;
      else groups.push({ kind: "text", text: part.text });
    } else if (part.type === "reasoning") {
      if (!part.text.trim()) continue;
      if (previous?.kind === "reasoning") previous.parts.push(part);
      else groups.push({ kind: "reasoning", parts: [part] });
    } else if (isToolUIPart(part)) {
      if (previous?.kind === "tools") previous.parts.push(part);
      else groups.push({ kind: "tools", parts: [part] });
    }
  }
  return groups;
}

/** Each kind of tool's icon, the same in the tool list and on approvals. */
function toolIcon(name: string, venue?: string): React.ReactNode {
  if (name === "calendar_create_event" || name === "calendar_offer_times") return <CalendarPlusIcon />;
  if (name === "calendar_update_event") return <CalendarSyncIcon />;
  if (name === "calendar_delete_event") return <CalendarX2Icon />;
  if (name.startsWith("calendar_")) return <CalendarIcon />;
  if (name.startsWith("gmail_")) return <MailIcon />;
  if (name === "github_read_file") return <FileCodeIcon />;
  if (name === "github_search_code") return <SearchCodeIcon />;
  if (name === "github_list_commits") return <GitCommitHorizontalIcon />;
  if (name === "github_read_pull_request") return <GitPullRequestIcon />;
  if (name === "github_list_issues" || name === "github_read_issue") return <CircleDotIcon />;
  if (name === "github_list_runs") return <WorkflowIcon />;
  if (name.startsWith("github_")) return <FolderGit2Icon />;
  if (name === "altana_show_limits") return <GaugeIcon />;
  if (name.endsWith("_show_deposit")) return <QrCodeIcon />;
  if (name.startsWith("altana_")) return <AppMark appKey="altana" className="size-4" />;
  if (name.startsWith("uniswap_")) return <AppMark appKey="uniswap" className="size-4" />;
  if (name.startsWith("aave_")) return <AppMark appKey="aave" className="size-4" />;
  if (name.startsWith("textile_")) return <AppMark appKey="textile" className="size-4" />;
  if (name.startsWith("privy_bridge_")) return <AppMark appKey="privy_bridge" className="size-4" />;
  if (name.startsWith("relay_")) return <AppMark appKey="relay" className="size-4" />;
  if (name.startsWith("jupiter_")) return <AppMark appKey="jupiter" className="size-4" />;
  if (name.startsWith("zerox_")) return <AppMark appKey="zerox" className="size-4" />;
  if (name.startsWith("cow_")) return <AppMark appKey="cow" className="size-4" />;
  if (name.startsWith("hyperliquid_")) return <AppMark appKey="hyperliquid" className="size-4" />;
  if (name.startsWith("polymarket_")) return <AppMark appKey="polymarket" className="size-4" />;
  // Shared by every prediction venue: its venue's mark, or the bets mark across several.
  if (name.startsWith("prediction_")) return <AppMark appKey={venue ?? "prediction_bets"} className="size-4" />;
  if (name === "find_best_swap") return <ArrowLeftRightIcon />;
  if (name.startsWith("wallet_")) return <WalletIcon />;
  if (name === "remember") return <BookmarkIcon />;
  if (name === "schedule_delete") return <CalendarX2Icon />;
  if (name.startsWith("schedule_")) return <CalendarClockIcon />;
  if (name === "request_access" || name === "request_connect") return <KeyRoundIcon />;
  if (name === "hand_off") return <UsersIcon />;
  if (name === "task_details") return <HistoryIcon />;
  return <WrenchIcon />;
}

const shortDate = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** The call's main argument, in brief: a search, a day, a token. */
/** Shortened to a line. */
const clip = (text: string, max = 60) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * What the call was about, in a few plain words (a day, a search, who it
 * went to, which task), from what it was asked and what it found: never
 * ids or raw values. Nothing for a tool it doesn't know.
 */
function detailOf(tool: string, input: unknown, output: unknown): string | undefined {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const o = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? clip(v.trim()) : undefined);
  switch (tool) {
    case "calendar_list_events":
    case "calendar_busy_times": {
      if (typeof i.query === "string" && i.query.trim()) return clip(i.query.trim());
      const from = typeof i.from === "string" ? new Date(i.from) : null;
      return from && !Number.isNaN(from.getTime()) ? shortDate.format(from) : undefined;
    }
    case "hand_off":
      return text(i.to)?.replace(/^@/, "");
    case "task_details":
      return text(o.task);
    case "remember":
      return text(i.note);
    case "gmail_send_email":
      return text(i.subject);
    case "slack_send_message":
    case "slack_read_channel":
    case "slack_read_thread":
      return text(i.channel);
    case "linear_read_issue":
    case "linear_update_issue":
    case "linear_comment":
      return text(i.issue)?.toUpperCase();
    case "linear_create_issue":
      return text(i.title);
    case "github_read_file":
    case "github_list_commits": {
      // "api · src/app.ts": the repository's name, not its owner.
      const repo = text(i.repo)?.split("/").pop();
      const path = text(i.path);
      return repo && path ? clip(`${repo} · ${path}`) : repo;
    }
    case "github_search_code":
      return text(i.query);
    case "altana_send": {
      // "5 USDC · Celo": a token pasted as an address shows short.
      const token = text(i.token);
      const what = token?.startsWith("0x") ? `${token.slice(0, 6)}…${token.slice(-4)}` : token;
      const chain = text(i.chain) && ALTANA_NETWORKS[text(i.chain)!];
      return text(i.amount) && what ? [`${text(i.amount)} ${what}`, chain].filter(Boolean).join(" · ") : undefined;
    }
    case "uniswap_list_tokens":
    case "textile_list_pairs":
      return text(i.chain) && ALTANA_NETWORKS[text(i.chain)!];
    case "uniswap_get_quote":
    case "uniswap_swap":
    case "textile_get_quote":
    case "textile_swap":
    case "relay_swap_quote":
    case "relay_swap":
    case "jupiter_get_quote":
    case "jupiter_swap":
    case "zerox_swap_quote":
    case "zerox_swap":
    case "cow_get_quote":
    case "cow_place_order":
    case "find_best_swap": {
      // "5 USDC → WETH · Base Sepolia"; the Privy wallet's networks by their key ("base").
      const short = (t?: string) => (t?.startsWith("0x") ? `${t.slice(0, 6)}…${t.slice(-4)}` : t);
      const chain = text(i.chain) && (ALTANA_NETWORKS[text(i.chain)!] ?? text(i.chain));
      return text(i.amount) && text(i.from) && text(i.to)
        ? [`${text(i.amount)} ${short(text(i.from))} → ${short(text(i.to))}`, chain].filter(Boolean).join(" · ")
        : undefined;
    }
    case "aave_list_markets":
      return text(i.chain) && ALTANA_NETWORKS[text(i.chain)!];
    case "aave_supply":
    case "aave_withdraw":
    case "aave_borrow":
    case "aave_repay": {
      // "5 USDC · Celo".
      const token = text(i.token);
      const what = token?.startsWith("0x") ? `${token.slice(0, 6)}…${token.slice(-4)}` : token;
      const chain = text(i.chain) && ALTANA_NETWORKS[text(i.chain)!];
      return text(i.amount) && what ? [`${text(i.amount)} ${what}`, chain].filter(Boolean).join(" · ") : undefined;
    }
    case "wallet_send":
      return text(i.amount) && text(i.asset) ? `${text(i.amount)} ${text(i.asset)}` : undefined;
    case "privy_bridge_quote":
    case "privy_bridge_send":
      // "25 USDC · base → solana".
      return text(i.amount) && text(i.asset) && text(i.from) && text(i.to)
        ? `${text(i.amount)} ${text(i.asset)!.toUpperCase()} · ${text(i.from)} → ${text(i.to)}`
        : undefined;
    case "relay_bridge_quote":
    case "relay_bridge_send":
      // "25 USDC · celo → base".
      return text(i.amount) && text(i.asset) && text(i.from) && text(i.to)
        ? `${text(i.amount)} ${text(i.asset)!.toUpperCase()} · ${text(i.from)} → ${text(i.to)}`
        : undefined;
    case "github_list_issues":
    case "github_list_runs":
      return text(i.repo)?.split("/").pop();
    case "github_read_issue":
    case "github_read_pull_request": {
      const repo = text(i.repo)?.split("/").pop();
      return repo && typeof i.number === "number" ? `${repo} #${i.number}` : repo;
    }
    default:
      return undefined;
  }
}

/** A tool's answer, briefly ("3 events"); a problem is just that it didn't work (the agent says why). */
function resultOf(tool: string, output: unknown): { result?: string; error?: string } {
  if (output && typeof output === "object" && typeof (output as { error?: unknown }).error === "string")
    return { error: "Couldn't do it" };
  if (tool === "calendar_list_events" && Array.isArray(output))
    return { result: output.length === 1 ? "1 event" : `${output.length} events` };
  return {};
}

/** A prediction tool's venue ("limitless"), from its input or answer. */
const venueOf = (value: unknown): string | undefined => {
  const venue = (value as { venue?: unknown } | null | undefined)?.venue;
  return typeof venue === "string" ? venue : undefined;
};

/**
 * A tool call as the chat shows it: what it did, about what, and how it
 * went, in plain words. Never its raw input or output: that's for the
 * agent, not the person chatting.
 */
function toolCall(part: ToolPart): ToolCallItem {
  const tool = getToolName(part);
  const done = part.state === "output-available";
  const { result, error } = done ? resultOf(tool, part.output) : {};
  return {
    id: part.toolCallId,
    tool,
    running: toolLabel(tool, true),
    done: toolLabel(tool, false),
    detail: detailOf(tool, part.input, done ? part.output : undefined),
    state: part.state,
    result,
    error: part.state === "output-error" ? "Couldn't do it" : error,
    icon: toolIcon(tool, venueOf(part.input) ?? venueOf(part.output)),
  };
}

type Decide = (
  approvalId: string,
  approved: boolean,
  edit?: { body?: string; choice?: string; input?: Record<string, unknown>; alwaysAllow?: boolean },
) => Promise<boolean>;

/**
 * What became of an action, in plain words, by tool: done, being done,
 * turned down (or never answered), or failed. Generic on purpose: the
 * folded line says what happened, not how it was approved.
 */
const OUTCOMES: Record<string, { done: string; doing: string; not: string; failed: string }> = {
  schedule_delete: { done: "Deleted a schedule", doing: "Deleting a schedule", not: "Didn't delete a schedule", failed: "Couldn't delete a schedule" },
  schedule_create: { done: "Created a schedule", doing: "Creating a schedule", not: "Didn't create a schedule", failed: "Couldn't create a schedule" },
  remember: { done: "Saved a note", doing: "Saving a note", not: "Didn't save a note", failed: "Couldn't save a note" },
  request_access: { done: "Gave access", doing: "Giving access", not: "Didn't give access", failed: "Couldn't give access" },
  request_connect: { done: "Connected an app", doing: "Connecting an app", not: "Didn't connect an app", failed: "Couldn't connect an app" },
  github_choose_repos: { done: "Chose repositories", doing: "Choosing repositories", not: "Didn't choose repositories", failed: "Couldn't see repositories" },
  calendar_create_event: { done: "Added an event", doing: "Adding an event", not: "Didn't add an event", failed: "Couldn't add an event" },
  calendar_offer_times: { done: "Booked a time", doing: "Booking a time", not: "Didn't book a time", failed: "Couldn't book a time" },
  calendar_update_event: { done: "Changed an event", doing: "Changing an event", not: "Didn't change an event", failed: "Couldn't change an event" },
  calendar_delete_event: { done: "Deleted an event", doing: "Deleting an event", not: "Didn't delete an event", failed: "Couldn't delete an event" },
  gmail_send_email: { done: "Sent an email", doing: "Sending an email", not: "Didn't send an email", failed: "Couldn't send an email" },
  slack_send_message: { done: "Posted in Slack", doing: "Posting in Slack", not: "Didn't post in Slack", failed: "Couldn't post in Slack" },
  wallet_send: { done: "Sent money", doing: "Sending money", not: "Didn't send money", failed: "Couldn't send money" },
  privy_bridge_send: { done: "Bridged money", doing: "Bridging money", not: "Didn't bridge money", failed: "Couldn't bridge money" },
  relay_bridge_send: { done: "Bridged money", doing: "Bridging money", not: "Didn't bridge money", failed: "Couldn't bridge money" },
};
const GENERIC_OUTCOME = { done: "Done", doing: "Working on it", not: "Not done", failed: "Didn't work" };

/** What it was about, briefly: the quoted name in its title ("Engineering call"), else the event's name. */
function subjectOf(tool: string, title: string, detail: string): string {
  const quoted = title.match(/[“"]([^”"]+)[”"]/)?.[1];
  if (quoted) return quoted;
  // "Give Koko access to Google Calendar", "Connect Gmail": the app.
  const app = title.match(/(?:access to|^Connect) (.+)$/)?.[1];
  if (app) return app;
  if (tool.startsWith("calendar_")) return detail.split("\n")[0].split(" · ")[0];
  // "5 USDC".
  if (tool === "wallet_send") return detail.split("\n")[0];
  return "";
}

/** Altana's networks, as a payment's detail names them. */
const ALTANA_NETWORKS: Record<string, string> = {
  celo_sepolia: "Celo testnet",
  celo: "Celo",
  bnb_testnet: "BNB Chain testnet",
  bnb: "BNB Chain",
  base_sepolia: "Base testnet",
  ethereum: "Ethereum",
};

/** What can't be taken back once allowed: held to allow. */
const IRREVERSIBLE = new Set(["calendar_delete_event", "schedule_delete", "gmail_send_email", "wallet_send", "uniswap_swap", "aave_supply", "aave_withdraw", "aave_borrow", "aave_repay", "altana_send", "textile_swap", "privy_bridge_send", "relay_bridge_send", "relay_swap", "jupiter_swap", "zerox_swap", "cow_place_order"]);

/**
 * An approval as the approval stack shows it: waiting, being done once
 * allowed, done, failed, turned down, or never answered. A "Why: …" line in
 * the detail (an agent asking for access) shows as the reason.
 */
function approvalCall(
  { approval, tool: called }: Approval,
  team: Map<string, Agent>,
  requester: string,
): ToolApprovalCall {
  // A call without access asks for access first: shown as that request.
  const tool = approval.action ?? called;
  const lines = approval.detail.split("\n");
  // An access request ends with why the agent asks.
  const why = tool === "request_access" ? lines.findLast((line) => line.startsWith("Why: ")) : undefined;
  const base = {
    id: approval.approvalId,
    tool,
    title: approval.title,
    input: lines.filter((line) => line !== why).join("\n"),
    reason: why?.slice("Why: ".length),
    destructive: IRREVERSIBLE.has(tool),
    // Things the agent may do without asking (not what can't be undone, which is held to allow).
    canAlwaysAllow:
      approval.status === "pending" && approval.routine === true && !IRREVERSIBLE.has(tool),
    icon: toolIcon(tool, venueOf(approval.input)),
    requester,
    // Teammates who have the access: the task can go to them instead.
    alternatives: (
      (approval.input as { alternatives?: { agentId: string; name: string }[] } | undefined)
        ?.alternatives ?? []
    ).map((a) => ({
      id: `handoff:${a.agentId}`,
      name: a.name,
      avatar: (
        <AgentAvatar name={a.name} avatar={team.get(a.agentId)?.avatar ?? null} />
      ),
    })),
  };
  const handedOff = (approval.result as { handedOff?: { name: string } } | undefined)
    ?.handedOff;
  if (approval.status === "pending")
    return { ...base, state: "approval-requested" };
  // Decided: folded to "Deleted an event  Engineering call", what it was opening underneath.
  const words = OUTCOMES[tool] ?? GENERIC_OUTCOME;
  const folded = { ...base, title: subjectOf(tool, approval.title, base.input) };
  switch (approval.status) {
    case "denied":
      return { ...folded, state: "output-denied", outcome: words.not, output: approval.reason };
    case "expired":
      return {
        ...folded,
        state: "output-denied",
        outcome: words.not,
        output: "Nobody answered in time.",
      };
    case "approved":
      // Why it failed is the agent's to explain, in its reply.
      if (approval.error)
        return { ...folded, state: "output-error", outcome: words.failed };
      if (approval.result === undefined)
        return { ...folded, state: "approval-responded", outcome: words.doing };
      if (handedOff)
        return { ...folded, title: "", state: "output-available", outcome: `Handed to ${displayName(handedOff.name)}` };
      return { ...folded, state: "output-available", outcome: words.done, output: base.input };
  }
}

function ReasoningLine({ part }: { part: ReasoningUIPart }) {
  const thinking = part.state === "streaming";
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={thinking ? "running" : undefined}>
          <TraceIcon>
            <BrainIcon />
          </TraceIcon>
          <TraceTitle>{thinking ? "Thinking…" : "Thought"}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="t-body whitespace-pre-wrap text-g-3">
        {part.text}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/** Something failed (a reply, or sending): why, and what to do about it. */
function ChatError({
  message,
  onRetry,
  onDismiss,
}: {
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <Marker className="flex-wrap text-destructive" role="alert">
      <MarkerIcon>
        <CircleAlertIcon />
      </MarkerIcon>
      <MarkerContent className="t-meta">{message}</MarkerContent>
      {onRetry && (
        <Button variant="ghost" size="xs" onClick={onRetry}>
          <RotateCcwIcon data-icon="inline-start" />
          Try again
        </Button>
      )}
      {onDismiss && (
        <Button variant="ghost" size="xs" onClick={onDismiss}>
          Dismiss
        </Button>
      )}
    </Marker>
  );
}

/* ---------- Composer ---------- */

/**
 * The Kokonut UI prompt: Enter sends, Shift+Enter starts a new line, ↑ in an
 * empty box brings back the last message; while the agent writes, the send
 * button (or Esc) stops it. A message that couldn't be sent comes back to edit.
 */
function Composer({
  organisationId,
  agentId,
  agentName,
  model,
  conversationId,
  stopping,
  onSend,
  onStop,
  group,
  slashActions,
  groupCommands,
  placeholder,
}: {
  organisationId: string;
  agentId: string;
  agentName: string;
  model: string | null;
  /** Whose run it follows (the session store's, kept by useConversation). */
  conversationId: string;
  stopping: boolean;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  /** A team chat: its members can be named with "@". */
  group?: { name: string; members: Agent[] };
  /** What the "/" shortcuts that stay in the app do. Without them, no "/" menu (team chats). */
  slashActions?: SlashActions;
  /** A team chat's "/" shortcuts, in place of an agent's. */
  groupCommands?: PromptCommand[];
  /** The hint while it's free to type in, in place of the usual one. */
  placeholder?: string;
}) {
  // Every market on Hyperliquid for /price and /book, loaded once one of
  // them is typed (and kept a minute).
  const trpc = useTRPC();
  const [typedCommand, setTypedCommand] = React.useState<string | null>(null);
  const wantsMarkets = typedCommand === "price" || typedCommand === "book";
  const allMarkets = useQuery({
    ...trpc.hyperliquid.allMarkets.queryOptions(),
    enabled: wantsMarkets,
    staleTime: 60_000,
  });
  const marketOptions = React.useMemo(
    () => (allMarkets.data ? marketCommandOptions(allMarkets.data.markets) : undefined),
    [allMarkets.data],
  );
  // A chat with one agent: "/" offers its shortcuts; a team chat, its own.
  const commands = React.useMemo(
    () => (group ? (groupCommands ?? []) : slashActions ? slashCommands(slashActions, marketOptions) : []),
    [slashActions, group, groupCommands, marketOptions],
  );
  // Who's being talked to: the agent, or the whole team.
  const name = group ? group.name : displayName(agentName);
  const mentions = React.useMemo(
    () =>
      group
        ? [
            // Everyone at once, first (as in a messaging app); not when there's only one.
            ...(group.members.length > 1
              ? [
                  {
                    id: "all",
                    label: "all",
                    description: "Everyone in the chat answers, in turn",
                    icon: <AgentAvatarStack agents={group.members} className="size-8" />,
                  },
                ]
              : []),
            ...group.members.map((m) => ({
              id: m.id,
              label: displayName(m.name),
              handle: `@${m.name.toLowerCase()}`,
              description: m.role,
              icon: <AgentAvatar name={m.name} avatar={m.avatar} className="size-8" />,
            })),
          ]
        : [],
    [group],
  );
  const run = useRun(conversationId);
  const { acting, waiting } = run;
  const busy = isBusy(run);
  // The agent's one model: switched from the toolbar (AgentModelSelector), which saves it on the agent.
  const models = React.useMemo(
    () => (model ? [{ name: modelName(model) }] : []),
    [model],
  );

  return (
    <div
      data-composer
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-x-clip to-transparent px-3 pt-10 pb-[max(16px,env(safe-area-inset-bottom))] md:px-4"
    >
      <AIPrompt
        className="pointer-events-auto mx-auto max-w-(--g-chat-measure) overflow-x-clip"
        models={models}
        // Left of the send button: the agent's model, and whether it asks before acting.
        // A team chat's members each keep their own model and approval
        // settings (on their own chats), so it has none of its own.
        toolbar={
          group ? (
            <span className="px-1.5 t-meta text-g-3">Type @ to name an agent</span>
          ) : (
            <>
              <AgentModelSelector agentId={agentId} />
              <ApprovalSwitch
                organisationId={organisationId}
                agentId={agentId}
                agentName={agentName}
              />
            </>
          )
        }
        mentions={mentions}
        commands={commands}
        onCommandChange={setTypedCommand}
        label={`Message ${name}`}
        placeholder={
          !model
            ? "Choose a model below, or in Settings → Models, to start chatting"
            : acting
              ? `${name} is working on what you approved…`
              : waiting
                ? `Answer ${name}'s request above, or stop`
                : busy
                  ? `${name} is working…`
                  : (placeholder ?? `Message ${name}, or type / for shortcuts`)
        }
        // Nothing to write while the run goes on: it opens again once it's over.
        disabled={!model || busy}
        maxLength={20_000}
        // Running from your message until the run is over, like one session:
        // nothing new is sent meanwhile, and Stop ends it (not while it's
        // doing what you approved: a payment can't be called back).
        responding={busy}
        stopping={stopping || acting}
        stopRequested={stopping}
        onSubmit={(text) => onSend(text)}
        onStop={onStop}
      />
    </div>
  );
}
