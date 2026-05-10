import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { supabase } from '../lib/supabase';
import { endAudit } from '../lib/audits';
import { formatDuration } from '../lib/time-entries';
import { clearAuditStep, clearAllDrafts } from '../lib/audit-progress';
import { T, alpha } from '../lib/tokens';
import SecondaryButton from '../components/rep/SecondaryButton';

type Counts = {
  stock: number;
  orders: number;
  photos: number;
  competitor: boolean;
  inStore: boolean;
  trade: boolean;
};

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function AuditSummaryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const [counts, setCounts] = useState<Counts | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.out(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.in(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    if (!auditStartedAt) return;
    const start = new Date(auditStartedAt).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [auditStartedAt]);

  useEffect(() => {
    if (!auditId) return;
    const id = Number(auditId);
    (async () => {
      const [stock, orders, competitor, inStore, trade] = await Promise.all([
        supabase.from('stock_on_hand').select('id', { count: 'exact', head: true }).eq('audit_id', id),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('audit_id', id),
        supabase
          .from('competitor_activity')
          .select('photo_1_path, photo_2_path')
          .eq('audit_id', id)
          .maybeSingle(),
        supabase
          .from('in_store_activity')
          .select('photo_1_path, photo_2_path, photo_3_path, photo_4_path')
          .eq('audit_id', id)
          .maybeSingle(),
        supabase.from('trade_evaluation').select('id').eq('audit_id', id).maybeSingle(),
      ]);

      const competitorPhotos = competitor.data
        ? [competitor.data.photo_1_path, competitor.data.photo_2_path].filter(Boolean).length
        : 0;
      const inStorePhotos = inStore.data
        ? [
            inStore.data.photo_1_path,
            inStore.data.photo_2_path,
            inStore.data.photo_3_path,
            inStore.data.photo_4_path,
          ].filter(Boolean).length
        : 0;

      setCounts({
        stock: stock.count ?? 0,
        orders: orders.count ?? 0,
        photos: competitorPhotos + inStorePhotos,
        competitor: !!competitor.data,
        inStore: !!inStore.data,
        trade: !!trade.data,
      });
    })().catch((e) => Alert.alert('Error', e.message ?? 'Could not load summary.'));
  }, [auditId]);

  const handleSubmit = async () => {
    if (!auditId || !auditStartedAt) {
      router.replace('/home');
      return;
    }
    setSubmitting(true);
    try {
      const { durationSeconds, queued } = await endAudit(Number(auditId), auditStartedAt);
      await Promise.all([
        clearAuditStep().catch(() => {}),
        clearAllDrafts(Number(auditId)).catch(() => {}),
      ]);
      const title = queued ? 'Visit queued' : 'Visit submitted';
      const body = queued
        ? `Duration: ${formatDuration(durationSeconds)}. Will sync when you're back online.`
        : `Duration: ${formatDuration(durationSeconds)}.`;
      Alert.alert(title, body, [
        { text: 'OK', onPress: () => router.replace('/home') },
      ]);
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not submit. Try again when online.');
    } finally {
      setSubmitting(false);
    }
  };

  const storeBadge = String(storeName ?? '??').slice(0, 2).toUpperCase();
  const stepDone = (ok: boolean) => (ok ? T.lime : T.dimmer);

  const STEPS: Array<{ label: string; ok: boolean }> = counts
    ? [
        { label: 'Stock entries', ok: counts.stock > 0 },
        { label: 'Orders', ok: counts.orders > 0 },
        { label: 'Competitor activity', ok: counts.competitor },
        { label: 'In-store activity', ok: counts.inStore },
        { label: 'Trade evaluation', ok: counts.trade },
      ]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: 56, paddingHorizontal: 24, paddingBottom: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ color: T.dim, fontSize: 16 }}>‹</Text>
            <Text style={{ color: T.dim, fontSize: 12 }}>Back</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: alpha(T.lime, 0.18), paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, gap: 6 }}>
            <Animated.View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: T.lime,
                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
              }}
            />
            <Text style={{ color: T.lime, fontSize: 11, fontWeight: '600' }}>READY TO SUBMIT</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 22 }}>
          <View style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: T.lime }}>
            <Text style={{ color: T.bg, fontSize: 13, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: '700', color: T.ink, letterSpacing: -0.4 }}>{storeName}</Text>
            <Text style={{ fontSize: 12, color: T.dim, marginTop: 2 }}>Visit summary</Text>
          </View>
        </View>

        {!counts ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator color={T.lime} />
            <Text style={{ color: T.dim, fontSize: 12, marginTop: 10 }}>Loading summary…</Text>
          </View>
        ) : (
          <>
            {/* Stat grid */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 18 }}>
              <Stat label="Duration" value={formatElapsed(elapsed)} tone={T.cyan} />
              <Stat label="Photos" value={String(counts.photos)} tone={T.orange} />
              <Stat label="SKUs counted" value={String(counts.stock)} tone={T.lime} />
              <Stat label="Orders" value={String(counts.orders)} tone={T.magenta} />
            </View>

            {/* Step checklist */}
            <View
              style={{
                backgroundColor: T.card,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 10,
              }}
            >
              <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 6 }}>
                Sections
              </Text>
              {STEPS.map((s, i) => (
                <View
                  key={s.label}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingVertical: 8,
                    borderBottomWidth: i === STEPS.length - 1 ? 0 : 1,
                    borderBottomColor: T.line,
                  }}
                >
                  <View
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 9,
                      backgroundColor: s.ok ? T.lime : T.card2,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {s.ok && <Text style={{ color: T.bg, fontSize: 11, fontWeight: '700' }}>✓</Text>}
                  </View>
                  <Text style={{ flex: 1, color: stepDone(s.ok), fontSize: 13 }}>{s.label}</Text>
                  <Text style={{ color: stepDone(s.ok), fontSize: 11, fontWeight: '600' }}>
                    {s.ok ? 'submitted' : 'skipped'}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      {/* Sticky bottom */}
      <View
        style={{
          flexDirection: 'row',
          gap: 10,
          paddingHorizontal: 24,
          paddingTop: 8,
          paddingBottom: 16 + insets.bottom,
          backgroundColor: T.bg,
          borderTopWidth: 1,
          borderTopColor: T.line,
        }}
      >
        <SecondaryButton
          label="Back to edit"
          onPress={() => router.back()}
          disabled={submitting}
          style={{ flex: 0, minWidth: 120 }}
        />
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={submitting || !counts}
          onPress={handleSubmit}
          style={{
            flex: 1,
            paddingVertical: 14,
            paddingHorizontal: 16,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 8,
            backgroundColor: '#16A34A',
            opacity: submitting || !counts ? 0.5 : 1,
          }}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>Submit visit ✓</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <View
      style={{
        flexBasis: '47%',
        flexGrow: 1,
        backgroundColor: T.card,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: T.line,
        paddingHorizontal: 14,
        paddingVertical: 12,
      }}
    >
      <Text style={{ fontSize: 10.5, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600' }}>
        {label}
      </Text>
      <Text style={{ fontSize: 24, fontWeight: '700', color: tone, letterSpacing: -0.6, marginTop: 4 }}>
        {value}
      </Text>
    </View>
  );
}
