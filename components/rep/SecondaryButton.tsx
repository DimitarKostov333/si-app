import { Text, TouchableOpacity, ViewStyle, StyleProp } from 'react-native';
import { T } from '../../lib/tokens';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  glyph?: string;
  style?: StyleProp<ViewStyle>;
};

export default function SecondaryButton({ label, onPress, disabled, glyph, style }: Props) {
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      disabled={disabled}
      onPress={onPress}
      style={[
        {
          backgroundColor: T.card2,
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderRadius: 14,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          opacity: disabled ? 0.5 : 1,
        },
        style,
      ]}
    >
      {glyph && <Text style={{ color: T.ink, fontSize: 16 }}>{glyph}</Text>}
      <Text style={{ color: T.ink, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </TouchableOpacity>
  );
}
