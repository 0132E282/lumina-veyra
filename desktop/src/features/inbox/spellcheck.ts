import type NSpell from 'nspell';
import { useEffect, useState, useSyncExternalStore } from 'react';

export type Typo = { word: string; start: number; suggestion?: string };

/** Typo that Tab applies: the one containing the cursor or ending right before it (at most one character back). */
export function pickTypoForTab(typos: Typo[], cursor: number) {
  let before: Typo | null = null;
  for (const typo of typos) {
    if (!typo.suggestion) continue;
    const end = typo.start + typo.word.length;
    if (typo.start <= cursor && cursor <= end) return typo;
    if (end < cursor && cursor - end <= 1 && (!before || typo.start > before.start)) before = typo;
  }
  return before;
}

// Vietnamese-only letters: English words and names without them are never flagged.
const WORD = /[\p{L}]+/gu;
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;

let speller: Promise<NSpell> | null = null;

/** Loads the Vietnamese Hunspell dictionary (dictionary-vi) once, on first use. */
function load() {
  speller ??= Promise.all([
    import('nspell'),
    import('../../../node_modules/dictionary-vi/index.aff?raw'),
    import('../../../node_modules/dictionary-vi/index.dic?raw'),
  ]).then(([{ default: nspell }, aff, dic]) => nspell(aff.default, dic.default));
  return speller;
}

// Chat shorthand that is not in the dictionary but is common in Vietnamese messages.
const CHAT_WORDS = new Set([
  'đc',
  'dc',
  'ko',
  'k',
  'hk',
  'hok',
  'đt',
  'vs',
  'ok',
  'oke',
  'okie',
  'ạ',
  'nhé',
  'nhá',
  'nha',
  'thks',
  'ntn',
  'mk',
  'bn',
  'ng',
  'trc',
  'sdt',
  'cx',
  'cg',
  'ae',
  'ad',
  'ib',
  'cmt',
  'bt',
  'bth',
  'kh',
  'dt',
  'ny',
  'đg',
  'đn',
]);

const SUGGESTION_LIMIT = 8; // The UI shows this many suggestions.
const CACHE_LIMIT = 500;
const SCAN_LIMIT = 2000; // Only the tail of long drafts is checked.

type SpellCache = { correct: Map<string, boolean>; suggestion: Map<string, string[]> };
const caches = new WeakMap<NSpell, SpellCache>();

function cacheFor(spell: NSpell) {
  let cache = caches.get(spell);
  if (!cache) caches.set(spell, (cache = { correct: new Map(), suggestion: new Map() }));
  return cache;
}

function remember<V>(map: Map<string, V>, key: string, value: V) {
  if (map.size >= CACHE_LIMIT) map.delete(map.keys().next().value as string);
  map.set(key, value);
}

function isSpellcheckCandidate(word: string, start: number, end: number, prose: string, personal: ReadonlySet<string>) {
  if (word.length < 2 || end >= prose.length) return false; // One letter, or still being typed at the end.
  if (!VIETNAMESE.test(word) || CHAT_WORDS.has(word.toLowerCase())) return false; // Not Vietnamese, or shorthand.
  if (word === word.toUpperCase()) return false; // Acronyms and names.
  if (personal.has(word.toLowerCase())) return false; // Added to the user's dictionary.
  if (/\d/.test(prose[start - 1] ?? '') || /\d/.test(prose[end] ?? '')) return false; // Part of a token with digits.
  return true;
}

/** Typos without suggestions: those are computed lazily by `suggestFor`. */
export function findTypos(
  spell: NSpell,
  text: string,
  limit = 200,
  personal: ReadonlySet<string> = personalWords(),
): Typo[] {
  const typos: Typo[] = [];
  const cache = cacheFor(spell);
  let offset = 0;
  if (text.length > SCAN_LIMIT) {
    offset = text.length - SCAN_LIMIT;
    while (offset < text.length && !/\s/.test(text[offset]!)) offset += 1; // Do not start inside a word.
    text = text.slice(offset);
  }
  // Skip links, @mentions and /commands: they are not prose.
  const prose = text.replace(/(?:https?:\/\/|www\.)\S+|[@/]\S+/g, (match) => ' '.repeat(match.length));
  for (const match of prose.matchAll(WORD)) {
    const word = match[0].normalize('NFC');
    const end = match.index + match[0].length;
    if (!isSpellcheckCandidate(word, match.index, end, prose, personal)) continue;
    let correct = cache.correct.get(word);
    if (correct == null) {
      correct = spell.correct(word) || spell.correct(word.toLowerCase());
      remember(cache.correct, word, correct);
    }
    if (correct) continue;
    typos.push({ word, start: match.index + offset });
    if (typos.length >= limit) break;
  }
  return typos;
}

/** "yêuuuuuu" -> "yêu": three or more equal letters in a row collapse to one. */
export function collapseRepeats(word: string): string {
  return word.replace(/(\p{L})\1{2,}/gu, '$1');
}

function matchCase(word: string, suggestion: string) {
  const first = word[0];
  const upper = first != null && first !== first.toLowerCase();
  return upper && suggestion ? suggestion[0]!.toUpperCase() + suggestion.slice(1) : suggestion;
}

/** Up to `limit` suggestions for a misspelled word, cached; `suggest` is expensive. */
export function suggestionsFor(spell: NSpell, word: string, limit = 5): string[] {
  const { suggestion } = cacheFor(spell);
  let list = suggestion.get(word);
  if (!list) {
    list = [];
    const collapsed = collapseRepeats(word);
    // Stretched words ("yêuuuu"): the collapsed form leads when it is spelled correctly.
    if (collapsed !== word && (spell.correct(collapsed) || spell.correct(collapsed.toLowerCase())))
      list.push(collapsed);
    for (const item of spell.suggest(word)) {
      const value = matchCase(word, item);
      if (value !== word && !list.includes(value)) list.push(value);
      if (list.length >= SUGGESTION_LIMIT) break;
    }
    remember(suggestion, word, list);
  }
  return list.slice(0, limit);
}

/** Best suggestion for a misspelled word. */
export function suggestFor(spell: NSpell, word: string) {
  return suggestionsFor(spell, word, 1)[0] ?? null;
}

const PERSONAL_KEY = 'lumina.spell.words.v1';
const PERSONAL_LIMIT = 500;
let personal: Set<string> | null = null;
let personalVersion = 0;
const personalListeners = new Set<() => void>();

/** Words the user added to the dictionary (lower case), stored only on this device. */
export function personalWords(): ReadonlySet<string> {
  if (!personal) {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(PERSONAL_KEY) ?? '[]');
      personal = new Set(Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []);
    } catch {
      personal = new Set();
    }
  }
  return personal;
}

export function addPersonalWord(word: string) {
  const next = new Set(personalWords());
  next.delete(word.toLowerCase());
  next.add(word.toLowerCase());
  while (next.size > PERSONAL_LIMIT) next.delete(next.values().next().value as string);
  personal = next;
  personalVersion += 1;
  try {
    localStorage.setItem(PERSONAL_KEY, JSON.stringify([...next]));
  } catch {
    // Storage unavailable: the word stays ignored for this session only.
  }
  personalListeners.forEach((listener) => listener());
}

function subscribePersonal(listener: () => void) {
  personalListeners.add(listener);
  return () => personalListeners.delete(listener);
}

/** The loaded Vietnamese speller (shared, not reloaded); unavailable while loading or disabled. */
export function useSpeller(enabled = true) {
  const [spell, setSpell] = useState<NSpell>();
  useEffect(() => {
    if (enabled && !spell) void load().then(setSpell, () => {});
  }, [enabled, spell]);
  return spell;
}

/** Suspected Vietnamese typos in `text`; empty while the dictionary loads. Local only, nothing is sent out. */
export function useVietnameseTypos(text: string, enabled = true) {
  const spell = useSpeller(enabled);
  const version = useSyncExternalStore(subscribePersonal, () => personalVersion);
  const [typos, setTypos] = useState<Typo[]>([]);
  useEffect(() => {
    if (!spell || !enabled) {
      setTypos([]);
      return;
    }
    const timer = setTimeout(() => {
      const found = findTypos(spell, text, 200);
      setTypos(
        found.map((typo, index) => {
          if (index >= SUGGESTION_LIMIT) return typo;
          const suggestion = suggestFor(spell, typo.word);
          return suggestion ? { ...typo, suggestion } : typo;
        }),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [spell, text, enabled, version]);
  return typos;
}
