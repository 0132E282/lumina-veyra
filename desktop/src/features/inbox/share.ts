import { copyImage, copyText } from '@/features/inbox/clipboard';

type Content = { text: string } | { src: string; name?: string; download?: () => Promise<void> };

// Keep local URLs private. Only the file contents go to the native share sheet.
export async function shareContent(content: Content): Promise<string> {
  try {
    if ('text' in content) return await shareText(content.text);
    if (navigator.share) {
      const blob = await (await fetch(content.src)).blob();
      const name = content.name || 'anh.' + (blob.type.split('/')[1] || 'png');
      const files = [new File([blob], name, { type: blob.type })];
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files });
        return '';
      }
    }
    if (content.download) {
      await content.download();
      return 'Đã tải video để bạn gửi dưới dạng tệp.';
    }
    await copyImage(content.src);
    return 'Đã sao chép ảnh để bạn dán vào cuộc trò chuyện khác.';
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError'
      ? ''
      : 'Không chia sẻ được. Hãy kiểm tra quyền chia sẻ và sao chép.';
  }
}

async function shareText(text: string) {
  const data = { text: text };
  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
    await navigator.share(data);
    return '';
  }
  await copyText(data.text);
  return 'Đã sao chép nội dung để bạn dán vào cuộc trò chuyện khác.';
}
