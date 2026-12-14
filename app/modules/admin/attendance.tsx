/**
 * Admin → Attendance: the staff regularization queue.
 *
 * There is no "My Attendance" here. Clocking in and out and asking for a missed
 * punch belong to the teacher role, decided by the post the session is signed
 * in as — an admin who also teaches switches to their teacher post (Profile →
 * switch) and clocks in from Teacher Attendance. Old links that asked for
 * ?tab=mine open the queue.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, ScrollView, RefreshControl } from 'react-native';
import { FocusRow } from '@/components/FocusHighlight';
import { Stack } from 'expo-router';
import { Colors, Spacing } from '@/constants/theme';
import * as adminApi from '@/api/admin.api';
import ModuleDisabled from '@/components/ModuleDisabled';
import {
  unwrap, LoaderView, Empty, Card, KV, ActionBtn,
  fmtDate,
  MODULE_BLOCKED_CODES,
} from '@/components/ui/kit';
import { Box, Btn, Callout, Field, Sheet } from '@/components/attendance/parts';

export default function AdminAttendanceScreen() {
  // First hook in the component on purpose: the early module-disabled
  // return sits below, and a hook after it would not run every render.
  // Held so a notification can scroll its record into view.
  const scrollRef = useRef<ScrollView>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disabled, setDisabled] = useState(false);

  const load = async () => {
    try {
      const reqs: any = await adminApi.getRegularizationRequests({ status: 'pending', page: 1, limit: 50 });
      setRequests(reqs?.data ?? unwrap(reqs) ?? []);
    } catch (err: any) {
      if (MODULE_BLOCKED_CODES.includes(err?.data?.code)) setDisabled(true);
    } finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => { load(); }, []);

  // A decision is taken in a sheet (Dec 2026): a rejection must say why — the
  // teacher is told, and the server refuses one without remarks — and an
  // approval the server refuses (a clock-out not after the clock-in) is said there.
  const [deciding, setDeciding] = useState<{ r: any; status: 'approved' | 'rejected' } | null>(null);
  const [remarks, setRemarks] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const review = (r: any, status: 'approved' | 'rejected') => { setDeciding({ r, status }); setRemarks(''); setProblem(''); };
  const decide = async () => {
    if (!deciding) return;
    const text = remarks.trim();
    if (deciding.status === 'rejected' && !text) return setProblem('Enter the remarks — say why the request is rejected');
    setBusy(true);
    try {
      await adminApi.reviewRegularization({ id: deciding.r._id, status: deciding.status, remarks: text });
      setDeciding(null);
      load();
    } catch (err: any) { setProblem(err?.message || 'Could not record the decision'); }
    finally { setBusy(false); }
  };
  const rejecting = deciding?.status === 'rejected';

  if (disabled) return (
    <>
      <Stack.Screen options={{ title: 'Attendance' }} />
      <ModuleDisabled />
    </>
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Attendance' }} />
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1, backgroundColor: Colors.background }}
        contentContainerStyle={{ padding: Spacing.md, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={Colors.primary} />}
      >
        {loading ? <LoaderView /> : (
          requests.length === 0 ? <Empty icon="checkmark-done-outline" text="No pending regularization requests" /> :
          requests.map((r: any) => (
            // A regularization notification names its request — this is
            // what scrolls to it and flags it on arrival.
            <FocusRow key={r._id} id={r._id} scrollRef={scrollRef}>
            <Card>
              <KV label="Teacher" value={r.teacher?.name ?? '--'} />
              <KV label="Date" value={fmtDate(r.date)} />
              <KV label="Type" value={r.requestType ?? '--'} />
              {r.reason ? <KV label="Reason" value={r.reason} /> : null}
              {(r.checkIn || r.checkOut) && (
                <KV label="Requested times" value={`${r.checkIn ?? '--'} → ${r.checkOut ?? '--'}`} />
              )}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                <View style={{ flex: 1 }}>
                  <ActionBtn label="Approve" tone="success" onPress={() => review(r, 'approved')} />
                </View>
                <View style={{ flex: 1 }}>
                  <ActionBtn label="Reject" tone="danger" onPress={() => review(r, 'rejected')} />
                </View>
              </View>
            </Card>
            </FocusRow>
          ))
        )}
      </ScrollView>

      <Sheet visible={!!deciding} icon={rejecting ? 'close-circle-outline' : 'checkmark-circle-outline'}
        title={rejecting ? 'Reject request' : 'Approve request'}
        subtitle={deciding ? `${deciding.r.teacher?.name ?? 'Teacher'} · ${fmtDate(deciding.r.date)}` : undefined}
        onClose={() => setDeciding(null)} busy={busy}
        footer={<>
          <Btn flex label="Cancel" onPress={() => setDeciding(null)} disabled={busy} />
          <Btn flex kind={rejecting ? 'reject' : 'approve'} label={rejecting ? 'Reject' : 'Approve'} busy={busy} onPress={decide} />
        </>}>
        {problem ? <Callout tone="red" body={problem} /> : null}
        <Callout tone="info" body={rejecting
          ? `Nothing on the record changes. ${deciding?.r.teacher?.name ?? 'The teacher'} is told, with your remarks.`
          : `Records ${[deciding?.r.checkIn && `a clock-in at ${deciding.r.checkIn}`, deciding?.r.checkOut && `a clock-out at ${deciding.r.checkOut}`].filter(Boolean).join(' and ') || 'the requested times'}. ${deciding?.r.teacher?.name ?? 'The teacher'} is notified.`} />
        <Field label="Remarks" required={rejecting} hint={rejecting ? undefined : 'Optional'}>
          <Box value={remarks} onChange={setRemarks} multiline maxLength={300} label="Remarks"
            placeholder={rejecting ? 'e.g. No record of you on campus that morning' : 'Optional'} />
        </Field>
      </Sheet>
    </>
  );
}
