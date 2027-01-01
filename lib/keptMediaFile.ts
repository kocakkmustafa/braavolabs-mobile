/** A kept file on this phone: only in the cache, only while it is on a screen. */
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";

const folder = () => new Directory(Paths.cache, "kept-media");

/** A force quit can leave files behind: removed when the app starts. */
export function cleanKeptMedia(): void {
  try {
    const directory = folder();
    if (directory.exists) directory.delete();
  } catch { /* Cache unavailable; tried again at the next start. */ }
}

/** Writes the file under a name of this phone's own, never one from the server. */
export function writeKeptMedia(bytes: Uint8Array, ending: string): { uri: string; remove: () => void } {
  const directory = folder();
  directory.create({ idempotent: true });
  const file = new File(directory, `${randomUUID()}.${ending}`);
  const remove = () => { try { file.delete(); } catch { /* cleanKeptMedia takes it. */ } };
  try {
    file.create();
    file.write(bytes);
  } catch (error) {
    remove();
    throw error;
  }
  return { uri: file.uri, remove };
}
