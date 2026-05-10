import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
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
import { enqueue, flushQueue, getQueuedRowsForAuditWithIds, removeQueueItemById } from '../lib/offline-queue';
import { getRealAuditId } from '../lib/temp-id-map';
import { getCurrentUser } from '../lib/auth';
import { setAuditStep, getFormDraft, setFormDraft, clearFormDraft } from '../lib/audit-progress';
import { digitsOnly, isValidQuantity, QUANTITY_MAX_DIGITS } from '../lib/validation';
import Dropdown from '../components/Dropdown';
import { T, alpha } from '../lib/tokens';
import GradientButton from '../components/rep/GradientButton';
import SecondaryButton from '../components/rep/SecondaryButton';
import FieldLabel from '../components/rep/FieldLabel';

type OrderRow = {
  id: string;
  brand: string;
  type: string;
  article: string;
  measure: string;
  packSize: string;
  quantity: string;
  unit: 'shrinks' | 'cases';
};

function newLocalId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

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
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  type CapturedRow = {
    __source: 'queue' | 'server';
    __id: string;
    brand?: string;
    type?: string;
    article_description?: string;
    measure?: string;
    pack_size?: number;
    quantity?: number;
    unit?: string;
  };
  const [pendingSubmitted, setPendingSubmitted] = useState<CapturedRow[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const reloadCaptured = useCallback(async () => {
    if (!auditId) return;
    const tempOrReal = Number(auditId);
    const real = (await getRealAuditId(tempOrReal).catch(() => null)) ?? tempOrReal;
    const queuedWithIds = await getQueuedRowsForAuditWithIds<Omit<CapturedRow, '__source' | '__id'>>(
      'orders',
      tempOrReal,
    ).catch(() => [] as Array<{ queueId: string; data: Omit<CapturedRow, '__source' | '__id'> }>);
    const queued: CapturedRow[] = queuedWithIds.map((q) => ({
      __source: 'queue',
      __id: q.queueId,
      ...q.data,
    }));
    let server: CapturedRow[] = [];
    try {
      const { data } = await supabase
        .from('orders')
        .select('id, brand, type, article_description, measure, pack_size, quantity, unit')
        .eq('audit_id', real)
        .order('created_at', { ascending: true });
      server = (data ?? []).map((row: any) => ({
        __source: 'server',
        __id: String(row.id),
        brand: row.brand,
        type: row.type,
        article_description: row.article_description,
        measure: row.measure,
        pack_size: row.pack_size,
        quantity: row.quantity,
        unit: row.unit,
      }));
    } catch {
      // offline — show only the queued side
    }
    setPendingSubmitted([...server, ...queued]);
  }, [auditId]);

  useFocusEffect(
    useCallback(() => {
      reloadCaptured().catch(() => {});
      return () => {};
    }, [reloadCaptured, refreshTick]),
  );

  const editCapturedRow = async (row: CapturedRow) => {
    if (row.__source !== 'queue') {
      Alert.alert(
        'Already synced',
        'This entry has been sent to the server and can no longer be edited from the app.',
      );
      return;
    }
    const ok = await removeQueueItemById(row.__id);
    if (!ok) {
      Alert.alert('Error', 'Could not find this entry to edit. It may have already synced.');
      setRefreshTick((t) => t + 1);
      return;
    }
    setSelectedBrand(row.brand ?? '');
    setSelectedType(row.type ?? '');
    setSelectedArticle(row.article_description ?? '');
    setSelectedMeasure(row.measure ?? '');
    setSelectedPackSize(row.pack_size != null ? String(row.pack_size) : '');
    setQuantity(row.quantity != null ? String(row.quantity) : '');
    setUnit((row.unit as 'shrinks' | 'cases') ?? 'shrinks');
    setEditingId(null);
    setRefreshTick((t) => t + 1);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const deleteCapturedRow = (row: CapturedRow) => {
    if (row.__source !== 'queue') {
      Alert.alert(
        'Already synced',
        'This entry has been sent to the server and can no longer be removed from the app.',
      );
      return;
    }
    Alert.alert('Remove order?', 'Remove this offline entry from the queue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await removeQueueItemById(row.__id);
          setRefreshTick((t) => t + 1);
        },
      },
    ]);
  };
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
    getFormDraft<any>(Number(auditId), '/orders')
      .then((d) => {
        if (!d) return;
        // New shape: { composer, rows }. Legacy: composer fields at the root.
        const composer = d.composer ?? d;
        const savedRows: OrderRow[] = Array.isArray(d.rows) ? d.rows : [];
        if (composer.brand) setSelectedBrand(composer.brand);
        if (composer.type) setSelectedType(composer.type);
        if (composer.article) setSelectedArticle(composer.article);
        if (composer.measure) setSelectedMeasure(composer.measure);
        if (composer.packSize) setSelectedPackSize(composer.packSize);
        if (composer.quantity) setQuantity(composer.quantity);
        if (composer.unit) setUnit(composer.unit);
        if (savedRows.length) setRows(savedRows);
      })
      .catch(() => {});
  }, [auditId]);

  useEffect(() => {
    if (!auditId || !draftRestored.current) return;
    const handle = setTimeout(() => {
      const composerEmpty =
        !selectedBrand &&
        !selectedType &&
        !selectedArticle &&
        !selectedMeasure &&
        !selectedPackSize &&
        !quantity &&
        unit === 'shrinks';
      if (composerEmpty && rows.length === 0) {
        clearFormDraft(Number(auditId), '/orders').catch(() => {});
      } else {
        setFormDraft(Number(auditId), '/orders', {
          composer: {
            brand: selectedBrand,
            type: selectedType,
            article: selectedArticle,
            measure: selectedMeasure,
            packSize: selectedPackSize,
            quantity,
            unit,
          },
          rows,
        }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, selectedBrand, selectedType, selectedArticle, selectedMeasure, selectedPackSize, quantity, unit, rows]);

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

  const isFormDirty = !!(
    selectedBrand ||
    selectedType ||
    selectedArticle ||
    selectedMeasure ||
    selectedPackSize ||
    quantity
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

  const addOrUpdateRow = () => {
    if (!isFormComplete) {
      Alert.alert('Missing fields', 'Please fill in all order fields.');
      return;
    }
    const row: OrderRow = {
      id: editingId ?? newLocalId(),
      brand: selectedBrand,
      type: selectedType,
      article: selectedArticle,
      measure: selectedMeasure,
      packSize: selectedPackSize,
      quantity,
      unit,
    };
    setRows((prev) => (editingId ? prev.map((r) => (r.id === editingId ? row : r)) : [...prev, row]));
    setEditingId(null);
    resetForm();
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const editRow = (id: string) => {
    const r = rows.find((x) => x.id === id);
    if (!r) return;
    setSelectedBrand(r.brand);
    setSelectedType(r.type);
    setSelectedArticle(r.article);
    setSelectedMeasure(r.measure);
    setSelectedPackSize(r.packSize);
    setQuantity(r.quantity);
    setUnit(r.unit);
    setEditingId(id);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const removeRow = (id: string) => {
    Alert.alert('Remove order?', 'Remove this entry from the list?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setRows((prev) => prev.filter((r) => r.id !== id));
          if (editingId === id) {
            setEditingId(null);
            resetForm();
          }
        },
      },
    ]);
  };

  const cancelEdit = () => {
    setEditingId(null);
    resetForm();
  };

  const submitAllOrders = async (): Promise<boolean> => {
    if (rows.length === 0) return true;
    setSubmitting(true);
    const user = await getCurrentUser();
    if (!user) {
      Alert.alert('Error', 'Not authenticated.');
      setSubmitting(false);
      return false;
    }

    let onlineFailed = false;
    for (const row of rows) {
      const product = findProduct(
        products,
        row.brand,
        row.type,
        row.article,
        row.measure,
        row.packSize,
      );
      if (!product) {
        setSubmitting(false);
        Alert.alert('Error', `Could not find matching product for ${row.brand} · ${row.article}.`);
        return false;
      }
      const record = {
        user_id: user.id,
        store_id: Number(storeId),
        audit_id: auditId ? Number(auditId) : null,
        product_id: product.id,
        brand: row.brand,
        type: row.type,
        article_description: row.article,
        measure: row.measure,
        pack_size: Number(row.packSize),
        quantity: Number(row.quantity),
        unit: row.unit,
      };
      try {
        const { error } = await supabase.from('orders').insert(record);
        if (error) {
          await enqueue('orders', record);
          onlineFailed = true;
        }
      } catch {
        await enqueue('orders', record);
        onlineFailed = true;
      }
    }

    if (onlineFailed) {
      Alert.alert('Saving offline', 'Some orders were queued and will sync when online.');
    } else {
      await flushQueue();
    }
    setSubmitting(false);
    return true;
  };

  const proceedToCompetitor = async () => {
    const ok = await submitAllOrders();
    if (!ok) return;
    setRows([]);
    setEditingId(null);
    if (auditId) await clearFormDraft(Number(auditId), '/orders').catch(() => {});
    router.push({ pathname: '/competitor-activity', params: { storeId, storeName, auditId, auditStartedAt } });
  };

  const handleNext = () => {
    if (isFormDirty) {
      Alert.alert(
        'Unsaved entry',
        'You have filled in some fields. Tap “+ Add order to list” to save this entry, or clear the form before continuing.',
      );
      return;
    }
    proceedToCompetitor();
  };

  const handleClearList = () => {
    if (rows.length === 0 && !isFormDirty) return;
    const message = rows.length
      ? `Discard the form and all ${rows.length} staged orders?`
      : 'Discard the current form?';
    Alert.alert('Clear all?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          resetForm();
          setRows([]);
          setEditingId(null);
        },
      },
    ]);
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

        {editingId && (
          <View
            style={{
              backgroundColor: alpha(T.cyan, 0.14),
              borderWidth: 1,
              borderColor: alpha(T.cyan, 0.4),
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              marginBottom: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Text style={{ color: T.cyan, fontSize: 12, fontWeight: '700', flex: 1 }}>
              Editing entry — tap “Update order” to save changes.
            </Text>
            <TouchableOpacity onPress={cancelEdit} hitSlop={6}>
              <Text style={{ color: T.cyan, fontSize: 12, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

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

        {/* Add / Update button */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={addOrUpdateRow}
          disabled={!isFormComplete}
          style={{
            backgroundColor: editingId ? T.cyan : T.lime,
            borderRadius: 14,
            paddingVertical: 14,
            alignItems: 'center',
            marginTop: 4,
            marginBottom: 18,
            opacity: isFormComplete ? 1 : 0.45,
          }}
        >
          <Text style={{ color: T.bg, fontWeight: '700', fontSize: 15 }}>
            {editingId ? 'Update order' : '+ Add order to list'}
          </Text>
        </TouchableOpacity>

        {/* Staged rows list */}
        <View style={{ marginBottom: 8 }}>
          <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8 }}>
            Orders ({rows.length})
          </Text>
          {rows.length === 0 ? (
            <View
              style={{
                paddingVertical: 20,
                paddingHorizontal: 14,
                borderRadius: 12,
                borderWidth: 1,
                borderStyle: 'dashed',
                borderColor: T.line,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: T.dimmer, fontSize: 12.5, textAlign: 'center' }}>
                No orders yet. Fill the form above and tap “+ Add order to list”, or skip if nothing to order.
              </Text>
            </View>
          ) : (
            rows.map((r) => {
              const isEditing = editingId === r.id;
              return (
                <View
                  key={r.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    padding: 12,
                    marginBottom: 8,
                    backgroundColor: T.card,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: isEditing ? T.cyan : T.line,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: T.ink, fontSize: 13.5, fontWeight: '600' }} numberOfLines={1}>
                      {r.brand} · {r.article}
                    </Text>
                    <Text style={{ color: T.dim, fontSize: 11.5, marginTop: 2 }} numberOfLines={1}>
                      {r.measure} · pack {r.packSize} · {r.quantity} {r.unit}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => editRow(r.id)}
                    hitSlop={8}
                    disabled={submitting}
                    style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                  >
                    <Text style={{ color: T.cyan, fontSize: 16 }}>✎</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => removeRow(r.id)}
                    hitSlop={8}
                    disabled={submitting}
                    style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                  >
                    <Text style={{ color: T.red, fontSize: 16 }}>✕</Text>
                  </TouchableOpacity>
                </View>
              );
            })
          )}
        </View>

        {pendingSubmitted.length > 0 && (
          <View style={{ marginTop: 8, marginBottom: 8 }}>
            <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8 }}>
              Already captured ({pendingSubmitted.length})
            </Text>
            {pendingSubmitted.map((r) => {
              const editable = r.__source === 'queue';
              return (
                <View
                  key={`${r.__source}:${r.__id}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    padding: 12,
                    marginBottom: 8,
                    backgroundColor: T.card2,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: T.line,
                    opacity: editable ? 1 : 0.7,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: T.ink, fontSize: 13.5, fontWeight: '600' }} numberOfLines={1}>
                      {r.brand} · {r.article_description}
                    </Text>
                    <Text style={{ color: T.dim, fontSize: 11.5, marginTop: 2 }} numberOfLines={1}>
                      {r.measure} · pack {r.pack_size} · {r.quantity} {r.unit}
                      {!editable ? ' · synced' : ''}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => editCapturedRow(r)}
                    hitSlop={8}
                    disabled={submitting}
                    style={{ paddingHorizontal: 8, paddingVertical: 4, opacity: editable ? 1 : 0.4 }}
                  >
                    <Text style={{ color: editable ? T.cyan : T.dimmer, fontSize: 16 }}>✎</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => deleteCapturedRow(r)}
                    hitSlop={8}
                    disabled={submitting}
                    style={{ paddingHorizontal: 8, paddingVertical: 4, opacity: editable ? 1 : 0.4 }}
                  >
                    <Text style={{ color: editable ? T.red : T.dimmer, fontSize: 16 }}>✕</Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Sticky bottom actions */}
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 24, paddingTop: 8, paddingBottom: 16 + insets.bottom, backgroundColor: T.bg, borderTopWidth: 1, borderTopColor: T.line }}>
        <SecondaryButton
          label="Clear"
          onPress={handleClearList}
          disabled={submitting || (rows.length === 0 && !isFormDirty)}
          style={{ flex: 0, minWidth: 96 }}
        />
        <GradientButton
          label={rows.length > 0 ? `${rows.length} → competitor` : 'Skip → competitor'}
          loading={submitting}
          disabled={submitting}
          onPress={handleNext}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}
