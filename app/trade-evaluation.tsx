import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { enqueueDbInsert } from '../lib/offline-queue';
import { getCurrentUser } from '../lib/auth';
import { setAuditStep, getFormDraft, setFormDraft, clearFormDraft } from '../lib/audit-progress';
import { sanitizeText, NOTES_MAX } from '../lib/validation';
import { T, alpha } from '../lib/tokens';
import SecondaryButton from '../components/rep/SecondaryButton';
import FieldLabel from '../components/rep/FieldLabel';
import VoiceInputButton from '../components/rep/VoiceInputButton';

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function TradeEvaluationScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
    if (auditId) setAuditStep(Number(auditId), '/trade-evaluation').catch(() => {});
  }, [auditId]);

  const draftRestored = useRef(false);
  useEffect(() => {
    if (!auditId || draftRestored.current) return;
    draftRestored.current = true;
    getFormDraft<{ summary: string }>(Number(auditId), '/trade-evaluation')
      .then((d) => {
        if (d?.summary) setSummary(d.summary);
      })
      .catch(() => {});
  }, [auditId]);

  useEffect(() => {
    if (!auditId || !draftRestored.current || submitted) return;
    const handle = setTimeout(() => {
      if (!summary.trim()) {
        clearFormDraft(Number(auditId), '/trade-evaluation').catch(() => {});
      } else {
        setFormDraft(Number(auditId), '/trade-evaluation', { summary }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, summary, submitted]);

  useEffect(() => {
    if (auditId && submitted) {
      clearFormDraft(Number(auditId), '/trade-evaluation').catch(() => {});
    }
  }, [auditId, submitted]);

  const handleSave = async () => {
    if (submitted) return;
    if (!summary.trim()) {
      Alert.alert('Missing field', 'Please enter a summary before saving.');
      return;
    }

    setSubmitting(true);
    const user = await getCurrentUser();
    if (!user) {
      Alert.alert('Error', 'Not authenticated.');
      setSubmitting(false);
      return;
    }

    const record = {
      user_id: user.id,
      store_id: Number(storeId),
      audit_id: auditId ? Number(auditId) : null,
      summary: sanitizeText(summary, NOTES_MAX),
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
      router.push({
        pathname: '/audit-summary',
        params: { storeId, storeName, auditId, auditStartedAt },
      });
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Could not open summary.');
    } finally {
      setCompleting(false);
    }
  };

  const storeBadge = String(storeName ?? '??').slice(0, 2).toUpperCase();

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: 56, paddingHorizontal: 24, paddingBottom: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
            hitSlop={12}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text style={{ color: T.dim, fontSize: 16 }}>‹</Text>
            <Text style={{ color: T.dim, fontSize: 12 }}>Back</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          {auditStartedAt && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: alpha(T.orange, 0.18),
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: 999,
                gap: 6,
              }}
            >
              <Animated.View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: T.orange,
                  opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
                }}
              />
              <Text style={{ color: T.orange, fontSize: 11, fontWeight: '600' }}>
                {formatElapsed(elapsed)} elapsed
              </Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <View style={{ width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: T.gold }}>
            <Text style={{ color: T.bg, fontSize: 12, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>{storeName}</Text>
            <Text style={{ fontSize: 11.5, color: T.dim, marginTop: 2 }}>Trade evaluation · last step</Text>
          </View>
          {submitted && (
            <View style={{ backgroundColor: alpha(T.lime, 0.18), paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
              <Text style={{ color: T.lime, fontSize: 10.5, fontWeight: '700' }}>SUBMITTED</Text>
            </View>
          )}
        </View>

        {/* Summary */}
        <View style={{ marginBottom: 14 }}>
          <FieldLabel
            hint={
              <VoiceInputButton
                disabled={submitted || submitting}
                onTranscript={(t) => setSummary((prev) => (prev ? `${prev} ${t}` : t))}
              />
            }
          >
            Summary
          </FieldLabel>
          <TextInput
            value={summary}
            onChangeText={setSummary}
            multiline
            placeholder="Press the Dictate button and speak the notes you want to record, they will be converted to text here"
            placeholderTextColor={T.dimmer}
            editable={!submitted}
            maxLength={NOTES_MAX}
            style={{
              backgroundColor: T.card2,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: T.line,
              minHeight: 200,
              padding: 14,
              color: submitted ? T.dim : T.ink,
              fontSize: 14,
              textAlignVertical: 'top',
            }}
          />
        </View>

        <View
          style={{
            backgroundColor: alpha(T.cyan, 0.1),
            borderColor: alpha(T.cyan, 0.3),
            borderWidth: 1,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <Text style={{ color: T.cyan, fontSize: 11.5, lineHeight: 16 }}>
            Tap Review &amp; submit to see a recap of this visit before submitting.
          </Text>
        </View>
      </ScrollView>

      {/* Sticky bottom actions */}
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
          label={submitting ? 'Saving…' : submitted ? 'Saved' : 'Save'}
          onPress={handleSave}
          disabled={submitting || submitted}
          style={{ flex: 0, minWidth: 110 }}
        />
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={completing}
          onPress={handleEndAudit}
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
            opacity: completing ? 0.5 : 1,
          }}
        >
          {completing ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>Review &amp; submit →</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}
