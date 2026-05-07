import { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';
import { getProducts, Product } from '../lib/products';
import {
  uniqueBrands,
  typesForBrand,
  articlesFor,
  measuresFor,
  packSizesFor,
  findProduct,
} from '../lib/product-cascade';
import { supabase } from '../lib/supabase';
import { enqueue, flushQueue } from '../lib/offline-queue';
import Dropdown from '../components/Dropdown';
import AnimatedButton from '../components/AnimatedButton';

export default function StoreScreen() {
  const { storeId, storeName, tradeChannel, latitude, longitude, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    tradeChannel: string;
    latitude: string;
    longitude: string;
    auditId: string;
    auditStartedAt: string;
  }>();
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);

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

  useEffect(() => {
    getProducts()
      .then(setProducts)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingProducts(false));
  }, []);

  const brands = useMemo(() => uniqueBrands(products), [products]);
  const types = useMemo(
    () => typesForBrand(products, selectedBrand),
    [products, selectedBrand]
  );
  const articles = useMemo(
    () => articlesFor(products, selectedBrand, selectedType),
    [products, selectedBrand, selectedType]
  );
  const measures = useMemo(
    () => measuresFor(products, selectedBrand, selectedType, selectedArticle),
    [products, selectedBrand, selectedType, selectedArticle]
  );
  const packSizes = useMemo(
    () => packSizesFor(products, selectedBrand, selectedType, selectedArticle, selectedMeasure),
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
    const selectedProduct = findProduct(
      products,
      selectedBrand,
      selectedType,
      selectedArticle,
      selectedMeasure,
      selectedPackSize
    );

    if (!selectedProduct) {
      Alert.alert('Error', 'Could not find matching product.');
      return false;
    }

    setSubmitting(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { Alert.alert('Error', 'Not authenticated.'); setSubmitting(false); return false; }

    const record = {
      user_id: user.id,
      store_id: Number(storeId),
      audit_id: auditId ? Number(auditId) : null,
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

    const resetForm = () => {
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
    };

    try {
      const { error } = await supabase.from('stock_on_hand').insert(record);
      if (error) {
        Alert.alert('Saving offline', error.message);
        await enqueue('stock_on_hand', record);
      } else {
        await flushQueue();
      }
      resetForm();
      return true;
    } catch {
      await enqueue('stock_on_hand', record);
      resetForm();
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
    <ScrollView ref={scrollRef} className="flex-1 bg-gray-900" contentContainerClassName="px-8 pt-16 pb-10" keyboardShouldPersistTaps="handled">
      <Text className="text-white text-lg font-bold mb-1">{storeName}</Text>
      <Text className="text-gray-500 text-xs mb-6">{tradeChannel}</Text>

      <Dropdown
        label="Brand"
        items={brands}
        selected={selectedBrand}
        onSelect={handleBrandSelect}
        placeholder="Search brand..."
        scrollRef={scrollRef}
      />

      <Dropdown
        label="Type"
        items={types}
        selected={selectedType}
        onSelect={handleTypeSelect}
        placeholder="Select type..."
        disabled={!selectedBrand}
        scrollRef={scrollRef}
      />

      <Dropdown
        label="Article Description"
        items={articles}
        selected={selectedArticle}
        onSelect={handleArticleSelect}
        placeholder="Select article..."
        disabled={!selectedType}
        scrollRef={scrollRef}
      />

      <Dropdown
        label="Measure"
        items={measures}
        selected={selectedMeasure}
        onSelect={handleMeasureSelect}
        placeholder="Select measure..."
        disabled={!selectedArticle}
        scrollRef={scrollRef}
      />

      <Dropdown
        label="Pack Size"
        items={packSizes}
        selected={selectedPackSize}
        onSelect={setSelectedPackSize}
        placeholder="Select pack size..."
        disabled={!selectedMeasure}
        scrollRef={scrollRef}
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
          onPress={() => setShowDatePicker(true)}
        >
          <Text className={`text-sm ${expiryDate ? 'text-white' : 'text-gray-500'}`}>
            {expiryDate
              ? expiryDate.toLocaleDateString('en-ZA', { year: 'numeric', month: 'long', day: 'numeric' })
              : 'Select expiry date...'}
          </Text>
        </TouchableOpacity>

        {showDatePicker && (
          <DateTimePicker
            value={expiryDate ?? new Date()}
            mode="date"
            display={Platform.OS === 'ios' ? 'inline' : 'default'}
            onChange={(event, date) => {
              if (Platform.OS !== 'ios') setShowDatePicker(false);
              if (event.type === 'set' && date) {
                setExpiryDate(date);
                if (Platform.OS === 'ios') setShowDatePicker(false);
              } else if (event.type === 'dismissed') {
                setShowDatePicker(false);
              }
            }}
          />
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
            router.push({ pathname: '/orders', params: { storeId, storeName, auditId, auditStartedAt } });
          }}
        >
          <Text className="text-white text-sm font-semibold">Go to Orders</Text>
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
