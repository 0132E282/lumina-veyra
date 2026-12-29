import { StickerMarket } from '@/features/inbox/StickerMarket';
import { zaloStickerShop } from '@/features/zalo/Zalo';
import { OPEN_MARKET } from '@/features/inbox/stickers';
import { watchSchedules } from '@/features/chat/scheduleRunner';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { useAgentSlot, useAgentStage } from '@/features/agent/agent-context';
import { bubbleAction, bubbleGhost, confirmBox, spinner } from '@/features/chat/FormatPicker';
import { StyleGallery } from '@/features/chat/StyleGallery';
import { useVideoAgentContext, type VideoGenerator } from '@/features/chat/useVideoAgentContext';
import { styleDirection, validFont, VIDEO_FONTS, VIDEO_STYLES } from '@/features/chat/video-styles';
import { frameFromVideo, ReferenceImages } from '@/features/chat/VideoSetup';
import { IdentityGate } from '@/features/identity/IdentityGate';
import { OpenAIChat, type AIStart } from '@/features/inbox/ai-sources';
import { ChatDock } from '@/features/inbox/ChatDock';
import { ChatNotice } from '@/features/inbox/ChatNotice';
import { OPEN_CONVERSATION_EVENT } from '@/features/inbox/open-conversation';
import { ReminderScheduler } from '@/features/inbox/Reminders';
import {
  generateMedia,
  generateRemotionVideo,
  genProviders,
  pickRefs,
  REMOTION_PHASE_LABEL,
  remotionProviders,
  videoRatio,
  type RemotionPhase,
  type RemotionProviders,
  type VideoEngine,
} from '@/features/media/gen';
import { ZaloInbox } from '@/features/zalo/Zalo';
import { AppLayout } from '@/layouts/AppLayout';
import {
  listProjects,
  removeProject,
  saveProject,
  type AspectRatio,
  type ReferenceAsset,
  type ReferenceRole,
  type SceneClip,
  type VideoProject,
} from '@/project';
import { buildPrompt } from '@/prompts/build';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const AIWorkspace = lazy(() => import('@/features/chat/AIWorkspace'));
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((message) => ({ default: message.SettingsPage })),
);
const PublishingWorkspace = lazy(() =>
  import('@/features/publishing/PublishingWorkspace').then((message) => ({ default: message.PublishingWorkspace })),
);
const SystemPage = lazy(() =>
  import('@/features/system/SystemPage').then((message) => ({ default: message.SystemPage })),
);
const CalendarPage = lazy(() =>
  import('@/features/calendar/CalendarPage').then((message) => ({ default: message.CalendarPage })),
);
const EditorWorkspace = lazy(() =>
  import('@/features/editor/EditorWorkspace').then((message) => ({ default: message.EditorWorkspace })),
);
const ExportDialog = lazy(() =>
  import('@/features/media/ExportDialog').then((message) => ({ default: message.ExportDialog })),
);

type Screen = 'ai' | 'projects' | 'workspace' | 'settings' | 'inbox' | 'content' | 'schedule' | 'system' | 'shopping';
type SaveState = 'saved' | 'saving' | 'error';

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(timestamp);
}

const isUnusedProject = (project: VideoProject) =>
  !project.script &&
  !project.brief &&
  !project.scenes?.length &&
  !project.referenceAssets?.length &&
  !project.characterDescription &&
  !project.settingDescription;

function sceneProgress(scenes: SceneClip[]) {
  const made = scenes.filter((scene) => scene.video).length;
  return `${scenes.length} video${made ? ` (${made} đã tạo)` : ''}`;
}

function projectProgress(project: VideoProject): string {
  const parts: string[] = [];
  if (project.scenes?.length) parts.push(sceneProgress(project.scenes));
  if (project.script) parts.push('kịch bản');
  if (project.characterDescription || project.referenceAssets?.some((asset) => asset.role === 'character'))
    parts.push('nhân vật');
  if (project.settingDescription || project.referenceAssets?.some((asset) => asset.role === 'setting'))
    parts.push('bối cảnh');
  return parts.join(' · ') || (project.brief ? 'Brief đã lưu' : 'Chưa có yêu cầu');
}

const VOICES = [{ value: 'Linh', label: 'Linh (tiếng Việt)' }];
/** Giọng lồng tiếng đang dùng: mặc định Linh, "off" là tắt. */
const activeVoice = (project: VideoProject): string =>
  project.voice === 'off' ? '' : project.voice || VOICES[0]!.value;

function makeProject(title = 'Project video mới'): VideoProject {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title,
    script: '',
    aspectRatio: '9:16',
    batchSize: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  return (
    <IdentityGate>
      <MainApp />
    </IdentityGate>
  );
}

function MainApp() {
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [activeProject, setActiveProject] = useState<VideoProject | null>(null);
  const activeProjectRef = useRef<VideoProject | null>(null);
  const projectSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const [aiStart, setAIStart] = useState<AIStart | null>(null);
  const [screen, setScreen] = useState<Screen>('inbox');
  // Chat AI mở rồi thì giữ nguyên khi chuyển màn: câu đang trả lời không bị dừng.
  const [aiSeen, setAiSeen] = useState(false);
  if (screen === 'ai' && !aiSeen) setAiSeen(true);
  // Bấm thẻ thông báo tin mới: về màn hộp thư; hộp thư tự chọn đúng hội thoại.
  useEffect(() => {
    const goInbox = () => setScreen('inbox');
    window.addEventListener(OPEN_CONVERSATION_EVENT, goInbox);
    return () => window.removeEventListener(OPEN_CONVERSATION_EVENT, goInbox);
  }, []);
  const [settingsZalo, setSettingsZalo] = useState(false);
  const [search, setSearch] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [serviceError, setServiceError] = useState('');
  function openAIChat() {
    setScreen('ai');
  }
  function openService(event: React.MouseEvent<HTMLAnchorElement>, service: string) {
    if (!isTauri()) return;
    event.preventDefault();
    setServiceError('');
    void invoke('open_personal_service', { service }).catch(() =>
      setServiceError('Không mở được trình duyệt. Hãy mở dịch vụ thủ công.'),
    );
  }
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => watchSchedules(), []);
  useEffect(() => {
    const open = () => setScreen('shopping');
    window.addEventListener(OPEN_MARKET, open);
    return () => window.removeEventListener(OPEN_MARKET, open);
  }, []);
  const [deletedProject, setDeletedProject] = useState<VideoProject | null>(null);

  function selectProject(project: VideoProject | null) {
    activeProjectRef.current = project;
    setActiveProject(project);
  }

  function persistProject(project: VideoProject): Promise<void> {
    const write = projectSaveQueue.current.then(() => saveProject(project));
    projectSaveQueue.current = write.catch(() => {});
    return write;
  }

  useEffect(() => {
    if (screen !== 'workspace' && screen !== 'projects') return;
    let mounted = true;
    async function loadWorkspace() {
      try {
        const items = await listProjects();
        if (!mounted) return;
        // Mở project đã làm gần nhất; project trống (mới tạo) không được chen lên trước.
        let currentProject = items.find((item) => !isUnusedProject(item)) ?? items[0];
        if (!currentProject) {
          currentProject = makeProject();
          await saveProject(currentProject);
          items.push(currentProject);
        }
        if (!mounted) return;
        setProjects(items);
        selectProject(currentProject);
        setStorageReady(true);
      } catch (error) {
        if (!mounted) return;
        setStorageError(error instanceof Error ? error.message : 'Không mở được kho project trên thiết bị này.');
        setScreen('projects');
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
    const query = search.trim().toLocaleLowerCase('vi');
    return query ? projects.filter((project) => project.title.toLocaleLowerCase('vi').includes(query)) : projects;
  }, [projects, search]);

  async function createNewProject() {
    // Đã có project trống chưa dùng thì mở lại nó, không tạo thêm project trống.
    const unused = projects.find(isUnusedProject);
    if (unused) {
      selectProject(unused);
      setScreen('workspace');
      return;
    }
    const project = makeProject();
    setSaveState('saving');
    try {
      await persistProject(project);
      setProjects((current) => [project, ...current]);
      selectProject(project);
      setScreen('workspace');
      setSaveState('saved');
      setStorageError(null);
    } catch (error) {
      setSaveState('error');
      setStorageError(error instanceof Error ? error.message : 'Không lưu được project mới.');
    }
  }

  function goToVideoWorkspace() {
    const project = activeProjectRef.current ?? projects[0];
    if (project) {
      selectProject(project);
      setScreen('workspace');
      return;
    }
    void createNewProject();
  }

  function openProject(project: VideoProject) {
    selectProject(project);
    setSaveState('saved');
    setScreen('workspace');
  }

  async function updateProject(changes: Partial<VideoProject>) {
    const currentProject = activeProjectRef.current;
    if (!currentProject) return;
    const updatedProject = { ...currentProject, ...changes, updatedAt: Date.now() };
    for (const field of ['audience', 'style', 'font', 'voice'] as const) {
      if (changes[field] === '') delete updatedProject[field];
    }
    activeProjectRef.current = updatedProject;
    setActiveProject(updatedProject);
    setSaveState('saving');
    try {
      await persistProject(updatedProject);
      if (activeProjectRef.current?.id === updatedProject.id) setActiveProject(activeProjectRef.current);
      setProjects((current) => [updatedProject, ...current.filter((item) => item.id !== updatedProject.id)]);
      setSaveState('saved');
      setStorageError(null);
    } catch (error) {
      setSaveState('error');
      setStorageError(error instanceof Error ? error.message : 'Không lưu được thay đổi project.');
    }
  }

  function deleteProject(project: VideoProject) {
    setProjects((current) => current.filter((item) => item.id !== project.id));
    if (activeProject?.id === project.id) {
      selectProject(null);
      setScreen('projects');
    }
    setDeletedProject(project);
    setToast('Đã xóa “' + project.title + '”.');
    removeProject(project.id).catch((error: Error | string) => {
      setStorageError(error instanceof Error ? error.message : 'Không xóa được project.');
    });
  }

  function undoDelete() {
    if (!deletedProject) return;
    saveProject(deletedProject)
      .then(() => {
        setProjects((current) => [deletedProject, ...current].sort((left, right) => right.updatedAt - left.updatedAt));
        setDeletedProject(null);
        setToast('Đã khôi phục project.');
      })
      .catch((error: Error | string) => {
        setStorageError(error instanceof Error ? error.message : 'Không khôi phục được project.');
      });
  }

  const workspaceTopbar = activeProject ? (
    <header className={topbarBase + ' h-[60px] min-h-[60px] flex-none flex-nowrap gap-2.5 overflow-hidden px-4'}>
      <div className="flex min-w-0 flex-[1_1_auto] flex-nowrap items-center gap-3">
        <h1 className="m-0 text-[22px] font-bold tracking-[-.5px] whitespace-nowrap text-(--ink)">Video</h1>
        <span className="h-[26px] w-px bg-(--line) @max-[860px]:hidden" aria-hidden="true" />
        <button
          className="flex min-w-[110px] flex-[0_1_auto] cursor-pointer items-center gap-2.5 border-0 bg-transparent text-sm text-(--ink) [&>span:first-child]:min-w-0 [&>span:first-child]:truncate [&_strong]:inline-block [&_strong]:max-w-[160px] [&_strong]:truncate [&_strong]:align-bottom [&_strong]:font-semibold @max-[700px]:[&_strong]:max-w-[110px] [&_svg]:size-4 [&_svg]:text-[#6b7383]"
          type="button"
          onClick={() => setScreen('projects')}
          title="Đổi dự án"
        >
          <span>
            Dự án: <strong>{activeProject.title}</strong>
          </span>
          <Icon name="chevron" />
        </button>
        {renderProjectStatus(saveState)}
      </div>
      <div className="flex flex-none flex-nowrap items-center gap-2">
        <button
          className="inline-flex h-[38px] items-center gap-2 rounded-[9px] border-0 bg-(--blue) px-4 text-sm font-semibold whitespace-nowrap text-white disabled:bg-[#7aa2ee]"
          type="button"
          disabled={!activeProject.scenes?.some((scene) => scene.video)}
          title={
            activeProject.scenes?.some((scene) => scene.video)
              ? 'Ghép các video đã tạo thành MP4'
              : 'Chưa có video được tạo.'
          }
          onClick={() => setExportOpen(true)}
        >
          <Icon name="upload" /> Xuất video
        </button>
      </div>
    </header>
  ) : null;

  function renderVideoScreen() {
    return !storageReady ? (
      <section className={loadingState} aria-live="polite">
        <span className="size-[21px] animate-spin rounded-full border-2 border-[#dfe4dc] border-t-[#546c58] [animation-duration:.8s]" />
        <p>Đang mở projects trên thiết bị…</p>
      </section>
    ) : screen === 'projects' ? (
      <ProjectList
        projects={visibleProjects}
        total={projects.length}
        search={search}
        onSearch={setSearch}
        onNew={createNewProject}
        onOpen={openProject}
        onDelete={deleteProject}
      />
    ) : activeProject ? (
      <>
        <ProjectWorkspace topbar={workspaceTopbar} project={activeProject} onUpdate={updateProject} />
        {exportOpen ? <ExportDialog project={activeProject} onClose={() => setExportOpen(false)} /> : null}
      </>
    ) : (
      <section className={loadingState}>
        <p>Không tìm thấy project này.</p>
        <button
          className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-(--blue) bg-(--blue) px-5 text-base leading-tight font-[650] text-white hover:bg-(--blue-dark) dark:bg-(--blue-dark)"
          onClick={() => setScreen('projects')}
          type="button"
        >
          Về projects
        </button>
      </section>
    );
  }
  const screens = {
    inbox: () => null,
    ai: () => null,
    shopping: () => <StickerMarket api={zaloStickerShop} />,
    system: () => <SystemPage />,
    schedule: () => <CalendarPage onGoContent={() => setScreen('content')} />,
    content: () => <PublishingWorkspace onOpenService={openService} />,
    settings: () => <SettingsPage initialZalo={settingsZalo} onOpenService={openService} />,
    projects: renderVideoScreen,
    workspace: renderVideoScreen,
  };

  function renderAppAlerts() {
    return (
      <>
        {serviceError ? (
          <div role="alert" className={storageAlert}>
            {serviceError}
          </div>
        ) : null}
        {storageError ? (
          <div className={storageAlert} role="alert">
            <span>{storageError}</span>
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent text-[15px] text-inherit"
              onClick={() => setStorageError(null)}
              aria-label="Đóng thông báo"
            >
              ×
            </button>
          </div>
        ) : null}
      </>
    );
  }

  function renderProjectToast() {
    return toast ? (
      <div
        className="fixed bottom-5 left-1/2 z-10 flex min-h-10 -translate-x-1/2 items-center gap-3.5 rounded-lg border border-[#d7ded5] bg-white py-0 pr-[11px] pl-[13px] text-[8px] text-[#414941] shadow-[0_8px_28px_rgba(25,35,28,.13)] max-[560px]:right-[7px] max-[560px]:left-[7px] max-[560px]:translate-x-0 max-[560px]:justify-between max-[560px]:gap-1.5 max-[560px]:text-[7px] max-[560px]:[&>span]:flex-1"
        role="status"
      >
        <span>{toast}</span>
        {deletedProject ? (
          <button type="button" className={toastButton} onClick={undoDelete}>
            Hoàn tác
          </button>
        ) : null}
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent text-[15px] font-normal text-[#8b928a]"
          onClick={() => {
            setToast(null);
            setDeletedProject(null);
          }}
          aria-label="Đóng"
        >
          ×
        </button>
      </div>
    ) : null;
  }

  return (
    <OpenAIChat.Provider
      value={(request) => {
        setAIStart(request);
        openAIChat();
      }}
    >
      <ChatNotice />
      <ReminderScheduler />
      <AppLayout
        onNavigate={{
          ai: openAIChat,
          video: goToVideoWorkspace,
          settings: () => {
            setSettingsZalo(false);
            setScreen('settings');
          },
          inbox: () => setScreen('inbox'),
          content: () => setScreen('content'),
          schedule: () => setScreen('schedule'),
          system: () => setScreen('system'),
          shopping: () => setScreen('shopping'),
        }}
        current={screen === 'workspace' || screen === 'projects' ? 'video' : screen}
        agent={
          screen === 'ai'
            ? null
            : {
                screen,
                title:
                  (
                    {
                      inbox: 'Hộp thư',
                      settings: 'Cài đặt',
                      content: 'Nội dung',
                      system: 'Máy của tôi',
                      shopping: 'Marketplace',
                      workspace: 'Video',
                      projects: 'Video · Projects',
                    } as Record<string, string>
                  )[screen] ?? 'Lumina Veyra',
              }
        }
      >
        {screen === 'projects' || (screen === 'workspace' && (!activeProject || !storageReady)) ? (
          <header
            className={
              topbarBase + ' h-[60px] min-h-[60px] gap-3.5 px-5 max-[900px]:flex-wrap max-[900px]:px-3 max-[900px]:py-2'
            }
          >
            <>
              <div className="flex min-w-0 items-center gap-3.5">
                <h1 className="m-0 text-[26px] font-bold tracking-[-.5px] text-(--ink) max-[1240px]:text-[22px]">
                  Video
                </h1>
                <span className="h-[26px] w-px bg-(--line)" aria-hidden="true" />
                <strong className="text-[15px] font-semibold text-[#4a5160]">Projects</strong>
              </div>
            </>
          </header>
        ) : null}

        {renderAppAlerts()}
        <Suspense
          fallback={
            <section className={loadingState} role="status">
              Đang tải…
            </section>
          }
        >
          <main
            className="box-border h-screen min-h-0 w-full bg-white p-0 max-[920px]:h-auto max-[920px]:min-h-screen dark:bg-(--base) dark:text-(--ink)"
            hidden={screen !== 'inbox'}
            {...(screen !== 'inbox' && { style: { display: 'none' } })}
          >
            <ZaloInbox
              visible={screen === 'inbox'}
              onOpenSettings={() => {
                setSettingsZalo(true);
                setScreen('settings');
              }}
            />
          </main>
          {aiSeen && (
            <div className="contents" {...(screen !== 'ai' && { style: { display: 'none' } })}>
              <AIWorkspace initial={aiStart} consume={() => setAIStart(null)} />
            </div>
          )}
          {screens[screen]()}
        </Suspense>
        {renderProjectToast()}
      </AppLayout>
      <ChatDock />
    </OpenAIChat.Provider>
  );
}

// Lớp Tailwind dùng lặp lại trong file này.
const loadingState =
  'flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center text-base leading-normal text-[#475467] dark:bg-(--base) dark:text-(--ink)';
const scrollThin =
  '[scrollbar-width:thin] [scrollbar-color:#cfd5e1_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-lg [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-[#cfd5e1] [&::-webkit-scrollbar-thumb]:bg-clip-content';
const topbarBase =
  'flex items-center justify-between border-b border-(--line) bg-white shadow-none dark:bg-(--surface) dark:text-(--ink)';
const emptyBox = 'flex flex-col items-center px-5 py-[78px] text-center max-[560px]:pt-[55px]';
const emptyTitle = 'mx-0 mt-0 mb-1.5 text-lg text-[#364037] dark:text-(--ink)';
const emptyText = 'mx-0 mt-0 mb-[15px] max-w-[380px] text-sm leading-[1.6] text-[#858c84]';
const artCard = 'absolute h-[63px] w-[55px] rounded-lg border border-[#d7ded5]';
const sceneTile = 'mt-0 block aspect-square w-full rounded-lg bg-black object-contain';
const tileText = 'm-0 block rounded-[5px] bg-[rgba(25,30,45,.72)] px-1.5 py-[3px] text-[10px] leading-[1.3] text-white';
const storageAlert =
  'relative z-4 mx-4 mt-[9px] mb-0 flex justify-between gap-3.5 rounded-[7px] border border-[#ebc9c9] bg-[#fff3f3] px-[11px] py-2 text-[8px] text-[#812d35]';
const toastButton = 'cursor-pointer border-0 bg-transparent text-[8px] font-bold text-[#3c6146]';
const ENGINE_LABEL: Record<VideoEngine, string> = {
  claude: 'Remotion · Claude',
  codex: 'Remotion · Codex',
  api: 'API video (Google/OpenAI)',
};
const ROLE_NAMES: Record<ReferenceRole, string> = { character: 'Nhân vật', setting: 'Bối cảnh', activity: 'Hoạt động' };

function renderProjectStatus(saveState: string) {
  return (
    <span className="flex h-8 flex-none items-center gap-1.5 rounded-lg border border-(--line) bg-white px-2.5 py-[5px] text-[13px] whitespace-nowrap text-[#1d2433] @max-[700px]:gap-0 @max-[700px]:p-2 @max-[700px]:text-[0px]">
      <span
        className={
          'size-[9px] rounded-full ' +
          (saveState === 'saving' ? 'bg-[#bd8b45]' : saveState === 'error' ? 'bg-(--danger)' : 'bg-[#25a45b]')
        }
      />
      {saveState === 'saving' ? 'Đang lưu…' : saveState === 'error' ? 'Chưa lưu được' : 'Đã lưu'}
    </span>
  );
}

function ProjectMenu({ title, onOpen, onDelete }: { title: string; onOpen: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false);
        return;
      }
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const item =
    'block w-full cursor-pointer border-0 bg-transparent px-3 py-1.5 text-left text-[13px] text-(--ink) hover:bg-(--raised)';
  return (
    <div ref={rootRef} className="absolute top-2.5 right-2.5">
      <button
        className={
          'size-[30px] cursor-pointer rounded-lg border border-[rgba(255,255,255,.85)] bg-[rgba(255,255,255,.93)] text-base font-bold text-[#636b63] focus-visible:opacity-100 max-[560px]:opacity-100 ' +
          (open ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')
        }
        type="button"
        aria-label={'Tùy chọn ' + title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        ⋯
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute top-[34px] right-0 z-10 min-w-[150px] overflow-hidden rounded-lg border border-(--line) bg-(--surface) py-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onOpen();
            }}
          >
            Mở project
          </button>
          <button
            type="button"
            role="menuitem"
            className={item + ' text-[#b3261e]!'}
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            Xóa project
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ProjectList({
  projects,
  total,
  search,
  onSearch,
  onNew,
  onOpen,
  onDelete,
}: {
  projects: VideoProject[];
  total: number;
  search: string;
  onSearch: (value: string) => void;
  onNew: () => void;
  onOpen: (project: VideoProject) => void;
  onDelete: (project: VideoProject) => void;
}) {
  return (
    <main className="mx-0 min-h-[calc(100vh-64px)] w-[min(100%,1240px)] px-8 pt-8 pb-14 max-[560px]:px-3.5 max-[560px]:pt-6 max-[560px]:pb-10 dark:bg-(--base) dark:text-(--ink)">
      <div className="flex items-center justify-between gap-[18px]">
        <div>
          <div className="text-[11px] font-bold tracking-[1.2px] text-[#7b8494]">VIDEO WORKSPACE</div>
          <h1 className="mx-0 mt-1.5 mb-1 text-[30px] tracking-[-.6px] text-(--ink)">Projects</h1>
          <p className="m-0 text-sm text-[#6b7383] max-[560px]:max-w-[175px] max-[560px]:leading-normal">
            Mở project đã lưu hoặc bắt đầu từ một kịch bản mới.
          </p>
        </div>
        <button className={ui.btnPrimary + ' rounded-[9px]!'} type="button" onClick={onNew}>
          <span aria-hidden="true">+</span> Project mới
        </button>
      </div>
      <div className="mt-[26px] mb-[18px] flex items-center justify-between border-b border-(--line) pb-3.5 text-[13px] text-[#6b7383]">
        <span>
          <strong className="text-sm text-(--ink)">{total}</strong> project
        </span>
        <label className="flex h-[38px] w-[260px] items-center gap-2 rounded-[9px] border border-(--line) bg-white px-3 text-[#929790] max-[560px]:w-full dark:bg-(--surface) dark:text-(--ink)">
          <span className="text-lg leading-none text-[#7b8494]" aria-hidden="true">
            ⌕
          </span>
          <span className="sr-only">Tìm project</span>
          <input
            className="w-full min-w-0 border-0 bg-transparent text-sm text-[#333] outline-0! dark:bg-(--raised) dark:text-(--ink)"
            type="search"
            value={search}
            onChange={(event) => onSearch(event.currentTarget.value)}
            placeholder="Tìm project"
          />
        </label>
      </div>
      {projects.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-[18px]">
          {projects.map((project) => (
            <article
              className="group relative min-w-0 overflow-hidden rounded-xl border border-(--line) bg-white shadow-[var(--shadow)] transition-[transform,border-color,box-shadow] duration-160 hover:-translate-y-0.5 hover:border-(--blue-line) hover:shadow-[0_10px_26px_rgba(26,98,232,.1)] dark:bg-(--surface) dark:text-(--ink) dark:hover:border-(--line)"
              key={project.id}
            >
              <button
                className="block w-full cursor-pointer border-0 bg-transparent p-0 text-left"
                type="button"
                onClick={() => onOpen(project)}
              >
                <ProjectPlaceholder ratio={project.aspectRatio} image={project.referenceImage} />
                <span className="block px-4 pt-3.5 pb-4">
                  <span className="flex items-center justify-between gap-2.5 max-[560px]:flex-col max-[560px]:items-start">
                    <span className="overflow-hidden text-[15px] font-[650] text-ellipsis whitespace-nowrap text-(--ink)">
                      {project.title}
                    </span>
                    <span className="flex-none rounded-full bg-(--blue-soft) px-[9px] py-[3px] text-[10.5px] font-bold tracking-[.6px] text-(--blue)">
                      AI PROJECT
                    </span>
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5 text-[12.5px] text-[#7b8494]">
                    <span>{project.aspectRatio}</span>
                    <span>·</span>
                    <span>{project.batchSize} phiên bản</span>
                    <span>·</span>
                    <span>{formatDate(project.updatedAt)}</span>
                  </span>
                  <span className="mt-2.5 flex items-center gap-2 text-[12.5px] text-[#5d6575]">
                    <span className="size-1.5 rounded-xs border-[1.5px] border-[#b39255]" />
                    {projectProgress(project)}
                  </span>
                </span>
              </button>
              <ProjectMenu title={project.title} onOpen={() => onOpen(project)} onDelete={() => onDelete(project)} />
            </article>
          ))}
        </div>
      ) : total > 0 ? (
        <div className={emptyBox}>
          <div className="mb-2 text-[22px] text-[#859481]">⌕</div>
          <h2 className={emptyTitle}>Không tìm thấy project</h2>
          <p className={emptyText}>Thử tìm bằng tên khác.</p>
          <button type="button" onClick={() => onSearch('')}>
            Xóa tìm kiếm
          </button>
        </div>
      ) : (
        <div className={emptyBox}>
          <div className="relative mb-[18px] h-[72px] w-[92px]" aria-hidden="true">
            <div className={artCard + ' top-0.5 right-[5px] rotate-9 bg-[#e6ece4]'} />
            <div
              className={
                artCard +
                ' top-2 left-[13px] flex -rotate-7 flex-col items-center justify-center gap-1.5 bg-white shadow-[0_7px_16px_rgba(43,60,47,.08)]'
              }
            >
              <span className="grid size-[21px] place-items-center rounded-full bg-[#677d6b] pl-px text-[7px] text-white">
                ▶
              </span>
              <span className="h-[3px] w-[27px] rounded-[5px] bg-[#e5e8e2]" />
              <span className="h-[3px] w-[19px] rounded-[5px] bg-[#e5e8e2]" />
            </div>
            <span className="absolute -top-px left-0 text-xs text-[#a5b39e]">✦</span>
          </div>
          <h2 className={emptyTitle}>Chưa có project nào</h2>
          <p className={emptyText}>
            Tạo project trước, sau đó nhập chủ đề, phong cách và yêu cầu video trong khung chat AI.
          </p>
          <button className={ui.btnPrimary + ' rounded-[9px]!'} type="button" onClick={onNew}>
            Tạo project đầu tiên <span aria-hidden="true">→</span>
          </button>
        </div>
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
  return (
    <span className="relative flex min-h-[180px] items-center justify-center overflow-hidden bg-[#eceff4]">
      {imageUrl ? (
        <img className="absolute inset-0 size-full object-cover" src={imageUrl} alt="" />
      ) : (
        <span className="text-[13px] text-[#8a91a0]">Chưa có video</span>
      )}
      <span className="absolute right-2.5 bottom-2.5 rounded-md bg-[rgba(255,255,255,.86)] px-2 py-1 text-[11px] font-bold text-[#596658]">
        {ratio}
      </span>
    </span>
  );
}

function enabledAgent(remotion: RemotionProviders, preferred: VideoEngine): 'claude' | 'codex' | null {
  if (!remotion.node) return null;
  if (remotion.codex && (preferred !== 'claude' || !remotion.claude)) return 'codex';
  return remotion.claude ? 'claude' : null;
}

function videoEngines(remotion: RemotionProviders, apiConfigured: boolean, preferredEngine: VideoEngine) {
  const engines = [
    ...(remotion.node && remotion.codex ? ['codex' as const] : []),
    ...(remotion.node && remotion.claude ? ['claude' as const] : []),
    ...(apiConfigured ? ['api' as const] : []),
  ];
  const engine: VideoEngine | null = engines.includes(preferredEngine) ? preferredEngine : (engines[0] ?? null);
  const configured = engine !== null;
  // "Tạo video cho các cảnh" of the Agent always goes through Remotion (an agent writes each scene, then it is rendered).
  const remotionAgent = enabledAgent(remotion, preferredEngine);
  return { engines, engine, configured, remotionAgent };
}

function ProjectWorkspace({
  topbar,
  project,
  onUpdate,
}: {
  topbar: ReactNode;
  project: VideoProject;
  onUpdate: (changes: Partial<VideoProject>) => Promise<void>;
}) {
  const assets = project.referenceAssets ?? [];
  const generator = useRef<VideoGenerator>({ ready: false, start: () => {} });
  const drawer = useRef<(role: 'character' | 'setting') => Promise<string>>(async () => '');
  const latestProject = useRef(project);
  latestProject.current = project;
  const [drawing, setDrawing] = useState<string | null>(null);
  // The video setup lives in the Agent chat panel, above the message box, not in the Media panel.
  const agentSlot = useAgentSlot();
  const agentStage = useAgentStage();
  const refsStage = agentStage === 'Tạo nhân vật' || agentStage === 'Tạo bối cảnh';
  const showRefs = refsStage;
  const showStyles = agentStage === 'Viết kịch bản';
  useVideoAgentContext(project, onUpdate, generator, drawer);
  const [apiConfigured, setApiConfigured] = useState(false);
  const [videoProvider, setVideoProvider] = useState<'openai' | 'google'>('google');
  const [remotion, setRemotion] = useState<RemotionProviders>({ claude: false, codex: false, node: false });
  const [preferredEngine, setPreferredEngine] = useState<VideoEngine>(
    () => (localStorage.getItem('lumina.videoEngine') as VideoEngine | null) ?? 'codex',
  );
  const [phase, setPhase] = useState<RemotionPhase | null>(null);
  const [busyScene, setBusyScene] = useState<string | null>(null);
  const [sceneError, setSceneError] = useState<{ id: string; message: string } | null>(null);
  const [errorPopup, setErrorPopup] = useState<string | null>(null);
  // Remotion cần Node.js và ít nhất một agent (Claude hoặc Codex) đã cài trên máy.
  const { engines, engine, configured, remotionAgent } = videoEngines(remotion, apiConfigured, preferredEngine);
  const forcedAgent = useRef<'claude' | 'codex' | null>(null);
  function chooseEngine(next: VideoEngine) {
    setPreferredEngine(next);
    localStorage.setItem('lumina.videoEngine', next);
  }
  useEffect(() => {
    const refresh = () => {
      void genProviders().then((providers) => {
        setApiConfigured(providers.google || providers.openai);
        setVideoProvider(providers.openai ? 'openai' : 'google');
      });
      void remotionProviders().then(setRemotion);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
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
    forcedAgent.current = null;
  }

  generator.current = {
    ready: remotionAgent !== null,
    start: () => {
      forcedAgent.current = remotionAgent;
      void generateAll();
    },
  };

  // Vẽ ảnh nhân vật/bối cảnh theo phong cách đã chọn (agent dựng một khung tĩnh, app chụp khung đó) và lưu làm ảnh tham chiếu cho mọi video.
  drawer.current = async (role) => {
    const current = latestProject.current;
    if ((current.referenceAssets ?? []).some((asset) => asset.role === role)) return '';
    const agent = forcedAgent.current ?? remotionAgent;
    if (!agent) return '';
    const roles = {
      character: { profile: current.characterDescription, name: 'nhân vật' },
      setting: { profile: current.settingDescription, name: 'bối cảnh' },
    };
    const { profile, name } = roles[role];
    setDrawing(`Đang vẽ ${name}`);
    try {
      const video = await generateRemotionVideo({
        agent,
        description: await buildPrompt({ kind: 'scene_still', role, profile, brief: current.brief }),
        aspectRatio: current.aspectRatio,
        durationSeconds: 2,
        style: styleDirection(current.style),
        ...(validFont(current.font) ? { font: current.font } : {}),
        onPhase: setPhase,
      });
      const blob = await frameFromVideo(video);
      const asset: ReferenceAsset = {
        id: crypto.randomUUID(),
        name: `ve-${role}-${Date.now()}.jpg`,
        type: blob.type || 'image/jpeg',
        role,
        data: blob,
      };
      await onUpdate({ referenceAssets: [...(latestProject.current.referenceAssets ?? []), asset] });
      return '';
    } catch (failure) {
      return failure instanceof Error ? `Không vẽ được ${name}: ${failure.message}` : `Không vẽ được ${name}.`;
    } finally {
      setDrawing(null);
    }
  };

  async function editScene(
    sceneId: string,
    changes: Pick<SceneClip, 'title' | 'description' | 'durationSeconds' | 'narration'>,
    regenerate: boolean,
  ) {
    const next = scenesRef.current.map((item) => (item.id === sceneId ? { ...item, ...changes } : item));
    scenesRef.current = next;
    await onUpdate({ scenes: next });
    if (regenerate) void generateScene(sceneId);
  }

  async function deleteScene(sceneId: string) {
    if (busyScene === sceneId) return;
    const next = scenesRef.current.filter((item) => item.id !== sceneId);
    scenesRef.current = next;
    if (sceneError?.id === sceneId) setSceneError(null);
    await onUpdate({ scenes: next });
  }

  async function clearVideos() {
    if (busyScene || batch) return;
    const next = scenesRef.current.map(({ video: _video, ...scene }) => scene);
    scenesRef.current = next;
    setSceneError(null);
    await onUpdate({ scenes: next });
  }

  async function renderScene(scene: SceneClip, description: string) {
    const agent = forcedAgent.current ?? (engine === 'claude' || engine === 'codex' ? engine : null);
    return agent
      ? await generateRemotionVideo({
          agent,
          description,
          aspectRatio: project.aspectRatio,
          durationSeconds: scene.durationSeconds,
          references: project.referenceAssets ?? [],
          style: styleDirection(project.style),
          ...(validFont(project.font) ? { font: project.font } : {}),
          ...(scene.narration && activeVoice(project)
            ? { narration: scene.narration, voice: activeVoice(project) }
            : {}),
          onPhase: setPhase,
        })
      : await generateMedia({
          provider: videoProvider,
          kind: 'video',
          prompt: description,
          aspectRatio: videoRatio(project.aspectRatio),
          durationSeconds: scene.durationSeconds,
          refs: pickRefs(assets),
        });
  }

  async function generateScene(sceneId: string, inBatch = false): Promise<boolean> {
    const scene = scenesRef.current.find((item) => item.id === sceneId);
    if (!scene || (busyScene && !inBatch)) return false;
    setBusyScene(sceneId);
    setSceneError(null);
    try {
      const description = await buildPrompt({
        kind: 'scene_video',
        description: scene.description,
        style: project.style,
        characterDescription: project.characterDescription,
        settingDescription: project.settingDescription,
      });
      const video = await renderScene(scene, description);
      const next = scenesRef.current.map((item) => (item.id === sceneId ? { ...item, video } : item));
      scenesRef.current = next;
      await onUpdate({ scenes: next });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tạo video không thành công.';
      setSceneError({ id: sceneId, message });
      setErrorPopup(message);
      return false;
    } finally {
      setPhase(null);
      setBusyScene(null);
    }
  }

  function renderDrawingProgress() {
    return drawing ? (
      <p
        role="status"
        className="mx-3.5 mb-3 flex items-center gap-2 rounded-lg border border-(--line) bg-(--raised) px-3 py-2 text-xs text-(--muted)"
      >
        <span className={spinner} aria-hidden="true" />
        {drawing}
        {phase && phase !== 'finished' ? ` · ${REMOTION_PHASE_LABEL[phase]}` : ''}
      </p>
    ) : null;
  }

  return (
    <main className="relative block h-screen min-h-[620px] bg-[#f6f7fa] p-0">
      <div className="@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden pb-3.5">
        {topbar}
        <EditorWorkspace
          key={project.id}
          project={project}
          onUpdate={onUpdate}
          mediaPanel={
            <EditorMediaPanel
              assets={assets}
              scenes={project.scenes ?? []}
              roleNames={ROLE_NAMES}
              configured={configured}
              engine={engine}
              busyScene={busyScene}
              sceneError={sceneError}
              onGenerate={(id) => {
                void generateScene(id);
              }}
              onEditScene={(id, changes, regenerate) => {
                void editScene(id, changes, regenerate);
              }}
              onDeleteScene={(id) => {
                void deleteScene(id);
              }}
            />
          }
        />
      </div>
      {agentSlot && (showRefs || showStyles || drawing || !!project.scenes?.length)
        ? createPortal(
            <div className="border-t border-(--line) bg-white pt-3 dark:bg-(--surface)">
              {renderDrawingProgress()}
              {showStyles ? (
                <StyleGallery
                  value={project.style ?? ''}
                  onChange={(label) => {
                    void onUpdate({ style: label });
                  }}
                />
              ) : null}
              {showRefs ? renderReferenceAssets(refsStage, assets, project, onUpdate, agentStage) : null}
              {project.scenes?.length ? (
                <VideoControls
                  scenes={project.scenes}
                  configured={configured}
                  engines={engines}
                  engine={engine}
                  onEngine={chooseEngine}
                  phase={phase}
                  busyScene={busyScene}
                  sceneError={sceneError}
                  batch={batch}
                  onGenerateAll={() => {
                    void generateAll();
                  }}
                  onStopBatch={() => {
                    stopBatch.current = true;
                  }}
                  style={project.style ?? ''}
                  onStyle={(value) => {
                    void onUpdate({ style: value });
                  }}
                  font={project.font ?? ''}
                  onFont={(value) => {
                    void onUpdate({ font: value });
                  }}
                  onClearVideos={() => {
                    void clearVideos();
                  }}
                  voice={project.voice ?? ''}
                  onVoice={(value) => {
                    void onUpdate({ voice: value });
                  }}
                />
              ) : null}
            </div>,
            agentSlot,
          )
        : null}
      {errorPopup ? (
        <div className={ui.overlay} onClick={() => setErrorPopup(null)}>
          <div
            className="grid w-[min(100%,380px)] gap-2.5 rounded-[14px] bg-white p-5 shadow-[0_18px_54px_rgba(20,28,40,.28)]"
            role="alertdialog"
            aria-modal="true"
            aria-label="Tạo video không thành công"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 className="m-0 text-base text-[#a52a32]">Tạo video không thành công</h2>
            <p className="m-0 text-[13px] leading-normal wrap-anywhere text-[#3d4556]">{errorPopup}</p>
            <button
              type="button"
              className={bubbleAction + ' mt-1 justify-self-end'}
              autoFocus
              onClick={() => setErrorPopup(null)}
            >
              Đóng
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function renderReferenceAssets(
  refsStage: boolean,
  assets: ReferenceAsset[],
  project: VideoProject,
  onUpdate: (changes: Partial<VideoProject>) => Promise<void>,
  agentStage: string,
): ReactNode {
  return (
    <details
      key={refsStage ? 'stage' : 'idle'}
      open={refsStage}
      className="group/refs mx-3.5 mb-3 rounded-lg border border-(--line) bg-(--surface)"
    >
      <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 text-[13px] font-semibold text-(--ink)">
        <span>
          Nhân vật và bối cảnh <span className="font-normal text-(--muted)">· {assets.length} ảnh tham chiếu</span>
        </span>
        <span className="text-xs text-(--muted) transition-transform group-open/refs:rotate-90" aria-hidden="true">
          ›
        </span>
      </summary>
      <div className="-mx-0.5">
        <ReferenceImages
          project={project}
          onUpdate={onUpdate}
          {...(refsStage
            ? { initialRole: agentStage === 'Tạo bối cảnh' ? ('setting' as const) : ('character' as const) }
            : {})}
        />
      </div>
    </details>
  );
}

// Video settings and the generate / clear buttons live in the Agent panel (the chat), next to the conversation that drives them.
function VideoControls({
  scenes,
  configured,
  engines,
  engine,
  onEngine,
  phase,
  busyScene,
  sceneError,
  batch,
  onGenerateAll,
  onStopBatch,
  onClearVideos,
  voice,
  onVoice,
  style,
  onStyle,
  font,
  onFont,
}: {
  font: string;
  onFont: (value: string) => void;
  voice: string;
  onVoice: (value: string) => void;
  style: string;
  onStyle: (value: string) => void;
  scenes: SceneClip[];
  configured: boolean;
  engines: VideoEngine[];
  engine: VideoEngine | null;
  onEngine: (engine: VideoEngine) => void;
  phase: RemotionPhase | null;
  busyScene: string | null;
  sceneError: { id: string; message: string } | null;
  batch: boolean;
  onGenerateAll: () => void;
  onStopBatch: () => void;
  onClearVideos: () => void;
}) {
  const completed = scenes.filter((item) => item.video).length;
  const pending = scenes.length - completed;
  return (
    <section
      className="mx-3.5 mb-3 rounded-lg border border-(--line) bg-(--surface) px-3 pt-2.5 pb-3"
      aria-label="Cài đặt video"
    >
      <h3 className="mx-0 mt-0 mb-2.5 text-[13px] font-semibold text-(--ink)">Cài đặt video</h3>
      {renderVideoStyleField(style, onStyle, busyScene)}
      {renderVideoVoiceField(voice, onVoice, busyScene)}
      {renderVideoFontField(font, onFont, busyScene)}
      {engines.length > 1 && engine ? (
        <label className="mb-2 flex flex-col gap-1 text-xs text-(--muted)">
          Cách tạo video
          <Select
            value={engine}
            onChange={(event) => onEngine(event.target.value as VideoEngine)}
            disabled={!!busyScene}
          >
            {engines.map((item) => (
              <option key={item} value={item}>
                {ENGINE_LABEL[item]}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      <ProgressLine
        scenes={scenes}
        batch={batch}
        busyScene={busyScene}
        phase={phase}
        sceneError={sceneError}
        onStop={onStopBatch}
      />
      {pending > 0 ? (
        <BatchBar pending={pending} configured={configured} batch={batch} onStart={onGenerateAll} />
      ) : null}
      {!configured && pending > 0 ? (
        <p className="mx-0 my-2.5 rounded-[9px] border border-[#e6e4f5] bg-[#f7f6fd] px-2.5 py-[9px] text-[11px] leading-[1.45] text-[#655f82]">
          Cài Claude hoặc Codex cùng Node.js để dựng video bằng Remotion, hoặc nhập key OpenAI/Google trong Kết nối AI.
        </p>
      ) : null}
      {completed > 0 ? <ClearVideos count={completed} disabled={!!busyScene || batch} onClear={onClearVideos} /> : null}
    </section>
  );
}

function renderVideoFontField(font: string, onFont: (value: string) => void, busyScene: string | null) {
  return (
    <label className="mb-2 flex flex-col gap-1 text-xs text-(--muted)">
      Phông chữ
      <Select
        value={validFont(font) ? font : ''}
        onChange={(event) => onFont(event.target.value)}
        disabled={!!busyScene}
      >
        <option value="">AI chọn theo phong cách</option>
        {VIDEO_FONTS.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </Select>
    </label>
  );
}

function renderVideoVoiceField(voice: string, onVoice: (value: string) => void, busyScene: string | null) {
  return (
    <label className="mb-2 flex flex-col gap-1 text-xs text-(--muted)">
      Lồng tiếng
      <Select
        value={voice === 'off' ? 'off' : voice || VOICES[0]!.value}
        onChange={(event) => onVoice(event.target.value)}
        disabled={!!busyScene}
      >
        {VOICES.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
        <option value="off">Tắt lồng tiếng</option>
      </Select>
    </label>
  );
}

function renderVideoStyleField(style: string, onStyle: (value: string) => void, busyScene: string | null) {
  return (
    <label className="mb-2 flex flex-col gap-1 text-xs text-(--muted)">
      Phong cách video
      <Select
        value={VIDEO_STYLES.some((item) => item.label === style) ? style : style ? '__custom' : ''}
        onChange={(event) => onStyle(event.target.value === '__custom' ? style : event.target.value)}
        disabled={!!busyScene}
      >
        <option value="">AI tự chọn</option>
        {style && !VIDEO_STYLES.some((item) => item.label === style) ? <option value="__custom">{style}</option> : null}
        {VIDEO_STYLES.map((item) => (
          <option key={item.id} value={item.label}>
            {item.label}
          </option>
        ))}
      </Select>
    </label>
  );
}

function EditorMediaPanel({
  assets,
  scenes,
  roleNames,
  configured,
  engine,
  busyScene,
  sceneError,
  onGenerate,
  onEditScene,
  onDeleteScene,
}: {
  onDeleteScene: (sceneId: string) => void;
  onEditScene: (
    sceneId: string,
    changes: Pick<SceneClip, 'title' | 'description' | 'durationSeconds' | 'narration'>,
    regenerate: boolean,
  ) => void;
  assets: ReferenceAsset[];
  scenes: SceneClip[];
  roleNames: Record<ReferenceRole, string>;
  configured: boolean;
  engine: VideoEngine | null;
  busyScene: string | null;
  sceneError: { id: string; message: string } | null;
  onGenerate: (sceneId: string) => void;
}) {
  return (
    <aside
      className={
        '@container flex min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-(--line) bg-(--surface) ' +
        scrollThin
      }
      aria-label="Media trong editor"
    >
      <header className="flex min-h-[46px] items-center justify-between gap-[5px] px-3.5 text-[17px] font-bold text-(--ink) @max-[150px]:text-[15px]">
        <strong>Media</strong>
        <span className="text-base text-(--muted)">
          {assets.length + scenes.length ? assets.length + scenes.length : '⋯'}
        </span>
      </header>
      {scenes.length ? (
        <section className="px-3.5 pt-0 pb-3.5" aria-label="Video cần tạo">
          <h3 className="mx-0 mt-1 mb-3 flex items-center gap-2 text-sm text-(--ink)">
            Video cần tạo{' '}
            <span className="rounded-full bg-[#edf0f7] px-2 py-0.5 text-[11px] text-[#68738a]">{scenes.length}</span>
          </h3>
          <ol className="m-0 grid list-none grid-cols-1 items-start gap-x-2.5 gap-y-3 p-0 @min-[260px]:grid-cols-2">
            {scenes.map((scene) => (
              <SceneItem
                onDelete={() => onDeleteScene(scene.id)}
                onEdit={(changes, regenerate) => onEditScene(scene.id, changes, regenerate)}
                showGemini={engine === 'api'}
                key={scene.id}
                scene={scene}
                configured={configured}
                busy={busyScene === scene.id}
                locked={!!busyScene}
                error={sceneError?.id === scene.id ? sceneError.message : null}
                onGenerate={() => onGenerate(scene.id)}
              />
            ))}
          </ol>
        </section>
      ) : null}
      {assets.length ? (
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-3 px-3.5 pb-3.5">
          {assets.map((asset) => (
            <EditorMediaItem key={asset.id} asset={asset} roleName={roleNames[asset.role]} />
          ))}
        </div>
      ) : scenes.length ? null : (
        <div className="flex flex-1 flex-col items-center justify-start gap-1 px-2 pt-2 pb-3 text-center text-[13px] text-(--muted)">
          <span className="text-[15px]" aria-hidden="true">
            ▧
          </span>
          <strong className="text-[13px] text-(--ink)">Chưa có media</strong>
          <p className="m-0 text-xs leading-[1.45]">
            Thêm ảnh nhân vật và bối cảnh ở khung Agent bên phải; ảnh sẽ hiện ở đây.
          </p>
        </div>
      )}
    </aside>
  );
}

const STEPS: { phase: RemotionPhase; label: string }[] = [
  { phase: 'setup', label: 'Chuẩn bị Remotion' },
  { phase: 'agent', label: 'Agent viết cảnh' },
  { phase: 'render', label: 'Render video' },
  { phase: 'finished', label: 'Hoàn tất' },
];

/** Một dòng trạng thái tạo video; bấm "Chi tiết" mở popup tiến độ từng video. */
function phaseLabel(phase: RemotionPhase | null, fallback: string) {
  return phase && phase !== 'finished' ? REMOTION_PHASE_LABEL[phase] : fallback;
}

const STEP_APPEARANCE = {
  done: { badge: 'bg-[#1f7a46] text-white', mark: '✓', text: 'text-(--ink)' },
  doing: { badge: 'bg-(--blue) text-white', mark: '…', text: 'text-(--ink)' },
  todo: { badge: 'border border-(--line)', mark: '', text: 'text-(--muted)' },
};

function ProgressLine({
  scenes,
  batch,
  busyScene,
  phase,
  sceneError,
  onStop,
}: {
  scenes: SceneClip[];
  batch: boolean;
  busyScene: string | null;
  phase: RemotionPhase | null;
  sceneError: { id: string; message: string } | null;
  onStop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!busyScene) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busyScene]);
  const running = batch || (busyScene !== null && phase !== null && phase !== 'finished');
  if (!running && !open) return null;
  const done = scenes.filter((item) => item.video).length;
  const label = phaseLabel(phase, 'Đang tạo video…');
  function state(scene: SceneClip): string {
    if (busyScene === scene.id) {
      const step = phaseLabel(phase, 'Đang tạo…');
      return scene.video ? `Đang tạo lại · ${step}` : step;
    }
    if (scene.video) return 'Đã xong';
    if (sceneError?.id === scene.id) return sceneError.message;
    return batch ? 'Đang chờ' : 'Chưa tạo';
  }
  return (
    <>
      {running ? (
        <div
          role="status"
          className="mb-2 flex min-w-0 items-center gap-2 rounded-lg border border-(--line) bg-(--raised) px-2.5 py-1.5 text-xs text-(--muted)"
        >
          <span className={spinner} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" title={label}>
            {done}/{scenes.length} · {label}
          </span>
          <button
            type="button"
            className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[11px] font-semibold text-(--blue) hover:underline"
            onClick={() => setOpen(true)}
          >
            Chi tiết
          </button>
          {batch ? (
            <button
              type="button"
              className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[11px] font-semibold text-(--muted) hover:underline"
              onClick={onStop}
              title="Dừng sau video đang tạo"
            >
              Dừng
            </button>
          ) : null}
        </div>
      ) : null}
      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tiến độ tạo video"
            className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-xl border border-(--line) bg-(--surface) p-4 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <strong className="text-sm text-(--ink)">
                Tiến độ tạo video · {done}/{scenes.length}
              </strong>
              <button type="button" className={bubbleGhost} onClick={() => setOpen(false)}>
                Đóng
              </button>
            </div>
            <ol className="m-0 grid list-none gap-1.5 p-0">
              {scenes.map((scene, index) => {
                const current = busyScene === scene.id;
                const expanded = openId === scene.id;
                return (
                  <li key={scene.id} className="rounded-lg bg-(--raised) text-xs">
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-start justify-between gap-3 border-0 bg-transparent px-2.5 py-1.5 text-left"
                      aria-expanded={expanded}
                      onClick={() => setOpenId(expanded ? null : scene.id)}
                    >
                      <span className="min-w-0 truncate text-(--ink)">
                        <span
                          className={
                            'mr-1.5 inline-block text-[10px] text-(--muted) transition-transform ' +
                            (expanded ? 'rotate-90' : '')
                          }
                          aria-hidden="true"
                        >
                          ›
                        </span>
                        {index + 1}. {scene.title}
                      </span>
                      <span
                        className={
                          'shrink-0 text-right ' +
                          (current ? 'text-(--blue)' : scene.video ? 'text-[#1f7a46]' : 'text-(--muted)')
                        }
                      >
                        {state(scene)}
                      </span>
                    </button>
                    {expanded ? (
                      <div className="grid gap-2 border-t border-(--line) px-2.5 py-2">
                        <p className="m-0 leading-[1.5] text-(--muted)">{scene.description}</p>
                        <ul className="m-0 grid list-none gap-1 p-0" aria-label="Các bước của video này">
                          {STEPS.map((step) => {
                            const order = STEPS.findIndex((item) => item.phase === (phase ?? 'setup'));
                            const at = STEPS.indexOf(step);
                            const status = current
                              ? at < order
                                ? 'done'
                                : at === order
                                  ? 'doing'
                                  : 'todo'
                              : scene.video
                                ? 'done'
                                : 'todo';
                            return (
                              <li
                                key={step.phase}
                                className={'flex items-center gap-2 ' + STEP_APPEARANCE[status].text}
                              >
                                <span
                                  className={
                                    'inline-grid size-4 place-items-center rounded-full text-[10px] ' +
                                    STEP_APPEARANCE[status].badge
                                  }
                                  aria-hidden="true"
                                >
                                  {STEP_APPEARANCE[status].mark}
                                </span>
                                <span>{step.label}</span>
                                {status === 'doing' ? <span className="ml-auto text-(--muted)">{elapsed}s</span> : null}
                              </li>
                            );
                          })}
                        </ul>
                        {sceneError?.id === scene.id ? (
                          <p className="m-0 text-[#a52a32]" role="alert">
                            {sceneError.message}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {batch ? (
              <button type="button" className={bubbleGhost + ' mt-3'} onClick={onStop}>
                Dừng sau video này
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

function ClearVideos({ count, disabled, onClear }: { count: number; disabled: boolean; onClear: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming)
    return (
      <div className={confirmBox + ' mb-3'}>
        <span>Xóa {count} video đã tạo? Kịch bản và các cảnh vẫn giữ để tạo lại.</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={bubbleAction + ' mt-2'}
            onClick={() => {
              setConfirming(false);
              onClear();
            }}
          >
            Xóa video
          </button>
          <button type="button" className={bubbleGhost} onClick={() => setConfirming(false)}>
            Hủy
          </button>
        </div>
      </div>
    );
  return (
    <button
      type="button"
      className="mb-3 block cursor-pointer border-0 bg-transparent px-0 py-0.5 text-xs font-semibold text-(--blue) hover:underline disabled:cursor-default disabled:opacity-50"
      disabled={disabled}
      onClick={() => setConfirming(true)}
    >
      Xóa video đã tạo ({count})
    </button>
  );
}

function BatchBar({
  pending,
  configured,
  batch,
  onStart,
}: {
  pending: number;
  configured: boolean;
  batch: boolean;
  onStart: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (batch) return null;
  if (confirming)
    return (
      <div className={confirmBox + ' mt-3 mb-4'}>
        <span>
          Tạo tự động {pending} video, lần lượt từng video. Việc này tính phí theo bảng giá của nhà cung cấp (OpenAI nếu
          có key, không thì Google) và gửi mô tả cho họ. Tiếp tục?
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={bubbleAction + ' mt-2'}
            onClick={() => {
              setConfirming(false);
              onStart();
            }}
          >
            Xác nhận tạo tất cả
          </button>
          <button type="button" className={bubbleGhost} onClick={() => setConfirming(false)}>
            Hủy
          </button>
        </div>
      </div>
    );
  return (
    <button
      type="button"
      className={bubbleAction + ' mx-0 mt-3 mb-4 block'}
      disabled={!configured}
      {...(!configured && { title: 'Video cần key OpenAI hoặc Google trong Kết nối AI' })}
      onClick={() => setConfirming(true)}
    >
      Tạo tất cả video ({pending})
    </button>
  );
}

function SceneItem({
  scene,
  onDelete,
  onEdit,
  showGemini,
  configured,
  busy,
  locked,
  error,
  onGenerate,
}: {
  onDelete: () => void;
  onEdit: (
    changes: Pick<SceneClip, 'title' | 'description' | 'durationSeconds' | 'narration'>,
    regenerate: boolean,
  ) => void;
  scene: SceneClip;
  showGemini: boolean;
  configured: boolean;
  busy: boolean;
  locked: boolean;
  error: string | null;
  onGenerate: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [draft, setDraft] = useState({
    title: scene.title,
    description: scene.description,
    durationSeconds: scene.durationSeconds,
    narration: scene.narration ?? '',
  });
  const [copied, setCopied] = useState(false);
  async function openGemini() {
    try {
      await navigator.clipboard.writeText(scene.description);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      /* clipboard unavailable */
    }
    void invoke('open_gemini_window').catch(() => {});
  }
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!scene.video) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(scene.video);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [scene.video]);
  function renderScenePreview() {
    return (
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-2 top-2 z-1 flex items-start justify-between gap-1.5">
          <strong className={tileText + ' overflow-hidden text-ellipsis whitespace-nowrap'} title={scene.title}>
            {scene.title}
          </strong>
          <small className={tileText + ' shrink-0'}>{scene.durationSeconds}s</small>
        </div>
        {url ? (
          <video className={sceneTile} src={url} controls preload="metadata" aria-label={`Video ${scene.title}`} />
        ) : (
          <button
            type="button"
            className="mt-0 flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[9px] border border-(--line) bg-(--raised) text-xs font-semibold text-(--muted) hover:enabled:border-[#a6a0d7] hover:enabled:bg-[#eeecfa] hover:enabled:text-[#585199] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7065c4] disabled:cursor-not-allowed disabled:opacity-70"
            disabled={locked || !configured}
            onClick={onGenerate}
            aria-label={`${error ? 'Thử lại' : 'Tạo'} video ${scene.title}`}
          >
            {busy ? (
              <>
                <span className={spinner} aria-hidden="true" />
                Đang tạo video…
              </>
            ) : error ? (
              'Thử lại'
            ) : (
              'Tạo video'
            )}
          </button>
        )}
      </div>
    );
  }

  function renderSceneActions() {
    return (
      <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1">
        {showGemini ? (
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-0 py-1 text-[11px] font-semibold text-(--blue) hover:underline"
            onClick={() => {
              void openGemini();
            }}
            title="Sao chép mô tả cảnh và mở website Gemini để tự tạo video"
          >
            {copied ? 'Đã chép mô tả ✓' : 'Mở Gemini'}
          </button>
        ) : null}
        {url ? (
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent px-0 py-1 text-[11px] font-semibold text-(--blue) hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline"
            disabled={locked || !configured}
            onClick={onGenerate}
            title="Tạo lại video này; video cũ được giữ cho đến khi video mới xong"
          >
            {busy ? 'Đang tạo lại…' : 'Tạo lại'}
          </button>
        ) : null}
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent px-0 py-1 text-[11px] font-semibold text-(--blue) hover:underline disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy}
          onClick={() => {
            setDraft({
              title: scene.title,
              description: scene.description,
              durationSeconds: scene.durationSeconds,
              narration: scene.narration ?? '',
            });
            setEditing((value) => !value);
          }}
          aria-expanded={editing}
        >
          Chỉnh sửa
        </button>
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent ml-auto px-0 py-1 text-[11px] font-semibold text-[#b3261e] hover:underline dark:text-[#ff8a80] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy}
          onClick={() => setConfirmingDelete(true)}
        >
          Xóa
        </button>
      </div>
    );
  }

  return (
    <li className="flex min-w-0 flex-col gap-[5px] rounded-xl border border-(--line) bg-(--surface) p-1.5 shadow-[0_2px_8px_rgba(34,43,60,.04)] wrap-anywhere">
      <div className="min-w-0">
        {renderScenePreview()}
        {renderSceneActions()}
        {error && !busy ? (
          <p role="alert" className="m-0 text-[11px] leading-[1.4] text-[#b3261e] dark:text-[#ff8a80]">
            {error}
          </p>
        ) : null}
        {confirmingDelete ? (
          <div className={confirmBox + ' mt-1.5'}>
            <span>
              Xóa video "{scene.title}" khỏi danh sách{scene.video ? ' (cả video đã tạo)' : ''}?
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={bubbleAction + ' mt-2'}
                onClick={() => {
                  setConfirmingDelete(false);
                  onDelete();
                }}
              >
                Xóa
              </button>
              <button type="button" className={bubbleGhost} onClick={() => setConfirmingDelete(false)}>
                Hủy
              </button>
            </div>
          </div>
        ) : null}
        {editing ? (
          <div className="mt-1.5 grid gap-1.5 rounded-lg border border-(--line) bg-(--raised) p-2 text-xs">
            <label className="grid gap-1 text-(--muted)">
              Tên video
              <input
                className="h-8 rounded-md border border-(--line) bg-(--surface) px-2 text-xs text-(--ink)"
                value={draft.title}
                maxLength={80}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            <label className="grid gap-1 text-(--muted)">
              Mô tả cảnh (AI dựng theo mô tả này)
              <textarea
                className="min-h-24 resize-y rounded-md border border-(--line) bg-(--surface) p-2 text-xs leading-[1.45] text-(--ink)"
                value={draft.description}
                maxLength={3000}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <label className="grid gap-1 text-(--muted)">
              Lời dẫn (đọc to khi lồng tiếng)
              <textarea
                className="min-h-16 resize-y rounded-md border border-(--line) bg-(--surface) p-2 text-xs leading-[1.45] text-(--ink)"
                value={draft.narration}
                maxLength={700}
                onChange={(event) => setDraft({ ...draft, narration: event.target.value })}
              />
            </label>
            <label className="grid gap-1 text-(--muted)">
              Thời lượng (giây)
              <input
                className="h-8 w-20 rounded-md border border-(--line) bg-(--surface) px-2 text-xs text-(--ink)"
                type="number"
                min={2}
                max={30}
                value={draft.durationSeconds}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    durationSeconds: Math.min(30, Math.max(2, Number(event.target.value) || scene.durationSeconds)),
                  })
                }
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={bubbleAction}
                disabled={!draft.title.trim() || !draft.description.trim()}
                onClick={() => {
                  onEdit({ ...draft, title: draft.title.trim(), description: draft.description.trim() }, false);
                  setEditing(false);
                }}
              >
                Lưu
              </button>
              <button
                type="button"
                className={bubbleAction}
                disabled={locked || !configured || !draft.title.trim() || !draft.description.trim()}
                onClick={() => {
                  onEdit({ ...draft, title: draft.title.trim(), description: draft.description.trim() }, true);
                  setEditing(false);
                }}
              >
                Lưu và tạo lại
              </button>
              <button type="button" className={bubbleGhost} onClick={() => setEditing(false)}>
                Hủy
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function EditorMediaItem({ asset, roleName }: { asset: ReferenceAsset; roleName: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(asset.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [asset.data]);
  return (
    <article className="block min-w-0">
      <div className="relative aspect-[1/.78] overflow-hidden rounded-lg bg-[#eceff4]">
        {url ? (
          <img className="block size-full object-cover" src={url} alt={`Media ${asset.name}`} />
        ) : (
          <span className="grid size-full place-items-center text-[#7b8494]" aria-hidden="true">
            ▧
          </span>
        )}
        <span
          className="absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-[5px] bg-[rgba(255,255,255,.9)] text-xs"
          aria-hidden="true"
        >
          ▣
        </span>
      </div>
      <strong
        className="mt-1.5 block overflow-hidden text-[13px] font-medium text-ellipsis whitespace-nowrap text-(--ink)"
        title={asset.name}
      >
        {asset.name}
      </strong>
      <small className="mt-0.5 block overflow-hidden text-[11px] text-ellipsis whitespace-nowrap text-[#7b8494]">
        {roleName}
      </small>
    </article>
  );
}
