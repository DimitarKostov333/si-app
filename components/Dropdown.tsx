import { useState, useEffect, useRef, RefObject } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView } from 'react-native';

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

  const filtered = items.filter((item) =>
    item.toLowerCase().includes(search.toLowerCase())
  );

  const handleSelect = (item: string) => {
    onSelect(item);
    setSearch(item);
    setOpen(false);
  };

  const handleFocus = () => {
    if (disabled) return;
    setOpen(true);
    if (!scrollRef?.current) return;
    // Delay to let the keyboard begin showing and the ScrollView resize.
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, yOffset.current - 24), animated: true });
    }, 120);
  };

  useEffect(() => {
    if (selected) {
      setSearch(selected);
    } else {
      setSearch('');
    }
  }, [selected]);

  return (
    <View
      className="mb-4"
      style={{ zIndex: open ? 10 : 1 }}
      onLayout={(e) => { yOffset.current = e.nativeEvent.layout.y; }}
    >
      <Text className="text-gray-400 text-xs mb-1.5 ml-1">{label}</Text>
      <TextInput
        className={`bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-sm ${
          disabled ? 'text-gray-600' : 'text-white'
        }`}
        placeholder={placeholder}
        placeholderTextColor="#6b7280"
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
        <View className="bg-gray-800 border border-gray-700 rounded-lg mt-1" style={{ maxHeight: 250 }}>
          {filtered.length === 0 ? (
            <Text className="text-gray-500 text-sm p-4 text-center">No results</Text>
          ) : (
            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {filtered.map((item) => (
                <TouchableOpacity
                  key={item}
                  className="px-4 py-3 border-b border-gray-700"
                  onPress={() => handleSelect(item)}
                >
                  <Text className="text-white text-sm">{item}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}
