/**
 * Skeleton loaders for the phone (Dec 2026) — the web's components/ui/Skeleton.
 *
 * While a screen's data is on its way, the screen shows the SHAPE of what is
 * coming — rows where the list will be, tiles where the figures will be — so
 * nothing jumps when it arrives, and a blank screen with a spinner in the
 * middle is never the first thing anyone sees.
 *
 *   <SkelRows rows={6} />        a list: a round mark, two lines, a pill
 *   <SkelCards count={3} />      cards: a title and two lines each
 *   <SkelTiles count={4} />      figure tiles, two to a row
 *   <SkelPage />                 tiles, then a list — a whole module screen
 *   <SkelDetail />               a header block and labelled lines
 *   <SkelLines lines={3} />      a few lines of text, inside something small
 *   <SkelBox w={120} h={14} />   one block, for a shape of your own
 *   <SkelLoader shape="page" />  whichever of the above fits the room it is given
 *
 * All blocks breathe together (one shared animation, on the native driver),
 * and stand still when the phone is set to reduce motion. To a screen reader
 * a skeleton is one thing that says "Loading" — its blocks are not read.
 *
 * A spinner is still right INSIDE a button, or for a few seconds of work the
 * person just asked for; it is not a way to show a screen that has not loaded.
 */
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { DimensionValue, StyleProp, ViewStyle } from 'react-native';

const BLOCK = '#E4E7EE';

/* ── One pulse for every block on screen ─────────────────────────────────── */

const pulse = new Animated.Value(1);
let running: Animated.CompositeAnimation | null = null;
let mounted = 0;
let still = false;                     // the phone asks for reduced motion

AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { still = !!v; if (still) stop(); }).catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => { still = !!v; if (still) stop(); else if (mounted) start(); });

function start() {
  if (running || still) return;
  const native = Platform.OS !== 'web';
  running = Animated.loop(Animated.sequence([
    Animated.timing(pulse, { toValue: 0.45, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
    Animated.timing(pulse, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
  ]));
  running.start();
}
function stop() {
  if (running) { running.stop(); running = null; }
  pulse.setValue(1);
}

/** Keeps the shared pulse going while at least one skeleton is on screen. */
function usePulse() {
  useEffect(() => {
    mounted += 1;
    start();
    return () => { mounted -= 1; if (mounted <= 0) { mounted = 0; stop(); } };
  }, []);
}

/* ── The block ───────────────────────────────────────────────────────────── */

export function SkelBox({ w = '100%', h = 12, r = 6, style }: {
  w?: DimensionValue; h?: DimensionValue; r?: number; style?: StyleProp<ViewStyle>;
}) {
  usePulse();
  return <Animated.View style={[{ width: w, height: h, borderRadius: r, backgroundColor: BLOCK, opacity: pulse }, style]} />;
}

/** One thing to a screen reader: "Loading". The blocks inside are decoration. */
function Frame({ label = 'Loading', style, children }: { label?: string; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  return (
    <View style={style} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} aria-busy>
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {children}
      </View>
    </View>
  );
}

/* ── Shapes ──────────────────────────────────────────────────────────────── */

const WIDTHS = ['72%', '58%', '80%', '64%', '76%', '52%', '68%', '60%'] as const;

export function SkelLines({ lines = 3, label, style }: { lines?: number; label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Frame label={label} style={style}>
      <View style={{ gap: 10, paddingVertical: 4 }}>
        {Array.from({ length: lines }, (_, i) => <SkelBox key={i} w={WIDTHS[(i + 2) % WIDTHS.length]} h={12} />)}
      </View>
    </Frame>
  );
}

export function SkelRows({ rows = 5, avatar = true, card = true, label, style }: {
  rows?: number; avatar?: boolean; card?: boolean; label?: string; style?: StyleProp<ViewStyle>;
}) {
  return (
    <Frame label={label} style={style}>
      <View style={card ? sk.card : null}>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={[sk.row, i > 0 && sk.line]}>
            {avatar ? <SkelBox w={36} h={36} r={18} /> : null}
            <View style={{ flex: 1, gap: 8 }}>
              <SkelBox w={WIDTHS[i % WIDTHS.length]} h={13} />
              <SkelBox w={WIDTHS[(i + 3) % WIDTHS.length]} h={10} />
            </View>
            <SkelBox w={54} h={22} r={11} />
          </View>
        ))}
      </View>
    </Frame>
  );
}

export function SkelCards({ count = 3, label, style }: { count?: number; label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Frame label={label} style={style}>
      <View style={{ gap: 12 }}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[sk.card, { padding: 14, gap: 10 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <SkelBox w={34} h={34} r={10} />
              <View style={{ flex: 1, gap: 7 }}>
                <SkelBox w={WIDTHS[i % WIDTHS.length]} h={14} />
                <SkelBox w="40%" h={10} />
              </View>
            </View>
            <SkelBox w="92%" h={11} />
            <SkelBox w={WIDTHS[(i + 4) % WIDTHS.length]} h={11} />
          </View>
        ))}
      </View>
    </Frame>
  );
}

export function SkelTiles({ count = 4, label, style }: { count?: number; label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Frame label={label} style={style}>
      <View style={sk.tiles}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[sk.card, sk.tile, count % 2 === 1 && i === count - 1 && { flexBasis: '100%' }]}>
            <SkelBox w={30} h={30} r={9} />
            <SkelBox w="46%" h={18} style={{ marginTop: 10 }} />
            <SkelBox w="70%" h={10} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>
    </Frame>
  );
}

/** A whole module screen that has not loaded: figures on top, a list under them. */
export function SkelPage({ tiles = 4, rows = 5, label, style }: { tiles?: number; rows?: number; label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Frame label={label} style={style}>
      <View style={{ gap: 12 }}>
        {tiles ? (
          <View style={sk.tiles}>
            {Array.from({ length: tiles }, (_, i) => (
              <View key={i} style={[sk.card, sk.tile, tiles % 2 === 1 && i === tiles - 1 && { flexBasis: '100%' }]}>
                <SkelBox w={30} h={30} r={9} />
                <SkelBox w="46%" h={18} style={{ marginTop: 10 }} />
                <SkelBox w="70%" h={10} style={{ marginTop: 8 }} />
              </View>
            ))}
          </View>
        ) : null}
        <View style={sk.card}>
          <View style={{ padding: 14, paddingBottom: 6 }}><SkelBox w="38%" h={14} /></View>
          {Array.from({ length: rows }, (_, i) => (
            <View key={i} style={[sk.row, i > 0 && sk.line]}>
              <SkelBox w={36} h={36} r={18} />
              <View style={{ flex: 1, gap: 8 }}>
                <SkelBox w={WIDTHS[i % WIDTHS.length]} h={13} />
                <SkelBox w={WIDTHS[(i + 3) % WIDTHS.length]} h={10} />
              </View>
              <SkelBox w={54} h={22} r={11} />
            </View>
          ))}
        </View>
      </View>
    </Frame>
  );
}

/** One record: who or what it is, then its labelled facts. */
export function SkelDetail({ facts = 6, label, style }: { facts?: number; label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Frame label={label} style={style}>
      <View style={{ gap: 12 }}>
        <View style={[sk.card, { padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }]}>
          <SkelBox w={56} h={56} r={28} />
          <View style={{ flex: 1, gap: 9 }}>
            <SkelBox w="62%" h={16} />
            <SkelBox w="44%" h={11} />
          </View>
        </View>
        <View style={[sk.card, { padding: 16, gap: 16 }]}>
          {Array.from({ length: facts }, (_, i) => (
            <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
              <SkelBox w="30%" h={11} />
              <SkelBox w={WIDTHS[(i + 5) % WIDTHS.length] === '80%' ? '44%' : '36%'} h={11} />
            </View>
          ))}
        </View>
      </View>
    </Frame>
  );
}

export type SkelShape = 'lines' | 'rows' | 'cards' | 'page' | 'detail';

/**
 * The skeleton that stands wherever a loader used to (the kits' LoaderView /
 * Loading). It looks at the room it was given: a few lines in something
 * narrow, the named shape otherwise — and when nothing is around it (it is the
 * first thing on a bare screen) it brings the screen's own margin with it.
 */
export function SkelLoader({ shape = 'rows', label, style }: { shape?: SkelShape; label?: string; style?: StyleProp<ViewStyle> }) {
  const win = useWindowDimensions().width;
  const [width, setWidth] = useState(0);
  const bare = width > 0 && width >= win - 1;
  const kind: SkelShape = width && width < 200 ? 'lines' : shape;
  return (
    <View style={[sk.loader, bare && sk.bare, style]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {!width ? <View style={{ height: kind === 'lines' ? 60 : 300 }} />
        : kind === 'lines' ? <SkelLines label={label} />
          : kind === 'cards' ? <SkelCards label={label} />
            : kind === 'page' ? <SkelPage label={label} />
              : kind === 'detail' ? <SkelDetail label={label} />
                : <SkelRows label={label} />}
    </View>
  );
}

const sk = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#EEF0F4', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  line: { borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexGrow: 1, flexBasis: '45%', padding: 14 },
  loader: { alignSelf: 'stretch', width: '100%' },
  bare: { padding: 14 },
});
