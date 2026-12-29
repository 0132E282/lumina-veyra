// Mô hình gợi ý từ tiếp theo học cục bộ từ tin người dùng tự gửi: chỉ giữ số đếm từ và cặp từ, không giữ nguyên văn tin.
export type NextWordModel = {
  /** Từ trước -> từ sau -> số lần. */
  bi: Record<string, Record<string, number>>;
  /** Từ -> số lần. */
  uni: Record<string, number>;
  pairs: number;
  /** Số từ khác nhau trong `uni`. */
  words: number;
};

export const MAX_PAIRS = 20_000;
const MAX_MESSAGE = 600;
const MIN_COUNT = 2;
const WORD = /^[\p{L}\p{M}]{1,15}$/u;
const EDGE = /^[\s"'“”‘’()[\]{}<>,;:*_~-]+|[\s"'“”‘’()[\]{}<>,;:*_~-]+$/gu;
const SENTENCE_END = /[.!?…]$/u;

export function emptyModel(): NextWordModel {
  return { bi: {}, uni: {}, pairs: 0, words: 0 };
}

const norm = (text: string) => text.normalize('NFC').toLowerCase();

/** Tách các đoạn từ liên tiếp hợp lệ; token lạ (số, liên kết, @, khóa...) làm đứt chuỗi. */
function runs(text: string): { runs: string[][]; tokens: number } | null {
  const clean = norm(text).trim();
  if (!clean || clean.length > MAX_MESSAGE || clean.startsWith('/') || clean.includes('```')) return null;
  const tokens = clean.split(/\s+/);
  if (tokens.length < 2) return null;
  const out: string[][] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) out.push(run);
    run = [];
  };
  for (const raw of tokens) {
    const word = raw.replace(EDGE, '');
    if (WORD.test(word) && !/[@/]/.test(raw)) run.push(word);
    else flush();
    if (!WORD.test(word) || SENTENCE_END.test(raw.replace(/[\s"'”’)\]]+$/u, ''))) flush();
  }
  flush();
  return { runs: out, tokens: tokens.length };
}

/** Vượt giới hạn thì bỏ các cặp/từ ít dùng nhất (cùng số lần thì bỏ cái học trước) cho tới 90% giới hạn. */
function pairsByFrequency(model: NextWordModel) {
  const all: [string, string, number][] = [];
  for (const [prev, nexts] of Object.entries(model.bi))
    for (const [next, count] of Object.entries(nexts)) all.push([prev, next, count]);
  all.sort((a, b) => a[2] - b[2]);
  return all;
}

function prune(model: NextWordModel) {
  const target = Math.floor(MAX_PAIRS * 0.9);
  if (model.pairs > MAX_PAIRS) {
    const all = pairsByFrequency(model);
    for (const [prev, next] of all.slice(0, all.length - target)) {
      const nexts = model.bi[prev]!;
      delete nexts[next];
      if (!Object.keys(nexts).length) delete model.bi[prev];
    }
    model.pairs = target;
  }
  pruneWords(model, target);
}

function pruneWords(model: NextWordModel, target: number) {
  if (model.words > MAX_PAIRS) {
    const words = Object.entries(model.uni).sort((a, b) => a[1] - b[1]);
    for (const [word] of words.slice(0, words.length - target)) delete model.uni[word];
    model.words = target;
  }
}

export function learn(model: NextWordModel, text: string): boolean {
  const parsed = runs(text);
  if (!parsed) return false;
  let learned = false;
  for (const run of parsed.runs) {
    for (let i = 0; i < run.length; i++) {
      const word = run[i]!;
      if (!(word in model.uni)) model.words++;
      model.uni[word] = (model.uni[word] ?? 0) + 1;
      learned = true;
      if (i === 0) continue;
      const prev = run[i - 1]!;
      const nexts = (model.bi[prev] ??= {});
      if (!(word in nexts)) model.pairs++;
      nexts[word] = (nexts[word] ?? 0) + 1;
    }
  }
  if (learned) prune(model);
  return learned;
}

function best(entries: Iterable<[string, number]>, accept: (word: string) => boolean): string | null {
  let top: string | null = null;
  let max = MIN_COUNT - 1;
  for (const [word, count] of entries) {
    if (count > max && accept(word)) {
      top = word;
      max = count;
    }
  }
  return top;
}

/** Văn bản cần chèn tại con trỏ (từ kế tiếp hoặc phần còn lại của từ đang gõ), hoặc null. */
export function suggestNext(model: NextWordModel, textBeforeCaret: string): string | null {
  const text = norm(textBeforeCaret);
  if (!text.trim() || text.endsWith('\n')) return null;
  if (/\s$/u.test(text)) {
    return nextAfterWord(model, text);
  }
  const prefix = text.split(/\s+/).pop()!;
  if (prefix.length < 2 || !WORD.test(prefix)) return null;
  const word = best(Object.entries(model.uni), (w) => w.length > prefix.length && w.startsWith(prefix));
  return word ? word.slice(prefix.length) : null;
}

function nextAfterWord(model: NextWordModel, text: string) {
  const last = text.trimEnd().split(/\s+/).pop()!;
  if (!WORD.test(last)) return null;
  const nexts = model.bi[last];
  return nexts ? best(Object.entries(nexts), () => true) : null;
}
