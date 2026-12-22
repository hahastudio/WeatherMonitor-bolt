import '@testing-library/jest-native/extend-expect';

jest.mock('expo-blur', () => ({
  BlurView: require('react-native').View,
  BlurTargetView: require('react-native').View,
}));
import mockAsyncStorage from '@react-native-async-storage/async-storage/jest/async-storage-mock';
import fetchMock from 'jest-fetch-mock';

jest.mock('react-native-reanimated', () => ({
  ...require('react-native-reanimated/mock'),
  useReducedMotion: jest.fn(() => false),
}));

jest.mock('react-native-worklets', () => ({
  ...require('react-native-worklets/src/mock'),
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
}));

// Mock AsyncStorage
jest.mock('@react-native-async-storage/async-storage', () => mockAsyncStorage);

// Mock react-native-background-fetch
jest.mock('react-native-background-fetch', () => {
  return {
    NETWORK_TYPE_NONE: 0,
    NETWORK_TYPE_ANY: 1,
    STATUS_AVAILABLE: 2,
    configure: jest.fn().mockResolvedValue(2),
    scheduleTask: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    finish: jest.fn(),
    status: jest.fn(),
  };
});

// Mock expo-location
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(() =>
    Promise.resolve({ status: 'granted' }),
  ),
  getCurrentPositionAsync: jest.fn(() =>
    Promise.resolve({ coords: { latitude: 37.7749, longitude: -122.4194 } }),
  ),
}));

// Mock expo-notifications
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
}));

// Initialize fetch mock
fetchMock.enableMocks();
(global as any).fetch = fetchMock;

(global as any).__ExpoImportMetaRegistry = {};
