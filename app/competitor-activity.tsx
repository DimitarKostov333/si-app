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

function PhotoSlot({
  uri,
  onPress,
  onRemove,
  disabled,
  label,
  synced,
}: {
  uri: string | null;
  onPress: () => void;
  onRemove?: () => void;
  disabled?: boolean;
  label: string;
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
        height: 192,
        borderRadius: 14,
        backgroundColor: T.card,
        borderWidth: uri ? 1 : 2,
        borderStyle: uri ? 'solid' : 'dashed',
        borderColor: uri ? T.line : alpha(T.cyan, 0.5),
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
              bottom: 8,
              right: 8,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: badgeColor,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: T.bg, fontSize: 10, fontWeight: '700', letterSpacing: 0.5 }}>{badgeText}</Text>
          </View>
          {onRemove && !disabled && (
            <TouchableOpacity
              onPress={onRemove}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                width: 26,
                height: 26,
                borderRadius: 13,
                backgroundColor: alpha(T.bg, 0.75),
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: T.ink, fontSize: 14, fontWeight: '700', lineHeight: 16 }}>✕</Text>
            </TouchableOpacity>
          )}
        </>
      ) : (
        <>
          <Text style={{ fontSize: 28, color: T.cyan }}>⊙</Text>
          <Text style={{ fontSize: 11, color: T.cyan, fontWeight: '700', marginTop: 4, letterSpacing: 0.4 }}>
            TAP TO ADD
          </Text>
          <Text style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

export default function CompetitorActivityScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const [photo1, setPhoto1] = useState<string | null>(null);
  const [photo2, setPhoto2] = useState<string | null>(null);
  const [photo1Synced, setPhoto1Synced] = useState(false);
  const [photo2Synced, setPhoto2Synced] = useState(false);

  const updatePhoto1 = (uri: string | null) => {
    setPhoto1(uri);
    setPhoto1Synced(false);
  };
  const updatePhoto2 = (uri: string | null) => {
    setPhoto2(uri);
    setPhoto2Synced(false);
  };
  const [photo1Notes, setPhoto1Notes] = useState('');
  const [photo2Notes, setPhoto2Notes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<{ index: number; total: number; fraction: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Flipped to true when the SavingOverlay watchdog dismisses the overlay
  // because the underlying op hasn't reported progress in too long. We don't
  // cancel the in-flight promise — there's no clean abort path — but we
  // suppress any later success/error alerts so the user, who has already
  // moved on, isn't surprised. The op's final state still flows into
  // setSubmitted/setPhotoSynced if it eventually completes.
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
    if (auditId) setAuditStep(Number(auditId), '/competitor-activity').catch(() => {});
  }, [auditId]);

  const draftRestored = useRef(false);
  useEffect(() => {
    if (!auditId || draftRestored.current) return;
    draftRestored.current = true;
    getFormDraft<{ photo1Notes?: string; photo2Notes?: string; notes?: string }>(
      Number(auditId),
      '/competitor-activity',
    )
      .then((d) => {
        if (!d) return;
        // Legacy drafts may have stored a single `notes` field; carry it onto
        // photo 1 so existing in-progress audits don't lose typed text.
        if (d.photo1Notes) setPhoto1Notes(d.photo1Notes);
        else if (d.notes) setPhoto1Notes(d.notes);
        if (d.photo2Notes) setPhoto2Notes(d.photo2Notes);
      })
      .catch(() => {});
  }, [auditId]);

  useEffect(() => {
    if (!auditId || !draftRestored.current || submitted) return;
    const handle = setTimeout(() => {
      if (!photo1Notes.trim() && !photo2Notes.trim()) {
        clearFormDraft(Number(auditId), '/competitor-activity').catch(() => {});
      } else {
        setFormDraft(Number(auditId), '/competitor-activity', {
          photo1Notes,
          photo2Notes,
        }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, photo1Notes, photo2Notes, submitted]);

  useEffect(() => {
    if (auditId && submitted) {
      clearFormDraft(Number(auditId), '/competitor-activity').catch(() => {});
    }
  }, [auditId, submitted]);

  const takeFromCamera = async (setPhoto: (uri: string | null) => void) => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission denied', 'Camera access is required to take photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.7, allowsEditing: false });
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  };

  const pickFromLibrary = async (setPhoto: (uri: string | null) => void) => {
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
    if (!result.canceled && result.assets[0]) setPhoto(result.assets[0].uri);
  };

  const pickPhoto = (setPhoto: (uri: string | null) => void) => {
    if (submitted || submitting) return;
    Alert.alert('Add photo', undefined, [
      { text: 'Take photo', onPress: () => takeFromCamera(setPhoto) },
      { text: 'Choose from library', onPress: () => pickFromLibrary(setPhoto) },
      { text: 'Cancel', style: 'cancel' },
    ]);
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

    abandonedRef.current = false;
    setSubmitting(true);
    const user = await getCurrentUser();
    if (!user) {
      if (!abandonedRef.current) Alert.alert('Error', 'Not authenticated.');
      setSubmitting(false);
      return;
    }

    const remote1 = `${folderRef}/${buildPhotoFilename()}`;
    const remote2 = `${folderRef}/${buildPhotoFilename()}`;

    try {
      setProgress({ index: 1, total: 2, fraction: 0 });
      const photo1Path = await uploadPhoto(photo1, 'competitor-photos', remote1, (f) =>
        setProgress({ index: 1, total: 2, fraction: f }),
      );
      setProgress({ index: 2, total: 2, fraction: 0 });
      const photo2Path = await uploadPhoto(photo2, 'competitor-photos', remote2, (f) =>
        setProgress({ index: 2, total: 2, fraction: f }),
      );

      const { error } = await supabase.from('competitor_activity').insert({
        user_id: user.id,
        store_id: Number(storeId),
        audit_id: auditId ? Number(auditId) : null,
        photo_1_path: photo1Path,
        photo_2_path: photo2Path,
        photo_1_notes: sanitizeText(photo1Notes, NOTES_MAX) || null,
        photo_2_notes: sanitizeText(photo2Notes, NOTES_MAX) || null,
      });

      if (error) throw new Error(error.message);

      setPhoto1Synced(true);
      setPhoto2Synced(true);

      // Photos are durably on the server; drop the local cache copies.
      await Promise.all([cleanupLocalPhoto(photo1), cleanupLocalPhoto(photo2)]);

      if (!abandonedRef.current) Alert.alert('Saved', 'Competitor activity captured successfully.');
      setSubmitted(true);
    } catch (e: any) {
      try {
        const persisted1 = await persistPhoto(photo1);
        const persisted2 = await persistPhoto(photo2);
        await enqueuePhotoSubmission({
          table: 'competitor_activity',
          photos: [
            { localPath: persisted1, bucket: 'competitor-photos', remotePath: remote1, recordField: 'photo_1_path' },
            { localPath: persisted2, bucket: 'competitor-photos', remotePath: remote2, recordField: 'photo_2_path' },
          ],
          recordTemplate: {
            user_id: user.id,
            store_id: Number(storeId),
            audit_id: auditId ? Number(auditId) : null,
            photo_1_notes: sanitizeText(photo1Notes, NOTES_MAX) || null,
            photo_2_notes: sanitizeText(photo2Notes, NOTES_MAX) || null,
          },
        });
        // The originals were copied into pending_photos by persistPhoto(); the
        // queue will delete those on success. Drop the picker temps now.
        await Promise.all([cleanupLocalPhoto(photo1), cleanupLocalPhoto(photo2)]);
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
          <View style={{ width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: T.cyan }}>
            <Text style={{ color: T.bg, fontSize: 12, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>{storeName}</Text>
            <Text style={{ fontSize: 11.5, color: T.dim, marginTop: 2 }}>Competitor activity</Text>
          </View>
          {submitted && (
            <View style={{ backgroundColor: alpha(T.lime, 0.18), paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
              <Text style={{ color: T.lime, fontSize: 10.5, fontWeight: '700' }}>SUBMITTED</Text>
            </View>
          )}
        </View>

        {/* Photo 1 + notes */}
        <View style={{ marginBottom: 18 }}>
          <FieldLabel>Photo 1</FieldLabel>
          <PhotoSlot
            uri={photo1}
            onPress={() => pickPhoto(updatePhoto1)}
            onRemove={() => updatePhoto1(null)}
            disabled={submitted || submitting}
            label="Storefront / display"
            synced={photo1Synced}
          />
          <View style={{ marginTop: 10 }}>
            <FieldLabel
              hint={
                <VoiceInputButton
                  disabled={submitted || submitting}
                  onTranscript={(t) => setPhoto1Notes((prev) => (prev ? `${prev} ${t}` : t))}
                />
              }
            >
              Photo 1 notes
            </FieldLabel>
            <TextInput
              value={photo1Notes}
              onChangeText={setPhoto1Notes}
              multiline
              placeholder="Press Dictate or type notes about this photo"
              placeholderTextColor={T.dimmer}
              editable={!submitted}
              maxLength={NOTES_MAX}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                minHeight: 90,
                padding: 14,
                color: submitted ? T.dim : T.ink,
                fontSize: 14,
                textAlignVertical: 'top',
              }}
            />
          </View>
        </View>

        {/* Photo 2 + notes */}
        <View style={{ marginBottom: 18 }}>
          <FieldLabel>Photo 2</FieldLabel>
          <PhotoSlot
            uri={photo2}
            onPress={() => pickPhoto(updatePhoto2)}
            onRemove={() => updatePhoto2(null)}
            disabled={submitted || submitting}
            label="Pricing / shelf-talker"
            synced={photo2Synced}
          />
          <View style={{ marginTop: 10 }}>
            <FieldLabel
              hint={
                <VoiceInputButton
                  disabled={submitted || submitting}
                  onTranscript={(t) => setPhoto2Notes((prev) => (prev ? `${prev} ${t}` : t))}
                />
              }
            >
              Photo 2 notes
            </FieldLabel>
            <TextInput
              value={photo2Notes}
              onChangeText={setPhoto2Notes}
              multiline
              placeholder="Press Dictate or type notes about this photo"
              placeholderTextColor={T.dimmer}
              editable={!submitted}
              maxLength={NOTES_MAX}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                minHeight: 90,
                padding: 14,
                color: submitted ? T.dim : T.ink,
                fontSize: 14,
                textAlignVertical: 'top',
              }}
            />
          </View>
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
            label="Next: in-store →"
            disabled={submitting}
            onPress={() =>
              router.push({ pathname: '/in-store-activity', params: { storeId, storeName, auditId, auditStartedAt } })
            }
            style={{ flex: 1 }}
          />
        </View>
      </View>

      <SavingOverlay visible={submitting} progress={progress} onStuck={handleStuck} />
    </View>
  );
}
