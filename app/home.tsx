import { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  FlatList,
} from 'react-native';
import * as Location from 'expo-location';
import { useRouter, useFocusEffect } from 'expo-router';
import { getStores, Store } from '../lib/stores';
import { supabase } from '../lib/supabase';
import {
  TimeEntry,
  getOpenEntry,
  clockIn as clockInRequest,
  clockOut as clockOutRequest,
} from '../lib/time-entries';
import { startAudit } from '../lib/audits';
import AnimatedButton from '../components/AnimatedButton';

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
  const router = useRouter();
  const lastCheckIn = useRef<number>(0);
  const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

  useEffect(() => {
    getStores()
      .then(setStores)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingStores(false));
  }, []);

  useEffect(() => {
    getOpenEntry().then(setOpenEntry).catch(() => {});
  }, []);

  // Restore active check-in / audit-completed state every time home regains focus
  // (e.g. after returning from /trade-evaluation via router.replace).
  useFocusEffect(
    useCallback(() => {
      if (loadingStores || stores.length === 0) return;
      let cancelled = false;
      (async () => {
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

        const { data: audit } = await supabase
          .from('audits')
          .select('id')
          .eq('user_id', user.id)
          .eq('store_id', checkIn.store_id)
          .not('ended_at', 'is', null)
          .gte('started_at', checkIn.checked_in_at)
          .limit(1)
          .maybeSingle();

        if (cancelled) return;
        setSelected(store);
        setSearch(store.store_name);
        setCoords({ latitude: checkIn.latitude, longitude: checkIn.longitude });
        setCheckedIn(true);
        setCheckInId(checkIn.id);
        setCheckedInStores((prev) => new Set(prev).add(store.id));
        setAuditCompleted(!!audit);
      })();
      return () => { cancelled = true; };
    }, [loadingStores, stores])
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
          // Try a global sign-out first; fall back to a local-only sign-out so
          // the user can sign out even when offline.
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
    s.trade_channel.toLowerCase().includes(search.toLowerCase())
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
        Alert.alert('Permission denied', 'Location access is required to check in.');
        setLoading(false);
        return;
      }

      const now = Date.now();
      if (now - lastCheckIn.current < COOLDOWN_MS) {
        const remaining = Math.ceil((COOLDOWN_MS - (now - lastCheckIn.current)) / 60000);
        Alert.alert('Please wait', `You can check in again in ${remaining} minute${remaining === 1 ? '' : 's'}.`);
        setLoading(false);
        return;
      }

      if (checkedInStores.has(store.id)) {
        Alert.alert('Already checked in', 'You have already checked in to this store today.');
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
            setTimeout(() => reject(new Error('Location request timed out.')), 30000)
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
        Alert.alert('Already checked in', 'You have already checked in to this store today.');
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
    } finally {
      setCheckingOut(false);
    }
  };

  const handleStartAudit = async () => {
    if (!selected || !coords) return;
    setStartingAudit(true);
    try {
      const handle = await startAudit(selected.id, coords);
      router.push({
        pathname: '/store',
        params: {
          storeId: String(selected.id),
          storeName: selected.store_name,
          tradeChannel: selected.trade_channel,
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
          auditId: String(handle.id),
          auditStartedAt: handle.started_at,
        },
      });
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not start audit.');
    } finally {
      setStartingAudit(false);
    }
  };

  return (
    <View className="flex-1 bg-gray-900 px-8 pt-16">
      <View className="flex-row items-center justify-between mb-6">
        {selected ? (
          <TouchableOpacity
            className={`flex-row items-center rounded-full px-4 py-2 ${
              openEntry ? 'bg-red-600/80' : 'bg-emerald-600'
            } ${clockBusy ? 'opacity-60' : ''}`}
            onPress={handleClockToggle}
            disabled={clockBusy}
          >
            {clockBusy ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text className="text-white text-xs font-semibold">
                {openEntry ? 'Clock Out' : 'Clock In'}
              </Text>
            )}
          </TouchableOpacity>
        ) : (
          <View />
        )}
        <TouchableOpacity onPress={handleLogout}>
          <Text className="text-blue-400 text-xs">Sign out</Text>
        </TouchableOpacity>
      </View>

      <Text className="text-gray-400 text-xs mb-1.5 ml-1">Select Store</Text>

      <TextInput
        className={`bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-sm ${
          checkedIn ? 'text-gray-500' : 'text-white'
        }`}
        placeholder="Search stores..."
        placeholderTextColor="#6b7280"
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
        onFocus={() => !checkedIn && setDropdownOpen(true)}
        editable={!checkedIn}
      />
      {checkedIn && (
        <Text className="text-amber-400 text-xs mt-1.5 ml-1">
          Checked in — tap "Check Out" below to switch stores.
        </Text>
      )}

      {dropdownOpen && !checkedIn && (
        <View className="bg-gray-800 border border-gray-700 rounded-lg mt-1 max-h-60">
          {loadingStores ? (
            <View className="p-4 items-center">
              <ActivityIndicator color="#fff" size="small" />
            </View>
          ) : filtered.length === 0 ? (
            <Text className="text-gray-500 text-sm p-4 text-center">No stores found</Text>
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.id.toString()}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <TouchableOpacity
                  className="px-4 py-3 border-b border-gray-700"
                  onPress={() => handleSelect(item)}
                >
                  <Text className="text-white text-sm">{item.store_name}</Text>
                  <Text className="text-gray-500 text-xs">{item.trade_channel}</Text>
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      {loading && (
        <View className="mt-6 items-center">
          <ActivityIndicator color="#fff" size="small" />
          <Text className="text-gray-400 text-xs mt-2">Capturing location...</Text>
        </View>
      )}

      {selected && coords && checkedIn && (
        <View className="mt-6 bg-gray-800 rounded-lg p-4">
          <Text className="text-gray-400 text-xs mb-1">Store</Text>
          <Text className="text-white text-sm mb-3">{selected.store_name}</Text>
          <Text className="text-gray-400 text-xs mb-1">Trade Channel</Text>
          <Text className="text-white text-sm mb-3">{selected.trade_channel}</Text>
          <Text className="text-gray-400 text-xs mb-1">Latitude</Text>
          <Text className="text-white text-sm mb-3">{coords.latitude}</Text>
          <Text className="text-gray-400 text-xs mb-1">Longitude</Text>
          <Text className="text-white text-sm mb-4">{coords.longitude}</Text>

          {auditCompleted ? (
            <View className="bg-emerald-600/20 border border-emerald-600/40 rounded-lg px-3 py-2 mb-3">
              <Text className="text-emerald-300 text-xs">
                Audit complete — tap "Check Out" to finish at this store.
              </Text>
            </View>
          ) : (
            <AnimatedButton
              className={`h-12 rounded-lg items-center justify-center ${
                startingAudit ? 'bg-blue-800/50' : 'bg-blue-600'
              }`}
              onPress={handleStartAudit}
              disabled={startingAudit || checkingOut}
            >
              {startingAudit ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text className="text-white text-sm font-semibold">Start Audit</Text>
              )}
            </AnimatedButton>
          )}

          <AnimatedButton
            className={`h-12 rounded-lg items-center justify-center mt-3 ${
              checkingOut ? 'bg-red-900/50' : 'bg-red-600/80'
            }`}
            onPress={handleCheckOut}
            disabled={checkingOut || startingAudit}
          >
            {checkingOut ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text className="text-white text-sm font-semibold">Check Out</Text>
            )}
          </AnimatedButton>
        </View>
      )}
    </View>
  );
}
