import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { RunSession, type RunApi } from './RunSession';
import { TreadmillProtocol } from '../ble/treadmillProtocol';
import { FakeTreadmill, type FakeTreadmillOptions } from '../ble/fakeTreadmill';
import { encodeFrame } from '../ble/frame';
import { Timespan } from '../services/Timespan';
import type { MultiplyStage, Stage } from '../services/stagesCalculator';
import {
  activeProgramIdAtom,
  actualTreadmillSpeedAtom,
  heartRateAtom,
  isManualSpeedActiveAtom,
  programAtom,
  programCooldownAtom,
  temporaryProgramAtom,
  runningStateAtom,
  speedControllerAtom,
} from '../state/atoms';

function simpleStage(bmp: number, seconds: number, type: Stage['type'] = 'simple'): Stage {
  return { type, duration: Timespan.fromSeconds(seconds), speedType: 'bmp', bmp };
}

/** One steady stage at a fixed pace — the speed never changes. */
function tempoProgram(): MultiplyStage[] {
  return [
    {
      times: 1,
      stages: [
        { type: 'simple', duration: Timespan.fromMinutes(5), speedType: 'tempo', tempo: Timespan.fromMinutes(6) },
      ],
    },
  ];
}

/** warmup(20s@140) -> [sprint(15s@170), regeneration(10s@130)] -> cooldown(15s@140) */
function testProgram(): MultiplyStage[] {
  return [
    { times: 1, stages: [simpleStage(140, 20)] },
    { times: 1, stages: [simpleStage(170, 15, 'sprint'), simpleStage(130, 10, 'regeneration')] },
    { times: 1, stages: [simpleStage(140, 15)] },
  ];
}

interface Harness {
  store: ReturnType<typeof createStore>;
  transport: FakeTreadmill;
  treadmill: TreadmillProtocol;
  session: RunSession;
  nowRef: { current: number };
  createRunCalls: string[];
  createRunMetas: Parameters<RunApi['createRun']>[1][];
  patchRunCalls: { id: string; payload: { telemetry: unknown[]; finishedAt?: string; durationMs?: number } }[];
  loggerMessages: string[];
}

function makeHarness(
  flushIntervalMs = 30_000,
  opts: {
    failPatchRun?: boolean;
    speedHint?: (bpm: number) => number | undefined;
    treadmill?: FakeTreadmillOptions;
  } = {}
): Harness {
  const store = createStore();
  // Fast ramp by default — not what's under test here.
  const transport = new FakeTreadmill({ rampRate: 10, ...opts.treadmill });
  const treadmill = new TreadmillProtocol({ transport });
  const nowRef = { current: 0 };
  const createRunCalls: string[] = [];
  const createRunMetas: Harness['createRunMetas'] = [];
  const patchRunCalls: Harness['patchRunCalls'] = [];
  const loggerMessages: string[] = [];
  const api: RunApi = {
    async createRun(startedAt, meta) {
      createRunCalls.push(startedAt);
      createRunMetas.push(meta);
      return { id: 'run-1' };
    },
    async patchRun(id, payload) {
      if (opts.failPatchRun) throw new Error('network down');
      patchRunCalls.push({ id, payload });
    },
  };
  const session = new RunSession({
    store,
    treadmill,
    api,
    now: () => nowRef.current,
    flushIntervalMs,
    logger: (message) => loggerMessages.push(message),
    speedHint: opts.speedHint,
  });
  return {
    store,
    transport,
    treadmill,
    session,
    nowRef,
    createRunCalls,
    createRunMetas,
    patchRunCalls,
    loggerMessages,
  };
}

/** Advances the fake clock in 200ms steps (matching the original real-world poll cadence), pumping both the BLE tick and the session on every step. */
/**
 * Advances the fake clock in 200ms steps (matching the original real-world
 * poll cadence), pumping both the BLE tick and the session on every step.
 * Also advances vitest's fake timers in lockstep so RunSession's real
 * `setInterval`-based periodic telemetry flush fires realistically.
 */
function advance(h: Harness, ms: number, stepMs = 200): void {
  const target = h.nowRef.current + ms;
  while (h.nowRef.current < target) {
    const step = Math.min(stepMs, target - h.nowRef.current);
    h.nowRef.current += step;
    h.treadmill.tick();
    h.session.pump();
    vi.advanceTimersByTime(step);
  }
}

async function connectAndStart(h: Harness): Promise<void> {
  await h.treadmill.attach();
  // Drain the 3 initial info commands and get past Stopped -> Running.
  for (let i = 0; i < 30 && !h.treadmill.isRunning(); i++) h.treadmill.tick();
  await h.session.start();
  // start() sets runningStartedDate 3s in the future (belt spin-up); cross it.
  advance(h, 3100);
}

describe('RunSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('start() connects, creates a run, and begins commanding speed', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    await connectAndStart(h);

    expect(h.createRunCalls).toHaveLength(1);
    const state = h.store.get(runningStateAtom);
    expect(state.running).toBe(true);
  });

  it('start() passes the active program id and a snapshot of its data to createRun', async () => {
    const h = makeHarness();
    h.store.set(activeProgramIdAtom, 'program-1');
    h.store.set(programAtom, testProgram());
    h.store.set(programCooldownAtom, true);
    await connectAndStart(h);

    expect(h.createRunMetas).toHaveLength(1);
    expect(h.createRunMetas[0]).toEqual({
      programId: 'program-1',
      program: { stages: testProgram(), cooldown: true },
      controller: 'legacy',
    });
  });

  it('start() records a temporary program by name, not as the active program', async () => {
    const h = makeHarness();
    h.store.set(activeProgramIdAtom, 'program-1');
    h.store.set(temporaryProgramAtom, { name: 'Próg' });
    h.store.set(programAtom, testProgram());
    await connectAndStart(h);

    expect(h.createRunMetas[0]).toEqual({
      programId: null,
      programName: 'Próg',
      program: { stages: testProgram(), cooldown: false },
      controller: 'legacy',
    });
  });

  it('start() uses the selected speed controller and records it on the run', async () => {
    const h = makeHarness();
    h.store.set(speedControllerAtom, 'adaptive');
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 100); // well below the 140 target
    await connectAndStart(h);

    expect(h.createRunMetas[0]?.controller).toBe('adaptive');

    const before = h.store.get(runningStateAtom);
    const speedBefore = before.running ? before.treadmillOptions.speed : 0;
    advance(h, 5000);
    const after = h.store.get(runningStateAtom);
    expect(after.running && after.treadmillOptions.speed).toBeGreaterThan(speedBefore);
  });

  it('start() forwards speedHint into the adaptive controller — the belt ramps toward it', async () => {
    // Regression test: createSpeedController always forwards `speedHint` (even when the caller
    // didn't configure one, as the harness's default doesn't), which used to crash the adaptive
    // controller by overwriting its no-op default with an explicit `undefined` — see
    // AdaptiveTraining.ts's options-merge comment.
    const h = makeHarness(30_000, { speedHint: (bpm) => (bpm === 140 ? 14 : undefined) });
    h.store.set(speedControllerAtom, 'adaptive');
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 100); // well below the 140 target — PID pressure would also push up
    await connectAndStart(h);

    // The 0.3 km/h/s slew limit means reaching 0.9×14=12.6 from a 4 km/h start takes ~29 PID
    // ticks (RunSession gates those to 1 Hz) — advance comfortably past that.
    advance(h, 35_000);
    const state = h.store.get(runningStateAtom);
    // Well above what 35s of generic PI pressure alone (no feedforward — this is the first
    // stage) would produce; confirms the hint is what's driving this, and that it doesn't crash.
    expect(state.running && state.treadmillOptions.speed).toBeGreaterThan(10);
  });

  it('exposes the current run’s buffered telemetry via the telemetry getter', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140);
    expect(h.session.telemetry).toEqual([]);

    await connectAndStart(h);
    advance(h, 3000);
    expect(h.session.telemetry.length).toBeGreaterThan(0);
  });

  it('start() refuses to start (and pump() is a no-op) when the program has no stages', async () => {
    const h = makeHarness();
    // programAtom defaults to [] — no h.store.set(programAtom, ...) here.
    await connectAndStart(h);

    expect(h.createRunCalls).toHaveLength(0);
    expect(h.store.get(runningStateAtom).running).toBe(false);

    // Also guard the case where the program empties out mid-run (pump() must
    // not throw trying to read stages[stages.length - 1] off an empty array).
    h.store.set(programAtom, testProgram());
    await connectAndStart(h);
    expect(h.store.get(runningStateAtom).running).toBe(true);

    h.store.set(programAtom, []);
    expect(() => advance(h, 1000)).not.toThrow();
  });

  it('PID moves speed toward the target when heart rate is below target', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 100); // well below the 140 target -> PID should push speed up
    await connectAndStart(h);

    const speedAfterStart = h.store.get(runningStateAtom);
    const speedBefore = speedAfterStart.running ? speedAfterStart.treadmillOptions.speed : 0;

    advance(h, 5000); // several 1Hz PID ticks

    const after = h.store.get(runningStateAtom);
    expect(after.running).toBe(true);
    if (after.running) {
      expect(after.treadmillOptions.speed).toBeGreaterThan(speedBefore);
    }
  });

  it('transitions between stages as runningTime crosses stage boundaries', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140); // stay near target — minimize PID movement, focus on stage tracking
    await connectAndStart(h);

    // Still inside the warmup stage. calculateStages pulls the sprint's `from`
    // back by 10s AND the preceding stage's `to` back by the same 10s (a
    // "steal", not a truncation — see stagesCalculator.ts) so warmup actually
    // spans [0, 10) here, not [0, 20).
    advance(h, 5000);
    let state = h.store.get(runningStateAtom);
    expect(state.running && state.runningTime.totalSeconds).toBeLessThan(10);

    // Cross into the sprint, which now starts at 10s.
    advance(h, 10_000);
    state = h.store.get(runningStateAtom);
    expect(state.running).toBe(true);
  });

  it('cooldown=true switches to a fixed 4km/h/0%% speed at the end of the program instead of stopping', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(programCooldownAtom, true);
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);

    // Total span is unchanged by the sprint steal (only the interior boundary
    // moves): 20 + 15 + 10 + 15 = 60s.
    advance(h, 61_000);

    const state = h.store.get(runningStateAtom);
    expect(state.running).toBe(true);
    if (state.running) {
      expect(state.treadmillOptions.speed).toBe(4);
      expect(state.treadmillOptions.incline).toBe(0);
      expect(state.treadmillOptions.isCustomSpeedUsed).toBe(true);
    }
  });

  it('cooldown=false stops the run at the end of the program', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(programCooldownAtom, false);
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);

    advance(h, 61_000);
    // advance() is synchronous; let the stop() it triggered finish its awaits.
    await vi.waitFor(() => expect(h.store.get(runningStateAtom).running).toBe(false));
  });

  it('stop() dedupes concurrent callers into a single treadmill.stop()/flush', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    await connectAndStart(h);

    const stopSpy = vi.spyOn(h.treadmill, 'stop');
    const patchCallsBefore = h.patchRunCalls.length;

    // Simulates the pump-loop-triggered stop() racing a user pressing the Stop
    // button around the same time — both should resolve, but only do the work once.
    await Promise.all([h.session.stop(), h.session.stop()]);

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(h.patchRunCalls.length).toBe(patchCallsBefore + 1);
    expect(h.store.get(runningStateAtom).running).toBe(false);
  });

  it('surfaces a failed telemetry flush via the logger instead of swallowing it', async () => {
    const h = makeHarness(30_000, { failPatchRun: true });
    h.store.set(programAtom, testProgram());
    await connectAndStart(h);

    await h.session.stop();

    expect(h.loggerMessages.some((m) => m.includes('telemetry flush failed'))).toBe(true);
  });

  it('pause() then resume() shifts runningStartedDate forward by the pause duration', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);

    advance(h, 5000);
    const beforePause = h.store.get(runningStateAtom);
    const startedDateBefore = beforePause.running ? beforePause.runningStartedDate.getTime() : 0;

    await h.session.pause();
    const paused = h.store.get(runningStateAtom);
    expect(paused.running && paused.paused).toBe(true);

    // Time passes while paused — running clock must not advance.
    h.nowRef.current += 10_000;
    h.session.pump();
    const stillPaused = h.store.get(runningStateAtom);
    expect(stillPaused.running && stillPaused.runningTime.totalSeconds).toBe(
      beforePause.running ? beforePause.runningTime.totalSeconds : -1
    );

    await h.session.resume();
    const resumed = h.store.get(runningStateAtom);
    expect(resumed.running).toBe(true);
    if (resumed.running) {
      // Shifted forward by ~10s (the pause duration) so elapsed running time is unaffected.
      expect(resumed.runningStartedDate.getTime() - startedDateBefore).toBeGreaterThanOrEqual(9_000);
      expect(resumed.treadmillOptions.isManualSpeedActive).toBe(false);
    }
  });

  it('latches isManualSpeedActive when the belt moves away from the commanded speed, and resetManualSpeed() clears it', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);

    expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);

    // Simulate the user pressing the console's own speed buttons, away from
    // whatever RunSession last commanded.
    const commanded = h.store.get(runningStateAtom);
    const commandedSpeed = commanded.running ? commanded.treadmillOptions.speed : 1;
    h.transport.manualSpeed(commandedSpeed + 3);

    // Let a STATUS poll observe the new (diverging) speed.
    advance(h, 1000);

    expect(h.store.get(isManualSpeedActiveAtom)).toBe(true);

    h.session.resetManualSpeed();
    expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);
  });

  it('with the adaptive controller, resetting a manual override resumes from the belt speed', async () => {
    const h = makeHarness();
    h.store.set(speedControllerAtom, 'adaptive');
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 100); // far below target — the controller would keep pushing up
    await connectAndStart(h);

    const commanded = h.store.get(runningStateAtom);
    const commandedSpeed = commanded.running ? commanded.treadmillOptions.speed : 1;
    h.transport.manualSpeed(commandedSpeed + 3);
    advance(h, 1000);
    expect(h.store.get(isManualSpeedActiveAtom)).toBe(true);

    advance(h, 4000); // still inside the warmup stage
    const beltSpeed = h.store.get(actualTreadmillSpeedAtom);
    h.session.resetManualSpeed();

    const state = h.store.get(runningStateAtom);
    expect(state.running).toBe(true);
    if (state.running) {
      expect(Math.abs(state.treadmillOptions.speed - beltSpeed)).toBeLessThanOrEqual(0.5);
    }
  });

  it('sends the treadmill a speed only when it changes', async () => {
    const h = makeHarness();
    h.store.set(programAtom, tempoProgram());
    await connectAndStart(h);
    advance(h, 2000);

    const send = vi.spyOn(h.treadmill, 'sendIncAndSpeed');
    advance(h, 10_000);
    expect(send).not.toHaveBeenCalled();
  });

  it('notices a single 0.1 km/h press on the treadmill within a couple of seconds', async () => {
    const h = makeHarness();
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);
    advance(h, 5000);

    h.transport.manualSpeed(h.store.get(actualTreadmillSpeedAtom) + 0.1);
    advance(h, 2000);
    expect(h.store.get(isManualSpeedActiveAtom)).toBe(true);
  });

  it('never mistakes the belt ramping through an interval program for a manual change', async () => {
    const h = makeHarness();
    // A belt that ramps 0.1 km/h per frame, so it lags well behind every target change.
    (h.transport as unknown as { rampRate: number }).rampRate = 0.1;
    h.store.set(speedControllerAtom, 'adaptive');
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 120);
    await connectAndStart(h);

    // Heart rate swinging around the targets keeps the controller changing direction.
    for (let s = 0; s < 60; s++) {
      h.store.set(heartRateAtom, 150 + Math.round(25 * Math.sin(s / 3)));
      advance(h, 1000);
      expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);
    }
  });

  it('sends a command again when the belt never picks it up', async () => {
    const h = makeHarness();
    h.store.set(programAtom, tempoProgram());
    // The treadmill drops the first command: the belt stays at its starting speed.
    const send = vi.spyOn(h.treadmill, 'sendIncAndSpeed').mockImplementation(() => {});
    await connectAndStart(h);
    const [incline, speed] = send.mock.calls[send.mock.calls.length - 1];
    send.mockRestore();

    const resend = vi.spyOn(h.treadmill, 'sendIncAndSpeed');
    advance(h, 6000);
    expect(resend).toHaveBeenCalledWith(incline, speed);
    expect(h.store.get(actualTreadmillSpeedAtom)).toBe(speed);
    expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);
  });

  it('flushes telemetry periodically and on stop, and does not duplicate an unchanged point', async () => {
    const h = makeHarness(2000); // short flush interval for the test
    h.store.set(programAtom, testProgram());
    h.store.set(heartRateAtom, 140);
    await connectAndStart(h);

    advance(h, 5000);
    expect(h.patchRunCalls.length).toBeGreaterThan(0);
    const telemetryLengths = h.patchRunCalls.map((c) => c.payload.telemetry.length);
    // Full-replace semantics: each flush resends the whole (monotonically growing) buffer.
    for (let i = 1; i < telemetryLengths.length; i++) {
      expect(telemetryLengths[i]).toBeGreaterThanOrEqual(telemetryLengths[i - 1]);
    }

    await h.session.stop();
    const last = h.patchRunCalls[h.patchRunCalls.length - 1];
    expect(last?.payload.finishedAt).toBeDefined();
    expect(h.store.get(runningStateAtom).running).toBe(false);
  });

  /** What a console waking from power saving may answer STATUS with: neither stopped nor running. */
  const WAKING_STATUS = encodeFrame([2, 81, 2, 3]);
  /** A running-shaped status frame whose belt stands (0 km/h). */
  const STANDING_RUNNING_STATUS = (() => {
    const frame = new Uint8Array(17);
    frame[0] = 2;
    frame[1] = 81;
    frame[16] = 3;
    return frame;
  })();

  describe('the treadmill console', () => {
    function runState(h: Harness) {
      const state = h.store.get(runningStateAtom);
      if (!state.running) throw new Error('the run ended');
      return state;
    }

    it('STOP pauses the run instead of ending it', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);
      const stopSpy = vi.spyOn(h.treadmill, 'stop');
      const timeBefore = runState(h).runningTime.totalSeconds;

      h.transport.pressStop();
      advance(h, 1000);
      expect(runState(h).paused).toBe(true);
      expect(h.patchRunCalls.some((c) => c.payload.finishedAt)).toBe(false);
      expect(stopSpy).not.toHaveBeenCalled();

      // The clock stands still however long the pause lasts.
      advance(h, 60_000);
      expect(runState(h).paused).toBe(true);
      expect(runState(h).runningTime.totalSeconds).toBeLessThanOrEqual(timeBefore + 1);
    });

    it('START after a STOP resumes the run and brings the belt back to the target speed', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);
      const startSpy = vi.spyOn(h.treadmill, 'start');

      h.transport.pressStop();
      advance(h, 1000);
      const paused = runState(h);
      const timeAtPause = paused.runningTime.totalSeconds;

      advance(h, 30_000);
      h.transport.pressStart();
      advance(h, 3000);

      const resumed = runState(h);
      expect(resumed.paused).toBe(false);
      expect(startSpy).not.toHaveBeenCalled(); // the treadmill is already starting
      // Shifted by the pause, so the clock carries on from where it stopped.
      expect(
        resumed.runningStartedDate.getTime() - paused.runningStartedDate.getTime()
      ).toBeGreaterThanOrEqual(30_000);
      expect(resumed.runningTime.totalSeconds).toBeLessThanOrEqual(timeAtPause + 4);
      expect(resumed.runningTime.totalSeconds).toBeGreaterThanOrEqual(timeAtPause + 2);
      // The console started the belt slowly; the app takes it back to the program's pace (6:00/km).
      expect(h.store.get(actualTreadmillSpeedAtom)).toBe(10);
      expect(resumed.treadmillOptions.isManualSpeedActive).toBe(false);
    });

    it('a waking console or a standing belt after a STOP does not resume the run', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);
      h.transport.pressStop();
      advance(h, 1000);
      const timeAtPause = runState(h).runningTime.totalSeconds;

      advance(h, 60_000);
      h.transport.reportStatus(WAKING_STATUS);
      advance(h, 3000);
      h.transport.reportStatus(STANDING_RUNNING_STATUS);
      advance(h, 3000);
      expect(runState(h).paused).toBe(true);
      expect(runState(h).runningTime.totalSeconds).toBe(timeAtPause);

      // A real START still does.
      h.transport.reportStatus(undefined);
      h.transport.pressStart();
      advance(h, 3000);
      expect(runState(h).paused).toBe(false);
    });

    it('a Pause in the app is not undone by the belt still reporting Running while it slows down', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);

      // The STOP frame gets lost for a moment: the belt keeps reporting Running.
      const write = h.transport.write.bind(h.transport);
      const writeSpy = vi.spyOn(h.transport, 'write').mockImplementation(async () => {});
      await h.session.pause();
      advance(h, 1000);
      expect(runState(h).paused).toBe(true);
      writeSpy.mockImplementation(write);

      await h.treadmill.stop();
      advance(h, 5000);
      expect(runState(h).paused).toBe(true);
    });

    it('START resumes a run paused from the app too', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);

      await h.session.pause();
      advance(h, 5000);
      expect(runState(h).paused).toBe(true);

      h.transport.pressStart();
      advance(h, 1000);
      expect(runState(h).paused).toBe(false);
    });

    it('Resume in the app still works after a STOP on the console', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);

      h.transport.pressStop();
      advance(h, 5000);
      await h.session.resume();
      advance(h, 3000);

      expect(runState(h).paused).toBe(false);
      expect(h.treadmill.isRunning()).toBe(true);
    });

    /**
     * An adaptive run holding its target at a steady speed, on a belt that slows down after a STOP
     * (still reporting Running) instead of stopping at once.
     */
    async function steadyAdaptiveRun(): Promise<Harness> {
      const h = makeHarness(30_000, {
        speedHint: () => 13,
        treadmill: { rampRate: 0.5, decelerateOnStop: true },
      });
      h.store.set(speedControllerAtom, 'adaptive');
      h.store.set(programAtom, [{ times: 1, stages: [simpleStage(143, 600)] }]);
      h.store.set(heartRateAtom, 143);
      await connectAndStart(h);
      advance(h, 60_000);
      return h;
    }

    function commandedSpeed(h: Harness): number {
      return runState(h).treadmillOptions.speed;
    }

    it('START after a STOP on the console goes straight back to the speed before the stop', async () => {
      const h = await steadyAdaptiveRun();
      const before = h.store.get(actualTreadmillSpeedAtom);
      expect(before).toBeGreaterThan(10);

      h.transport.pressStop();
      advance(h, 15_000); // the belt slows down, then stops
      expect(runState(h).paused).toBe(true);

      h.store.set(heartRateAtom, 120); // heart rate dropped during the pause
      h.transport.pressStart();
      advance(h, 1000);
      expect(runState(h).paused).toBe(false);
      expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);
      expect(Math.abs(commandedSpeed(h) - before)).toBeLessThanOrEqual(0.3);

      advance(h, 20_000); // the belt ramps up at its own pace
      expect(Math.abs(h.store.get(actualTreadmillSpeedAtom) - before)).toBeLessThanOrEqual(0.3);
      expect(h.store.get(isManualSpeedActiveAtom)).toBe(false);
    });

    it('a Pause in the app sends no speed while the belt slows down, and Resume goes back to it', async () => {
      const h = await steadyAdaptiveRun();
      const before = h.store.get(actualTreadmillSpeedAtom);

      const send = vi.spyOn(h.treadmill, 'sendIncAndSpeed');
      await h.session.pause();
      advance(h, 15_000);
      expect(send).not.toHaveBeenCalled();

      h.store.set(heartRateAtom, 120);
      await h.session.resume();
      advance(h, 20_000);
      expect(Math.abs(commandedSpeed(h) - before)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(h.store.get(actualTreadmillSpeedAtom) - before)).toBeLessThanOrEqual(0.3);
    });

    it('only Stop in the app ends the run', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);

      h.transport.pressStop();
      advance(h, 5000);
      expect(runState(h).paused).toBe(true);

      await h.session.stop();
      advance(h, 1000);
      expect(h.store.get(runningStateAtom).running).toBe(false);
      expect(h.patchRunCalls[h.patchRunCalls.length - 1]?.payload.finishedAt).toBeDefined();
    });

    describe('the treadmill switched off during a pause', () => {
      /** Pause on the console, then the power goes: the link drops and the belt stays stopped. */
      async function switchOffDuringPause(h: Harness): Promise<number> {
        h.store.set(programAtom, tempoProgram());
        await connectAndStart(h);
        advance(h, 5000);
        h.transport.pressStop();
        advance(h, 1000);
        const timeAtPause = runState(h).runningTime.totalSeconds;
        h.transport.dropLink();
        advance(h, 60_000);
        return timeAtPause;
      }

      async function switchOn(h: Harness): Promise<void> {
        await h.transport.connect();
        await h.treadmill.attach();
        advance(h, 2000);
      }

      it('keeps the run paused where it was instead of ending it', async () => {
        const h = makeHarness();
        const timeAtPause = await switchOffDuringPause(h);

        expect(runState(h).paused).toBe(true);
        expect(runState(h).runningTime.totalSeconds).toBe(timeAtPause);
        expect(h.patchRunCalls.some((c) => c.payload.finishedAt)).toBe(false);
      });

      it('Resume in the app carries on from there once the treadmill is back', async () => {
        const h = makeHarness();
        const timeAtPause = await switchOffDuringPause(h);

        await h.session.resume(); // still off: nothing to resume yet
        expect(runState(h).paused).toBe(true);

        await switchOn(h);
        expect(runState(h).paused).toBe(true);
        await h.session.resume();
        advance(h, 3000);

        const resumed = runState(h);
        expect(resumed.paused).toBe(false);
        expect(resumed.runningTime.totalSeconds).toBeGreaterThanOrEqual(timeAtPause + 2);
        expect(resumed.runningTime.totalSeconds).toBeLessThanOrEqual(timeAtPause + 4);
        expect(h.store.get(actualTreadmillSpeedAtom)).toBe(10);
        expect(h.createRunCalls).toHaveLength(1);
      });

      it('stays paused whatever the treadmill reports once it is back, until Resume in the app', async () => {
        const h = makeHarness();
        const timeAtPause = await switchOffDuringPause(h);

        // Waking from power saving: a "Starting"-length status, then a running frame at 0 km/h.
        h.transport.reportStatus(WAKING_STATUS);
        await switchOn(h);
        h.transport.reportStatus(STANDING_RUNNING_STATUS);
        advance(h, 3000);
        // Even START on the console: after a lost connection only the app resumes.
        h.transport.reportStatus(undefined);
        h.transport.pressStart();
        advance(h, 3000);
        expect(runState(h).paused).toBe(true);
        expect(runState(h).runningTime.totalSeconds).toBe(timeAtPause);

        await h.session.resume();
        advance(h, 3000);
        expect(runState(h).paused).toBe(false);
        expect(runState(h).runningTime.totalSeconds).toBeGreaterThanOrEqual(timeAtPause + 2);
      });

      it('Stop in the app still ends it, without the treadmill', async () => {
        const h = makeHarness();
        await switchOffDuringPause(h);
        const stopSpy = vi.spyOn(h.treadmill, 'stop');

        await h.session.stop();
        expect(h.store.get(runningStateAtom).running).toBe(false);
        expect(stopSpy).not.toHaveBeenCalled();
        expect(h.patchRunCalls[h.patchRunCalls.length - 1]?.payload.finishedAt).toBeDefined();
      });
    });

    it('losing the connection mid-run pauses it too', async () => {
      const h = makeHarness();
      h.store.set(programAtom, tempoProgram());
      await connectAndStart(h);
      advance(h, 5000);

      h.transport.dropLink();
      expect(runState(h).paused).toBe(true);
      expect(h.patchRunCalls.some((c) => c.payload.finishedAt)).toBe(false);
    });
  });
});
