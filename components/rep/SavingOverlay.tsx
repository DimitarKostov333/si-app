import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { T, alpha } from '../../lib/tokens';

type Props = {
  visible: boolean;
  label?: string;
  progress?: { index: number; total: number; fraction: number } | null;
  // Called once if the overlay has been visible without any progress update
  // for STUCK_TIMEOUT_MS. The parent should set submitting=false and treat
  // the in-flight operation as abandoned (suppress further alerts).
  onStuck?: () => void;
};

// If no heartbeat (progress change or visible re-toggle) arrives within this
// window, assume the underlying op is wedged and dismiss the overlay so the
// user can keep working. Picked to comfortably cover a resize + a couple of
// slow-cellular photo uploads — each upload chunk triggers a progress tick
// which resets the timer.
const STUCK_TIMEOUT_MS = 90_000;

export default function SavingOverlay({ visible, label, progress, onStuck }: Props) {
  const onStuckRef = useRef(onStuck);
  useEffect(() => {
    onStuckRef.current = onStuck;
  }, [onStuck]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      onStuckRef.current?.();
    }, STUCK_TIMEOUT_MS);
    return () => clearTimeout(timer);
    // Reset on visible toggle and every progress update — those are the
    // "still alive" heartbeats from the parent's handleSubmit.
  }, [visible, progress?.index, progress?.fraction]);

  if (!visible) return null;
  const headline = progress
    ? `Uploading photo ${progress.index} of ${progress.total}`
    : label ?? 'Optimizing photos…';
  const detail = progress ? `${Math.round(progress.fraction * 100)}%` : 'Please wait — do not navigate away';
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: alpha(T.bg, 0.82),
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        elevation: 1000,
      }}
    >
      <View
        style={{
          backgroundColor: T.card,
          borderRadius: 16,
          paddingVertical: 22,
          paddingHorizontal: 26,
          alignItems: 'center',
          gap: 12,
          borderWidth: 1,
          borderColor: T.line,
          minWidth: 220,
        }}
      >
        <ActivityIndicator size="large" color={T.orange} />
        <Text style={{ color: T.ink, fontSize: 14, fontWeight: '600', textAlign: 'center' }}>
          {headline}
        </Text>
        <Text style={{ color: T.dim, fontSize: 11, textAlign: 'center' }}>{detail}</Text>
      </View>
    </View>
  );
}
