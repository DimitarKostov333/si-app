import { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, ActivityIndicator, Linking } from 'react-native';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import { T, alpha } from '../../lib/tokens';

type Props = {
  visible: boolean;
  onClose: () => void;
  onScanned: (code: string) => void;
};

export default function BarcodeScannerModal({ visible, onClose, onScanned }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const lockRef = useRef(false);
  const autoRequestedRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setScanned(false);
      lockRef.current = false;
      autoRequestedRef.current = false;
    }
  }, [visible]);

  useEffect(() => {
    if (
      visible &&
      permission &&
      !permission.granted &&
      permission.canAskAgain &&
      !autoRequestedRef.current
    ) {
      autoRequestedRef.current = true;
      requestPermission();
    }
  }, [visible, permission, requestPermission]);

  const handleScanned = (result: BarcodeScanningResult) => {
    if (lockRef.current) return;
    lockRef.current = true;
    setScanned(true);
    onScanned(result.data);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: T.bg }}>
        {permission?.granted ? (
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{
              barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'],
            }}
            onBarcodeScanned={scanned ? undefined : handleScanned}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 18 }}>
            <Text style={{ color: T.ink, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
              Camera permission needed
            </Text>
            <Text style={{ color: T.dim, fontSize: 13, textAlign: 'center', lineHeight: 20 }}>
              {permission && !permission.canAskAgain
                ? 'Camera access was previously blocked. Open device settings to allow camera access for this app, then return here.'
                : 'Allow camera access to scan product barcodes. You can change this later in your device settings.'}
            </Text>
            {permission && !permission.granted && permission.canAskAgain ? (
              <TouchableOpacity
                onPress={requestPermission}
                style={{
                  paddingVertical: 14,
                  paddingHorizontal: 22,
                  borderRadius: 14,
                  backgroundColor: T.orange,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>Grant access</Text>
              </TouchableOpacity>
            ) : permission && !permission.granted ? (
              <TouchableOpacity
                onPress={() => Linking.openSettings()}
                style={{
                  paddingVertical: 14,
                  paddingHorizontal: 22,
                  borderRadius: 14,
                  backgroundColor: T.orange,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>Open settings</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {/* Reticle overlay */}
        {permission?.granted && (
          <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
            <View
              style={{
                width: 260,
                height: 160,
                borderWidth: 2,
                borderColor: T.orange,
                borderRadius: 18,
                backgroundColor: 'transparent',
              }}
            />
            <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600', marginTop: 16, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 }}>
              Point at a barcode
            </Text>
          </View>
        )}

        {/* Top bar */}
        <View
          style={{
            position: 'absolute',
            top: 56,
            left: 16,
            right: 16,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <TouchableOpacity
            onPress={onClose}
            hitSlop={12}
            style={{
              backgroundColor: alpha(T.bg, 0.7),
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
            }}
          >
            <Text style={{ color: T.ink, fontSize: 13, fontWeight: '600' }}>‹ Close</Text>
          </TouchableOpacity>
          {scanned && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: alpha(T.lime, 0.85),
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
              }}
            >
              <ActivityIndicator color={T.bg} size="small" />
              <Text style={{ color: T.bg, fontSize: 12, fontWeight: '700' }}>Looking up…</Text>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
