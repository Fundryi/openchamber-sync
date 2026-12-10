import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG, GROUPS, NEVER_SYNC } from '../src/shared/catalog.ts';
import { canonical, keysOf, slotOf, unitEquals, unitsOf } from '../src/shared/types.ts';
import type { CategoryId } from '../src/shared/types.ts';
import { validateUnit } from '../src/shared/validate.ts';
import { DEFAULT_SOURCES, DEFAULTS, SIBLING_DEFAULT_SOURCES, SIBLING_DEFAULTS } from '../src/shared/defaults.ts';

const PER_SURFACE = 'fontSize chatFontSize terminalFontSize editorFontSize padding cornerRadius chatWidth wideChatLayoutEnabled streamingAutoFollowEnabled stickyUserHeader promptNavigatorEnabled sidebarViewMode sidebarListSessionGrouping sidebarGrouping sidebarKeepWorkInPlace sidebarKeepPinnedInPlace sidebarShowChatsSection sidebarShowWorkSection sidebarShowPinnedSection sidebarDetailedZoneRows sidebarShowSubagentSessions sidebarHiddenSections useSystemTheme lightThemeId darkThemeId themeId'.split(' ');

const DESIGN: Record<CategoryId, string> = {
  theme: 'useSystemTheme lightThemeId darkThemeId themeId',
  look: 'fontSize chatFontSize terminalFontSize editorFontSize padding cornerRadius chatWidth wideChatLayoutEnabled streamingAutoFollowEnabled stickyUserHeader promptNavigatorEnabled uiFont monoFont uiFontWeight layoutAnimations locale timeFormatPreference weekStartPreference',
  sidebar: 'sidebarViewMode sidebarListSessionGrouping sidebarGrouping sidebarKeepWorkInPlace sidebarKeepPinnedInPlace sidebarShowChatsSection sidebarShowWorkSection sidebarShowPinnedSection sidebarDetailedZoneRows sidebarShowSubagentSessions sidebarHiddenSections sidebarProjectDisplayMode sessionWorkIncludesPinned sidebarSessionBatchSize sidebarProjectSortOrder sidebarWorktreeNameByBranch',
  chat: 'showReasoningTraces collapsibleThinkingBlocks expandReasoningWhileStreaming showTextJustificationActivity chatRenderMode activityRenderMode mermaidRenderingMode userMessageRenderingMode collapsibleUserMessages showSplitAssistantMessageActions showToolFileIcons codeBlockLineWrap tableCellWrap copyMessagesAsPlainText keepEarlierReplies showTurnChangedFiles toolJsonViewMode',
  files: 'diffLayoutPreference diffWrapLines diffHideWhitespace referencePreviewNewestFirst referencePreviewCollapseDescription gitChangesViewMode gitmojiEnabled defaultFileViewerPreview directoryShowHidden filesViewShowGitignored fileEditorKeymap fileEditorVimMappings autoSaveEnabled fileEditorWrapLines confirmFileTreeMove fileTreeSide openLinksInBrowserPanel terminalCloseOnExit terminalOpenOnProjectAction',
  composer: 'autoCreateWorktree sessionTabsEnabled sessionTabsPerWorkspace allowPromptingSubagentSessions inputSpellcheckEnabled enterToSend mobileReturnKeySends largeTextPasteBehavior documentAttachBehavior savePastedImagesAsFiles followUpBehavior inputHistoryScope inputHistoryLimit draftStartersVisible sessionRecapEnabled sessionSuggestionEnabled sessionWorkEnabled sessionReviewOfferEnabled sessionGoalEnabled sessionGoalChecker sessionGoalMaxAutoTurns sessionGoalDefaultBudgetEnabled sessionGoalDefaultBudget sessionCostAlertsEnabled sessionCostWarnThreshold sessionCostCriticalThreshold summarizeLastMessage summaryThreshold summaryLength maxLastMessageLength showDeletionDialog openTrackerLinksOnBoard dictationEnabled dictationAutoSend sttLanguage sttCorrectTranscript responseStyleEnabled responseStylePreset',
  notifications: 'nativeNotificationsEnabled notificationMode notifyOnSubtasks notifyOnCompletion notifyOnPullRequests notifyOnError notifyOnQuestion showOpenCodeUpdateNotifications',
  models: 'favoriteModels hiddenModels favoriteAgents collapsedModelProviders customProviderIcons providerOrder reportUsage usageDisplayMode usageDropdownProviders usageSelectedModels usageCollapsedFamilies usageExpandedFamilies usageModelGroups',
  defaultModels: 'defaultModel defaultVariant defaultAgent chatsDefaultModel chatsDefaultVariant chatsDefaultAgent smallModelUseDefault smallModelOverride smallModelVariant walkthroughModelOverride walkthroughModelVariant fallbackModel fallbackVariant zenModel accountSwitchProviders',
  personal: 'responseStyleCustomInstructions globalBehaviorPrompt notificationTemplates sttPrompt selectionApprovalText draftStarters shortcutOverrides customUiFont customMonoFont',
  layoutLists: 'sidebarSections sidebarPageOrder sidebarHiddenPages workStatusPanelEnabled workStatusSectionOrder workStatusSectionOrderExplicit workStatusHiddenSections workStatusHiddenSectionsExplicit',
  machine: 'permissionDefaultMode messageSearchEnabled agentControlToolEnabled agentScheduleToolEnabled agentWebToolEnabled browserProvider agentNotifyToolEnabled agentRenderToolEnabled agentUsageToolEnabled agentTerminalToolEnabled agentActionsToolEnabled agentImageToolEnabled agentSecretToolEnabled agentMemoryToolEnabled agentMemoryDreamingEnabled agentKnowledgeToolEnabled agentWorkflowToolEnabled agentWorkflowAutoApprove agentWorkflowAutoApproveLeads isolatedSpacesEnabled isolatedSpacesIdleStop autoDeleteEnabled autoDeleteAfterDays sessionRetentionOnlyArchived sessionRetentionIncludeInWork sessionRetentionAction mergedWorktreeCleanupEnabled worktreeArchiveOnDoneEnabled',
};

const EXPECTED_GROUPS: Record<string, string[]> = {
  theme: ['useSystemTheme', 'lightThemeId', 'darkThemeId', 'themeId'],
  chatRender: ['chatRenderMode', 'activityRenderMode'],
  workStatusHidden: ['workStatusHiddenSections', 'workStatusHiddenSectionsExplicit'],
  workStatusOrder: ['workStatusSectionOrder', 'workStatusSectionOrderExplicit'],
  sessionCost: ['sessionCostWarnThreshold', 'sessionCostCriticalThreshold'],
  defaultModel: ['defaultModel', 'defaultVariant', 'defaultAgent'],
  chatsDefaultModel: ['chatsDefaultModel', 'chatsDefaultVariant', 'chatsDefaultAgent'],
  smallModel: ['smallModelUseDefault', 'smallModelOverride', 'smallModelVariant'],
  walkthroughModel: ['walkthroughModelOverride', 'walkthroughModelVariant'],
  fallbackModel: ['fallbackModel', 'fallbackVariant'],
};

const RELOAD_ONLY = 'gitmojiEnabled defaultFileViewerPreview autoCreateWorktree defaultModel defaultVariant defaultAgent chatsDefaultModel chatsDefaultVariant chatsDefaultAgent zenModel'.split(' ');

test('every design key is in the catalog with its category, default and surface flag', () => {
  const designKeys = new Set<string>();
  for (const [category, keys] of Object.entries(DESIGN)) {
    for (const key of keys.split(' ')) {
      designKeys.add(key);
      const entry = CATALOG[key];
      assert.ok(entry, `${key} missing`);
      assert.equal(entry.key, key);
      assert.equal(entry.category, category, key);
      assert.equal(entry.defaultOn, category !== 'personal' && category !== 'layoutLists', key);
      assert.equal(entry.perSurface, PER_SURFACE.includes(key), key);
    }
  }
  assert.deepEqual(Object.keys(CATALOG).sort(), [...designKeys].sort());
});

test('groups match the design and every member points back to its group', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(GROUPS).map(([name, keys]) => [name, [...keys].sort()])),
    Object.fromEntries(Object.entries(EXPECTED_GROUPS).map(([name, keys]) => [name, [...keys].sort()])),
  );
  for (const [name, keys] of Object.entries(GROUPS)) {
    for (const key of keys) assert.equal(CATALOG[key]?.group, name, key);
  }
  for (const entry of Object.values(CATALOG)) {
    assert.equal(entry.compare === false, entry.key === 'themeId', entry.key);
    if (entry.group) assert.ok(GROUPS[entry.group]?.includes(entry.key), entry.key);
  }
});

test('set lists have the element shapes of the design', () => {
  for (const key of ['favoriteModels', 'hiddenModels']) {
    assert.deepEqual(CATALOG[key]?.schema, {
      type: 'list',
      set: true,
      maxItems: key === 'favoriteModels' ? 64 : 1024,
      item: { type: 'object', fields: { providerID: { type: 'string', maxLength: 200 }, modelID: { type: 'string', maxLength: 200 } } },
    });
  }
  for (const key of ['favoriteAgents', 'collapsedModelProviders']) {
    const schema = CATALOG[key]?.schema;
    assert.equal(schema?.type, 'list', key);
    assert.ok(schema?.type === 'list' && schema.set && schema.item.type === 'string', key);
  }
  const sets = Object.values(CATALOG).filter((entry) => entry.schema.type === 'list' && entry.schema.set).map((entry) => entry.key).sort();
  assert.deepEqual(sets, ['accountSwitchProviders', 'collapsedModelProviders', 'favoriteAgents', 'favoriteModels', 'hiddenModels', 'sidebarHiddenPages', 'sidebarHiddenSections', 'workStatusHiddenSections']);
  for (const key of ['usageCollapsedFamilies', 'usageExpandedFamilies']) {
    const schema = CATALOG[key]?.schema;
    assert.ok(schema?.type === 'record' && schema.value.type === 'list' && schema.value.set, key);
  }
  for (const key of ['providerOrder', 'workStatusSectionOrder', 'sidebarSections', 'sidebarPageOrder']) {
    const schema = CATALOG[key]?.schema;
    assert.ok(schema?.type === 'list' && !schema.set, key);
  }
});

test('reload-only keys are flagged and nothing else is', () => {
  const flagged = Object.values(CATALOG).filter((entry) => entry.reloadOnly).map((entry) => entry.key).sort();
  assert.deepEqual(flagged, [...RELOAD_ONLY].sort());
});

test('nothing is both synced and never synced', () => {
  assert.ok(NEVER_SYNC.length > 0);
  for (const key of NEVER_SYNC) assert.equal(CATALOG[key], undefined, key);
});

test('units cover keys, groups and slots', () => {
  const units = unitsOf(CATALOG);
  for (const unit of ['fontSize', 'fontSize@web', 'fontSize@mobile', 'theme', 'theme@desktop', 'defaultModel', 'chatRender', 'locale']) {
    assert.ok(units.includes(unit), unit);
  }
  for (const unit of ['themeId', 'themeId@web', 'locale@web', 'chatRender@web', 'defaultVariant']) {
    assert.ok(!units.includes(unit), unit);
  }
  assert.equal(new Set(units).size, units.length);
  assert.deepEqual(keysOf('theme@web'), GROUPS.theme);
  assert.deepEqual(keysOf('fontSize@vscode'), ['fontSize']);
  assert.deepEqual(keysOf('toString'), ['toString']);
  assert.deepEqual(keysOf('constructor@web'), ['constructor']);
  assert.equal(slotOf('theme@mobile'), 'mobile');
  assert.equal(slotOf('theme'), undefined);
});

test('canonical sorts object keys and unitEquals honours sets and compare: false', () => {
  assert.equal(canonical({ b: 1, a: [{ d: 2, c: 1 }] }), '{"a":[{"c":1,"d":2}],"b":1}');
  assert.equal(canonical({ b: 1, 10: 'x', 9: [{ 2: true, 10: null }] }), '{"10":"x","9":[{"10":null,"2":true}],"b":1}');
  const theme = GROUPS.theme!.map((key) => CATALOG[key]!);
  assert.ok(unitEquals(theme, { darkThemeId: 'x', themeId: 'a' }, { darkThemeId: 'x', themeId: 'b' }));
  assert.ok(!unitEquals(theme, { darkThemeId: 'x' }, { darkThemeId: 'y' }));
  assert.ok(!unitEquals(theme, { darkThemeId: 'x' }, {}));
  const favorites = [CATALOG.favoriteModels!];
  const a = { providerID: 'p', modelID: 'a' };
  const b = { modelID: 'b', providerID: 'p' };
  assert.ok(unitEquals(favorites, { favoriteModels: [a, b] }, { favoriteModels: [b, a] }));
  const order = [CATALOG.providerOrder!];
  assert.ok(!unitEquals(order, { providerOrder: ['a', 'b'] }, { providerOrder: ['b', 'a'] }));
  const families = [CATALOG.usageCollapsedFamilies!];
  assert.ok(unitEquals(families, { usageCollapsedFamilies: { p: ['a', 'b'], q: ['c'] } }, { usageCollapsedFamilies: { q: ['c'], p: ['b', 'a'] } }));
  assert.ok(!unitEquals(families, { usageCollapsedFamilies: { p: ['a'] } }, { usageCollapsedFamilies: { p: ['b'] } }));
});

test('validateUnit accepts valid values', () => {
  assert.deepEqual(validateUnit('fontSize@web', { fontSize: 110 }), { ok: true });
  assert.deepEqual(validateUnit('theme@desktop', { useSystemTheme: true, darkThemeId: 'aura-dark', themeId: 'aura-dark' }), { ok: true });
  assert.deepEqual(validateUnit('favoriteModels', { favoriteModels: [{ providerID: 'p', modelID: 'm' }] }), { ok: true });
  assert.deepEqual(validateUnit('sidebarSections', { sidebarSections: [{ kind: 'builtin', id: 'chats' }, { kind: 'custom', id: 's1', name: 'Mine', grouping: 'time', filter: { states: ['running'], text: ['x'] }, claims: false, hideWhenEmpty: true }] }), { ok: true });
  assert.deepEqual(validateUnit('notificationTemplates', { notificationTemplates: { error: { title: 'T', message: 'M' } } }), { ok: true });
  assert.deepEqual(validateUnit('sessionCost', { sessionCostWarnThreshold: 5, sessionCostCriticalThreshold: 20 }), { ok: true });
  assert.deepEqual(validateUnit('sessionCost', { sessionCostCriticalThreshold: 30 }), { ok: true });
  assert.deepEqual(validateUnit('sessionCost', { sessionCostWarnThreshold: 10 }), { ok: true });
  assert.deepEqual(validateUnit('sessionCost', {}), { ok: true });
  assert.deepEqual(validateUnit('sidebarSections', { sidebarSections: [{ kind: 'builtin', id: 'pages' }, { kind: 'custom', id: 's2', name: 'Bare' }] }), { ok: true });
  assert.equal(validateUnit('sidebarSections', { sidebarSections: [{ kind: 'builtin', id: 'pages' }, { kind: 'builtin', id: 'pages' }] }).ok, false);
  assert.equal(validateUnit('sidebarSections', { sidebarSections: [{ kind: 'custom', id: 's2', name: 'A' }, { kind: 'custom', id: ' s2 ', name: 'B' }] }).ok, false);
  assert.equal(validateUnit('sidebarSections', { sidebarSections: [{ kind: 'custom', id: 'chats', name: 'Mine' }] }).ok, false);
});

test('validateUnit rejects bad units and values', () => {
  const rejects = (unit: string, value: Record<string, unknown>) => {
    const result = validateUnit(unit, value as never);
    assert.equal(result.ok, false, `${unit} ${JSON.stringify(value).slice(0, 80)}`);
  };
  rejects('notAKey', { notAKey: true });
  rejects('fontSize', { padding: 100 });
  rejects('themeId', { themeId: 'x' });
  rejects('locale@web', { locale: 'en' });
  rejects('fontSize@phone', { fontSize: 100 });
  rejects('fontSize', { fontSize: '100' });
  rejects('fontSize', { fontSize: 300 });
  rejects('fontSize', { fontSize: 100.5 });
  rejects('locale', { locale: 'xx' });
  rejects('favoriteModels', { favoriteModels: [{ providerID: 'p' }] });
  rejects('favoriteModels', { favoriteModels: [{ providerID: 'p', modelID: 'm', extra: 1 }] });
  rejects('favoriteModels', { favoriteModels: Array.from({ length: 65 }, (_, i) => ({ providerID: 'p', modelID: `m${i}` })) });
  rejects('globalBehaviorPrompt', { globalBehaviorPrompt: 'x'.repeat(33 * 1024) });
  rejects('fontSize', { fontSize: null });
  rejects('sessionCostWarnThreshold', { sessionCostWarnThreshold: 5 });
  rejects('sessionCost', { sessionCostWarnThreshold: 20, sessionCostCriticalThreshold: 5 });
  rejects('sessionCost', { sessionCostWarnThreshold: 5, sessionCostCriticalThreshold: 5 });
  rejects('sessionCost', { sessionCostCriticalThreshold: 1 });
  rejects('sessionCost', { sessionCostWarnThreshold: 25 });
  rejects('toString', {});
  rejects('constructor', { locale: 'en' });
  rejects('hasOwnProperty@web', {});
  rejects('__proto__', {});
  rejects('sidebarSections', { sidebarSections: [{ kind: 'custom', id: 's1' }] });
  rejects('sidebarSections', { sidebarSections: [{ kind: 'custom', id: 's1', name: '   ' }] });
  rejects('sidebarSections', { sidebarSections: [{ kind: 'builtin', id: 'invented' }] });
  rejects('sidebarSections', { sidebarSections: [{ kind: 'builtin', id: 'chats', name: 'x' }] });
  rejects('sidebarSections', { sidebarSections: [{ kind: 'other', id: 'x' }] });
  rejects('sidebarSections', { sidebarSections: [{ id: 'chats' }] });
});

test('every proven default belongs to a synced key, passes that key\'s own check and names its source in the OpenChamber source', () => {
  assert.ok(Object.keys(DEFAULTS).length >= 100);
  assert.deepEqual(Object.keys(DEFAULT_SOURCES).sort(), Object.keys(DEFAULTS).sort());
  for (const [key, value] of Object.entries(DEFAULTS)) {
    const entry = CATALOG[key];
    assert.ok(entry, key);
    assert.ok(validateUnit(entry.perSurface ? `${key}@desktop` : key, { [key]: value }).ok, key);
    assert.match(DEFAULT_SOURCES[key]!, /^packages\/ui\/src\/[\w/.-]+\.ts:\d+/, key);
    assert.equal(entry.group, undefined, key);
  }
  assert.deepEqual([DEFAULTS.fontSize, DEFAULTS.chatFontSize, DEFAULTS.sidebarKeepWorkInPlace, DEFAULTS.sidebarShowWorkSection], [100, 100, false, true]);
  for (const [key, rule] of Object.entries(SIBLING_DEFAULTS)) {
    assert.ok(!Object.hasOwn(DEFAULTS, key), key);
    assert.ok(CATALOG[rule.sibling] && CATALOG[rule.sibling]!.perSurface === CATALOG[key]!.perSurface, key);
    for (const value of [rule.whenTrue, rule.otherwise]) assert.ok(validateUnit(`${key}@desktop`, { [key]: value }).ok, key);
    assert.match(SIBLING_DEFAULT_SOURCES[key] ?? '', /parsers\.ts:\d+/, key);
  }
  for (const unproven of ['enterToSend', 'messageSearchEnabled', 'permissionDefaultMode', 'agentScheduleToolEnabled', 'defaultModel', 'lightThemeId', 'locale', 'sidebarDetailedZoneRows', 'sidebarGrouping']) assert.ok(!Object.hasOwn(DEFAULTS, unproven), unproven);
});

