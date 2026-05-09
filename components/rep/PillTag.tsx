import { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { T, alpha } from '../../lib/tokens';

export default function PillTag({ tone = T.orange, children }: { tone?: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: alpha(tone, 0.18), paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, alignSelf: 'flex-start' }}>
      <Text style={{ color: tone, fontSize: 11, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}
