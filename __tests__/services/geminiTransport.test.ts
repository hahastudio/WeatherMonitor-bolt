import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  GeminiDnsError,
  summaryHttpOptions,
} from '../../services/geminiTransport';
import {
  geminiService,
  MAX_SUMMARY_ATTEMPTS,
} from '../../services/geminiService';
import { apiLogger } from '../../services/apiLogger';
import { setApiKeys } from '../../services/apiKeyManager';
import {
  continueManualSummary,
  requestManualSummary,
} from '../../services/weatherSummaryService';
import {
  clearApiLogs,
  loadApiLogs,
  loadPendingSummary,
  loadWeatherSummary,
  saveApiKeys,
  savePendingSummary,
} from '../../utils/weatherStorage';
import { mockCurrentWeather, mockForecast } from '../mocks';

jest.unmock('../../services/apiLogger');
const mockSchedule = jest.fn().mockResolvedValue(true);
jest.mock('../../modules/weather-scheduler', () => ({
  getWeatherScheduler: () => ({ scheduleSummary: mockSchedule }),
}));

const originalXHR = global.XMLHttpRequest;
const platform = Platform.OS;
const initialState = AppState.currentState;
const keys = { openWeatherMap: '', caiyun: '', gemini: 'fake-test-secret' };
const input = {
  currentWeather: mockCurrentWeather,
  forecast: mockForecast,
  alerts: [],
  airQuality: null,
  cityName: 'Test',
};
const url = 'https://example.invalid/generateContent';
const init = {
  method: 'POST',
  body: '{"test":true}',
  headers: { 'x-goog-api-key': 'dummy' },
};
function makeXHR() {
  return {
    open: jest.fn(),
    send: jest.fn(),
    abort: jest.fn(),
    setRequestHeader: jest.fn(),
    getResponseHeader: jest.fn(() => 'application/json'),
    status: 200,
    responseText: '{}',
    timeout: 0,
    onload: () => {},
    onerror: () => {},
    ontimeout: () => {},
    onabort: () => {},
    onloadend: () => {},
  };
}
let xhr: ReturnType<typeof makeXHR>;
beforeEach(async () => {
  await AsyncStorage.clear();
  await saveApiKeys(keys);
  setApiKeys(keys);
  mockSchedule.mockClear();
  AppState.currentState = 'background';
  Platform.OS = 'android';
  xhr = makeXHR();
  global.XMLHttpRequest = jest.fn(
    () => xhr,
  ) as unknown as typeof XMLHttpRequest;
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  AppState.currentState = initialState;
  global.XMLHttpRequest = originalXHR;
  Platform.OS = platform;
});

function succeed() {
  const summary = {
    todayOverview: 'Recovered',
    recommendations: [],
    mood: 'positive',
  };
  xhr.status = 200;
  xhr.responseText = JSON.stringify({
    candidates: [
      {
        content: { role: 'model', parts: [{ text: JSON.stringify(summary) }] },
      },
    ],
  });
  xhr.onload();
  xhr.onloadend();
}

it('settles from native events without advancing JS timers and preserves HTTP status and JSON', async () => {
  const fetch = summaryHttpOptions(Date.now() + 9000).fetch!;
  const result = fetch(url, init);
  expect(xhr.timeout).toBe(9000);
  expect(xhr.open).toHaveBeenCalledWith('POST', url);
  expect(xhr.setRequestHeader).toHaveBeenCalledWith('x-goog-api-key', 'dummy');
  expect(xhr.send).toHaveBeenCalledWith(init.body);
  xhr.status = 429;
  xhr.responseText = '{"error":"too many requests"}';
  xhr.onload();
  const response = await result;
  expect(response.status).toBe(429);
  expect(response.headers.get('content-type')).toBe('application/json');
  await expect(response.json()).resolves.toEqual({
    error: 'too many requests',
  });
});

it('distinguishes a failed host lookup without logging the original native message', async () => {
  const result = summaryHttpOptions(Date.now() + 1000).fetch!(url, init);
  xhr.responseText =
    'Unable to resolve host "example.invalid": No address associated with hostname';
  xhr.onerror();
  await expect(result).rejects.toBeInstanceOf(GeminiDnsError);
  await expect(result).rejects.toThrow('Gemini DNS lookup failed');
});

it('recognizes the native Android call timeout even when it arrives as a network error', async () => {
  const result = summaryHttpOptions(Date.now() + 1000).fetch!(url, init);
  xhr.responseText = 'timeout';
  xhr.onerror();
  await expect(result).rejects.toThrow('timed out');
});

it('saves a manual summary after two full Android timeouts and a successful fallback in the background', async () => {
  const originalState = AppState.currentState;
  setApiKeys({ openWeatherMap: '', caiyun: '', gemini: 'dummy' });
  await clearApiLogs();
  const timeouts: number[] = [];
  const summary = {
    todayOverview: 'Fallback result',
    recommendations: [],
    mood: 'positive',
  };
  xhr.send.mockImplementation(() => {
    timeouts.push(xhr.timeout);
    if (timeouts.length <= 2) {
      jest.setSystemTime(Date.now() + 600_000);
      if (timeouts.length === 1) xhr.ontimeout();
      else {
        xhr.responseText = 'timeout';
        xhr.onerror();
      }
    } else {
      xhr.responseText = JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: JSON.stringify(summary) }],
            },
          },
        ],
      });
      xhr.onload();
    }
    xhr.onloadend();
  });
  try {
    AppState.currentState = 'background';
    await requestManualSummary({
      currentWeather: mockCurrentWeather,
      forecast: mockForecast,
      alerts: [],
      airQuality: null,
      cityName: 'Test',
    });
    expect(timeouts).toEqual([600_000, 600_000, 600_000]);
    expect(xhr.open.mock.calls.map(([, url]) => url)).toEqual([
      expect.stringContaining('gemini-helium:generateContent'),
      expect.stringContaining('gemini-helium:generateContent'),
      expect.stringContaining('gemini-4-hydrogen:generateContent'),
    ]);
    expect((await loadApiLogs())?.map(({ status }) => status)).toEqual([
      'success',
      'error',
      'error',
    ]);
    expect(await loadWeatherSummary()).toMatchObject({
      ...summary,
      generatedAt: Date.now(),
    });
  } finally {
    AppState.currentState = originalState;
  }
});

it('propagates an OS cancellation and rejects pre-cancelled work without a second send', async () => {
  const controller = new AbortController();
  const fetch = summaryHttpOptions(Date.now() + 9000).fetch!;
  const request = { ...init, signal: controller.signal };
  const result = fetch(url, request);
  controller.abort();
  expect(xhr.abort).toHaveBeenCalledTimes(1);
  xhr.onabort();
  xhr.onloadend();
  await expect(result).rejects.toThrow('cancelled');
  await expect(fetch(url, request)).rejects.toThrow('cancelled');
  expect(xhr.send).toHaveBeenCalledTimes(1);
});

it('runs the installed Gemini SDK through Android XHR without a real network or JS timers', async () => {
  setApiKeys({ openWeatherMap: '', caiyun: '', gemini: 'dummy' });
  const summary = {
    todayOverview: 'Clear skies',
    recommendations: [],
    mood: 'positive',
  };
  xhr.send.mockImplementation(() => {
    xhr.responseText = JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: JSON.stringify(summary) }],
          },
        },
      ],
    });
    xhr.onload();
    xhr.onloadend();
  });
  await expect(
    geminiService.generateWeatherSummary(
      {
        currentWeather: mockCurrentWeather,
        forecast: mockForecast,
        alerts: [],
        airQuality: null,
        cityName: 'Test',
      },
      'manual',
      { singleAttempt: true, signal: new AbortController().signal },
    ),
  ).resolves.toMatchObject(summary);
  expect(xhr.send).toHaveBeenCalledTimes(1);
  expect(xhr.setRequestHeader).toHaveBeenCalledWith('x-goog-api-key', 'dummy');
});

it('reserves each send before dispatch, waits out lost responses and resumes on the next model once', async () => {
  xhr.abort.mockImplementation(() => {
    xhr.onabort();
    xhr.onloadend();
  });
  for (const attempt of [1, 2]) {
    const sent = new Promise<void>((resolve) => {
      xhr.send.mockImplementationOnce(() => resolve());
    });
    const job = new AbortController();
    const manual = attempt === 1 ? requestManualSummary(input) : undefined;
    const running = continueManualSummary(job);
    await sent;
    const pending = await loadPendingSummary();
    expect(pending).toMatchObject({
      nextAttempt: attempt,
      waitUntil: Date.now() + 600_000,
    });
    expect(JSON.stringify(pending)).not.toContain(keys.gemini);
    job.abort();
    await Promise.all([manual, running]);
    expect(await loadPendingSummary()).toEqual(pending);
    expect(await loadWeatherSummary()).toBeNull();
    jest.setSystemTime(Date.now() + 599_000);
    await continueManualSummary(new AbortController());
    expect(mockSchedule).toHaveBeenLastCalledWith(1000, false);
    await requestManualSummary(input);
    expect(xhr.send).toHaveBeenCalledTimes(attempt);
    jest.setSystemTime(Date.now() + 1000);
  }

  // The background task starts before the UI has loaded any credentials.
  setApiKeys({ ...keys, gemini: '' });
  xhr.send.mockImplementationOnce(succeed);
  await Promise.all([
    continueManualSummary(),
    continueManualSummary(new AbortController()),
  ]);
  await continueManualSummary(new AbortController());
  expect(xhr.open.mock.calls.map(([, url]) => url)).toEqual([
    expect.stringContaining('gemini-helium:generateContent'),
    expect.stringContaining('gemini-helium:generateContent'),
    expect.stringContaining('gemini-4-hydrogen:generateContent'),
  ]);
  expect(await loadPendingSummary()).toBeNull();
  expect(await loadWeatherSummary()).toMatchObject({
    todayOverview: 'Recovered',
  });
});

it('preserves a 429 model skip if Android stops the job between attempts', async () => {
  const job = new AbortController();
  jest
    .spyOn(apiLogger, 'logRequest')
    .mockImplementationOnce(async () => job.abort());
  xhr.send.mockImplementationOnce(() => {
    xhr.status = 429;
    xhr.responseText = JSON.stringify({
      error: { code: 429, message: 'too many requests' },
    });
    xhr.onload();
    xhr.onloadend();
  });
  await Promise.all([requestManualSummary(input), continueManualSummary(job)]);
  expect(await loadPendingSummary()).toMatchObject({
    nextAttempt: 2,
    waitUntil: 0,
  });
  xhr.send.mockImplementationOnce(succeed);
  await continueManualSummary(new AbortController());
  expect(xhr.send).toHaveBeenCalledTimes(2);
  expect(xhr.open.mock.calls[1][1]).toContain(
    'gemini-4-hydrogen:generateContent',
  );
  expect(await loadPendingSummary()).toBeNull();
});

it('never resets the retry budget on a cold wake after the last send', async () => {
  await savePendingSummary({
    input,
    nextAttempt: MAX_SUMMARY_ATTEMPTS,
    waitUntil: Date.now() - 1,
    expiresAt: Date.now() + 600_000,
  });
  await continueManualSummary(new AbortController());
  await continueManualSummary();
  expect(xhr.send).not.toHaveBeenCalled();
  expect(await loadPendingSummary()).toBeNull();
});

it('does not send a POST if reserving that attempt fails', async () => {
  await savePendingSummary({
    input,
    nextAttempt: 1,
    waitUntil: 0,
    expiresAt: Date.now() + 600_000,
  });
  jest
    .spyOn(AsyncStorage, 'setItem')
    .mockRejectedValueOnce(new Error('Storage full'));
  await expect(continueManualSummary(new AbortController())).rejects.toThrow(
    'Storage full',
  );
  expect(xhr.send).not.toHaveBeenCalled();
});

it.each([200, 403])(
  'settles a terminal HTTP %s before a stop during logging',
  async (status) => {
    const job = new AbortController();
    jest
      .spyOn(apiLogger, 'logRequest')
      .mockImplementationOnce(async () => job.abort());
    xhr.send.mockImplementationOnce(() => {
      if (status === 200) return succeed();
      xhr.status = status;
      xhr.responseText = JSON.stringify({
        error: { code: status, message: 'forbidden' },
      });
      xhr.onload();
      xhr.onloadend();
    });
    await Promise.all([
      requestManualSummary(input),
      continueManualSummary(job),
    ]);
    jest.setSystemTime(Date.now() + 601_000);
    await continueManualSummary(new AbortController());
    expect(xhr.send).toHaveBeenCalledTimes(1);
    expect(await loadPendingSummary()).toBeNull();
    expect((await loadWeatherSummary())?.todayOverview).toBe(
      status === 200 ? 'Recovered' : undefined,
    );
  },
);

it('uses the last remaining attempt only once even when the app reopens during a headless start', async () => {
  await savePendingSummary({
    input,
    nextAttempt: MAX_SUMMARY_ATTEMPTS - 1,
    waitUntil: 0,
    expiresAt: Date.now() + 600_000,
  });
  xhr.send.mockImplementationOnce(succeed);
  const job = continueManualSummary(new AbortController());
  AppState.currentState = 'active';
  await continueManualSummary();
  await job;
  await requestManualSummary(input);
  expect(xhr.send).toHaveBeenCalledTimes(1);
  expect(xhr.open.mock.calls[0][1]).toContain(
    'gemini-2.5-flash:generateContent',
  );
  expect(await loadPendingSummary()).toBeNull();
});
