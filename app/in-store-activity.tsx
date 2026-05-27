import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Image,
  TextInput,
  Alert,
  Animated,
  Easing,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../lib/supabase';
import { uploadPhoto, buildFolderName, buildPhotoFilename, cleanupLocalPhoto } from '../lib/photos';
import { enqueuePhotoSubmission, persistPhoto } from '../lib/offline-queue';
import { getCurrentUser } from '../lib/auth';
import { setAuditStep, getFormDraft, setFormDraft, clearFormDraft } from '../lib/audit-progress';
import { sanitizeText, NOTES_MAX } from '../lib/validation';
import { T, alpha } from '../lib/tokens';
import GradientButton from '../components/rep/GradientButton';
import SecondaryButton from '../components/rep/SecondaryButton';
import FieldLabel from '../components/rep/FieldLabel';
import VoiceInputButton from '../components/rep/VoiceInputButton';
import SavingOverlay from '../components/rep/SavingOverlay';

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SLOT_LABELS = ['Storefront', 'Promo / endcap', 'Shelf condition', 'Other'] as const;

function PhotoSlot({
  uri,
  onPress,
  onRemove,
  disabled,
  index,
  synced,
}: {
  uri: string | null;
  onPress: () => void;
  onRemove?: () => void;
  disabled?: boolean;
  index: number;
  synced?: boolean;
}) {
  const badgeColor = synced ? T.lime : T.cyan;
  const badgeText = synced ? 'SYNCED' : 'SAVED';
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onPress}
      disabled={disabled}
      style={{
        flex: 1,
        aspectRatio: 1,
        borderRadius: 14,
        backgroundColor: T.card,
        borderWidth: uri ? 1 : 2,
        borderStyle: uri ? 'solid' : 'dashed',
        borderColor: uri ? T.line : alpha(T.lime, 0.5),
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        opacity: disabled ? 0.6 : 1,
      }}
    >
      {uri ? (
        <>
          <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          <View
            style={{
              position: 'absolute',
              bottom: 6,
              right: 6,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: badgeColor,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: T.bg, fontSize: 9, fontWeight: '700', letterSpacing: 0.4 }}>{badgeText}</Text>
          </View>
          <View
            style={{
              position: 'absolute',
              top: 6,
              left: 6,
              backgroundColor: alpha(T.bg, 0.65),
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 6,
            }}
          >
            <Text style={{ color: T.ink, fontSize: 9.5, fontWeight: '700' }}>{index + 1}</Text>
          </View>
          {onRemove && !disabled && (
            <TouchableOpacity
              onPress={onRemove}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={{
                position: 'absolute',
                top: 6,
                right: 6,
                width: 22,
                height: 22,
                borderRadius: 11,
                backgroundColor: alpha(T.bg, 0.75),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: T.ink, fontSize: 12, fontWeight: '700', lineHeight: 14 }}>✕</Text>
            </TouchableOpacity>
          )}
        </>
      ) : (
        <>
          <Text style={{ fontSize: 24, color: T.lime }}>⊙</Text>
          <Text style={{ fontSize: 10, color: T.lime, fontWeight: '700', marginTop: 4, letterSpacing: 0.4 }}>
            TAP
          </Text>
          <Text style={{ fontSize: 10, color: T.dim, marginTop: 2, paddingHorizontal: 8, textAlign: 'center' }}>
            {SLOT_LABELS[index]}
          </Text>
        </>
      )}
    </TouchableOpacity>
  );
}

export default function InStoreActivityScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const [photos, setPhotos] = useState<(string | null)[]>([null, null, null, null]);
  const [photoSyncs, setPhotoSyncs] = useState<boolean[]>([false, false, false, false]);
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<{ index: number; total: number; fraction: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // See competitor-activity for the rationale: the watchdog dismisses the
  // overlay if no progress is reported within SavingOverlay's threshold, and
  // we suppress later alerts so the user isn't surprised after moving on.
  const abandonedRef = useRef(false);
  const handleStuck = () => {
    abandonedRef.current = true;
    setSubmitting(false);
    setProgress(null);
  };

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
    if (auditId) setAuditStep(Number(auditId), '/in-store-activity').catch(() => {});
  }, [auditId]);

  const draftRestored = useRef(false);
  useEffect(() => {
    if (!auditId || draftRestored.current) return;
    draftRestored.current = true;
    getFormDraft<{ summary: string }>(Number(auditId), '/in-store-activity')
      .then((d) => {
        if (d?.summary) setSummary(d.summary);
      })
      .catch(() => {});
  }, [auditId]);

  useEffect(() => {
    if (!auditId || !draftRestored.current || submitted) return;
    const handle = setTimeout(() => {
      if (!summary.trim()) {
        clearFormDraft(Number(auditId), '/in-store-activity').catch(() => {});
      } else {
        setFormDraft(Number(auditId), '/in-store-activity', { summary }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, summary, submitted]);

  useEffect(() => {
    if (auditId && submitted) {
      clearFormDraft(Number(auditId), '/in-store-activity').catch(() => {});
    }
  }, [auditId, submitted]);

  const folderRef = buildFolderName(storeName ?? 'store');

  const setPhotoAt = (index: number, uri: string) => {
    setPhotos((prev) => {
      const updated = [...prev];
      updated[index] = uri;
      return updated;
    });
    setPhotoSyncs((prev) => {
      const updated = [...prev];
      updated[index] = false;
      return updated;
    });
  };

  const removePhotoAt = (index: number) => {
    setPhotos((prev) => {
      const updated = [...prev];
      updated[index] = null;
      return updated;
    });
    setPhotoSyncs((prev) => {
      const updated = [...prev];
      updated[index] = false;
      return updated;
    });
  };

  const takeFromCamera = async (index: number) => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission denied', 'Camera access is required to take photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false });
    if (!result.canceled && result.assets[0]) setPhotoAt(index, result.assets[0].uri);
  };

  const pickFromLibrary = async (index: number) => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission denied', 'Photo library access is required.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      quality: 0.7,
      allowsEditing: false,
      mediaTypes: ['images'],
    });
    if (!result.canceled && result.assets[0]) setPhotoAt(index, result.assets[0].uri);
  };

  const pickPhoto = (index: number) => {
    if (submitted || submitting) return;
    Alert.alert('Add photo', undefined, [
      { text: 'Take photo', onPress: () => takeFromCamera(index) },
      { text: 'Choose from library', onPress: () => pickFromLibrary(index) },
      { text: 'Cancel', style: 'cancel' },
    ]);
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

    abandonedRef.current = false;
    setSubmitting(true);
    const user = await getCurrentUser();
    if (!user) {
      if (!abandonedRef.current) Alert.alert('Error', 'Not authenticated.');
      setSubmitting(false);
      return;
    }

    const filledIndexes = photos.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    const remoteByIndex: (string | null)[] = [null, null, null, null];
    for (const i of filledIndexes) {
      remoteByIndex[i] = `${folderRef}/${buildPhotoFilename()}`;
    }

    try {
      const totalUploads = filledIndexes.length;
      const photoPaths: (string | null)[] = [null, null, null, null];
      for (let n = 0; n < filledIndexes.length; n++) {
        const i = filledIndexes[n];
        setProgress({ index: n + 1, total: totalUploads, fraction: 0 });
        const path = await uploadPhoto(
          photos[i]!,
          'in-store-photos',
          remoteByIndex[i]!,
          (f) => setProgress({ index: n + 1, total: totalUploads, fraction: f }),
        );
        photoPaths[i] = path;
      }

      const { error } = await supabase.from('in_store_activity').insert({
        user_id: user.id,
        store_id: Number(storeId),
        audit_id: auditId ? Number(auditId) : null,
        photo_1_path: photoPaths[0],
        photo_2_path: photoPaths[1],
        photo_3_path: photoPaths[2],
        photo_4_path: photoPaths[3],
        summary: sanitizeText(summary, NOTES_MAX) || null,
      });

      if (error) throw new Error(error.message);

      setPhotoSyncs((prev) => {
        const updated = [...prev];
        for (const i of filledIndexes) updated[i] = true;
        return updated;
      });

      // Photos are durably uploaded; drop the local cache copies.
      await Promise.all(filledIndexes.map((i) => cleanupLocalPhoto(photos[i])));

      if (!abandonedRef.current) Alert.alert('Saved', 'In-store activity captured successfully.');
      setSubmitted(true);
    } catch (e: any) {
      try {
        const photoSpecs = [];
        for (const i of filledIndexes) {
          const persisted = await persistPhoto(photos[i]!);
          photoSpecs.push({
            localPath: persisted,
            bucket: 'in-store-photos',
            remotePath: remoteByIndex[i]!,
            recordField: `photo_${i + 1}_path`,
          });
        }
        await enqueuePhotoSubmission({
          table: 'in_store_activity',
          photos: photoSpecs,
          recordTemplate: {
            user_id: user.id,
            store_id: Number(storeId),
            audit_id: auditId ? Number(auditId) : null,
            photo_1_path: null,
            photo_2_path: null,
            photo_3_path: null,
            photo_4_path: null,
            summary: sanitizeText(summary, NOTES_MAX) || null,
          },
        });
        // Original picker temps are no longer needed — they were copied into
        // pending_photos/ by persistPhoto. The queue cleans those up on success.
        await Promise.all(filledIndexes.map((i) => cleanupLocalPhoto(photos[i])));
        if (!abandonedRef.current) Alert.alert('Saved offline', 'Will upload when network is available.');
        setSubmitted(true);
      } catch (queueErr: any) {
        if (!abandonedRef.current) Alert.alert('Error', queueErr.message ?? e.message ?? 'Something went wrong');
      }
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  const storeBadge = String(storeName ?? '??').slice(0, 2).toUpperCase();
  const filledCount = photos.filter(Boolean).length;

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
          <View style={{ width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: T.lime }}>
            <Text style={{ color: T.bg, fontSize: 12, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>{storeName}</Text>
            <Text style={{ fontSize: 11.5, color: T.dim, marginTop: 2 }}>In-store activity</Text>
          </View>
          {submitted && (
            <View style={{ backgroundColor: alpha(T.lime, 0.18), paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
              <Text style={{ color: T.lime, fontSize: 10.5, fontWeight: '700' }}>SUBMITTED</Text>
            </View>
          )}
        </View>

        {/* Photos */}
        <View style={{ marginBottom: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8, paddingLeft: 4 }}>
            <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600' }}>
              Photos
            </Text>
            <Text style={{ fontSize: 11, color: filledCount > 0 ? T.lime : T.dim, fontWeight: '600' }}>
              {filledCount} / 4 captured
            </Text>
          </View>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <PhotoSlot uri={photos[0]} onPress={() => pickPhoto(0)} onRemove={() => removePhotoAt(0)} disabled={submitted || submitting} index={0} synced={photoSyncs[0]} />
              <PhotoSlot uri={photos[1]} onPress={() => pickPhoto(1)} onRemove={() => removePhotoAt(1)} disabled={submitted || submitting} index={1} synced={photoSyncs[1]} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <PhotoSlot uri={photos[2]} onPress={() => pickPhoto(2)} onRemove={() => removePhotoAt(2)} disabled={submitted || submitting} index={2} synced={photoSyncs[2]} />
              <PhotoSlot uri={photos[3]} onPress={() => pickPhoto(3)} onRemove={() => removePhotoAt(3)} disabled={submitted || submitting} index={3} synced={photoSyncs[3]} />
            </View>
          </View>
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
              minHeight: 130,
              padding: 14,
              color: submitted ? T.dim : T.ink,
              fontSize: 14,
              textAlignVertical: 'top',
            }}
          />
        </View>
      </ScrollView>

      {/* Sticky bottom actions */}
      <View
        style={{
          paddingHorizontal: 24,
          paddingTop: 8,
          paddingBottom: 16 + insets.bottom,
          backgroundColor: T.bg,
          borderTopWidth: 1,
          borderTopColor: T.line,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <SecondaryButton
            label={submitting ? 'Saving…' : submitted ? 'Saved' : 'Save'}
            onPress={handleSubmit}
            disabled={submitting || submitted}
            style={{ flex: 0, minWidth: 110 }}
          />
          <GradientButton
            label="Next: trade →"
            disabled={submitting}
            onPress={async () => {
              const hasAnyPhoto = photos.some((p) => p !== null);
              if (!submitted && hasAnyPhoto) {
                await handleSubmit();
              }
              router.push({ pathname: '/trade-evaluation', params: { storeId, storeName, auditId, auditStartedAt } });
            }}
            style={{ flex: 1 }}
          />
        </View>
      </View>

      <SavingOverlay visible={submitting} progress={progress} onStuck={handleStuck} />
    </View>
  );
}
