import ProductCaptureScreen from '../components/rep/ProductCaptureScreen';
import { isGeneralStock } from '../lib/product-filters';

// Stock-on-hand capture. Same form as /store but writes to `stock_on_hand`,
// carries the shelf expiry date, and leaves the order number to /store (it is
// audit-level, set one step earlier).
//
// Cigarettes are deliberately excluded — they have their own step at
// /cigarettes, writing to this same table. Each SKU therefore has exactly one
// screen it can be staged on, so the same carton can't be counted twice.
export default function StockOnHandScreen() {
  return (
    <ProductCaptureScreen
      config={{
        table: 'stock_on_hand',
        route: '/stock-on-hand',
        listLabel: 'Stock entries',
        showOrderNumber: false,
        showExpiry: true,
        showShareOfShelf: true,
        productFilter: isGeneralStock,
        filterLabel: 'non-cigarette products',
        nextPathname: '/cigarettes',
        nextLabel: 'cigarettes',
      }}
    />
  );
}
