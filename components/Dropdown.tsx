import { useEffect, useRef, useState, RefObject } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { T } from '../lib/tokens';

type DropdownProps = {
  label: string;
  items: string[];
  selected: string;
  onSelect: (item: string) => void;
  placeholder: string;
  disabled?: boolean;
  scrollRef?: RefObject<ScrollView | null>;
};

export default function Dropdown({ label, items, selected, onSelect, placeholder, disabled, scrollRef }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const yOffset = useRef(0);

  const filtered = items.filter((item) => item.toLowerCase().includes(search.toLowerCase()));

  const handleSelect = (item: string) => {
    onSelect(item);
    setSearch(item);
    setOpen(false);
  };

  const handleFocus = () => {
    if (disabled) return;
    setOpen(true);
    if (!scrollRef?.current) return;
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, yOffset.current - 24), animated: true });
    }, 120);
  };

  useEffect(() => {
    setSearch(selected || '');
  }, [selected]);

  return (
    <View
      style={{ marginBottom: 14, zIndex: open ? 10 : 1 }}
      onLayout={(e) => {
        yOffset.current = e.nativeEvent.layout.y;
      }}
    >
      <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8, paddingLeft: 4 }}>
        {label}
      </Text>
      <TextInput
        style={{
          backgroundColor: T.card2,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: T.line,
          paddingHorizontal: 14,
          paddingVertical: 14,
          color: disabled ? T.dimmer : T.ink,
          fontSize: 15,
        }}
        placeholder={placeholder}
        placeholderTextColor={T.dimmer}
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          setOpen(true);
          if (selected) onSelect('');
        }}
        onFocus={handleFocus}
        editable={!disabled}
      />
      {open && !disabled && (
        <View
          style={{
            backgroundColor: T.card,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: T.line,
            marginTop: 6,
            maxHeight: 240,
            overflow: 'hidden',
          }}
        >
          {filtered.length === 0 ? (
            <Text style={{ color: T.dim, fontSize: 13, padding: 14, textAlign: 'center' }}>No results</Text>
          ) : (
            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {filtered.map((item, i) => (
                <TouchableOpacity
                  key={item}
                  onPress={() => handleSelect(item)}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    borderBottomWidth: i === filtered.length - 1 ? 0 : 1,
                    borderBottomColor: T.line,
                  }}
                >
                  <Text style={{ color: T.ink, fontSize: 14 }}>{item}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}
