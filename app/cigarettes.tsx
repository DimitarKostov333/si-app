import ShelfShareScreen from '../components/rep/ShelfShareScreen';

// Cigarette share of shelf.
//
// Not a copy of the stock screens: a shelf is measured in facings, split
// between our SKUs, competitor SKUs and an "other" remainder that together
// account for 100% of the shelf. That needs two catalogues, two scanners and a
// running total, none of which ProductCaptureScreen models — so it is its own
// component rather than more config on that one.
//
// Writes to `shelf_facings`. Cigarette stock counts (quantity, expiry) are a
// separate question; /stock-on-hand still excludes cigarettes, so if those
// counts are wanted they need their own step.
export default function CigarettesScreen() {
  return <ShelfShareScreen />;
}
