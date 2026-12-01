import type { CatalogEntry, CategoryId, Schema } from './types.ts';

const bool: Schema = { type: 'boolean' };
const id: Schema = { type: 'string', maxLength: 200 };
const text = (maxLength: number): Schema => ({ type: 'string', maxLength });
const oneOf = (...values: string[]): Schema => ({ type: 'string', enum: values, maxLength: 200 });
const int = (min?: number, max?: number): Schema => ({ type: 'number', integer: true, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) });
const positive: Schema = { type: 'number', min: Number.MIN_VALUE };
const list = (item: Schema, maxItems = 500, set = false): Schema => ({ type: 'list', item, set, maxItems });
const record = (value: Schema, maxKeys = 200): Schema => ({ type: 'record', value, maxKeys });
const object = (fields: Record<string, Schema>, optional?: readonly string[]): Schema => ({ type: 'object', fields, ...(optional ? { optional } : {}) });
const modelRefs = (maxItems: number): Schema => list(object({ providerID: id, modelID: id }), maxItems, true);

const LOCALES = ['en', 'de', 'fr', 'nl', 'zh-CN', 'zh-TW', 'uk', 'es', 'pt-BR', 'ko', 'pl', 'ja', 'tr', 'ar', 'he'];
const UI_FONTS = ['inter', 'fixel', 'geist-sans', 'atkinson-hyperlegible', 'source-sans-3', 'roboto', 'noto-sans', 'dm-sans', 'manrope', 'system', 'custom'];
const MONO_FONTS = ['jetbrains-mono', 'fira-code', 'geist-mono', 'commit-mono', 'source-code-pro', 'cascadia-code', 'roboto-mono', 'iosevka', 'system-mono', 'custom'];
const PROVIDER_ICONS = ['server', 'cloud', 'database', 'terminal', 'code', 'ai'];
const RESPONSE_STYLES = ['concise', 'detailed', 'mentor', 'pushback', 'noFiller', 'matchEnergy', 'warmPeer', 'custom'];

export const BUILTIN_SIDEBAR_SECTIONS: readonly string[] = ['pages', 'chats', 'pinned', 'work', 'projects'];

const sidebarId = text(64);
const sidebarFilter = object({
  states: list(oneOf('running', 'needs-answer', 'unread', 'failed', 'looks-done')),
  work: list(oneOf('in-work', 'done')),
  pins: list(sidebarId),
  kinds: list(oneOf('session', 'lead', 'worktree', 'space', 'run', 'scheduled')),
  links: list(oneOf('pr', 'issue', 'tracker', 'plan', 'goal')),
  projectIds: list(text(4096)),
  folders: list(sidebarId),
  activity: oneOf('any', 'today', 'two-days', 'week', 'stalled'),
  text: list(text(100), 12),
}, ['states', 'work', 'pins', 'kinds', 'links', 'projectIds', 'folders', 'activity', 'text']);
const sidebarSection: Schema = {
  type: 'tagged',
  tag: 'kind',
  shapes: {
    builtin: object({ kind: oneOf('builtin'), id: oneOf(...BUILTIN_SIDEBAR_SECTIONS) }),
    custom: object({
      kind: oneOf('custom'),
      id: { type: 'string', maxLength: 64, nonBlank: true },
      name: { type: 'string', maxLength: 60, nonBlank: true },
      grouping: oneOf('time', 'project'),
      filter: sidebarFilter,
      claims: bool,
      hideWhenEmpty: bool,
    }, ['grouping', 'filter', 'claims', 'hideWhenEmpty']),
  },
};

const notificationTemplate = object({ title: text(20000), message: text(20000) });
const usageGroups = object({
  customGroups: list(object({ id: text(64), label: text(128), models: list(id), order: { type: 'number' } })),
  modelAssignments: record(id),
  renamedGroups: record(text(128)),
}, ['customGroups', 'modelAssignments', 'renamedGroups']);

type Extra = Partial<Pick<CatalogEntry, 'group' | 'compare' | 'reloadOnly' | 'requires' | 'companion' | 'clearWith'>>;
type Row = [key: string, schema: Schema, extra?: Extra];

const PER_SURFACE = new Set([
  'useSystemTheme', 'lightThemeId', 'darkThemeId', 'themeId',
  'fontSize', 'chatFontSize', 'terminalFontSize', 'editorFontSize', 'padding', 'cornerRadius', 'chatWidth', 'wideChatLayoutEnabled',
  'streamingAutoFollowEnabled', 'stickyUserHeader', 'promptNavigatorEnabled',
  'sidebarViewMode', 'sidebarListSessionGrouping', 'sidebarGrouping', 'sidebarKeepWorkInPlace', 'sidebarKeepPinnedInPlace',
  'sidebarShowChatsSection', 'sidebarShowWorkSection', 'sidebarShowPinnedSection', 'sidebarDetailedZoneRows', 'sidebarShowSubagentSessions',
  'sidebarHiddenSections',
]);

const ROWS: Record<CategoryId, Row[]> = {
  theme: [
    ['useSystemTheme', bool, { group: 'theme' }],
    ['lightThemeId', id, { group: 'theme', requires: 'theme' }],
    ['darkThemeId', id, { group: 'theme', requires: 'theme' }],
    ['themeId', id, { group: 'theme', requires: 'theme', compare: false }],
  ],
  look: [
    ['fontSize', int(50, 200)],
    ['chatFontSize', int(50, 200)],
    ['terminalFontSize', int(9, 52)],
    ['editorFontSize', int(9, 32)],
    ['padding', int(50, 200)],
    ['cornerRadius', int(0, 32)],
    ['chatWidth', oneOf('default', 'wider', 'full')],
    ['wideChatLayoutEnabled', bool],
    ['streamingAutoFollowEnabled', bool],
    ['stickyUserHeader', bool],
    ['promptNavigatorEnabled', bool],
    ['uiFont', oneOf(...UI_FONTS)],
    ['monoFont', oneOf(...MONO_FONTS)],
    ['uiFontWeight', oneOf('regular', 'balanced', 'strong')],
    ['layoutAnimations', bool],
    ['locale', oneOf(...LOCALES)],
    ['timeFormatPreference', oneOf('auto', '12h', '24h')],
    ['weekStartPreference', oneOf('auto', 'sunday', 'monday')],
  ],
  sidebar: [
    ['sidebarViewMode', oneOf('projects', 'timeline')],
    ['sidebarListSessionGrouping', oneOf('project', 'time')],
    ['sidebarGrouping', oneOf('project', 'time')],
    ['sidebarKeepWorkInPlace', bool],
    ['sidebarKeepPinnedInPlace', bool],
    ['sidebarShowChatsSection', bool],
    ['sidebarShowWorkSection', bool],
    ['sidebarShowPinnedSection', bool],
    ['sidebarDetailedZoneRows', bool],
    ['sidebarShowSubagentSessions', bool],
    ['sidebarHiddenSections', list(sidebarId, 500, true)],
    ['sidebarProjectDisplayMode', oneOf('all', 'single')],
    ['sessionWorkIncludesPinned', bool],
    ['sidebarSessionBatchSize', int(3, 50)],
    ['sidebarProjectSortOrder', oneOf('manual', 'a-z', 'z-a', 'date-added', 'recent')],
    ['sidebarWorktreeNameByBranch', bool],
  ],
  chat: [
    ['showReasoningTraces', bool],
    ['collapsibleThinkingBlocks', bool],
    ['expandReasoningWhileStreaming', bool],
    ['showTextJustificationActivity', bool],
    ['chatRenderMode', oneOf('sorted', 'live'), { group: 'chatRender' }],
    ['activityRenderMode', oneOf('collapsed', 'text', 'grouped', 'summary'), { group: 'chatRender' }],
    ['mermaidRenderingMode', oneOf('svg', 'ascii')],
    ['userMessageRenderingMode', oneOf('markdown', 'plain')],
    ['collapsibleUserMessages', bool],
    ['showSplitAssistantMessageActions', bool],
    ['showToolFileIcons', bool],
    ['codeBlockLineWrap', bool],
    ['tableCellWrap', bool],
    ['copyMessagesAsPlainText', bool],
    ['keepEarlierReplies', bool],
    ['showTurnChangedFiles', bool],
    ['toolJsonViewMode', oneOf('summary', 'formatted', 'raw')],
  ],
  files: [
    ['diffLayoutPreference', oneOf('dynamic', 'inline', 'side-by-side')],
    ['diffWrapLines', bool],
    ['diffHideWhitespace', bool],
    ['referencePreviewNewestFirst', bool],
    ['referencePreviewCollapseDescription', bool],
    ['gitChangesViewMode', oneOf('flat', 'tree')],
    ['gitmojiEnabled', bool, { reloadOnly: true }],
    ['defaultFileViewerPreview', bool, { reloadOnly: true }],
    ['directoryShowHidden', bool],
    ['filesViewShowGitignored', bool],
    ['fileEditorKeymap', oneOf('default', 'vim')],
    ['fileEditorVimMappings', text(10_000)],
    ['autoSaveEnabled', bool],
    ['fileEditorWrapLines', bool],
    ['confirmFileTreeMove', bool],
    ['fileTreeSide', oneOf('left', 'right')],
    ['openLinksInBrowserPanel', bool],
    ['terminalCloseOnExit', bool],
    ['terminalOpenOnProjectAction', bool],
  ],
  composer: [
    ['autoCreateWorktree', bool, { reloadOnly: true }],
    ['sessionTabsEnabled', bool],
    ['sessionTabsPerWorkspace', bool],
    ['allowPromptingSubagentSessions', bool],
    ['inputSpellcheckEnabled', bool],
    ['enterToSend', bool, { companion: { enterToSendConfigured: true } }],
    ['mobileReturnKeySends', bool],
    ['largeTextPasteBehavior', oneOf('ask', 'attach', 'inline', 'inline-double-paste')],
    ['documentAttachBehavior', oneOf('ask', 'save', 'convert')],
    ['savePastedImagesAsFiles', bool],
    ['followUpBehavior', oneOf('steer', 'queue', 'immediate')],
    ['inputHistoryScope', oneOf('global', 'session')],
    ['inputHistoryLimit', int(1, 100)],
    ['draftStartersVisible', bool],
    ['sessionRecapEnabled', bool],
    ['sessionSuggestionEnabled', bool],
    ['sessionWorkEnabled', bool],
    ['sessionReviewOfferEnabled', bool],
    ['sessionGoalEnabled', bool],
    ['sessionGoalChecker', oneOf('classifier', 'small-model')],
    ['sessionGoalMaxAutoTurns', int(1, 200)],
    ['sessionGoalDefaultBudgetEnabled', bool],
    ['sessionGoalDefaultBudget', int(1)],
    ['sessionCostAlertsEnabled', bool],
    ['sessionCostWarnThreshold', positive, { group: 'sessionCost' }],
    ['sessionCostCriticalThreshold', positive, { group: 'sessionCost' }],
    ['summarizeLastMessage', bool],
    ['summaryThreshold', int(0)],
    ['summaryLength', int(10)],
    ['maxLastMessageLength', int(10)],
    ['showDeletionDialog', bool],
    ['openTrackerLinksOnBoard', bool],
    ['dictationEnabled', bool],
    ['dictationAutoSend', bool],
    ['sttLanguage', text(64)],
    ['sttCorrectTranscript', bool],
    ['responseStyleEnabled', bool],
    ['responseStylePreset', oneOf(...RESPONSE_STYLES)],
  ],
  notifications: [
    ['nativeNotificationsEnabled', bool],
    ['notificationMode', oneOf('always', 'hidden-only')],
    ['notifyOnSubtasks', bool],
    ['notifyOnCompletion', bool],
    ['notifyOnPullRequests', bool],
    ['notifyOnError', bool],
    ['notifyOnQuestion', bool],
    ['showOpenCodeUpdateNotifications', bool],
  ],
  models: [
    ['favoriteModels', modelRefs(64)],
    ['hiddenModels', modelRefs(1024)],
    ['favoriteAgents', list(id, 500, true)],
    ['collapsedModelProviders', list(id, 500, true)],
    ['customProviderIcons', record(oneOf(...PROVIDER_ICONS), 256)],
    ['providerOrder', list(id)],
    ['reportUsage', bool],
    ['usageDisplayMode', oneOf('usage', 'remaining')],
    ['usageDropdownProviders', list(id)],
    ['usageSelectedModels', record(list(id))],
    ['usageCollapsedFamilies', record(list(id, 500, true))],
    ['usageExpandedFamilies', record(list(id, 500, true))],
    ['usageModelGroups', record(usageGroups)],
  ],
  defaultModels: [
    ['defaultModel', id, { group: 'defaultModel', reloadOnly: true, requires: 'model' }],
    ['defaultVariant', id, { group: 'defaultModel', reloadOnly: true, clearWith: '' }],
    ['defaultAgent', id, { group: 'defaultModel', reloadOnly: true, requires: 'agent' }],
    ['chatsDefaultModel', id, { group: 'chatsDefaultModel', reloadOnly: true, requires: 'model' }],
    ['chatsDefaultVariant', id, { group: 'chatsDefaultModel', reloadOnly: true, clearWith: '' }],
    ['chatsDefaultAgent', id, { group: 'chatsDefaultModel', reloadOnly: true, requires: 'agent' }],
    ['smallModelUseDefault', bool, { group: 'smallModel' }],
    ['smallModelOverride', id, { group: 'smallModel', requires: 'model' }],
    ['smallModelVariant', id, { group: 'smallModel', clearWith: '' }],
    ['walkthroughModelOverride', id, { group: 'walkthroughModel', requires: 'model' }],
    ['walkthroughModelVariant', id, { group: 'walkthroughModel', clearWith: '' }],
    ['fallbackModel', id, { group: 'fallbackModel', requires: 'model' }],
    ['fallbackVariant', id, { group: 'fallbackModel', clearWith: '' }],
    ['zenModel', id, { reloadOnly: true, requires: 'model' }],
    ['accountSwitchProviders', list(id, 500, true), { requires: 'provider' }],
  ],
  personal: [
    ['responseStyleCustomInstructions', text(50_000)],
    ['globalBehaviorPrompt', text(1024 * 1024)],
    ['notificationTemplates', object({ completion: notificationTemplate, error: notificationTemplate, question: notificationTemplate, subtask: notificationTemplate }, ['completion', 'error', 'question', 'subtask'])],
    ['sttPrompt', text(4096)],
    ['selectionApprovalText', text(1000)],
    ['draftStarters', list(object({ type: oneOf('command', 'skill'), name: id }))],
    ['shortcutOverrides', record(text(128))],
    ['customUiFont', text(100)],
    ['customMonoFont', text(100)],
  ],
  layoutLists: [
    ['sidebarSections', list(sidebarSection, 29)],
    ['sidebarPageOrder', list(text(128))],
    ['sidebarHiddenPages', list(text(128), 500, true)],
    ['workStatusPanelEnabled', bool],
    ['workStatusSectionOrder', list(id), { group: 'workStatusOrder' }],
    ['workStatusSectionOrderExplicit', bool, { group: 'workStatusOrder' }],
    ['workStatusHiddenSections', list(id, 500, true), { group: 'workStatusHidden' }],
    ['workStatusHiddenSectionsExplicit', bool, { group: 'workStatusHidden' }],
  ],
};

export const CATALOG: Readonly<Record<string, CatalogEntry>> = Object.fromEntries(
  Object.entries(ROWS).flatMap(([category, rows]) => rows.map(([key, schema, extra]): [string, CatalogEntry] => [key, {
    key,
    category: category as CategoryId,
    perSurface: PER_SURFACE.has(key),
    schema,
    ...extra,
    defaultOn: category !== 'personal' && category !== 'layoutLists',
  }])),
);

export const GROUPS: Readonly<Record<string, readonly string[]>> = Object.values(CATALOG).reduce<Record<string, string[]>>((groups, entry) => {
  if (entry.group) (groups[entry.group] ??= []).push(entry.key);
  return groups;
}, {});

export const CATEGORY_LABELS: Readonly<Record<CategoryId, string>> = {
  theme: 'Theme',
  look: 'Look',
  sidebar: 'Sidebar',
  chat: 'Chat display',
  files: 'Files, Git, terminal',
  composer: 'Composer and sessions',
  notifications: 'Notifications',
  models: 'Models and usage',
  defaultModels: 'Default models',
  personal: 'Personal text',
  layoutLists: 'Layout lists',
};

export const NEVER_SYNC: readonly string[] = [
  'themeVariant',
  'liveBrowserTabLimit',
  'agentBrowserSharesLogins',
  'recentModels',
  'lastSelectedModel',
  'recentAgents',
  'recentEfforts',
  'lastUsedEfforts',
  'draftStartersCraftGoalAdded',
  'draftStartersScheduleTaskAdded',
  'enterToSendConfigured',
  'customProviderLogos',
  'sidebarPinLists',
  'messageStreamTransport',
  'queueModeEnabled',
];
