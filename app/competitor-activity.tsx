import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Image,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../lib/supabase';
import { uploadPhoto, buildFolderName } from '../lib/photos';
import AnimatedButton from '../components/AnimatedButton';

export default function CompetitorActivityScreen() {
  const router = useRouter();
  const { storeId, storeName } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
  }>();

  const [photo1, setPhoto1] = useState<string | null>(null);
  const [photo2, setPhoto2] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const pickPhoto = async (setPhoto: (uri: string | null) => void) => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission denied', 'Camera access is required to take photos.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      quality: 0.7,
      allowsEditing: false,
    });

    if (!result.canceled && result.assets[0]) {
      setPhoto(result.assets[0].uri);
    }
  };

  const folderRef = buildFolderName(storeName ?? 'store');

  const handleSubmit = async () => {
    if (submitted) {
      Alert.alert('Already submitted', 'Competitor activity has already been submitted for this store.');
      return;
    }

    if (!photo1 || !photo2) {
      Alert.alert('Missing photos', 'Please capture both photos before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { Alert.alert('Error', 'Not authenticated.'); return; }

      const photo1Path = await uploadPhoto(photo1, 'competitor-photos', `${folderRef}/photo_1.jpg`);
      const photo2Path = await uploadPhoto(photo2, 'competitor-photos', `${folderRef}/photo_2.jpg`);

      const { error } = await supabase.from('competitor_activity').insert({
        user_id: user.id,
        store_id: Number(storeId),
        photo_1_path: photo1Path,
        photo_2_path: photo2Path,
        notes: notes || null,
      });

      if (error) {
        Alert.alert('Error', error.message);
      } else {
        Alert.alert('Saved', 'Competitor activity captured successfully.');
        setSubmitted(true);
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView className="flex-1 bg-gray-900" contentContainerClassName="px-8 pt-16 pb-10">
      <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/home')}>
        <Text className="text-blue-400 text-sm mb-6">{'< Back'}</Text>
      </TouchableOpacity>

      <Text className="text-white text-2xl font-bold mb-1">Competitor Activity</Text>
      <Text className="text-gray-500 text-xs mb-6">{storeName}</Text>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Photo 1</Text>
        <TouchableOpacity
          className="bg-gray-800 border border-gray-700 rounded-lg h-48 items-center justify-center overflow-hidden"
          onPress={() => !submitted && pickPhoto(setPhoto1)}
          disabled={submitted}
        >
          {photo1 ? (
            <Image source={{ uri: photo1 }} className="w-full h-full" resizeMode="cover" />
          ) : (
            <Text className="text-gray-500 text-sm">Tap to take photo</Text>
          )}
        </TouchableOpacity>
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Photo 2</Text>
        <TouchableOpacity
          className="bg-gray-800 border border-gray-700 rounded-lg h-48 items-center justify-center overflow-hidden"
          onPress={() => !submitted && pickPhoto(setPhoto2)}
          disabled={submitted}
        >
          {photo2 ? (
            <Image source={{ uri: photo2 }} className="w-full h-full" resizeMode="cover" />
          ) : (
            <Text className="text-gray-500 text-sm">Tap to take photo</Text>
          )}
        </TouchableOpacity>
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Notes</Text>
        <TextInput
          className="bg-gray-800 border border-gray-700 rounded-lg p-4 text-white text-sm h-32"
          placeholder="Enter notes about competitor activity..."
          placeholderTextColor="#6b7280"
          value={notes}
          onChangeText={setNotes}
          multiline
          textAlignVertical="top"
          editable={!submitted}
        />
      </View>

      <View className="flex-row gap-3 mt-4 mb-4">
        <AnimatedButton
          className={`flex-1 h-12 rounded-lg items-center justify-center ${
            submitting || submitted ? 'bg-green-800/50' : 'bg-green-600'
          }`}
          disabled={submitting || submitted}
          onPress={handleSubmit}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text className="text-white text-sm font-semibold">{submitted ? 'Saved' : 'Save'}</Text>
          )}
        </AnimatedButton>

        <AnimatedButton
          className="flex-1 h-12 bg-red-400/80 rounded-lg items-center justify-center"
          onPress={() => router.push({ pathname: '/in-store-activity', params: { storeId, storeName } })}
        >
          <Text className="text-white text-sm font-semibold">Go to In Store Activity</Text>
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
