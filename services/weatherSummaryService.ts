import { AppState, Platform } from 'react-native';
import BackgroundFetch from 'react-native-background-fetch';
import { getWeatherScheduler } from '../modules/weather-scheduler';
import {
  loadApiKeys,
  loadPendingSummary,
  PendingSummary,
  savePendingSummary,
  saveWeatherSummary,
} from '../utils/weatherStorage';
import { setApiKeys } from './apiKeyManager';
import {
  geminiService,
  MAX_SUMMARY_ATTEMPTS,
  WeatherSummary,
  WeatherSummaryInput,
} from './geminiService';
import { GeminiDnsError } from './geminiTransport';

export const SUMMARY_TASK_ID = 'com.hahastudio.weathermonitornt.summary';
const SUMMARY_LIFETIME = 4 * 60 * 60_000;
const DNS_RETRY_WINDOW = 15 * 60_000;

type SummaryListener = (summary: WeatherSummary, generatedAt: number) => void;
const listeners = new Set<SummaryListener>();

export function onSummarySaved(listener: SummaryListener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

interface SummaryRequest {
  input?: WeatherSummaryInput;
  controller: AbortController;
  backgrounded: boolean;
  pending?: PendingSummary;
  releaseJob?: () => void;
}

// The Activity and the headless task use the same ReactHost. Install the
// owner synchronously, before either path can finish reading the checkpoint.
let active: { request: SummaryRequest; promise: Promise<void> } | undefined;

function sameWeather(a: WeatherSummaryInput, b: WeatherSummaryInput) {
  const previous = a.currentWeather;
  const current = b.currentWeather;
  return (
    previous.coord.lat === current.coord.lat &&
    previous.coord.lon === current.coord.lon &&
    previous.dt === current.dt &&
    a.cityName === b.cityName
  );
}

async function scheduleContinuation(delay = 0) {
  try {
    if (await getWeatherScheduler()?.scheduleSummary?.(delay, false)) return;
    // Compatibility for Android binaries built before the dedicated JobService.
    await BackgroundFetch.scheduleTask({
      taskId: SUMMARY_TASK_ID,
      delay: Math.max(1500, delay),
      periodic: false,
      stopOnTerminate: false,
      startOnBoot: true,
      enableHeadless: true,
      requiredNetworkType: BackgroundFetch.NETWORK_TYPE_ANY,
    });
  } catch {
    console.warn('Unable to schedule completion of the active weather summary');
  }
}

function expired(pending: PendingSummary, now: number) {
  return (
    pending.expiresAt <= now ||
    (pending.dnsRetryUntil && pending.dnsRetryUntil <= now) ||
    (pending.nextAttempt >= MAX_SUMMARY_ATTEMPTS && pending.waitUntil <= now)
  );
}

// A background weather check can repair a missing job after process death.
// It never creates a summary, resets its budget or replaces a scheduled job.
export async function restoreMissingSummaryJob() {
  if (Platform.OS !== 'android' || active || AppState.currentState === 'active')
    return;
  try {
    const pending = await loadPendingSummary();
    const now = Date.now();
    if (active || !pending || expired(pending, now)) return;
    await getWeatherScheduler()?.scheduleSummary?.(
      Math.max(0, pending.waitUntil - now),
      true,
    );
  } catch {
    console.warn('Could not check for an interrupted manual summary');
  }
}

export async function onSummaryBackgrounded() {
  const request = active?.request;
  if (Platform.OS !== 'android' || !request || request.backgrounded) return;
  request.backgrounded = true;
  await scheduleContinuation();
}

async function run(request: SummaryRequest) {
  const { signal } = request.controller;
  let pending: PendingSummary | null = null;
  if (Platform.OS === 'android') {
    pending = await loadPendingSummary();
    if (signal.aborted) return;
    const now = Date.now();
    if (pending && expired(pending, now)) {
      await savePendingSummary(null);
      if (signal.aborted) return;
      pending = null;
    }
    if (
      request.input &&
      (!pending || !sameWeather(pending.input, request.input))
    ) {
      pending = {
        input: request.input,
        nextAttempt: 0,
        waitUntil: 0,
        expiresAt: now + SUMMARY_LIFETIME,
      };
      await savePendingSummary(pending);
      if (signal.aborted) return;
    } else if (pending) {
      request.input = pending.input;
      // A dead process cannot reveal whether Gemini received the last POST.
      // Never replay it. Wait out its deadline before using the next slot.
      if (pending.waitUntil > now) {
        await scheduleContinuation(pending.waitUntil - now);
        return;
      }
      const keys = await loadApiKeys();
      if (signal.aborted) return;
      if (!keys?.gemini) {
        await savePendingSummary(null);
        return;
      }
      setApiKeys(keys);
    }
  }
  if (!request.input || signal.aborted) return;
  request.pending = pending ?? undefined;
  await generate(request, request.input);
}

async function generate(request: SummaryRequest, input: WeatherSummaryInput) {
  const { signal } = request.controller;
  const { pending } = request;
  const complete = async (summary: WeatherSummary) => {
    if (signal.aborted) return;
    const generatedAt = Date.now();
    await saveWeatherSummary(summary, generatedAt);
    if (pending) pending.waitUntil = 0;
    if (!signal.aborted) {
      for (const listener of listeners) listener(summary, generatedAt);
    }
  };
  let summary: WeatherSummary;
  try {
    summary = await geminiService.generateWeatherSummary(input, 'manual', {
      signal,
      progress: pending
        ? {
            nextAttempt: pending.nextAttempt,
            complete,
            checkpoint: async (nextAttempt, waitUntil) => {
              if (signal.aborted) return;
              pending.nextAttempt = nextAttempt;
              pending.waitUntil = waitUntil;
              // Zero means the one permitted DNS recovery has already started.
              if (pending.dnsRetryUntil) pending.dnsRetryUntil = 0;
              await savePendingSummary(pending);
            },
          }
        : undefined,
    });
  } catch (error) {
    // A stopped Android job keeps its reservation. A superseding manual
    // request owns the record now, so neither path may erase it here.
    if (signal.aborted) return;
    if (
      error instanceof GeminiDnsError &&
      pending &&
      request.backgrounded &&
      pending.dnsRetryUntil === undefined
    ) {
      // DNS failed before the POST could reach Gemini.
      if (pending.waitUntil) pending.nextAttempt--;
      pending.waitUntil = 0;
      pending.dnsRetryUntil = Date.now() + DNS_RETRY_WINDOW;
      await savePendingSummary(pending);
      if (signal.aborted) return;
      if (AppState.currentState === 'active') return generate(request, input);
      if (request.releaseJob) await scheduleContinuation(1500);
      return;
    }
    if (pending) await savePendingSummary(null);
    throw error;
  }
  if (!pending) await complete(summary);
}

function start(input?: WeatherSummaryInput, backgrounded = false) {
  const request: SummaryRequest = {
    input,
    controller: new AbortController(),
    backgrounded,
  };
  const promise = run(request).finally(() => {
    if (active?.request === request) active = undefined;
  });
  active = { request, promise };
  return active;
}

export function requestManualSummary(input: WeatherSummaryInput) {
  if (active) {
    const previous = active.request.input;
    if (previous && sameWeather(previous, input)) return active.promise;
    active.request.controller.abort();
  }
  const { promise } = start(input);
  if (AppState.currentState === 'background') void onSummaryBackgrounded();
  return promise;
}

// A wake-up can only continue a saved manual request. Cold launches, the
// scheduler and foreground transitions all share the same in-flight promise.
export async function continueManualSummary(job?: AbortController) {
  if (Platform.OS !== 'android' || job?.signal.aborted) return;
  if (!job && active) {
    active.request.releaseJob?.();
    return;
  }
  const { request, promise } = active ?? start(undefined, !!job);
  if (!job) return promise;
  if (AppState.currentState === 'active') {
    // The visible Activity owns this request until it goes back to background.
    request.backgrounded = false;
    void promise.catch(() =>
      console.warn('Could not resume the weather summary'),
    );
    return;
  }

  const cancel = () => {
    if (request !== active?.request) return;
    request.controller.abort();
    const waitUntil = request.pending?.waitUntil;
    if (waitUntil && waitUntil > Date.now()) {
      // Replace Android's generic backoff with the remaining reservation
      // when JS is still alive. Process death uses onStopJob's redelivery.
      void scheduleContinuation(waitUntil - Date.now());
    }
  };
  const resumed = new Promise<void>((resolve) => {
    request.releaseJob = resolve;
  });
  job.signal.addEventListener('abort', cancel);
  try {
    await Promise.race([promise, resumed]);
  } finally {
    job.signal.removeEventListener('abort', cancel);
    request.releaseJob = undefined;
    request.backgrounded = false;
  }
}
