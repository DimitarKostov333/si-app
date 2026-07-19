import ProductCaptureScreen from '../components/rep/ProductCaptureScreen';

// Order capture. Writes to `orders`, which carries the order number per row
// (and also stamps it on the audit). No expiry field — `orders` has no such
// column; shelf expiry belongs to /stock-on-hand, the next step in the wizard.
export default function StoreScreen() {
  return (
    <ProductCaptureScreen
      config={{
        table: 'orders',
        route: '/store',
        listLabel: 'Order entries',
        showOrderNumber: true,
        showExpiry: false,
        showShareOfShelf: false,
        nextPathname: '/stock-on-hand',
        nextLabel: 'stock',
      }}
    />
  );
}
