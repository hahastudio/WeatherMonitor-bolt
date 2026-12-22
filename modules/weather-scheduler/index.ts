import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface WeatherSchedulerStatus {
  scheduled: boolean | null;
  restricted: boolean;
  dataRestricted: boolean;
  notificationsEnabled: boolean | null;
}

interface WeatherScheduler {
  getStatus(): Promise<WeatherSchedulerStatus>;
  scheduleSummary?(delayMs: number, onlyIfMissing: boolean): Promise<boolean>;
  isSummaryJobActive(runId: string): boolean;
}

export function getWeatherScheduler() {
  if (Platform.OS !== 'android') return null;
  return requireOptionalNativeModule<WeatherScheduler>('WeatherScheduler');
}

export async function getWeatherSchedulerStatus(): Promise<WeatherSchedulerStatus | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const scheduler = getWeatherScheduler();
    return scheduler ? await scheduler.getStatus() : null;
  } catch {
    return null;
  }
}
