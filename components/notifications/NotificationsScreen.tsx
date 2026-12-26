import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, StyleSheet, ActivityIndicator, RefreshControl,
  TouchableOpacity, Alert, Modal, Pressable,
} from 'react-native';
import { TextInput } from '@/components/ui/TextInput';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Colors, Spacing, Radius, Typography } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useNotifications } from '@/contexts/NotificationContext';
import * as notifApi from '@/api/notifications.api';
import { notificationPath, hasTarget } from '@/utils/notificationLink';
import { viewYear } from '@/utils/yearView';
import {
  FilterChips, KINDS, NotifRow, PRIORITIES, READ_STATES, SORTS,
  type Receipt, audienceOf, fullWhen, moduleIcon, named, plain, timeAgo,
} from './parts';

/**
 * Notifications — one screen, every role, both routes.
 *
 * A mailbox in three boxes: **Inbox** is everything that has reached this
 * account and not been put away, **Archived** is what has, and **Sent** is what
 * this account has sent. The mobile half of
 * school-frontend/src/pages/shared/Notifications.jsx, and the same decisions:
 *
 *  • Every filter is a server parameter. An account a year old has thousands of
 *    receipts, and narrowing only the twenty already fetched answers a
 *    different question than the one asked.
 *  • Sending is the only structural difference between roles — a student has no
 *    way to send one, so they get no Sent tab to leave empty.
 *  • Delete removes this reader's receipt, never the notification, which is one
 *    row shared with everybody else who received it.
 *
 * Rendered by both `app/(tabs)/notifications.tsx` and `app/modules/alerts.tsx`,
 * which were two near-identical screens before this.
 */

type Box = 'inbox' | 'sent' | 'archived';

/** Rows fetched at a time; "Show more" adds the next lot below. */
const PAGE = 30;

const CAN_SEND = ['teacher', 'admin', 'super-admin'];

const EMPTY_FILTERS = { module: '', priority: '', kind: '', read: '', sort: 'newest' };

/** The year the header's switcher is on, by name; '' on the running one. */
const otherYear = (res: any): string =>
  (viewYear() ? (res?.years ?? []).find((y: any) => y._id === res.year)?.name ?? '' : '');

export default function NotificationsScreen() {
  const { user } = useAuth();
  const router   = useRouter();
  const insets   = useSafeAreaInsets();
  const { refreshUnread, lastEventAt } = useNotifications();

  const role    = String(user?.role ?? 'student');
  const canSend = CAN_SEND.includes(role);

  // `receipt`: arriving from a push or a deep link (below). `tab`: the admin
  // home's Announcements opens the box those are in.
  const { receipt: openReceiptId, tab: askedTab } = useLocalSearchParams<{ receipt?: string; tab?: string }>();

  const [tab,     setTab]     = useState<Box>(askedTab === 'sent' && canSend ? 'sent' : 'inbox');
  const [rows,    setRows]    = useState<Receipt[]>([]);
  const [sent,    setSent]    = useState<any[]>([]);
  const [boxes,   setBoxes]   = useState({ inbox: 0, unread: 0, archived: 0, sent: 0 });
  const [modules, setModules] = useState<{ value: string; label: string }[]>([]);
  const [yearName, setYearName] = useState('');   // the header's year, while that is another one
  const [loading,    setLoading]    = useState(true);
  const [failed,     setFailed]     = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy,       setBusy]       = useState(false);

  const [search,  setSearch]  = useState('');
  const [term,    setTerm]    = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sortOpen,  setSortOpen]  = useState(false);

  const [selecting, setSelecting] = useState(false);
  const [picked,    setPicked]    = useState<string[]>([]);
  const [detail,    setDetail]    = useState<Receipt | null>(null);

  // A request per keystroke is a request per keystroke; wait for a pause.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const isSent = tab === 'sent';
  const onScreen = isSent ? sent.length : rows.length;
  // How many filters narrow the list; the sort does not.
  const activeFilters = useMemo(
    () => Object.keys(EMPTY_FILTERS).filter(
      (k) => k !== 'sort' && (filters as any)[k] !== (EMPTY_FILTERS as any)[k]).length,
    [filters],
  );

  // Only the latest list asked for is shown: on a slow line the answer to a
  // search since cleared, or to the tab just left, landed on top of the new one.
  const asked = useRef(0);
  const shown = useRef('');   // which list the rows on screen are of
  const pages = useRef(1);    // how many lots of PAGE are on screen
  const [total, setTotal] = useState(0);
  const [more,  setMore]  = useState(false);   // the next lot is on its way
  // Every lot on screen again, not only the first: re-reading after one was
  // archived would otherwise fold the list back to its first thirty. One that
  // slid from one lot into the next in between is kept once.
  const readLots = useCallback(async (read: (page: number) => Promise<any>, count: number) => {
    const lots = await Promise.all(Array.from({ length: count }, (_, i) => read(i + 1)));
    const seenIds = new Set<string>();
    const all = lots.flatMap((l) => (Array.isArray(l?.data) ? l.data : []))
      .filter((r: any) => !seenIds.has(r._id) && !!seenIds.add(r._id));
    return { head: lots[0], all };
  }, []);
  const load = useCallback(async (extra = 0) => {
    const turn = ++asked.current;
    const list = JSON.stringify([tab, term, filters]);
    // Counted from the start: one arriving while the next lot is on its way reads
    // the list again, and that reading has to bring the lot as well.
    const count = shown.current === list ? pages.current + extra : 1;
    pages.current = count;
    try {
      if (isSent) {
        const { head: res, all } = await readLots(
          (page) => notifApi.getSent({ q: term || undefined, page, limit: PAGE }), count);
        if (turn !== asked.current) return;
        setSent(all); setTotal(res?.total ?? all.length);
        if (res?.boxes) setBoxes(res.boxes);
        setYearName(otherYear(res));
        shown.current = list; setFailed(false);
        return;
      }
      const { head: res, all } = await readLots((page) => notifApi.getAllNotifs({
        box: tab, q: term || undefined, page, limit: PAGE,
        module:   filters.module   || undefined,
        priority: filters.priority || undefined,
        kind:     filters.kind     || undefined,
        read:     filters.read     || undefined,
        sort:     filters.sort,
      }), count);
      if (turn !== asked.current) return;
      setRows(all); setTotal(res?.total ?? all.length);
      // Counted over the whole mailbox, never the filter, so a search does not
      // make "Inbox 3" drop to zero.
      if (res?.boxes) setBoxes(res.boxes);
      if (res?.modules?.length) setModules(res.modules);
      setYearName(otherYear(res));
      shown.current = list; setFailed(false);
    } catch {
      // Re-reading the list on screen: it keeps what it had. Any other would
      // show the last tab's rows under this one.
      if (turn === asked.current && shown.current !== list) setFailed(true);
      else if (turn === asked.current && extra) { pages.current = count - extra; Alert.alert('That did not work', 'Check your connection and try again.'); }
    } finally { if (turn === asked.current) { setLoading(false); setRefreshing(false); setMore(false); } }
  }, [isSent, tab, term, filters, readLots]);

  // Another box, search or filter is another list: what was ticked in the last
  // one is let go — the bin above went on to delete rows no longer in sight.
  useEffect(() => { setSelecting(false); setPicked([]); setLoading(true); load(); }, [load]);

  // Always the list on screen by then: an action can finish after the reader has
  // gone on to another box or search, and re-reading the one it was started from
  // put that list's rows under this one's name.
  const reload = useRef(load);
  reload.current = load;

  // A notification arriving while this screen is open belongs at the top of it,
  // not behind a pull-to-refresh. `lastEventAt` bumps on every live event.
  useEffect(() => { if (lastEventAt) reload.current(); }, [lastEventAt]);

  // Back from the send screen, or from what a notification was about: this one
  // stayed as it was underneath, without the one just sent.
  const seen = useRef(false);
  const inFront = useRef(false);   // no other screen on top of this one
  useFocusEffect(useCallback(() => {
    if (seen.current) reload.current();
    seen.current = true;
    inFront.current = true;
    return () => { inFront.current = false; };
  }, []));

  const onRefresh = () => { setRefreshing(true); load(); refreshUnread(); };

  // These are done with: let go, closed if one was open, and shown as they now
  // are — read, or gone from this box — whatever becomes of reading the list
  // again on a poor line. What the reader has opened or ticked meanwhile stays,
  // and so does all of it in another box: one archived in the Inbox is at home
  // in Archived, where the reader may be reading it by now. Only a deleted one
  // is gone from everywhere.
  const now = useRef({ tab, picked, detail });
  now.current = { tab, picked, detail };
  const settle = (ids: string[], action: string) => {
    if (action === 'delete' || now.current.tab === tab) {
      const left = now.current.picked.filter((id) => !ids.includes(id));
      setPicked(left);
      if (!left.length) setSelecting(false);
      setDetail((d) => (d && ids.includes(d._id) ? null : d));
      setRows((list) => (action === 'read'
        ? list.map((r) => (ids.includes(r._id) ? { ...r, isRead: true } : r))
        : list.filter((r) => !ids.includes(r._id))));
    }
    reload.current(); refreshUnread();
  };

  // ── Opening one ────────────────────────────────────────────────────────────
  const openRow = useCallback(async (r: Receipt) => {
    // Marked read on the way: it opens at once, whatever the line is like.
    const marking = r.isRead ? null
      : notifApi.markOneRead(r._id).then(() => { refreshUnread(); }).catch(() => { /* it still opens */ });
    // A notification that names a destination goes there; one whose body is the
    // whole point opens in the sheet.
    if (hasTarget(r.link)) {
      const path = notificationPath(r.link);
      if (path) { router.push(path as any); return; }
    }
    setDetail({ ...r, isRead: true });
    if (marking) { await marking; reload.current(); }
  }, [router, refreshUnread]);

  // ── Acting on several ──────────────────────────────────────────────────────
  const startSelecting = (r: Receipt) => { setSelecting(true); setPicked([r._id]); };
  const toggle = (r: Receipt) =>
    setPicked((p) => (p.includes(r._id) ? p.filter((x) => x !== r._id) : [...p, r._id]));
  const stopSelecting = () => { setSelecting(false); setPicked([]); };

  const runBulk = async (action: string) => {
    if (!picked.length) return;
    setBusy(true);
    try {
      await notifApi.bulkNotifications(picked, action);
      settle(picked, action);
    } catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
    finally { setBusy(false); }
  };

  const confirmDeleteSelected = () => {
    const one = picked.length === 1;
    Alert.alert(
      `Delete ${picked.length} notification${one ? '' : 's'}?`,
      `${one ? 'It' : 'They'} will be removed from your ${tab === 'archived' ? 'archive' : 'inbox'} permanently.${tab === 'archived' ? '' : ` Archiving keeps ${one ? 'it' : 'them'} instead.`}`,
      [{ text: 'Cancel', style: 'cancel' },
       { text: 'Delete', style: 'destructive', onPress: () => runBulk('delete') }],
    );
  };

  // Named: rows move down when something arrives, and the bin tapped may not be
  // the one that was aimed at.
  const confirmDeleteOne = (r: Receipt) => Alert.alert(
    'Delete this notification?',
    `${named(r.notification?.title)} will be removed from your ${r.isCleared ? 'archive' : 'inbox'} permanently.${r.isCleared ? '' : ' Archiving keeps it instead.'}`,
    [{ text: 'Cancel', style: 'cancel' },
     { text: 'Delete', style: 'destructive', onPress: () => oneAction(r, 'delete') }],
  );

  // Sent: off the sender's own list. Those it reached keep their copies.
  const confirmRemoveSent = (n: any) => Alert.alert(
    'Delete this sent notification?',
    `${named(n.title)} will be removed from your Sent list. Everyone who received it keeps their copy — this does not unsend anything.`,
    [{ text: 'Cancel', style: 'cancel' }, {
      text: 'Delete', style: 'destructive',
      onPress: async () => {
        setBusy(true);
        try {
          await notifApi.removeSent([n._id]);
          setSent((list) => list.filter((x) => x._id !== n._id));
          reload.current();
        }
        catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
        finally { setBusy(false); }
      },
    }],
  );

  const confirmDeleteAll = () => {
    const n = tab === 'archived' ? boxes.archived : boxes.inbox;
    Alert.alert(
      tab === 'archived' ? 'Empty the archive?' : 'Delete every notification in your inbox?',
      `All ${n}${yearName ? ` from ${yearName}` : ''} will be removed permanently — including any you have not read. This cannot be undone.`,
      [{ text: 'Cancel', style: 'cancel' }, {
        text: `Delete all ${n}`, style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await notifApi.deleteAllNotifications(tab === 'archived' ? 'archived' : 'inbox');
            settle(rows.map((r) => r._id), 'delete');
          } catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
          finally { setBusy(false); }
        },
      }],
    );
  };

  const markEverything = async () => {
    try { await notifApi.markAllRead(); reload.current(); refreshUnread(); }
    catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
  };

  const sweepRead = async () => {
    try { await notifApi.archiveRead(); reload.current(); refreshUnread(); }
    catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
  };

  const oneAction = async (r: Receipt, action: string) => {
    setBusy(true);
    try {
      await notifApi.bulkNotifications([r._id], action);
      settle([r._id], action);
    } catch (e: any) { Alert.alert('That did not work', e?.message ?? 'Please try again.'); }
    finally { setBusy(false); }
  };

  // ── Arriving from a push or a deep link ────────────────────────────────────
  // /n/:id sends readers here with ?receipt= when a notification has nowhere
  // more specific to go, so it opens on itself instead of a bare list.
  // Not once they have gone on: to another screen, where its sheet opened over
  // the form being filled in, to one opened from the list since, or to the next
  // banner they tapped.
  const [handled, setHandled] = useState<string | null>(null);
  const tapped = useRef('');
  useEffect(() => {
    if (!openReceiptId || loading || handled === String(openReceiptId)) return;
    const mine = String(openReceiptId);
    setHandled(mine);
    tapped.current = mine;
    const hit = rows.find((r) => String(r._id) === mine);
    if (hit) { if (inFront.current) openRow(hit); return; }
    // Behind a filter or further down the list — fetch that one on its own
    // rather than leaving the reader on a list with no sign of what they tapped.
    const over = now.current.detail;
    notifApi.resolveNotification(mine)
      .then((res: any) => {
        const wanted = inFront.current && tapped.current === mine
          && (!now.current.detail || now.current.detail === over);
        if (wanted && res?.data) setDetail(res.data);
        reload.current();
      })
      .catch(() => { /* it simply does not open */ });
  }, [openReceiptId, loading, rows, handled, openRow]);

  const TABS: { key: Box; label: string; count: number; accent?: boolean }[] = [
    { key: 'inbox',    label: 'Inbox',    count: boxes.unread, accent: true },
    ...(canSend ? [{ key: 'sent' as Box, label: 'Sent', count: boxes.sent }] : []),
    { key: 'archived', label: 'Archived', count: boxes.archived },
  ];

  const anyFilter = !!term || (!isSent && activeFilters > 0);
  // Clear Filters puts the search, the filters and the sort back (Dec 2026).
  const canClear = !!search || (!isSent && (activeFilters > 0 || filters.sort !== EMPTY_FILTERS.sort));
  const clearFilters = () => { setSearch(''); setTerm(''); setFilters(EMPTY_FILTERS); };

  // Why there is nothing here. Last year's empty list read "You're all caught
  // up!", and Sent, right after sending, that nothing had been sent.
  const empty = anyFilter
    ? isSent
      ? { title: 'Nothing matches that', sub: 'Try another search term.' }
      : { title: 'Nothing matches those filters', sub: 'Try a different module, priority or search term.' }
    : yearName
      ? { title: `Nothing here from ${yearName}`, sub: 'Notifications are kept under the academic year they were sent in.' }
      : {
          inbox:    { title: "You're all caught up!", sub: 'Anything your school sends you arrives here.' },
          sent:     { title: 'You have not sent anything yet', sub: 'Notifications you send are listed here.' },
          archived: { title: 'Nothing archived yet', sub: 'Notifications you put away move here and stay searchable.' },
        }[tab];

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.h1} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {selecting ? `${picked.length} selected` : 'Notifications'}
          </Text>
          {!selecting && (!!yearName || boxes.unread > 0) && (
            <Text style={s.sub}>{[yearName, boxes.unread > 0 && `${boxes.unread} unread`].filter(Boolean).join(' · ')}</Text>
          )}
        </View>

        {selecting ? (
          <View style={s.headActions}>
            <TouchableOpacity style={s.iconBtn} disabled={busy} onPress={() => runBulk('read')}
              accessibilityRole="button" accessibilityLabel="Mark as read">
              <Ionicons name="checkmark-done-outline" size={18} color={Colors.text} />
            </TouchableOpacity>
            <TouchableOpacity style={s.iconBtn} disabled={busy}
              accessibilityRole="button" accessibilityLabel={tab === 'archived' ? 'Move to Inbox' : 'Archive'}
              onPress={() => runBulk(tab === 'archived' ? 'restore' : 'archive')}>
              <Ionicons name={tab === 'archived' ? 'mail-open-outline' : 'file-tray-full-outline'}
                size={18} color={Colors.text} />
            </TouchableOpacity>
            <TouchableOpacity style={[s.iconBtn, s.iconBtnDanger]} disabled={busy}
              accessibilityRole="button" accessibilityLabel="Delete"
              onPress={confirmDeleteSelected}>
              <Ionicons name="trash-outline" size={18} color={Colors.danger} />
            </TouchableOpacity>
            <TouchableOpacity style={s.iconBtn} onPress={stopSelecting}
              accessibilityRole="button" accessibilityLabel="Stop selecting">
              <Ionicons name="close" size={18} color={Colors.text} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={s.headActions}>
            {tab === 'inbox' && boxes.unread > 0 && (
              <TouchableOpacity style={s.iconBtn} onPress={markEverything}
                accessibilityRole="button" accessibilityLabel="Mark all read">
                <Ionicons name="checkmark-done-outline" size={18} color={Colors.text} />
              </TouchableOpacity>
            )}
            {tab === 'inbox' && boxes.inbox > boxes.unread && (
              <TouchableOpacity style={s.iconBtn} onPress={sweepRead}
                accessibilityRole="button" accessibilityLabel="Archive read">
                <Ionicons name="file-tray-full-outline" size={18} color={Colors.text} />
              </TouchableOpacity>
            )}
            {tab !== 'sent' && (tab === 'archived' ? boxes.archived : boxes.inbox) > 0 && (
              <TouchableOpacity style={[s.iconBtn, s.iconBtnDanger]} onPress={confirmDeleteAll}
                accessibilityRole="button" accessibilityLabel="Delete all">
                <Ionicons name="trash-outline" size={18} color={Colors.danger} />
              </TouchableOpacity>
            )}
            {canSend && (
              <TouchableOpacity style={[s.iconBtn, { backgroundColor: Colors.primary }]}
                accessibilityRole="button" accessibilityLabel="Send a notification"
                onPress={() => router.push('/modules/send-notification' as any)}>
                <Ionicons name="paper-plane" size={16} color="#fff" />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {/* Boxes */}
      <View style={s.tabBar}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} style={[s.tabBtn, tab === t.key && s.tabBtnOn]}
            accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}
            onPress={() => { setTab(t.key); stopSelecting(); }}>
            <Text style={[s.tabText, tab === t.key && s.tabTextOn]}>{t.label}</Text>
            {t.count > 0 && (
              <View style={[s.tabBadge, t.accent && s.tabBadgeAccent]}>
                <Text style={[s.tabBadgeText, t.accent && { color: '#fff' }]}>{t.count}</Text>
              </View>
            )}
          </TouchableOpacity>
        ))}
      </View>

      {/* Search + filters */}
      <View style={s.tools}>
        <View style={s.searchBox}>
          <Ionicons name="search" size={15} color={Colors.textLight} />
          <TextInput
            style={s.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder={isSent ? 'Search what you have sent…' : 'Search notifications…'}
            placeholderTextColor={Colors.textLight}
          />
        </View>
        {!isSent && (
          <TouchableOpacity style={[s.filterBtn, activeFilters > 0 && s.filterBtnOn]}
            accessibilityRole="button" accessibilityLabel="Filters"
            onPress={() => setSheetOpen(true)}>
            <Ionicons name="options-outline" size={17}
              color={activeFilters > 0 ? '#fff' : Colors.text} />
          </TouchableOpacity>
        )}
      </View>

      {/* How the list is sorted, and the way back once anything is set. The line
          is always there, so the list does not jump at the first letter typed. */}
      <View style={s.toolLine}>
        {isSent ? null : (
          <TouchableOpacity style={s.sortBtn} onPress={() => setSortOpen(true)} hitSlop={8} accessibilityRole="button">
            <Text style={s.sortText} numberOfLines={1}>
              Sort by: <Text style={s.sortNow}>{SORTS.find((o) => o.value === filters.sort)?.label}</Text>
            </Text>
            <Ionicons name="chevron-down" size={13} color={Colors.textSecondary} />
          </TouchableOpacity>
        )}
        {canClear && (
          <TouchableOpacity style={s.clearBtn} onPress={clearFilters} hitSlop={8} accessibilityRole="button">
            <Ionicons name="close" size={14} color={Colors.primary} />
            <Text style={s.clearText}>Clear Filters</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* The list */}
      <ScrollView
        showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
        contentContainerStyle={{ paddingHorizontal: Spacing.md, paddingTop: 4, paddingBottom: 110 }}
      >
        {loading ? (
          <View style={s.center}><ActivityIndicator size="large" color={Colors.primary} /></View>
        ) : failed ? (
          <Empty icon="cloud-offline-outline" title="Notifications could not be loaded"
            sub="Check your connection, then pull down to try again." />
        ) : isSent ? (
          sent.length === 0 ? (
            <Empty icon="paper-plane-outline" title={empty.title} sub={empty.sub} />
          ) : sent.map((n) => (
            <View key={n._id} style={s.sentCard}>
              <View style={s.sentTop}>
                <Text style={[s.title, { flex: 1 }]} numberOfLines={1}>{plain(n.title)}</Text>
                <TouchableOpacity style={s.sentDel} disabled={busy} onPress={() => confirmRemoveSent(n)} hitSlop={8}
                  accessibilityRole="button" accessibilityLabel={`Delete "${plain(n.title)}" from Sent`}>
                  <Ionicons name="trash-outline" size={16} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              {!!n.body && <Text style={s.body} numberOfLines={2}>{plain(n.body)}</Text>}
              <View style={s.sentMeta}>
                <Text style={s.metaText}>{audienceOf(n)}</Text>
                <Text style={s.metaDot}>•</Text>
                <Text style={s.metaText}>{n.recipientCount} recipient{n.recipientCount === 1 ? '' : 's'}</Text>
                <Text style={s.metaDot}>•</Text>
                <Text style={s.metaText}>{timeAgo(n.createdAt)}</Text>
              </View>
              {/* The figure that matters about a broadcast: not that it went
                  out, but how much of the audience opened it. */}
              {n.delivered > 0 && (
                <View style={s.readRow}>
                  <View style={s.readTrack}>
                    <View style={[s.readFill, { width: `${Math.round((n.opened / n.delivered) * 100)}%` }]} />
                  </View>
                  <Text style={s.readText}>
                    {n.opened} of {n.delivered} opened
                  </Text>
                </View>
              )}
            </View>
          ))
        ) : rows.length === 0 ? (
          <Empty icon={tab === 'archived' ? 'file-tray-full-outline' : 'notifications-off-outline'}
            title={empty.title} sub={empty.sub} />
        ) : rows.map((r) => (
          <NotifRow key={r._id} row={r}
            picked={picked.includes(r._id)} selecting={selecting}
            onOpen={openRow} onToggle={toggle} onLongPress={startSelecting} onDelete={confirmDeleteOne} />
        ))}
        {!loading && !failed && onScreen > 0 && onScreen < total && (
          <TouchableOpacity style={s.moreBtn} disabled={more} accessibilityRole="button"
            onPress={() => { setMore(true); load(1); }}>
            {more ? <ActivityIndicator size="small" color={Colors.primary} />
              : <Text style={s.moreText}>Show more</Text>}
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Filters */}
      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)}>
        <Pressable style={s.scrim} onPress={() => setSheetOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + Spacing.lg }]}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>Filter</Text>
            {canClear && (
              <TouchableOpacity onPress={clearFilters} hitSlop={8} accessibilityRole="button">
                <Text style={s.sheetReset}>Clear Filters</Text>
              </TouchableOpacity>
            )}
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>
            <FilterChips label="Type" value={filters.kind} options={KINDS}
              onPick={(v) => setFilters((f) => ({ ...f, kind: v }))} />
            <FilterChips label="Module" value={filters.module} options={modules}
              onPick={(v) => setFilters((f) => ({ ...f, module: v }))} />
            <FilterChips label="Priority" value={filters.priority} options={PRIORITIES}
              onPick={(v) => setFilters((f) => ({ ...f, priority: v }))} />
            <FilterChips label="Read status" value={filters.read} options={READ_STATES}
              onPick={(v) => setFilters((f) => ({ ...f, read: v }))} />
          </ScrollView>
          <TouchableOpacity style={s.sheetDone} onPress={() => setSheetOpen(false)}>
            <Text style={s.sheetDoneText}>Show results</Text>
          </TouchableOpacity>
        </View>
      </Modal>

      {/* Sort by — a sheet of its own: at the foot of the filters its choices
          were out of sight, and the control looked as if it opened the wrong one. */}
      <Modal visible={sortOpen} transparent animationType="slide" onRequestClose={() => setSortOpen(false)}>
        <Pressable style={s.scrim} onPress={() => setSortOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + Spacing.lg }]}>
          <Text style={[s.sheetTitle, { flex: 0, marginBottom: Spacing.sm }]}>Sort by</Text>
          {SORTS.map((o) => {
            const on = filters.sort === o.value;
            return (
              <TouchableOpacity key={o.value} style={s.sortRow} activeOpacity={0.7}
                accessibilityRole="radio" accessibilityState={{ checked: on }}
                onPress={() => { setSortOpen(false); setFilters((f) => ({ ...f, sort: o.value })); }}>
                <Text style={[s.sortRowText, on && s.sortRowOn]}>{o.label}</Text>
                {on && <Ionicons name="checkmark" size={18} color={Colors.primary} />}
              </TouchableOpacity>
            );
          })}
        </View>
      </Modal>

      {/* One notification, opened */}
      <Modal visible={!!detail} transparent animationType="slide" onRequestClose={() => setDetail(null)}>
        <Pressable style={s.scrim} onPress={() => setDetail(null)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + Spacing.lg }]}>
          {detail && (
            <>
              <View style={s.detailHead}>
                <View style={s.mark}>
                  <Ionicons name={moduleIcon(detail.module?.key)} size={20} color={Colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.detailTitle}>{plain(detail.notification?.title)}</Text>
                  <Text style={s.metaText}>
                    {detail.module?.label || 'General'} · {fullWhen(detail.createdAt)}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setDetail(null)} accessibilityRole="button" accessibilityLabel="Close">
                  <Ionicons name="close" size={20} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
                <Text style={s.detailBody}>{plain(detail.notification?.body)}</Text>
                <Text style={[s.metaText, { marginTop: Spacing.md }]}>
                  From {detail.sender?.name || 'System'}
                </Text>
              </ScrollView>
              <View style={s.detailActions}>
                {hasTarget(detail.link) && (
                  <TouchableOpacity style={[s.detailBtn, s.detailBtnPrimary]}
                    onPress={() => {
                      const path = notificationPath(detail.link);
                      setDetail(null);
                      if (path) router.push(path as any);
                    }}>
                    <Text style={s.detailBtnPrimaryText}>Go to what it is about</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={s.detailBtn} disabled={busy}
                  onPress={() => oneAction(detail, detail.isCleared ? 'restore' : 'archive')}>
                  <Text style={s.detailBtnText}>{detail.isCleared ? 'Move to Inbox' : 'Archive'}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}

const Empty = ({ icon, title, sub }: { icon: any; title: string; sub: string }) => (
  <View style={s.empty}>
    <View style={s.emptyIcon}><Ionicons name={icon} size={34} color={Colors.textLight} /></View>
    <Text style={s.emptyTitle}>{title}</Text>
    <Text style={s.emptySub}>{sub}</Text>
  </View>
);

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
  },
  h1:  { ...Typography.h2, color: Colors.text },
  sub: { ...Typography.caption, color: Colors.textSecondary, marginTop: 2 },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: {
    width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
  },
  iconBtnDanger: { borderColor: Colors.dangerLight, backgroundColor: Colors.dangerLight },

  tabBar: {
    flexDirection: 'row', gap: 6, marginHorizontal: Spacing.md, marginBottom: Spacing.sm,
    backgroundColor: Colors.surface, borderRadius: Radius.lg, padding: 4,
    borderWidth: 1, borderColor: Colors.border,
  },
  tabBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 9, borderRadius: Radius.md,
  },
  tabBtnOn:   { backgroundColor: Colors.background },
  tabText:    { fontSize: 13, fontWeight: '600', color: Colors.textSecondary },
  tabTextOn:  { color: Colors.primary, fontWeight: '700' },
  tabBadge: {
    minWidth: 20, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999,
    backgroundColor: Colors.background, alignItems: 'center',
  },
  // The unread count is the one number here that is asking for something, so
  // it is the one that is filled in.
  tabBadgeAccent: { backgroundColor: Colors.primary },
  tabBadgeText: { fontSize: 10, fontWeight: '700', color: Colors.textSecondary },

  tools: { flexDirection: 'row', gap: 8, paddingHorizontal: Spacing.md, marginBottom: Spacing.sm },
  searchBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.surface, borderRadius: Radius.lg,
    paddingHorizontal: 12, height: 40, borderWidth: 1, borderColor: Colors.border,
  },
  searchInput: { flex: 1, fontSize: 14, color: Colors.text, padding: 0 },
  filterBtn: {
    width: 40, height: 40, borderRadius: Radius.lg, flexDirection: 'row', gap: 3,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
  },
  filterBtnOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },

  toolLine: {
    flexDirection: 'row', alignItems: 'center', minHeight: 24, gap: 10,
    paddingHorizontal: Spacing.md, marginBottom: Spacing.sm,
  },
  sortBtn:   { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  sortText:  { fontSize: 12, color: Colors.textSecondary, flexShrink: 1 },
  sortNow:   { fontWeight: '600', color: Colors.text },
  clearBtn:  { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 'auto' },
  clearText: { fontSize: 12.5, fontWeight: '700', color: Colors.primary },

  center: { paddingVertical: 60, alignItems: 'center' },
  empty:  { alignItems: 'center', paddingVertical: 56, paddingHorizontal: Spacing.lg },
  emptyIcon: {
    width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.surface,
    alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.md,
  },
  emptyTitle: { ...Typography.h3, color: Colors.text, textAlign: 'center' },
  emptySub:   { ...Typography.caption, color: Colors.textSecondary, textAlign: 'center', marginTop: 4 },

  title: { ...Typography.body, fontWeight: '600', color: Colors.text },
  body:  { ...Typography.caption, color: Colors.textSecondary, marginTop: 3 },
  metaText: { fontSize: 11, color: Colors.textLight },
  metaDot:  { fontSize: 11, color: Colors.border },

  sentCard: {
    backgroundColor: Colors.surface, borderRadius: Radius.lg, padding: 14, marginBottom: 8,
    borderWidth: 1, borderColor: Colors.border,
  },
  sentTop:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sentDel:  { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginVertical: -4, marginRight: -6 },
  sentMeta: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8, flexWrap: 'wrap' },
  readRow:  { marginTop: 10, gap: 5 },
  readTrack: { height: 5, borderRadius: 3, backgroundColor: Colors.divider, overflow: 'hidden' },
  readFill:  { height: 5, borderRadius: 3, backgroundColor: Colors.primary },
  readText:  { fontSize: 11, color: Colors.textSecondary },

  scrim: { flex: 1, backgroundColor: 'rgba(15,23,42,.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 22, borderTopRightRadius: 22,
    padding: Spacing.lg, maxHeight: '85%',
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.md },
  sheetTitle: { ...Typography.h3, color: Colors.text, flex: 1 },
  sheetReset: { fontSize: 13, fontWeight: '600', color: Colors.primary },
  sortRow:     { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderTopWidth: 1, borderTopColor: Colors.divider },
  sortRowText: { flex: 1, fontSize: 15, color: Colors.text },
  sortRowOn:   { fontWeight: '700', color: Colors.primary },
  moreBtn: {
    minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8,
    borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.md, backgroundColor: '#fff',
  },
  moreText: { fontSize: 14, fontWeight: '600', color: Colors.primary },
  sheetDone: {
    backgroundColor: Colors.primary, borderRadius: Radius.lg,
    paddingVertical: 13, alignItems: 'center', marginTop: Spacing.sm,
  },
  sheetDoneText: { color: '#fff', fontWeight: '700', fontSize: 15 },

  mark: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.background,
    alignItems: 'center', justifyContent: 'center',
  },
  detailHead:  { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: Spacing.md },
  detailTitle: { ...Typography.h3, color: Colors.text, marginBottom: 3 },
  detailBody:  { ...Typography.body, color: Colors.text, lineHeight: 22 },
  detailActions: { flexDirection: 'row', gap: 8, marginTop: Spacing.lg },
  detailBtn: {
    flex: 1, paddingVertical: 12, borderRadius: Radius.lg, alignItems: 'center',
    borderWidth: 1, borderColor: Colors.border,
  },
  detailBtnText: { fontSize: 14, fontWeight: '600', color: Colors.text },
  detailBtnPrimary: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  detailBtnPrimaryText: { fontSize: 14, fontWeight: '700', color: '#fff' },
});
