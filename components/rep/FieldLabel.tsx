import { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { T } from '../../lib/tokens';

export default function FieldLabel({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8, paddingLeft: 4 }}>
      <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600' }}>{children}</Text>
      {hint}
    </View>
  );
}
