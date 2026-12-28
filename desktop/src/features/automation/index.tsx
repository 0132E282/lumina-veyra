import { confirmDialog } from '@/shared/confirm';
import { useEffect, useRef, useState } from 'react';
import { CanvasToolbar } from './CanvasToolbar';
import { FlowEdges } from './FlowEdges';
import { CANVAS_HEIGHT, CANVAS_WIDTH, NODE_HEIGHT, NODE_WIDTH, arrangeByDepth, fittedView } from './geometry';
import { duplicateNode, duplicateWorkflow, edgeId, matchesFilter, newId } from './graph';
import { IssuesPanel } from './IssuesPanel';
import { isTriggerKind, nodeDefaults, nodeMeta } from './meta';
import { NodeCard } from './NodeCard';
import { NodeConfigDialog } from './NodeConfigDialog';
import { NodePalette } from './NodePalette';
import { loadTemplates, newWorkflow, saveTemplates, saveWorkflows } from './storage';
import type { FlowNode, NodeDraft, NodeFilter, NodeKind, View, Workflow } from './types';
import { useCanvasPointer } from './useCanvasPointer';
import { useEditorShortcuts } from './useEditorShortcuts';
import { useWorkflowStore } from './useWorkflowStore';
import { validateWorkflow } from './validate';
import { WorkflowList } from './WorkflowList';

export default function AutomationPage({ listRequest = 0 }: { listRequest?: number }) {
  const store = useWorkflowStore();
  const { workflows } = store;
  const [templates, setTemplates] = useState(loadTemplates);
  const [activeId, setActiveId] = useState(() => workflows[0]?.id ?? '');
  const [pageMode, setPageMode] = useState<'list' | 'editor'>('list');
  const [listQuery, setListQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(() => workflows[0]?.nodes[0]?.id ?? '');
  const [configOpen, setConfigOpen] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [nodeFilter, setNodeFilter] = useState<NodeFilter>({ type: 'all', text: '' });
  const [nodeSearch, setNodeSearch] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [canvasMessage, setCanvasMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [view, setView] = useState<View>({ x: 22, y: 25, zoom: 0.68 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLElement>());
  const dialogWasOpenRef = useRef(false);
  const active = workflows.find((workflow) => workflow.id === activeId) ?? workflows[0];
  const selectedNode = active?.nodes.find((node) => node.id === selectedNodeId);

  useEffect(() => {
    try {
      saveTemplates(templates);
    } catch {
      setCanvasMessage('Không lưu được mẫu trên thiết bị này.');
    }
  }, [templates]);

  useEffect(() => {
    if (!listRequest || !active) return;
    setPageMode('list');
    setConfigOpen(false);
    setConnectFrom(null);
  }, [listRequest]);

  useEffect(() => {
    if (configOpen) {
      dialogWasOpenRef.current = true;
    } else if (dialogWasOpenRef.current) {
      dialogWasOpenRef.current = false;
      nodeRefs.current.get(selectedNodeId)?.focus();
    }
  }, [configOpen, selectedNodeId, selectedNode]);

  useEffect(() => {
    try {
      saveWorkflows(workflows);
      setSaveError('');
    } catch {
      setSaveError('Không lưu được workflow trên thiết bị này. Kiểm tra dung lượng trình duyệt.');
    }
  }, [workflows]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !active) return;
    setView(fittedView(active.nodes, viewport));
  }, [activeId]);

  function updateActive(update: (workflow: Workflow) => Workflow, tag?: string) {
    if (active) store.edit(active.id, update, tag);
  }

  function updateNode(nodeId: string, update: (node: FlowNode) => FlowNode, tag?: string) {
    updateActive((workflow) => {
      const nodes = workflow.nodes.map((node) => (node.id === nodeId ? update(node) : node));
      const updatedNode = nodes.find((node) => node.id === nodeId);
      return {
        ...workflow,
        nodes,
        edges:
          updatedNode && isTriggerKind(updatedNode.kind)
            ? workflow.edges.filter((edge) => edge.to !== nodeId)
            : workflow.edges,
      };
    }, tag);
  }

  function removeNode(nodeId: string) {
    if (!active) return;
    const remainingNodes = active.nodes.filter((node) => node.id !== nodeId);
    updateActive((workflow) => ({
      ...workflow,
      nodes: workflow.nodes.filter((node) => node.id !== nodeId),
      edges: workflow.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
    }));
    setSelectedNodeId(remainingNodes[0]?.id ?? '');
    setConnectFrom(null);
    setConfigOpen(false);
    setCanvasMessage('Đã xóa node. Nhấn ⌘Z để hoàn tác.');
  }

  function openWorkflow(workflow: Workflow) {
    setActiveId(workflow.id);
    setSelectedNodeId(workflow.nodes[0]?.id ?? '');
    setConnectFrom(null);
    setConfigOpen(false);
    setPageMode('editor');
    store.resetHistory();
  }

  function addWorkflow(workflow: Workflow) {
    store.updateList((current) => [...current, workflow]);
    openWorkflow(workflow);
  }

  function addNode(kind: NodeKind) {
    if (!active) return;
    const triggers = active.nodes.filter((node) => isTriggerKind(node.kind));
    const last = triggers[triggers.length - 1];
    const anchor = active.nodes.find((node) => node.id === selectedNodeId);
    const node: FlowNode = {
      id: newId(),
      kind,
      title: nodeMeta[kind].label,
      details: nodeDefaults[kind],
      x: anchor ? anchor.x + NODE_WIDTH + 120 : 220,
      y: anchor?.y ?? 240,
      // Node kích hoạt mới xếp dưới các node kích hoạt đã có.
      ...(isTriggerKind(kind) && last ? { x: last.x, y: last.y + 180 } : {}),
    };
    // Và nối vào cùng các bước đầu như node kích hoạt trước đó.
    const targets = isTriggerKind(kind) && last ? active.edges.filter((edge) => edge.from === last.id) : [];
    updateActive((workflow) => ({
      ...workflow,
      nodes: [...workflow.nodes, node],
      edges: [
        ...workflow.edges,
        ...(anchor && !isTriggerKind(kind) ? [{ id: edgeId(anchor.id, node.id), from: anchor.id, to: node.id }] : []),
        ...targets.map((edge) => ({ id: edgeId(node.id, edge.to), from: node.id, to: edge.to })),
      ],
    }));
    setSelectedNodeId(node.id);
    setCanvasMessage(isTriggerKind(kind) && last ? 'Đã thêm điều kiện kích hoạt: khớp một node là workflow chạy.' : '');
  }

  function arrangeNodes() {
    if (!active) return;
    const nodes = arrangeByDepth(active);
    updateActive((workflow) => ({ ...workflow, nodes }));
    setView(fittedView(nodes, viewportRef.current));
    setCanvasMessage('Đã sắp node theo độ sâu kết nối. Các kết nối được giữ nguyên.');
  }

  function duplicateNodeWith(nodeId: string, draft: NodeDraft) {
    const source = active?.nodes.find((node) => node.id === nodeId);
    if (!source) return;
    const saved = { ...source, ...draft };
    const copy = duplicateNode(saved);
    updateActive((workflow) => ({
      ...workflow,
      nodes: [...workflow.nodes.map((node) => (node.id === nodeId ? saved : node)), copy],
    }));
    setSelectedNodeId(copy.id);
    setConfigOpen(false);
    setCanvasMessage('Đã nhân bản node.');
  }

  function removeEdge(id: string) {
    updateActive((workflow) => ({ ...workflow, edges: workflow.edges.filter((edge) => edge.id !== id) }));
  }

  function travel(move: (id: string) => void, message: string) {
    if (!active) return;
    move(active.id);
    setConnectFrom(null);
    setCanvasMessage(message);
  }
  const undo = () => {
    if (store.canUndo) travel(store.undo, 'Đã hoàn tác.');
  };
  const redo = () => {
    if (store.canRedo) travel(store.redo, 'Đã làm lại.');
  };

  /** Chọn node, đưa vào giữa canvas và chuyển focus tới đó. */
  function focusNode(nodeId: string) {
    const node = active?.nodes.find((item) => item.id === nodeId);
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!node || !rect) return;
    setSelectedNodeId(nodeId);
    setView(({ zoom }) => ({
      zoom,
      x: rect.width / 2 - (node.x + NODE_WIDTH / 2) * zoom,
      y: rect.height / 2 - (node.y + NODE_HEIGHT / 2) * zoom,
    }));
    nodeRefs.current.get(nodeId)?.focus({ preventScroll: true });
  }

  function renameWorkflow(workflowId: string, name: string, description: string) {
    store.updateList((current) =>
      current.map((workflow) => (workflow.id === workflowId ? { ...workflow, name, description } : workflow)),
    );
  }

  async function deleteTemplate(templateId: string) {
    const template = templates.find((item) => item.id === templateId);
    if (!template || !(await confirmDialog(`Xóa mẫu “${template.name}”?`))) return;
    setTemplates((current) => current.filter((item) => item.id !== templateId));
  }

  function toggleWorkflow(workflowId: string, enabled: boolean) {
    store.updateList((current) =>
      current.map((workflow) => (workflow.id === workflowId ? { ...workflow, enabled } : workflow)),
    );
  }

  async function deleteWorkflow(workflowId: string) {
    const workflow = workflows.find((item) => item.id === workflowId);
    if (!workflow || !(await confirmDialog(`Xóa workflow “${workflow.name}”?`))) return;
    store.updateList((current) => current.filter((item) => item.id !== workflowId));
  }

  function connectNodes(from: string, to: string) {
    if (!active || from === to) {
      setCanvasMessage(from === to ? 'Một node không thể nối vào chính nó.' : 'Chọn workflow trước.');
      return;
    }
    const target = active.nodes.find((node) => node.id === to);
    if (target && isTriggerKind(target.kind)) {
      setCanvasMessage('Trigger không thể nhận kết nối. Hãy nối trigger tới một node thao tác.');
      setConnectFrom(null);
      return;
    }
    if (active.edges.some((edge) => edge.from === from && edge.to === to)) {
      setCanvasMessage('Hai node này đã được nối.');
      return;
    }
    updateActive((workflow) => ({ ...workflow, edges: [...workflow.edges, { id: edgeId(from, to), from, to }] }));
    setCanvasMessage('Đã nối hai node.');
    setConnectFrom(null);
  }

  function fitView() {
    setView(fittedView(active?.nodes ?? [], viewportRef.current));
  }

  function changeZoom(factor: number) {
    const nextZoom = Math.max(0.25, Math.min(1.5, view.zoom * factor));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = nextZoom / view.zoom;
    setView({
      zoom: nextZoom,
      x: rect.width / 2 - (rect.width / 2 - view.x) * ratio,
      y: rect.height / 2 - (rect.height / 2 - view.y) * ratio,
    });
  }

  const nodesById = new Map(active?.nodes.map((node) => [node.id, node]) ?? []);

  const { wire, draggingId, consumeDrag, onNodePointerDown, onOutputPointerDown, canvasHandlers } = useCanvasPointer({
    nodes: active?.nodes ?? [],
    view,
    setView,
    moveNode: (nodeId, x, y, gesture) => updateNode(nodeId, (node) => ({ ...node, x, y }), gesture),
    onNodePress: setSelectedNodeId,
    onWireStart: () => setConnectFrom(null),
    connect: connectNodes,
  });

  function openConfig(nodeId: string) {
    setSelectedNodeId(nodeId);
    setConfigOpen(true);
  }

  function clickOutputPort(node: FlowNode) {
    if (connectFrom && connectFrom !== node.id) {
      connectNodes(connectFrom, node.id);
      return;
    }
    setSelectedNodeId(node.id);
    setConnectFrom((current) => (current === node.id ? null : node.id));
    setCanvasMessage(connectFrom === node.id ? 'Đã hủy nối node.' : `Đã chọn ${node.title}. Bấm cổng vào node đích.`);
  }

  useEditorShortcuts({
    enabled: pageMode === 'editor',
    onUndo: undo,
    onRedo: redo,
    onDelete: (focusedId) => {
      const nodeId = focusedId ?? selectedNode?.id;
      if (nodeId) removeNode(nodeId);
    },
  });

  const issues = pageMode === 'editor' && active ? validateWorkflow(active.nodes, active.edges) : [];
  const warnings = new Map<string, string[]>();
  for (const issue of issues)
    if (issue.nodeId) warnings.set(issue.nodeId, [...(warnings.get(issue.nodeId) ?? []), issue.message]);

  if (pageMode === 'list') {
    return (
      <WorkflowList
        workflows={workflows}
        query={listQuery}
        onQueryChange={setListQuery}
        onOpen={openWorkflow}
        onCreate={() => addWorkflow(newWorkflow())}
        templates={templates}
        onUseTemplate={(template) => addWorkflow({ ...duplicateWorkflow(template), name: template.name })}
        onDeleteTemplate={deleteTemplate}
        onRename={renameWorkflow}
        onDelete={deleteWorkflow}
        onToggle={toggleWorkflow}
      />
    );
  }

  return (
    <main className="flex h-screen min-h-[620px] flex-col bg-[#f7f6f3] text-(--ink) dark:bg-(--base)">
      <div
        className={
          'grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-rows-1 ' +
          (paletteOpen
            ? 'grid-rows-[minmax(170px,32vh)_minmax(420px,1fr)] lg:grid-cols-[minmax(220px,270px)_minmax(0,1fr)]'
            : 'grid-rows-1')
        }
      >
        <NodePalette
          hidden={!paletteOpen}
          disabled={!active}
          search={nodeSearch}
          onSearchChange={setNodeSearch}
          onAdd={addNode}
          onCollapse={() => setPaletteOpen(false)}
        />

        <section className="flex min-h-0 min-w-0 flex-col">
          <div
            ref={viewportRef}
            className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden bg-[#171b21] [background-image:radial-gradient(#333b46_1px,transparent_1px)] [background-size:20px_20px]"
            style={{ minHeight: 420 }}
            aria-label="Workflow canvas"
            {...canvasHandlers}
          >
            <CanvasToolbar
              paletteOpen={paletteOpen}
              canArrange={!!active?.nodes.length}
              canUndo={store.canUndo}
              canRedo={store.canRedo}
              canConfigure={!!selectedNode}
              zoom={view.zoom}
              filter={nodeFilter}
              onShowList={() => setPageMode('list')}
              onOpenPalette={() => setPaletteOpen(true)}
              onArrange={arrangeNodes}
              onUndo={undo}
              onRedo={redo}
              onConfigure={() => setConfigOpen(true)}
              onZoom={changeZoom}
              onFit={fitView}
              onFilterChange={setNodeFilter}
            />

            <div
              className="absolute top-0 left-0"
              style={{
                width: CANVAS_WIDTH,
                height: CANVAS_HEIGHT,
                transformOrigin: '0 0',
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
              }}
            >
              <FlowEdges
                edges={active?.edges ?? []}
                nodesById={nodesById}
                wire={wire}
                onRemove={(id) => {
                  removeEdge(id);
                  setCanvasMessage('Đã xóa đường nối. Nhấn ⌘Z để hoàn tác.');
                }}
              />
              {active?.nodes.map((node) => (
                <NodeCard
                  key={node.id}
                  node={node}
                  selected={node.id === selectedNodeId}
                  dragging={node.id === draggingId}
                  wireOver={node.id === wire?.over}
                  dimmed={!matchesFilter(node, nodeFilter, active.edges)}
                  connectFrom={connectFrom}
                  warnings={warnings.get(node.id) ?? []}
                  cardRef={(element) => {
                    if (element) nodeRefs.current.set(node.id, element);
                    else nodeRefs.current.delete(node.id);
                  }}
                  onOpen={() => {
                    if (!consumeDrag()) openConfig(node.id);
                  }}
                  onPointerDown={(event) => onNodePointerDown(event, node)}
                  onInputClick={() => {
                    setSelectedNodeId(node.id);
                    if (connectFrom) connectNodes(connectFrom, node.id);
                    else setCanvasMessage('Chọn cổng ra của node nguồn trước.');
                  }}
                  onOutputPointerDown={(event) => onOutputPointerDown(event, node.id)}
                  onOutputPointerUp={() => {
                    if (connectFrom && connectFrom !== node.id) connectNodes(connectFrom, node.id);
                  }}
                  onOutputClick={() => clickOutputPort(node)}
                />
              ))}
            </div>
            <IssuesPanel issues={issues} nodesById={nodesById} onSelect={focusNode} />
            {canvasMessage ? (
              <div
                className="absolute right-3 bottom-3 z-20 rounded-lg border border-[#414954] bg-[#20252d] px-3 py-2 text-xs text-[#e5eaf2]"
                role="status"
              >
                {canvasMessage}
              </div>
            ) : null}
          </div>

          {configOpen && selectedNode ? (
            <NodeConfigDialog
              key={selectedNode.id}
              node={selectedNode}
              edges={active?.edges ?? []}
              nodesById={nodesById}
              saveError={saveError}
              onSave={(draft) => updateNode(selectedNode.id, (node) => ({ ...node, ...draft }))}
              onDuplicate={(draft) => duplicateNodeWith(selectedNode.id, draft)}
              onDelete={() => removeNode(selectedNode.id)}
              onRemoveEdge={removeEdge}
              onClose={() => setConfigOpen(false)}
            />
          ) : null}
        </section>
      </div>
    </main>
  );
}
