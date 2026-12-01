import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

const native = Platform.OS !== 'web';
// reduce motion, read as early as possible (the loader shows before the theme knows)
let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled().then((v) => { reduceMotion = v; }).catch(() => undefined);
if (!native && typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) reduceMotion = true;
const GREEN = '#22C55E';
/** the logo's dark half, a touch lighter than the background so the round shape reads (as on the phone splash) */
const HALF = '#1A2029';
const BG = '#0A0C0F'; // the phone's system splash background, so the hand-over is seamless
const BAR = 200;
const BALL = 22;
const TRAVEL = BAR - BALL;
const HOP = 600; // one bounce
/** while loading, the bar fills fast then slows towards this (it never claims to be done) */
const TRICKLE_TO = 0.85;
const TRICKLE_MS = 6000;
const trickleEase = Easing.bezier(0.1, 0.6, 0.3, 1); // as public/index.html
/** once the app is ready: the bar shoots to the end */
const FINISH_MS = 300;

/**
 * One progress bar for the whole launch, shared by every loader that shows on the way in (the
 * website's page loader, then the app's), so it only ever moves forward.
 */
const progress: { value: Animated.Value | null; run: Animated.CompositeAnimation | null; finishing: boolean; finished: boolean; waiters: (() => void)[] } = {
  value: null, run: null, finishing: false, finished: false, waiters: [],
};

/** Where the website's page loader had got to (0–1) and how long it had been running, if it's on screen. */
function pageLoader(): { at: number; ms: number } | null {
  if (native || typeof document === 'undefined') return null;
  const el = document.querySelector('#md-boot .fill i') as (HTMLElement & { getAnimations?: () => { currentTime: number | null }[] }) | null;
  if (!el) return null;
  const matrix = getComputedStyle(el).transform; // matrix(1, 0, 0, 1, x, 0): x runs from -200 (empty) to -30 (85%)
  const x = matrix && matrix !== 'none' ? Number(matrix.split(',')[4]) : -BAR;
  const ms = Number(el.getAnimations?.()[0]?.currentTime ?? 0);
  return { at: Math.min(TRICKLE_TO, Math.max(0, 1 + (Number.isFinite(x) ? x : -BAR) / BAR)), ms: Number.isFinite(ms) ? ms : 0 };
}

function launchProgress(still: boolean) {
  if (progress.value) return progress.value;
  const from = pageLoader();
  progress.value = new Animated.Value(still ? 0.4 : from?.at ?? 0);
  if (!still) {
    progress.run = Animated.timing(progress.value, {
      toValue: TRICKLE_TO, duration: Math.max(400, TRICKLE_MS - (from?.ms ?? 0)), easing: trickleEase, useNativeDriver: native,
    });
    progress.run.start();
  }
  return progress.value;
}

/** The app is ready: fill the bar to the end, then call `done` (straight away if it's already full). */
export function finishLaunchProgress(done: () => void) {
  if (progress.finished || !progress.value) { done(); return; }
  progress.waiters.push(done);
  if (progress.finishing) return;
  progress.finishing = true;
  progress.run?.stop();
  Animated.timing(progress.value, { toValue: 1, duration: FINISH_MS, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start(() => {
    progress.finished = true;
    progress.waiters.splice(0).forEach((w) => w());
  });
}

/** The round MATCHDAY mark (the same as the app's splash and the website's icons). */
export function RoundMark({ size = 72 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Defs><ClipPath id="md-round"><Circle cx={512} cy={512} r={500} /></ClipPath></Defs>
      <G clipPath="url(#md-round)"><Rect width={1024} height={1024} fill={HALF} /><Rect width={512} height={1024} fill={GREEN} /></G>
      <Path d="M512 270 A242 242 0 0 1 512 754" fill="none" stroke={GREEN} strokeWidth={64} />
      <Path d="M512 270 A242 242 0 0 0 512 754" fill="none" stroke={HALF} strokeWidth={64} />
      <Circle cx={512} cy={512} r={62} fill="#F5F7FA" />
    </Svg>
  );
}

/** A black football with green panel lines. */
function Ball() {
  return (
    <Svg width={BALL} height={BALL} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={10.8} fill="#151A21" stroke={GREEN} strokeWidth={1.4} />
      <Path d="M12 8.4 L15.4 10.9 L14.1 14.9 L9.9 14.9 L8.6 10.9 Z" fill={GREEN} />
      <Path d="M12 8.4 L12 1.6 M15.4 10.9 L21.9 8.8 M14.1 14.9 L18.1 20.5 M9.9 14.9 L5.9 20.5 M8.6 10.9 L2.1 8.8" stroke={GREEN} strokeWidth={1.2} fill="none" />
    </Svg>
  );
}

/**
 * The loading screen: the MATCHDAY mark and a football bouncing along a filling green bar, under a
 * soft floodlight. It looks exactly like the website's instant loader (public/index.html), so the
 * hand-over from one to the other can't be seen. The bar shows real progress: it fills while the app
 * loads and is finished (`finishLaunchProgress`) when the app is ready. Without fonts or theme (it
 * shows before either is ready). With reduce motion on it holds still.
 */
export function BootLoader({ style }: { style?: ViewStyle }) {
  const [still] = useState(() => reduceMotion);
  const [p] = useState(() => launchProgress(still));
  const [hop] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (still) return;
    const bounce = Animated.loop(Animated.sequence([
      Animated.timing(hop, { toValue: 1, duration: HOP / 2, easing: Easing.out(Easing.quad), useNativeDriver: native }),
      Animated.timing(hop, { toValue: 0, duration: HOP / 2, easing: Easing.in(Easing.quad), useNativeDriver: native }),
    ]));
    bounce.start();
    return () => bounce.stop();
  }, [still, hop]);

  // the green fill and the ball both follow the progress; the ball rolls as it goes (three turns for the bar)
  const fillX = p.interpolate({ inputRange: [0, 1], outputRange: [-BAR, 0] });
  const ballX = p.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] });
  const turn = p.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '1080deg'] });
  const ballY = still ? 0 : hop.interpolate({ inputRange: [0, 1], outputRange: [0, -16] });

  return (
    <View style={[StyleSheet.absoluteFill, styles.wrap, style]} accessible accessibilityRole="progressbar" accessibilityLabel="Loading MATCHDAY">
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id="md-flood" cx="50%" cy="0%" rx="70%" ry="45%">
            <Stop offset="0" stopColor={GREEN} stopOpacity={0.16} />
            <Stop offset="1" stopColor={GREEN} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#md-flood)" />
      </Svg>
      <RoundMark />
      <Text style={styles.word}>MATCHDAY</Text>
      <View style={styles.track}>
        <View style={styles.fillClip}>
          <Animated.View style={[styles.fill, { transform: [{ translateX: fillX }] }]} />
        </View>
        <Animated.View style={[styles.roll, { transform: [{ translateX: ballX }, { translateY: ballY }, { rotate: turn }] }]}>
          <Ball />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: BG, alignItems: 'center', justifyContent: 'center', gap: 22, zIndex: 1000 },
  word: { color: '#F4F6F8', fontWeight: '800', fontSize: 20, letterSpacing: 6, marginTop: -6, marginBottom: 30, marginLeft: 6 },
  track: { width: BAR, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)' },
  fillClip: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 3, overflow: 'hidden' },
  fill: { width: BAR, height: 6, backgroundColor: GREEN },
  roll: { position: 'absolute', left: 0, bottom: 6, width: BALL, height: BALL },
});
