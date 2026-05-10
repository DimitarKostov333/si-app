// Tagged console.log so I can pull a coherent picture of offline-capture
// and sync flow from `adb logcat -s ReactNativeJS:* | grep "\\[SI\\]"`.
//
// Cheap, additive, no perf cost worth worrying about. Designed to be left
// in builds during the offline-flow stabilisation period; remove or gate
// behind __DEV__ once the flow is stable.
export function log(event: string, data?: Record<string, unknown>): void {
  if (data === undefined) {
    console.log(`[SI] ${event}`);
  } else {
    try {
      console.log(`[SI] ${event} ${JSON.stringify(data)}`);
    } catch {
      console.log(`[SI] ${event} <unserializable>`);
    }
  }
}
