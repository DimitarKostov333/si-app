import { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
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

export default function OrdersScreen() {
  const router = useRouter();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [selectedArticle, setSelectedArticle] = useState('');
  const [selectedMeasure, setSelectedMeasure] = useState('');
  const [selectedPackSize, setSelectedPackSize] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<'shrinks' | 'cases'>('shrinks');
  const scrollRef = useRef<ScrollView>(null);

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

  const resetForm = () => {
    setSelectedBrand('');
    setSelectedType('');
    setSelectedArticle('');
    setSelectedMeasure('');
    setSelectedPackSize('');
    setQuantity('');
    setUnit('shrinks');
  };

  const submitOrder = async (): Promise<boolean> => {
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
    };

    try {
      const { error } = await supabase.from('orders').insert(record);
      if (error) {
        Alert.alert('Saving offline', error.message);
        await enqueue('orders', record);
      } else {
        await flushQueue();
      }
      resetForm();
      return true;
    } catch {
      await enqueue('orders', record);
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
      <TouchableOpacity onPress={() => router.canGoBack() ? router.back() : router.replace('/home')}>
        <Text className="text-blue-400 text-sm mb-6">{'< Back'}</Text>
      </TouchableOpacity>

      <Text className="text-white text-2xl font-bold mb-1">Orders</Text>
      <Text className="text-gray-500 text-xs mb-6">{storeName}</Text>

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

      <View className="flex-row gap-3 mt-6 mb-4">
        <AnimatedButton
          className={`flex-1 h-12 rounded-lg items-center justify-center ${
            submitting ? 'bg-green-800/50' : 'bg-green-600'
          }`}
          disabled={submitting}
          onPress={async () => {
            if (!isFormComplete) {
              Alert.alert('Missing fields', 'Please fill in all order fields.');
              return;
            }
            const saved = await submitOrder();
            if (saved) Alert.alert('Saved', 'Order captured successfully.');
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
              await submitOrder();
            }
            router.push({ pathname: '/competitor-activity', params: { storeId, storeName, auditId, auditStartedAt } });
          }}
        >
          <Text className="text-white text-sm font-semibold">Go to Competitor Activity</Text>
        </AnimatedButton>
      </View>
    </ScrollView>
  );
}
