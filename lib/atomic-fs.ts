import * as FileSystem from 'expo-file-system/legacy';

// Atomic-ish write for JSON state files.
//
// Why: writeAsStringAsync is not crash-safe. If the process dies mid-write
// the file is left half-written; the next readAsStringAsync returns garbage
// and JSON.parse throws. Every persistence module here silently catches
// that and returns an empty default, which means a single crash during a
// queue write can wipe the entire offline queue.
//
// The fix: write the new bytes to <path>.tmp first (so a crash during the
// write at most corrupts the tmp file, leaving the live file intact), then
// rename tmp → path. On Android documentDirectory the rename maps to
// rename(2), which is atomic within the same filesystem and overwrites
// the destination. If moveAsync fails because the platform refuses to
// overwrite, fall back to delete-then-move; on a crash in that window the
// reader recovers via readStringWithRecovery.
export async function atomicWriteString(path: string, content: string): Promise<void> {
  const tmp = path + '.tmp';
  await FileSystem.writeAsStringAsync(tmp, content);
  try {
    await FileSystem.moveAsync({ from: tmp, to: path });
  } catch {
    await FileSystem.deleteAsync(path, { idempotent: true });
    await FileSystem.moveAsync({ from: tmp, to: path });
  }
}

// Reads the main file; if the main file is missing (crash between delete
// and move) and a tmp file exists, promotes the tmp and returns it. If both
// are missing, returns null. Callers JSON.parse the result themselves so a
// corrupt-main / valid-tmp scenario is handled by the caller's parse path.
export async function readStringWithRecovery(path: string): Promise<string | null> {
  const tmp = path + '.tmp';
  try {
    const info = await FileSystem.getInfoAsync(path);
    if (info.exists) {
      return await FileSystem.readAsStringAsync(path);
    }
  } catch {
    // fall through to tmp recovery
  }
  try {
    const info = await FileSystem.getInfoAsync(tmp);
    if (info.exists) {
      const raw = await FileSystem.readAsStringAsync(tmp);
      // Promote tmp to the live path so subsequent reads find it.
      await FileSystem.moveAsync({ from: tmp, to: path }).catch(() => {});
      return raw;
    }
  } catch {
    // give up
  }
  return null;
}
