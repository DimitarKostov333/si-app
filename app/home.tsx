import { useState, useEffect, useRef } from 'react';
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
import { useRouter } from 'expo-router';
import { getStores, Store } from '../lib/stores';
import { supabase } from '../lib/supabase';
import AnimatedButton from '../components/AnimatedButton';

export default function HomeScreen() {
  const [stores, setStores] = useState<Store[]>([]);
  const [search, setSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selected, setSelected] = useState<Store | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingStores, setLoadingStores] = useState(true);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [checkedInStores, setCheckedInStores] = useState<Set<number>>(new Set());
  const router = useRouter();
  const lastCheckIn = useRef<number>(0);
  const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

  useEffect(() => {
    getStores()
      .then(setStores)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingStores(false));
  }, []);

  const filtered = stores.filter((s) =>
    s.store_name.toLowerCase().includes(search.toLowerCase()) ||
    s.trade_channel.toLowerCase().includes(search.toLowerCase())
  );

  const handleSelect = async (store: Store) => {
    setSelected(store);
    setSearch(store.store_name);
    setDropdownOpen(false);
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

      const location = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Location request timed out. Please check your browser location settings.')), 30000)
        ),
      ]);
      setCoords(location.coords);

      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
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

        const { error: insertError } = await supabase.from('check_ins').insert({
          user_id: user.id,
          store_id: store.id,
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        });
        if (insertError) {
          Alert.alert('Error', insertError.message);
        } else {
          lastCheckIn.current = now;
          setCheckedInStores((prev) => new Set(prev).add(store.id));
          router.push({
            pathname: '/store',
            params: {
              storeId: String(store.id),
              storeName: store.store_name,
              tradeChannel: store.trade_channel,
              latitude: String(location.coords.latitude),
              longitude: String(location.coords.longitude),
            },
          });
        }
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong');
    }

    setLoading(false);
  };

  return (
    <View className="flex-1 bg-gray-900 px-8 pt-16">
      <Text className="text-gray-400 text-xs mb-1.5 ml-1">Select Store</Text>

      <TextInput
        className="bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-white text-sm"
        placeholder="Search stores..."
        placeholderTextColor="#6b7280"
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          setDropdownOpen(true);
          if (selected) {
            setSelected(null);
            setCoords(null);
          }
        }}
        onFocus={() => setDropdownOpen(true)}
      />

      {dropdownOpen && (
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

      {selected && coords && (
        <View className="mt-6 bg-gray-800 rounded-lg p-4">
          <Text className="text-gray-400 text-xs mb-1">Store</Text>
          <Text className="text-white text-sm mb-3">{selected.store_name}</Text>
          <Text className="text-gray-400 text-xs mb-1">Trade Channel</Text>
          <Text className="text-white text-sm mb-3">{selected.trade_channel}</Text>
          <Text className="text-gray-400 text-xs mb-1">Latitude</Text>
          <Text className="text-white text-sm mb-3">{coords.latitude}</Text>
          <Text className="text-gray-400 text-xs mb-1">Longitude</Text>
          <Text className="text-white text-sm">{coords.longitude}</Text>
        </View>
      )}
    </View>
  );
}
