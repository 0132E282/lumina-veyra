import { missingFields, nodeFields, nodeOutputs } from './fields';
import { ancestorsOf } from './graph';
import { isTriggerKind } from './meta';
import type { FlowEdge, FlowNode } from './types';

export type Issue = { nodeId?: string; message: string };

/** Mọi node đi tới được khi xuất phát theo đường nối từ các node trong `starts`. */
function reachableFrom(starts: string[], next: Map<string, string[]>) {
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(next.get(id) ?? []));
  }
  return seen;
}

/** Cảnh báo thiết kế: thiếu kích hoạt, node bị bỏ rơi, thiếu trường bắt buộc và vòng lặp. */
export function validateWorkflow(nodes: FlowNode[], edges: FlowEdge[]): Issue[] {
  const next = new Map<string, string[]>();
  for (const edge of edges) next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  const triggers = nodes.filter((node) => isTriggerKind(node.kind)).map((node) => node.id);
  const reached = triggers.length ? reachableFrom(triggers, next) : null;
  const issues: Issue[] = triggers.length ? [] : [{ message: 'Chưa có node kích hoạt.' }];
  for (const node of nodes) {
    const report = (message: string) => issues.push({ nodeId: node.id, message });
    if (reached && !reached.has(node.id)) report('Không đi tới được từ kích hoạt.');
    const missing = missingFields(node.kind, node.config, node.refs).map((field) => field.label);
    if (missing.length) report(`Thiếu: ${missing.join(', ')}.`);
    const before = node.refs ? ancestorsOf(node.id, nodes, edges) : [];
    for (const [key, ref] of Object.entries(node.refs ?? {})) {
      const source = before.find((item) => item.id === ref.node);
      if (source && nodeOutputs[source.kind]?.some((output) => output.key === ref.output)) continue;
      const label = nodeFields[node.kind]?.find((field) => field.key === key)?.label ?? key;
      report(`Mất nguồn dữ liệu: ${label}.`);
    }
    if (reachableFrom(next.get(node.id) ?? [], next).has(node.id)) report('Nằm trong một vòng lặp.');
  }
  return issues;
}
