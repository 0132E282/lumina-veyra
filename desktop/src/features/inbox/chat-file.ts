// File checks shared by every place that can send a file (picker, drag and drop, mini chat windows).
export const MAX_FILE_BYTES = 1_048_576;
export const FILE_TYPES_HINT = 'PNG, JPG, GIF, PDF, TXT tối đa 1 MB hoặc MP4 tối đa 5 MB.';
export const CHAT_ACCEPT = '.png,.jpg,.jpeg,.gif,.pdf,.txt,.mp4';
export function validChatFile(file: File) {
  const limit = /\.mp4$/i.test(file.name)
    ? 5 * MAX_FILE_BYTES
    : /\.(png|gif|jpe?g|m4a|pdf|txt)$/i.test(file.name)
      ? MAX_FILE_BYTES
      : 0;
  return file.size > 0 && file.size <= limit;
}

/** Validates the file and reads image dimensions; throws a user-facing message. */
export async function inspectFile(file: File): Promise<{ width?: number; height?: number }> {
  if (!validChatFile(file)) throw new Error(`Chọn ${FILE_TYPES_HINT}`);
  if (/\.(mp4|m4a)$/i.test(file.name) && (file.size < 12 || (await file.slice(4, 8).text()) !== 'ftyp'))
    throw new Error('Tệp MP4 không hợp lệ.');
  if (!/\.(png|gif|jpe?g)$/i.test(file.name)) return {};
  try {
    const image = await createImageBitmap(file);
    const size = { width: image.width, height: image.height };
    image.close();
    return size;
  } catch {
    throw new Error('Không thể đọc tệp hoặc ảnh đã chọn.');
  }
}

export const MAX_FILES_PER_BATCH = 10;
export const FILE_DROP_HINT = 'Thả nhiều tệp hoặc cả thư mục (tối đa 10 tệp hợp lệ mỗi lần).';

/** Splits files from a pick, drop (folders included) or paste into those that can be sent now and how many were left out. */
export function planFiles(files: File[]) {
  const ok = files.filter(validChatFile);
  const sendable = ok.slice(0, MAX_FILES_PER_BATCH);
  return { sendable, skipped: files.length - sendable.length };
}

const PHOTO = /\.(png|jpe?g)$/i;
/** Gom ảnh PNG/JPG chọn cùng lúc thành cụm tối đa 10 để gửi một lần; tệp khác đi riêng từng cái. */
export function batchPhotos(files: File[]): [File, ...File[]][] {
  const photos = files.filter((file) => PHOTO.test(file.name));
  const batches: [File, ...File[]][] = [];
  for (let at = 0; at < photos.length; at += 10) batches.push(photos.slice(at, at + 10) as [File, ...File[]]);
  return [...batches, ...files.filter((file) => !PHOTO.test(file.name)).map((file): [File] => [file])];
}

export const skippedNote = (skipped: number) =>
  skipped > 0 ? `Bỏ qua ${skipped} tệp. ${FILE_TYPES_HINT} Tối đa ${MAX_FILES_PER_BATCH} tệp mỗi lần.` : '';
