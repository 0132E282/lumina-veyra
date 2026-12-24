import type NSpell from 'nspell';
import { useEffect, useState } from 'react';

export type Typo = { word: string; start: number; suggestion?: string };

// Vietnamese-only letters: English words and names without them are never flagged.
const WORD = /[\p{L}]+/gu;
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;

let speller: Promise<NSpell> | undefined;

/** Loads the Vietnamese Hunspell dictionary (dictionary-vi) once, on first use. */
function load() {
  speller ??= Promise.all([
    import('nspell'),
    import('../../../node_modules/dictionary-vi/index.aff?raw'),
    import('../../../node_modules/dictionary-vi/index.dic?raw'),
  ]).then(([{ default: nspell }, aff, dic]) => nspell(aff.default, dic.default));
  return speller;
}

export function findTypos(spell: NSpell, text: string, limit = 8): Typo[] {
  const typos: Typo[] = [];
  // Skip links, @mentions and /commands: they are not prose.
  const prose = text.replace(/(?:https?:\/\/|www\.)\S+|[@/]\S+/g, (match) => ' '.repeat(match.length));
  for (const match of prose.matchAll(WORD)) {
    const word = match[0].normalize('NFC');
    if (!VIETNAMESE.test(word) || spell.correct(word) || spell.correct(word.toLowerCase())) continue;
    typos.push({ word, start: match.index, suggestion: spell.suggest(word)[0] });
    if (typos.length >= limit) break;
  }
  return typos;
}

/** Suspected Vietnamese typos in `text`; empty while the dictionary loads. Local only, nothing is sent out. */
export function useVietnameseTypos(text: string, enabled = true) {
  const [spell, setSpell] = useState<NSpell>();
  useEffect(() => {
    if (enabled && !spell) void load().then(setSpell, () => undefined);
  }, [enabled, spell]);
  const [typos, setTypos] = useState<Typo[]>([]);
  useEffect(() => {
    if (!spell || !enabled) {
      setTypos([]);
      return;
    }
    const timer = setTimeout(() => setTypos(findTypos(spell, text, 200)), 250);
    return () => clearTimeout(timer);
  }, [spell, text, enabled]);
  return typos;
}
