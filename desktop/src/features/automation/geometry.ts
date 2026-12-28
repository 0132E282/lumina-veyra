import type { FlowNode, Point, View, Workflow } from './types';

export const CANVAS_WIDTH = 2200;
export const CANVAS_HEIGHT = 1100;
export const NODE_WIDTH = 300;
export const NODE_HEIGHT = 136;
const ARRANGE_COLUMNS = 4;

export function portOf(node: FlowNode, side: 'input' | 'output'): Point {
  return { x: side === 'input' ? node.x : node.x + NODE_WIDTH, y: node.y + NODE_HEIGHT / 2 };
}

export function pathFor(from: FlowNode, to: FlowNode): string {
  const start = portOf(from, 'output');
  const end = portOf(to, 'input');
  // Dây quay ngược (nối xuống hàng dưới) vẫn ra bên phải và vào bên trái, không vòng quá xa.
  const bend = end.x >= start.x ? Math.max(72, (end.x - start.x) * 0.48) : 120;
  return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
}

export function arrangeByDepth(workflow: Workflow): FlowNode[] {
  const stable = [...workflow.nodes].sort((left, right) => {
    if (left.y !== right.y) return left.y - right.y;
    if (left.x !== right.x) return left.x - right.x;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const stableRank = new Map(stable.map((node, index) => [node.id, index]));
  const known = new Set(stable.map((node) => node.id));
  const indegree = new Map(stable.map((node) => [node.id, 0]));
  const outgoing = new Map(stable.map((node) => [node.id, [] as string[]]));
  for (const edge of workflow.edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || edge.from === edge.to) continue;
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }

  const depths = new Map(stable.map((node) => [node.id, 0]));
  const queue = stable.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const processed = new Set<string>();
  let deepest = -1;
  while (queue.length) {
    queue.sort((leftId, rightId) => (stableRank.get(leftId) ?? 0) - (stableRank.get(rightId) ?? 0));
    const id = queue.shift()!;
    processed.add(id);
    const depth = depths.get(id) ?? 0;
    deepest = Math.max(deepest, depth);
    for (const target of outgoing.get(id) ?? []) {
      depths.set(target, Math.max(depths.get(target) ?? 0, depth + 1));
      const nextIndegree = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, nextIndegree);
      if (nextIndegree === 0) queue.push(target);
    }
  }

  const layers = new Map<number, FlowNode[]>();
  for (const node of stable) {
    const depth = processed.has(node.id) ? (depths.get(node.id) ?? 0) : deepest + 1;
    const layer = layers.get(depth) ?? [];
    layer.push(node);
    layers.set(depth, layer);
  }

  // Chuỗi dài xuống hàng sau mỗi ARRANGE_COLUMNS bước; hàng mới nằm dưới bước cao nhất của hàng trước.
  const positions = new Map<string, Point>();
  const ordered = [...layers].sort(([left], [right]) => left - right);
  let top = 130;
  let tallest = 0;
  ordered.forEach(([, layer], index) => {
    const column = index % ARRANGE_COLUMNS;
    if (column === 0 && index) {
      top += tallest * 190 + 40;
      tallest = 0;
    }
    tallest = Math.max(tallest, layer.length);
    layer.forEach((node, row) => positions.set(node.id, { x: 120 + column * 360, y: top + row * 190 }));
  });
  return workflow.nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, ...position } : node;
  });
}

export function fittedView(nodes: FlowNode[], viewport: HTMLDivElement | null): View {
  if (!viewport || nodes.length === 0) return { x: 40, y: 40, zoom: 0.7 };
  const rect = viewport.getBoundingClientRect();
  const left = Math.min(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  const right = Math.max(...nodes.map((node) => node.x + NODE_WIDTH));
  const bottom = Math.max(...nodes.map((node) => node.y + NODE_HEIGHT));
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const zoom = Math.max(0.3, Math.min(1.1, Math.min((rect.width - 100) / width, (rect.height - 100) / height)));
  return {
    zoom,
    x: (rect.width - width * zoom) / 2 - left * zoom,
    y: (rect.height - height * zoom) / 2 - top * zoom,
  };
}
