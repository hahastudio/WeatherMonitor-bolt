import { AppRegistry, DeviceEventEmitter, Platform } from 'react-native';
import { getWeatherScheduler } from './modules/weather-scheduler';
import { continueManualSummary } from './services/weatherSummaryService';
import BackgroundFetch from 'react-native-background-fetch';
import './node_modules/expo-router/entry';
import {
  timeoutWeatherTask,
  weatherTask,
} from './services/backgroundWeatherService';

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(
    'WeatherSummary',
    () =>
      async ({ runId }) => {
        const job = new AbortController();
        const subscription = DeviceEventEmitter.addListener(
          'WeatherSummaryStopped',
          (stopped: string) => {
            if (stopped === runId) job.abort();
          },
        );
        try {
          // Android can stop a job even before React finishes starting.
          if (getWeatherScheduler()?.isSummaryJobActive(runId)) {
            await continueManualSummary(job);
          }
        } catch {
          console.warn('Could not finish the background weather summary');
        } finally {
          subscription.remove();
        }
      },
  );
}

if (Platform.OS !== 'web') {
  console.log('Registering headless background fetch task...');
  BackgroundFetch.registerHeadlessTask(async (event) => {
    if (event.timeout) {
      timeoutWeatherTask(event.taskId);
      return;
    }
    await weatherTask(event.taskId);
  });
}
