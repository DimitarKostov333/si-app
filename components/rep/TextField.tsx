import { TextInput, TextInputProps } from 'react-native';
import { T } from '../../lib/tokens';

export default function TextField(props: TextInputProps) {
  return (
    <TextInput
      placeholderTextColor={T.dimmer}
      {...props}
      style={[
        {
          backgroundColor: T.card2,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: T.line,
          paddingHorizontal: 14,
          paddingVertical: 14,
          color: T.ink,
          fontSize: 15,
        },
        props.style,
      ]}
    />
  );
}
