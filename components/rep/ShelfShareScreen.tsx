import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { supabase } from '../../lib/supabase';
import { T, alpha } from '../../lib/tokens';
import Dropdown from '../Dropdown';
import FieldLabel from './FieldLabel';
import GradientButton from './GradientButton';
import SecondaryButton from './SecondaryButton';
import BarcodeScannerModal from './BarcodeScannerModal';
import { getProducts, Product } from '../../lib/products';
import { isCigarette } from '../../lib/product-filters';
import { uniqueBrands, typesForBrand, articlesFor } from '../../lib/product-cascade';
import {
  getCompetitorProducts,
  competitorBrands,
  competitorDescriptions,
  findCompetitorProduct,
  CompetitorProduct,
} from '../../lib/competitor-products';
import {
  parseFacings,
  summarise,
  rowPct,
  buildPersistRows,
  ShelfRow,
} from '../../lib/shelf-share';
import { getCurrentUser } from '../../lib/auth';
import { enqueue } from '../../lib/offline-queue';
import { log } from '../../lib/log';

/**
 * Cigarette shelf share.
 *
 * The rep states how many facings the shelf holds, itemises our SKUs and the
 * competitor SKUs sitting on it, and whatever is left over is recorded as
 * "other". Everything is expressed in facings; percentages are derived, so the
 * rep never does arithmetic on the shop floor.
 *
 * Two composers rather than one: our products come from `products` filtered to
 * CIGARETTES and use the full five-level cascade, competitors come from
 * `competitor_products` and only have brand -> description. They are switched
 * with a segmented control instead of being stacked, because stacking two full
 * composers puts the staged-rows list about two screens below the fold.
 */

type Side = 'ours' | 'competitor';

function newRowId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export default function ShelfShareScreen() {
  const router = useRouter();
  const { storeId, storeName, auditId, auditStartedAt } = useLocalSearchParams<{
    storeId: string;
    storeName: string;
    auditId: string;
    auditStartedAt: string;
  }>();

  const scrollRef = useRef<ScrollView>(null);

  const [loading, setLoading] = useState(true);
  const [ourProducts, setOurProducts] = useState<Product[]>([]);
  const [compProducts, setCompProducts] = useState<CompetitorProduct[]>([]);

  const [shelfTotalText, setShelfTotalText] = useState('');
  const [side, setSide] = useState<Side>('ours');

  // Our composer (five-level cascade, same as the stock screens).
  const [ourBrand, setOurBrand] = useState('');
  const [ourType, setOurType] = useState('');
  const [ourArticle, setOurArticle] = useState('');

  // Competitor composer (two levels).
  const [compBrand, setCompBrand] = useState('');
  const [compDescription, setCompDescription] = useState('');

  const [facingsText, setFacingsText] = useState('');
  const [rows, setRows] = useState<ShelfRow[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannedFlag, setScannedFlag] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([getProducts(), getCompetitorProducts()])
      .then(([all, comp]) => {
        setOurProducts(all.filter(isCigarette));
        setCompProducts(comp);
      })
      .catch((e) => Alert.alert('Error', e?.message ?? String(e)))
      .finally(() => setLoading(false));
  }, []);

  const ourBrands = useMemo(() => uniqueBrands(ourProducts), [ourProducts]);
  const ourTypes = useMemo(() => typesForBrand(ourProducts, ourBrand), [ourProducts, ourBrand]);
  const ourArticles = useMemo(
    () => articlesFor(ourProducts, ourBrand, ourType),
    [ourProducts, ourBrand, ourType],
  );

  const compBrandList = useMemo(() => competitorBrands(compProducts), [compProducts]);
  const compDescriptionList = useMemo(
    () => competitorDescriptions(compProducts, compBrand),
    [compProducts, compBrand],
  );

  const shelfTotal = parseFacings(shelfTotalText) ?? 0;
  const summary = useMemo(() => summarise(rows, shelfTotal), [rows, shelfTotal]);

  const resetComposer = useCallback(() => {
    setOurBrand('');
    setOurType('');
    setOurArticle('');
    setCompBrand('');
    setCompDescription('');
    setFacingsText('');
    setScannedFlag(false);
  }, []);

  const composerDirty =
    !!ourBrand || !!ourType || !!ourArticle || !!compBrand || !!compDescription || !!facingsText;

  const handleAdd = () => {
    if (shelfTotal <= 0) {
      Alert.alert('Shelf total needed', 'Enter how many facings this shelf holds before adding SKUs.');
      return;
    }
    const facings = parseFacings(facingsText);
    if (facings === null || facings <= 0) {
      Alert.alert('Facings needed', 'Enter how many facings this SKU occupies, e.g. 2.5.');
      return;
    }

    let next: ShelfRow;
    if (side === 'ours') {
      if (!ourBrand || !ourArticle) {
        Alert.alert('Product needed', 'Choose the brand and product before adding.');
        return;
      }
      // Best-effort catalogue link. A miss is survivable — the row still carries
      // brand and description text, which is what reporting falls back to.
      //
      // Deliberately NOT findProduct(): that requires an exact measure and pack
      // size, which this screen never collects (a shelf is counted in facings,
      // not packs), so it would return undefined every time and silently null
      // every product_id. Cigarette article descriptions are unique, so
      // brand+type+article identifies a SKU — but only link when the match is
      // unambiguous rather than guessing at the first of several.
      const candidates = ourProducts.filter(
        (p) =>
          p.brand === ourBrand &&
          p.type === ourType &&
          p.article_description === ourArticle,
      );
      const match = candidates.length === 1 ? candidates[0] : undefined;
      next = {
        id: newRowId(),
        side: 'ours',
        brand: ourBrand,
        description: ourArticle,
        facings,
        productId: match?.id ?? null,
        scanned: scannedFlag,
      };
    } else {
      if (!compBrand || !compDescription) {
        Alert.alert('Product needed', 'Choose the competitor brand and product before adding.');
        return;
      }
      const match = findCompetitorProduct(compProducts, compBrand, compDescription);
      next = {
        id: newRowId(),
        side: 'competitor',
        brand: compBrand,
        description: compDescription,
        facings,
        competitorProductId: match?.id ?? null,
        scanned: scannedFlag,
      };
    }

    const projected = summarise([...rows, next], shelfTotal);
    if (projected.isOver) {
      Alert.alert(
        'More facings than the shelf holds',
        `That would put ${projected.captured} facings on a ${shelfTotal}-facing shelf — ${projected.over} too many. Check the shelf total or the facing counts already added.`,
      );
      return;
    }

    setRows((r) => [...r, next]);
    resetComposer();
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleRemove = (id: string) => {
    setRows((r) => r.filter((x) => x.id !== id));
  };

  const handleScanned = async (code: string) => {
    const trimmed = code.trim();
    setScannerOpen(false);

    if (side === 'competitor') {
      const { data } = await supabase
        .from('competitor_barcodes')
        .select('competitor_product_id')
        .eq('barcode', trimmed)
        .maybeSingle();
      const match = data?.competitor_product_id
        ? compProducts.find((p) => p.id === data.competitor_product_id)
        : undefined;
      if (!match) {
        Alert.alert('No match', `No competitor product found for code "${trimmed}".`);
        return;
      }
      setCompBrand(match.brand);
      setCompDescription(match.article_description);
      setScannedFlag(true);
      return;
    }

    const { data } = await supabase
      .from('product_barcodes')
      .select('product_id')
      .eq('barcode', trimmed)
      .maybeSingle();
    const match = data?.product_id
      ? ourProducts.find((p) => p.id === data.product_id)
      : undefined;
    if (!match) {
      // ourProducts is filtered to cigarettes, so a real product on another
      // shelf resolves server-side but isn't here. Say so rather than "unknown
      // code", which would send the rep hunting for a barcode problem.
      Alert.alert(
        'Not a cigarette SKU',
        `Code "${trimmed}" isn't one of our cigarette products. Capture it on the stock screen instead.`,
      );
      return;
    }
    setOurBrand(match.brand);
    setOurType(match.type);
    setOurArticle(match.article_description);
    setScannedFlag(true);
  };

  const handleDone = async () => {
    if (composerDirty) {
      // Matches the rest of the app: block and point at the save action rather
      // than offering a discard shortcut.
      Alert.alert(
        'Unsaved entry',
        'You have filled in some fields. Tap “+ Add to shelf” to save this entry, or clear the form before continuing.',
      );
      return;
    }
    if (rows.length === 0) {
      proceedNext();
      return;
    }
    if (shelfTotal <= 0) {
      Alert.alert('Shelf total needed', 'Enter how many facings this shelf holds.');
      return;
    }
    if (summary.isOver) {
      Alert.alert(
        'More facings than the shelf holds',
        `${summary.captured} facings staged on a ${shelfTotal}-facing shelf. Remove ${summary.over} before continuing.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const user = await getCurrentUser();
      const persist = buildPersistRows(rows, shelfTotal);
      let queued = 0;

      for (const r of persist) {
        const record = {
          user_id: user?.id ?? null,
          store_id: storeId ? Number(storeId) : null,
          audit_id: auditId ? Number(auditId) : null,
          shelf_total: shelfTotal,
          ...r,
        };
        try {
          const { error } = await supabase.from('shelf_facings').insert(record);
          if (error) {
            await enqueue('shelf_facings', record);
            queued++;
          }
        } catch {
          await enqueue('shelf_facings', record);
          queued++;
        }
      }

      log('shelfShare.submit', { rows: persist.length, queued, shelfTotal });
      if (queued > 0) {
        Alert.alert('Saving offline', 'The shelf was queued and will sync when online.');
      }
      setRows([]);
      proceedNext();
    } finally {
      setSubmitting(false);
    }
  };

  const proceedNext = () => {
    router.push({
      pathname: '/competitor-activity' as any,
      params: { storeId, storeName, auditId, auditStartedAt },
    });
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: T.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={T.orange} size="large" />
      </View>
    );
  }

  const remainderTone = summary.isOver ? T.magenta : summary.remaining > 0 ? T.gold : T.lime;

  return (
    <View style={{ flex: 1, backgroundColor: T.bg }}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingTop: 56, paddingHorizontal: 24, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ color: T.dim, fontSize: 16 }}>‹</Text>
            <Text style={{ color: T.dim, fontSize: 12 }}>Back</Text>
          </TouchableOpacity>
        </View>

        <Text style={{ color: T.ink, fontSize: 24, fontWeight: '700', marginBottom: 4 }}>Share of shelf</Text>
        <Text style={{ color: T.dim, fontSize: 13, marginBottom: 20 }}>
          Count facings for our cigarettes and the competitors on the same shelf.
        </Text>

        {/* Shelf total */}
        <View style={{ marginBottom: 18 }}>
          <FieldLabel>Shelf total facings</FieldLabel>
          <TextInput
            value={shelfTotalText}
            onChangeText={setShelfTotalText}
            keyboardType="decimal-pad"
            placeholder="e.g. 10"
            placeholderTextColor={T.dimmer}
            style={{
              backgroundColor: T.card2,
              borderRadius: 12,
              paddingHorizontal: 14,
              paddingVertical: 13,
              color: T.ink,
              fontSize: 15,
            }}
          />
        </View>

        {/* Running shelf state */}
        {shelfTotal > 0 && (
          <View
            style={{
              backgroundColor: T.card,
              borderRadius: 14,
              padding: 14,
              marginBottom: 20,
              borderWidth: 1,
              borderColor: alpha(remainderTone, 0.35),
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <Text style={{ color: T.dim, fontSize: 12 }}>Captured</Text>
              <Text style={{ color: T.ink, fontSize: 12, fontWeight: '700' }}>
                {summary.captured} / {shelfTotal}
              </Text>
            </View>
            <ShareBar label="Ours" pct={summary.oursPct} tone={T.lime} />
            <ShareBar label="Competitor" pct={summary.competitorPct} tone={T.cyan} />
            {/* gold, not T.dimmer: alpha() only understands #rrggbb and would
                pass an rgba() string straight through, rendering the track at
                full opacity instead of a 15% tint. */}
            <ShareBar label="Other" pct={summary.otherPct} tone={T.gold} />
            <Text style={{ color: remainderTone, fontSize: 12, marginTop: 8, fontWeight: '600' }}>
              {summary.isOver
                ? `${summary.over} facings over the shelf total`
                : summary.remaining > 0
                  ? `${summary.remaining} facings unaccounted — recorded as "other"`
                  : 'Shelf fully itemised'}
            </Text>
          </View>
        )}

        {/* Side switch */}
        <View style={{ flexDirection: 'row', backgroundColor: T.card2, borderRadius: 12, padding: 4, marginBottom: 16 }}>
          {(['ours', 'competitor'] as Side[]).map((s) => {
            const on = side === s;
            return (
              <TouchableOpacity
                key={s}
                onPress={() => {
                  setSide(s);
                  resetComposer();
                }}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: 10,
                  alignItems: 'center',
                  backgroundColor: on ? (s === 'ours' ? T.lime : T.cyan) : 'transparent',
                }}
              >
                <Text style={{ color: on ? '#0b0b0f' : 'rgba(244,246,250,0.6)', fontSize: 13, fontWeight: '700' }}>
                  {s === 'ours' ? 'Our cigarettes' : 'Competitor'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Composer */}
        {side === 'ours' ? (
          <>
            <Dropdown label="Brand" items={ourBrands} selected={ourBrand} placeholder="Select brand" scrollRef={scrollRef}
              onSelect={(v) => { setOurBrand(v); setOurType(''); setOurArticle(''); }} />
            <Dropdown label="Type" items={ourTypes} selected={ourType} placeholder="Select type" disabled={!ourBrand} scrollRef={scrollRef}
              onSelect={(v) => { setOurType(v); setOurArticle(''); }} />
            <Dropdown label="Product" items={ourArticles} selected={ourArticle} placeholder="Select product" disabled={!ourBrand} scrollRef={scrollRef}
              onSelect={setOurArticle} />
          </>
        ) : (
          <>
            <Dropdown label="Competitor brand" items={compBrandList} selected={compBrand} placeholder="Select brand" scrollRef={scrollRef}
              onSelect={(v) => { setCompBrand(v); setCompDescription(''); }} />
            <Dropdown label="Competitor product" items={compDescriptionList} selected={compDescription} placeholder="Select product" disabled={!compBrand} scrollRef={scrollRef}
              onSelect={setCompDescription} />
            {compProducts.length === 0 && (
              <Text style={{ color: T.gold, fontSize: 12, marginBottom: 12 }}>
                No competitor catalogue available offline yet. Reconnect to load it.
              </Text>
            )}
          </>
        )}

        <View style={{ marginBottom: 14 }}>
          <FieldLabel hint={<Text style={{ fontSize: 11, color: T.dimmer, fontWeight: '600' }}>decimals ok</Text>}>
            Facings
          </FieldLabel>
          <TextInput
            value={facingsText}
            onChangeText={setFacingsText}
            keyboardType="decimal-pad"
            placeholder="e.g. 2.5"
            placeholderTextColor={T.dimmer}
            style={{
              backgroundColor: T.card2,
              borderRadius: 12,
              paddingHorizontal: 14,
              paddingVertical: 13,
              color: T.ink,
              fontSize: 15,
            }}
          />
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 22 }}>
          <SecondaryButton label="Scan" glyph="⌗" onPress={() => setScannerOpen(true)} style={{ flex: 1 }} />
          <GradientButton
            label="+ Add to shelf"
            onPress={handleAdd}
            tone={side === 'ours' ? T.lime : T.cyan}
            style={{ flex: 2 }}
          />
        </View>

        {/* Staged rows */}
        <Text style={{ color: T.ink, fontSize: 14, fontWeight: '700', marginBottom: 10 }}>
          Shelf ({rows.length})
        </Text>
        {rows.length === 0 ? (
          <Text style={{ color: T.dimmer, fontSize: 13, marginBottom: 20 }}>Nothing added yet.</Text>
        ) : (
          rows.map((r) => (
            <View
              key={r.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: T.card,
                borderRadius: 12,
                padding: 12,
                marginBottom: 8,
                gap: 10,
              }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: r.side === 'ours' ? T.lime : T.cyan,
                }}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: T.ink, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
                  {r.brand} · {r.description}
                </Text>
                <Text style={{ color: T.dim, fontSize: 11.5, marginTop: 2 }}>
                  {r.facings} facings · {rowPct(r, shelfTotal)}%
                  {r.scanned ? ' · scanned' : ''}
                </Text>
              </View>
              <TouchableOpacity onPress={() => handleRemove(r.id)} hitSlop={10}>
                <Text style={{ color: T.dim, fontSize: 16 }}>✕</Text>
              </TouchableOpacity>
            </View>
          ))
        )}

        <GradientButton
          label={submitting ? 'Saving…' : rows.length ? `Done · ${rows.length} → competitor` : 'Skip → competitor'}
          onPress={handleDone}
          disabled={submitting}
          loading={submitting}
          style={{ marginTop: 18 }}
        />
      </ScrollView>

      <BarcodeScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={handleScanned}
      />
    </View>
  );
}

function ShareBar({ label, pct, tone }: { label: string; pct: number; tone: string }) {
  return (
    <View style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
        <Text style={{ color: T.dim, fontSize: 11 }}>{label}</Text>
        <Text style={{ color: tone, fontSize: 11, fontWeight: '700' }}>{pct}%</Text>
      </View>
      <View style={{ height: 5, borderRadius: 3, backgroundColor: alpha(tone, 0.15), overflow: 'hidden' }}>
        <View style={{ width: `${Math.min(100, pct)}%`, height: '100%', backgroundColor: tone }} />
      </View>
    </View>
  );
}
