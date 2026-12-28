import { fold } from '@/features/inbox/search-text';
import { filledFields } from './fields';
import { isTriggerKind, nodeMeta } from './meta';
import type { FlowEdge, FlowNode, NodeFilter, Workflow } from './types';

export const newId = () => crypto.randomUUID();
export const edgeId = (from: string, to: string) => `${from}:${to}`;
/** Các bước nằm trước `id` theo đường nối, gần nhất đứng trước. */
export function ancestorsOf(id: string, nodes: FlowNode[], edges: FlowEdge[]): FlowNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const seen = new Set([id]);
  const queue = [id];
  const found: FlowNode[] = [];
  for (const current of queue) {
    for (const edge of edges) {
      const node = edge.to === current && !seen.has(edge.from) ? byId.get(edge.from) : undefined;
      if (!node) continue;
      seen.add(node.id);
      queue.push(node.id);
      found.push(node);
    }
  }
  return found;
}

/** Bản sao node đặt lệch một chút, không kèm đường nối. */
export const duplicateNode = (node: FlowNode): FlowNode => ({
  ...structuredClone(node),
  id: newId(),
  title: `${node.title} (bản sao)`,
  x: node.x + 40,
  y: node.y + 40,
});

export function duplicateWorkflow(workflow: Workflow): Workflow {
  const ids = new Map(workflow.nodes.map((node) => [node.id, newId()]));
  return {
    ...structuredClone(workflow),
    id: newId(),
    name: `${workflow.name} (bản sao)`,
    nodes: workflow.nodes.map((node) => ({
      ...structuredClone(node),
      id: ids.get(node.id)!,
      // Tham chiếu dữ liệu phải trỏ sang bước tương ứng trong bản sao.
      ...(node.refs
        ? {
            refs: Object.fromEntries(
              Object.entries(node.refs).map(([key, ref]) => [key, { ...ref, node: ids.get(ref.node) ?? ref.node }]),
            ),
          }
        : {}),
    })),
    edges: workflow.edges.map((edge) => {
      const from = ids.get(edge.from)!;
      const to = ids.get(edge.to)!;
      return { id: edgeId(from, to), from, to };
    }),
  };
}

/** Lọc trên canvas chỉ làm mờ node không khớp, không ẩn và không sửa workflow. */
export function matchesFilter(node: FlowNode, { type, text }: NodeFilter, edges: FlowEdge[]): boolean {
  if (type === 'trigger' && !isTriggerKind(node.kind)) return false;
  if (type === 'action' && isTriggerKind(node.kind)) return false;
  if (type === 'unlinked' && edges.some((edge) => edge.from === node.id || edge.to === node.id)) return false;
  const query = fold(text.trim());
  if (!query) return true;
  return fold(
    [node.title, nodeMeta[node.kind].label, ...filledFields(node).map((field) => field.value)].join(' '),
  ).includes(query);
}
