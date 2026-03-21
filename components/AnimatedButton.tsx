import React, { useState } from 'react';
import { TouchableOpacity, TouchableOpacityProps } from 'react-native';

export default function AnimatedButton({
  children,
  onPress,
  className,
  disabled,
  style,
  ...rest
}: TouchableOpacityProps) {
  const [pressed, setPressed] = useState(false);

  return (
    <TouchableOpacity
      className={className}
      onPress={onPress}
      disabled={disabled}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      activeOpacity={0.8}
      style={[style, pressed ? { transform: [{ scale: 0.96 }] } : undefined]}
      {...rest}
    >
      {children}
    </TouchableOpacity>
  );
}
