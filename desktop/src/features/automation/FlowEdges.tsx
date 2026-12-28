import { CANVAS_HEIGHT, CANVAS_WIDTH, NODE_HEIGHT, pathFor } from './geometry';
import type { FlowEdge, FlowNode, Wire } from './types';

type Props = {
  edges: FlowEdge[];
  nodesById: Map<string, FlowNode>;
  wire: Wire | null;
  onRemove: (edgeId: string) => void;
};

export function FlowEdges({ edges, nodesById, wire, onRemove }: Props) {
  return (
    <svg
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      width={CANVAS_WIDTH}
      height={CANVAS_HEIGHT}
      viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="flow-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#86a9ff" />
        </marker>
      </defs>
      {edges.map((edge) => {
        const from = nodesById.get(edge.from);
        const to = nodesById.get(edge.to);
        if (!from || !to) return null;
        const d = pathFor(from, to);
        return (
          <g key={edge.id} className="group">
            <path
              className="group-hover:stroke-[#ff8f87]"
              d={d}
              fill="none"
              stroke="#7896e8"
              strokeWidth="2.5"
              markerEnd="url(#flow-arrow)"
            />
            <path
              data-edge={edge.id}
              className="cursor-pointer [pointer-events:stroke]"
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth="16"
              onClick={() => onRemove(edge.id)}
            >
              <title>Bấm để xóa đường nối</title>
            </path>
          </g>
        );
      })}
      {wire && nodesById.has(wire.from) ? (
        <path
          className="motion-safe:animate-[flow-dash_0.6s_linear_infinite]"
          d={pathFor(
            nodesById.get(wire.from)!,
            // Đầu dây nằm đúng con trỏ, hoặc hút vào cổng vào của node đang trỏ tới.
            wire.over && nodesById.has(wire.over)
              ? nodesById.get(wire.over)!
              : { ...nodesById.get(wire.from)!, x: wire.x, y: wire.y - NODE_HEIGHT / 2 },
          )}
          fill="none"
          stroke="#a9bfff"
          strokeWidth="2.5"
          strokeDasharray="8 6"
        />
      ) : null}
    </svg>
  );
}
