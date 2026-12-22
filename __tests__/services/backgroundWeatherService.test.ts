import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import BackgroundFetch from 'react-native-background-fetch';
import {
  initBackgroundFetch,
  restoreMissingWeatherJob,
  timeoutWeatherTask,
  weatherTask,
} from '../../services/backgroundWeatherService';
import {
  getWeatherScheduler,
  getWeatherSchedulerStatus,
} from '../../modules/weather-scheduler';
import { geminiService, WeatherSummary } from '../../services/geminiService';
import { GeminiDnsError } from '../../services/geminiTransport';
import {
  requestManualSummary,
  onSummaryBackgrounded,
  continueManualSummary,
  SUMMARY_TASK_ID,
} from '../../services/weatherSummaryService';
import { weatherService } from '../../services/weatherService';
import { locationService } from '../../services/locationService';
import { caiyunService } from '../../services/caiyunService';
import * as storage from '../../utils/weatherStorage';
import type { CaiyunWeatherResponse } from '../../types/weather';
import { mockLocation, mockCurrentWeather, mockForecast } from '../mocks';

jest.mock('../../services/geminiService', () => ({
  MAX_SUMMARY_ATTEMPTS: 12,
  geminiService: { generateWeatherSummary: jest.fn() },
}));
jest.mock('../../modules/weather-scheduler', () => ({
  getWeatherScheduler: jest.fn(() => null),
  getWeatherSchedulerStatus: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../services/weatherService', () => ({
  weatherService: { getWeatherData: jest.fn() },
}));
jest.mock('../../services/locationService', () => ({
  locationService: { getCurrentLocation: jest.fn() },
}));
jest.mock('../../services/caiyunService', () => ({
  caiyunService: {
    getWeatherData: jest.fn(),
    mergeCaiyunCurrentWeather: jest.fn(() => ({ visibility: 4500 })),
    mergeCaiyunHourlyForecast: jest.fn((hourly) => hourly),
  },
}));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notification'),
  AndroidNotificationPriority: { HIGH: 'high' },
}));

const input = {
  currentWeather: mockCurrentWeather,
  forecast: mockForecast,
  alerts: [],
  airQuality: null,
  cityName: 'Test City',
};
const summary: WeatherSummary = {
  todayOverview: 'Test forecast',
  alertSummary: null,
  futureWarnings: null,
  recommendations: [],
  mood: 'neutral',
};
const keys = { openWeatherMap: 'weather', caiyun: 'alerts', gemini: 'dummy' };
const generate = jest.mocked(geminiService.generateWeatherSummary);
const initialState = AppState.currentState;
const platform = Platform.OS;

beforeEach(async () => {
  jest.clearAllMocks();
  Platform.OS = 'android';
  AppState.currentState = 'background';
  await AsyncStorage.clear();
  await storage.saveLocation(mockLocation);
  await storage.saveCityName(input.cityName);
  await storage.saveApiKeys(keys);
  jest.mocked(weatherService.getWeatherData).mockResolvedValue({
    currentWeather: { ...mockCurrentWeather },
    forecast: { ...mockForecast },
  });
  jest.mocked(caiyunService.getWeatherData).mockResolvedValue({
    result: {},
  } as CaiyunWeatherResponse);
  generate.mockImplementation(async (_input, _trigger, options) => {
    await options?.progress?.complete(summary);
    return summary;
  });
});

afterEach(() => {
  AppState.currentState = initialState;
  Platform.OS = platform;
  jest.restoreAllMocks();
});

it('registers periodic checks independently of network eligibility and finishes fresh-weather skips once', async () => {
  await initBackgroundFetch();
  expect(BackgroundFetch.configure).toHaveBeenCalledWith(
    expect.objectContaining({
      requiredNetworkType: BackgroundFetch.NETWORK_TYPE_NONE,
      minimumFetchInterval: 15,
      stopOnTerminate: false,
      startOnBoot: true,
      enableHeadless: true,
    }),
    weatherTask,
    timeoutWeatherTask,
  );
  await storage.saveLastUpdated(Date.now());
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'fresh',
  });
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(1);
  expect(await storage.loadFetchLock()).toBeNull();
  expect(weatherService.getWeatherData).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it('records a registration failure without blocking startup or adding API requests', async () => {
  jest
    .mocked(BackgroundFetch.configure)
    .mockRejectedValueOnce(new Error('Unavailable'));
  await initBackgroundFetch();
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'registration-failed',
  });
  expect(await storage.loadApiLogs()).toBeNull();
});

it('restores only a missing Android job so resuming does not reset a pending check', async () => {
  const status = {
    scheduled: true,
    restricted: false,
    dataRestricted: false,
    notificationsEnabled: true,
  };
  const readStatus = jest.mocked(getWeatherSchedulerStatus);
  readStatus
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...status, scheduled: false });
  await restoreMissingWeatherJob();
  await restoreMissingWeatherJob();
  expect(BackgroundFetch.configure).not.toHaveBeenCalled();
  await restoreMissingWeatherJob();
  expect(BackgroundFetch.configure).toHaveBeenCalledTimes(1);
  expect(weatherService.getWeatherData).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it('distinguishes background skips even when no request reached a provider', async () => {
  AppState.currentState = 'active';
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'foreground',
  });
  AppState.currentState = 'background';
  await storage.acquireFetchLock('foreground');
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({ result: 'busy' });
  expect(await storage.loadFetchLock()).toMatchObject({
    clientId: 'foreground',
  });
  await storage.releaseFetchLock();

  await storage.saveApiKeys({ ...keys, openWeatherMap: '' });
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'no-key',
  });
  await storage.saveApiKeys(keys);
  await storage.saveLocation(null);
  jest
    .mocked(locationService.getCurrentLocation)
    .mockRejectedValueOnce(new Error('No permission'));
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'no-location',
  });
  expect(await storage.loadFetchLock()).toBeNull();
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(4);
  expect(weatherService.getWeatherData).not.toHaveBeenCalled();
  expect(await storage.loadApiLogs()).toBeNull();
  await storage.clearApiLogs();
  expect(await storage.loadBackgroundCheck()).toBeNull();
});

it('can run again after a failed weather check and reports a partial update', async () => {
  jest
    .mocked(weatherService.getWeatherData)
    .mockRejectedValueOnce(new Error('offline'));
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'failed',
  });
  expect(await storage.loadFetchLock()).toBeNull();
  jest
    .mocked(caiyunService.getWeatherData)
    .mockRejectedValueOnce(new Error('offline'));
  await weatherTask('periodic');
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'weather-only',
  });
  expect(await storage.loadCurrentWeather()).toMatchObject(mockCurrentWeather);
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(2);
  expect(generate).not.toHaveBeenCalled();
});

it('preserves the timeout diagnostic when a weather response arrives late', async () => {
  let complete!: () => void;
  let started!: () => void;
  const fetching = new Promise<void>((resolve) => {
    started = resolve;
  });
  jest.mocked(weatherService.getWeatherData).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = () =>
          resolve({
            currentWeather: mockCurrentWeather,
            forecast: mockForecast,
          });
        started();
      }),
  );
  const job = weatherTask('periodic');
  await fetching;
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'started',
  });
  timeoutWeatherTask('periodic');
  complete();
  await job;
  expect(await storage.loadBackgroundCheck()).toMatchObject({
    result: 'timeout',
  });
  expect(await storage.loadCurrentWeather()).toBeNull();
  expect(await storage.loadFetchLock()).toBeNull();
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(1);
});

it.each(['missing', 'stale'])(
  'refreshes weather and air quality without requesting a %s summary',
  async (state) => {
    if (state === 'stale') await storage.saveWeatherSummary(summary, 1);
    const cached = await storage.loadWeatherSummary();
    const airQuality = { aqi: { usa: 45, chn: 50 } };
    jest.mocked(caiyunService.getWeatherData).mockResolvedValueOnce({
      result: { realtime: { air_quality: airQuality } },
    } as CaiyunWeatherResponse);
    await weatherTask('periodic');
    expect(await storage.loadCurrentWeather()).toMatchObject({
      visibility: 4500,
    });
    expect(await storage.loadWeatherAirQuality()).toEqual(airQuality);
    expect(await storage.loadBackgroundCheck()).toMatchObject({
      result: 'updated',
    });
    expect(await storage.loadWeatherSummary()).toEqual(cached);
    expect(generate).not.toHaveBeenCalled();
    expect(BackgroundFetch.scheduleTask).not.toHaveBeenCalled();
    expect(await storage.loadFetchLock()).toBeNull();
    expect(BackgroundFetch.finish).toHaveBeenCalledTimes(1);
  },
);

it('saves and notifies new alerts without calling Gemini', async () => {
  await storage.saveWeatherSummary(summary);
  const cached = await storage.loadWeatherSummary();
  const alert = { alertId: 'new', title: 'Rain' };
  jest.mocked(caiyunService.getWeatherData).mockResolvedValue({
    result: { alert: { content: [alert] } },
  } as CaiyunWeatherResponse);
  for (let i = 0; i < 2; i++) {
    await storage.saveLastUpdated(1);
    await weatherTask('periodic');
  }
  expect(await storage.loadWeatherAlerts()).toEqual([alert]);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(await storage.loadWeatherSummary()).toEqual(cached);
  expect(generate).not.toHaveBeenCalled();
  expect(BackgroundFetch.scheduleTask).not.toHaveBeenCalled();
});

it('only marks alerts as notified once Android accepts their notification', async () => {
  const alert = { alertId: 'retry', title: 'Storm' };
  jest.mocked(caiyunService.getWeatherData).mockResolvedValue({
    result: { alert: { content: [alert, alert] } },
  } as CaiyunWeatherResponse);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({
    granted: false,
  } as Notifications.NotificationPermissionsStatus);
  await weatherTask('periodic');
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(await storage.loadAlertTracker()).toBeNull();
  expect(await storage.loadWeatherAlerts()).toHaveLength(2);

  jest
    .mocked(Notifications.scheduleNotificationAsync)
    .mockRejectedValueOnce(new Error('Blocked'));
  await storage.saveLastUpdated(1);
  await weatherTask('periodic');
  expect(await storage.loadAlertTracker()).toBeNull();
  await storage.saveLastUpdated(1);
  await weatherTask('periodic');
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  expect((await storage.loadAlertTracker())?.recentAlertIds).toEqual(['retry']);
  expect(generate).not.toHaveBeenCalled();
});

it('repairs only a missing manual job on a periodic wake without generating a summary', async () => {
  const scheduleSummary = jest.fn().mockResolvedValue(true);
  const scheduler = {
    getStatus: jest.fn(),
    scheduleSummary,
    isSummaryJobActive: () => false,
  };
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  await storage.saveLastUpdated(now);
  await weatherTask('periodic');
  expect(getWeatherScheduler).not.toHaveBeenCalled();
  const pending = {
    input,
    nextAttempt: 2,
    waitUntil: now + 45_000,
    expiresAt: now + 2 * 60_000,
  };
  await storage.savePendingSummary(pending);
  jest.mocked(getWeatherScheduler).mockReturnValueOnce(scheduler);
  await weatherTask('periodic');
  expect(scheduleSummary).toHaveBeenCalledWith(45_000, true);
  expect(await storage.loadPendingSummary()).toEqual(pending);
  await storage.savePendingSummary({ ...pending, expiresAt: now - 1 });
  await weatherTask('periodic');
  expect(getWeatherScheduler).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
});

function holdGeneration() {
  return new Promise<(summary: WeatherSummary) => void>((started) => {
    generate.mockImplementationOnce(async (_input, _trigger, options) => {
      const result = await new Promise<WeatherSummary>((resolve) =>
        started(resolve),
      );
      await options?.progress?.complete(result);
      return result;
    });
  });
}

it('aborts a manual summary on an OS timeout without a second finish or a late write', async () => {
  const started = holdGeneration();
  const manual = requestManualSummary(input);
  const complete = await started;
  const job = weatherTask(SUMMARY_TASK_ID);
  timeoutWeatherTask(SUMMARY_TASK_ID);
  complete(summary);
  await Promise.all([manual, job]);
  expect(generate.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(1);
  expect(await storage.loadWeatherSummary()).toBeNull();
  expect(await storage.loadBackgroundCheck()).toBeNull();
});

it('joins an in-flight manual request without refreshing weather or sending another POST', async () => {
  AppState.currentState = 'active';
  const started = holdGeneration();
  const manual = requestManualSummary(input);
  const finish = await started;
  const duplicate = requestManualSummary(input);
  AppState.currentState = 'background';
  await onSummaryBackgrounded();
  await onSummaryBackgrounded();
  expect(BackgroundFetch.scheduleTask).toHaveBeenCalledTimes(1);
  expect(BackgroundFetch.scheduleTask).toHaveBeenCalledWith(
    expect.objectContaining({
      taskId: SUMMARY_TASK_ID,
      requiredNetworkType: BackgroundFetch.NETWORK_TYPE_ANY,
      periodic: false,
    }),
  );
  const job = weatherTask(SUMMARY_TASK_ID);
  expect(BackgroundFetch.finish).not.toHaveBeenCalled();
  finish(summary);
  await Promise.all([manual, duplicate, job]);
  await weatherTask(SUMMARY_TASK_ID);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(weatherService.getWeatherData).not.toHaveBeenCalled();
  expect(await storage.loadWeatherSummary()).toMatchObject(summary);
  expect(await storage.loadBackgroundCheck()).toBeNull();
  expect(BackgroundFetch.finish).toHaveBeenCalledTimes(2);
});

it('releases the Android job on resume without cancelling the long foreground request', async () => {
  const started = holdGeneration();
  const manual = requestManualSummary(input);
  const finish = await started;
  const job = new AbortController();
  const joined = continueManualSummary(job);
  AppState.currentState = 'active';
  await continueManualSummary();
  await joined;
  job.abort();
  expect(generate.mock.calls[0][2]?.signal?.aborted).toBe(false);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 9 * 60_000);
  finish(summary);
  await manual;
  expect(await storage.loadWeatherSummary()).toMatchObject(summary);
  expect(generate).toHaveBeenCalledTimes(1);
});

it.each(['job', 'resume'])(
  'recovers a DNS failure once, when the %s arrives first',
  async (first) => {
    generate.mockRejectedValueOnce(new GeminiDnsError());
    await requestManualSummary(input);
    expect(generate).toHaveBeenCalledTimes(1);
    if (first === 'job') await weatherTask(SUMMARY_TASK_ID);
    AppState.currentState = 'active';
    await continueManualSummary();
    await weatherTask(SUMMARY_TASK_ID);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][2]?.progress?.nextAttempt).toBe(0);
    expect(await storage.loadWeatherSummary()).toMatchObject(summary);
  },
);

it('does not replay a POST after an ambiguous connection failure', async () => {
  generate.mockRejectedValueOnce(new Error('Connection reset'));
  await expect(requestManualSummary(input)).rejects.toThrow('Connection reset');
  await weatherTask(SUMMARY_TASK_ID);
  AppState.currentState = 'active';
  await continueManualSummary();
  expect(generate).toHaveBeenCalledTimes(1);
});

it('discards a deferred DNS retry after 15 minutes', async () => {
  generate.mockRejectedValueOnce(new GeminiDnsError());
  await requestManualSummary(input);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
  AppState.currentState = 'active';
  await continueManualSummary();
  expect(generate).toHaveBeenCalledTimes(1);
});

it('does not let an older summary overwrite the new location', async () => {
  AppState.currentState = 'active';
  const started = holdGeneration();
  const original = requestManualSummary(input);
  const completeOld = await started;
  await requestManualSummary({
    ...input,
    cityName: 'New City',
    currentWeather: { ...mockCurrentWeather, coord: { lat: 1, lon: 2 } },
  });
  completeOld({ ...summary, todayOverview: 'Old location' });
  await original;
  expect(generate.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(await storage.loadWeatherSummary()).toMatchObject(summary);
});
