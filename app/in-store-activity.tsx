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

export default function InStoreActivityScreen() {
  const router = useRouter();
  const { storeId, storeName } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
  }>();

  const [photos, setPhotos] = useState<(string | null)[]>([null, null, null, null]);
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const folderRef = buildFolderName(storeName ?? 'store');

  const pickPhoto = async (index: number) => {
    if (submitted) return;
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
      setPhotos((prev) => {
        const updated = [...prev];
        updated[index] = result.assets[0].uri;
        return updated;
      });
    }
  };

  const handleSubmit = async () => {
    if (submitted) {
      Alert.alert('Already submitted', 'In-store activity has already been submitted for this store.');
      return;
    }

    const hasAnyPhoto = photos.some((p) => p !== null);
    if (!hasAnyPhoto) {
      Alert.alert('Missing photos', 'Please capture at least one photo.');
      return;
    }

    setSubmitting(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { Alert.alert('Error', 'Not authenticated.'); return; }

      const photoPaths: (string | null)[] = [];
      for (let i = 0; i < photos.length; i++) {
        if (photos[i]) {
          const path = await uploadPhoto(photos[i]!, 'in-store-photos', `${folderRef}/photo_${i + 1}.jpg`);
          photoPaths.push(path);
        } else {
          photoPaths.push(null);
        }
      }

      const { error } = await supabase.from('in_store_activity').insert({
        user_id: user.id,
        store_id: Number(storeId),
        photo_1_path: photoPaths[0],
        photo_2_path: photoPaths[1],
        photo_3_path: photoPaths[2],
        photo_4_path: photoPaths[3],
        summary: summary || null,
      });

      if (error) {
        Alert.alert('Error', error.message);
      } else {
        Alert.alert('Saved', 'In-store activity captured successfully.');
        setSubmitted(true);
      }
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView className="flex-1 bg-gray-900" contentContainerClassName="px-8 pt-16 pb-10" keyboardShouldPersistTaps="handled">
      <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/home')}>
        <Text className="text-blue-400 text-sm mb-6">{'< Back'}</Text>
      </TouchableOpacity>

      <Text className="text-white text-2xl font-bold mb-1">In Store Activity</Text>
      <Text className="text-gray-500 text-xs mb-6">{storeName}</Text>

      <View className="flex-row flex-wrap gap-3 mb-4">
        {photos.map((photo, index) => (
          <View key={index} className="w-[48%]">
            <Text className="text-gray-400 text-xs mb-1.5 ml-1">Photo {index + 1}</Text>
            <TouchableOpacity
              className="bg-gray-800 border border-gray-700 rounded-lg h-40 items-center justify-center overflow-hidden"
              onPress={() => pickPhoto(index)}
              disabled={submitted}
            >
              {photo ? (
                <Image source={{ uri: photo }} className="w-full h-full" resizeMode="cover" />
              ) : (
                <Text className="text-gray-500 text-sm">Tap to take photo</Text>
              )}
            </TouchableOpacity>
          </View>
        ))}
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Summary</Text>
        <TextInput
          className="bg-gray-800 border border-gray-700 rounded-lg p-4 text-white text-sm h-40"
          placeholder="Enter summary of in-store activity..."
          placeholderTextColor="#6b7280"
          value={summary}
          onChangeText={setSummary}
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
          onPress={async () => {
            const hasAnyPhoto = photos.some((p) => p !== null);
            if (!submitted && hasAnyPhoto) {
              await handleSubmit();
            }
            router.push({ pathname: '/trade-evaluation', params: { storeId, storeName } });
          }}
        >
          <Text className="text-white text-sm font-semibold">Go to Trade Evaluation</Text>
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
