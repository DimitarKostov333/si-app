import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { enqueueDbInsert } from '../lib/offline-queue';
import { endAudit } from '../lib/audits';
import { formatDuration } from '../lib/time-entries';
import AnimatedButton from '../components/AnimatedButton';

export default function TradeEvaluationScreen() {
  const router = useRouter();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [completing, setCompleting] = useState(false);

  const handleSave = async () => {
    if (submitted) return;
    if (!summary.trim()) {
      Alert.alert('Missing field', 'Please enter a summary before saving.');
      return;
    }

    setSubmitting(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { Alert.alert('Error', 'Not authenticated.'); setSubmitting(false); return; }

    const record = {
      user_id: user.id,
      store_id: Number(storeId),
      audit_id: auditId ? Number(auditId) : null,
      summary: summary.trim(),
    };

    try {
      const { error } = await supabase.from('trade_evaluation').insert(record);
      if (error) throw new Error(error.message);
      Alert.alert('Saved', 'Trade evaluation captured successfully.');
      setSubmitted(true);
    } catch (e: any) {
      try {
        await enqueueDbInsert('trade_evaluation', record);
        Alert.alert('Saved offline', 'Will upload when network is available.');
        setSubmitted(true);
      } catch (queueErr: any) {
        Alert.alert('Error', queueErr.message ?? e.message ?? 'Something went wrong');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEndAudit = async () => {
    if (summary.trim() && !submitted) {
      await handleSave();
    }

    if (!auditId || !auditStartedAt) {
      Alert.alert('Error', 'Audit was not started — return to home and start a new audit.');
      return;
    }

    setCompleting(true);
    try {
      const durationSeconds = await endAudit(Number(auditId), auditStartedAt);
      Alert.alert(
        'Audit Complete',
        `Duration: ${formatDuration(durationSeconds)}.`,
        [{ text: 'OK', onPress: () => router.replace('/home') }]
      );
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not end the audit. Try again when online.');
    } finally {
      setCompleting(false);
    }
  };

  return (
    <ScrollView className="flex-1 bg-gray-900" contentContainerClassName="px-8 pt-16 pb-10" keyboardShouldPersistTaps="handled">
      <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/home')}>
        <Text className="text-blue-400 text-sm mb-6">{'< Back'}</Text>
      </TouchableOpacity>

      <Text className="text-white text-2xl font-bold mb-1">Trade Evaluation</Text>
      <Text className="text-gray-500 text-xs mb-6">{storeName}</Text>

      <View className="mb-4">
        <TextInput
          className="bg-gray-800 border border-gray-700 rounded-lg p-4 text-white text-sm h-60"
          placeholder="Give a summary of any concerns or comments on what is happening inside the store"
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
          onPress={handleSave}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text className="text-white text-sm font-semibold">{submitted ? 'Saved' : 'Save'}</Text>
          )}
        </AnimatedButton>

        <AnimatedButton
          className={`flex-1 h-12 rounded-lg items-center justify-center ${
            completing ? 'bg-blue-800/50' : 'bg-blue-600'
          }`}
          disabled={completing}
          onPress={handleEndAudit}
        >
          {completing ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text className="text-white text-sm font-semibold">End Audit</Text>
          )}
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
