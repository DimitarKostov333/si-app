import { ActivityIndicator, Text, TouchableOpacity, View, ViewStyle, StyleProp } from 'react-native';
import { T } from '../../lib/tokens';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  glyph?: string;
  tone?: string;
};

export default function GradientButton({ label, onPress, disabled, loading, style, glyph, tone }: Props) {
  const inactive = disabled || loading;
  return (
    <TouchableOpacity activeOpacity={0.85} disabled={inactive} onPress={onPress} style={[{ borderRadius: 14, overflow: 'hidden' }, style]}>
      <View
        style={{
          backgroundColor: inactive ? '#3a3a44' : (tone ?? T.orange),
          paddingVertical: 15,
          paddingHorizontal: 16,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
        }}
      >
        {loading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <>
            {glyph && <Text style={{ color: '#fff', fontSize: 18 }}>{glyph}</Text>}
            <Text style={{ color: '#fff', fontWeight: '600', fontSize: 15 }}>{label}</Text>
          </>
        )}
      </View>
    </TouchableOpacity>
  );
}
