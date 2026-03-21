import { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { getProducts, Product } from '../lib/products';
import { supabase } from '../lib/supabase';
import { enqueue, flushQueue, getPendingCount } from '../lib/offline-queue';
import Dropdown from '../components/Dropdown';
import AnimatedButton from '../components/AnimatedButton';

export default function StoreScreen() {
  const { storeId, storeName, tradeChannel, latitude, longitude } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    tradeChannel: string;
    latitude: string;
    longitude: string;
  }>();
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [selectedBrand, setSelectedBrand] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [selectedArticle, setSelectedArticle] = useState('');
  const [selectedMeasure, setSelectedMeasure] = useState('');
  const [selectedPackSize, setSelectedPackSize] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<'shrinks' | 'cases'>('shrinks');
  const [priceUpdated, setPriceUpdated] = useState(false);
  const [expiryDate, setExpiryDate] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(new Date().getFullYear());
  const [pickerMonth, setPickerMonth] = useState(new Date().getMonth());

  useEffect(() => {
    getProducts()
      .then(setProducts)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingProducts(false));
  }, []);

  const brands = useMemo(
    () => [...new Set(products.map((p) => p.brand))].sort(),
    [products]
  );

  const types = useMemo(
    () =>
      selectedBrand
        ? [...new Set(products.filter((p) => p.brand === selectedBrand).map((p) => p.type))].sort()
        : [],
    [products, selectedBrand]
  );

  const articles = useMemo(
    () =>
      selectedBrand && selectedType
        ? [
            ...new Set(
              products
                .filter((p) => p.brand === selectedBrand && p.type === selectedType)
                .map((p) => p.article_description)
            ),
          ].sort()
        : [],
    [products, selectedBrand, selectedType]
  );

  const measures = useMemo(
    () =>
      selectedBrand && selectedType && selectedArticle
        ? [
            ...new Set(
              products
                .filter(
                  (p) =>
                    p.brand === selectedBrand &&
                    p.type === selectedType &&
                    p.article_description === selectedArticle
                )
                .map((p) => p.measure)
            ),
          ].sort()
        : [],
    [products, selectedBrand, selectedType, selectedArticle]
  );

  const packSizes = useMemo(
    () =>
      selectedBrand && selectedType && selectedArticle && selectedMeasure
        ? [
            ...new Set(
              products
                .filter(
                  (p) =>
                    p.brand === selectedBrand &&
                    p.type === selectedType &&
                    p.article_description === selectedArticle &&
                    p.measure === selectedMeasure
                )
                .map((p) => String(p.pack_size))
            ),
          ].sort()
        : [],
    [products, selectedBrand, selectedType, selectedArticle, selectedMeasure]
  );

  const handleBrandSelect = (brand: string) => {
    setSelectedBrand(brand);
    setSelectedType('');
    setSelectedArticle('');
    setSelectedMeasure('');
    setSelectedPackSize('');
  };

  const handleTypeSelect = (type: string) => {
    setSelectedType(type);
    setSelectedArticle('');
    setSelectedMeasure('');
    setSelectedPackSize('');
  };

  const handleArticleSelect = (article: string) => {
    setSelectedArticle(article);
    setSelectedMeasure('');
    setSelectedPackSize('');
  };

  const handleMeasureSelect = (measure: string) => {
    setSelectedMeasure(measure);
    setSelectedPackSize('');
  };

  const isFormComplete = !!(selectedBrand && selectedType && selectedArticle && selectedMeasure && selectedPackSize && quantity);

  const submitStock = async (): Promise<boolean> => {
    const selectedProduct = products.find(
      (p) =>
        p.brand === selectedBrand &&
        p.type === selectedType &&
        p.article_description === selectedArticle &&
        p.measure === selectedMeasure &&
        String(p.pack_size) === selectedPackSize
    );

    if (!selectedProduct) {
      Alert.alert('Error', 'Could not find matching product.');
      return false;
    }

    setSubmitting(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { Alert.alert('Error', 'Not authenticated.'); return false; }

      const record = {
        user_id: user.id,
        store_id: Number(storeId),
        product_id: selectedProduct.id,
        brand: selectedBrand,
        type: selectedType,
        article_description: selectedArticle,
        measure: selectedMeasure,
        pack_size: Number(selectedPackSize),
        quantity: Number(quantity),
        unit,
        price_updated: priceUpdated,
        expiry_date: expiryDate ? expiryDate.toISOString().split('T')[0] : null,
      };

      const { error } = await supabase.from('stock_on_hand').insert(record);

      if (error) {
        Alert.alert('Saving offline', error.message);
        await enqueue('stock_on_hand', record);
      } else {
        await flushQueue();
      }

      setSelectedBrand('');
      setSelectedType('');
      setSelectedArticle('');
      setSelectedMeasure('');
      setSelectedPackSize('');
      setQuantity('');
      setUnit('shrinks');
      setPriceUpdated(false);
      setExpiryDate(null);
      setShowDatePicker(false);
      return true;
    } catch (e: any) {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const selectedProduct2 = products.find(
          (p) =>
            p.brand === selectedBrand &&
            p.type === selectedType &&
            p.article_description === selectedArticle &&
            p.measure === selectedMeasure &&
            String(p.pack_size) === selectedPackSize
        );
        if (selectedProduct2) {
          await enqueue('stock_on_hand', {
            user_id: user.id,
            store_id: Number(storeId),
            product_id: selectedProduct2.id,
            brand: selectedBrand,
            type: selectedType,
            article_description: selectedArticle,
            measure: selectedMeasure,
            pack_size: Number(selectedPackSize),
            quantity: Number(quantity),
            unit,
            price_updated: priceUpdated,
            expiry_date: expiryDate ? expiryDate.toISOString().split('T')[0] : null,
          });
        }
      }
      setSelectedBrand('');
      setSelectedType('');
      setSelectedArticle('');
      setSelectedMeasure('');
      setSelectedPackSize('');
      setQuantity('');
      setUnit('shrinks');
      setPriceUpdated(false);
      setExpiryDate(null);
      setShowDatePicker(false);
      return true;
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingProducts) {
    return (
      <View className="flex-1 bg-gray-900 items-center justify-center">
        <ActivityIndicator color="#fff" size="large" />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-gray-900" contentContainerClassName="px-8 pt-16 pb-10" keyboardShouldPersistTaps="handled">
      <Text className="text-white text-lg font-bold mb-1">{storeName}</Text>
      <Text className="text-gray-500 text-xs mb-6">{tradeChannel}</Text>

      <Dropdown
        label="Brand"
        items={brands}
        selected={selectedBrand}
        onSelect={handleBrandSelect}
        placeholder="Search brand..."
      />

      <Dropdown
        label="Type"
        items={types}
        selected={selectedType}
        onSelect={handleTypeSelect}
        placeholder="Select type..."
        disabled={!selectedBrand}
      />

      <Dropdown
        label="Article Description"
        items={articles}
        selected={selectedArticle}
        onSelect={handleArticleSelect}
        placeholder="Select article..."
        disabled={!selectedType}
      />

      <Dropdown
        label="Measure"
        items={measures}
        selected={selectedMeasure}
        onSelect={handleMeasureSelect}
        placeholder="Select measure..."
        disabled={!selectedArticle}
      />

      <Dropdown
        label="Pack Size"
        items={packSizes}
        selected={selectedPackSize}
        onSelect={setSelectedPackSize}
        placeholder="Select pack size..."
        disabled={!selectedMeasure}
      />

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Quantity</Text>
        <TextInput
          className={`bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 text-sm ${
            !selectedPackSize ? 'text-gray-600' : 'text-white'
          }`}
          placeholder="Enter quantity..."
          placeholderTextColor="#6b7280"
          value={quantity}
          onChangeText={setQuantity}
          keyboardType="numeric"
          editable={!!selectedPackSize}
        />
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Unit</Text>
        <View className="flex-row bg-gray-800 border border-gray-700 rounded-lg overflow-hidden">
          <TouchableOpacity
            className={`flex-1 h-12 items-center justify-center ${
              unit === 'shrinks' ? 'bg-blue-600' : ''
            }`}
            onPress={() => setUnit('shrinks')}
          >
            <Text className={`text-sm font-semibold ${unit === 'shrinks' ? 'text-white' : 'text-gray-500'}`}>
              Shrinks
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            className={`flex-1 h-12 items-center justify-center ${
              unit === 'cases' ? 'bg-blue-600' : ''
            }`}
            onPress={() => setUnit('cases')}
          >
            <Text className={`text-sm font-semibold ${unit === 'cases' ? 'text-white' : 'text-gray-500'}`}>
              Cases
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Price Updated?</Text>
        <View className="flex-row bg-gray-800 border border-gray-700 rounded-lg overflow-hidden">
          <TouchableOpacity
            className={`flex-1 h-12 items-center justify-center ${
              priceUpdated === true ? 'bg-green-600' : ''
            }`}
            onPress={() => setPriceUpdated(true)}
          >
            <Text className={`text-sm font-semibold ${priceUpdated === true ? 'text-white' : 'text-gray-500'}`}>
              Yes
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            className={`flex-1 h-12 items-center justify-center ${
              priceUpdated === false ? 'bg-red-400/80' : ''
            }`}
            onPress={() => setPriceUpdated(false)}
          >
            <Text className={`text-sm font-semibold ${priceUpdated === false ? 'text-white' : 'text-gray-500'}`}>
              No
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View className="mb-4">
        <Text className="text-gray-400 text-xs mb-1.5 ml-1">Expiry Date</Text>
        <TouchableOpacity
          className="bg-gray-800 border border-gray-700 rounded-lg h-12 px-4 justify-center"
          onPress={() => setShowDatePicker(!showDatePicker)}
        >
          <Text className={`text-sm ${expiryDate ? 'text-white' : 'text-gray-500'}`}>
            {expiryDate
              ? expiryDate.toLocaleDateString('en-ZA', { year: 'numeric', month: 'long', day: 'numeric' })
              : 'Select expiry date...'}
          </Text>
        </TouchableOpacity>

        {showDatePicker && (
          <View className="bg-gray-800 border border-gray-700 rounded-lg mt-1 p-4">
            <View className="flex-row items-center justify-between mb-3">
              <TouchableOpacity onPress={() => {
                if (pickerMonth === 0) { setPickerMonth(11); setPickerYear(pickerYear - 1); }
                else setPickerMonth(pickerMonth - 1);
              }}>
                <Text className="text-blue-400 text-lg px-2">{'<'}</Text>
              </TouchableOpacity>
              <Text className="text-white text-sm font-semibold">
                {new Date(pickerYear, pickerMonth).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}
              </Text>
              <TouchableOpacity onPress={() => {
                if (pickerMonth === 11) { setPickerMonth(0); setPickerYear(pickerYear + 1); }
                else setPickerMonth(pickerMonth + 1);
              }}>
                <Text className="text-blue-400 text-lg px-2">{'>'}</Text>
              </TouchableOpacity>
            </View>

            <View className="flex-row mb-1">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                <View key={d} className="flex-1 items-center">
                  <Text className="text-gray-500 text-xs">{d}</Text>
                </View>
              ))}
            </View>

            {(() => {
              const firstDay = new Date(pickerYear, pickerMonth, 1).getDay();
              const daysInMonth = new Date(pickerYear, pickerMonth + 1, 0).getDate();
              const weeks: (number | null)[][] = [];
              let week: (number | null)[] = Array(firstDay).fill(null);
              for (let d = 1; d <= daysInMonth; d++) {
                week.push(d);
                if (week.length === 7) { weeks.push(week); week = []; }
              }
              if (week.length > 0) {
                while (week.length < 7) week.push(null);
                weeks.push(week);
              }
              return weeks.map((w, wi) => (
                <View key={wi} className="flex-row">
                  {w.map((day, di) => {
                    const isSelected = expiryDate &&
                      day === expiryDate.getDate() &&
                      pickerMonth === expiryDate.getMonth() &&
                      pickerYear === expiryDate.getFullYear();
                    return (
                      <TouchableOpacity
                        key={di}
                        className={`flex-1 items-center py-2 rounded ${isSelected ? 'bg-blue-600' : ''}`}
                        onPress={() => {
                          if (day) {
                            setExpiryDate(new Date(pickerYear, pickerMonth, day));
                            setShowDatePicker(false);
                          }
                        }}
                        disabled={!day}
                      >
                        <Text className={`text-sm ${day ? (isSelected ? 'text-white font-bold' : 'text-white') : 'text-transparent'}`}>
                          {day ?? ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ));
            })()}
          </View>
        )}
      </View>

      <View className="flex-row gap-3 mt-6 mb-4">
        <AnimatedButton
          className={`flex-1 h-12 rounded-lg items-center justify-center ${
            submitting ? 'bg-green-800/50' : 'bg-green-600'
          }`}
          disabled={submitting}
          onPress={async () => {
            if (!isFormComplete) {
              Alert.alert('Missing fields', 'Please fill in all product fields.');
              return;
            }
            const saved = await submitStock();
            if (saved) Alert.alert('Saved', 'Stock captured successfully.');
          }}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text className="text-white text-sm font-semibold">Save</Text>
          )}
        </AnimatedButton>

        <AnimatedButton
          className="flex-1 h-12 bg-red-400/80 rounded-lg items-center justify-center"
          onPress={async () => {
            if (isFormComplete) {
              await submitStock();
            }
            router.push({ pathname: '/orders', params: { storeId, storeName } });
          }}
        >
          <Text className="text-white text-sm font-semibold">Go to Orders</Text>
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
