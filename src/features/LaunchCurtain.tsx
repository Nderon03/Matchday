import React, { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet } from 'react-native';
import { useAuth } from '@/providers/AuthProvider';
import { useFirstScreenShown } from '@/lib/firstScreen';
import { BootLoader, finishLaunchProgress } from './BootLoader';

const native = Platform.OS !== 'web';
/** phone: a moment for the bar to be seen moving, so a quick launch never just flickers */
const MIN_MS = native ? 500 : 0;
/** whatever happens, never hold the app up longer than this */
const MAX_MS = 6000;

/**
 * Opening the app or website: the loading screen (the MATCHDAY mark and a football bouncing along a
 * filling bar) stays until the app has checked your login and the first screen has drawn; then the
 * bar fills to the end and it fades away. On the website it carries on seamlessly from the identical loader the page shows
 * while its code downloads (public/index.html).
 */
export function LaunchCurtain() {
  const { initialising } = useAuth();
  const screenShown = useFirstScreenShown();
  const [fade] = useState(() => new Animated.Value(1));
  const [gone, setGone] = useState(false);
  const [minDone, setMinDone] = useState(MIN_MS === 0);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const a = MIN_MS ? setTimeout(() => setMinDone(true), MIN_MS) : null;
    const b = setTimeout(() => setTimedOut(true), MAX_MS);
    return () => { if (a) clearTimeout(a); clearTimeout(b); };
  }, []);
  const ready = timedOut || (minDone && !initialising && screenShown);
  useEffect(() => {
    if (gone || !ready) return;
    // the bar always finishes (shooting to the end), then the loader fades into the app
    finishLaunchProgress(() => {
      Animated.timing(fade, { toValue: 0, duration: native ? 280 : 200, easing: Easing.in(Easing.cubic), useNativeDriver: native }).start(() => setGone(true));
    });
  }, [gone, ready, fade]);
  if (gone) return null;
  return (
    <Animated.View pointerEvents={ready ? 'none' : 'auto'} style={[StyleSheet.absoluteFill, { opacity: fade, zIndex: 1000 }]}>
      <BootLoader />
    </Animated.View>
  );
}
