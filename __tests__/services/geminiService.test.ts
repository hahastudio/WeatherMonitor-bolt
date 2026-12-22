import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import {
  GeminiService,
  geminiService,
  type WeatherSummary,
} from '../../services/geminiService';
import type {
  CurrentWeather,
  ForecastResponse,
  CaiyunWeatherAlert,
  CaiyunAirQuality,
} from '../../types/weather';
import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import { apiLogger } from '../../services/apiLogger';
import { setApiKeys } from '../../services/apiKeyManager';

// Create mock function with proper type
const mockGenerateContent =
  jest.fn<(args: { model?: string }) => Promise<GenerateContentResponse>>();

// Mock GoogleGenAI
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: {
      generateContent: mockGenerateContent,
    },
  })),
}));

// Mock the apiLogger
jest.mock('../../services/apiLogger', () => ({
  apiLogger: {
    logRequest: jest.fn(),
  },
}));

describe('GeminiService', () => {
  const mockInput = {
    currentWeather: {
      coord: { lon: 116.4074, lat: 39.9042 },
      weather: [{ id: 800, main: 'Clear', description: '晴天', icon: '01d' }],
      base: 'stations',
      main: {
        temp: 25,
        feels_like: 26,
        temp_min: 20,
        temp_max: 28,
        pressure: 1015,
        humidity: 60,
      },
      visibility: 10000,
      wind: {
        speed: 5,
        deg: 180,
        gust: 8,
      },
      clouds: { all: 0 },
      dt: 1630000000,
      sys: {
        country: 'CN',
        sunrise: 1629979200,
        sunset: 1630027800,
      },
      timezone: 28800,
      id: 1816670,
      name: 'Beijing',
      cod: 200,
    } as CurrentWeather,
    forecast: {
      cod: '200',
      message: 0,
      cnt: 1,
      hourly: [
        {
          dt: 1630000000,
          main: {
            temp: 25,
            feels_like: 26,
            temp_min: 25,
            temp_max: 25,
            pressure: 1015,
            humidity: 60,
          },
          weather: [
            { id: 800, main: 'Clear', description: '晴天', icon: '01d' },
          ],
          clouds: { all: 0 },
          wind: {
            speed: 5,
            deg: 180,
            gust: 8,
          },
          visibility: 10000,
          pop: 0,
          dt_txt: '2021-08-26 17:46:40',
        },
      ],
      daily: [
        {
          dt: 1630000000,
          main: {
            temp: 25,
            feels_like: 26,
            temp_min: 20,
            temp_max: 28,
            pressure: 1015,
            humidity: 60,
          },
          weather: [
            { id: 800, main: 'Clear', description: '晴天', icon: '01d' },
          ],
          clouds: { all: 0 },
          wind: {
            speed: 5,
            deg: 180,
            gust: 8,
          },
          pop: 0,
          dt_txt: '2021-08-26 17:46:40',
        },
      ],
      city: {
        id: 1816670,
        name: 'Beijing',
        coord: { lat: 39.9042, lon: 116.4074 },
        country: 'CN',
        population: 11716620,
        timezone: 28800,
        sunrise: 1629979200,
        sunset: 1630027800,
      },
    } as ForecastResponse,
    alerts: [] as CaiyunWeatherAlert[],
    airQuality: {
      aqi: { chn: 50, usa: 50 },
    } as CaiyunAirQuality,
    cityName: 'Beijing',
  };

  const mockWeatherSummary: WeatherSummary = {
    todayOverview: '今天天气晴朗，气温适宜。',
    alertSummary: null,
    futureWarnings: null,
    recommendations: ['适合户外活动', '注意防晒'],
    mood: 'positive',
  };

  beforeEach(() => {
    // Reset mocks before each test
    jest.clearAllMocks();

    // Set default mock implementation
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(mockWeatherSummary),
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify(mockWeatherSummary),
              },
            ],
            role: 'model',
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 5,
        candidatesTokenCount: 1128,
        totalTokenCount: 2550,
        promptTokensDetails: [
          {
            modality: 'TEXT',
            tokenCount: 5,
          },
        ],
        thoughtsTokenCount: 1417,
      },
      modelVersion: 'gemini-helium',
      responseId: 'mock_response_id_12345',
    } as GenerateContentResponse);

    // Set test API key
    setApiKeys({
      openWeatherMap: 'test_owm_key',
      caiyun: 'test_caiyun_key',
      gemini: 'test_api_key',
    });
  });

  describe('generateWeatherSummary', () => {
    const expectedModelOrder = [
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ];

    it('should generate weather summary successfully', async () => {
      const service = new GeminiService();
      const result = await service.generateWeatherSummary(mockInput);
      expect(result).toEqual(mockWeatherSummary);
      expect(GoogleGenAI).toHaveBeenCalledWith({
        apiKey: 'test_api_key',
        apiVersion: 'v1beta',
        httpOptions: expect.objectContaining({ timeout: expect.any(Number) }),
      });
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      expect(mockGenerateContent).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-helium' }),
      );
    });

    it.each([429, 503])(
      'does not retry or switch models during DNS recovery on %s',
      async (status) => {
        const error = Object.assign(new Error('High demand'), { status });
        mockGenerateContent.mockRejectedValueOnce(error);
        await expect(
          geminiService.generateWeatherSummary(mockInput, 'manual', {
            singleAttempt: true,
          }),
        ).rejects.toBe(error);
        expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      },
    );

    it('does not send an expired request', async () => {
      await expect(
        geminiService.generateWeatherSummary(mockInput, 'manual', {
          deadline: Date.now() - 1,
        }),
      ).rejects.toThrow('timed out');
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });

    it.each([
      new Error('Generated timed out'),
      new Error('Gemini request timed out'),
      new Error('DEADLINE_EXCEEDED'),
      { status: 408, message: 'Request Timeout' },
      { statusCode: 504, message: 'Gateway Timeout' },
      { name: 'TimeoutError', message: 'Deadline reached' },
      { code: 'ETIMEDOUT', message: 'Socket error' },
    ])(
      'retries timeouts on the same model before falling back (%j)',
      async (error) => {
        mockGenerateContent
          .mockRejectedValueOnce(error)
          .mockRejectedValueOnce(error);
        await expect(
          geminiService.generateWeatherSummary(mockInput),
        ).resolves.toEqual(mockWeatherSummary);
        expect(
          mockGenerateContent.mock.calls.map(([args]) => args.model),
        ).toEqual(['gemini-helium', 'gemini-helium', 'gemini-4-hydrogen']);
      },
    );

    it('renews the SDK timeout for every attempt and stops after all six models time out twice', async () => {
      const now = jest.spyOn(Date, 'now');
      let time = 1000;
      now.mockImplementation(() => time);
      const error = Object.assign(new Error('The operation was aborted'), {
        name: 'AbortError',
      });
      mockGenerateContent.mockImplementation(async () => {
        time += 600_000;
        throw error;
      });
      try {
        await expect(
          geminiService.generateWeatherSummary(mockInput),
        ).rejects.toBe(error);
        expect(
          mockGenerateContent.mock.calls.map(([args]) => args.model),
        ).toEqual(expectedModelOrder.flatMap((model) => [model, model]));
        expect(
          jest
            .mocked(GoogleGenAI)
            .mock.calls.map(([options]) => options?.httpOptions?.timeout),
        ).toEqual(Array(12).fill(600_000));
        const logs = jest.mocked(apiLogger.logRequest).mock.calls;
        expect(logs).toHaveLength(12);
        expect(
          logs.every((entry) => entry[2] === 'error' && entry[4] === 600_000),
        ).toBe(true);
      } finally {
        now.mockRestore();
      }
    });

    it('never replays a cancelled request even if the transport reports a timeout', async () => {
      const controller = new AbortController();
      mockGenerateContent.mockImplementationOnce(async () => {
        controller.abort();
        throw new Error('Gemini request timed out');
      });
      await expect(
        geminiService.generateWeatherSummary(mockInput, 'manual', {
          signal: controller.signal,
        }),
      ).rejects.toThrow('timed out');
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('should fall back to gemini-4-hydrogen if gemini-helium returns 429', async () => {
      mockGenerateContent.mockImplementation(async (args) => {
        if (args?.model === 'gemini-helium') {
          const err = Object.assign(new Error('Rate limit exceeded'), {
            status: 429,
          });
          throw err;
        }
        return {
          text: JSON.stringify(mockWeatherSummary),
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify(mockWeatherSummary),
                  },
                ],
                role: 'model',
              },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          modelVersion: 'gemini-4-hydrogen',
        } as GenerateContentResponse;
      });

      const result = await geminiService.generateWeatherSummary(mockInput);
      expect(result).toEqual(mockWeatherSummary);
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(mockGenerateContent.mock.calls[0][0]).toMatchObject({
        model: 'gemini-helium',
      });
      expect(mockGenerateContent.mock.calls[1][0]).toMatchObject({
        model: 'gemini-4-hydrogen',
      });
    });

    it('should fall back to gemini-2.5-flash if all earlier models return 429', async () => {
      mockGenerateContent.mockImplementation(async (args) => {
        if (args?.model !== 'gemini-2.5-flash') {
          const err = new Error('RESOURCE_EXHAUSTED');
          throw err;
        }
        return {
          text: JSON.stringify(mockWeatherSummary),
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify(mockWeatherSummary),
                  },
                ],
                role: 'model',
              },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          modelVersion: 'gemini-2.5-flash',
        } as GenerateContentResponse;
      });

      const result = await geminiService.generateWeatherSummary(mockInput);
      expect(result).toEqual(mockWeatherSummary);
      expect(
        mockGenerateContent.mock.calls.map(([args]) => args.model),
      ).toEqual(expectedModelOrder);
    });

    it('should throw error if all models return 429', async () => {
      mockGenerateContent.mockImplementation(async () => {
        const err = Object.assign(new Error('Too Many Requests'), {
          statusCode: 429,
        });
        throw err;
      });

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toThrow('Too Many Requests');
      expect(mockGenerateContent).toHaveBeenCalledTimes(
        expectedModelOrder.length,
      );
      expect(apiLogger.logRequest).toHaveBeenCalledTimes(
        expectedModelOrder.length,
      );
    });

    it.each([
      Object.assign(new Error('This model is experiencing high demand.'), {
        status: 503,
      }),
      { statusCode: 503, message: 'HIGH DEMAND. Please try again later.' },
      new Error('503 UNAVAILABLE: This model is experiencing high demand.'),
    ])(
      'should retry a high-demand 503 once and recover (%j)',
      async (error) => {
        mockGenerateContent.mockRejectedValueOnce(error);

        await expect(
          geminiService.generateWeatherSummary(mockInput),
        ).resolves.toEqual(mockWeatherSummary);
        expect(
          mockGenerateContent.mock.calls.map(([args]) => args.model),
        ).toEqual(['gemini-helium', 'gemini-helium']);
      },
    );

    it('should give each model one retry before falling back on high demand', async () => {
      const error = Object.assign(
        new Error('This model is experiencing high demand.'),
        { status: 503 },
      );
      mockGenerateContent
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error);

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).resolves.toEqual(mockWeatherSummary);
      expect(
        mockGenerateContent.mock.calls.map(([args]) => args.model),
      ).toEqual([
        'gemini-helium',
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-4-hydrogen',
      ]);
    });

    it('should log every retry and fallback with its own response time', async () => {
      const now = jest.spyOn(Date, 'now');
      let time = 1000;
      now.mockImplementation(() => time);
      let call = 0;
      mockGenerateContent.mockImplementation(async () => {
        call++;
        time += call * 100;
        if (call === 1) throw { status: 503, message: 'High demand' };
        if (call === 2)
          throw Object.assign(new Error('Too Many Requests'), { status: 429 });
        return {
          text: JSON.stringify(mockWeatherSummary),
        } as GenerateContentResponse;
      });

      try {
        await expect(
          geminiService.generateWeatherSummary(mockInput, 'auto'),
        ).resolves.toEqual(mockWeatherSummary);
        expect(jest.mocked(apiLogger.logRequest).mock.calls).toEqual([
          [
            'generateWeatherSummary (Gemini - gemini-helium)',
            'POST',
            'error',
            'auto',
            100,
            'High demand',
            'gemini',
          ],
          [
            'generateWeatherSummary (Gemini - gemini-helium)',
            'POST',
            'error',
            'auto',
            200,
            'Too Many Requests',
            'gemini',
          ],
          [
            'generateWeatherSummary (Gemini - gemini-4-hydrogen)',
            'POST',
            'success',
            'auto',
            300,
            undefined,
            'gemini',
          ],
        ]);
      } finally {
        now.mockRestore();
      }
    });

    it('should immediately fall back when the retry returns 429', async () => {
      mockGenerateContent
        .mockRejectedValueOnce(
          Object.assign(new Error('High demand'), { status: 503 }),
        )
        .mockRejectedValueOnce(
          Object.assign(new Error('Too Many Requests'), { status: 429 }),
        );

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).resolves.toEqual(mockWeatherSummary);
      expect(
        mockGenerateContent.mock.calls.map(([args]) => args.model),
      ).toEqual(['gemini-helium', 'gemini-helium', 'gemini-4-hydrogen']);
    });

    it('should stop after retrying every model on persistent high demand', async () => {
      const error = Object.assign(new Error('High demand'), { status: 503 });
      mockGenerateContent.mockRejectedValue(error);

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toBe(error);
      expect(apiLogger.logRequest).toHaveBeenCalledTimes(
        expectedModelOrder.length * 2,
      );
      expect(
        mockGenerateContent.mock.calls.map(([args]) => args.model),
      ).toEqual(expectedModelOrder.flatMap((model) => [model, model]));
    });

    it.each([
      Object.assign(new Error('Service unavailable'), { status: 503 }),
      Object.assign(new Error('High demand'), { status: 500 }),
      Object.assign(new Error('The operation was aborted'), {
        name: 'AbortError',
      }),
      Object.assign(new Error('Invalid timeout'), { status: 400 }),
      new Error('Connection reset'),
    ])('should fail immediately for other errors (%j)', async (error) => {
      mockGenerateContent.mockRejectedValue(error);

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toBe(error);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('should fail immediately on non-429 error', async () => {
      mockGenerateContent.mockImplementation(async () => {
        throw new Error('Some standard API error');
      });

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toThrow('Some standard API error');
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('should handle API error', async () => {
      mockGenerateContent.mockRejectedValueOnce(
        new Error('API Error') as never,
      );

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toThrow('API Error');
    });

    it('should handle invalid API response', async () => {
      jest.spyOn(console, 'error').mockImplementation(jest.fn());
      mockGenerateContent.mockResolvedValueOnce({
        text: 'Invalid JSON',
        candidates: [
          {
            content: {
              parts: [
                {
                  text: 'Invalid JSON',
                },
              ],
              role: 'model',
            },
            finishReason: 'STOP',
            index: 0,
          },
        ],
        modelVersion: 'gemini-helium',
      } as GenerateContentResponse);

      const result = await geminiService.generateWeatherSummary(mockInput);

      // Should return fallback response
      expect(result).toEqual({
        todayOverview:
          'Weather data is available. Check the details below for current conditions.',
        alertSummary: null,
        futureWarnings: null,
        recommendations: [
          'Check the detailed weather information',
          'Stay updated with weather changes',
        ],
        mood: 'neutral',
      });
    });

    it('should throw error when API key is not configured', async () => {
      // Set an invalid API key
      setApiKeys({
        openWeatherMap: 'test_owm_key',
        caiyun: 'test_caiyun_key',
        gemini: '',
      });

      await expect(
        geminiService.generateWeatherSummary(mockInput),
      ).rejects.toThrow('Gemini API key not configured');
    });
  });

  describe('validateApiKey', () => {
    it('should return true for valid api key', async () => {
      mockGenerateContent.mockResolvedValueOnce({} as GenerateContentResponse);
      const result = await geminiService.validateApiKey('valid_key');
      expect(result).toBe(true);
      expect(GoogleGenAI).toHaveBeenCalledWith({
        apiKey: 'valid_key',
        apiVersion: 'v1beta',
      });
      expect(mockGenerateContent).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-helium' }),
      );
    });

    it('should return false for invalid api key', async () => {
      mockGenerateContent.mockRejectedValueOnce(
        new Error('Invalid key') as never,
      );
      const result = await geminiService.validateApiKey('invalid_key');
      expect(result).toBe(false);
    });

    it('should return true if api key validation returns 429', async () => {
      const err = Object.assign(new Error('Rate limit exceeded'), {
        status: 429,
      });
      mockGenerateContent.mockRejectedValueOnce(err as never);
      const result = await geminiService.validateApiKey('rate_limited_key');
      expect(result).toBe(true);
    });
  });
});
