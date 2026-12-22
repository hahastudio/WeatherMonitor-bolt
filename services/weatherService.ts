import { fetch } from 'expo/fetch';
import {
  CurrentWeather,
  ForecastResponse,
  LocationCoords,
  OneCallResponse,
  HourlyForecast,
  DailyForecast,
} from '../types/weather';
import { apiLogger } from './apiLogger';
import { getApiKey } from './apiKeyManager';

import {
  createAstronomySnapshot,
  validUnixSeconds,
} from '../utils/astronomySnapshot';
import { localDateAt, resolveZone } from '../utils/astronomyTime';

const BASE_URL = 'https://api.openweathermap.org/data/3.0/onecall';

class WeatherService {
  private transformOneCallToCurrentWeather(
    data: OneCallResponse,
  ): CurrentWeather {
    return {
      coord: {
        lon: data.lon,
        lat: data.lat,
      },
      weather: data.current.weather,
      base: 'stations',
      main: {
        temp: data.current.temp,
        feels_like: data.current.feels_like,
        temp_min: data.daily[0]?.temp.min || data.current.temp,
        temp_max: data.daily[0]?.temp.max || data.current.temp,
        pressure: data.current.pressure,
        humidity: data.current.humidity,
      },
      visibility: data.current.visibility,
      wind: {
        speed: data.current.wind_speed,
        deg: data.current.wind_deg,
        gust: data.current.wind_gust,
      },
      clouds: {
        all: data.current.clouds,
      },
      rain: data.current.rain,
      snow: data.current.snow,
      dt: data.current.dt,
      sys: {
        country: '', // Not available in One Call API
        sunrise: validUnixSeconds(data.current.sunrise),
        sunset: validUnixSeconds(data.current.sunset),
      },
      timezone: data.timezone_offset,
      id: 0, // Not available in One Call API
      name: '', // Will be set by location service
      cod: 200,
    };
  }

  private transformOneCallToForecast(data: OneCallResponse): ForecastResponse {
    const zone = resolveZone(data.timezone, data.timezone_offset);
    // Convert hourly data to match the old API format
    // First, create a map of dates to their sunrise/sunset times from daily data
    const sunriseSunsetMap = new Map(
      data.daily.map((day) => [
        localDateAt(day.dt * 1000, zone),
        {
          sunrise: validUnixSeconds(day.sunrise),
          sunset: validUnixSeconds(day.sunset),
        },
      ]),
    );

    const hourlyForecasts: HourlyForecast[] = data.hourly.map((hourly) => ({
      dt: hourly.dt,
      sys: {
        // Find the corresponding day's sunrise/sunset times
        sunrise: sunriseSunsetMap.get(localDateAt(hourly.dt * 1000, zone))
          ?.sunrise,
        sunset: sunriseSunsetMap.get(localDateAt(hourly.dt * 1000, zone))
          ?.sunset,
        country: '',
      },
      main: {
        temp: hourly.temp,
        feels_like: hourly.feels_like,
        temp_min: hourly.temp,
        temp_max: hourly.temp,
        pressure: hourly.pressure,
        humidity: hourly.humidity,
      },
      weather: hourly.weather,
      clouds: {
        all: hourly.clouds,
      },
      wind: {
        speed: hourly.wind_speed,
        deg: hourly.wind_deg,
        gust: hourly.wind_gust,
      },
      visibility: hourly.visibility,
      pop: hourly.pop,
      dt_txt: new Date(hourly.dt * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19),
      rain: hourly.rain,
      snow: hourly.snow,
    }));

    // Convert daily data to match the old API format
    const dailyForecasts: DailyForecast[] = data.daily.map((daily) => ({
      dt: daily.dt,
      main: {
        temp: daily.temp.day,
        feels_like: daily.feels_like.day,
        temp_min: daily.temp.min,
        temp_max: daily.temp.max,
        pressure: daily.pressure,
        humidity: daily.humidity,
      },
      weather: daily.weather,
      clouds: {
        all: daily.clouds,
      },
      wind: {
        speed: daily.wind_speed,
        deg: daily.wind_deg,
        gust: daily.wind_gust,
      },
      pop: daily.pop,
      dt_txt: new Date(daily.dt * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19),
      rain: daily.rain,
      snow: daily.snow,
    }));

    return {
      astronomy: createAstronomySnapshot(data),
      cod: '200',
      message: 0,
      cnt: hourlyForecasts.length,
      hourly: hourlyForecasts,
      daily: dailyForecasts,
      city: {
        id: 0,
        name: '',
        coord: {
          lat: data.lat,
          lon: data.lon,
        },
        country: '',
        population: 0,
        timezone: data.timezone_offset,
        sunrise: validUnixSeconds(data.current.sunrise),
        sunset: validUnixSeconds(data.current.sunset),
      },
    };
  }

  async getWeatherData(
    coords: LocationCoords,
    trigger: 'manual' | 'auto' | 'tab_switch' | 'app_start' = 'manual',
    signal?: AbortSignal,
  ): Promise<{
    currentWeather: CurrentWeather;
    forecast: ForecastResponse;
  }> {
    const apiKey = getApiKey('openWeatherMap');
    if (!apiKey) {
      throw new Error(
        'OpenWeatherMap API key not configured. Please add it in the settings.',
      );
    }

    const url = `${BASE_URL}?lat=${coords.latitude}&lon=${coords.longitude}&appid=${apiKey}&units=metric&exclude=minutely,alerts`;
    const startTime = Date.now();

    try {
      console.log('Loading weather data with One Call API 3.0...');
      const response = signal ? await fetch(url, { signal }) : await fetch(url);
      const responseTime = Date.now() - startTime;

      if (!response.ok) {
        console.log(
          `Error fetching weather data: ${response.status} ${response.statusText}`,
        );
        await apiLogger.logRequest(
          'getWeatherData (One Call 3.0)',
          'GET',
          'error',
          trigger,
          responseTime,
          `${response.status} ${response.statusText}`,
          'openweather',
        );
        throw new Error(
          `Weather API error: ${response.status} ${response.statusText}`,
        );
      }

      const data: OneCallResponse = await response.json();
      console.log('Got weather data successfully with One Call API 3.0');
      await apiLogger.logRequest(
        'getWeatherData (One Call 3.0)',
        'GET',
        'success',
        trigger,
        responseTime,
        undefined,
        'openweather',
      );

      // Transform the One Call API response to match our existing interfaces
      const currentWeather = this.transformOneCallToCurrentWeather(data);
      const forecast = this.transformOneCallToForecast(data);

      return {
        currentWeather,
        forecast,
      };
    } catch (error) {
      const responseTime = Date.now() - startTime;
      await apiLogger.logRequest(
        'getWeatherData (One Call 3.0)',
        'GET',
        'error',
        trigger,
        responseTime,
        error instanceof Error ? error.message : 'Unknown error',
        'openweather',
      );
      throw error;
    }
  }

  // Legacy methods for backward compatibility
  async getCurrentWeather(
    coords: LocationCoords,
    trigger: 'manual' | 'auto' | 'tab_switch' | 'app_start' = 'manual',
  ): Promise<CurrentWeather> {
    const { currentWeather } = await this.getWeatherData(coords, trigger);
    return currentWeather;
  }

  async getForecast(
    coords: LocationCoords,
    trigger: 'manual' | 'auto' | 'tab_switch' | 'app_start' = 'manual',
  ): Promise<ForecastResponse> {
    const { forecast } = await this.getWeatherData(coords, trigger);
    return forecast;
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    const url = `${BASE_URL}?lat=0&lon=0&appid=${apiKey}&units=metric&exclude=minutely,alerts`;
    try {
      const response = await fetch(url);
      return response.ok;
    } catch (error) {
      return false;
    }
  }
}

export const weatherService = new WeatherService();
