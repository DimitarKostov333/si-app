import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  Platform,
  Animated,
  Easing,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { getProducts, refreshProducts, unitForBarcodeKind, Product } from '../../lib/products';
import {
  uniqueBrands,
  typesForBrand,
  articlesFor,
  measuresFor,
  packSizesFor,
  findProduct,
} from '../../lib/product-cascade';
import { supabase } from '../../lib/supabase';
import { enqueue, flushQueue, getQueuedRowsForAuditWithIds, removeQueueItemById } from '../../lib/offline-queue';
import { getRealAuditId } from '../../lib/temp-id-map';
import { getCurrentUser } from '../../lib/auth';
import { setAuditOrderNumber } from '../../lib/audits';
import { setAuditStep, getFormDraft, setFormDraft, clearFormDraft } from '../../lib/audit-progress';
import {
  digitsOnly,
  isValidQuantity,
  QUANTITY_MAX_DIGITS,
  formatDateDDMMYYYY,
  formatExpiryInput,
  parseExpiryDate,
} from '../../lib/validation';
import { T, alpha } from '../../lib/tokens';
import Dropdown from '../Dropdown';
import FieldLabel from './FieldLabel';
import BarcodeScannerModal from './BarcodeScannerModal';

// Shared product-capture screen behind both /store (orders) and
// /stock-on-hand (stock_on_hand). The two screens are visually identical and
// share the whole cascade + staging + offline-queue flow; they differ only in
// the destination table, which optional fields show, and where Done goes.
// Keeping them as one component means the offline path — drafts, temp-id
// resolution, "Already captured" reconciliation — has exactly one
// implementation to keep correct.
export type ProductCaptureConfig = {
  /** Destination table. Also the table read back for "Already captured". */
  table: 'orders' | 'stock_on_hand';
  /** Route key for the draft store and setAuditStep. Must match the file route. */
  route: string;
  /** Heading above the staged-rows list, e.g. "Order entries". */
  listLabel: string;
  /** Audit-level Order # input. `orders` also persists it per row. */
  showOrderNumber: boolean;
  /** Expiry date input. Only `stock_on_hand` has the column. */
  showExpiry: boolean;
  /** Optional share-of-shelf number. Only `stock_on_hand` has the column. */
  showShareOfShelf: boolean;
  /** Where the Done button goes next in the audit wizard. */
  nextPathname: string;
  /** Short name of the next step, shown on the Done button. */
  nextLabel: string;
  /**
   * Restricts the catalogue this screen offers. Applied to every product load,
   * so the cascade dropdowns, the barcode hint, and findProduct on submit all
   * see the same subset — a product this screen excludes can never be staged,
   * by typing or by scanning.
   */
  productFilter?: (p: Product) => boolean;
  /**
   * Human name for that subset ("cigarette products"), used when a scan is
   * rejected for being off-catalogue. Only meaningful with productFilter.
   */
  filterLabel?: string;
};

type CaptureRow = {
  id: string;
  brand: string;
  type: string;
  article: string;
  measure: string;
  packSize: string;
  quantity: string;
  unit: 'shrinks' | 'cases';
  expiryDate: string | null;
  /** Free-form while composing; '' means the rep left it blank. */
  shareOfShelf: string;
  scanned: boolean;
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
  activeTone = '#FF7849',
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
  activeTone?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: '#252B36', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', padding: 4, gap: 4 }}>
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
            <Text style={{ color: on ? '#fff' : 'rgba(244,246,250,0.6)', fontSize: 13, fontWeight: '600' }}>{opt.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default function ProductCaptureScreen({ config }: { config: ProductCaptureConfig }) {
  const { storeId, storeName, tradeChannel, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    tradeChannel: string;
    auditId: string;
    auditStartedAt: string;
  }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
  const [orderNumber, setOrderNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState<Date | null>(null);
  const [expiryText, setExpiryText] = useState('');
  const [shareOfShelf, setShareOfShelf] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [formScanned, setFormScanned] = useState(false);
  const [rows, setRows] = useState<CaptureRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [barcodedProductIds, setBarcodedProductIds] = useState<Set<string>>(new Set());
  const [barcodeTipDismissed, setBarcodeTipDismissed] = useState(false);
  type CapturedRow = {
    __source: 'queue' | 'server';
    __id: string; // queue id (string uuid-ish) or server pk (string from bigint)
    brand?: string;
    type?: string;
    article_description?: string;
    measure?: string;
    pack_size?: number;
    quantity?: number;
    unit?: string;
    expiry_date?: string | null;
    share_of_shelf?: number | null;
    scanned?: boolean;
  };
  const [pendingSubmitted, setPendingSubmitted] = useState<CapturedRow[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  // Reloads the submitted rows whenever we return to this screen so the rep
  // can see what's already captured for this audit. Combines two sources:
  // (a) the offline queue (pre-flush captures) and
  // (b) the server (post-flush). Either may be empty depending on connectivity.
  const reloadCaptured = useCallback(async () => {
    if (!auditId) return;
    const tempOrReal = Number(auditId);
    const real = (await getRealAuditId(tempOrReal).catch(() => null)) ?? tempOrReal;
    const queuedWithIds = await getQueuedRowsForAuditWithIds<Omit<CapturedRow, '__source' | '__id'>>(
      config.table,
      tempOrReal,
    ).catch(() => [] as Array<{ queueId: string; data: Omit<CapturedRow, '__source' | '__id'> }>);
    const queued: CapturedRow[] = queuedWithIds.map((q) => ({
      __source: 'queue',
      __id: q.queueId,
      ...q.data,
    }));
    let server: CapturedRow[] = [];
    try {
      const columns = [
        'id, brand, type, article_description, measure, pack_size, quantity, unit',
        config.showExpiry ? ', expiry_date' : '',
        config.showShareOfShelf ? ', share_of_shelf' : '',
      ].join('');
      const { data } = await supabase
        .from(config.table)
        .select(columns)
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
        expiry_date: row.expiry_date ?? null,
        share_of_shelf: row.share_of_shelf ?? null,
      }));
    } catch {
      // offline / network failure — show only the queued side
    }
    setPendingSubmitted([...server, ...queued]);
  }, [auditId, config.table, config.showExpiry, config.showShareOfShelf]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      reloadCaptured().catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [reloadCaptured, refreshTick]),
  );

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
    if (auditId) setAuditStep(Number(auditId), config.route).catch(() => {});
  }, [auditId, config.route]);

  const draftRestored = useRef(false);
  useEffect(() => {
    if (!auditId || draftRestored.current) return;
    draftRestored.current = true;
    getFormDraft<any>(Number(auditId), config.route)
      .then((d) => {
        if (!d) return;
        // New shape: { composer, rows }. Legacy: composer fields at the root.
        const composer = d.composer ?? d;
        const savedRows: CaptureRow[] = Array.isArray(d.rows) ? d.rows : [];
        if (composer.brand) setSelectedBrand(composer.brand);
        if (composer.type) setSelectedType(composer.type);
        if (composer.article) setSelectedArticle(composer.article);
        if (composer.measure) setSelectedMeasure(composer.measure);
        if (composer.packSize) setSelectedPackSize(composer.packSize);
        if (composer.quantity) setQuantity(composer.quantity);
        if (composer.unit) setUnit(composer.unit);
        if (config.showOrderNumber && composer.orderNumber) setOrderNumber(composer.orderNumber);
        if (config.showExpiry && composer.expiryDate) {
          const d = new Date(composer.expiryDate);
          setExpiryDate(d);
          setExpiryText(formatDateDDMMYYYY(d));
        }
        if (config.showShareOfShelf && composer.shareOfShelf) setShareOfShelf(composer.shareOfShelf);
        if (savedRows.length) setRows(savedRows);
      })
      .catch(() => {});
  }, [auditId, config.route, config.showOrderNumber, config.showExpiry, config.showShareOfShelf]);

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
        unit === 'shrinks' &&
        !orderNumber &&
        !expiryDate &&
        !shareOfShelf;
      if (composerEmpty && rows.length === 0) {
        clearFormDraft(Number(auditId), config.route).catch(() => {});
      } else {
        setFormDraft(Number(auditId), config.route, {
          composer: {
            brand: selectedBrand,
            type: selectedType,
            article: selectedArticle,
            measure: selectedMeasure,
            packSize: selectedPackSize,
            quantity,
            unit,
            orderNumber,
            expiryDate: expiryDate ? expiryDate.toISOString() : null,
            shareOfShelf,
          },
          rows,
        }).catch(() => {});
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [auditId, config.route, selectedBrand, selectedType, selectedArticle, selectedMeasure, selectedPackSize, quantity, unit, orderNumber, expiryDate, shareOfShelf, rows]);

  // Applied at EVERY product load, not just the first. The barcode path also
  // refetches the catalogue; filtering only the initial load would let that
  // refresh quietly restore the full list and let a rep stage a product this
  // screen is meant to exclude.
  const filterProducts = useCallback(
    (all: Product[]) => (config.productFilter ? all.filter(config.productFilter) : all),
    [config.productFilter],
  );

  useEffect(() => {
    getProducts()
      .then((all) => setProducts(filterProducts(all)))
      .catch((e) => Alert.alert('Error', e.message))
      .finally(() => setLoadingProducts(false));
  }, [filterProducts]);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('product_barcodes')
      .select('product_id')
      .then(({ data }) => {
        if (cancelled || !data) return;
        setBarcodedProductIds(new Set(data.map((r: any) => r.product_id)));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const cascadeProductHasBarcode = useMemo(() => {
    if (!selectedBrand || barcodedProductIds.size === 0) return false;
    return products.some((p) => {
      if (p.brand !== selectedBrand) return false;
      if (selectedType && p.type !== selectedType) return false;
      if (selectedArticle && p.article_description !== selectedArticle) return false;
      if (selectedMeasure && p.measure !== selectedMeasure) return false;
      if (selectedPackSize && String(p.pack_size) !== selectedPackSize) return false;
      return barcodedProductIds.has(p.id);
    });
  }, [products, barcodedProductIds, selectedBrand, selectedType, selectedArticle, selectedMeasure, selectedPackSize]);

  const showBarcodeTip = cascadeProductHasBarcode && !barcodeTipDismissed && !editingId;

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
    setFormScanned(false);
  };
  const handleTypeSelect = (type: string) => {
    setSelectedType(type);
    setSelectedArticle('');
    setSelectedMeasure('');
    setSelectedPackSize('');
    setFormScanned(false);
  };
  const handleArticleSelect = (article: string) => {
    setSelectedArticle(article);
    setSelectedMeasure('');
    setSelectedPackSize('');
    setFormScanned(false);
  };
  const handleMeasureSelect = (measure: string) => {
    setSelectedMeasure(measure);
    setSelectedPackSize('');
    setFormScanned(false);
  };
  const handlePackSizeSelect = (packSize: string) => {
    setSelectedPackSize(packSize);
    setFormScanned(false);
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
    quantity ||
    expiryDate ||
    shareOfShelf
  );

  const resetForm = () => {
    setSelectedBrand('');
    setSelectedType('');
    setSelectedArticle('');
    setSelectedMeasure('');
    setSelectedPackSize('');
    setQuantity('');
    setUnit('shrinks');
    setExpiryDate(null);
    setExpiryText('');
    setShareOfShelf('');
    setShowDatePicker(false);
    setBarcodeTipDismissed(false);
    setFormScanned(false);
  };

  const addOrUpdateRow = () => {
    if (!isFormComplete) {
      Alert.alert('Missing fields', 'Please fill in all product fields.');
      return;
    }
    const row: CaptureRow = {
      id: editingId ?? newLocalId(),
      brand: selectedBrand,
      type: selectedType,
      article: selectedArticle,
      measure: selectedMeasure,
      packSize: selectedPackSize,
      quantity,
      unit,
      expiryDate: expiryDate ? expiryDate.toISOString() : null,
      shareOfShelf,
      scanned: formScanned,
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
    setExpiry(r.expiryDate ? new Date(r.expiryDate) : null);
    setShareOfShelf(r.shareOfShelf ?? '');
    setFormScanned(r.scanned ?? false);
    setEditingId(id);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const removeRow = (id: string) => {
    Alert.alert('Remove SKU?', 'Remove this entry from the list?', [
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
      await reloadCaptured().catch(() => {});
      return;
    }
    setSelectedBrand(row.brand ?? '');
    setSelectedType(row.type ?? '');
    setSelectedArticle(row.article_description ?? '');
    setSelectedMeasure(row.measure ?? '');
    setSelectedPackSize(row.pack_size != null ? String(row.pack_size) : '');
    setQuantity(row.quantity != null ? String(row.quantity) : '');
    setUnit((row.unit as 'shrinks' | 'cases') ?? 'shrinks');
    setExpiryDate(row.expiry_date ? new Date(row.expiry_date) : null);
    setShareOfShelf(row.share_of_shelf != null ? String(row.share_of_shelf) : '');
    setFormScanned(!!row.scanned);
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
    Alert.alert('Remove SKU?', 'Remove this offline entry from the queue?', [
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

  const setExpiry = (date: Date | null) => {
    setExpiryDate(date);
    setExpiryText(date ? formatDateDDMMYYYY(date) : '');
  };

  const onExpiryTextChange = (raw: string) => {
    const formatted = formatExpiryInput(raw);
    setExpiryText(formatted);
    setExpiryDate(parseExpiryDate(formatted));
  };

  const openExpiryPicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: expiryDate ?? new Date(),
        mode: 'date',
        onChange: (event, date) => {
          if (event.type === 'set' && date) setExpiry(date);
        },
      });
      return;
    }
    setShowDatePicker(true);
  };

  const handleScanned = async (code: string) => {
    const trimmed = code.trim();
    setScannerOpen(false);

    let match = products.find((p) => p.pnp_article_no === trimmed || p.supplier_product_code === trimmed);
    // Set only when the code resolved through product_barcodes — an article or
    // supplier code says nothing about which physical tier was scanned.
    let scannedKind: string | null = null;
    // The code resolved to a real product that this screen's filter excludes,
    // as opposed to a code that matches nothing at all. The two deserve
    // different messages: one is "wrong screen", the other is "unknown code".
    let excludedByFilter = false;

    if (!match) {
      try {
        const { data } = await supabase
          .from('product_barcodes')
          .select('product_id, kind')
          .eq('barcode', trimmed)
          .maybeSingle();
        if (data?.product_id) {
          scannedKind = data.kind ?? null;
          match = products.find((p) => p.id === data.product_id);
          if (!match) {
            // The barcode resolved server-side but this product isn't in the
            // cached catalogue — it was added after the cache was written.
            // Refetch and retry rather than claiming "No match" for a product
            // that plainly exists. Also repopulates the cascade lists, which
            // are driven off `products` and would otherwise have no options
            // for the SKU we just autofilled.
            const freshAll = await refreshProducts();
            const freshVisible = filterProducts(freshAll);
            setProducts(freshVisible);
            match = freshVisible.find((p) => p.id === data.product_id);
            // Present in the catalogue but filtered off this screen — don't
            // autofill it, because the cascade has no options for it and the
            // rep would be staring at a form they cannot correct.
            if (!match && freshAll.some((p) => p.id === data.product_id)) {
              excludedByFilter = true;
            }
          }
        }
      } catch {
        // Network failure — fall through to the no-match alert below.
      }
    }

    if (!match) {
      if (excludedByFilter) {
        Alert.alert(
          'Wrong screen',
          `That product isn't one of the ${config.filterLabel ?? 'products'} captured here. Use the matching capture screen for it.`,
        );
      } else {
        Alert.alert('No match', `No product found for code "${trimmed}".`);
      }
      return;
    }
    setSelectedBrand(match.brand);
    setSelectedType(match.type);
    setSelectedArticle(match.article_description);
    setSelectedMeasure(match.measure);
    setSelectedPackSize(String(match.pack_size));
    // The scanned tier drives the Unit toggle. Without this, scanning a carton
    // and entering "5" records 5 shrinks rather than 5 cartons.
    if (scannedKind) setUnit(unitForBarcodeKind(scannedKind));
    setFormScanned(true);
  };

  const handleClearForm = () => {
    if (!isFormDirty && rows.length === 0 && !orderNumber) {
      resetForm();
      setOrderNumber('');
      setEditingId(null);
      return;
    }
    const message = rows.length
      ? `This will discard the form and all ${rows.length} staged entries.`
      : 'Any unsaved entries on this form will be lost.';
    Alert.alert('Clear all?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          resetForm();
          setOrderNumber('');
          setRows([]);
          setEditingId(null);
        },
      },
    ]);
  };

  const submitAllRows = async (): Promise<boolean> => {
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
      const product =
        findProduct(
          products,
          row.brand,
          row.type,
          row.article,
          row.measure,
          row.packSize,
        ) ??
        // Fallback when the rep typed measure/pack_size manually (because the
        // cascade was empty for that article) — those values won't match the
        // canonical product row, but brand+type+article uniquely identifies
        // the SKU in practice, so use that product's id for the FK.
        products.find(
          (p) =>
            p.brand === row.brand &&
            p.type === row.type &&
            p.article_description === row.article,
        );
      if (!product) {
        setSubmitting(false);
        Alert.alert('Error', `Could not find matching product for ${row.brand} · ${row.article}.`);
        return false;
      }
      const record: Record<string, any> = {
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
        scanned: row.scanned ?? false,
      };
      // `orders` carries the order number per row; `stock_on_hand` has no such
      // column and instead carries the shelf expiry date.
      if (config.showOrderNumber) record.order_number = orderNumber.trim() || null;
      if (config.showExpiry) record.expiry_date = row.expiryDate ? row.expiryDate.split('T')[0] : null;
      // Optional — blank stays null rather than becoming 0.
      if (config.showShareOfShelf) record.share_of_shelf = row.shareOfShelf ? Number(row.shareOfShelf) : null;

      try {
        const { error } = await supabase.from(config.table).insert(record);
        if (error) {
          await enqueue(config.table, record);
          onlineFailed = true;
        }
      } catch {
        await enqueue(config.table, record);
        onlineFailed = true;
      }
    }

    if (onlineFailed) {
      Alert.alert('Saving offline', 'Some entries were queued and will sync when online.');
    } else {
      await flushQueue();
    }
    setSubmitting(false);
    return true;
  };

  const proceedToNext = async () => {
    const ok = await submitAllRows();
    if (!ok) return;
    if (config.showOrderNumber && auditId) {
      await setAuditOrderNumber(Number(auditId), orderNumber.trim()).catch(() => {});
    }
    setRows([]);
    setEditingId(null);
    if (auditId) await clearFormDraft(Number(auditId), config.route).catch(() => {});
    router.push({
      pathname: config.nextPathname as any,
      params: { storeId, storeName, tradeChannel, auditId, auditStartedAt },
    });
  };

  const handleDone = () => {
    if (isFormDirty) {
      Alert.alert(
        'Unsaved entry',
        'You have filled in some fields. Tap “+ Add SKU to list” to save this entry, or clear the form before continuing.',
      );
      return;
    }
    proceedToNext();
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
          <TouchableOpacity onPress={() => router.back()} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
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
          <View style={{ width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: T.orange }}>
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{storeBadge}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: T.ink, letterSpacing: -0.2 }}>{storeName}</Text>
            <Text style={{ fontSize: 11.5, color: T.dim, marginTop: 2 }}>{tradeChannel ? `Audit · ${tradeChannel}` : 'Audit in progress'}</Text>
          </View>
        </View>

        {config.showOrderNumber && (
          /* Audit-level order # */
          <View style={{ marginBottom: 14 }}>
            <FieldLabel>Order #</FieldLabel>
            <TextInput
              value={orderNumber}
              onChangeText={setOrderNumber}
              placeholder="Enter order number for this audit…"
              placeholderTextColor={T.dimmer}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={40}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 14,
                color: T.ink,
                fontSize: 15,
              }}
            />
          </View>
        )}

        {/* Scan barcode shortcut */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setScannerOpen(true)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            backgroundColor: alpha(T.cyan, 0.12),
            borderColor: alpha(T.cyan, 0.4),
            borderWidth: 1,
            borderRadius: 14,
            paddingVertical: 12,
            paddingHorizontal: 14,
            marginBottom: 16,
          }}
        >
          <Text style={{ color: T.cyan, fontSize: 18 }}>⊞</Text>
          <Text style={{ color: T.cyan, fontSize: 14, fontWeight: '700' }}>Scan barcode to autofill</Text>
        </TouchableOpacity>

        {showBarcodeTip && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              backgroundColor: alpha(T.orange, 0.14),
              borderColor: alpha(T.orange, 0.45),
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 10,
              marginBottom: 14,
            }}
          >
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setScannerOpen(true)}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <Text style={{ fontSize: 16 }}>💡</Text>
              <Text style={{ color: T.orange, fontSize: 12.5, fontWeight: '600', flex: 1 }}>
                This product has a barcode. Tap to scan and autofill the rest.
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setBarcodeTipDismissed(true)}
              hitSlop={8}
              style={{ paddingHorizontal: 4, paddingVertical: 2 }}
            >
              <Text style={{ color: T.orange, fontSize: 16, fontWeight: '700' }}>×</Text>
            </TouchableOpacity>
          </View>
        )}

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
              Editing entry — tap “Update SKU” to save changes.
            </Text>
            <TouchableOpacity onPress={cancelEdit} hitSlop={6}>
              <Text style={{ color: T.cyan, fontSize: 12, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Product cascade */}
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

        {selectedArticle && measures.length === 0 ? (
          <View style={{ marginBottom: 14 }}>
            <FieldLabel>Measure</FieldLabel>
            <TextInput
              value={selectedMeasure}
              onChangeText={(t) => setSelectedMeasure(t)}
              placeholder="e.g. EACH, 100g, 500ml"
              placeholderTextColor={T.dimmer}
              maxLength={32}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 14,
                color: T.ink,
                fontSize: 15,
              }}
            />
          </View>
        ) : (
          <Dropdown
            label="Measure"
            items={measures}
            selected={selectedMeasure}
            onSelect={handleMeasureSelect}
            placeholder="Select measure…"
            disabled={!selectedArticle}
            scrollRef={scrollRef}
          />
        )}

        {selectedMeasure && packSizes.length === 0 ? (
          <View style={{ marginBottom: 14 }}>
            <FieldLabel>Pack size</FieldLabel>
            <TextInput
              value={selectedPackSize}
              onChangeText={(t) => setSelectedPackSize(digitsOnly(t))}
              placeholder="e.g. 12, 24"
              placeholderTextColor={T.dimmer}
              keyboardType="numeric"
              maxLength={6}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 14,
                color: T.ink,
                fontSize: 15,
              }}
            />
          </View>
        ) : (
          <Dropdown
            label="Pack size"
            items={packSizes}
            selected={selectedPackSize}
            onSelect={handlePackSizeSelect}
            placeholder="Select pack size…"
            disabled={!selectedMeasure}
            scrollRef={scrollRef}
          />
        )}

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

        {config.showExpiry && (
          /* Expiry date */
          <View style={{ marginBottom: 14 }}>
            <FieldLabel>Expiry date</FieldLabel>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: expiryText && !expiryDate ? T.red : T.line,
                paddingLeft: 14,
                paddingRight: 4,
              }}
            >
              <Text style={{ color: T.cyan, fontSize: 18 }}>◷</Text>
              <TextInput
                value={expiryText}
                onChangeText={onExpiryTextChange}
                placeholder="DD/MM/YYYY"
                placeholderTextColor={T.dimmer}
                keyboardType="number-pad"
                maxLength={10}
                style={{
                  flex: 1,
                  color: T.ink,
                  fontSize: 15,
                  paddingVertical: 14,
                }}
              />
              <TouchableOpacity
                onPress={openExpiryPicker}
                hitSlop={8}
                style={{ paddingHorizontal: 10, paddingVertical: 10 }}
              >
                <Text style={{ color: T.cyan, fontSize: 14, fontWeight: '700' }}>📅</Text>
              </TouchableOpacity>
            </View>
            {expiryText && !expiryDate && (
              <Text style={{ color: T.red, fontSize: 11.5, marginTop: 6, marginLeft: 4 }}>
                Enter a real date as DD/MM/YYYY (e.g. 31/12/2026).
              </Text>
            )}

            {Platform.OS === 'ios' && showDatePicker && (
              <DateTimePicker
                value={expiryDate ?? new Date()}
                mode="date"
                display="inline"
                onChange={(event, date) => {
                  if (event.type === 'set' && date) setExpiry(date);
                  setShowDatePicker(false);
                }}
              />
            )}
          </View>
        )}

        {config.showShareOfShelf && (
          /* Share of shelf — optional, plain number */
          <View style={{ marginBottom: 14 }}>
            <FieldLabel
              hint={
                <Text style={{ fontSize: 11, color: T.dimmer, fontWeight: '600' }}>Optional</Text>
              }
            >
              Share of shelf
            </FieldLabel>
            <TextInput
              value={shareOfShelf}
              onChangeText={(t) => setShareOfShelf(digitsOnly(t))}
              placeholder="Leave blank if not measured…"
              placeholderTextColor={T.dimmer}
              keyboardType="numeric"
              maxLength={4}
              style={{
                backgroundColor: T.card2,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: T.line,
                paddingHorizontal: 14,
                paddingVertical: 14,
                color: T.ink,
                fontSize: 15,
              }}
            />
          </View>
        )}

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
            {editingId ? 'Update SKU' : '+ Add SKU to list'}
          </Text>
        </TouchableOpacity>

        {/* Staged rows list */}
        <View style={{ marginBottom: 8 }}>
          <Text style={{ fontSize: 11, color: T.dim, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: '600', marginBottom: 8 }}>
            {config.listLabel} ({rows.length})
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
                No SKUs added yet. Fill the form and tap “+ Add SKU to list”.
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
                      {config.showExpiry && r.expiryDate ? ` · exp ${r.expiryDate.slice(0, 10)}` : ''}
                      {config.showShareOfShelf && r.shareOfShelf ? ` · shelf ${r.shareOfShelf}` : ''}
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
                      {config.showExpiry && r.expiry_date ? ` · exp ${r.expiry_date}` : ''}
                      {config.showShareOfShelf && r.share_of_shelf != null ? ` · shelf ${r.share_of_shelf}` : ''}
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
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={handleClearForm}
          disabled={submitting}
          style={{
            flex: 0,
            minWidth: 96,
            paddingVertical: 14,
            paddingHorizontal: 14,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#DC2626',
            opacity: submitting ? 0.5 : 1,
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>Clear</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={submitting}
          onPress={handleDone}
          style={{
            flex: 1,
            paddingVertical: 14,
            paddingHorizontal: 16,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 8,
            backgroundColor: '#16A34A',
            opacity: submitting ? 0.5 : 1,
          }}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>
              {rows.length > 0
                ? `Done · ${rows.length} → ${config.nextLabel}`
                : `Skip → ${config.nextLabel}`}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <BarcodeScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={handleScanned}
      />
    </View>
  );
}
