import { GoogleGenAI } from '@google/genai';
import {
  CurrentWeather,
  ForecastResponse,
  CaiyunWeatherAlert,
  CaiyunAirQuality,
  HourlyForecast,
  DailyForecast,
} from '../types/weather';
import { apiLogger } from './apiLogger';
import { getApiKey } from './apiKeyManager';
import { GeminiDnsError, summaryHttpOptions } from './geminiTransport';

export interface WeatherSummaryInput {
  currentWeather: CurrentWeather;
  forecast: ForecastResponse;
  alerts: CaiyunWeatherAlert[];
  airQuality: CaiyunAirQuality | null;
  cityName: string;
}

export interface WeatherSummary {
  todayOverview: string;
  alertSummary: string | null;
  futureWarnings: string | null;
  recommendations: string[];
  mood: 'positive' | 'neutral' | 'warning' | 'severe';
}

const MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
];

// Preview fallback models require the beta API.
const API_VERSION = 'v1beta';
const ATTEMPT_TIMEOUT_MS = 10 * 60_000;
const ATTEMPTS_PER_MODEL = 2;
export const MAX_SUMMARY_ATTEMPTS = MODELS.length * ATTEMPTS_PER_MODEL;

export interface SummaryProgress {
  nextAttempt: number;
  checkpoint: (nextAttempt: number, waitUntil: number) => Promise<void>;
  complete: (summary: WeatherSummary) => Promise<void>;
}

function retryReason(
  error: unknown,
  message: string,
  deadlineReached: boolean,
) {
  const details = error as {
    status?: number | string;
    statusCode?: number;
    name?: string;
    code?: string;
  } | null;
  const status = details?.status ?? details?.statusCode;
  if (
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|too many requests/i.test(message)
  )
    return 'rate limit';
  if (
    (status === 503 || /\b503\b/.test(message)) &&
    /high demand/i.test(message)
  )
    return 'high demand';
  if (status === 408 || status === 504) return 'timeout';
  if (typeof status === 'number' && status >= 400 && status < 500) return null;

  // The SDK uses an abort timer on iOS and web. An early abort is a cancellation.
  if (
    status === 'DEADLINE_EXCEEDED' ||
    details?.code === 'ETIMEDOUT' ||
    details?.name === 'TimeoutError' ||
    /\btimed out\b|^timeout$|\bDEADLINE_EXCEEDED\b/i.test(message) ||
    (deadlineReached &&
      (details?.name === 'AbortError' || /abort/i.test(message)))
  )
    return 'timeout';
  return null;
}

export class GeminiService {
  async generateWeatherSummary(
    input: WeatherSummaryInput,
    trigger: 'manual' | 'auto' | 'tab_switch' | 'app_start' = 'manual',
    options: {
      signal?: AbortSignal;
      deadline?: number;
      singleAttempt?: boolean;
      progress?: SummaryProgress;
    } = {},
  ): Promise<WeatherSummary> {
    const apiKey = getApiKey('gemini');
    if (!apiKey) {
      throw new Error(
        'Gemini API key not configured. Please add it in the settings.',
      );
    }

    const prompt = this.buildPrompt(input);

    let lastError: unknown = null;

    for (let i = 0; i < MODELS.length; i++) {
      const modelName = MODELS[i];
      for (let attempt = 0; attempt < ATTEMPTS_PER_MODEL; attempt++) {
        const slot = i * ATTEMPTS_PER_MODEL + attempt;
        if (slot < (options.progress?.nextAttempt ?? 0)) continue;
        const startTime = Date.now();
        // An optional caller deadline can shorten a request. Otherwise every
        // retry and fallback gets its own full transport timeout.
        const deadline = Math.min(
          startTime + ATTEMPT_TIMEOUT_MS,
          options.deadline ?? Infinity,
        );
        if (options.signal?.aborted)
          throw new Error('Gemini request cancelled');
        if (startTime >= deadline) throw new Error('Gemini request timed out');
        // Reserve the attempt durably before the SDK can dispatch the POST.
        // If the process disappears, a restart cannot repeat this slot.
        if (options.progress) {
          await options.progress.checkpoint(slot + 1, deadline);
          if (options.signal?.aborted)
            throw new Error('Gemini request cancelled');
        }
        const genAI = new GoogleGenAI({
          apiKey,
          apiVersion: API_VERSION,
          httpOptions: summaryHttpOptions(deadline),
        });
        let summary: WeatherSummary;
        try {
          const result = await genAI.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              abortSignal: options.signal,
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'object',
                properties: {
                  todayOverview: { type: 'string' },
                  alertSummary: { type: 'string', nullable: true },
                  futureWarnings: { type: 'string', nullable: true },
                  recommendations: { type: 'array', items: { type: 'string' } },
                  mood: {
                    type: 'string',
                    enum: ['positive', 'neutral', 'warning', 'severe'],
                  },
                },
                required: ['todayOverview', 'recommendations', 'mood'],
              },
              temperature: 0.55,
            },
          });
          if (options.signal?.aborted)
            throw new Error('Gemini request cancelled');
          summary = this.parseResponse(result.text || '');
        } catch (error) {
          lastError = error;

          const message =
            error &&
            typeof error === 'object' &&
            'message' in error &&
            typeof error.message === 'string'
              ? error.message
              : '';
          const responseTime = Date.now() - startTime;
          const reason =
            options.singleAttempt || options.signal?.aborted
              ? null
              : retryReason(
                  error,
                  message,
                  responseTime >= deadline - startTime,
                );
          if (
            options.progress &&
            !options.signal?.aborted &&
            !(error instanceof GeminiDnsError)
          ) {
            let next = slot + 1;
            if (!reason) next = MAX_SUMMARY_ATTEMPTS;
            else if (reason === 'rate limit')
              next = (i + 1) * ATTEMPTS_PER_MODEL;
            await options.progress.checkpoint(next, 0);
          }
          await apiLogger.logRequest(
            `generateWeatherSummary (Gemini - ${modelName})`,
            'POST',
            'error',
            trigger,
            responseTime,
            message.replaceAll(apiKey, '[redacted]') || 'Unknown error',
            'gemini',
          );

          if (!reason || options.signal?.aborted) throw error;

          if (reason !== 'rate limit' && attempt + 1 < ATTEMPTS_PER_MODEL) {
            console.warn(
              `Gemini model ${modelName} (${reason}). Retrying once...`,
            );
            continue;
          }

          if (i < MODELS.length - 1) {
            console.warn(
              `Gemini model ${modelName} (${reason}). Falling back to ${MODELS[i + 1]}...`,
            );
            break;
          }

          // Non-retryable errors or exhaustion of the last model are terminal.
          throw error;
        }

        // Commit the response before diagnostics. Stopping while logging a
        // successful request must never leave another attempt pending.
        const responseTime = Date.now() - startTime;
        await options.progress?.complete(summary);
        await apiLogger.logRequest(
          `generateWeatherSummary (Gemini - ${modelName})`,
          'POST',
          'success',
          trigger,
          responseTime,
          undefined,
          'gemini',
        );

        return summary;
      }
    }

    // Theoretically unreachable as the loop either returns or throws
    throw lastError || new Error('All Gemini models failed');
  }

  private buildHourlyForecastSummary(forecast: HourlyForecast): string {
    const date = new Date(forecast.dt * 1000);
    const hours = date.getHours();
    let result = '';
    if (hours === 0)
      result += `- ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} 0:00\n`;
    else result += `- ${hours}:00\n`;
    result += `  - Temperature: ${forecast.main.temp}°C, feels like: ${forecast.main.feels_like}°C,
`;
    result += `  - Condition: ${forecast.weather[0].description}
`;
    result += `  - Humidity: ${forecast.main.humidity}%
`;
    result += `  - Pressure: ${forecast.main.pressure} hPa
`;
    result += `  - Wind: ${forecast.wind.speed} m/s, direction: ${forecast.wind.deg}°
`;
    result += `  - Precipitation Probability: ${(forecast.pop * 100).toFixed(0)}%
`;
    result += `  - Rain: ${forecast.rain?.['1h'] ? forecast.rain['1h'].toFixed(2) : '0'} mm
`;
    result += `  - Snow: ${forecast.snow?.['1h'] ? forecast.snow['1h'].toFixed(2) : '0'} mm
`;
    return result;
  }

  private buildDailyForecastSummary(forecast: DailyForecast): string {
    const date = new Date(forecast.dt * 1000);
    const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'long' });
    const monthDay = date.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
    });
    let result = `- ${dayOfWeek}, ${monthDay}\n`;
    result += `  - Temperature: Low ${forecast.main.temp_min}°C High ${forecast.main.temp_max}°C
`;
    result += `  - Condition: ${forecast.weather[0].description}
`;
    result += `  - Humidity: ${forecast.main.humidity}%
`;
    result += `  - Pressure: ${forecast.main.pressure} hPa
`;
    result += `  - Wind: ${forecast.wind.speed} m/s, direction: ${forecast.wind.deg}°
`;
    result += `  - Precipitation Probability: ${(forecast.pop * 100).toFixed(0)}%
`;
    result += `  - Rain: ${forecast.rain ? forecast.rain.toFixed(2) : '0'} mm
`;
    result += `  - Snow: ${forecast.snow ? forecast.snow.toFixed(2) : '0'} mm
`;
    return result;
  }

  private buildPrompt(input: WeatherSummaryInput): string {
    const { currentWeather, forecast, alerts, cityName } = input;

    // Get today's forecast data
    const today = new Date();
    const todayForecasts = forecast.hourly.filter((item) => {
      const itemDate = new Date(item.dt * 1000);
      return itemDate.toDateString() === today.toDateString();
    });

    // Get next 24 hours forecast
    const next24Hours = forecast.hourly.slice(0, 24);

    // Get next 5 days forecast for bad weather detection
    const next5Days = forecast.daily
      .filter((item) => {
        const itemDate = new Date(item.dt * 1000);
        return itemDate.toDateString() !== today.toDateString();
      })
      .slice(0, 5);

    // Build weather data summary
    const currentTemp = Math.round(currentWeather.main.temp);
    const feelsLike = Math.round(currentWeather.main.feels_like);
    const condition = currentWeather.weather[0].description;
    const humidity = currentWeather.main.humidity;
    const windSpeed = currentWeather.wind.speed;
    const visibility = currentWeather.visibility / 1000;

    // Today's temperature range
    const todayTemps = todayForecasts.map((f) => f.main.temp);
    const todayMin =
      todayTemps.length > 0 ? Math.round(Math.min(...todayTemps)) : currentTemp;
    const todayMax =
      todayTemps.length > 0 ? Math.round(Math.max(...todayTemps)) : currentTemp;

    // Precipitation data
    const todayPrecip = todayForecasts.reduce((sum, f) => {
      const rain = f.rain?.['1h'] || 0;
      const snow = f.snow?.['1h'] || 0;
      return sum + rain + snow;
    }, 0);

    // Future bad weather detection
    /*
    const badWeatherEvents = next5Days.filter(item => {
      const rain = item.rain || 0;
      const snow = item.snow || 0;
      const windSpeed = item.wind.speed;
      const condition = item.weather[0].main.toLowerCase();
      
      return (
        rain > 1 || // Rain
        snow > 1 || // Snow
        windSpeed > 10 || // Strong wind
        condition.includes('thunderstorm') ||
        condition.includes('storm')
      );
    });
    */

    // Alert information
    const alertInfo =
      alerts.length > 0
        ? alerts
            .map((alert) => {
              let info = `- [${alert.level}] ${alert.title}: ${alert.description}`;
              if (alert.pubtimestamp) {
                const pubDate = new Date(alert.pubtimestamp * 1000);
                info += `\n  Issued at: ${pubDate.toLocaleString('en-US')}`;
              }
              return info;
            })
            .join('\n')
        : 'No active weather alerts';

    // Air quality information
    const airQuality = input.airQuality?.aqi?.usa || 'N/A';

    const localeOptions: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    };

    const prompt = `
You are a professional meteorologist providing a weather summary for ${cityName}. Generate a comprehensive weather analysis in JSON format.

CURRENT TIME:
${today.toLocaleString('en-US', localeOptions)}

CURRENT WEATHER:
- Temperature: ${currentTemp}°C (feels like ${feelsLike}°C)
- Condition: ${condition}
- Humidity: ${humidity}%
- Wind Speed: ${windSpeed} m/s
- Visibility: ${visibility} km
- Air Quality Index: ${airQuality}

TODAY'S FORECAST:
- Temperature Range: ${todayMin}°C to ${todayMax}°C
- Expected Precipitation: ${todayPrecip.toFixed(1)} mm

FORECAST FOR NEXT 24 HOURS:
${next24Hours.map((f) => this.buildHourlyForecastSummary(f)).join('') || '  None'}

FUTURE 5-DAY FORECAST:
${next5Days.map((f) => this.buildDailyForecastSummary(f)).join('') || '  None'}

WEATHER ALERTS:
${alertInfo}

FUTURE BAD WEATHER STANDARDS:
- Rain: > 5mm in a day
- Snow: > 3mm in a day
- Wind: > 10 m/s
- Severe conditions: thunderstorms, storms
- Temperature extremes: heatwaves, cold waves
- Temperature changes: > 5°C compared to previous day

Please provide a JSON response with the following structure:
{
  "todayOverview": "A 2-3 sentence summary of today's weather conditions and what to expect",
  "alertSummary": "Summary of current weather alerts (null if no alerts)",
  "futureWarnings": "Warning about upcoming bad weather in the following days (null if no bad weather expected)",
  "recommendations": ["Array of 2-4 practical recommendations based on the weather"],
  "mood": "positive|neutral|warning|severe"
}

Guidelines:
- Keep language natural and conversational
- Focus on practical impact for daily activities
- Be specific about timing when relevant
- Use appropriate mood based on weather severity
- Include temperature comfort level
- Mention any notable weather changes expected
- For alerts, explain the practical implications
- For future warnings, specify which days and what type of weather
- Recommendations should be actionable (e.g., "Carry an umbrella", "Wear a jacket")
- Answer in Chinese, using simplified characters
`;
    return prompt;
  }

  private parseResponse(text: string): WeatherSummary {
    try {
      const parsed = JSON.parse(text);

      // Validate the response structure
      if (!parsed.todayOverview || !Array.isArray(parsed.recommendations)) {
        throw new Error('Invalid response structure');
      }

      return {
        todayOverview: parsed.todayOverview,
        alertSummary: parsed.alertSummary || null,
        futureWarnings: parsed.futureWarnings || null,
        recommendations: parsed.recommendations || [],
        mood: parsed.mood || 'neutral',
      };
    } catch {
      console.error('Failed to parse Gemini response');

      // Fallback response
      return {
        todayOverview:
          'Weather data is available. Check the details below for current conditions.',
        alertSummary: null,
        futureWarnings: null,
        recommendations: [
          'Check the detailed weather information',
          'Stay updated with weather changes',
        ],
        mood: 'neutral',
      };
    }
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const genAI = new GoogleGenAI({ apiKey, apiVersion: API_VERSION });
      await genAI.models.generateContent({
        model: MODELS[0],
        contents: [{ parts: [{ text: 'test' }] }],
      });
      return true;
    } catch (error) {
      const is429 =
        (error &&
          typeof error === 'object' &&
          (('status' in error && error.status === 429) ||
            ('statusCode' in error && error.statusCode === 429))) ||
        (error instanceof Error &&
          (error.message.includes('429') ||
            error.message.includes('RESOURCE_EXHAUSTED') ||
            error.message.toLowerCase().includes('too many requests')));
      if (is429) {
        return true;
      }
      return false;
    }
  }
}

export const geminiService = new GeminiService();
