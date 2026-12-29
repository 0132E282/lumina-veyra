// Câu hỏi nào cần Google Workspace (chỉ đọc). Hàm thuần để test được.
import { needsData } from './ai-read.ts';

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

// “sheet”, “slide”, “docs” đứng một mình thường là xin tạo tệp, nên phải kèm “Google” hoặc “của tôi”.
const TOPICS = new RegExp(
  '\\b(' +
    [
      'gmail',
      'e-?mail',
      'mail',
      'hop thu',
      'thu dien tu',
      'drive',
      'google (docs?|sheets?|slides?|calendar|tasks?|contacts?|workspace|chat)',
      '(tao|them|dat|sua|xoa|doi|huy) (lich|su kien)',
      '(docs?|sheets?|slides?|tasks?) (cua (toi|minh|em|anh|chi))',
      'calendar',
      'google (forms?|meet|photos|anh)',
      '(phong|cuoc hop|link|ban ghi) meet',
      '(bieu mau|form) (cua (toi|minh|em|anh|chi)|khao sat)',
      'phan hoi (cua )?(form|bieu mau)',
      'youtube (cua (toi|minh|em|anh|chi)|da (dang ky|thich))',
      '(kenh|playlist|video) (youtube )?(cua (toi|minh)|(toi|minh) (da )?(dang ky|thich)|da (dang ky|thich))',
      '(?<!du )lich (hop|hen|lam viec|cong tac|cua (toi|minh|em|anh|chi)|hom nay|ngay mai|tuan (nay|sau|toi)|thang (nay|sau|toi)|gi)',
      'co lich (gi|nao)',
      'cuoc hop (nao|hom nay|ngay mai|tuan nay)',
      'danh ba',
      'contacts',
    ].join('|') +
    ')\\b',
);
// Nhắc tới tin nhắn hay kênh chat thì để luồng đọc tin trong app xử lý.
const CHAT = /\b(tin nhan|nhan tin|zalo|messenger|discord|telegram|linkedin|hoi thoai|doan chat|nhom chat)\b/;

type EarlierTurn = { question: string; reference?: string; model?: string };

const aboutGoogle = (text: string) => TOPICS.test(fold(text));

/** Lượt trước chỉ tính khi không đọc dữ liệu trong app và không phải giao việc. */
const countsAsEarlier = (turn: EarlierTurn) => !turn.reference && turn.model !== 'Công việc';

/** Câu này, hoặc câu trước trong đoạn chat, rõ ràng hỏi về dữ liệu Google. */
export function asksGoogle(question: string, turns: EarlierTurn[] = []): boolean {
  // “Tin nhắn trong Google Chat” là dữ liệu Google, không phải tin trong app.
  if (/\bgoogle chat\b/.test(fold(question))) return true;
  if (CHAT.test(fold(question))) return false;
  if (aboutGoogle(question)) return true;
  // Câu nối tiếp lượt đọc tin trong app, hoặc câu cần dữ liệu app, thì không kéo sang Google.
  if (needsData(question) || /^(Đọc|Xem danh sách) /.test(turns.at(-1)?.reference ?? '')) return false;
  return turns.filter(countsAsEarlier).some((turn) => aboutGoogle(turn.question));
}

/** Quyền của một tài khoản Google: CLI quyết định; thiếu phạm vi ghi thì phải đăng nhập lại. */
export function googleAccess(account: { fullAccess?: boolean; scopes: string[] }) {
  if (!account.fullAccess) return 'read';
  return account.scopes.includes('https://www.googleapis.com/auth/gmail.modify') ? 'full' : 'reconnect';
}
