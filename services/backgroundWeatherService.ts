import BackgroundFetch from 'react-native-background-fetch';
import { Platform, AppState } from 'react-native';
import { getWeatherSchedulerStatus } from '../modules/weather-scheduler';
import { weatherService } from './weatherService';
import { caiyunService } from './caiyunService';
import { locationService } from './locationService';
import { notificationService } from './notificationService';
import {
  type BackgroundCheck,
  recordBackgroundCheck,
  saveCurrentWeather,
  saveForecast,
  saveWeatherAlerts,
  saveWeatherAirQuality,
  saveLastUpdated,
  loadRefreshRate,
  loadLastUpdated,
  loadLocation,
  loadApiKeys,
  acquireFetchLock,
  releaseFetchLock,
} from '../utils/weatherStorage';
import { setApiKeys } from './apiKeyManager';
import {
  continueManualSummary,
  restoreMissingSummaryJob,
  SUMMARY_TASK_ID,
} from './weatherSummaryService';

const jobs = new Map<string, AbortController>();

export function timeoutWeatherTask(taskId: string) {
  console.warn('BackgroundFetch timed out:', taskId);
  const job = jobs.get(taskId);
  jobs.delete(taskId);
  job?.abort();
  if (taskId !== SUMMARY_TASK_ID) void recordBackgroundCheck('timeout');
  BackgroundFetch.finish(taskId);
}

export async function weatherTask(taskId: string) {
  if (jobs.has(taskId)) return;
  const job = new AbortController();
  jobs.set(taskId, job);
  try {
    if (taskId === SUMMARY_TASK_ID) {
      await continueManualSummary(job);
      return;
    }
    await recordBackgroundCheck('started');
    if (job.signal.aborted) return;
    const result = await refreshBackgroundWeather(job.signal);
    if (result && !job.signal.aborted) await recordBackgroundCheck(result);
    if (!job.signal.aborted) await restoreMissingSummaryJob();
  } catch (error) {
    if (!job.signal.aborted) {
      if (taskId !== SUMMARY_TASK_ID) await recordBackgroundCheck('failed');
      console.warn(
        'BackgroundFetch failed',
        taskId,
        error instanceof Error ? error.name : 'Unknown error',
      );
    }
  } finally {
    // The OS timeout handler may already have finished this job.
    if (jobs.get(taskId) === job) {
      jobs.delete(taskId);
      BackgroundFetch.finish(taskId);
    }
  }
}

async function refreshBackgroundWeather(
  signal: AbortSignal,
): Promise<BackgroundCheck['result'] | undefined> {
  if (Platform.OS !== 'web' && AppState.currentState === 'active') {
    return 'foreground';
  }

  const acquired = await acquireFetchLock('background');
  if (!acquired) return 'busy';

  try {
    const refreshRate = (await loadRefreshRate()) || 15;
    const lastUpdated = (await loadLastUpdated()) || 0;
    const now = Date.now();
    if (now - lastUpdated < refreshRate * 60 * 1000 * 0.9) {
      return 'fresh';
    }

    const storedKeys = await loadApiKeys();
    if (signal.aborted) return;
    if (!storedKeys?.openWeatherMap) return 'no-key';
    setApiKeys(storedKeys);

    const coords =
      (await loadLocation()) ??
      (await locationService.getCurrentLocation().catch(() => null));
    if (!coords) return 'no-location';
    if (signal.aborted) return;

    // Use the new One Call API to get both current weather and forecast in a single call
    const { currentWeather: weatherData, forecast: forecastData } =
      await weatherService.getWeatherData(coords, 'auto', signal);

    if (signal.aborted) return;
    // Save data to storage (this will be picked up by UI when app opens)
    await Promise.all([
      saveCurrentWeather(weatherData),
      saveForecast(forecastData),
      saveLastUpdated(now),
    ]);

    console.log('BackgroundFetch: Weather data updated successfully');

    // Fetch weather alerts and data from Caiyun
    try {
      const caiyunResponse = await caiyunService.getWeatherData(
        coords,
        'auto',
        signal,
      );

      if (signal.aborted) return;
      // Merge Caiyun Current Weather
      console.log('BackgroundFetch: Merging Caiyun current weather data');
      const mergedWeather = caiyunService.mergeCaiyunCurrentWeather(
        weatherData,
        caiyunResponse,
      );
      Object.assign(weatherData, mergedWeather);
      await saveCurrentWeather(weatherData);

      // Merge Caiyun Hourly Forecast (Next 4 hours)
      if (forecastData.hourly.length > 0) {
        console.log('BackgroundFetch: Merging Caiyun hourly forecast data');
        const mergedForecastHourly = caiyunService.mergeCaiyunHourlyForecast(
          forecastData.hourly,
          caiyunResponse,
        );
        forecastData.hourly = mergedForecastHourly;
        await saveForecast(forecastData);
      }
      if (
        caiyunResponse.result?.alert?.content &&
        caiyunResponse.result.alert.content.length > 0
      ) {
        const alerts = caiyunResponse.result.alert.content;
        await saveWeatherAlerts(alerts);

        await notificationService.notifyNewWeatherAlerts(alerts);
      } else {
        await saveWeatherAlerts([]);
      }

      if (caiyunResponse.result?.realtime?.air_quality) {
        await saveWeatherAirQuality(caiyunResponse.result.realtime.air_quality);
      }

      console.log('BackgroundFetch: Weather alerts fetched successfully');
      return 'updated';
    } catch {
      return 'weather-only';
    }
  } finally {
    await releaseFetchLock();
  }
}

export async function initBackgroundFetch() {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    console.log(
      'BackgroundFetch is not supported on this platform, skipping init.',
    );
    return;
  }
  try {
    const status = await BackgroundFetch.configure(
      {
        // Keep regular weather checks independent of the one-off Gemini job.
        // A connectivity constraint can prevent Android from dispatching at all.
        requiredNetworkType: BackgroundFetch.NETWORK_TYPE_NONE,
        minimumFetchInterval: 15, // minutes
        stopOnTerminate: false,
        startOnBoot: true,
        enableHeadless: true,
      },
      weatherTask,
      timeoutWeatherTask,
    );

    if (status !== BackgroundFetch.STATUS_AVAILABLE) {
      await recordBackgroundCheck('registration-failed');
    }
  } catch {
    await recordBackgroundCheck('registration-failed');
    console.warn('Could not register background weather updates');
  }
}

export async function restoreMissingWeatherJob() {
  // Configuring an existing job resets Android's next run window.
  const status = await getWeatherSchedulerStatus();
  if (status?.scheduled === false) await initBackgroundFetch();
}
