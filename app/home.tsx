import { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  FlatList,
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
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const lastCheckIn = useRef<number>(0);
  const COOLDOWN_MS = 5 * 60 * 1000;

  useEffect(() => {
    getStores()
      .then(setStores)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingStores(false));
  }, []);

  useEffect(() => {
    getOpenEntry().then(setOpenEntry).catch(() => {});
    supabase.auth.getUser().then(({ data }) => setUserEmail(data.user?.email ?? ''));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (loadingStores || stores.length === 0) return;
      let cancelled = false;
      (async () => {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (!user || cancelled) return;
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);

          const { data: checkIn } = await supabase
            .from('check_ins')
            .select('id, store_id, latitude, longitude, checked_in_at')
            .eq('user_id', user.id)
            .gte('checked_in_at', todayStart.toISOString())
            .order('checked_in_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (cancelled || !checkIn) return;
          const store = stores.find((s) => s.id === checkIn.store_id);
          if (!store) return;

          const { data: completedAudit } = await supabase
            .from('audits')
            .select('id')
            .eq('user_id', user.id)
            .eq('store_id', checkIn.store_id)
            .not('ended_at', 'is', null)
            .gte('started_at', checkIn.checked_in_at)
            .limit(1)
            .maybeSingle();

          const { data: openAudit } = await supabase
            .from('audits')
            .select('id, started_at')
            .eq('user_id', user.id)
            .eq('store_id', checkIn.store_id)
            .is('ended_at', null)
            .gte('started_at', checkIn.checked_in_at)
            .order('started_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (cancelled) return;
          setSelected(store);
          setSearch(store.store_name);
          setCoords({ latitude: checkIn.latitude, longitude: checkIn.longitude });
          setCheckedIn(true);
          setCheckInId(checkIn.id);
          setCheckedInStores((prev) => new Set(prev).add(store.id));
          setAuditCompleted(!!completedAudit);
          setInProgressAudit(openAudit ? { id: openAudit.id, started_at: openAudit.started_at } : null);
        } finally {
          if (!cancelled) setInitialRestoreDone(true);
        }
      })();
      return () => { cancelled = true; };
    }, [loadingStores, stores]),
  );

  useFocusEffect(
    useCallback(() => {
      if (loadingStores) return;
      let cancelled = false;
      (async () => {
        const { data: { user } } = await supabase.auth.getUser();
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

  const handleLogout = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          try {
            const { error } = await supabase.auth.signOut();
            if (error) throw error;
          } catch {
            await supabase.auth.signOut({ scope: 'local' });
          }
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

      const now = Date.now();
      if (now - lastCheckIn.current < COOLDOWN_MS) {
        const remaining = Math.ceil((COOLDOWN_MS - (now - lastCheckIn.current)) / 60000);
        Alert.alert('Please wait', `You can clock in again in ${remaining} minute${remaining === 1 ? '' : 's'}.`);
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

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Error', 'Not authenticated.');
        setLoading(false);
        return;
      }

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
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

      const { data: inserted, error: insertError } = await supabase
        .from('check_ins')
        .insert({
          user_id: user.id,
          store_id: store.id,
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        })
        .select('id')
        .single();
      if (insertError) {
        Alert.alert('Error', insertError.message);
      } else {
        lastCheckIn.current = now;
        setCheckedInStores((prev) => new Set(prev).add(store.id));
        setCheckedIn(true);
        setCheckInId(inserted?.id ?? null);
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong');
    }

    setLoading(false);
  };

  const handleCheckOut = async () => {
    if (!selected) return;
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
      lastCheckIn.current = 0;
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
      let route: '/store' | '/orders' | '/competitor-activity' | '/in-store-activity' | '/trade-evaluation' = '/store';
      if (inProgressAudit) {
        auditIdNum = inProgressAudit.id;
        auditStartedAt = inProgressAudit.started_at;
        const savedStep = await getAuditStep(auditIdNum).catch(() => null);
        if (
          savedStep === '/store' ||
          savedStep === '/orders' ||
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
            onPress={handleLogout}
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
              <FlatList
                data={filtered}
                keyExtractor={(item) => item.id.toString()}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item, index }) => (
                  <TouchableOpacity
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
                )}
              />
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
