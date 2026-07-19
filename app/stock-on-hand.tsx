import ProductCaptureScreen from '../components/rep/ProductCaptureScreen';

// Stock-on-hand capture. Same form as /store but writes to `stock_on_hand`,
// carries the shelf expiry date, and leaves the order number to /store (it is
// audit-level, set one step earlier).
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
        nextPathname: '/competitor-activity',
        nextLabel: 'competitor',
      }}
    />
  );
}
