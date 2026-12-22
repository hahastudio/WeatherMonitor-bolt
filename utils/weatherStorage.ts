import { readAstronomySnapshot } from './astronomySnapshot';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CurrentWeather,
  ForecastResponse,
  CaiyunWeatherAlert,
  CaiyunAirQuality,
  LocationCoords,
  ApiKeys,
} from '../types/weather';
import type { AlertTracker } from '../services/alertTracker';
import type { ApiLogEntry } from '../services/apiLogger';
import type {
  WeatherSummary,
  WeatherSummaryInput,
} from '../services/geminiService';

const STORAGE_KEYS = {
  DARK_MODE: '@weather_app_dark_mode',
  FOLLOW_SYSTEM_THEME: '@weather_app_follow_system_theme',
  REFRESH_RATE: '@weather_app_refresh_rate',
  DISMISSED_ALERTS: '@weather_app_dismissed_alerts',
  LAST_UPDATED: '@weather_app_last_updated',
  CURRENT_WEATHER: '@weather_app_current_weather',
  FORECAST: '@weather_app_forecast',
  WEATHER_ALERTS: '@weather_app_weather_alerts',
  WEATHER_AIR_QUALITY: '@weather_app_weather_air_quality',
  WEATHER_SUMMARY: '@weather_app_weather_summary',
  PENDING_SUMMARY: '@weather_app_pending_summary_v1',
  LOCATION: '@weather_app_location',
  CITY_NAME: '@weather_app_city_name',
  API_KEYS: '@weather_app_api_keys',
  FETCH_LOCK: '@weather_app_fetch_lock',
  BACKGROUND_CHECK: '@weather_app_background_check',
};

// API Keys storage
export async function saveApiKeys(apiKeys: ApiKeys) {
  await AsyncStorage.setItem(STORAGE_KEYS.API_KEYS, JSON.stringify(apiKeys));
}

export async function loadApiKeys(): Promise<ApiKeys | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.API_KEYS);
  return data ? JSON.parse(data) : null;
}

// Weather data storage
export async function saveCurrentWeather(weather: CurrentWeather | null) {
  if (weather) {
    await AsyncStorage.setItem(
      STORAGE_KEYS.CURRENT_WEATHER,
      JSON.stringify(weather),
    );
  } else {
    await AsyncStorage.removeItem(STORAGE_KEYS.CURRENT_WEATHER);
  }
}

export async function saveForecast(forecast: ForecastResponse | null) {
  if (forecast) {
    await AsyncStorage.setItem(STORAGE_KEYS.FORECAST, JSON.stringify(forecast));
  } else {
    await AsyncStorage.removeItem(STORAGE_KEYS.FORECAST);
  }
}

export async function saveWeatherAlerts(alerts: CaiyunWeatherAlert[]) {
  await AsyncStorage.setItem(
    STORAGE_KEYS.WEATHER_ALERTS,
    JSON.stringify(alerts),
  );
}

export async function saveWeatherAirQuality(
  airQuality: CaiyunAirQuality | null,
) {
  await AsyncStorage.setItem(
    STORAGE_KEYS.WEATHER_AIR_QUALITY,
    JSON.stringify(airQuality),
  );
}

export interface PendingSummary {
  input: WeatherSummaryInput;
  nextAttempt: number;
  waitUntil: number;
  expiresAt: number;
  dnsRetryUntil?: number;
}

export async function savePendingSummary(pending: PendingSummary | null) {
  if (!pending) return AsyncStorage.removeItem(STORAGE_KEYS.PENDING_SUMMARY);
  await AsyncStorage.setItem(
    STORAGE_KEYS.PENDING_SUMMARY,
    JSON.stringify(pending),
  );
}

export async function loadPendingSummary(): Promise<PendingSummary | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.PENDING_SUMMARY);
  if (!data) return null;
  try {
    const pending = JSON.parse(data);
    if (
      pending?.input?.currentWeather?.coord &&
      pending.input.forecast &&
      Number.isInteger(pending.nextAttempt) &&
      pending.nextAttempt >= 0 &&
      Number.isFinite(pending.waitUntil) &&
      Number.isFinite(pending.expiresAt)
    )
      return pending;
  } catch {
    console.warn('Ignoring invalid weather summary progress');
  }
  return null;
}

export async function saveWeatherSummary(
  summary: WeatherSummary | null,
  generatedAt = Date.now(),
) {
  if (summary) {
    const summaryWithTimestamp = {
      ...summary,
      generatedAt,
    };
    // Android AsyncStorage commits multiSet in one SQLite transaction. A crash
    // cannot leave a saved result with an outstanding retry for that result.
    await AsyncStorage.multiSet([
      [STORAGE_KEYS.WEATHER_SUMMARY, JSON.stringify(summaryWithTimestamp)],
      [STORAGE_KEYS.PENDING_SUMMARY, 'null'],
    ]);
  } else {
    await AsyncStorage.removeItem(STORAGE_KEYS.WEATHER_SUMMARY);
  }
}

export async function saveLocation(location: LocationCoords | null) {
  if (location) {
    await AsyncStorage.setItem(STORAGE_KEYS.LOCATION, JSON.stringify(location));
  } else {
    await AsyncStorage.removeItem(STORAGE_KEYS.LOCATION);
  }
}

export async function saveCityName(cityName: string) {
  await AsyncStorage.setItem(STORAGE_KEYS.CITY_NAME, cityName);
}

export async function loadCurrentWeather(): Promise<CurrentWeather | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.CURRENT_WEATHER);
  return data ? JSON.parse(data) : null;
}

export async function loadForecast(): Promise<ForecastResponse | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.FORECAST);
  if (!data) return null;
  const forecast: ForecastResponse = JSON.parse(data);
  if (forecast?.astronomy !== undefined) {
    const astronomy = readAstronomySnapshot(forecast.astronomy);
    if (astronomy) forecast.astronomy = astronomy;
    else delete forecast.astronomy;
  }
  return forecast;
}

export async function loadWeatherAlerts(): Promise<CaiyunWeatherAlert[]> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.WEATHER_ALERTS);
  return data ? JSON.parse(data) : [];
}

export async function loadWeatherAirQuality(): Promise<CaiyunAirQuality | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.WEATHER_AIR_QUALITY);
  return data ? JSON.parse(data) : null;
}

export async function loadWeatherSummary(): Promise<
  (WeatherSummary & { generatedAt: number }) | null
> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.WEATHER_SUMMARY);
  return data ? JSON.parse(data) : null;
}

export async function loadLocation(): Promise<LocationCoords | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION);
  return data ? JSON.parse(data) : null;
}

export async function loadCityName(): Promise<string | null> {
  return await AsyncStorage.getItem(STORAGE_KEYS.CITY_NAME);
}

// App preferences storage
export async function saveLastUpdated(timestamp: number) {
  await AsyncStorage.setItem(
    STORAGE_KEYS.LAST_UPDATED,
    JSON.stringify(timestamp),
  );
}

export async function loadLastUpdated(): Promise<number | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.LAST_UPDATED);
  return data ? JSON.parse(data) : null;
}

export async function saveDarkMode(isDark: boolean) {
  await AsyncStorage.setItem(STORAGE_KEYS.DARK_MODE, JSON.stringify(isDark));
}

export async function loadDarkMode(): Promise<boolean | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.DARK_MODE);
  return data ? JSON.parse(data) : null;
}

export async function saveFollowSystemTheme(followSystem: boolean) {
  await AsyncStorage.setItem(
    STORAGE_KEYS.FOLLOW_SYSTEM_THEME,
    JSON.stringify(followSystem),
  );
}

export async function loadFollowSystemTheme(): Promise<boolean | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.FOLLOW_SYSTEM_THEME);
  return data ? JSON.parse(data) : null;
}

export async function saveRefreshRate(rate: number) {
  await AsyncStorage.setItem(STORAGE_KEYS.REFRESH_RATE, JSON.stringify(rate));
}

export async function loadRefreshRate(): Promise<number | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.REFRESH_RATE);
  return data ? JSON.parse(data) : null;
}

// AlertTracker storage helpers
export async function saveAlertTracker(tracker: AlertTracker) {
  await AsyncStorage.setItem(
    '@weather_app_alert_tracker',
    JSON.stringify(tracker),
  );
}

export async function loadAlertTracker(): Promise<AlertTracker | null> {
  const data = await AsyncStorage.getItem('@weather_app_alert_tracker');
  return data ? JSON.parse(data) : null;
}

export async function clearAlertTracker() {
  await AsyncStorage.removeItem('@weather_app_alert_tracker');
}

// ApiLogger storage helpers
export async function saveApiLogs(logs: ApiLogEntry[]) {
  await AsyncStorage.setItem('@weather_app_api_logs', JSON.stringify(logs));
}

export async function loadApiLogs(): Promise<ApiLogEntry[] | null> {
  const data = await AsyncStorage.getItem('@weather_app_api_logs');
  return data ? JSON.parse(data) : null;
}

export async function clearApiLogs() {
  await Promise.all([
    AsyncStorage.removeItem('@weather_app_api_logs'),
    AsyncStorage.removeItem(STORAGE_KEYS.BACKGROUND_CHECK),
  ]);
}

// Keep a single local diagnostic, separate from billable API request counts.
export interface BackgroundCheck {
  timestamp: number;
  result:
    | 'registration-failed'
    | 'started'
    | 'foreground'
    | 'busy'
    | 'fresh'
    | 'no-location'
    | 'no-key'
    | 'updated'
    | 'weather-only'
    | 'failed'
    | 'timeout';
}

export async function recordBackgroundCheck(result: BackgroundCheck['result']) {
  try {
    await AsyncStorage.setItem(
      STORAGE_KEYS.BACKGROUND_CHECK,
      JSON.stringify({ timestamp: Date.now(), result }),
    );
  } catch {
    // A diagnostic write must never prevent weather updates or job completion.
    console.warn('Could not save background weather status');
  }
}

export async function loadBackgroundCheck(): Promise<BackgroundCheck | null> {
  try {
    const data = await AsyncStorage.getItem(STORAGE_KEYS.BACKGROUND_CHECK);
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

// Fetch Lock synchronization helpers
export interface FetchLock {
  isFetching: boolean;
  timestamp: number;
  clientId: string;
}

export async function saveFetchLock(lock: FetchLock | null) {
  if (lock) {
    await AsyncStorage.setItem(STORAGE_KEYS.FETCH_LOCK, JSON.stringify(lock));
  } else {
    await AsyncStorage.removeItem(STORAGE_KEYS.FETCH_LOCK);
  }
}

export async function loadFetchLock(): Promise<FetchLock | null> {
  const data = await AsyncStorage.getItem(STORAGE_KEYS.FETCH_LOCK);
  return data ? JSON.parse(data) : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function acquireFetchLock(clientId: string): Promise<boolean> {
  try {
    const lock = await loadFetchLock();
    const now = Date.now();

    if (lock && lock.isFetching) {
      // Expiration time of 30 seconds to prevent deadlocks
      if (now - lock.timestamp < 30 * 1000) {
        console.log(
          `[Lock] Fetch lock is currently held by ${lock.clientId}, age: ${now - lock.timestamp}ms`,
        );
        return false;
      }
      console.log(
        `[Lock] Fetch lock held by ${lock.clientId} has expired, reclaiming lock.`,
      );
    }

    // Write intent to acquire lock
    const newLock: FetchLock = {
      isFetching: true,
      timestamp: now,
      clientId,
    };
    await saveFetchLock(newLock);

    console.log(`[Lock] Fetch lock successfully acquired by ${clientId}`);
    return true;
  } catch (error) {
    console.error('[Lock] Failed to acquire fetch lock:', error);
    return false;
  }
}

export async function releaseFetchLock() {
  try {
    await saveFetchLock(null);
    console.log('[Lock] Fetch lock released');
  } catch (error) {
    console.error('[Lock] Failed to release fetch lock:', error);
  }
}
