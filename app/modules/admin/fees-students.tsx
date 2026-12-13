import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, Alert, TouchableOpacity } from 'react-native';
import { Stack } from 'expo-router';
import { Colors, Spacing, Typography } from '@/constants/theme';
import * as feesApi from '@/api/fees.api';
import ModuleDisabled from '@/components/ModuleDisabled';
import {
  unwrap, LoaderView, Empty, Badge, RowItem, SearchBar, FormModal, KV, ActionBtn, Input,
  fmtMoney, fmtDate,
  MODULE_BLOCKED_CODES,
} from '@/components/ui/kit';

// Where a student stands for the year, and a month of their schedule — the
// words the web's Student Fees uses. "Pending" owes and has paid nothing.
const STATUS: Record<string, [string, 'success' | 'warning' | 'danger' | 'neutral']> = {
  paid: ['Paid', 'success'], partial: ['Partial', 'warning'], pending: ['Pending', 'danger'], none: ['Nothing due', 'neutral'],
};
const MONTH: Record<string, [string, 'success' | 'warning' | 'danger' | 'neutral']> = {
  paid: ['Paid', 'success'], partial: ['Part paid', 'warning'], due: ['Due', 'danger'], overdue: ['Overdue', 'danger'],
  upcoming: ['Upcoming', 'neutral'], awaiting: ['Awaiting approval', 'warning'], waived: ['Waived', 'success'],
};

export default function AdminFeesStudentsScreen() {
  const [list, setList] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  // Chasing one family, and what they have already been sent.
  const [reminders, setReminders] = useState<any[] | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const load = async (p = 1, q = search) => {
    try {
      const res: any = await feesApi.getStudentFees({ page: p, limit: 20, q });
      const rows = (res as any)?.data ?? [];
      if (p === 1) setList(rows); else setList(prev => [...prev, ...rows]);
      setTotal((res as any)?.total ?? rows.length);
      setPage(p);
    } catch (err: any) {
      if (MODULE_BLOCKED_CODES.includes(err?.data?.code)) setDisabled(true);
    } finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => { load(1, ''); }, []);
  useEffect(() => {
    const t = setTimeout(() => { setLoading(true); load(1, search); }, 400);
    return () => clearTimeout(t);
  }, [search]);

  const openDetail = async (id: string) => {
    try {
      const d = unwrap(await feesApi.getStudentFeeDetail(id));
      setDetail(d);
      setNote(''); setReminders(null);
      const studentId = d?.student?._id ?? id;
      feesApi.reminderHistory({ studentId, limit: 3 })
        .then(r => setReminders(unwrap(r) ?? []))
        .catch(() => setReminders([]));
    } catch (err: any) { Alert.alert('Error', err.message); }
  };

  /**
   * Send this one family a reminder. It goes through the same writer the
   * automatic sweep uses, so it lands in the same log — the office can see
   * who has already been chased before chasing them again.
   */
  const remind = async () => {
    const studentId = detail?.student?._id;
    if (!studentId) return;
    setSending(true);
    try {
      const res: any = unwrap(await feesApi.sendFeeReminders({ studentIds: [studentId], message: note.trim() }));
      Alert.alert(
        res?.sent ? 'Reminder sent' : 'Nothing owed',
        res?.sent ? 'The family and their parents have been told what is due.' : 'This family owes nothing, so no reminder was sent.',
      );
      setNote('');
      feesApi.reminderHistory({ studentId, limit: 3 }).then(r => setReminders(unwrap(r) ?? [])).catch(() => {});
    } catch (err: any) { Alert.alert('Error', err.message); }
    finally { setSending(false); }
  };

  if (disabled) return (
    <>
      <Stack.Screen options={{ title: 'Student Fees' }} />
      <ModuleDisabled />
    </>
  );

  const assignment = detail?.assignment;
  const payments: any[] = detail?.payments ?? [];
  const months: any[] = detail?.months ?? [];

  return (
    <>
      <Stack.Screen options={{ title: `Student Fees (${total})` }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: Colors.background }}
        contentContainerStyle={{ padding: Spacing.md, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(1); }} tintColor={Colors.primary} />}
      >
        <SearchBar value={search} onChange={setSearch} placeholder="Search students…" />
        {loading ? <LoaderView /> : list.length === 0 ? (
          <Empty icon="card-outline" text="No student fee records" />
        ) : (
          <>
            {list.map((row: any) => (
              <RowItem
                key={row._id}
                icon="person" iconColor="#DB2777" iconBg="#FCE7F3"
                title={row.student?.name ?? '--'}
                sub={`${row.student?.class?.name ?? ''} ${row.student?.section?.name ?? ''} · Total ${fmtMoney(row.totalAmount)} · Due ${fmtMoney(row.dueAmount)}`}
                right={<Badge label={(STATUS[row.status] ?? [row.status, 'neutral'])[0]} tone={(STATUS[row.status] ?? [row.status, 'neutral'])[1]} />}
                onPress={() => openDetail(row._id)}
              />
            ))}
            {list.length < total && (
              <TouchableOpacity onPress={() => load(page + 1)} style={{ padding: 14, alignItems: 'center' }}>
                <Text style={{ color: Colors.accent, fontWeight: '600', fontSize: 13 }}>Load more ({list.length}/{total})</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>

      <FormModal visible={!!detail} title={detail?.student?.name ?? 'Fee Detail'} onClose={() => setDetail(null)}>
        {/* The student's fee book: the whole year, what is paid, what is asked
            for now — the figures the web's Student Fees shows. */}
        <KV label="Total fees (year)" value={fmtMoney(detail?.totalAmount ?? assignment?.totalAmount)} />
        {(detail?.waived ?? 0) > 0 ? <KV label="Concession (in the total)" value={fmtMoney(detail?.waived)} /> : null}
        <KV label="Paid" value={fmtMoney(detail?.paidAmount ?? detail?.paid)} />
        <KV label="Due now" value={fmtMoney(detail?.dueAmount ?? detail?.balance)} />
        {(detail?.advance ?? 0) > 0 ? <KV label="Paid in advance" value={fmtMoney(detail?.advance)} /> : null}
        {(detail?.awaiting ?? 0) > 0 ? <KV label="Awaiting approval" value={fmtMoney(detail?.awaiting)} /> : null}
        {detail?.structureName ? <KV label="Fee structure" value={detail.structureName} /> : null}

        {(detail?.items ?? []).length > 0 && (
          <>
            <Text style={{ ...(Typography.label as object), color: Colors.text, marginTop: Spacing.md, marginBottom: 6 }}>Fee heads</Text>
            {(detail?.items ?? []).map((it: any, i: number) => (
              <KV key={i} label={`${it.name ?? `Item ${i + 1}`}${it.times > 1 ? ` · ${fmtMoney(it.each)} × ${it.times}` : ''}`} value={fmtMoney(it.amount)} />
            ))}
          </>
        )}

        {months.length > 0 && (
          <>
            <Text style={{ ...(Typography.label as object), color: Colors.text, marginTop: Spacing.md, marginBottom: 6 }}>Months</Text>
            {months.map((m: any) => {
              const [word, tone] = MONTH[m.status] ?? [m.status, 'neutral'];
              return (
                <View key={m.monthKey} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: Colors.border }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '600', color: Colors.text }}>{m.monthLabel}</Text>
                    <Text style={{ fontSize: 11.5, color: Colors.textSecondary, marginTop: 2 }}>
                      {`${fmtMoney(m.paid)} paid of ${fmtMoney(m.total)}`}
                      {m.concession > 0 ? ` · ${fmtMoney(m.concession)} concession` : ''}
                      {m.lateFine > 0 ? ` · + ${fmtMoney(m.lateFine)} late fine` : ''}
                    </Text>
                  </View>
                  <Badge label={word} tone={tone} />
                </View>
              );
            })}
          </>
        )}
        {payments.length > 0 && (
          <>
            <KV label="Payments" value={`${payments.length} transaction(s)`} />
            {payments.map((p: any) => (
              <KV key={p._id} label={`${p.receiptNumber ?? ''} · ${fmtDate(p.paymentDate)}`} value={fmtMoney(p.amount)} />
            ))}
          </>
        )}

        <View style={{ marginTop: Spacing.md }}>
          <Text style={{ ...(Typography.label as object), color: Colors.text, marginBottom: 6 }}>Reminders</Text>
          {reminders === null ? (
            <Text style={{ fontSize: 12, color: Colors.textSecondary }}>Looking…</Text>
          ) : reminders.length ? (
            reminders.map((r: any) => (
              <KV key={r._id}
                label={`${r.monthKey ?? 'Balance'} · ${r.auto ? 'automatic' : `by ${r.by}`}`}
                value={fmtDate(r.at)} />
            ))
          ) : (
            <Text style={{ fontSize: 12, color: Colors.textSecondary }}>This family has never been reminded.</Text>
          )}
          <Input label="Add a note (optional)" value={note} onChange={setNote} multiline
            placeholder="Each reminder already states the amount due." />
          <ActionBtn label={sending ? 'Sending…' : 'Send a reminder now'} tone="info"
            disabled={sending || !((detail?.dueAmount ?? 0) > 0)} onPress={remind} />
          {!((detail?.dueAmount ?? 0) > 0) ? (
            <Text style={{ fontSize: 11, color: Colors.textLight, marginTop: 6 }}>Nothing is owed, so there is nothing to chase.</Text>
          ) : null}
        </View>
      </FormModal>
    </>
  );
}
