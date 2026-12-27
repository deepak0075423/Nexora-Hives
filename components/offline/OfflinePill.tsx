/**
 * The connection mark, over every screen (Dec 2026) — only while there is
 * something to say:
 *
 *   Offline                     the server cannot be reached; screens show what this device kept
 *   Offline · 2 waiting         …and changes saved here are waiting to be sent
 *   Sending 2…                  back online, the waiting changes are going out
 *   1 needs you                 a change the server refused, or one someone else overtook
 *   All changes sent            said once, for a few seconds
 *
 * Always a word with the colour. Pressing it opens Offline & Sync
 * (app/modules/sync.tsx). It floats above the tab bar and takes no room, so no
 * screen moves when the connection comes and goes. It never says "saved" about
 * something the server has not confirmed.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/contexts/AuthContext';
import useOffline from '@/offline/useOffline';
import { summary, TONES } from './words';

export default function OfflinePill() {
  const s = useOffline();
  const { user } = useAuth();
  const router = useRouter();
  const segments = useSegments() as string[];
  const insets = useSafeAreaInsets();
  const [done, setDone] = useState(false);
  const wasBusy = useRef(false);
  const fade = useRef(new Animated.Value(0)).current;

  // "All changes sent" — said once, briefly, when a queue that was waiting empties.
  useEffect(() => {
    const busy = s.waiting > 0;
    if (wasBusy.current && !busy && s.online && !s.failed && !s.conflicts) {
      setDone(true);
      const t = setTimeout(() => setDone(false), 4000);
      wasBusy.current = busy;
      return () => clearTimeout(t);
    }
    wasBusy.current = busy;
    return undefined;
  }, [s.waiting, s.online, s.failed, s.conflicts]);

  const now = summary(s);
  const text = now.short || (done ? 'All changes sent' : '');
  // Nobody signed in: the sign-in screen says what it has to itself. On the sync screen it would point at itself.
  const hidden = !user || !text || (segments[0] === 'modules' && segments[1] === 'sync') || segments[0] === '(auth)';

  useEffect(() => {
    Animated.timing(fade, { toValue: hidden ? 0 : 1, duration: 180, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [hidden, fade]);

  if (hidden) return null;
  const tone = TONES[now.tone];
  const bottomPad = Math.max(insets.bottom, 8);
  const bottom = (segments[0] === '(tabs)' ? 56 + bottomPad : bottomPad) + 10;
  const full = now.short ? now.text : 'All changes sent';
  return (
    <View pointerEvents="box-none" style={[st.wrap, { bottom }]}>
      <Animated.View style={{ opacity: fade }}>
        <TouchableOpacity activeOpacity={0.85} onPress={() => router.push('/modules/sync' as any)}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          accessibilityRole="button" accessibilityLabel={`${full}. Open Offline and Sync`}
          style={[st.pill, { backgroundColor: tone.solid }]}>
          <Ionicons name={now.icon as any} size={16} color="#fff" />
          <Text style={st.text} numberOfLines={1} accessibilityLiveRegion="polite">{text}</Text>
          <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.75)" />
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 34, maxWidth: 300,
    paddingLeft: 12, paddingRight: 9, borderRadius: 999,
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.22, shadowRadius: 10, elevation: 6,
  },
  text: { color: '#fff', fontSize: 13, fontWeight: '700', letterSpacing: 0.1 },
});
