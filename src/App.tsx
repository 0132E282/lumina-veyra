import { OpenAIChat, type AIStart } from '@/features/inbox/ai-sources';
import { ReminderScheduler } from '@/features/inbox/Reminders';
import { ChatNotice } from '@/features/inbox/ChatNotice';
import { invoke, isTauri } from "@tauri-apps/api/core";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppLayout } from "@/layouts/AppLayout";
import { ChatDrawer } from "@/layouts/ChatDrawer";
import { Icon } from "@/components/Icon";
import { ZaloInbox } from "@/features/zalo/Zalo";
import { ChatDock } from "@/features/inbox/ChatDock";
import { generateMedia, genProviders, pickRefs, videoRatio } from "@/features/media/gen";
import {
  listProjects,
  removeProject,
  saveProject,
  type AspectRatio,
  type ReferenceAsset,
  type ReferenceRole,
  type SceneClip,
  type VideoProject,
} from "@/project";

const AIWorkspace = lazy(() => import("@/features/chat/AIWorkspace"));
const AIChatPanel = lazy(() => import("@/features/chat/AIChatPanel").then(m => ({ default: m.AIChatPanel })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then(m => ({ default: m.SettingsPage })));
const PublishingWorkspace = lazy(() => import("@/features/publishing/PublishingWorkspace").then(m => ({ default: m.PublishingWorkspace })));
const SystemPage = lazy(() => import("@/features/system/SystemPage").then(m => ({ default: m.SystemPage })));
const CalendarPage = lazy(() => import("@/features/calendar/CalendarPage").then(m => ({ default: m.CalendarPage })));
const EditorWorkspace = lazy(() => import("@/features/editor/EditorWorkspace").then(m => ({ default: m.EditorWorkspace })));
const ExportDialog = lazy(() => import("@/features/media/ExportDialog").then(m => ({ default: m.ExportDialog })));

type Screen = "ai" | "projects" | "workspace" | "settings" | "inbox" | "content" | "schedule" | "system";
type SaveState = "saved" | "saving" | "error";

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat("vi-VN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(timestamp);
}

function makeProject(title = "Project video mới"): VideoProject {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title,
    script: "",
    aspectRatio: "9:16",
    batchSize: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [activeProject, setActiveProject] = useState<VideoProject | null>(null);
  const activeProjectRef = useRef<VideoProject | null>(null);
  const projectSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const [aiStart, setAIStart] = useState<AIStart>();
  const [screen, setScreen] = useState<Screen>("inbox");
  const [settingsZalo, setSettingsZalo] = useState(false);
  const [search, setSearch] = useState("");
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [serviceError, setServiceError] = useState("");
  function openService(event: React.MouseEvent<HTMLAnchorElement>, service: string) {
    if (!isTauri()) return;
    event.preventDefault();
    setServiceError("");
    void invoke("open_personal_service", { service }).catch(() => setServiceError("Không mở được trình duyệt. Hãy mở dịch vụ thủ công."));
  }
  const [toast, setToast] = useState<string | null>(null);
  const [deletedProject, setDeletedProject] = useState<VideoProject | null>(null);

  function selectProject(project: VideoProject | null) {
    activeProjectRef.current = project;
    setActiveProject(project);
  }

  function persistProject(project: VideoProject): Promise<void> {
    const write = projectSaveQueue.current
      .catch(() => undefined)
      .then(() => saveProject(project));
    projectSaveQueue.current = write.then(() => undefined, () => undefined);
    return write.then(() => undefined);
  }

  useEffect(() => {
    if (screen !== "workspace" && screen !== "projects") return;
    let mounted = true;
    async function loadWorkspace() {
      try {
        const items = await listProjects();
        if (!mounted) return;
        let currentProject = items[0];
        if (!currentProject) {
          currentProject = makeProject();
          await saveProject(currentProject);
          items.push(currentProject);
        }
        if (!mounted) return;
        setProjects(items);
        selectProject(currentProject);
        setStorageReady(true);
      } catch (error: unknown) {
        if (!mounted) return;
        setStorageError(error instanceof Error ? error.message : "Không mở được kho project trên thiết bị này.");
        setScreen("projects");
        setStorageReady(true);
      }
    }
    void loadWorkspace();
    return () => {
      mounted = false;
    };
  }, [screen]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast(null);
      setDeletedProject(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visibleProjects = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("vi");
    return query
      ? projects.filter((project) => project.title.toLocaleLowerCase("vi").includes(query))
      : projects;
  }, [projects, search]);

  async function createNewProject() {
    const project = makeProject();
    setSaveState("saving");
    try {
      await persistProject(project);
      setProjects((current) => [project, ...current]);
      selectProject(project);
      setScreen("workspace");
      setSaveState("saved");
      setStorageError(null);
    } catch (error: unknown) {
      setSaveState("error");
      setStorageError(error instanceof Error ? error.message : "Không lưu được project mới.");
    }
  }

  function goToVideoWorkspace() {
    const project = activeProjectRef.current ?? projects[0];
    if (project) {
      selectProject(project);
      setScreen("workspace");
      return;
    }
    void createNewProject();
  }

  function openProject(project: VideoProject) {
    selectProject(project);
    setSaveState("saved");
    setScreen("workspace");
  }


  async function updateProject(changes: Partial<VideoProject>) {
    const currentProject = activeProjectRef.current;
    if (!currentProject) return;
    const updatedProject = { ...currentProject, ...changes, updatedAt: Date.now() };
    activeProjectRef.current = updatedProject;
    setActiveProject(updatedProject);
    setSaveState("saving");
    try {
      await persistProject(updatedProject);
      if (activeProjectRef.current?.id === updatedProject.id) setActiveProject(activeProjectRef.current);
      setProjects((current) => [updatedProject, ...current.filter((item) => item.id !== updatedProject.id)]);
      setSaveState("saved");
      setStorageError(null);
    } catch (error: unknown) {
      setSaveState("error");
      setStorageError(error instanceof Error ? error.message : "Không lưu được thay đổi project.");
    }
  }



  function deleteProject(project: VideoProject) {
    setProjects((current) => current.filter((item) => item.id !== project.id));
    if (activeProject?.id === project.id) {
      selectProject(null);
      setScreen("projects");
    }
    setDeletedProject(project);
    setToast("Đã xóa “" + project.title + "”.");
    removeProject(project.id).catch((error: unknown) => {
      setStorageError(error instanceof Error ? error.message : "Không xóa được project.");
    });
  }

  function undoDelete() {
    if (!deletedProject) return;
    saveProject(deletedProject)
      .then(() => {
        setProjects((current) =>
          [deletedProject, ...current].sort((left, right) => right.updatedAt - left.updatedAt),
        );
        setDeletedProject(null);
        setToast("Đã khôi phục project.");
      })
      .catch((error: unknown) => {
        setStorageError(error instanceof Error ? error.message : "Không khôi phục được project.");
      });
  }

  const workspaceTopbar = activeProject ? (
    <header className="topbar">

              <div className="topbar-left">
                <h1 className="topbar-title">Video</h1>
                <span className="topbar-divider" aria-hidden="true" />
                <button className="project-switch" type="button" onClick={() => setScreen("projects")} title="Đổi dự án"><span>Dự án: <strong>{activeProject.title}</strong></span><Icon name="chevron" /></button>
                <span className={"save-indicator pill " + saveState}><span className="save-dot" />{saveState === "saving" ? "Đang lưu…" : saveState === "error" ? "Chưa lưu được" : "Đã lưu"}</span>
              </div>
              <div className="topbar-actions">
                <button className="export-button" type="button" disabled={!activeProject.scenes?.some((scene) => scene.video)} title={activeProject.scenes?.some((scene) => scene.video) ? "Ghép các video đã tạo thành MP4" : "Chưa có video được tạo."} onClick={() => setExportOpen(true)}><Icon name="upload" /> Xuất video</button>
              </div>
                </header>
  ) : null;

  return (
    <OpenAIChat.Provider value={request => { setAIStart(request); setScreen("ai"); }}>
    <ChatNotice />
    <ReminderScheduler />
    <AppLayout
      onGoAI={() => setScreen("ai")}
      onGoVideo={goToVideoWorkspace}
      onGoSettings={() => { setSettingsZalo(false); setScreen("settings"); }}
      onGoInbox={() => setScreen("inbox")}
      onGoContent={() => setScreen("content")}
      onGoSchedule={() => setScreen("schedule")}
      onGoSystem={() => setScreen("system")}
      current={screen === "ai" || screen === "settings" || screen === "inbox" || screen === "content" || screen === "schedule" || screen === "system" ? screen : "video"}
      agent={screen === "ai" || screen === "workspace" ? null : { screen, title: ({ inbox: "Hộp thư", settings: "Cài đặt", content: "Nội dung", system: "Máy của tôi", projects: "Video · Projects" } as Record<string, string>)[screen] ?? "Lumina Veyra" }}
      drawer={storageReady && screen === "workspace" && activeProject ? (
        <ChatDrawer>
          <Suspense fallback={<p role="status">Đang mở trợ lý…</p>}>
            <AIChatPanel key={activeProject.id} project={activeProject} onUpdate={updateProject} onOpenConnect={() => { setSettingsZalo(false); setScreen("settings"); }} />
          </Suspense>
        </ChatDrawer>
      ) : null}
    >
        {screen === "ai" || screen === "settings" || screen === "inbox" || screen === "content" || screen === "schedule" || screen === "system" ? null : screen !== "workspace" || !activeProject || !storageReady ? <header className="topbar">
            <>
              <div className="topbar-left"><h1 className="topbar-title">Video</h1><span className="topbar-divider" aria-hidden="true" /><strong className="topbar-sub">Projects</strong></div>
            </>
        </header> : null}

        {serviceError ? <div role="alert" className="storage-alert">{serviceError}</div> : null}
        {storageError ? <div className="storage-alert" role="alert"><span>{storageError}</span><button type="button" onClick={() => setStorageError(null)} aria-label="Đóng thông báo">×</button></div> : null}
        <Suspense fallback={<section className="loading-state" role="status">Đang tải…</section>}>
        <main className="inbox-page" hidden={screen !== "inbox"} style={screen !== "inbox" ? { display: "none" } : undefined}>
          <ZaloInbox visible={screen === "inbox"} onOpenSettings={() => { setSettingsZalo(true); setScreen("settings"); }} />
        </main>
        {screen === "inbox" ? null : screen === "ai" ? (
          <AIWorkspace initial={aiStart} consume={setAIStart} />
        ) : screen === "system" ? (
          <SystemPage />
        ) : screen === "schedule" ? (
          <CalendarPage onGoContent={() => setScreen("content")} />
        ) : screen === "content" ? (
          <PublishingWorkspace onOpenService={openService} />
        ) : screen === "settings" ? (
          <SettingsPage initialZalo={settingsZalo} onBack={() => setScreen("inbox")} onOpenService={openService} />
        ) : !storageReady ? (
          <section className="loading-state" aria-live="polite"><span className="loading-spinner" /><p>Đang mở projects trên thiết bị…</p></section>
        ) : screen === "projects" ? (
          <ProjectList projects={visibleProjects} total={projects.length} search={search} onSearch={setSearch} onNew={createNewProject} onOpen={openProject} onDelete={deleteProject} />
        ) : activeProject ? (
          <><ProjectWorkspace topbar={workspaceTopbar} project={activeProject} onUpdate={updateProject} />{exportOpen ? <ExportDialog project={activeProject} onClose={() => setExportOpen(false)} /> : null}</>
        ) : (
          <section className="loading-state"><p>Không tìm thấy project này.</p><button className="button button-primary" onClick={() => setScreen("projects")} type="button">Về projects</button></section>
        )}

        </Suspense>
      {toast ? <div className="toast" role="status"><span>{toast}</span>{deletedProject ? <button type="button" onClick={undoDelete}>Hoàn tác</button> : null}<button type="button" className="toast-close" onClick={() => { setToast(null); setDeletedProject(null); }} aria-label="Đóng">×</button></div> : null}
    </AppLayout>
    <ChatDock />
    </OpenAIChat.Provider>
  );
}

const ROLE_NAMES: Record<ReferenceRole, string> = { character: "Nhân vật", setting: "Bối cảnh", activity: "Hoạt động" };

function ProjectList({ projects, total, search, onSearch, onNew, onOpen, onDelete }: {
  projects: VideoProject[];
  total: number;
  search: string;
  onSearch: (value: string) => void;
  onNew: () => void;
  onOpen: (project: VideoProject) => void;
  onDelete: (project: VideoProject) => void;
}) {
  return (
    <main className="projects-page">
      <div className="projects-page-header"><div><div className="eyebrow">VIDEO WORKSPACE</div><h1>Projects</h1><p>Mở project đã lưu hoặc bắt đầu từ một kịch bản mới.</p></div><button className="button button-primary" type="button" onClick={onNew}><span aria-hidden="true">+</span> Project mới</button></div>
      <div className="projects-toolbar"><span><strong>{total}</strong> project</span><label className="search-box"><span aria-hidden="true">⌕</span><span className="sr-only">Tìm project</span><input type="search" value={search} onChange={(event) => onSearch(event.currentTarget.value)} placeholder="Tìm project" /></label></div>
      {projects.length ? (
        <div className="project-grid">{projects.map((project) => (
          <article className="project-card" key={project.id}>
            <button className="project-open" type="button" onClick={() => onOpen(project)}>
              <ProjectPlaceholder ratio={project.aspectRatio} image={project.referenceImage} />
              <span className="project-card-body">
                <span className="project-card-title-row"><span className="project-card-title">{project.title}</span><span className="project-type">AI PROJECT</span></span>
                <span className="project-meta"><span>{project.aspectRatio}</span><span>·</span><span>{project.batchSize} phiên bản</span><span>·</span><span>{formatDate(project.updatedAt)}</span></span>
                <span className="project-status"><span className="draft-icon" />{project.script ? "Kịch bản đã lưu" : project.brief ? "Brief đã lưu" : "Chưa có yêu cầu"}</span>
              </span>
            </button>
            <button className="project-menu-button" type="button" aria-label={"Xóa " + project.title} onClick={() => onDelete(project)} title="Xóa project · có thể hoàn tác">⋯</button>
          </article>
        ))}</div>
      ) : total > 0 ? (
        <div className="empty-search"><div className="empty-icon">⌕</div><h2>Không tìm thấy project</h2><p>Thử tìm bằng tên khác.</p><button className="text-button" type="button" onClick={() => onSearch("")}>Xóa tìm kiếm</button></div>
      ) : (
        <div className="empty-projects"><div className="empty-art" aria-hidden="true"><div className="empty-art-card back-card" /><div className="empty-art-card front-card"><span className="empty-play">▶</span><span className="empty-art-line line-one" /><span className="empty-art-line line-two" /></div><span className="empty-spark">✦</span></div><h2>Chưa có project nào</h2><p>Tạo project trước, sau đó nhập chủ đề, phong cách và yêu cầu video trong khung chat AI.</p><button className="button button-primary" type="button" onClick={onNew}>Tạo project đầu tiên <span aria-hidden="true">→</span></button></div>
      )}
    </main>
  );
}

function ProjectPlaceholder({ ratio, image }: { ratio: AspectRatio; image?: Blob }) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return <span className={"project-preview preview-" + ratio.replace(":", "-")}>{imageUrl ? <img src={imageUrl} alt="" /> : <span className="preview-empty-label">Chưa có video</span>}<span className="ratio-chip">{ratio}</span></span>;
}

function ProjectWorkspace({ topbar, project, onUpdate }: { topbar: ReactNode; project: VideoProject; onUpdate: (changes: Partial<VideoProject>) => Promise<void> }) {
  const assets = project.referenceAssets ?? [];
  const [configured, setConfigured] = useState(false);
  const [videoProvider, setVideoProvider] = useState<"openai" | "google">("google");
  const [busyScene, setBusyScene] = useState<string | null>(null);
  const [sceneError, setSceneError] = useState<{ id: string; message: string } | null>(null);
  const [errorPopup, setErrorPopup] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => { void genProviders().then((providers) => { setConfigured(providers.google || providers.openai); setVideoProvider(providers.openai ? "openai" : "google"); }); };
    refresh();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 5000);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, []);

  const scenesRef = useRef<SceneClip[]>(project.scenes ?? []);
  scenesRef.current = project.scenes ?? [];
  const [batch, setBatch] = useState(false);
  const stopBatch = useRef(false);

  async function generateAll() {
    if (batch || busyScene) return;
    setBatch(true);
    stopBatch.current = false;
    for (const { id } of scenesRef.current.filter((item) => !item.video)) {
      if (stopBatch.current) break;
      const ok = await generateScene(id, true);
      if (!ok) break;
    }
    setBatch(false);
  }

  async function uploadScene(sceneId: string, file: File) {
    if (!file.type.startsWith("video/")) { setErrorPopup("Tệp không phải video. Chọn tệp MP4 hoặc MOV."); return; }
    if (file.size > 80 * 1024 * 1024) { setErrorPopup("Video lớn hơn 80MB nên không xuất được. Chọn video nhỏ hơn."); return; }
    const next = scenesRef.current.map((item) => item.id === sceneId ? { ...item, video: file } : item);
    scenesRef.current = next;
    setSceneError(null);
    await onUpdate({ scenes: next });
  }

  async function generateScene(sceneId: string, inBatch = false): Promise<boolean> {
    const scene = scenesRef.current.find((item) => item.id === sceneId);
    if (!scene || (busyScene && !inBatch)) return false;
    setBusyScene(sceneId);
    setSceneError(null);
    const parts = [scene.description];
    if (project.style) parts.push(`Phong cách: ${project.style}.`);
    if (project.characterDescription) parts.push(`Nhân vật: ${project.characterDescription.slice(0, 600)}`);
    if (project.settingDescription) parts.push(`Bối cảnh: ${project.settingDescription.slice(0, 600)}`);
    try {
      const video = await generateMedia({ provider: videoProvider, kind: "video", prompt: parts.join("\n"), aspectRatio: videoRatio(project.aspectRatio), durationSeconds: scene.durationSeconds, refs: pickRefs(assets) });
      const next = scenesRef.current.map((item) => item.id === sceneId ? { ...item, video } : item);
      scenesRef.current = next;
      await onUpdate({ scenes: next });
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Tạo video không thành công.";
      setSceneError({ id: sceneId, message });
      setErrorPopup(message);
      return false;
    } finally {
      setBusyScene(null);
    }
  }

  return (
    <main className="creation-workspace">
      <div className="workspace-left">
        {topbar}
        <EditorWorkspace key={project.id} project={project} onUpdate={onUpdate} mediaPanel={<EditorMediaPanel assets={assets} scenes={project.scenes ?? []} roleNames={ROLE_NAMES} configured={configured} busyScene={busyScene} sceneError={sceneError} onGenerate={(id) => { void generateScene(id); }} batch={batch} onGenerateAll={() => { void generateAll(); }} onStopBatch={() => { stopBatch.current = true; }} onUpload={(id, file) => { void uploadScene(id, file); }} />} />
      </div>
      {errorPopup ? <div className="modal-backdrop" onClick={() => setErrorPopup(null)}><div className="error-popup" role="alertdialog" aria-modal="true" aria-label="Tạo video không thành công" onClick={(e) => e.stopPropagation()}><h2>Tạo video không thành công</h2><p>{errorPopup}</p><button type="button" className="bubble-action" autoFocus onClick={() => setErrorPopup(null)}>Đóng</button></div></div> : null}
    </main>
  );
}

function EditorMediaPanel({ assets, scenes, roleNames, configured, busyScene, sceneError, onGenerate, batch, onGenerateAll, onStopBatch, onUpload }: { assets: ReferenceAsset[]; scenes: SceneClip[]; roleNames: Record<ReferenceRole, string>; configured: boolean; busyScene: string | null; sceneError: { id: string; message: string } | null; onGenerate: (sceneId: string) => void; batch: boolean; onGenerateAll: () => void; onStopBatch: () => void; onUpload: (sceneId: string, file: File) => void }) {
  return <aside className="editor-side-panel editor-media-panel" aria-label="Media trong editor">
    <header><strong>Media</strong><span>{assets.length + scenes.length ? assets.length + scenes.length : "⋯"}</span></header>
    <button className="import-media" type="button" disabled title="Nhập media qua khung Chat AI (Ảnh tham chiếu)"><span aria-hidden="true">⇪</span><span className="import-media-label">Nhập media</span></button>
    {scenes.length ? <section className="scene-list" aria-label="Video cần tạo"><h3>Video cần tạo <span>{scenes.length}</span></h3>{scenes.some((item) => !item.video) ? <BatchBar pending={scenes.filter((item) => !item.video).length} configured={configured} batch={batch} onStart={onGenerateAll} onStop={onStopBatch} /> : null}{!configured && scenes.some((item) => !item.video) ? <p className="scene-key-notice">Nhập key OpenAI hoặc Google trong Kết nối AI để tạo video.</p> : null}<ol>{scenes.map((scene) => <SceneItem key={scene.id} scene={scene} configured={configured} busy={busyScene === scene.id} locked={!!busyScene} error={sceneError?.id === scene.id ? sceneError.message : null} onGenerate={() => onGenerate(scene.id)} onUpload={(file) => onUpload(scene.id, file)} />)}</ol></section> : null}
    {assets.length ? <div className="editor-media-list">{assets.map((asset) => <EditorMediaItem key={asset.id} asset={asset} roleName={roleNames[asset.role]} />)}</div> : scenes.length ? null : <div className="editor-side-empty"><span aria-hidden="true">▧</span><strong>Chưa có media</strong><p>Ảnh tải trong Chat AI sẽ xuất hiện ở đây.</p></div>}
  </aside>;
}

function BatchBar({ pending, configured, batch, onStart, onStop }: { pending: number; configured: boolean; batch: boolean; onStart: () => void; onStop: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (batch) return <div className="scene-confirm"><span>Đang tạo lần lượt các video còn lại…</span><div className="draft-actions"><button type="button" className="bubble-ghost" onClick={onStop}>Dừng sau video này</button></div></div>;
  if (confirming) return <div className="scene-confirm"><span>Tạo tự động {pending} video, lần lượt từng video. Việc này tính phí theo bảng giá của nhà cung cấp (OpenAI nếu có key, không thì Google) và gửi mô tả cho họ. Tiếp tục?</span><div className="draft-actions"><button type="button" className="bubble-action" onClick={() => { setConfirming(false); onStart(); }}>Xác nhận tạo tất cả</button><button type="button" className="bubble-ghost" onClick={() => setConfirming(false)}>Hủy</button></div></div>;
  return <button type="button" className="bubble-action" disabled={!configured} title={configured ? undefined : "Video cần key OpenAI hoặc Google trong Kết nối AI"} onClick={() => setConfirming(true)}>Tạo tất cả video ({pending})</button>;
}

function SceneItem({ scene, configured, busy, locked, error, onGenerate, onUpload }: { scene: SceneClip; configured: boolean; busy: boolean; locked: boolean; error: string | null; onGenerate: () => void; onUpload: (file: File) => void }) {
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  async function openGemini() {
    try { await navigator.clipboard.writeText(scene.description); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { /* clipboard unavailable */ }
    void invoke("open_gemini_window").catch(() => undefined);
  }
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!scene.video) { setUrl(null); return; }
    const next = URL.createObjectURL(scene.video);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [scene.video]);
  return <li className="scene-item"><div>
    <div className="scene-tile"><div className="scene-tile-label"><strong title={scene.title}>{scene.title}</strong><small>{scene.durationSeconds}s</small></div>
    {url ? <video className="scene-video" src={url} controls preload="metadata" aria-label={`Video ${scene.title}`} /> : <button type="button" className="scene-video-placeholder" disabled={locked || !configured} onClick={onGenerate} aria-label={`${error ? "Thử lại" : "Tạo"} video ${scene.title}`}>{busy ? <><span className="thinking-spinner" aria-hidden="true" />Đang tạo video…</> : error ? "Thử lại" : "Tạo video"}</button>}
    </div>
    <div className="scene-manual">
      <button type="button" className="scene-link" onClick={() => { void openGemini(); }} title="Sao chép mô tả cảnh và mở website Gemini để tự tạo video">{copied ? "Đã chép mô tả ✓" : "Mở Gemini"}</button>
      <button type="button" className="scene-link" onClick={() => fileRef.current?.click()} title="Chọn video đã tạo từ Gemini để dùng cho cảnh này">{url ? "Thay video" : "Tải video lên"}</button>
      <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onUpload(file); }} />
    </div>
  </div></li>;
}

function EditorMediaItem({ asset, roleName }: { asset: ReferenceAsset; roleName: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(asset.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset.data]);
  return <article className="editor-media-item"><div className="media-thumb">{url ? <img src={url} alt={`Media ${asset.name}`} /> : <span aria-hidden="true">▧</span>}<span className="media-kind" aria-hidden="true">▣</span></div><strong title={asset.name}>{asset.name}</strong><small>{roleName}</small></article>;
}
