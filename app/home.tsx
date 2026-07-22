import { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import * as Location from 'expo-location';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getStores, Store } from '../lib/stores';
import { supabase } from '../lib/supabase';
import {
  TimeEntry,
  getOpenEntry,
  clockIn as clockInRequest,
  clockOut as clockOutRequest,
} from '../lib/time-entries';
import { startAudit } from '../lib/audits';
import { getAuditStep, setAuditStep, clearAuditStep } from '../lib/audit-progress';
import { clearCachedCredentials } from '../lib/offline-auth';
import { getCurrentUser } from '../lib/auth';
import {
  enqueue,
  getQueueSnapshot,
  findQueuedCheckInToday,
  findQueuedActiveAudit,
} from '../lib/offline-queue';
import { getProgressSnapshot } from '../lib/audit-progress';
import { getAllMappingsRaw } from '../lib/temp-id-map';
import { getFailures, clearFailures, FailureRecord } from '../lib/failures';
import { log } from '../lib/log';
import { T, alpha } from '../lib/tokens';
import BrandMark from '../components/rep/BrandMark';
import GradientButton from '../components/rep/GradientButton';
import SyncStatus from '../components/rep/SyncStatus';

function initials(email: string): string {
  if (!email) return '··';
  const local = email.split('@')[0] ?? email;
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return local.slice(0, 2).toUpperCase();
}

export default function HomeScreen() {
  const [stores, setStores] = useState<Store[]>([]);
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selected, setSelected] = useState<Store | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingStores, setLoadingStores] = useState(true);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [checkedIn, setCheckedIn] = useState(false);
  const [checkedInStores, setCheckedInStores] = useState<Set<number>>(new Set());
  const [openEntry, setOpenEntry] = useState<TimeEntry | null>(null);
  const [clockBusy, setClockBusy] = useState(false);
  const [startingAudit, setStartingAudit] = useState(false);
  const [checkInId, setCheckInId] = useState<number | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [auditCompleted, setAuditCompleted] = useState(false);
  const [inProgressAudit, setInProgressAudit] = useState<{ id: number; started_at: string } | null>(null);
  const [userEmail, setUserEmail] = useState<string>('');
  const [initialRestoreDone, setInitialRestoreDone] = useState(false);
  const [recentAudits, setRecentAudits] = useState<
    Array<{ id: number; started_at: string; ended_at: string; duration_seconds: number; store_name: string; trade_channel: string | null }>
  >([]);
  const [failures, setFailures] = useState<FailureRecord[]>([]);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    getStores()
      .then(setStores)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingStores(false));
  }, []);

  useEffect(() => {
    getOpenEntry().then(setOpenEntry).catch(() => {});
    getCurrentUser().then((u) => setUserEmail(u?.email ?? ''));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (loadingStores || stores.length === 0) return;
      let cancelled = false;
      (async () => {
        try {
          const user = await getCurrentUser();
          if (!user || cancelled) return;
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);

          // Server lookup for today's check-in. Tolerate offline failure —
          // we fall back to the queue.
          let checkIn: {
            id: number | null;
            store_id: number;
            latitude: number | null;
            longitude: number | null;
            checked_in_at: string;
          } | null = null;
          try {
            const r = await supabase
              .from('check_ins')
              .select('id, store_id, latitude, longitude, checked_in_at')
              .eq('user_id', user.id)
              .gte('checked_in_at', todayStart.toISOString())
              .order('checked_in_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (r.data) checkIn = r.data as unknown as typeof checkIn;
          } catch {
            // offline — fall through to queue
          }

          if (!checkIn) {
            const queued = await findQueuedCheckInToday().catch(() => null);
            if (queued && queued.storeId !== null) {
              checkIn = {
                id: null, // signals offline-pending; handleCheckOut blocks undo
                store_id: queued.storeId,
                latitude: queued.latitude,
                longitude: queued.longitude,
                checked_in_at: queued.checkedInAt,
              };
            }
          }

          if (cancelled || !checkIn) return;
          const store = stores.find((s) => s.id === checkIn!.store_id);
          if (!store) return;

          let completedAudit: { id: number } | null = null;
          let openAudit: { id: number; started_at: string } | null = null;
          try {
            const r = await supabase
              .from('audits')
              .select('id')
              .eq('user_id', user.id)
              .eq('store_id', checkIn.store_id)
              .not('ended_at', 'is', null)
              .gte('started_at', checkIn.checked_in_at)
              .limit(1)
              .maybeSingle();
            completedAudit = r.data ?? null;
          } catch {}

          try {
            const r = await supabase
              .from('audits')
              .select('id, started_at')
              .eq('user_id', user.id)
              .eq('store_id', checkIn.store_id)
              .is('ended_at', null)
              .gte('started_at', checkIn.checked_in_at)
              .order('started_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            openAudit = r.data ?? null;
          } catch {}

          // If server has neither a completed nor open audit, the audit may
          // still be queued offline. Surface it as in-progress with the
          // temp id so "Resume audit" works after an offline kill+launch.
          if (!completedAudit && !openAudit) {
            const queuedAudit = await findQueuedActiveAudit(checkIn.store_id).catch(() => null);
            if (queuedAudit) {
              openAudit = { id: queuedAudit.localAuditId, started_at: queuedAudit.startedAt };
            }
          }

          if (cancelled) return;
          setSelected(store);
          setSearch(store.store_name);
          if (checkIn.latitude !== null && checkIn.longitude !== null) {
            setCoords({ latitude: checkIn.latitude, longitude: checkIn.longitude });
          }
          setCheckedIn(true);
          // Server-sourced check_ins.id is a real bigint; queue-sourced is
          // unknown so use a negative sentinel to keep handleCheckOut safe.
          setCheckInId(checkIn.id ?? -Date.now());
          setCheckedInStores((prev) => new Set(prev).add(store.id));
          setAuditCompleted(!!completedAudit);
          setInProgressAudit(openAudit);
        } finally {
          if (!cancelled) setInitialRestoreDone(true);
        }
      })();
      return () => { cancelled = true; };
    }, [loadingStores, stores]),
  );

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getFailures()
        .then((f) => {
          if (!cancelled) setFailures(f);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      if (loadingStores) return;
      let cancelled = false;
      (async () => {
        const user = await getCurrentUser();
        if (!user || cancelled) return;
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const { data } = await supabase
          .from('audits')
          .select('id, store_id, started_at, ended_at, duration_seconds')
          .eq('user_id', user.id)
          .not('ended_at', 'is', null)
          .gte('started_at', sevenDaysAgo)
          .order('ended_at', { ascending: false })
          .limit(10);
        if (cancelled || !data) return;
        const storeMap = new Map(stores.map((s) => [s.id, s]));
        const rows = data.flatMap((row) => {
          const store = storeMap.get(row.store_id);
          if (!store) return [];
          return [
            {
              id: row.id,
              started_at: row.started_at,
              ended_at: row.ended_at,
              duration_seconds: row.duration_seconds ?? 0,
              store_name: store.store_name,
              trade_channel: store.trade_channel,
            },
          ];
        });
        setRecentAudits(rows);
      })();
      return () => { cancelled = true; };
    }, [loadingStores, stores]),
  );

  const handleClockToggle = async () => {
    if (!openEntry && !selected) {
      Alert.alert('Select a store', 'Pick a store before clocking in.');
      return;
    }
    setClockBusy(true);
    try {
      if (openEntry) {
        await clockOutRequest(openEntry.id, openEntry.clocked_in_at);
        setOpenEntry(null);
      } else {
        const entry = await clockInRequest(selected!.id, coords);
        setOpenEntry(entry);
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not update clock state.');
    } finally {
      setClockBusy(false);
    }
  };

  const handleViewFailures = () => {
    if (failures.length === 0) return;
    const lines = failures
      .slice(-10) // last 10 in alert; if there are more they're capped at 50 in the log
      .map((f, i) => `${i + 1}. ${f.summary}\n   ${new Date(f.at).toLocaleString()} · ${f.reason.slice(0, 80)}`)
      .join('\n\n');
    Alert.alert(
      `${failures.length} sync ${failures.length === 1 ? 'issue' : 'issues'}`,
      `These captures could not be sent to the server after multiple retries:\n\n${lines}\n\nCheck connectivity and try again. If they keep failing, re-capture on the dashboard.`,
      [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Dismiss all',
          style: 'destructive',
          onPress: async () => {
            await clearFailures();
            setFailures([]);
          },
        },
      ],
    );
  };

  const handleDebugDump = async () => {
    try {
      const [queue, progress, mappings, sessionRes] = await Promise.all([
        getQueueSnapshot().catch((e) => ({ error: String(e) })),
        getProgressSnapshot().catch((e) => ({ error: String(e) })),
        getAllMappingsRaw().catch((e) => ({ error: String(e) })),
        supabase.auth.getSession().catch((e) => ({ error: String(e) })),
      ]);
      const session = (sessionRes as any)?.data?.session;
      log('debug.dump', {
        queue,
        progress,
        tempIdMap: mappings,
        session: session
          ? {
              user_id: session.user?.id ?? null,
              email: session.user?.email ?? null,
              expires_at: session.expires_at ?? null,
            }
          : null,
      });
      Alert.alert('Debug dump', 'State snapshot written to logcat under tag [SI] debug.dump');
    } catch (e: any) {
      Alert.alert('Debug dump error', e?.message ?? String(e));
    }
  };

  const handleAccountMenu = () => {
    Alert.alert('Account', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        onPress: async () => {
          try {
            const { error } = await supabase.auth.signOut();
            if (error) throw error;
          } catch {
            await supabase.auth.signOut({ scope: 'local' });
          }
        },
      },
      {
        text: 'Forget this device',
        style: 'destructive',
        onPress: () => {
          Alert.alert(
            'Forget this device?',
            'This removes the offline login + biometric for this account on this phone. You will need to re-enter your password next time.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Forget',
                style: 'destructive',
                onPress: async () => {
                  await clearCachedCredentials();
                  try {
                    const { error } = await supabase.auth.signOut();
                    if (error) throw error;
                  } catch {
                    await supabase.auth.signOut({ scope: 'local' });
                  }
                },
              },
            ],
          );
        },
      },
    ]);
  };

  const filtered = stores.filter((s) =>
    s.store_name.toLowerCase().includes(search.toLowerCase()) ||
    s.trade_channel.toLowerCase().includes(search.toLowerCase()),
  );

  const handleSelect = async (store: Store) => {
    setSelected(store);
    setSearch(store.store_name);
    setDropdownOpen(false);
    setCheckedIn(false);
    setLoading(true);

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission denied', 'Location access is required to clock in.');
        setLoading(false);
        return;
      }

      if (checkedInStores.has(store.id)) {
        Alert.alert('Already clocked in', 'You have already clocked in to this store today.');
        setLoading(false);
        return;
      }

      let location = await Location.getLastKnownPositionAsync({
        maxAge: 60_000,
        requiredAccuracy: 100,
      });
      if (!location) {
        location = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Location request timed out.')), 30000),
          ),
        ]);
      }
      setCoords(location.coords);

      const user = await getCurrentUser();
      if (!user) {
        Alert.alert('Error', 'Not authenticated.');
        setLoading(false);
        return;
      }

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      try {
        const { data: existing } = await supabase
          .from('check_ins')
          .select('id')
          .eq('user_id', user.id)
          .eq('store_id', store.id)
          .gte('checked_in_at', todayStart.toISOString())
          .limit(1);
        if (existing && existing.length > 0) {
          setCheckedInStores((prev) => new Set(prev).add(store.id));
          Alert.alert('Already clocked in', 'You have already clocked in to this store today.');
          setLoading(false);
          return;
        }
      } catch {
        // Offline / network error on the dedup check — fall through and queue.
      }

      const checkInRow = {
        user_id: user.id,
        store_id: store.id,
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };

      try {
        const { data: inserted, error: insertError } = await supabase
          .from('check_ins')
          .insert(checkInRow)
          .select('id')
          .single();
        if (insertError) throw new Error(insertError.message);
        setCheckedInStores((prev) => new Set(prev).add(store.id));
        setCheckedIn(true);
        setCheckInId(inserted?.id ?? null);
      } catch {
        await enqueue('check_ins', checkInRow);
        setCheckedInStores((prev) => new Set(prev).add(store.id));
        setCheckedIn(true);
        // Negative sentinel: marks an offline check-in. handleCheckOut will
        // refuse to undo because the row hasn't landed server-side yet.
        setCheckInId(-Date.now());
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong');
    }

    setLoading(false);
  };

  const handleCheckOut = async () => {
    if (!selected) return;
    if (checkInId !== null && checkInId < 0) {
      Alert.alert(
        'Offline check-in pending',
        'This check-in has not synced yet. Reconnect and wait for sync before undoing it.',
      );
      return;
    }
    setCheckingOut(true);
    try {
      if (checkInId !== null) {
        const { error } = await supabase.from('check_ins').delete().eq('id', checkInId);
        if (error) {
          Alert.alert('Error', error.message);
          return;
        }
      }
      setCheckedInStores((prev) => {
        const next = new Set(prev);
        next.delete(selected.id);
        return next;
      });
      setCheckInId(null);
      setCheckedIn(false);
      setCoords(null);
      setSelected(null);
      setSearch('');
      setDropdownOpen(false);
      setAuditCompleted(false);
      setInProgressAudit(null);
      await clearAuditStep().catch(() => {});
    } finally {
      setCheckingOut(false);
    }
  };

  const handleStartAudit = async () => {
    if (!selected || !coords) return;
    setStartingAudit(true);
    try {
      let auditIdNum: number;
      let auditStartedAt: string;
      let route: '/store' | '/stock-on-hand' | '/cigarettes' | '/competitor-activity' | '/in-store-activity' | '/trade-evaluation' = '/store';
      if (inProgressAudit) {
        auditIdNum = inProgressAudit.id;
        auditStartedAt = inProgressAudit.started_at;
        const savedStep = await getAuditStep(auditIdNum).catch(() => null);
        if (
          savedStep === '/store' ||
          savedStep === '/stock-on-hand' ||
          savedStep === '/cigarettes' ||
          savedStep === '/competitor-activity' ||
          savedStep === '/in-store-activity' ||
          savedStep === '/trade-evaluation'
        ) {
          route = savedStep;
        }
      } else {
        const handle = await startAudit(selected.id, coords);
        auditIdNum = handle.id;
        auditStartedAt = handle.started_at;
        setInProgressAudit({ id: handle.id, started_at: handle.started_at });
        await setAuditStep(handle.id, '/store').catch(() => {});
      }
      router.push({
        pathname: route,
        params: {
          storeId: String(selected.id),
          storeName: selected.store_name,
          tradeChannel: selected.trade_channel,
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
          auditId: String(auditIdNum),
          auditStartedAt,
        },
      });
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not start audit.');
    } finally {
      setStartingAudit(false);
    }
  };

  const today = new Date().toLocaleDateString('en-ZA', { weekday: 'long', month: 'short', day: 'numeric' });
  const greetingName = userEmail ? userEmail.split('@')[0].split(/[._]/)[0] : 'there';
  const storeBadge = selected ? selected.store_name.slice(0, 2).toUpperCase() : '··';
  const hour = new Date().getHours();
  const greetingPrefix = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  if (loadingStores || !initialRestoreDone) {
    return (
      <View style={{ flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        <BrandMark size={64} />
        <ActivityIndicator color={T.orange} size="small" />
        <Text style={{ color: T.dim, fontSize: 13, letterSpacing: 0.4 }}>
          {loadingStores ? 'Loading stores…' : 'Restoring your session…'}
        </Text>
      </View>
    );
  }

  const showStickyActions = !!(selected && coords && checkedIn);

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: 56, paddingHorizontal: 24, paddingBottom: showStickyActions ? 32 : 32 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Greeting */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 22 }}>
          <BrandMark size={36} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11.5, color: T.dim, letterSpacing: 0.3 }}>{today}</Text>
            <Text style={{ fontSize: 20, fontWeight: '700', color: T.ink, letterSpacing: -0.4, marginTop: 1 }}>
              {greetingPrefix}, <Text style={{ textTransform: 'capitalize' }}>{greetingName}</Text>
            </Text>
          </View>
          <TouchableOpacity
            onPress={handleAccountMenu}
            onLongPress={handleDebugDump}
            delayLongPress={600}
            hitSlop={12}
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: T.cyan,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: T.bg, fontWeight: '700', fontSize: 12 }}>{initials(userEmail)}</Text>
          </TouchableOpacity>
        </View>

        {/* Status chips row */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          <SyncStatus />
          {failures.length > 0 && (
            <TouchableOpacity
              onPress={handleViewFailures}
              activeOpacity={0.85}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: alpha(T.red, 0.18),
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: alpha(T.red, 0.4),
              }}
            >
              <Text style={{ color: T.red, fontSize: 12 }}>⚠</Text>
              <Text style={{ color: T.red, fontSize: 11, fontWeight: '700' }}>
                {failures.length} sync {failures.length === 1 ? 'issue' : 'issues'} — tap
              </Text>
            </TouchableOpacity>
          )}
          {selected && (
          <TouchableOpacity
            onPress={handleClockToggle}
            disabled={clockBusy}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              backgroundColor: openEntry ? alpha(T.red, 0.18) : alpha(T.lime, 0.18),
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
              opacity: clockBusy ? 0.6 : 1,
            }}
          >
            {clockBusy ? (
              <ActivityIndicator color={openEntry ? T.red : T.lime} size="small" />
            ) : (
              <>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: openEntry ? T.red : T.lime }} />
                <Text style={{ color: openEntry ? T.red : T.lime, fontSize: 11, fontWeight: '700' }}>
                  {openEntry ? 'CLOCK OUT (shift)' : 'CLOCK IN (shift)'}
                </Text>
              </>
            )}
          </TouchableOpacity>
          )}
        </View>

        {/* Picker / hero */}
        <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8, paddingLeft: 4 }}>
          {checkedIn ? 'Active store' : 'Pick a store'}
        </Text>

        {checkedIn && selected ? (
          <View
            style={{
              backgroundColor: T.card,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: alpha(T.orange, 0.4),
            }}
          >
            <View style={{ padding: 18, gap: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    backgroundColor: T.orange,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>{storeBadge}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>
                    {selected.store_name}
                  </Text>
                  <Text numberOfLines={1} style={{ fontSize: 12, color: T.dim, marginTop: 2 }}>
                    {selected.trade_channel}
                  </Text>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: alpha(T.lime, 0.18),
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999,
                    gap: 4,
                  }}
                >
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: T.lime }} />
                  <Text style={{ color: T.lime, fontSize: 10.5, fontWeight: '700' }}>CLOCKED IN</Text>
                </View>
              </View>

              {/* Audit status row */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingTop: 12,
                  borderTopWidth: 1,
                  borderTopColor: T.line,
                }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: auditCompleted ? T.lime : inProgressAudit ? T.gold : T.dimmer,
                  }}
                />
                <Text style={{ color: T.dim, fontSize: 12, flex: 1 }}>
                  {auditCompleted
                    ? 'Audit complete · clock out to finish here.'
                    : inProgressAudit
                      ? 'Audit in progress — tap Resume to continue.'
                      : 'Audit not yet started.'}
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                backgroundColor: T.card2,
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 14,
                borderWidth: 1,
                borderColor: T.line,
              }}
            >
              <Text style={{ color: T.dimmer, fontSize: 16 }}>⌖</Text>
              <TextInput
                style={{ flex: 1, color: T.ink, fontSize: 15, padding: 0 }}
                placeholder="Search by store name or channel…"
                placeholderTextColor={T.dimmer}
                value={search}
                onChangeText={(text) => {
                  setSearch(text);
                  setDropdownOpen(true);
                  if (selected) {
                    setSelected(null);
                    setCoords(null);
                    setCheckedIn(false);
                  }
                }}
                onFocus={() => setDropdownOpen(true)}
              />
              {search.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setSearch('');
                    setDropdownOpen(true);
                  }}
                  hitSlop={8}
                >
                  <Text style={{ color: T.dimmer, fontSize: 15 }}>×</Text>
                </TouchableOpacity>
              )}
            </View>
            {!dropdownOpen && (
              <Text style={{ color: T.dim, fontSize: 12, marginTop: 10, paddingLeft: 4, lineHeight: 18 }}>
                Pick a store to clock in.
              </Text>
            )}
          </>
        )}

        {dropdownOpen && !checkedIn && (
          <View style={{ backgroundColor: T.card, borderRadius: 14, borderWidth: 1, borderColor: T.line, marginTop: 8, maxHeight: 320, overflow: 'hidden' }}>
            {filtered.length === 0 ? (
              <Text style={{ color: T.dim, fontSize: 13, padding: 16, textAlign: 'center' }}>No stores found</Text>
            ) : (
              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {filtered.map((item, index) => (
                  <TouchableOpacity
                    key={item.id.toString()}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderBottomWidth: index === filtered.length - 1 ? 0 : 1,
                      borderBottomColor: T.line,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                    }}
                    onPress={() => handleSelect(item)}
                  >
                    <View
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 10,
                        backgroundColor: T.card2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: T.dim, fontSize: 11, fontWeight: '700' }}>
                        {item.store_name.slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ color: T.ink, fontSize: 14, fontWeight: '500' }}>
                        {item.store_name}
                      </Text>
                      <Text numberOfLines={1} style={{ color: T.dim, fontSize: 11.5, marginTop: 2 }}>
                        {item.trade_channel}
                      </Text>
                    </View>
                    <Text style={{ color: T.dimmer, fontSize: 16 }}>›</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        )}

        {loading && (
          <View
            style={{
              marginTop: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              backgroundColor: alpha(T.cyan, 0.1),
              borderColor: alpha(T.cyan, 0.3),
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          >
            <ActivityIndicator color={T.cyan} size="small" />
            <Text style={{ color: T.cyan, fontSize: 12, flex: 1 }}>Capturing your location…</Text>
          </View>
        )}

        {/* Recent visits */}
        {recentAudits.length > 0 && (
          <View style={{ marginTop: 28 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8, paddingLeft: 4 }}>
              <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600' }}>
                Recent visits
              </Text>
              <Text style={{ fontSize: 11, color: T.dimmer }}>last 7 days</Text>
            </View>
            <View
              style={{
                backgroundColor: T.card,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                overflow: 'hidden',
              }}
            >
              {recentAudits.map((row, i) => {
                const date = new Date(row.ended_at);
                const dayLabel = date.toLocaleDateString('en-ZA', { weekday: 'short', month: 'short', day: 'numeric' });
                const timeLabel = date.toLocaleTimeString('en-ZA', { hour: 'numeric', minute: '2-digit' });
                const durMin = Math.max(1, Math.round(row.duration_seconds / 60));
                const badge = row.store_name.slice(0, 2).toUpperCase();
                return (
                  <View
                    key={row.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderBottomWidth: i === recentAudits.length - 1 ? 0 : 1,
                      borderBottomColor: T.line,
                    }}
                  >
                    <View
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 10,
                        backgroundColor: T.card2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: T.dim, fontSize: 11, fontWeight: '700' }}>{badge}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ color: T.ink, fontSize: 13.5, fontWeight: '600' }}>
                        {row.store_name}
                      </Text>
                      <Text numberOfLines={1} style={{ color: T.dim, fontSize: 11.5, marginTop: 2 }}>
                        {dayLabel} · {timeLabel}
                      </Text>
                    </View>
                    <View
                      style={{
                        backgroundColor: alpha(T.cyan, 0.16),
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                      }}
                    >
                      <Text style={{ color: T.cyan, fontSize: 10.5, fontWeight: '700' }}>{durMin}m</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Sticky bottom actions when checked in */}
      {showStickyActions && (
        <View
          style={{
            paddingHorizontal: 24,
            paddingTop: 12,
            paddingBottom: 16 + insets.bottom,
            backgroundColor: T.bg,
            borderTopWidth: 1,
            borderTopColor: T.line,
            gap: 10,
          }}
        >
          {!auditCompleted && (
            <GradientButton
              label={
                startingAudit
                  ? inProgressAudit
                    ? 'Resuming…'
                    : 'Starting…'
                  : inProgressAudit
                    ? 'Resume audit →'
                    : 'Start audit →'
              }
              loading={startingAudit}
              disabled={startingAudit || checkingOut}
              tone={inProgressAudit ? '#16A34A' : T.orange}
              onPress={() => handleStartAudit()}
            />
          )}
          <TouchableOpacity
            onPress={handleCheckOut}
            disabled={checkingOut || startingAudit}
            activeOpacity={0.85}
            style={{
              paddingVertical: 12,
              paddingHorizontal: 16,
              borderRadius: 14,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 8,
              backgroundColor: alpha(T.red, 0.18),
              borderWidth: 1,
              borderColor: alpha(T.red, 0.35),
              opacity: checkingOut || startingAudit ? 0.5 : 1,
            }}
          >
            {checkingOut ? (
              <ActivityIndicator color={T.red} size="small" />
            ) : (
              <Text style={{ color: T.red, fontWeight: '700', fontSize: 14 }}>Clock out</Text>
            )}
          </TouchableOpacity>
          <Text
            style={{
              color: T.dim,
              fontSize: 11,
              lineHeight: 15,
              textAlign: 'center',
              paddingHorizontal: 8,
            }}
          >
            Wrong store? Clock out and choose another.
          </Text>
        </View>
      )}
    </View>
  );
}
