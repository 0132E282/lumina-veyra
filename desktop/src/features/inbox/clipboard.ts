// Clipboard helpers shared by every channel. Images are re-encoded as PNG because that is the only image
// type the async clipboard API accepts everywhere.
export const copyText = (text: string) => navigator.clipboard.writeText(text);

export async function copyImage(dataUrl: string): Promise<void> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Không mã hóa được ảnh.');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

/** Saves an image shown in a chat (a data: URL) to the user's disk through a normal browser download. */
export async function saveImage(dataUrl: string): Promise<void> {
  const blob = await (await fetch(dataUrl)).blob();
  const ext =
    ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[
      blob.type
    ] ?? 'png';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `anh-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.${ext}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function messageCopy(
  message: { text: string; image?: string; unsupported?: boolean },
  attachment?: { kind: string; preview?: string } | null,
) {
  const image = message.image || (attachment?.kind === 'image' ? attachment.preview : null);
  if (image) return { label: 'Sao chép ảnh', run: () => copyImage(image) };
  if (attachment || message.unsupported || !message.text.trim()) return null;
  return { label: 'Sao chép tin nhắn', run: () => copyText(message.text) };
}
