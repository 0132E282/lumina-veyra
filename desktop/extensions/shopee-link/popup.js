// Chạy khi người dùng bấm: đọc đúng tên hiển thị trên tab Shopee đang mở rồi gửi về Lumina trên máy.
const status = document.getElementById('status');

async function send() {
  const code = /^(\d{1,5})-([0-9a-f]{32})$/.exec(document.getElementById('code').value.trim());
  if (!code) return 'Mã không đúng. Hãy chép lại từ Lumina.';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || new URL(tab.url).origin !== 'https://shopee.vn') return 'Hãy mở tab shopee.vn rồi bấm lại.';
  const [found] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => document.querySelector('.navbar__username')?.textContent?.trim() ?? '',
  });
  const name = found?.result;
  if (!name) return 'Không thấy tên tài khoản. Hãy kiểm tra bạn đã đăng nhập.';
  const reply = await fetch(`http://127.0.0.1:${code[1]}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ token: code[2], name }),
  });
  return reply.ok ? `Đã gửi: ${name}` : 'Lumina từ chối. Hãy tạo mã mới.';
}

document.getElementById('send').addEventListener('click', () => {
  status.textContent = 'Đang gửi…';
  send().then(
    (text) => (status.textContent = text),
    () => (status.textContent = 'Không gửi được. Hãy tạo mã mới trong Lumina.'),
  );
});
