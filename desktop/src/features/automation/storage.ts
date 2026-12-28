import { nodeFields } from './fields';
import { arrangeByDepth } from './geometry';
import { edgeId, newId } from './graph';
import { isTriggerKind, kinds, nodeDefaults, nodeMeta } from './meta';
import type { FlowEdge, FlowNode, NodeKind, ReferenceFile, Workflow } from './types';

const STORAGE_KEY = 'lumina.automations.v1';
const TEMPLATE_KEY = 'lumina.automations.templates.v10';

// Tên loại cũ đã đổi: node "sự kiện app" nay là node mail đến.
const renamed = (kind: unknown) => {
  if (kind === 'appEvent' + 'Trigger') return 'mailReceived';
  return kind === 'searchInbox' || kind === 'findDriveFile' ? 'search' : kind;
};

const oldTitles = [
  'Tìm hội thoại / tin nhắn',
  'Tìm tệp Drive',
  'Cung cấp CV gốc',
  'Kích hoạt theo sự kiện app',
  'Tìm việc trên LinkedIn và Facebook',
  'Tìm việc nhiều nền tảng',
  'Tệp gửi kèm',
  'Duyệt hồ sơ',
];
const outdated =
  /Tìm trong tên hội thoại|Chỉ lưu cấu hình tìm tệp|Mở node để quét mail|Chạy khi có mail mới|Mở node để xem số tin|Tệp gửi theo thư|Tìm trên Google, LinkedIn|CV được gửi nguyên bản|Đính kèm tệp \(PDF|Chọn tệp \(ví dụ CV\)|Runner chưa|Workflow không tự nộp|Mở node để tìm việc/;
const nowWorking: NodeKind[] = ['mailReceived', 'messageReceived', 'mail', 'report', 'search'];

const isNodeKind = (value: unknown): value is NodeKind =>
  typeof value === 'string' && kinds.some((kind) => kind === value);

export function newWorkflow(): Workflow {
  const node: FlowNode = {
    id: newId(),
    kind: 'manual',
    title: nodeMeta.manual.label,
    details: nodeDefaults.manual,
    x: 180,
    y: 250,
  };
  return { id: newId(), name: 'Workflow mới', nodes: [node], edges: [] };
}

/** Mẫu báo cáo hàng ngày: điền công việc và email nhận ở node Báo cáo là tự gửi lúc 17:00. */
export function newReportWorkflow(): Workflow {
  const step = (kind: NodeKind, x: number, config?: FlowNode['config']): FlowNode => ({
    id: newId(),
    kind,
    title: nodeMeta[kind].label,
    details: nodeDefaults[kind],
    x,
    y: 200,
    ...(config ? { config } : {}),
  });
  const daily = step('scheduleTrigger', 120, { when: 'Hàng ngày lúc 17:00' });
  const report = step('report', 480);
  const edges = [{ id: edgeId(daily.id, report.id), from: daily.id, to: report.id }];
  return { id: newId(), name: 'Báo cáo công việc hàng ngày', nodes: [daily, report], edges };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000;
}

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function parseReferenceFile(value: unknown): ReferenceFile | undefined {
  if (
    !isRecord(value) ||
    typeof value.name !== 'string' ||
    typeof value.type !== 'string' ||
    !finiteNumber(value.size) ||
    !finiteNumber(value.lastModified)
  )
    return undefined;
  return {
    name: value.name.slice(0, 240),
    type: value.type.slice(0, 160),
    size: Math.max(0, value.size),
    lastModified: Math.max(0, value.lastModified),
  };
}

/** Dữ liệu cũ gộp nhiều điều kiện trong một node kích hoạt: tách mỗi điều kiện thành một node. */
function splitTrigger(node: FlowNode, raw: unknown): FlowNode[] {
  const conditions = (Array.isArray(raw) ? raw : []).flatMap((saved) => {
    const item = isRecord(saved) ? { ...saved, kind: renamed(saved.kind) } : saved;
    return isRecord(item) && isNodeKind(item.kind) && isTriggerKind(item.kind) && typeof item.value === 'string'
      ? [{ kind: item.kind, value: item.value.slice(0, 2000) }]
      : [];
  });
  return conditions.map(({ kind, value }, index) => ({
    ...node,
    id: index ? newId() : node.id,
    kind,
    title: conditions.length > 1 ? nodeMeta[kind].label : node.title,
    details: nodeDefaults[kind],
    y: node.y + index * 180,
    ...(value && kind !== 'manual' ? { config: { when: value } } : {}),
  }));
}

/** Chỉ giữ các trường thuộc loại node này và có giá trị dạng chuỗi. */
function parseConfig(kind: NodeKind, value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = (nodeFields[kind] ?? []).flatMap(({ key }) => {
    const item = value[key];
    return typeof item === 'string' ? [[key, item.slice(0, 5000)] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function parseRefs(kind: NodeKind, value: unknown): FlowNode['refs'] {
  if (!isRecord(value)) return undefined;
  const entries = (nodeFields[kind] ?? []).flatMap(({ key }) => {
    const ref = value[key];
    return isRecord(ref) && typeof ref.node === 'string' && typeof ref.output === 'string'
      ? [[key, { node: ref.node, output: ref.output }] as const]
      : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function parseNode(raw: unknown, index: number): FlowNode | null {
  const value = isRecord(raw) ? { ...raw, kind: renamed(raw.kind) } : raw;
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !isNodeKind(value.kind) ||
    typeof value.title !== 'string' ||
    typeof value.details !== 'string'
  )
    return null;
  const referenceFile = parseReferenceFile(value.referenceFile);
  const config = parseConfig(value.kind, value.config);
  if (value.title === 'Tìm việc trên LinkedIn và Facebook') delete config?.platforms;
  const refs = parseRefs(value.kind, value.refs);
  return {
    id: value.id,
    kind: value.kind,
    // Đổi tên mặc định cũ của node tệp; tên người dùng tự đặt giữ nguyên.
    title: oldTitles.includes(value.title) ? nodeMeta[value.kind].label : value.title,
    // Mô tả mặc định cũ ("Runner chưa kết nối"…) của các bước đã chạy được thì thay bằng mô tả mới.
    details: outdated.test(value.details) && nowWorking.includes(value.kind) ? nodeDefaults[value.kind] : value.details,
    x: finiteCoordinate(value.x) ? value.x : 120 + index * 340,
    y: finiteCoordinate(value.y) ? value.y : 300,
    ...(typeof value.sourceUrl === 'string' ? { sourceUrl: value.sourceUrl.slice(0, 2048) } : {}),
    ...(referenceFile ? { referenceFile } : {}),
    ...(config ? { config } : {}),
    ...(refs ? { refs } : {}),
  };
}

// Loại node đã bỏ: xóa khỏi workflow đã lưu và nối thẳng qua chúng.
const removedKinds = new Set<unknown>(['resume', 'review', 'choose', 'prepare', 'contacts', 'searchFacebookGroups']);

function dropRemovedNodes(rawNodes: unknown[], rawEdges: unknown[]) {
  let nodes = rawNodes.filter(isRecord);
  let edges = rawEdges.filter(isRecord);
  for (const old of nodes.filter((node) => removedKinds.has(node.kind))) {
    const from = edges.filter((edge) => edge.to === old.id).map((edge) => String(edge.from));
    const to = edges.filter((edge) => edge.from === old.id).map((edge) => String(edge.to));
    nodes = nodes.filter((node) => node !== old);
    edges = edges.filter((edge) => edge.from !== old.id && edge.to !== old.id);
    for (const a of from)
      for (const b of to)
        if (a !== b && !edges.some((edge) => edge.from === a && edge.to === b))
          edges.push({ id: edgeId(a, b), from: a, to: b });
  }
  return { nodes, edges };
}

function parseWorkflow(value: unknown): Workflow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !Array.isArray(value.nodes))
    return null;

  // Node tách ra từ node kích hoạt cũ: id mới -> id gốc, để nối giống node gốc.
  const copies = new Map<string, string>();
  const stored = dropRemovedNodes(value.nodes, Array.isArray(value.edges) ? value.edges : []);
  const merged = stored.nodes.length < value.nodes.length;
  const nodes = stored.nodes.flatMap((raw, index) => {
    const node = parseNode(raw, index);
    if (!node) return [];
    const split = isTriggerKind(node.kind) && isRecord(raw) ? splitTrigger(node, raw.triggerConditions) : [];
    for (const item of split.slice(1)) copies.set(item.id, node.id);
    return split.length ? split : [node];
  });
  const validNodeIds = new Set(nodes.map((node) => node.id));
  const triggerIds = new Set(nodes.filter((node) => isTriggerKind(node.kind)).map((node) => node.id));
  const saved = stored.edges.filter(
    (candidate): candidate is FlowEdge =>
      isRecord(candidate) &&
      typeof candidate.id === 'string' &&
      typeof candidate.from === 'string' &&
      typeof candidate.to === 'string' &&
      candidate.from !== candidate.to &&
      validNodeIds.has(candidate.from) &&
      validNodeIds.has(candidate.to) &&
      !triggerIds.has(candidate.to),
  );
  const edges = [
    ...saved,
    ...[...copies].flatMap(([id, source]) =>
      saved.filter((edge) => edge.from === source).map((edge) => ({ id: edgeId(id, edge.to), from: id, to: edge.to })),
    ),
  ];
  const workflow = {
    id: value.id,
    name: value.name,
    ...(value.enabled === false ? { enabled: false } : {}),
    ...(typeof value.description === 'string' ? { description: value.description.slice(0, 200) } : {}),
    nodes,
    edges,
  };
  return copies.size || merged ? { ...workflow, nodes: arrangeByDepth(workflow) } : workflow;
}

function read(key: string): Workflow[] | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(raw)) return raw.map(parseWorkflow).filter((workflow): workflow is Workflow => workflow !== null);
  } catch {
    // Local storage unavailable or invalid: treat as never saved.
  }
  return null;
}

export const loadWorkflows = (): Workflow[] => read(STORAGE_KEY) ?? [];

/** Chưa lưu lần nào thì có sẵn mẫu báo cáo; đã xóa hết thì để trống. */
export const loadTemplates = (): Workflow[] => read(TEMPLATE_KEY) ?? [newReportWorkflow()];

export function saveWorkflows(workflows: Workflow[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(workflows));
}

export function saveTemplates(templates: Workflow[]) {
  localStorage.setItem(TEMPLATE_KEY, JSON.stringify(templates));
}
