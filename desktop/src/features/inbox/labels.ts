// Conversation labels kept on this device only (nothing is synced to the channel provider).
import { createStore } from '../../store/createStore.ts';

export type InboxLabel = {
  id: string;
  name: string;
  color: string;
  pinnedIn?: string[];
  prompts?: Record<string, string>;
};
type State = { labels: InboxLabel[]; assigned: Record<string, string[]> };
export const isLabelColor = (color: string) => /^#[0-9a-f]{6}$/i.test(color);
export const LABEL_COLORS = ['#0068ff', '#12b76a', '#f79009', '#f04438', '#7a5af8', '#06aed4', '#ee46bc', '#667085'];
const KEY = 'lumina-inbox-labels';
const MAX_LABELS = 30;
export const labelPromptLimit = 400;

export function labelPrompt(label: InboxLabel, account: string) {
  const value = label.prompts?.[account];
  return typeof value === 'string' ? value.trim().slice(0, labelPromptLimit) : '';
}

export function saveLabelPrompt(id: string, account: string, text: string) {
  const labels = labelStore.get().labels.map((label) => {
    if (label.id !== id) return label;
    const prompts = { ...label.prompts };
    if (text.trim()) prompts[account] = text.trim().slice(0, labelPromptLimit);
    else delete prompts[account];
    return { ...label, prompts };
  });
  commit({ ...labelStore.get(), labels });
}

const fixedLabels: InboxLabel[] = [
  { id: 'family', name: 'Gia đình', color: '#ef19be' },
  { id: 'work', name: 'Công việc', color: '#fb6900' },
  { id: 'customer', name: 'Khách hàng', color: '#dc1818' },
  { id: 'friends', name: 'Bạn bè', color: '#ffbf00' },
  { id: 'later', name: 'Trả lời sau', color: '#46c483' },
  { id: 'colleague', name: 'Đồng nghiệp', color: '#0068ff' },
];
// Match retired presets by ID and name so custom labels with similar names survive.
const retiredFamily = new Map([
  ['parents', 'Cha mẹ'],
  ['older-siblings', 'Anh chị'],
  ['younger-brother', 'Em trai'],
  ['younger-sister', 'Em gái'],
  ['grandparents', 'Ông bà'],
]);

export function moveLabel(source: string, target: string) {
  const labels = [...labelStore.get().labels];
  const from = labels.findIndex((label) => label.id === source);
  const to = labels.findIndex((label) => label.id === target);
  if (from < 0 || to < 0 || from === to) return;
  const [item] = labels.splice(from, 1);
  labels.splice(to, 0, item!);
  commit({ ...labelStore.get(), labels });
}

const nameKey = (name: string) => name.trim().normalize('NFC').toLowerCase();
const fixedNames = new Set(fixedLabels.map((label) => nameKey(label.name)));
export const isFixedLabel = (label: InboxLabel) => fixedNames.has(nameKey(label.name));

// Keep the existing ID for assignments, pins and prompts. A renamed legacy
// label keeps its own ID even when a default with that ID must be restored.
function restoreLabels(saved: InboxLabel[]) {
  const byName = new Map<string, InboxLabel>();
  const ids = new Set<string>();
  for (const label of saved) {
    byName.set(nameKey(label.name), label);
    ids.add(label.id);
  }
  const fixed = fixedLabels.map((label) => {
    const existing = byName.get(nameKey(label.name));
    if (existing) return { ...existing, name: label.name };
    let id = label.id;
    while (ids.has(id)) id = 'default:' + id;
    return { ...label, id };
  });
  return [...fixed, ...saved.filter((label) => !isFixedLabel(label))];
}

function load(): State {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const saved: InboxLabel[] = Array.isArray(raw?.labels)
      ? raw.labels.filter(
          (label: InboxLabel) =>
            typeof label?.id === 'string' && typeof label?.name === 'string' && typeof label?.color === 'string',
        )
      : [];
    // Only older stores need missing presets restored. New lists may be intentionally empty.
    let labels = raw?.version === 2 ? saved : restoreLabels(saved);
    if (raw?.ordered && raw.version !== 2) {
      const rank = new Map(saved.map((label, index) => [label.id, index]));
      labels.sort((left, right) => (rank.get(left.id) ?? Infinity) - (rank.get(right.id) ?? Infinity));
    }
    return restoreAssignments(labels, raw?.assigned);
  } catch {
    return { labels: restoreLabels([]), assigned: {} };
  }
}
function restoreAssignments(labels: InboxLabel[], stored: unknown): State {
  const current: InboxLabel[] = [];
  const ids = new Set<string>();
  const retired = new Set<string>();
  for (const label of labels) {
    if (retiredFamily.get(label.id.replace(/^(default:)+/, '')) === label.name) {
      retired.add(label.id);
      continue;
    }
    if (!Array.isArray(label.pinnedIn)) delete label.pinnedIn;
    current.push(label);
    ids.add(label.id);
  }
  const family = current.find((label) => label.name === 'Gia đình');
  const assigned: Record<string, string[]> = {};
  if (stored && typeof stored === 'object') {
    for (const [thread, list] of Object.entries(stored)) {
      const kept = validAssignment(list, ids, retired, family?.id ?? null);
      if (kept.length) assigned[thread] = kept;
    }
  }
  return { labels: current, assigned };
}

function validAssignment(list: unknown, current: Set<string>, retired: Set<string>, family: string | null) {
  const kept = new Set<string>();
  if (Array.isArray(list)) {
    for (const id of list) {
      if (current.has(id)) kept.add(id);
      else if (family && retired.has(id)) kept.add(family);
    }
  }
  return [...kept];
}

function saveLabels(value: State) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...value, version: 2 }));
  } catch {
    /* Storage is optional. */
  }
}
const labelStore = createStore<State>('labels', load(), { persist: saveLabels });
const commit = (next: State) => labelStore.set(next);
export const useLabels = () => labelStore.use();

const clean = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 30);
export function createLabel(name: string, color: string): string | null {
  const text = clean(name);
  const { labels } = labelStore.get();
  if (!text || labels.length >= MAX_LABELS || labels.some((label) => nameKey(label.name) === nameKey(text)))
    return null;
  const id = crypto.randomUUID();
  const nameLabel = fixedLabels.find((label) => nameKey(label.name) === nameKey(text))?.name ?? text;
  const added = { id, name: nameLabel, color: isLabelColor(color) ? color.toLowerCase() : LABEL_COLORS[0]! };
  commit({ ...labelStore.get(), labels: [...labels, added] });
  return id;
}
export function updateLabel(id: string, patch: Partial<Pick<InboxLabel, 'name' | 'color'>>) {
  const name = patch.name == null ? null : clean(patch.name);
  if (
    name != null &&
    (!name ||
      labelStore
        .get()
        .labels.some((label) => (label.id === id ? isFixedLabel(label) : nameKey(label.name) === nameKey(name))))
  )
    return;
  commit({
    ...labelStore.get(),
    labels: labelStore.get().labels.map((label) =>
      label.id === id
        ? {
            ...label,
            ...(name ? { name } : {}),
            ...(patch.color && isLabelColor(patch.color) ? { color: patch.color.toLowerCase() } : {}),
          }
        : label,
    ),
  });
}
export function deleteLabel(id: string) {
  const assigned: Record<string, string[]> = {};
  for (const [thread, list] of Object.entries(labelStore.get().assigned)) {
    const kept = list.filter((item) => item !== id);
    if (kept.length) assigned[thread] = kept;
  }
  commit({ ...labelStore.get(), labels: labelStore.get().labels.filter((label) => label.id !== id), assigned });
}
export function toggleLabel(thread: string, labelId: string) {
  const list = labelStore.get().assigned[thread] ?? [];
  const next = list.includes(labelId) ? list.filter((id) => id !== labelId) : [...list, labelId];
  const assigned = { ...labelStore.get().assigned };
  if (next.length) assigned[thread] = next;
  else delete assigned[thread];
  commit({ ...labelStore.get(), assigned });
}
/** Adds or removes one label on many conversations in one save. */
export function setLabelOnMany(threads: string[], labelId: string, on: boolean) {
  const assigned = { ...labelStore.get().assigned };
  for (const thread of threads) {
    const list = assigned[thread] ?? [];
    const next = on ? (list.includes(labelId) ? list : [...list, labelId]) : list.filter((id) => id !== labelId);
    if (next.length) assigned[thread] = next;
    else delete assigned[thread];
  }
  commit({ ...labelStore.get(), assigned });
}
// One id -> label Map per labels array; every commit makes a new array, so the cache never goes stale.
const labelIndexes = new WeakMap<InboxLabel[], Map<string, InboxLabel>>();
function labelById(labels: InboxLabel[]) {
  let index = labelIndexes.get(labels);
  if (!index) {
    index = new Map(labels.map((label) => [label.id, label]));
    labelIndexes.set(labels, index);
  }
  return index;
}
export const labelsOf = (current: State, thread: string) => {
  const index = labelById(current.labels);
  return (current.assigned[thread] ?? []).map((id) => index.get(id)).filter((label): label is InboxLabel => !!label);
};

// Sidebar shortcuts belong to the current Lumina view, independently of label assignments.
export function toggleLabelPin(id: string, scope: string) {
  const labels = labelStore.get().labels.map((label) => {
    if (label.id !== id) return label;
    const pins = label.pinnedIn ?? [];
    return { ...label, pinnedIn: pins.includes(scope) ? pins.filter((key) => key !== scope) : [...pins, scope] };
  });
  commit({ ...labelStore.get(), labels });
}
