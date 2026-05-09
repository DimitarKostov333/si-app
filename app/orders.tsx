import { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  Animated,
  Easing,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { setAuditStep, getFormDraft, setFormDraft, clearFormDraft } from '../lib/audit-progress';
import { digitsOnly, isValidQuantity, QUANTITY_MAX_DIGITS } from '../lib/validation';
import Dropdown from '../components/Dropdown';
import { T, alpha } from '../lib/tokens';
import GradientButton from '../components/rep/GradientButton';
import SecondaryButton from '../components/rep/SecondaryButton';
import FieldLabel from '../components/rep/FieldLabel';

function formatElapsed(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function Segmented<V extends string>({
  value,
  onChange,
  options,
  activeTone = T.orange,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
  activeTone?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: T.card2, borderRadius: 14, borderWidth: 1, borderColor: T.line, padding: 4, gap: 4 }}>
      {options.map((opt) => {
        const on = value === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            activeOpacity={0.85}
            onPress={() => onChange(opt.value)}
            style={{
              flex: 1,
              paddingVertical: 10,
              borderRadius: 10,
              alignItems: 'center',
              backgroundColor: on ? activeTone : 'transparent',
            }}
          >
            <Text style={{ color: on ? '#fff' : T.dim, fontSize: 13, fontWeight: '600' }}>{opt.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function OrdersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
  const [elapsed, setElapsed] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.out(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.in(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    if (!auditStartedAt) return;
    const start = new Date(auditStartedAt).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [auditStartedAt]);

  useEffect(() => {
    if (auditId) setAuditStep(Number(auditId), '/orders').catch(() => {});
  }, [auditId]);

  const draftRestored = useRef(false);
  useEffect(() => {
    if (!auditId || draftRestored.current) return;
    draftRestored.current = true;
    getFormDraft<{
      brand: string;
      type: string;
      article: string;
      measure: string;
      packSize: string;
      quantity: string;
      unit: 'shrinks' | 'cases';
    }>(Number(auditId), '/orders')
      .then((d) => {
        if (!d) return;
        if (d.brand) setSelectedBrand(d.brand);
        if (d.type) setSelectedType(d.type);
        if (d.article) setSelectedArticle(d.article);
        if (d.measure) setSelectedMeasure(d.measure);
        if (d.packSize) setSelectedPackSize(d.packSize);
        if (d.quantity) setQuantity(d.quantity);
        if (d.unit) setUnit(d.unit);
      })
      .catch(() => {});
  }, [auditId]);

  useEffect(() => {
    if (!auditId || !draftRestored.current) return;
    const handle = setTimeout(() => {
      const isEmpty =
        !selectedBrand &&
        !selectedType &&
        !selectedArticle &&
        !selectedMeasure &&
        !selectedPackSize &&
        !quantity &&
        unit === 'shrinks';
      if (isEmpty) {
        clearFormDraft(Number(auditId), '/orders').catch(() => {});
      } else {
        setFormDraft(Number(auditId), '/orders', {
          brand: selectedBrand,
          type: selectedType,
          article: selectedArticle,
          measure: selectedMeasure,
          packSize: selectedPackSize,
          quantity,
          unit,
        }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, selectedBrand, selectedType, selectedArticle, selectedMeasure, selectedPackSize, quantity, unit]);

  useEffect(() => {
    getProducts()
      .then(setProducts)
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingProducts(false));
  }, []);

  const brands = useMemo(() => uniqueBrands(products), [products]);
  const types = useMemo(() => typesForBrand(products, selectedBrand), [products, selectedBrand]);
  const articles = useMemo(() => articlesFor(products, selectedBrand, selectedType), [products, selectedBrand, selectedType]);
  const measures = useMemo(() => measuresFor(products, selectedBrand, selectedType, selectedArticle), [products, selectedBrand, selectedType, selectedArticle]);
  const packSizes = useMemo(
    () => packSizesFor(products, selectedBrand, selectedType, selectedArticle, selectedMeasure),
    [products, selectedBrand, selectedType, selectedArticle, selectedMeasure],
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

  const isFormComplete = !!(
    selectedBrand &&
    selectedType &&
    selectedArticle &&
    selectedMeasure &&
    selectedPackSize &&
    isValidQuantity(quantity)
  );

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
      selectedPackSize,
    );

    if (!selectedProduct) {
      Alert.alert('Error', 'Could not find matching product.');
      return false;
    }

    setSubmitting(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      Alert.alert('Error', 'Not authenticated.');
      setSubmitting(false);
      return false;
    }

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
      <View style={{ flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={T.orange} size="large" />
      </View>
    );
  }

  const storeBadge = String(storeName ?? '??').slice(0, 2).toUpperCase();

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingTop: 56, paddingHorizontal: 24, paddingBottom: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
            hitSlop={12}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text style={{ color: T.dim, fontSize: 16 }}>‹</Text>
            <Text style={{ color: T.dim, fontSize: 12 }}>Back</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          {auditStartedAt && (
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: alpha(T.orange, 0.18), paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, gap: 6 }}>
              <Animated.View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: T.orange,
                  opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
                }}
              />
              <Text style={{ color: T.orange, fontSize: 11, fontWeight: '600' }}>{formatElapsed(elapsed)} elapsed</Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <View style={{ width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: T.magenta }}>
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>{storeName}</Text>
            <Text style={{ fontSize: 11.5, color: T.dim, marginTop: 2 }}>Orders capture</Text>
          </View>
        </View>

        {/* Cascade */}
        <Dropdown
          label="Brand"
          items={brands}
          selected={selectedBrand}
          onSelect={handleBrandSelect}
          placeholder="Search brand…"
          scrollRef={scrollRef}
        />

        <Dropdown
          label="Type"
          items={types}
          selected={selectedType}
          onSelect={handleTypeSelect}
          placeholder="Select type…"
          disabled={!selectedBrand}
          scrollRef={scrollRef}
        />

        <Dropdown
          label="Article description"
          items={articles}
          selected={selectedArticle}
          onSelect={handleArticleSelect}
          placeholder="Select article…"
          disabled={!selectedType}
          scrollRef={scrollRef}
        />

        <Dropdown
          label="Measure"
          items={measures}
          selected={selectedMeasure}
          onSelect={handleMeasureSelect}
          placeholder="Select measure…"
          disabled={!selectedArticle}
          scrollRef={scrollRef}
        />

        <Dropdown
          label="Pack size"
          items={packSizes}
          selected={selectedPackSize}
          onSelect={setSelectedPackSize}
          placeholder="Select pack size…"
          disabled={!selectedMeasure}
          scrollRef={scrollRef}
        />

        {/* Quantity */}
        <View style={{ marginBottom: 14 }}>
          <FieldLabel>Quantity</FieldLabel>
          <TextInput
            value={quantity}
            onChangeText={(t) => setQuantity(digitsOnly(t))}
            placeholder="Enter quantity…"
            placeholderTextColor={T.dimmer}
            keyboardType="numeric"
            maxLength={QUANTITY_MAX_DIGITS}
            editable={!!selectedPackSize}
            style={{
              backgroundColor: T.card2,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: T.line,
              paddingHorizontal: 14,
              paddingVertical: 14,
              color: selectedPackSize ? T.ink : T.dimmer,
              fontSize: 15,
            }}
          />
        </View>

        {/* Unit */}
        <View style={{ marginBottom: 14 }}>
          <FieldLabel>Unit</FieldLabel>
          <Segmented
            value={unit}
            onChange={(v) => setUnit(v)}
            options={[
              { value: 'shrinks', label: 'Shrinks' },
              { value: 'cases', label: 'Cases' },
            ]}
            activeTone={T.orange}
          />
        </View>
      </ScrollView>

      {/* Sticky bottom actions */}
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 24, paddingTop: 8, paddingBottom: 16 + insets.bottom, backgroundColor: T.bg, borderTopWidth: 1, borderTopColor: T.line }}>
        <SecondaryButton
          label={submitting ? 'Saving…' : 'Save'}
          onPress={async () => {
            if (!isFormComplete) {
              Alert.alert('Missing fields', 'Please fill in all order fields.');
              return;
            }
            const saved = await submitOrder();
            if (saved) Alert.alert('Saved', 'Order captured successfully.');
          }}
          disabled={submitting}
          style={{ flex: 0, minWidth: 110 }}
        />
        <GradientButton
          label="Next: competitor →"
          loading={submitting}
          disabled={submitting}
          onPress={async () => {
            if (isFormComplete) {
              await submitOrder();
            }
            router.push({ pathname: '/competitor-activity', params: { storeId, storeName, auditId, auditStartedAt } });
          }}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}
