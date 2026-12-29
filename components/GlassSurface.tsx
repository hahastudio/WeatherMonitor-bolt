import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { BlurTargetView, BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import {
  materialFill,
  sceneDim,
  type WeatherTheme,
} from '../utils/weatherTheme';
import {
  SceneOpeningContext,
  SceneActive,
  WeatherScenery,
  type SceneOpening,
} from './WeatherScenery';

const TransparencyContext = createContext(false);
const BackgroundContext = createContext<{
  target: React.RefObject<View | null>;
  frame: AnimatedRef<View>;
  height: number;
} | null>(null);
type GlassViewport = {
  scroll: SharedValue<number>;
  layout: SharedValue<number>;
};
export const GlassViewportContext = createContext<GlassViewport | null>(null);
export const useReducedTransparency = () => useContext(TransparencyContext);

export function glassControlStyles(radius: number, padding: number) {
  return {
    track: { borderRadius: radius, padding },
    // The glass rim is drawn in an absolute layer. Only padding insets the highlight.
    highlight: { borderRadius: Math.max(0, radius - padding) },
  };
}

export function SurfacePreferences({
  children,
}: {
  children: React.ReactNode;
}) {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    if (Platform.OS === 'web') {
      const media = window.matchMedia?.(
        '(prefers-reduced-transparency: reduce)',
      );
      const change = () => setReduced(media?.matches ?? false);
      change();
      media?.addEventListener('change', change);
      return () => media?.removeEventListener('change', change);
    }
    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then((value) => {
        if (active) setReduced(value);
      })
      .catch(() => {
        if (active) setReduced(true);
      });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduced,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return (
    <TransparencyContext.Provider value={reduced}>
      {children}
    </TransparencyContext.Provider>
  );
}

export function WeatherBackdrop({
  theme,
  children,
  showScenery = false,
  railInset = 0,
  cloudCover,
}: React.PropsWithChildren<{
  theme: WeatherTheme;
  showScenery?: boolean;
  railInset?: number;
  cloudCover?: number;
}>) {
  const target = useRef<View | null>(null);
  const frame = useAnimatedRef<View>();
  const [opening, setOpening] = useState<SceneOpening | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const background = useMemo(
    () => ({ target, frame, height: size.height }),
    [frame, size.height],
  );
  return (
    <BackgroundContext.Provider value={background}>
      <SceneOpeningContext.Provider value={setOpening}>
        <View
          ref={frame}
          collapsable={false}
          onLayout={({
            nativeEvent: {
              layout: { width, height },
            },
          }) =>
            setSize((prev) =>
              prev.width === width && prev.height === height
                ? prev
                : { width, height },
            )
          }
          style={{ flex: 1, backgroundColor: theme.sceneTop }}
        >
          <BlurTargetView
            ref={target}
            testID="weather-backdrop"
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
            style={StyleSheet.absoluteFill}
          >
            <LinearGradient
              colors={theme.gradient}
              locations={theme.gradientLocations}
              style={StyleSheet.absoluteFill}
            />
            {showScenery && opening && (
              <WeatherScenery
                theme={theme}
                opening={opening}
                {...size}
                railInset={railInset}
                cloudCover={cloudCover}
              />
            )}
            {theme.isDark && (
              <View
                style={[StyleSheet.absoluteFill, { backgroundColor: sceneDim }]}
              />
            )}
          </BlurTargetView>
          {children}
        </View>
      </SceneOpeningContext.Provider>
    </BackgroundContext.Provider>
  );
}

function DaylightGlass({
  colors,
  locations,
  backdrop,
  skyHeight,
  viewport: { scroll, layout },
}: {
  colors: NonNullable<WeatherTheme['daylightGlass']>;
  locations: WeatherTheme['gradientLocations'];
  backdrop: AnimatedRef<View>;
  skyHeight: number;
  viewport: GlassViewport;
}) {
  const card = useAnimatedRef<View>();
  const [cardHeight, setCardHeight] = useState(0);
  const ready = skyHeight > 0 && cardHeight > 0;
  // Measure both origins together. Native scroll can clamp before the scroll
  // event arrives when a long summary collapses.
  const position = useAnimatedStyle(() => {
    layout.get();
    scroll.get();
    const panel = ready ? measure(card) : null;
    const sky = ready ? measure(backdrop) : null;
    const translateY =
      panel?.height && sky?.height
        ? Math.max(-skyHeight, Math.min(cardHeight, sky.pageY - panel.pageY))
        : -skyHeight;
    return { transform: [{ translateY }] };
  });
  // Extend the first and last stops by a card height each. Scale one
  // viewport-sized gradient about its center so there are no joins between
  // independently sized views and no tall backing bitmap for long summaries.
  const span = skyHeight + 2 * cardHeight;
  const stop = (location: number) => (cardHeight + location * skyHeight) / span;
  return (
    <View
      testID="daylight-glass-frame"
      ref={card}
      collapsable={false}
      onLayout={(event) => setCardHeight(event.nativeEvent.layout.height)}
      style={[
        StyleSheet.absoluteFill,
        !ready && { backgroundColor: colors[2] },
      ]}
    >
      {/* Attach the translation before the first layout update, including on tab return. */}
      <Animated.View style={[{ height: skyHeight }, position]}>
        {ready && (
          <LinearGradient
            testID="daylight-glass"
            colors={colors}
            locations={[
              stop(locations[0]),
              stop(locations[1]),
              stop(locations[2]),
            ]}
            style={[
              StyleSheet.absoluteFill,
              { transform: [{ scaleY: span / skyHeight }] },
            ]}
          />
        )}
      </Animated.View>
    </View>
  );
}

export function GlassSurface({
  theme,
  opaque = false,
  navigation = false,
  style,
  onLayout,
  children,
  ...props
}: ViewProps & {
  theme: WeatherTheme;
  opaque?: boolean;
  navigation?: boolean;
}) {
  const background = useContext(BackgroundContext);
  const viewport = useContext(GlassViewportContext);
  const target = background?.target;
  const reduced = useReducedTransparency();
  const active = useContext(SceneActive);
  const radius = StyleSheet.flatten(style)?.borderRadius ?? 20;
  const filter = navigation ? 'blur(24px)' : 'blur(10px)';
  const webBlur =
    Platform.OS === 'web' &&
    typeof CSS !== 'undefined' &&
    (CSS.supports('backdrop-filter', filter) ||
      CSS.supports('-webkit-backdrop-filter', filter));
  const translucent =
    active &&
    !opaque &&
    !reduced &&
    (Platform.OS === 'ios' ||
      (Platform.OS === 'android' &&
        Number(Platform.Version) >= 31 &&
        !!target) ||
      webBlur);
  // Native blur adds visible grain to the reading surfaces. Composite their
  // tint directly over the sky and reserve native blur for navigation.
  const nativeBlur = translucent && !webBlur && navigation;
  const material = navigation ? theme.navigation : theme.content;
  const intensity = 35;
  // Account for the black overlay in Android's navigation blur.
  const transmission =
    nativeBlur && Platform.OS === 'android'
      ? 1 - Math.floor(((255 * intensity) / 100) * 0.75) / 255
      : 1;
  const fill = translucent
    ? materialFill(material, transmission)
    : theme.surface;
  const daylight =
    translucent &&
    !navigation &&
    theme.daylightGlass &&
    background &&
    viewport ? (
      <DaylightGlass
        colors={theme.daylightGlass}
        locations={theme.gradientLocations}
        backdrop={background.frame}
        skyHeight={background.height}
        viewport={viewport}
      />
    ) : null;
  return (
    <View
      {...props}
      style={[{ borderRadius: radius }, style]}
      onLayout={
        daylight
          ? (event) => {
              // A sibling can move this card without resizing it or the scroll area.
              // Only the outer view receives a layout event for that change.
              viewport?.layout.set((n) => n + 1);
              onLayout?.(event);
            }
          : onLayout
      }
    >
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: radius, overflow: 'hidden' },
        ]}
      >
        {nativeBlur && (
          <BlurView
            testID="glass-blur"
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={intensity}
            tint={
              Platform.OS === 'android'
                ? 'systemChromeMaterialDark'
                : 'systemUltraThinMaterialDark'
            }
            style={StyleSheet.absoluteFill}
          />
        )}
        <View
          testID="glass-fill"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: daylight ? 'transparent' : fill,
              borderRadius: radius,
              borderWidth: 1,
              borderColor: theme.glassBorder,
            },
            translucent &&
              webBlur &&
              ({
                backdropFilter: filter,
                WebkitBackdropFilter: filter,
              } as ViewStyle),
          ]}
        >
          {daylight}
        </View>
      </View>
      {children}
    </View>
  );
}
