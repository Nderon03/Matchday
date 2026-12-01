import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

const native = Platform.OS !== 'web';
const GREEN = '#22C55E';
/** the logo's dark half, a touch lighter than the background so the round shape reads (as on the phone splash) */
const HALF = '#1A2029';
const BG = '#0A0C0F'; // the phone's system splash background, so the hand-over is seamless
const BAR = 200;
const BALL = 22;
const TRAVEL = BAR - BALL;
const CYCLE = 1800; // one pass along the bar (as public/index.html)
const HOP = 600; // one bounce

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
 * hand-over from one to the other can't be seen. Without fonts or theme (it shows before either is
 * ready). With reduce motion on it holds still.
 */
export function BootLoader({ style }: { style?: ViewStyle }) {
  const [pass] = useState(() => new Animated.Value(0));
  const [hop] = useState(() => new Animated.Value(0));
  const [spin] = useState(() => new Animated.Value(0));
  const [still, setStill] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setStill(v)).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (still) return;
    const loops = [
      Animated.loop(Animated.timing(pass, { toValue: 1, duration: CYCLE, easing: Easing.linear, useNativeDriver: native })),
      Animated.loop(Animated.sequence([
        Animated.timing(hop, { toValue: 1, duration: HOP / 2, easing: Easing.out(Easing.quad), useNativeDriver: native }),
        Animated.timing(hop, { toValue: 0, duration: HOP / 2, easing: Easing.in(Easing.quad), useNativeDriver: native }),
      ])),
      Animated.loop(Animated.timing(spin, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: native })),
    ];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [still, pass, hop, spin]);

  // the ball rolls to the end in the first 88% of a pass, then ball and fill fade and it starts again
  const along = still ? 0.6 : pass.interpolate({ inputRange: [0, 0.88, 1], outputRange: [0, 1, 1] });
  const fade = still ? 1 : pass.interpolate({ inputRange: [0, 0.88, 1], outputRange: [1, 1, 0] });
  const ballX = typeof along === 'number' ? along * TRAVEL : along.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] });
  const fillX = typeof along === 'number' ? (along - 1) * BAR : along.interpolate({ inputRange: [0, 1], outputRange: [-BAR, 0] });
  const ballY = still ? 0 : hop.interpolate({ inputRange: [0, 1], outputRange: [0, -16] });
  const turn = still ? '0deg' : spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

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
          <Animated.View style={[styles.fill, { opacity: fade, transform: [{ translateX: fillX }] }]} />
        </View>
        <Animated.View style={[styles.roll, { opacity: fade, transform: [{ translateX: ballX }, { translateY: ballY }, { rotate: turn }] }]}>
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
