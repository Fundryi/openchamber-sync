import type { ToolId } from './tabs.ts';

export interface ToolSetting { key: string; label: string }

export const TOOL_LABELS: Record<ToolId, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

export const INSTRUCTION_FILES: Record<ToolId, string> = { claude: '~/.claude/CLAUDE.md', codex: '~/.codex/AGENTS.md', opencode: '~/.config/opencode/AGENTS.md' };

export const TOOL_SETTINGS: Record<ToolId, readonly ToolSetting[]> = {
  claude: [
    { key: 'model', label: 'Model' },
    { key: 'effortLevel', label: 'Effort level' },
    { key: 'alwaysThinkingEnabled', label: 'Always think' },
    { key: 'fastMode', label: 'Fast mode' },
    { key: 'outputStyle', label: 'Output style' },
    { key: 'language', label: 'Language' },
    { key: 'theme', label: 'Theme' },
    { key: 'editorMode', label: 'Editor mode' },
    { key: 'viewMode', label: 'View mode' },
    { key: 'verbose', label: 'Verbose output' },
    { key: 'spinnerTipsEnabled', label: 'Spinner tips' },
    { key: 'showTurnDuration', label: 'Show turn duration' },
    { key: 'prefersReducedMotion', label: 'Reduced motion' },
    { key: 'syntaxHighlightingDisabled', label: 'Syntax highlighting off' },
    { key: 'terminalProgressBarEnabled', label: 'Terminal progress bar' },
    { key: 'autoCompactEnabled', label: 'Auto compact' },
    { key: 'respectGitignore', label: 'Respect .gitignore' },
    { key: 'includeCoAuthoredBy', label: 'Co-authored-by line' },
    { key: 'includeGitInstructions', label: 'Git instructions' },
    { key: 'cleanupPeriodDays', label: 'Keep sessions (days)' },
    { key: 'autoUpdatesChannel', label: 'Update channel' },
    { key: 'permissions.defaultMode', label: 'Default permission mode' },
  ],
  codex: [
    { key: 'model', label: 'Model' },
    { key: 'model_reasoning_effort', label: 'Reasoning effort' },
    { key: 'model_reasoning_summary', label: 'Reasoning summary' },
    { key: 'model_verbosity', label: 'Verbosity' },
    { key: 'plan_mode_reasoning_effort', label: 'Plan mode reasoning effort' },
    { key: 'review_model', label: 'Review model' },
    { key: 'personality', label: 'Personality' },
    { key: 'service_tier', label: 'Service tier' },
    { key: 'approval_policy', label: 'Approval policy' },
    { key: 'sandbox_mode', label: 'Sandbox mode' },
    { key: 'web_search', label: 'Web search' },
    { key: 'file_opener', label: 'File opener' },
    { key: 'hide_agent_reasoning', label: 'Hide reasoning' },
    { key: 'show_raw_agent_reasoning', label: 'Show raw reasoning' },
    { key: 'check_for_update_on_startup', label: 'Check for updates' },
    { key: 'project_doc_max_bytes', label: 'Instruction file size limit' },
    { key: 'tui.theme', label: 'Theme' },
    { key: 'tui.animations', label: 'Animations' },
    { key: 'tui.alternate_screen', label: 'Alternate screen' },
    { key: 'tui.show_tooltips', label: 'Tooltips' },
    { key: 'tui.vim_mode_default', label: 'Vim mode' },
  ],
  opencode: [
    { key: 'model', label: 'Model' },
    { key: 'default_agent', label: 'Default agent' },
    { key: 'compaction.auto', label: 'Auto compaction' },
    { key: 'compaction.prune', label: 'Prune old tool output' },
    { key: 'cli.theme', label: 'Theme' },
  ],
};

export const TOOL_SETTING_SOURCES: Record<ToolId, Record<string, string>> = {
  claude: Object.fromEntries(TOOL_SETTINGS.claude.map(({ key }) => [key, `https://code.claude.com/docs/en/settings-reference#${key.toLowerCase().replace('.', '-')}`])),
  codex: Object.fromEntries(TOOL_SETTINGS.codex.map(({ key }) => [key, 'https://developers.openai.com/codex/config-reference'])),
  opencode: {
    model: 'https://opencode.ai/docs/config/',
    default_agent: 'https://opencode.ai/docs/config/',
    'compaction.auto': 'https://opencode.ai/docs/config/',
    'compaction.prune': 'https://opencode.ai/docs/config/',
    'cli.theme': 'https://opencode.ai/docs/cli/config/',
  },
};

export const CAPABILITY_WORDS: Record<string, string> = {
  prompt: 'write into the prompt',
  sessions: 'read sessions',
  files: 'read project files',
  model: 'use the selected model',
  shells: 'run shell commands',
  microphone: 'use the microphone',
  conversation: 'start conversations',
  service: 'run its own local service with your user rights',
  network: 'reach its service on the internet',
  filesystem: 'use folders you choose',
  origins: 'open listed websites',
  transcript: 'read conversation text',
  sessionControl: 'start and steer sessions',
  sessionAnswers: 'answer permission questions in sessions',
  instructions: 'add instructions to sessions',
  skills: 'add skills',
  opencodePlugin: 'add an OpenCode plugin',
  opencode: 'use OpenCode directly',
  links: 'add links',
  wake: 'wake sessions',
  marks: 'mark sessions',
};

export const capabilityWords = (ids: readonly string[]): string[] => ids.map((id) => CAPABILITY_WORDS[id] ?? id);
