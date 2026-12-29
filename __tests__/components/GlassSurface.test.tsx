import React from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text } from 'react-native';
import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';
import { useSharedValue } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import {
  GlassSurface,
  GlassViewportContext,
  SurfacePreferences,
  WeatherBackdrop,
} from '../../components/GlassSurface';
import { defaultTheme, getTheme, materialFill } from '../../utils/weatherTheme';

const bounds = (pageY: number, height: number) => ({
  pageY,
  height,
  pageX: 0,
  x: 0,
  y: 0,
  width: 360,
});

function setHeight(id: string, height: number) {
  fireEvent(screen.getByTestId(id, { includeHiddenElements: true }), 'layout', {
    nativeEvent: { layout: bounds(0, height) },
  });
}

it('realigns a card that moves after a summary refresh without resizing the scroll area', () => {
  const { result } = renderHook(() => ({
    scroll: useSharedValue(0),
    layout: useSharedValue(0),
  }));
  const onLayout = jest.fn();
  render(
    <WeatherBackdrop theme={defaultTheme}>
      <GlassViewportContext.Provider value={result.current}>
        <GlassSurface
          theme={defaultTheme}
          testID="details"
          onLayout={onLayout}
        />
      </GlassViewportContext.Provider>
    </WeatherBackdrop>,
  );
  const details = screen.getByTestId('details');
  const moveTo = (y: number) =>
    fireEvent(details, 'layout', {
      nativeEvent: { layout: { x: 16, y, width: 350, height: 300 } },
    });
  moveTo(440);
  const before = result.current.layout.get();
  moveTo(560);
  expect(onLayout).toHaveBeenCalledTimes(2);
  expect(result.current.layout.get()).toBeGreaterThan(before);
});

it('uses the daylight sky stops only for translucent reading cards', () => {
  function Pane({ night = false, opaque = false }) {
    const theme = getTheme('clouds', false, night);
    const scroll = useSharedValue(0);
    const layout = useSharedValue(0);
    return (
      <WeatherBackdrop theme={theme}>
        <GlassViewportContext.Provider value={{ scroll, layout }}>
          <GlassSurface theme={theme} opaque={opaque}>
            <Text>Forecast</Text>
          </GlassSurface>
          <GlassSurface theme={theme} navigation>
            <Text>Weather</Text>
          </GlassSurface>
        </GlassViewportContext.Provider>
      </WeatherBackdrop>
    );
  }
  const view = render(<Pane />);
  const frame = screen.getByTestId('daylight-glass-frame', {
    includeHiddenElements: true,
  });
  const daylight = () =>
    screen.queryByTestId('daylight-glass', { includeHiddenElements: true });
  setHeight('daylight-glass-frame', 150);
  expect(frame).toHaveStyle({
    backgroundColor: materialFill(getTheme('clouds').content),
  });
  expect(daylight()).toBeNull();
  setHeight('weather-backdrop', 780);
  const gradients = view
    .UNSAFE_getAllByType(LinearGradient)
    .filter((g) => g.props.testID === 'daylight-glass');
  expect(gradients).toHaveLength(1);
  expect(gradients[0].props.colors).toEqual(getTheme('clouds').daylightGlass);
  view.rerender(<Pane opaque />);
  expect(daylight()).toBeNull();
  view.rerender(<Pane night />);
  expect(daylight()).toBeNull();
});

it('keeps the daylight tint on a collapsed card while the reported scroll offset is still at its old end', () => {
  const measure = jest.spyOn(Reanimated, 'measure');
  function Card() {
    const scroll = useSharedValue(2800);
    const layout = useSharedValue(0);
    return (
      <WeatherBackdrop theme={defaultTheme}>
        <GlassViewportContext.Provider value={{ scroll, layout }}>
          <GlassSurface theme={defaultTheme} />
        </GlassViewportContext.Provider>
      </WeatherBackdrop>
    );
  }
  try {
    const view = render(<Card />);
    const skyHeight = 780;
    const skyTop = 24;
    setHeight('weather-backdrop', skyHeight);
    for (const [pageY, height] of [
      [-2500, 3100],
      [160, 148],
    ]) {
      measure
        .mockReturnValueOnce(bounds(pageY, height))
        .mockReturnValueOnce(bounds(skyTop, skyHeight));
      setHeight('daylight-glass-frame', height);
      const gradient = view
        .UNSAFE_getAllByType(LinearGradient)
        .find((g) => g.props.testID === 'daylight-glass')!;
      const layer = StyleSheet.flatten(gradient.parent!.props.style);
      const { translateY } = layer.transform[0];
      expect(layer.height).toBe(skyHeight);
      expect(translateY).toBe(skyTop - pageY);
      const { scaleY } = StyleSheet.flatten(gradient.props.style).transform[0];
      const span = layer.height * scaleY;
      const top = (layer.height - span) / 2 + translateY;
      expect(top).toBeLessThanOrEqual(0);
      expect(top + span).toBeGreaterThanOrEqual(height);
      // The scaled stops must still line up with the sky in screen coordinates.
      defaultTheme.gradientLocations.forEach((location, i) => {
        expect(pageY + top + gradient.props.locations[i] * span).toBeCloseTo(
          skyTop + location * skyHeight,
        );
      });
    }
  } finally {
    measure.mockRestore();
  }
});

it('uses an opaque surface when reduced transparency is requested, keeping text opaque', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
    .mockResolvedValue(true);
  render(
    <SurfacePreferences>
      <GlassSurface theme={defaultTheme}>
        <Text>Forecast values</Text>
      </GlassSurface>
    </SurfacePreferences>,
  );
  await waitFor(() =>
    expect(
      screen.getByTestId('glass-fill', { includeHiddenElements: true }),
    ).toHaveStyle({
      backgroundColor: defaultTheme.surface,
    }),
  );
  expect(
    screen.queryByTestId('glass-blur', { includeHiddenElements: true }),
  ).toBeNull();
  expect(screen.getByText('Forecast values')).not.toHaveStyle({
    opacity: 0.72,
  });
  jest.restoreAllMocks();
});
it('provides an opaque dense-chart surface in both appearances', () => {
  const view = render(
    <GlassSurface theme={defaultTheme} opaque>
      <Text>Chart</Text>
    </GlassSurface>,
  );
  expect(
    screen.getByTestId('glass-fill', { includeHiddenElements: true }),
  ).toHaveStyle({
    backgroundColor: '#35779B',
  });
  view.rerender(
    <GlassSurface theme={getTheme('clear', true)} opaque>
      <Text>Chart</Text>
    </GlassSurface>,
  );
  expect(
    screen.getByTestId('glass-fill', { includeHiddenElements: true }),
  ).toHaveStyle({
    backgroundColor: getTheme('clear', true).surface,
  });
});

it('uses a smooth tint for Android reading cards and retains navigation blur on supported versions', () => {
  const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  const version = Object.getOwnPropertyDescriptor(Platform, 'Version')!;
  const night = getTheme('clear', false, true);
  const surfaces = (theme = night, railInset = 0) => (
    <WeatherBackdrop theme={theme} railInset={railInset} showScenery>
      <GlassSurface theme={theme}>
        <Text>Content</Text>
      </GlassSurface>
      <GlassSurface theme={theme} navigation>
        <Text>Navigation</Text>
      </GlassSurface>
    </WeatherBackdrop>
  );
  try {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });
    Object.defineProperty(Platform, 'Version', {
      configurable: true,
      value: 31,
    });
    const view = render(surfaces());
    const blur = screen.getByTestId('glass-blur', {
      includeHiddenElements: true,
    });
    expect(blur.props.intensity).toBe(35);
    expect(blur.props.blurTarget).toBeDefined();
    expect(blur.props.blurMethod).toBe('dimezisBlurViewSdk31Plus');
    expect(
      screen.getAllByTestId('glass-fill', { includeHiddenElements: true })[0],
    ).toHaveStyle({ backgroundColor: materialFill(night.content) });
    expect(
      screen.getAllByTestId('weather-backdrop', {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1);
    view.rerender(surfaces(defaultTheme));
    expect(
      screen.getAllByTestId('glass-blur', { includeHiddenElements: true }),
    ).toHaveLength(1);
    expect(
      screen.getAllByTestId('glass-fill', { includeHiddenElements: true })[0],
    ).toHaveStyle({
      backgroundColor: materialFill(defaultTheme.content),
    });
    for (const wideTheme of [
      getTheme('clouds'),
      getTheme('thunderstorm', true, true),
    ]) {
      view.rerender(surfaces(wideTheme, 76));
      expect(
        screen.getAllByTestId('glass-blur', { includeHiddenElements: true }),
      ).toHaveLength(1);
      expect(
        screen.getAllByTestId('glass-fill', { includeHiddenElements: true })[0],
      ).toHaveStyle({
        backgroundColor: materialFill(wideTheme.content),
      });
    }
    Object.defineProperty(Platform, 'Version', {
      configurable: true,
      value: 30,
    });
    view.rerender(surfaces(defaultTheme));
    expect(
      screen.queryByTestId('glass-blur', { includeHiddenElements: true }),
    ).toBeNull();
    for (const fill of screen.getAllByTestId('glass-fill', {
      includeHiddenElements: true,
    }))
      expect(fill).toHaveStyle({ backgroundColor: defaultTheme.surface });
  } finally {
    Object.defineProperty(Platform, 'OS', os);
    Object.defineProperty(Platform, 'Version', version);
  }
});
