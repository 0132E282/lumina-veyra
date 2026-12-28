import { useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from 'react';
import { isTriggerKind } from './meta';
import type { ActivePointer, FlowNode, View, Wire } from './types';

type Options = {
  nodes: FlowNode[];
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  moveNode: (nodeId: string, x: number, y: number, gesture: string) => void;
  onNodePress: (nodeId: string) => void;
  onWireStart: () => void;
  connect: (from: string, to: string) => void;
};

/** Kéo node, kéo nền canvas và kéo dây nối bằng con trỏ. */
export function useCanvasPointer({ nodes, view, setView, moveNode, onNodePress, onWireStart, connect }: Options) {
  const pointerRef = useRef<ActivePointer | null>(null);
  const draggedNodeRef = useRef(false);
  const gestureRef = useRef(0);
  const wireRef = useRef<{ from: string; pointerId: number; x: number; y: number; dragging: boolean } | null>(null);
  const [wire, setWire] = useState<Wire | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  function onNodePointerDown(event: PointerEvent<HTMLElement>, node: FlowNode) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('button,input,textarea,select')) return;
    if (event.button !== 0) return;
    draggedNodeRef.current = false;
    gestureRef.current += 1;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = {
      id: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      startPosition: { x: node.x, y: node.y },
      nodeId: node.id,
    };
    onNodePress(node.id);
  }

  function onCanvasPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('[data-node],[data-edge],[data-overlay],button,input,textarea,select')
    )
      return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = {
      id: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      startPosition: { x: view.x, y: view.y },
      nodeId: null,
    };
  }

  /** Kéo từ cổng ra: dây tạm đi theo con trỏ, thả lên node đích để nối. Bấm không kéo vẫn nối như cũ. */
  function moveWire(event: PointerEvent<HTMLDivElement>) {
    const start = wireRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) return endWire(event);
    if (!start.dragging) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 4) return;
      start.dragging = true;
      // Giữ con trỏ trên canvas để không phát sinh "click" trên cổng khi thả.
      event.currentTarget.setPointerCapture(event.pointerId);
      onWireStart();
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const id = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-node]')
      ?.dataset.node;
    const target = nodes.find((node) => node.id === id);
    setWire({
      from: start.from,
      x: (event.clientX - rect.left - view.x) / view.zoom,
      y: (event.clientY - rect.top - view.y) / view.zoom,
      over: target && target.id !== start.from && !isTriggerKind(target.kind) ? target.id : null,
    });
  }

  function endWire(event: PointerEvent<HTMLDivElement>) {
    if (wireRef.current?.pointerId !== event.pointerId) return;
    wireRef.current = null;
    if (wire?.over && event.type !== 'pointercancel') connect(wire.from, wire.over);
    setWire(null);
  }

  function onCanvasPointerMove(event: PointerEvent<HTMLDivElement>) {
    moveWire(event);
    const pointer = pointerRef.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = (event.clientX - pointer.startClient.x) / (pointer.nodeId ? view.zoom : 1);
    const dy = (event.clientY - pointer.startClient.y) / (pointer.nodeId ? view.zoom : 1);
    if (pointer.nodeId) {
      if (Math.hypot(event.clientX - pointer.startClient.x, event.clientY - pointer.startClient.y) > 4)
        draggedNodeRef.current = true;
      if (!draggedNodeRef.current) return;
      setDraggingId(pointer.nodeId);
      moveNode(
        pointer.nodeId,
        Math.max(0, pointer.startPosition.x + dx),
        Math.max(0, pointer.startPosition.y + dy),
        `drag:${gestureRef.current}`,
      );
    } else {
      setView((current) => ({ ...current, x: pointer.startPosition.x + dx, y: pointer.startPosition.y + dy }));
    }
  }

  function onCanvasPointerUp(event: PointerEvent<HTMLDivElement>) {
    endWire(event);
    if (pointerRef.current?.id !== event.pointerId) return;
    pointerRef.current = null;
    setDraggingId(null);
  }

  function onOutputPointerDown(event: PointerEvent<HTMLButtonElement>, nodeId: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    wireRef.current = { from: nodeId, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }

  /** Trả về true nếu vừa kéo node, để lần click ngay sau đó không mở cấu hình. */
  function consumeDrag() {
    const dragged = draggedNodeRef.current;
    draggedNodeRef.current = false;
    return dragged;
  }

  return {
    wire,
    draggingId,
    consumeDrag,
    onNodePointerDown,
    onOutputPointerDown,
    canvasHandlers: {
      onPointerDown: onCanvasPointerDown,
      onPointerMove: onCanvasPointerMove,
      onPointerUp: onCanvasPointerUp,
      onPointerCancel: onCanvasPointerUp,
    },
  };
}
