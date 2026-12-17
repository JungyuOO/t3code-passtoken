import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_PASS_TOKEN_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderTurnId,
  type ServerProvider,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import {
  makeRun,
  makeThread,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    yield* TestClock.setTime(startMs);
    const startAt = DateTime.makeUnsafe(startMs);
    const queries = yield* Queue.unbounded<number>();
    const settings = {
      autoResumeLimitedThreads: true,
      snoozeLimitedThreads: false,
    };

    const databaseLayer = SqlitePersistence.layerMemory;
    const baseRuntime = ProviderReplayHarness.layerWithRegistry(
      { name: "usage-limit-recovery-worker" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer, runEffectWorker: false, settings },
    );
    const observedProjectionStore = Layer.effect(
      ProjectionStore.ProjectionStoreV2,
      Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;
        return ProjectionStore.ProjectionStoreV2.of({
          ...store,
          getLimitRecoveryCandidates: (now) =>
            Clock.currentTimeMillis.pipe(
              Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
              Effect.andThen(store.getLimitRecoveryCandidates(now)),
            ),
        });
      }),
    ).pipe(Layer.provide(baseRuntime));

    const workerDeps = Layer.mergeAll(
      baseRuntime,
      observedProjectionStore,
      Scheduler.layer,
      ServerSettings.layerTest(settings),
    );

    const threadId = ThreadId.make("thread:limit-recovery-idle-sweep");
    const armedRunId = RunId.make("run:limit-recovery-armed");
    const failedRunId = RunId.make("run:limit-recovery-failed");

    yield* Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      // Seed one armed thread whose resetAt is 60s ahead so SQLite reports a 60s wake time.
      const thread = makeThread(threadId, startAt, {
        limitRecovery: {
          runId: armedRunId,
          resetAt: DateTime.formatIso(DateTime.makeUnsafe(startMs + 60_000)),
          autoResume: true,
        },
      });
      yield* sink.write({
        events: [
          threadCreatedEvent("event:limit-sweep:thread", thread, startAt),
          runEvent(
            "event:limit-sweep:armed-run",
            "run.created",
            makeRun(threadId, armedRunId, startAt, {
              status: "completed",
              completedAt: startAt,
            }),
            startAt,
          ),
        ],
      });

      yield* Layer.build(UsageLimitRecoveryWorker.layer);

      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);

      const streamingEvent: OrchestrationV2DomainEvent = turnItemUpdatedEvent(
        "event:limit-sweep:assistant-delta",
        {
          id: TurnItemId.make("item:limit-sweep:assistant"),
          threadId,
          runId: armedRunId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "running",
          title: null,
          startedAt: DateTime.makeUnsafe(startMs + 60_000),
          completedAt: null,
          updatedAt: DateTime.makeUnsafe(startMs + 60_000),
          type: "assistant_message",
          messageId: MessageId.make("message:limit-sweep:assistant"),
          text: "working",
          streaming: true,
        },
        DateTime.makeUnsafe(startMs + 60_000),
      );
      yield* sink.write({ events: [streamingEvent] });
      yield* TestClock.adjust("30 seconds");

      const failedAt = DateTime.makeUnsafe(startMs + 90_000);
      yield* sink.write({
        events: [
          runEvent(
            "event:limit-sweep:failed-run",
            "run.updated",
            makeRun(threadId, failedRunId, failedAt, {
              ordinal: 2,
              status: "failed",
              completedAt: failedAt,
            }),
            failedAt,
          ),
        ],
      });
      yield* TestClock.adjust("5 seconds");
      // A streaming item does not wake the worker; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(workerDeps));
  }),
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it.effect.each([
    { cancel: "after its limit", cancelStatus: "failed", resumed: false },
    { cancel: "as its limit lands", cancelStatus: "cancel_requested", resumed: false },
    { cancel: "never", cancelStatus: null, resumed: true },
  ] as const)(
    "a delegated child whose task is cancelled $cancel resumes at the reset: $resumed",
    ({ cancel, cancelStatus, resumed }) =>
      Effect.gen(function* () {
        const driver = ProviderDriverKind.make("claudeAgent");
        const instanceId = ProviderInstanceId.make("claudeAgent");
        const modelSelection = { instanceId, model: "claude-test" };
        const cwd = yield* checkpointWorkspace("task-cancel-usage-limit");
        let limitInFlight: Effect.Effect<void> = Effect.void;
        const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
        const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId,
          driver,
          model: modelSelection.model,
          cwd,
          capabilities: ClaudeProviderCapabilities,
          turns,
          onInterrupt: () => Effect.suspend(() => limitInFlight),
        });
        const sweeps = new Map<string, Effect.Effect<void>>();
        const base = McpToolkitSupport.makeMcpTestBaseLayer({
          prefix: "t3-task-cancel-usage-limit-",
          name: "task-cancel-usage-limit",
          adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
          settings: { autoResumeLimitedThreads: true },
          environmentDescriptor: descriptorOf(
            EnvironmentId.make("environment:task-cancel-limit"),
            "Task Cancel Limit",
          ),
        });
        const layerTest = Layer.merge(
          OrchestratorMcpService.layer,
          UsageLimitRecoveryWorker.layer.pipe(
            Layer.provide(
              Layer.succeed(Scheduler.Scheduler, {
                register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
                  Effect.gen(function* () {
                    const context = yield* Effect.context<R>();
                    sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
                  }),
              }),
            ),
          ),
        ).pipe(Layer.provideMerge(base));

        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const parentThreadId = ThreadId.make("thread:task-cancel-limit-parent");
          const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
            orchestrator.streamDomainEvents.pipe(
              Stream.filter(predicate),
              Stream.take(1),
              Stream.runDrain,
              Effect.forkScoped,
            );
          const turnRunning = () =>
            watch(
              (event) =>
                event.type === "provider-turn.updated" && event.payload.status === "running",
            );
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("create-parent"),
            threadId: parentThreadId,
            projectId: ProjectId.make("project:task-cancel-limit"),
            title: "Parent",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          const parentRunning = yield* turnRunning();
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("start-parent"),
            threadId: parentThreadId,
            messageId: MessageId.make("message:start-parent"),
            text: "Delegate a review",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(parentRunning);
          const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
          const childRunning = yield* turnRunning();
          yield* orchestrator.dispatch({
            type: "delegated_task.request",
            commandId: CommandId.make("delegate"),
            parentThreadId,
            parentRunId: parentRun.id,
            parentNodeId: parentRun.rootNodeId!,
            task: "Review the change",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            completionWake: "always",
            createdBy: "agent",
            creationSource: "mcp",
          });
          yield* worker.drain();
          yield* Fiber.join(childRunning);
          const task = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!;
          const childThreadId = task.childThreadId!;
          const child = turns.find((entry) => entry.turn.threadId === childThreadId)!;
          const childTurn = (yield* orchestrator.getThreadProjection(childThreadId))
            .providerTurns[0]!;
          const sweep = Effect.andThen(
            Effect.suspend(() => sweeps.get("usage-limit-recovery")!),
            worker.drain(),
          );
          const scope: McpInvocationScope = {
            environmentId: EnvironmentId.make("environment:task-cancel-limit"),
            requestNamespace: "provider-session:task-cancel-limit",
            thread: {
              threadId: parentThreadId,
              providerSessionId: "provider-session:task-cancel-limit",
              providerInstanceId: instanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration"]),
            issuedAt: 1,
          };
          const cancelTask = Effect.gen(function* () {
            const result = yield* service.cancelTask(scope, {
              taskId: task.id,
              clientRequestId: "cancel-task",
            });
            yield* worker.drain();
            return result.status;
          });
          const now = yield* DateTime.now;
          const childFailed = yield* watch(
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === child.turn.runId &&
              event.payload.status === "failed",
          );
          const hitLimit = Effect.forEach(
            [
              {
                type: "provider_turn.updated",
                driver,
                providerTurn: { ...childTurn, status: "failed", completedAt: now },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: childTurn.providerThreadId,
                providerTurnId: childTurn.id,
                runOrdinal: child.turn.runOrdinal,
                failureItemOrdinal: 1,
                status: "failed",
                failure: {
                  class: "usage_limit",
                  message: "Claude usage limit reached.",
                  code: null,
                  retryable: null,
                  resetAt: DateTime.formatIso(DateTime.add(now, { minutes: 1 })),
                },
                threadDisposition: "reusable",
              },
            ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
            (event) => Queue.offer(child.events, event),
            { discard: true },
          );
          let cancelled: string | null = null;
          if (cancel === "as its limit lands") {
            limitInFlight = hitLimit;
            cancelled = yield* cancelTask;
          } else {
            yield* hitLimit;
          }
          yield* Fiber.join(childFailed);
          yield* worker.drain();
          yield* sweep;
          if (cancel === "after its limit") cancelled = yield* cancelTask;
          assert.equal(cancelled, cancelStatus);
          yield* TestClock.adjust("1 minute");
          yield* sweep;
          const childAfter = yield* orchestrator.getThreadProjection(childThreadId);
          assert.deepEqual(
            childAfter.messages.flatMap((message) =>
              message.role === "user" ? [message.text] : [],
            ),
            resumed ? ["Review the change", "Continue where you left off."] : ["Review the change"],
          );
        }).pipe(Effect.provide(layerTest));
      }),
  );
});

describe("PassToken routing through provider turns", () => {
  it.effect.each([
    { summaryReply: undefined, finalState: "limited" },
    {
      summaryReply: "Preserve the initial user target. The first checks are done.",
      finalState: "resume",
    },
    { summaryReply: null, finalState: "stopped" },
  ] as const)(
    "routes once per account and settles the chain as $finalState",
    ({ summaryReply, finalState }) =>
      Effect.gen(function* () {
        const currentTime = "2026-09-03T12:00:00.000Z";
        yield* TestClock.setTime(Date.parse(currentTime));
        const cwd = yield* checkpointWorkspace("pass-token-mixed-providers");
        const threadId = ThreadId.make("thread:pass-token");
        const sources = [
          {
            instanceId: ProviderInstanceId.make("codex"),
            model: "codex-test",
            driver: ProviderDriverKind.make("codex"),
          },
          {
            instanceId: ProviderInstanceId.make("claude"),
            model: "claude-test",
            driver: ProviderDriverKind.make("claudeAgent"),
          },
          {
            instanceId: ProviderInstanceId.make("claude-backup"),
            model: "claude-test",
            driver: ProviderDriverKind.make("claudeAgent"),
          },
        ] as const;
        const [primary, alternate, backup] = sources;
        let firstUsedPercent = 45;
        const summaryRequests: ProviderInstanceId[] = [];
        const snapshotRequests: ProviderInstanceId[][] = [];
        let sweep: Effect.Effect<void> = Effect.void;
        const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
        const adapters = sources.map((provider) =>
          McpToolkitSupport.makeScriptedProviderAdapter({
            ...provider,
            cwd,
            turns,
            capabilities: ClaudeProviderCapabilities,
          }),
        );
        const cachedRegistry = Layer.effect(
          ProviderAdapterRegistry.ProviderAdapterRegistryV2,
          Effect.gen(function* () {
            const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
            return {
              ...registry,
              generateHandoffSummary: ({ modelSelection, history }) =>
                Effect.sync(() => {
                  summaryRequests.push(modelSelection.instanceId);
                  assert.include(history, "Initial user target");
                  return summaryReply ?? null;
                }),
              getSnapshots: (ids) =>
                Effect.sync(() => {
                  snapshotRequests.push([...ids]);
                  return sources
                    .filter((entry) => ids.has(entry.instanceId))
                    .map((source): ServerProvider => ({
                      instanceId: source.instanceId,
                      driver: source.driver,
                      enabled: true,
                      installed: true,
                      status: "ready",
                      version: null,
                      checkedAt: currentTime,
                      auth: { status: "authenticated" },
                      models: [
                        {
                          slug: source.model,
                          name: source.model,
                          isCustom: false,
                          capabilities: null,
                        },
                      ],
                      skills: [],
                      slashCommands: [],
                      usageLimits: {
                        checkedAt: currentTime,
                        windows: [
                          {
                            id: "session",
                            kind: "session",
                            label: "Session",
                            usedPercent: source === primary ? firstUsedPercent : 30,
                          },
                        ],
                      },
                    }));
                }),
            };
          }),
        ).pipe(Layer.provide(ProviderAdapterRegistry.layerFromAdapters(adapters)));
        const base = McpToolkitSupport.makeMcpTestBaseLayer({
          adapterRegistry: cachedRegistry,
          name: "pass-token-mixed-providers",
          settings: {
            providerInstances: Object.fromEntries(
              sources.map((entry) => [
                entry.instanceId,
                { driver: entry.driver, enabled: true, config: {} },
              ]),
            ),
            passToken: {
              ...DEFAULT_PASS_TOKEN_SETTINGS,
              enabled: true,
              contextBudget: 2_000,
              summarize: summaryReply !== undefined,
              models: sources.map(({ instanceId, model }) => ({ instanceId, model })),
            },
          },
        });
        const layerTest = UsageLimitRecoveryWorker.layer.pipe(
          Layer.provide(
            Layer.succeed(Scheduler.Scheduler, {
              register: <E, R>(_name: string, work: Effect.Effect<void, E, R>) =>
                Effect.gen(function* () {
                  const context = yield* Effect.context<R>();
                  sweep = work.pipe(Effect.provideContext(context), Effect.orDie);
                }),
            }),
          ),
          Layer.provideMerge(base),
        );

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
            orchestrator.streamDomainEventsFrom(0).pipe(
              Stream.filter((event) => event.threadId === threadId && predicate(event)),
              Stream.take(1),
              Stream.runDrain,
            );
          const start = (instanceId: ProviderInstanceId) =>
            watch(
              (event) =>
                event.type === "provider-turn.updated" &&
                event.providerInstanceId === instanceId &&
                event.payload.status === "running",
            );
          const terminal = Effect.fn("PassTokenTest.terminal")(function* (
            entry: McpToolkitSupport.ScriptedStartedTurn,
            status: "completed" | "failed",
            resetAt?: string,
          ) {
            const id = ProviderTurnId.make("provider-turn:" + entry.turn.attemptId);
            const driver = entry.turn.providerThread.driver;
            yield* Queue.offer(entry.events, {
              type: "turn.terminal",
              driver,
              providerThreadId: entry.turn.providerThread.id,
              providerTurnId: id,
              runOrdinal: entry.turn.runOrdinal,
              threadDisposition: "reusable",
              ...(status === "failed"
                ? {
                    status,
                    failureItemOrdinal: entry.turn.runOrdinal * 100 + 99,
                    failure: {
                      class: "usage_limit" as const,
                      message: "Account usage limit reached",
                      code: null,
                      retryable: null,
                      ...(resetAt === undefined ? {} : { resetAt }),
                    },
                  }
                : { status, failure: null }),
            });
            yield* watch(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === entry.turn.runId &&
                event.payload.status === status,
            );
          });

          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("pass-token:create"),
            threadId,
            projectId: ProjectId.make("project:pass-token"),
            title: "PassToken",
            modelSelection: { instanceId: primary.instanceId, model: primary.model },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          const send = (id: string, text: string) =>
            orchestrator.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make(id),
              threadId,
              messageId: MessageId.make(id),
              text,
              attachments: [],
              dispatchMode: { type: "start_immediately" },
              createdBy: "user",
              creationSource: "web",
            });
          yield* send("pass-token:one", "Initial user target. " + "x".repeat(11_000));
          yield* worker.drain();
          yield* start(primary.instanceId);
          assert.deepEqual(snapshotRequests, [[primary.instanceId]]);
          yield* terminal(turns[0]!, "completed");
          yield* worker.drain();

          firstUsedPercent = 95;
          yield* send("pass-token:two", "Continue the change");
          yield* worker.drain();
          yield* start(alternate.instanceId);
          assert.deepEqual(snapshotRequests, [
            [primary.instanceId],
            [primary.instanceId],
            [alternate.instanceId, backup.instanceId],
          ]);
          const switched = turns[1]!;
          assert.equal(switched.turn.modelSelection.instanceId, alternate.instanceId);
          assert.include(switched.turn.message.text, "t3_thread_read");
          assert.include(switched.turn.message.text, "Continue the change");
          assert.isBelow(Buffer.byteLength(switched.turn.message.text), 8_100);
          assert.deepEqual(summaryRequests, summaryReply === undefined ? [] : [primary.instanceId]);
          if (summaryReply) assert.include(switched.turn.message.text, summaryReply);

          yield* terminal(switched, "failed");
          yield* watch(
            (event) =>
              event.type === "run.created" &&
              event.payload.providerInstanceId === backup.instanceId,
          );
          yield* worker.drain();
          yield* start(backup.instanceId);
          const resumed = turns[2]!;
          assert.isUndefined(resumed.turn.resume);
          assert.include(resumed.turn.message.text, "Continue where you left off.");
          const resetAt = finalState === "limited" ? undefined : "2026-09-03T12:01:00.000Z";
          yield* terminal(resumed, "failed", resetAt);
          if (resetAt !== undefined) {
            yield* watch(
              (event) =>
                event.type === "thread.metadata-updated" &&
                event.payload.limitRecovery?.runId === resumed.turn.runId &&
                event.payload.limitRecovery.passToken === true,
            );
            if (finalState === "stopped") {
              yield* orchestrator.dispatch({
                type: "thread.stop",
                commandId: CommandId.make("pass-token:stop"),
                threadId,
              });
            }
            yield* TestClock.adjust("1 minute");
            yield* sweep;
            yield* worker.drain();
          }
          assert.isFalse(yield* orchestrator.recoverPassTokenRun(threadId, resumed.turn.runId));
          assert.isFalse(yield* orchestrator.recoverPassTokenRun(threadId, switched.turn.runId));
          assert.deepEqual(summaryRequests, summaryReply === undefined ? [] : [primary.instanceId]);

          const projected = yield* orchestrator.getThreadProjection(threadId);
          assert.deepEqual(
            projected.runs.map((run) => run.providerInstanceId),
            [
              ...sources.map((source) => source.instanceId),
              ...(finalState === "resume" ? [backup.instanceId] : []),
            ],
          );
          const handoff = projected.contextHandoffs.find(
            (entry) => entry.targetRunId === switched.turn.runId,
          );
          assert.equal(handoff?.history?.summary, summaryReply);
          assert.deepEqual(projected.runs[2]?.passToken?.attemptedInstanceIds, [
            primary.instanceId,
            alternate.instanceId,
          ]);
          assert.lengthOf(
            projected.turnItems.filter(
              (item) =>
                item.type === "system_notice" && item.title === "PassToken switched providers",
            ),
            2,
          );
        }).pipe(Effect.provide(layerTest));
      }),
  );
});
