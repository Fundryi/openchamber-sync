// src/service/main.ts
import { randomBytes as randomBytes3 } from "node:crypto";
import http from "node:http";
import os3 from "node:os";
import path10 from "node:path";
import { fileURLToPath } from "node:url";
// node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = new WeakMap;
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== undefined)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1000));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;
// node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);
// node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 60000;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
// node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 30000;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_IDLE_MS = 10 * 60000;
class ServiceHostError extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
}
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== undefined)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === undefined ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark })
  };
};
// node_modules/@openchamber/sdk/dist/file-editor.js
var patternExpressions = new Map;
// node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 60000;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
  "session-lifecycle",
  "item",
  "resolve",
  "action",
  "service-event",
  "status-control-event",
  "popover-closed",
  "file-open",
  "file-snapshot",
  "file-saved",
  "generate-late",
  "microphone-audio",
  "microphone-ended"
]);
// node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 60000;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 60000;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var QUOTA_PROVIDER_IDLE_MS = 10 * 60000;
// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// src/service/app-connections.ts
import { promises as fs } from "node:fs";
import path from "node:path";

// src/service/names.ts
var MAX_MACHINE_TEXT = 60;
var FORBIDDEN = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u;
var machineText = (value, allowEmpty) => {
  if (typeof value !== "string" || value.length > MAX_MACHINE_TEXT || FORBIDDEN.test(value))
    return;
  const trimmed = value.replace(/^ +| +$/g, "");
  return trimmed === "" && !allowEmpty ? undefined : trimmed;
};

// src/service/relay/crypto.ts
var PROTOCOL_VERSION = 1;
var HKDF_INFO = "openchamber-relay-v1";
var FRAME_VERSION = 1;
var IV_BYTES = 12;
var HEADER_BYTES = 1 + IV_BYTES;
var TAG_BYTES = 16;
var NONCE_BYTES = 16;
var MAX_PLAINTEXT_BYTES = 64 * 1024;
var ECDH = { name: "ECDH", namedCurve: "P-256" };
var SERVER_ID = /^[A-Za-z0-9_-]{1,128}$/;
var subtle = () => globalThis.crypto.subtle;
var text = (value) => typeof value === "string" ? value.trim() : "";
var isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var ecKeyOf = (value) => {
  if (!isRecord(value) || value.kty !== "EC" || value.crv !== "P-256")
    return;
  const x = text(value.x);
  const y = text(value.y);
  return x && y ? { kty: "EC", crv: "P-256", x, y } : undefined;
};
var relayInfoOf = (value) => {
  if (!isRecord(value))
    return;
  const serverId = text(value.serverId);
  const hostEncPubJwk = ecKeyOf(value.hostEncPubJwk);
  let relayUrl;
  try {
    const url = new URL(text(value.relayUrl));
    if (url.protocol !== "wss:" && url.protocol !== "ws:" || url.username || url.password)
      return;
    url.hash = "";
    relayUrl = url.toString();
  } catch {
    return;
  }
  return SERVER_ID.test(serverId) && hostEncPubJwk ? { relayUrl, serverId, hostEncPubJwk } : undefined;
};
var randomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));
var directionKeys = async (own, host, nonce) => {
  const shared = await subtle().deriveBits({ name: "ECDH", public: host }, own, 256);
  const hkdf = await subtle().importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const material = new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: nonce, info: new TextEncoder().encode(HKDF_INFO) }, hkdf, 512));
  const aes = (bytes) => subtle().importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return { up: await aes(material.slice(0, 32)), down: await aes(material.slice(32)) };
};
var sealer = (key) => {
  const prefix = randomBytes(4);
  let counter = 0n;
  return async (plain) => {
    if (plain.length > MAX_PLAINTEXT_BYTES)
      throw new Error("relay frame too large");
    counter += 1n;
    const iv = new Uint8Array(IV_BYTES);
    iv.set(prefix, 0);
    new DataView(iv.buffer).setBigUint64(4, counter);
    const sealed = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, new Uint8Array(plain)));
    const frame = new Uint8Array(HEADER_BYTES + sealed.length);
    frame[0] = FRAME_VERSION;
    frame.set(iv, 1);
    frame.set(sealed, HEADER_BYTES);
    return frame;
  };
};
var opener = (key) => {
  let last = 0n;
  return async (frame) => {
    if (frame.length < HEADER_BYTES + TAG_BYTES || frame[0] !== FRAME_VERSION)
      throw new Error("relay frame unreadable");
    const iv = frame.slice(1, HEADER_BYTES);
    const counter = new DataView(iv.buffer).getBigUint64(4);
    if (counter !== last + 1n)
      throw new Error("relay frame out of order");
    let plain;
    try {
      plain = await subtle().decrypt({ name: "AES-GCM", iv }, key, frame.slice(HEADER_BYTES));
    } catch {
      throw new Error("relay frame failed to decrypt");
    }
    last = counter;
    return new Uint8Array(plain);
  };
};
var startHandshake = async (hostKey) => {
  const host = await subtle().importKey("jwk", { ...hostKey, ext: true }, ECDH, true, []);
  const own = await subtle().generateKey(ECDH, true, ["deriveBits"]);
  const exported = await subtle().exportKey("jwk", own.publicKey);
  const nonce = randomBytes(NONCE_BYTES);
  const hello = JSON.stringify({
    t: "hello",
    v: PROTOCOL_VERSION,
    clientPubJwk: { kty: exported.kty, crv: exported.crv, x: exported.x, y: exported.y },
    nonce: Buffer.from(nonce).toString("base64url"),
    flowControl: true
  });
  return {
    hello,
    async finish() {
      const keys = await directionKeys(own.privateKey, host, nonce);
      return { seal: sealer(keys.up), open: opener(keys.down) };
    }
  };
};
var readyOf = (raw) => {
  try {
    const message = JSON.parse(raw);
    if (!isRecord(message) || message.t !== "ready" || message.v !== PROTOCOL_VERSION)
      return;
    return { flowControl: message.flowControl === true };
  } catch {
    return;
  }
};
var retireOf = (raw) => {
  try {
    const message = JSON.parse(raw);
    if (!isRecord(message) || message.type !== "relay-retire" || !Number.isInteger(message.code))
      return;
    return { code: message.code };
  } catch {
    return;
  }
};

// src/service/app-connections.ts
var LOCAL_KEY = "local";
var LOCAL_NAME = "This PC";
var SETTINGS_FILE = "settings.json";
var MAX_SETTINGS_BYTES = 8 * 1024 * 1024;
var MAX_HOSTS = 100;
var KEY = /^[A-Za-z0-9._:-]{1,128}$/;
var LOOPBACK = /^(localhost|.*\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1|0\.0\.0\.0)$/i;
var isLoopback = (url) => LOOPBACK.test(new URL(url).hostname);
var isRecord2 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var text2 = (value) => typeof value === "string" ? value.trim() : "";
var directUrl = (value) => {
  const raw = text2(value);
  if (!raw)
    return;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return;
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return;
  }
};
var nameFor = (label, url) => machineText(text2(label).slice(0, 60), false) ?? (url ? machineText(new URL(url).hostname.slice(0, 60), false) : undefined) ?? "Machine";
var parseAppConnections = (root) => {
  if (!isRecord2(root))
    return [];
  const connections = [];
  const port = root.desktopLocalPort;
  const localToken = text2(root.desktopLocalClientToken);
  if (typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536) {
    connections.push({ key: LOCAL_KEY, name: LOCAL_NAME, url: `http://127.0.0.1:${port}`, token: localToken });
  }
  const hosts = Array.isArray(root.desktopHosts) ? root.desktopHosts.slice(0, MAX_HOSTS) : [];
  for (const host of hosts) {
    if (!isRecord2(host))
      continue;
    const key = text2(host.id);
    const token = text2(host.clientToken);
    const url = [directUrl(host.apiUrl), directUrl(host.url)].find((candidate) => candidate !== undefined && !isLoopback(candidate));
    const serverId = isRecord2(host.relay) ? text2(host.relay.serverId) : "";
    const relay = relayInfoOf(host.relay);
    if (!KEY.test(key) || key === LOCAL_KEY || !token || !url && !serverId || connections.some((known) => known.key === key))
      continue;
    connections.push({ key, name: nameFor(host.label, url), url: url ?? "", token, ...serverId ? { serverId } : {}, ...relay ? { relay } : {} });
  }
  return connections;
};
var readAppConnections = async (instanceDir) => {
  try {
    const file = path.join(instanceDir, SETTINGS_FILE);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES)
      return [];
    return parseAppConnections(JSON.parse(await fs.readFile(file, "utf8")));
  } catch {
    return [];
  }
};

// src/service/availability.ts
import { createHash } from "node:crypto";

// src/shared/catalog.ts
var bool = { type: "boolean" };
var id = { type: "string", maxLength: 200 };
var text3 = (maxLength) => ({ type: "string", maxLength });
var oneOf = (...values) => ({ type: "string", enum: values, maxLength: 200 });
var int = (min, max) => ({ type: "number", integer: true, ...min === undefined ? {} : { min }, ...max === undefined ? {} : { max } });
var positive = { type: "number", min: Number.MIN_VALUE };
var list = (item, maxItems = 500, set = false) => ({ type: "list", item, set, maxItems });
var record = (value, maxKeys = 200) => ({ type: "record", value, maxKeys });
var object = (fields, optional) => ({ type: "object", fields, ...optional ? { optional } : {} });
var modelRefs = (maxItems) => list(object({ providerID: id, modelID: id }), maxItems, true);
var LOCALES = ["en", "de", "fr", "nl", "zh-CN", "zh-TW", "uk", "es", "pt-BR", "ko", "pl", "ja", "tr", "ar", "he"];
var UI_FONTS = ["inter", "fixel", "geist-sans", "atkinson-hyperlegible", "source-sans-3", "roboto", "noto-sans", "dm-sans", "manrope", "system", "custom"];
var MONO_FONTS = ["jetbrains-mono", "fira-code", "geist-mono", "commit-mono", "source-code-pro", "cascadia-code", "roboto-mono", "iosevka", "system-mono", "custom"];
var PROVIDER_ICONS = ["server", "cloud", "database", "terminal", "code", "ai"];
var RESPONSE_STYLES = ["concise", "detailed", "mentor", "pushback", "noFiller", "matchEnergy", "warmPeer", "custom"];
var BUILTIN_SIDEBAR_SECTIONS = ["pages", "chats", "pinned", "work", "projects"];
var sidebarId = text3(64);
var sidebarFilter = object({
  states: list(oneOf("running", "needs-answer", "unread", "failed", "looks-done")),
  work: list(oneOf("in-work", "done")),
  pins: list(sidebarId),
  kinds: list(oneOf("session", "lead", "worktree", "space", "run", "scheduled")),
  links: list(oneOf("pr", "issue", "tracker", "plan", "goal")),
  projectIds: list(text3(4096)),
  folders: list(sidebarId),
  activity: oneOf("any", "today", "two-days", "week", "stalled"),
  text: list(text3(100), 12)
}, ["states", "work", "pins", "kinds", "links", "projectIds", "folders", "activity", "text"]);
var sidebarSection = {
  type: "tagged",
  tag: "kind",
  shapes: {
    builtin: object({ kind: oneOf("builtin"), id: oneOf(...BUILTIN_SIDEBAR_SECTIONS) }),
    custom: object({
      kind: oneOf("custom"),
      id: { type: "string", maxLength: 64, nonBlank: true },
      name: { type: "string", maxLength: 60, nonBlank: true },
      grouping: oneOf("time", "project"),
      filter: sidebarFilter,
      claims: bool,
      hideWhenEmpty: bool
    }, ["grouping", "filter", "claims", "hideWhenEmpty"])
  }
};
var notificationTemplate = object({ title: text3(20000), message: text3(20000) });
var usageGroups = object({
  customGroups: list(object({ id: text3(64), label: text3(128), models: list(id), order: { type: "number" } })),
  modelAssignments: record(id),
  renamedGroups: record(text3(128))
}, ["customGroups", "modelAssignments", "renamedGroups"]);
var MACHINE = { scope: "instance" };
var PER_SURFACE = new Set([
  "useSystemTheme",
  "lightThemeId",
  "darkThemeId",
  "themeId",
  "fontSize",
  "chatFontSize",
  "terminalFontSize",
  "editorFontSize",
  "padding",
  "cornerRadius",
  "chatWidth",
  "wideChatLayoutEnabled",
  "streamingAutoFollowEnabled",
  "stickyUserHeader",
  "promptNavigatorEnabled",
  "sidebarViewMode",
  "sidebarListSessionGrouping",
  "sidebarGrouping",
  "sidebarKeepWorkInPlace",
  "sidebarKeepPinnedInPlace",
  "sidebarShowChatsSection",
  "sidebarShowWorkSection",
  "sidebarShowPinnedSection",
  "sidebarDetailedZoneRows",
  "sidebarShowSubagentSessions",
  "sidebarHiddenSections"
]);
var ROWS = {
  theme: [
    ["useSystemTheme", bool, { group: "theme" }],
    ["lightThemeId", id, { group: "theme", requires: "theme" }],
    ["darkThemeId", id, { group: "theme", requires: "theme" }],
    ["themeId", id, { group: "theme", requires: "theme", compare: false }]
  ],
  look: [
    ["fontSize", int(50, 200)],
    ["chatFontSize", int(50, 200)],
    ["terminalFontSize", int(9, 52)],
    ["editorFontSize", int(9, 32)],
    ["padding", int(50, 200)],
    ["cornerRadius", int(0, 32)],
    ["chatWidth", oneOf("default", "wider", "full")],
    ["wideChatLayoutEnabled", bool],
    ["streamingAutoFollowEnabled", bool],
    ["stickyUserHeader", bool],
    ["promptNavigatorEnabled", bool],
    ["uiFont", oneOf(...UI_FONTS)],
    ["monoFont", oneOf(...MONO_FONTS)],
    ["uiFontWeight", oneOf("regular", "balanced", "strong")],
    ["layoutAnimations", bool],
    ["locale", oneOf(...LOCALES)],
    ["timeFormatPreference", oneOf("auto", "12h", "24h")],
    ["weekStartPreference", oneOf("auto", "sunday", "monday")]
  ],
  sidebar: [
    ["sidebarViewMode", oneOf("projects", "timeline")],
    ["sidebarListSessionGrouping", oneOf("project", "time")],
    ["sidebarGrouping", oneOf("project", "time")],
    ["sidebarKeepWorkInPlace", bool],
    ["sidebarKeepPinnedInPlace", bool],
    ["sidebarShowChatsSection", bool],
    ["sidebarShowWorkSection", bool],
    ["sidebarShowPinnedSection", bool],
    ["sidebarDetailedZoneRows", bool],
    ["sidebarShowSubagentSessions", bool],
    ["sidebarHiddenSections", list(sidebarId, 500, true)],
    ["sidebarProjectDisplayMode", oneOf("all", "single")],
    ["sessionWorkIncludesPinned", bool],
    ["sidebarSessionBatchSize", int(3, 50)],
    ["sidebarProjectSortOrder", oneOf("manual", "a-z", "z-a", "date-added", "recent")],
    ["sidebarWorktreeNameByBranch", bool]
  ],
  chat: [
    ["showReasoningTraces", bool],
    ["collapsibleThinkingBlocks", bool],
    ["expandReasoningWhileStreaming", bool],
    ["showTextJustificationActivity", bool],
    ["chatRenderMode", oneOf("sorted", "live"), { group: "chatRender" }],
    ["activityRenderMode", oneOf("collapsed", "text", "grouped", "summary"), { group: "chatRender" }],
    ["mermaidRenderingMode", oneOf("svg", "ascii")],
    ["userMessageRenderingMode", oneOf("markdown", "plain")],
    ["collapsibleUserMessages", bool],
    ["showSplitAssistantMessageActions", bool],
    ["showToolFileIcons", bool],
    ["codeBlockLineWrap", bool],
    ["tableCellWrap", bool],
    ["copyMessagesAsPlainText", bool],
    ["keepEarlierReplies", bool],
    ["showTurnChangedFiles", bool],
    ["toolJsonViewMode", oneOf("summary", "formatted", "raw")]
  ],
  files: [
    ["diffLayoutPreference", oneOf("dynamic", "inline", "side-by-side")],
    ["diffWrapLines", bool],
    ["diffHideWhitespace", bool],
    ["referencePreviewNewestFirst", bool],
    ["referencePreviewCollapseDescription", bool],
    ["gitChangesViewMode", oneOf("flat", "tree")],
    ["gitmojiEnabled", bool, { reloadOnly: true }],
    ["defaultFileViewerPreview", bool, { reloadOnly: true }],
    ["directoryShowHidden", bool],
    ["filesViewShowGitignored", bool],
    ["fileEditorKeymap", oneOf("default", "vim")],
    ["fileEditorVimMappings", text3(1e4)],
    ["autoSaveEnabled", bool],
    ["fileEditorWrapLines", bool],
    ["confirmFileTreeMove", bool],
    ["fileTreeSide", oneOf("left", "right")],
    ["openLinksInBrowserPanel", bool],
    ["terminalCloseOnExit", bool],
    ["terminalOpenOnProjectAction", bool]
  ],
  composer: [
    ["autoCreateWorktree", bool, { reloadOnly: true }],
    ["sessionTabsEnabled", bool],
    ["sessionTabsPerWorkspace", bool],
    ["allowPromptingSubagentSessions", bool],
    ["inputSpellcheckEnabled", bool],
    ["enterToSend", bool, { companion: { enterToSendConfigured: true } }],
    ["mobileReturnKeySends", bool],
    ["largeTextPasteBehavior", oneOf("ask", "attach", "inline", "inline-double-paste")],
    ["documentAttachBehavior", oneOf("ask", "save", "convert")],
    ["savePastedImagesAsFiles", bool],
    ["followUpBehavior", oneOf("steer", "queue", "immediate")],
    ["inputHistoryScope", oneOf("global", "session")],
    ["inputHistoryLimit", int(1, 100)],
    ["draftStartersVisible", bool],
    ["sessionRecapEnabled", bool],
    ["sessionSuggestionEnabled", bool],
    ["sessionWorkEnabled", bool],
    ["sessionReviewOfferEnabled", bool],
    ["sessionGoalEnabled", bool],
    ["sessionGoalChecker", oneOf("classifier", "small-model")],
    ["sessionGoalMaxAutoTurns", int(1, 200)],
    ["sessionGoalDefaultBudgetEnabled", bool],
    ["sessionGoalDefaultBudget", int(1)],
    ["sessionCostAlertsEnabled", bool],
    ["sessionCostWarnThreshold", positive, { group: "sessionCost" }],
    ["sessionCostCriticalThreshold", positive, { group: "sessionCost" }],
    ["summarizeLastMessage", bool],
    ["summaryThreshold", int(0)],
    ["summaryLength", int(10)],
    ["maxLastMessageLength", int(10)],
    ["showDeletionDialog", bool],
    ["openTrackerLinksOnBoard", bool],
    ["dictationEnabled", bool],
    ["dictationAutoSend", bool],
    ["sttLanguage", text3(64)],
    ["sttCorrectTranscript", bool],
    ["responseStyleEnabled", bool],
    ["responseStylePreset", oneOf(...RESPONSE_STYLES)]
  ],
  notifications: [
    ["nativeNotificationsEnabled", bool],
    ["notificationMode", oneOf("always", "hidden-only")],
    ["notifyOnSubtasks", bool],
    ["notifyOnCompletion", bool],
    ["notifyOnPullRequests", bool],
    ["notifyOnError", bool],
    ["notifyOnQuestion", bool],
    ["showOpenCodeUpdateNotifications", bool]
  ],
  models: [
    ["favoriteModels", modelRefs(64)],
    ["hiddenModels", modelRefs(1024)],
    ["favoriteAgents", list(id, 500, true)],
    ["collapsedModelProviders", list(id, 500, true)],
    ["customProviderIcons", record(oneOf(...PROVIDER_ICONS), 256)],
    ["providerOrder", list(id)],
    ["reportUsage", bool],
    ["usageDisplayMode", oneOf("usage", "remaining")],
    ["usageDropdownProviders", list(id)],
    ["usageSelectedModels", record(list(id))],
    ["usageCollapsedFamilies", record(list(id, 500, true))],
    ["usageExpandedFamilies", record(list(id, 500, true))],
    ["usageModelGroups", record(usageGroups)]
  ],
  defaultModels: [
    ["defaultModel", id, { group: "defaultModel", reloadOnly: true, requires: "model" }],
    ["defaultVariant", id, { group: "defaultModel", reloadOnly: true, clearWith: "" }],
    ["defaultAgent", id, { group: "defaultModel", reloadOnly: true, requires: "agent" }],
    ["chatsDefaultModel", id, { group: "chatsDefaultModel", reloadOnly: true, requires: "model" }],
    ["chatsDefaultVariant", id, { group: "chatsDefaultModel", reloadOnly: true, clearWith: "" }],
    ["chatsDefaultAgent", id, { group: "chatsDefaultModel", reloadOnly: true, requires: "agent" }],
    ["smallModelUseDefault", bool, { group: "smallModel" }],
    ["smallModelOverride", id, { group: "smallModel", requires: "model" }],
    ["smallModelVariant", id, { group: "smallModel", clearWith: "" }],
    ["walkthroughModelOverride", id, { group: "walkthroughModel", requires: "model" }],
    ["walkthroughModelVariant", id, { group: "walkthroughModel", clearWith: "" }],
    ["fallbackModel", id, { group: "fallbackModel", requires: "model" }],
    ["fallbackVariant", id, { group: "fallbackModel", clearWith: "" }],
    ["zenModel", id, { reloadOnly: true, requires: "model" }],
    ["accountSwitchProviders", list(id, 500, true), { requires: "provider" }]
  ],
  personal: [
    ["responseStyleCustomInstructions", text3(50000)],
    ["globalBehaviorPrompt", text3(1024 * 1024)],
    ["notificationTemplates", object({ completion: notificationTemplate, error: notificationTemplate, question: notificationTemplate, subtask: notificationTemplate }, ["completion", "error", "question", "subtask"])],
    ["sttPrompt", text3(4096)],
    ["selectionApprovalText", text3(1000)],
    ["draftStarters", list(object({ type: oneOf("command", "skill"), name: id }))],
    ["shortcutOverrides", record(text3(128))],
    ["customUiFont", text3(100)],
    ["customMonoFont", text3(100)]
  ],
  layoutLists: [
    ["sidebarSections", list(sidebarSection, 29)],
    ["sidebarPageOrder", list(text3(128))],
    ["sidebarHiddenPages", list(text3(128), 500, true)],
    ["workStatusPanelEnabled", bool],
    ["workStatusSectionOrder", list(id), { group: "workStatusOrder" }],
    ["workStatusSectionOrderExplicit", bool, { group: "workStatusOrder" }],
    ["workStatusHiddenSections", list(id, 500, true), { group: "workStatusHidden" }],
    ["workStatusHiddenSectionsExplicit", bool, { group: "workStatusHidden" }]
  ],
  machine: [
    ["permissionDefaultMode", oneOf("ask", "safety", "auto"), MACHINE],
    ["messageSearchEnabled", bool, MACHINE],
    ["agentControlToolEnabled", bool, MACHINE],
    ["agentScheduleToolEnabled", bool, MACHINE],
    ["agentWebToolEnabled", bool, MACHINE],
    ["browserProvider", id, MACHINE],
    ["agentNotifyToolEnabled", bool, MACHINE],
    ["agentRenderToolEnabled", bool, MACHINE],
    ["agentUsageToolEnabled", bool, MACHINE],
    ["agentTerminalToolEnabled", bool, MACHINE],
    ["agentActionsToolEnabled", bool, MACHINE],
    ["agentImageToolEnabled", bool, MACHINE],
    ["agentSecretToolEnabled", bool, MACHINE],
    ["agentMemoryToolEnabled", bool, MACHINE],
    ["agentMemoryDreamingEnabled", bool, MACHINE],
    ["agentKnowledgeToolEnabled", bool, MACHINE],
    ["agentWorkflowToolEnabled", bool, MACHINE],
    ["agentWorkflowAutoApprove", bool, MACHINE],
    ["agentWorkflowAutoApproveLeads", bool, MACHINE],
    ["isolatedSpacesEnabled", bool, MACHINE],
    ["isolatedSpacesIdleStop", object({ enabled: bool, hours: int(1, 168) }), MACHINE],
    ["autoDeleteEnabled", bool, MACHINE],
    ["autoDeleteAfterDays", int(1, 365), MACHINE],
    ["sessionRetentionOnlyArchived", bool, MACHINE],
    ["sessionRetentionIncludeInWork", bool, MACHINE],
    ["sessionRetentionAction", oneOf("archive", "delete"), MACHINE],
    ["mergedWorktreeCleanupEnabled", bool, MACHINE],
    ["worktreeArchiveOnDoneEnabled", bool, MACHINE]
  ]
};
var CATALOG = Object.fromEntries(Object.entries(ROWS).flatMap(([category, rows]) => rows.map(([key, schema, extra]) => [key, {
  key,
  category,
  perSurface: PER_SURFACE.has(key),
  schema,
  ...extra,
  defaultOn: category !== "personal" && category !== "layoutLists"
}])));
var GROUPS = Object.values(CATALOG).reduce((groups, entry) => {
  if (entry.group)
    (groups[entry.group] ??= []).push(entry.key);
  return groups;
}, {});
var CATEGORY_LABELS = {
  theme: "Theme",
  look: "Look",
  sidebar: "Sidebar",
  chat: "Chat display",
  files: "Files, Git, terminal",
  composer: "Composer and sessions",
  notifications: "Notifications",
  models: "Models and usage",
  defaultModels: "Default models",
  personal: "Personal text",
  layoutLists: "Layout lists",
  machine: "This machine's OpenChamber"
};

// src/shared/types.ts
var SURFACES = ["web", "desktop", "vscode", "mobile"];
var isSurface = (value) => SURFACES.includes(value);
var unitsOf = (catalog) => {
  const units = new Set;
  for (const entry of Object.values(catalog)) {
    const base = entry.group ?? entry.key;
    units.add(base);
    if (entry.perSurface)
      for (const surface of SURFACES)
        units.add(`${base}@${surface}`);
  }
  return [...units];
};
var keysOf = (unit) => {
  const base = unit.split("@")[0] ?? unit;
  return Object.hasOwn(GROUPS, base) ? [...GROUPS[base]] : [base];
};
var slotOf = (unit) => {
  const slot = unit.split("@")[1];
  return isSurface(slot) ? slot : undefined;
};
var canonical = (value) => {
  if (Array.isArray(value))
    return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};
var comparable = (schema, value) => {
  if (schema?.type === "list" && Array.isArray(value)) {
    const items = value.map((item) => comparable(schema.item, item));
    return `[${(schema.set ? [...new Set(items)].sort() : items).join(",")}]`;
  }
  if (schema?.type === "record" && value !== null && typeof value === "object" && !Array.isArray(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${comparable(schema.value, value[key])}`).join(",")}}`;
  }
  return canonical(value);
};
var unitEquals = (entries, a, b) => {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const entry = byKey.get(key);
    if (entry?.compare === false)
      continue;
    const inA = Object.hasOwn(a, key);
    if (inA !== Object.hasOwn(b, key))
      return false;
    if (inA && comparable(entry?.schema, a[key]) !== comparable(entry?.schema, b[key]))
      return false;
  }
  return true;
};
// src/service/builtin-themes.json
var builtin_themes_default = {
  source: "@openchamber/web 2.8.2-canary.20261127.33 dist/assets bundle",
  ids: [
    "aura-dark",
    "aura-light",
    "aurora-dark",
    "aurora-light",
    "ayu-dark",
    "ayu-light",
    "carbonfox-dark",
    "carbonfox-light",
    "catppuccin-dark",
    "catppuccin-light",
    "cursor-dark",
    "cursor-light",
    "dracula-dark",
    "dracula-light",
    "everforest-dark",
    "everforest-light",
    "fields-of-the-shire-dark",
    "fields-of-the-shire-light",
    "flexoki-dark",
    "flexoki-light",
    "github-dark",
    "github-light",
    "gruvbox-dark",
    "gruvbox-light",
    "jetbrains-dark",
    "jetbrains-light",
    "kanagawa-dark",
    "kanagawa-light",
    "material-dark",
    "material-light",
    "mono-dark",
    "mono-light",
    "mono-plus-dark",
    "mono-plus-light",
    "monokai-dark",
    "monokai-light",
    "nightowl-dark",
    "nightowl-light",
    "nord-dark",
    "nord-light",
    "onedarkpro-dark",
    "onedarkpro-light",
    "openchamber-dark",
    "openchamber-light",
    "opencode-dark",
    "opencode-light",
    "osaka-jade-refined",
    "osaka-jade-refined-light",
    "patina-dark",
    "patina-light",
    "rosepine-dark",
    "rosepine-light",
    "solarized-dark",
    "solarized-light",
    "tokyonight-dark",
    "tokyonight-light",
    "vercel-dark",
    "vercel-light",
    "vesper-dark",
    "vesper-light",
    "vitesse-dark-dark",
    "vitesse-light-light"
  ]
};

// src/service/availability.ts
var CACHE_MS = 60000;
var CALL_TIMEOUT_MS = 1e4;
var MODEL_TYPES = ["chat", "image"];
var AUTO_MODEL = { provider: "openchamber", model: "auto" };
var BARE_MODEL_PROVIDER = { zenModel: "zen" };
var THEME_ALIASES = { "app-light": "flexoki-light", "app-dark": "flexoki-dark" };
var BUILTIN_THEMES = new Set(builtin_themes_default.ids);
var UNITS = new Set(unitsOf(CATALOG));
var isRecord3 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var field = (value, key) => value !== null && typeof value === "object" ? value[key] : undefined;
var nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
var routeOf = (kind) => `GET /api/${kind}`;
var modelEntryOf = (entry) => {
  if (!isRecord3(entry))
    return;
  const { id, modelID, providerID, variants, enabled } = entry;
  if (!nonEmpty(id) || !nonEmpty(modelID) || !nonEmpty(providerID) || !Array.isArray(variants) || typeof enabled !== "boolean")
    return;
  const variantIds = variants.map((variant) => field(variant, "id"));
  if (!variantIds.every(nonEmpty))
    return;
  return { id, modelID, providerID, variants: variantIds, enabled };
};
var modelSlotOf = (raw) => {
  const text = (key) => {
    const value = field(raw, key);
    return nonEmpty(value) ? value : undefined;
  };
  const entry = modelEntryOf(raw);
  const slot = { providerID: text("providerID"), id: text("id"), modelID: text("modelID") };
  if (entry !== undefined)
    slot.entry = entry;
  return slot;
};
var parseRemoteCatalog = (kind, body, name = "that machine") => {
  if (!isRecord3(body) || !nonEmpty(field(body.location, "directory")) || !Array.isArray(body.data)) {
    return { ok: false, reason: `${routeOf(kind)} on ${name} returned an unexpected shape` };
  }
  const models = [];
  const ids = new Set;
  let malformed = 0;
  for (const entry of body.data) {
    if (kind === "model") {
      const slot = modelSlotOf(entry);
      if (slot.entry === undefined)
        malformed += 1;
      models.push(slot);
      continue;
    }
    const id = field(entry, "id");
    if (isRecord3(entry) && nonEmpty(id))
      ids.add(id);
    else
      malformed += 1;
  }
  return { ok: true, models, ids, malformed };
};
var findModel = (models, provider, model) => {
  const own = models.filter((slot) => slot.providerID === provider);
  const exact = own.find((slot) => slot.id === model);
  if (exact !== undefined)
    return exact.entry === undefined ? { state: "unprovable" } : { state: "found", entry: exact.entry };
  const fallback = own.find((slot) => slot.entry?.modelID === model)?.entry;
  if (fallback !== undefined)
    return { state: "found", entry: fallback };
  const tainted = models.some((slot) => slot.entry === undefined && (slot.providerID === provider || slot.providerID === undefined));
  return tainted ? { state: "unprovable" } : { state: "absent" };
};
var themeIdOf = (raw) => {
  if (!raw || typeof raw !== "object")
    return;
  const metadata = field(raw, "metadata");
  const colors = field(raw, "colors");
  if (!metadata || typeof metadata !== "object" || !colors || typeof colors !== "object")
    return;
  const id = field(metadata, "id");
  const variant = field(metadata, "variant");
  if (!nonEmpty(id) || !nonEmpty(field(metadata, "name")) || variant !== "light" && variant !== "dark")
    return;
  const primary = field(colors, "primary");
  const surface = field(colors, "surface");
  const interactive = field(colors, "interactive");
  const status = field(colors, "status");
  const syntax = field(colors, "syntax");
  const syntaxBase = syntax && typeof syntax === "object" ? field(syntax, "base") : undefined;
  if (!primary || !surface || !interactive || !status || !syntaxBase)
    return;
  const required = [
    field(primary, "base"),
    ...["background", "foreground", "muted", "mutedForeground", "elevated"].map((key) => field(surface, key)),
    field(interactive, "border"),
    ...["error", "warning", "success", "info"].map((key) => field(status, key)),
    ...["keyword", "string", "number", "function", "variable", "type", "comment", "operator"].map((key) => field(syntaxBase, key))
  ];
  return required.every(nonEmpty) ? id.trim() : undefined;
};
var variantKeyOf = (entry, keys) => entry.group === undefined ? undefined : keys.find((key) => key.endsWith("Variant") && CATALOG[key]?.group === entry.group);
var refsOf = (value, entries) => {
  const keys = Object.keys(value);
  const refs = [];
  for (const entry of entries) {
    const current = value[entry.key];
    if (entry.requires === "provider" && Array.isArray(current)) {
      for (const id of current)
        if (typeof id === "string")
          refs.push({ kind: "provider", id });
      continue;
    }
    if (entry.requires === undefined || typeof current !== "string")
      continue;
    if (entry.requires !== "model") {
      refs.push({ kind: entry.requires, id: current });
      continue;
    }
    const ref = { kind: "model", id: current };
    const variantKey = variantKeyOf(entry, keys);
    const variant = variantKey === undefined ? undefined : value[variantKey];
    if (typeof variant === "string")
      ref.variant = variant;
    const bareProvider = BARE_MODEL_PROVIDER[entry.key];
    if (bareProvider !== undefined)
      ref.bareProvider = bareProvider;
    refs.push(ref);
  }
  return refs;
};
var resolveModel = (ref) => {
  const value = ref.id.trim();
  const separator = value.indexOf("/");
  if (separator < 0)
    return value && ref.bareProvider ? { provider: ref.bareProvider, model: value } : undefined;
  const provider = value.slice(0, separator).trim();
  const model = value.slice(separator + 1).trim();
  return provider && model ? { provider, model } : undefined;
};
var parseThemeList = (body, name = "that machine") => {
  const themes = field(body, "themes");
  if (!isRecord3(body) || !Array.isArray(themes))
    return { ok: false, reason: `${routeOf("config/themes")} on ${name} returned an unexpected shape` };
  const ids = new Set;
  let malformed = 0;
  for (const theme of themes) {
    const id = themeIdOf(theme);
    if (id === undefined)
      malformed += 1;
    else
      ids.add(id);
  }
  return { ok: true, ids, malformed };
};
var createAvailability = (deps = {}) => {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const cache = new Map;
  const cached = (key, load) => {
    const at = now();
    const hit = cache.get(key);
    if (hit && at - hit.at < CACHE_MS)
      return hit.value;
    for (const [stale, entry] of cache)
      if (at - entry.at >= CACHE_MS)
        cache.delete(stale);
    const value = load();
    cache.set(key, { at, value });
    return value;
  };
  const getJson = async (target, route, search) => {
    let response;
    try {
      response = await doFetch(`${target.url.replace(/\/+$/, "")}${route.slice(4)}${search}`, {
        headers: { Accept: "application/json", Authorization: `Bearer ${target.bearer}` },
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
      });
    } catch {
      return { ok: false, reason: `${route} on ${target.name} could not be reached` };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, reason: `${route} on ${target.name} answered ${response.status}` };
    }
    try {
      return { ok: true, body: await response.json() };
    } catch {
      return { ok: false, reason: `${route} on ${target.name} did not return JSON` };
    }
  };
  const keyOf = (target, what) => `${target.id}
${target.url}
${createHash("sha256").update(target.bearer).digest("hex")}
${what}`;
  const catalog = (target, kind) => cached(keyOf(target, kind), async () => {
    const query = new URLSearchParams;
    if (kind === "model")
      for (const type of MODEL_TYPES)
        query.append("types", type);
    const answer = await getJson(target, routeOf(kind), query.size > 0 ? `?${query.toString()}` : "");
    return answer.ok ? parseRemoteCatalog(kind, answer.body, target.name) : answer;
  });
  const themes = (target) => cached(keyOf(target, "themes"), async () => {
    const answer = await getJson(target, routeOf("config/themes"), "");
    return answer.ok ? parseThemeList(answer.body, target.name) : answer;
  });
  const checkTheme = async (id, target) => {
    if (BUILTIN_THEMES.has(THEME_ALIASES[id] ?? id))
      return;
    const list = await themes(target);
    if (!list.ok)
      return { unknown: `cannot check theme "${id}": ${list.reason}` };
    if (list.ids.has(id))
      return;
    if (list.malformed > 0)
      return { unknown: `cannot check theme "${id}": the theme list from ${target.name} has malformed entries` };
    return { missing: `theme "${id}" is not installed on ${target.name}` };
  };
  const checkRemote = async (ref, target) => {
    const model = ref.kind === "model" ? resolveModel(ref) : undefined;
    if (ref.kind === "model" && model === undefined)
      return { unknown: `cannot check model "${ref.id}": it names no provider` };
    if (model !== undefined && model.provider === AUTO_MODEL.provider && model.model === AUTO_MODEL.model)
      return;
    const name = model === undefined ? ref.id : `${model.provider}/${model.model}`;
    const listing = await catalog(target, ref.kind);
    if (!listing.ok)
      return { unknown: `cannot check ${ref.kind} "${name}": ${listing.reason}` };
    const unprovable = { unknown: `cannot check ${ref.kind} "${name}": the list from ${target.name} has malformed entries` };
    if (model === undefined) {
      if (listing.ids.has(ref.id))
        return;
      return listing.malformed > 0 ? unprovable : { missing: `${ref.kind} "${name}" is not available on ${target.name}` };
    }
    const lookup = findModel(listing.models, model.provider, model.model);
    if (lookup.state === "unprovable")
      return unprovable;
    if (lookup.state === "absent")
      return { missing: `model "${name}" is not available on ${target.name}` };
    const { entry } = lookup;
    if (!entry.enabled)
      return { missing: `model "${name}" is turned off on ${target.name}` };
    if (ref.variant !== undefined && entry.variants.length > 0 && !entry.variants.includes(ref.variant)) {
      return { missing: `variant "${ref.variant}" of model "${name}" is not available on ${target.name}` };
    }
    return;
  };
  const check = async (unit, value, target) => {
    if (!UNITS.has(unit))
      return { supported: false };
    const allowed = keysOf(unit);
    const entries = [];
    for (const key of Object.keys(value)) {
      const entry = allowed.includes(key) ? CATALOG[key] : undefined;
      if (entry === undefined)
        return { supported: false };
      entries.push(entry);
    }
    const refs = refsOf(value, entries);
    const verdicts = await Promise.all(refs.map((ref) => ref.kind === "theme" ? checkTheme(ref.id, target) : checkRemote(ref, target)));
    const missing = [...new Set(verdicts.flatMap((verdict) => verdict && ("missing" in verdict) ? [verdict.missing] : []))];
    if (missing.length > 0)
      return { supported: true, blocked: missing.join("; ") };
    const unknown = [...new Set(verdicts.flatMap((verdict) => verdict && ("unknown" in verdict) ? [verdict.unknown] : []))];
    return unknown.length > 0 ? { supported: true, unknown: unknown.join("; ") } : { supported: true };
  };
  const forget = (machineId) => {
    for (const key of cache.keys())
      if (key.startsWith(`${machineId}
`))
        cache.delete(key);
  };
  return { check, forget };
};

// src/shared/validate.ts
var MAX_UNIT_BYTES = 32 * 1024;
var SESSION_COST_DEFAULTS = { warn: 5, critical: 20 };
var isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var check = (schema, value, path) => {
  switch (schema.type) {
    case "boolean":
      return typeof value === "boolean" ? undefined : `${path} must be true or false`;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value))
        return `${path} must be a number`;
      if (schema.integer && !Number.isInteger(value))
        return `${path} must be a whole number`;
      if (schema.min !== undefined && value < schema.min)
        return schema.min === Number.MIN_VALUE ? `${path} must be above 0` : `${path} is below ${schema.min}`;
      if (schema.max !== undefined && value > schema.max)
        return `${path} is above ${schema.max}`;
      return;
    case "string":
      if (typeof value !== "string")
        return `${path} must be text`;
      if (schema.enum && !schema.enum.includes(value))
        return `${path} is not one of ${schema.enum.join(", ")}`;
      if (schema.nonBlank && value.trim() === "")
        return `${path} must not be blank`;
      return value.length > schema.maxLength ? `${path} is longer than ${schema.maxLength} characters` : undefined;
    case "list":
      if (!Array.isArray(value))
        return `${path} must be a list`;
      if (value.length > schema.maxItems)
        return `${path} has more than ${schema.maxItems} items`;
      for (const [index, item] of value.entries()) {
        const reason = check(schema.item, item, `${path}[${index}]`);
        if (reason)
          return reason;
      }
      return;
    case "object":
      if (!isPlainObject(value))
        return `${path} must be an object`;
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(schema.fields, key))
          return `${path}.${key} is not a known field`;
      }
      for (const [key, field] of Object.entries(schema.fields)) {
        if (!Object.hasOwn(value, key)) {
          if (schema.optional?.includes(key))
            continue;
          return `${path}.${key} is missing`;
        }
        const reason = check(field, value[key], `${path}.${key}`);
        if (reason)
          return reason;
      }
      return;
    case "record": {
      if (!isPlainObject(value))
        return `${path} must be an object`;
      const keys = Object.keys(value);
      if (keys.length > schema.maxKeys)
        return `${path} has more than ${schema.maxKeys} entries`;
      for (const key of keys) {
        const reason = check(schema.value, value[key], `${path}.${key}`);
        if (reason)
          return reason;
      }
      return;
    }
    case "tagged": {
      if (!isPlainObject(value))
        return `${path} must be an object`;
      const tag = value[schema.tag];
      if (typeof tag !== "string" || !Object.hasOwn(schema.shapes, tag))
        return `${path}.${schema.tag} is not one of ${Object.keys(schema.shapes).join(", ")}`;
      return check(schema.shapes[tag], value, path);
    }
  }
};
var stripToSchema = (schema, value) => {
  switch (schema.type) {
    case "list":
      return Array.isArray(value) ? value.map((item) => stripToSchema(schema.item, item)) : value;
    case "record":
      return isPlainObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripToSchema(schema.value, item)])) : value;
    case "object":
      return isPlainObject(value) ? Object.fromEntries(Object.keys(schema.fields).filter((key) => Object.hasOwn(value, key)).map((key) => [key, stripToSchema(schema.fields[key], value[key])])) : value;
    case "tagged": {
      if (!isPlainObject(value))
        return value;
      const tag = value[schema.tag];
      return typeof tag === "string" && Object.hasOwn(schema.shapes, tag) ? stripToSchema(schema.shapes[tag], value) : value;
    }
    default:
      return value;
  }
};
var stripUnit = (value) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, CATALOG[key] ? stripToSchema(CATALOG[key].schema, item) : item]));
var validateUnit = (unit, value) => {
  const [base = "", slot, ...rest] = unit.split("@");
  if (rest.length > 0 || slot !== undefined && !isSurface(slot))
    return { ok: false, reason: `${unit} has an unknown slot` };
  const keys = Object.hasOwn(GROUPS, base) ? GROUPS[base] : Object.hasOwn(CATALOG, base) && !CATALOG[base].group ? [base] : undefined;
  if (!keys)
    return { ok: false, reason: `${unit} is not a known unit` };
  if (slot !== undefined && !keys.every((key) => CATALOG[key]?.perSurface))
    return { ok: false, reason: `${base} has no ${slot} slot` };
  if (!isPlainObject(value))
    return { ok: false, reason: `${unit} value must be an object` };
  for (const key of Object.keys(value)) {
    if (!keys.includes(key))
      return { ok: false, reason: `${key} is not part of ${unit}` };
    const entry = CATALOG[key];
    if (!entry)
      return { ok: false, reason: `${key} is not a known key` };
    const reason = check(entry.schema, value[key], key);
    if (reason)
      return { ok: false, reason };
  }
  if (base === "sessionCost") {
    const warn = value.sessionCostWarnThreshold ?? SESSION_COST_DEFAULTS.warn;
    const critical = value.sessionCostCriticalThreshold ?? SESSION_COST_DEFAULTS.critical;
    if (warn >= critical)
      return { ok: false, reason: `sessionCostWarnThreshold (${warn}) must be below sessionCostCriticalThreshold (${critical})` };
  }
  if (Array.isArray(value.sidebarSections)) {
    const seen = new Set;
    for (const [index, section] of value.sidebarSections.entries()) {
      const id = isPlainObject(section) && typeof section.id === "string" ? section.id.trim() : "";
      if (seen.has(id))
        return { ok: false, reason: `sidebarSections[${index}].id ${JSON.stringify(id)} is used twice` };
      if (isPlainObject(section) && section.kind === "custom" && BUILTIN_SIDEBAR_SECTIONS.includes(id))
        return { ok: false, reason: `sidebarSections[${index}].id ${JSON.stringify(id)} is reserved for a built-in section` };
      seen.add(id);
    }
  }
  const bytes = new TextEncoder().encode(canonical(value)).length;
  return bytes > MAX_UNIT_BYTES ? { ok: false, reason: `${unit} is ${bytes} bytes, more than ${MAX_UNIT_BYTES}` } : { ok: true };
};

// src/service/differences.ts
import { createHash as createHash2 } from "node:crypto";

// src/shared/defaults.ts
var DEFAULTS = {
  agentActionsToolEnabled: false,
  agentControlToolEnabled: true,
  agentImageToolEnabled: false,
  agentKnowledgeToolEnabled: true,
  agentMemoryDreamingEnabled: false,
  agentMemoryToolEnabled: false,
  agentNotifyToolEnabled: false,
  agentRenderToolEnabled: true,
  agentSecretToolEnabled: true,
  agentTerminalToolEnabled: false,
  agentUsageToolEnabled: false,
  agentWebToolEnabled: true,
  agentWorkflowToolEnabled: false,
  allowPromptingSubagentSessions: false,
  autoDeleteAfterDays: 30,
  autoDeleteEnabled: false,
  autoSaveEnabled: true,
  browserProvider: "builtin",
  chatFontSize: 100,
  codeBlockLineWrap: true,
  collapsedModelProviders: [],
  collapsibleThinkingBlocks: true,
  collapsibleUserMessages: true,
  confirmFileTreeMove: true,
  copyMessagesAsPlainText: true,
  cornerRadius: 18,
  customMonoFont: "",
  customProviderIcons: {},
  customUiFont: "",
  diffHideWhitespace: false,
  diffLayoutPreference: "inline",
  diffWrapLines: false,
  documentAttachBehavior: "ask",
  draftStartersVisible: true,
  editorFontSize: 12,
  expandReasoningWhileStreaming: false,
  favoriteAgents: [],
  favoriteModels: [],
  fileEditorKeymap: "default",
  fileEditorVimMappings: "",
  fileEditorWrapLines: true,
  fileTreeSide: "right",
  fontSize: 100,
  gitChangesViewMode: "flat",
  hiddenModels: [],
  inputSpellcheckEnabled: false,
  isolatedSpacesEnabled: false,
  keepEarlierReplies: true,
  largeTextPasteBehavior: "ask",
  layoutAnimations: true,
  maxLastMessageLength: 250,
  mergedWorktreeCleanupEnabled: false,
  mermaidRenderingMode: "svg",
  mobileReturnKeySends: false,
  monoFont: "system-mono",
  nativeNotificationsEnabled: false,
  notificationMode: "hidden-only",
  notifyOnCompletion: true,
  notifyOnError: true,
  notifyOnPullRequests: true,
  notifyOnQuestion: true,
  notifyOnSubtasks: true,
  openLinksInBrowserPanel: false,
  openTrackerLinksOnBoard: true,
  padding: 100,
  promptNavigatorEnabled: true,
  providerOrder: [],
  reportUsage: true,
  savePastedImagesAsFiles: false,
  selectionApprovalText: "",
  sessionGoalChecker: "small-model",
  sessionGoalDefaultBudget: 200000,
  sessionGoalDefaultBudgetEnabled: false,
  sessionGoalEnabled: true,
  sessionGoalMaxAutoTurns: 20,
  sessionRecapEnabled: true,
  sessionRetentionAction: "archive",
  sessionRetentionIncludeInWork: false,
  sessionRetentionOnlyArchived: false,
  sessionReviewOfferEnabled: false,
  sessionSuggestionEnabled: true,
  sessionTabsEnabled: false,
  sessionTabsPerWorkspace: false,
  sessionWorkEnabled: true,
  sessionWorkIncludesPinned: false,
  shortcutOverrides: {},
  showDeletionDialog: true,
  showOpenCodeUpdateNotifications: true,
  showSplitAssistantMessageActions: false,
  showToolFileIcons: true,
  showTurnChangedFiles: false,
  sidebarHiddenPages: [],
  sidebarHiddenSections: [],
  sidebarKeepPinnedInPlace: true,
  sidebarKeepWorkInPlace: false,
  sidebarListSessionGrouping: "project",
  sidebarPageOrder: [],
  sidebarProjectDisplayMode: "all",
  sidebarProjectSortOrder: "manual",
  sidebarSections: [{ kind: "builtin", id: "pages" }, { kind: "builtin", id: "chats" }, { kind: "builtin", id: "pinned" }, { kind: "builtin", id: "work" }, { kind: "builtin", id: "projects" }],
  sidebarShowChatsSection: true,
  sidebarShowPinnedSection: true,
  sidebarShowSubagentSessions: true,
  sidebarShowWorkSection: true,
  sidebarViewMode: "timeline",
  sidebarWorktreeNameByBranch: false,
  stickyUserHeader: false,
  summarizeLastMessage: false,
  summaryLength: 100,
  summaryThreshold: 200,
  tableCellWrap: true,
  terminalCloseOnExit: true,
  terminalFontSize: 14,
  terminalOpenOnProjectAction: true,
  timeFormatPreference: "auto",
  toolJsonViewMode: "summary",
  uiFont: "system",
  uiFontWeight: "regular",
  userMessageRenderingMode: "markdown",
  weekStartPreference: "auto",
  workStatusPanelEnabled: true,
  worktreeArchiveOnDoneEnabled: false
};
var SIBLING_DEFAULTS = {
  chatWidth: { sibling: "wideChatLayoutEnabled", whenTrue: "wider", otherwise: "default" }
};

// src/service/differences.ts
var SHOWN_VIEWS = ["desktop", "web", "mobile"];
var COUNTED = new Set(["differs", "blocked", "didNotStick"]);
var entriesOf = (unit) => keysOf(unit).flatMap((key) => Object.hasOwn(CATALOG, key) ? [CATALOG[key]] : []);
var ROW_DEFS = unitsOf(CATALOG).flatMap((unit) => {
  const entries = entriesOf(unit);
  const slot = slotOf(unit);
  const perView = entries.every((entry) => entry.perSurface);
  if (slot === undefined ? perView : !SHOWN_VIEWS.includes(slot))
    return [];
  return [{ id: unit, category: entries[0].category, keys: entries.map((entry) => entry.key), view: slot ?? "all", reloadOnly: entries.some((entry) => entry.reloadOnly === true), entries }];
});
var computerIdOf = (unit) => `${unit.split("@")[0]}@computer`;
var COMPUTER_DEFS = ROW_DEFS.filter((row) => row.view === "desktop").map((row) => {
  const base = row.id.split("@")[0];
  return { ...row, id: `${base}@computer`, view: "computer", slots: { desktop: `${base}@desktop`, web: `${base}@web` } };
});
var SLOT_BY_ID = new Map(ROW_DEFS.map((row) => [row.id, row]));
var ROW_BY_ID = new Map([...ROW_DEFS, ...COMPUTER_DEFS].map((row) => [row.id, row]));
var displayDefs = (separate) => separate ? ROW_DEFS : ROW_DEFS.flatMap((row) => {
  if (row.view === "web")
    return [];
  return row.view === "desktop" ? [ROW_BY_ID.get(computerIdOf(row.id))] : [row];
});
var slotUnitOf = (row) => row.slots?.desktop ?? row.id;
var CATEGORY_IDS = [...new Set(Object.values(CATALOG).map((entry) => entry.category))];
var defaultCategories = () => Object.fromEntries(CATEGORY_IDS.map((category) => [category, Object.values(CATALOG).find((entry) => entry.category === category).defaultOn]));
var pairKey = (machineId, rowId) => `${machineId}|${rowId}`;
var hashOf = (value) => createHash2("sha256").update(value === null ? "null" : canonical(value)).digest("hex");
var combinedHash = (desktop, web) => createHash2("sha256").update(canonical([hashOf(desktop), hashOf(web)])).digest("hex");
var cellOf = (row, values, main) => {
  if (!row.slots) {
    const value = values[row.id] ?? null;
    return { value, hash: hashOf(value) };
  }
  const desktop = values[row.slots.desktop] ?? null;
  const web = values[row.slots.web] ?? null;
  return {
    value: main === "desktop" ? desktop : web,
    hash: combinedHash(desktop, web),
    slots: { desktop: { value: desktop, hash: hashOf(desktop) }, web: { value: web, hash: hashOf(web) } }
  };
};
var targetSlots = (row, cell) => row.slots && cell.slots ? [{ rowId: row.slots.desktop, value: cell.slots.desktop.value }, { rowId: row.slots.web, value: cell.slots.web.value }] : [{ rowId: row.id, value: cell.value }];
var isKept = (row, kept) => {
  if (kept.includes(row.id))
    return true;
  if (row.slots)
    return kept.includes(row.slots.desktop) || kept.includes(row.slots.web);
  return (row.view === "desktop" || row.view === "web") && kept.includes(computerIdOf(row.id));
};
var sameValue = (row, a, b) => unitEquals(row.entries, a ?? {}, b ?? {});
var unresettable = (row, from, to) => row.keys.filter((key) => (from === null || !Object.hasOwn(from, key)) && to !== null && Object.hasOwn(to, key) && CATALOG[key].compare !== false && (from === null || CATALOG[key].clearWith === undefined));
var staticDefault = (key) => Object.hasOwn(DEFAULTS, key) ? DEFAULTS[key] : undefined;
var parentDefaults = (parentValues, view) => (key) => {
  const rule = SIBLING_DEFAULTS[key];
  if (!rule)
    return staticDefault(key);
  const sibling = CATALOG[rule.sibling];
  const unit = sibling?.perSurface ? `${rule.sibling}@${view}` : rule.sibling;
  return parentValues?.[unit]?.[rule.sibling] === true ? rule.whenTrue : rule.otherwise;
};
var parentViewOf = (row, parentMain) => row.view === "computer" || row.view === "all" ? parentMain : row.view;
var withDefaults = (row, parent, target, defaultOf = staticDefault) => {
  const filled = { ...parent ?? {} };
  for (const key of row.keys) {
    const value = defaultOf(key);
    if (Object.hasOwn(filled, key) || target === null || !Object.hasOwn(target, key) || value === undefined)
      continue;
    filled[key] = value;
  }
  return Object.keys(filled).length === 0 ? null : filled;
};
var withActiveTheme = (row, value, target) => {
  if (value === null || !row.keys.includes("themeId") || Object.hasOwn(value, "themeId") || target === null || typeof target.themeId !== "string")
    return value;
  const active = target.themeId === target.darkThemeId ? value.darkThemeId : target.themeId === target.lightThemeId ? value.lightThemeId : undefined;
  return typeof active === "string" ? { ...value, themeId: active } : value;
};
var sameAsParent = (row, parent, target, defaultOf = staticDefault) => sameValue(row, parent, target) || sameValue(row, withDefaults(row, parent, target, defaultOf), target);
var stateOf = (input, machineId, row, mine, parentValue, defaultOf) => {
  const key = pairKey(machineId, row.id);
  const follow = input.follow[machineId];
  if (follow && follow.categories[row.category] === false)
    return { state: "notFollowed" };
  if (follow && isKept(row, follow.keepDifferent))
    return { state: "keepDifferent" };
  const slots = targetSlots(row, mine);
  if (input.didNotStick[key]?.hash === mine.hash || row.slots && slots.some((slot) => input.didNotStick[pairKey(machineId, slot.rowId)]?.hash === hashOf(slot.value)))
    return { state: "didNotStick" };
  const defaults = [...new Set(slots.flatMap((slot) => unresettable(row, parentValue, slot.value)))];
  const reason = input.blocked[key];
  if (reason !== undefined)
    return { state: "blocked", reason, ...defaults.length === 0 && parentValue !== null ? { fix: "force" } : {} };
  if (defaults.length > 0) {
    const known = defaults.every((name) => defaultOf(name) !== undefined);
    const used = `${defaults.join(", ")} ${defaults.length === 1 ? "uses" : "use"} OpenChamber's default on the parent.`;
    return known ? { state: "blocked", reason: used, fix: "reset" } : { state: "blocked", reason: `${used} Settings Sync does not know that default, so it cannot reset it.` };
  }
  return { state: "differs" };
};
var VIEW_ORDER = ["computer", "desktop", "web", "mobile"];
var signatureOf = (row) => JSON.stringify([
  Object.entries(row.values).map(([id, cell]) => [id, cell.hash]).sort(),
  row.differences.map((difference) => [difference.machineId, difference.state, difference.reason ?? null, difference.fix ?? null]).sort()
]);
var groupViews = (rows) => {
  const byBase = new Map;
  for (const row of rows)
    if (row.view !== "all" && row.view !== "computer")
      byBase.set(row.id.split("@")[0], [...byBase.get(row.id.split("@")[0]) ?? [], row]);
  for (const [base, members] of byBase) {
    const bySignature = new Map;
    for (const row of members)
      bySignature.set(signatureOf(row), [...bySignature.get(signatureOf(row)) ?? [], row]);
    for (const same of bySignature.values()) {
      const views = VIEW_ORDER.filter((view) => same.some((row) => row.view === view));
      for (const row of same)
        row.group = `${base}@${views.join("+")}`;
    }
  }
};
var countGroups = (rows, lastSeenAt) => {
  const counted = new Map;
  for (const row of rows) {
    for (const difference of row.differences) {
      if (!COUNTED.has(difference.state))
        continue;
      const key = `${row.group}|${difference.machineId}`;
      counted.set(key, Math.max(counted.get(key) ?? 0, difference.since));
    }
  }
  return { differences: counted.size, new: [...counted.values()].filter((since) => since > lastSeenAt).length };
};
var computeDifferences = (input) => {
  const firstSeen = {};
  const hashes = {};
  const parentValues = input.parentId === undefined ? undefined : input.values[input.parentId];
  const online = input.machineIds.filter((id) => input.values[id] !== undefined);
  for (const [key, entry] of Object.entries(input.firstSeen)) {
    const machineId = key.slice(0, key.indexOf("|"));
    if (machineId === input.parentId || !input.machineIds.includes(machineId))
      continue;
    if (parentValues === undefined || input.values[machineId] === undefined)
      firstSeen[key] = entry;
  }
  const mainOf = (id) => input.mainWindow?.[id] ?? "web";
  const rows = displayDefs(input.separate === true).map((def) => {
    const values = {};
    for (const id of online) {
      const cell = cellOf(def, input.values[id], mainOf(id));
      values[id] = cell;
      (hashes[id] ??= {})[def.id] = cell.hash;
    }
    const differences = [];
    if (parentValues !== undefined && input.parentId !== undefined) {
      const parent = values[input.parentId];
      for (const id of online) {
        if (id === input.parentId)
          continue;
        const mine = values[id];
        const defaultOf = parentDefaults(parentValues, parentViewOf(def, mainOf(input.parentId)));
        if (targetSlots(def, mine).every((slot) => sameAsParent(def, parent.value, slot.value, defaultOf)))
          continue;
        const key = pairKey(id, def.id);
        const known = input.firstSeen[key];
        let seen;
        if (known && known.parentHash === parent.hash && known.machineHash === mine.hash) {
          seen = known;
        } else {
          const lastParent = known ? known.parentHash : input.lastHashes[input.parentId]?.[def.id];
          const lastMine = known ? known.machineHash : input.lastHashes[id]?.[def.id];
          const parentMoved = lastParent !== undefined && lastParent !== parent.hash;
          const mineMoved = lastMine !== undefined && lastMine !== mine.hash;
          const changedOn = lastParent === undefined || lastMine === undefined || parentMoved === mineMoved ? "unknown" : parentMoved ? "parent" : "machine";
          seen = { since: input.now, changedOn, parentHash: parent.hash, machineHash: mine.hash };
        }
        firstSeen[key] = seen;
        const { state, reason, fix } = stateOf(input, id, def, mine, parent.value, defaultOf);
        differences.push({ machineId: id, state, ...reason === undefined ? {} : { reason }, ...fix === undefined ? {} : { fix }, since: seen.since, changedOn: seen.changedOn });
      }
    }
    return { id: def.id, group: def.id, category: def.category, keys: [...def.keys], view: def.view, reloadOnly: def.reloadOnly, values, differences };
  });
  groupViews(rows);
  return { rows, counts: countGroups(rows, input.lastSeenAt), firstSeen, hashes };
};

// src/service/apply.ts
var MAX_APPLY_ITEMS = 200;
var STALE_TEXT = "The value changed since the screen showed it. Look again and apply again.";
var viewWords = { all: "", desktop: " (desktop app)", web: " (browser)", mobile: " (phone)", computer: " (desktop app and browser)" };
var rowLabel = (row) => `${row.id.split("@")[0]}${viewWords[row.view]}`;
var applyItems = async (items, deps) => {
  const results = items.map(() => {
    return;
  });
  const written = [];
  const uncertain = [];
  const groups = new Map;
  const settle = (index, result, text) => {
    results[index] = { rowId: items[index].rowId, to: items[index].to, result, ...text === undefined ? {} : { text } };
  };
  items.forEach((item, index) => {
    const row = ROW_BY_ID.get(item.rowId);
    if (!row)
      return settle(index, "failed", "This setting is not one Settings Sync knows.");
    if (deps.nameOf(item.from) === undefined || deps.nameOf(item.to) === undefined)
      return settle(index, "failed", "That machine is not in the list any more.");
    if (item.from === item.to)
      return settle(index, "failed", "A setting cannot be copied to the machine it comes from.");
    if (deps.parentId === undefined)
      return settle(index, "failed", "Choose a parent machine first.");
    if (item.from !== deps.parentId && item.to !== deps.parentId)
      return settle(index, "failed", "Settings are copied from the parent or into the parent only.");
    groups.set(item.to, [...groups.get(item.to) ?? [], index]);
  });
  const mainOf = (id) => deps.mainWindow?.(id) ?? "web";
  const readAll = async (ids) => {
    const reads = new Map;
    for (const id of ids)
      reads.set(id, await deps.read(id));
    return reads;
  };
  for (const [to, indexes] of groups) {
    const sources = [...new Set(indexes.map((index) => items[index].from))];
    const firstReads = await readAll([to, ...sources]);
    const target = firstReads.get(to);
    if (!target.ok) {
      for (const index of indexes)
        settle(index, target.kind, target.text);
      continue;
    }
    const candidates = [];
    const slotsOf = new Map;
    const forcedOf = new Map;
    for (const index of indexes) {
      const item = items[index];
      const row = ROW_BY_ID.get(item.rowId);
      const source = firstReads.get(item.from);
      if (!source.ok) {
        settle(index, source.kind, source.text);
        continue;
      }
      const fromCell = cellOf(row, source.rows, mainOf(item.from));
      const toCell = cellOf(row, target.rows, mainOf(to));
      const fromValue = fromCell.value;
      const defaultOf = parentDefaults(source.rows, parentViewOf(row, mainOf(item.from)));
      const slots = targetSlots(row, toCell);
      if (fromCell.hash !== item.fromHash || toCell.hash !== item.toHash) {
        settle(index, "stale", STALE_TEXT);
        continue;
      }
      const fromName = deps.nameOf(item.from);
      const toName = deps.nameOf(item.to);
      const unclearable = [...new Set(slots.flatMap((slot) => unresettable(row, fromValue, slot.value)))];
      if (item.mode === "reset") {
        if (unclearable.length === 0) {
          settle(index, "failed", `${toName} does not differ from ${fromName} by OpenChamber's default here, so there is nothing to reset.`);
          continue;
        }
        const unknown = unclearable.filter((key) => defaultOf(key) === undefined);
        if (unknown.length > 0) {
          settle(index, "failed", `Settings Sync does not know OpenChamber's default for ${unknown.join(", ")}, so it cannot reset it on ${toName}.`);
          continue;
        }
      } else if (fromValue === null) {
        settle(index, "blocked", `${fromName} uses OpenChamber's default here. Use Reset to default instead.`);
        continue;
      } else if (unclearable.length > 0) {
        settle(index, "blocked", `${unclearable.join(", ")} ${unclearable.length === 1 ? "uses" : "use"} OpenChamber's default on ${fromName}. Use Reset to default for ${toName} instead.`);
        continue;
      }
      const used = item.mode === "reset" ? slots.filter((slot) => unresettable(row, fromValue, slot.value).length > 0) : slots;
      const planned = used.map((slot) => ({ rowId: slot.rowId, value: slot.value, next: withActiveTheme(row, item.mode === "reset" ? withDefaults(row, fromValue, slot.value, defaultOf) : fromValue, slot.value) }));
      if (planned.some((slot) => slot.next === null)) {
        settle(index, "failed", `Settings Sync cannot reset this setting on ${toName}.`);
        continue;
      }
      const invalid = planned.map((slot) => validateUnit(slotUnitOf(row), slot.next)).find((check) => !check.ok);
      if (invalid !== undefined && !invalid.ok) {
        settle(index, "failed", item.mode === "reset" ? `OpenChamber's default cannot be written here: ${invalid.reason}.` : `The value on ${fromName} cannot be copied: ${invalid.reason}.`);
        continue;
      }
      if (planned.every((slot) => sameValue(row, slot.next, slot.value) && hashOf(slot.next) === hashOf(slot.value))) {
        settle(index, "applied");
        continue;
      }
      const checked = planned.find((slot) => slot.next !== null).next;
      const availability = await deps.check(slotUnitOf(row), checked, to);
      if (!availability.supported) {
        settle(index, "failed", "This setting is not one Settings Sync knows.");
        continue;
      }
      if (item.mode === "force") {
        if (availability.blocked === undefined) {
          settle(index, "failed", `Copy anyway is only for a setting ${toName} cannot use. Copy it the normal way.`);
          continue;
        }
        forcedOf.set(index, availability.blocked);
      } else if (availability.blocked !== undefined) {
        settle(index, "blocked", availability.blocked);
        continue;
      }
      candidates.push(index);
      slotsOf.set(index, used);
    }
    if (candidates.length === 0)
      continue;
    const lastReads = await readAll([...new Set(candidates.map((index) => items[index].from))]);
    const payload = [];
    const pending = new Map;
    for (const index of candidates) {
      const item = items[index];
      const row = ROW_BY_ID.get(item.rowId);
      const source = lastReads.get(item.from);
      if (!source.ok) {
        settle(index, source.kind, source.text);
        continue;
      }
      const fromCell = cellOf(row, source.rows, mainOf(item.from));
      if (fromCell.hash !== item.fromHash || fromCell.value === null && item.mode !== "reset") {
        settle(index, "stale", STALE_TEXT);
        continue;
      }
      const slots = slotsOf.get(index);
      if (slots.some((slot) => payload.some((entry) => entry.rowId === slot.rowId))) {
        settle(index, "failed", "This setting is already part of this copy in another row.");
        continue;
      }
      const defaultsThen = parentDefaults(source.rows, parentViewOf(row, mainOf(item.from)));
      const writes = slots.map((slot) => ({ slot, value: withActiveTheme(row, item.mode === "reset" ? withDefaults(row, fromCell.value, slot.value, defaultsThen) : fromCell.value, slot.value) }));
      for (const { slot, value } of writes)
        payload.push({ rowId: slot.rowId, value, expectHash: hashOf(slot.value) });
      const forced = forcedOf.get(index);
      pending.set(index, writes.map(({ slot, value }) => ({ rowId: slot.rowId, from: item.from, to, expected: value, ...item.mode ? { mode: item.mode } : {}, ...forced === undefined ? {} : { reason: forced } })));
    }
    if (pending.size === 0)
      continue;
    const answers = await deps.write(to, payload);
    for (const [index, entries] of pending) {
      const outcomes = entries.map((entry) => answers[entry.rowId] ?? { result: "failed" });
      entries.forEach((entry, position) => {
        const outcome = outcomes[position];
        if (outcome.result === "written")
          written.push(entry);
        else if (outcome.result === "uncertain")
          uncertain.push(entry);
      });
      const problem = outcomes.find((outcome) => outcome.result === "uncertain") ?? outcomes.find((outcome) => outcome.result === "stale") ?? outcomes.find((outcome) => outcome.result !== "written");
      if (problem === undefined)
        settle(index, "applied");
      else if (problem.result === "stale")
        settle(index, "stale", STALE_TEXT);
      else if (problem.result === "uncertain")
        settle(index, "offline", `${problem.text ?? `Cannot reach ${deps.nameOf(to)}.`} Settings Sync checks again in a few seconds whether the change landed.`);
      else
        settle(index, problem.result === "offline" ? "offline" : "failed", ("text" in problem ? problem.text : undefined) ?? `${deps.nameOf(to)} did not take the change.`);
    }
  }
  return { results: results.map((result, index) => result ?? { rowId: items[index].rowId, to: items[index].to, result: "failed" }), written, uncertain };
};

// src/service/pairing.ts
class TransportError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "TransportError";
    this.code = code;
  }
}
var MAX_LINK_CHARS = 16384;
var REDEEM_TIMEOUT_MS = 6000;
var REDEEM_RELAY_TIMEOUT_MS = 9000;
var DEFAULT_PRIORITY = 100;
var CLIENT_LABEL = "Settings Sync";
var badLink = (why) => new TransportError("BadLink", `This is not a usable OpenChamber pairing link: ${why}.`);
var NOT_A_LINK = "This is not a device link. On that machine, open Settings → Remote Instances → Add a device and copy the link it shows.";
var INCOMPLETE_LINK = "This link is incomplete. On that machine, press Copy again and paste the whole link.";
var stripNoise = (value) => value.replace(/[\s\p{Cc}\p{Cf}]+/gu, "");
var trimNoise = (value) => value.replace(/^[\s\p{Cc}\p{Cf}]+|[\s\p{Cc}\p{Cf}]+$/gu, "");
var normalizeUrl = (value, protocols) => {
  if (typeof value !== "string" || !value.trim())
    return;
  try {
    const parsed = new URL(value.trim());
    if (!protocols.includes(parsed.protocol))
      return;
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/g, "");
  } catch {
    return;
  }
};
var text4 = (value) => typeof value === "string" ? value.trim() : "";
var parsePairingLink = (link) => {
  const trimmed = trimNoise(String(link));
  if (!trimmed || trimmed.length > MAX_LINK_CHARS)
    throw badLink("empty or too long");
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new TransportError("BadLink", NOT_A_LINK);
  }
  if (url.protocol !== "openchamber:" || url.hostname !== "connect")
    throw new TransportError("BadLink", NOT_A_LINK);
  if (url.searchParams.get("v") !== "2")
    throw badLink("wrong format or version");
  const encoded = stripNoise(url.searchParams.get("p") ?? "");
  if (!encoded || encoded.length > MAX_LINK_CHARS)
    throw new TransportError("BadLink", INCOMPLETE_LINK);
  const decoded = Buffer.from(encoded, "base64url").toString("utf8");
  let payload;
  try {
    payload = JSON.parse(decoded);
  } catch {
    throw new TransportError("BadLink", decoded.trimStart().startsWith("{") ? INCOMPLETE_LINK : NOT_A_LINK);
  }
  if (!payload || typeof payload !== "object" || payload.v !== 2)
    throw badLink("wrong payload version");
  const pairingId = text4(payload.pairingId);
  const secret = text4(payload.secret);
  if (!pairingId || !secret)
    throw badLink("no pairing id or secret");
  const expiresAt = text4(payload.expiresAt);
  if (expiresAt) {
    const at = Date.parse(expiresAt);
    if (!Number.isFinite(at) || at <= Date.now())
      throw badLink("it has expired");
  }
  const ranked = [];
  for (const raw of Array.isArray(payload.candidates) ? payload.candidates : []) {
    if (!raw || typeof raw !== "object")
      continue;
    const candidate = raw;
    const priority = typeof candidate.priority === "number" && Number.isFinite(candidate.priority) ? candidate.priority : DEFAULT_PRIORITY;
    if (candidate.type === "lan" || candidate.type === "tunnel") {
      const url = normalizeUrl(candidate.url, ["http:", "https:"]);
      if (url)
        ranked.push({ url, kind: "direct", priority });
    } else if (candidate.type === "relay") {
      const relay = relayInfoOf(candidate);
      if (relay)
        ranked.push({ url: relay.relayUrl, kind: "relay", priority, serverId: relay.serverId, relay });
    }
  }
  if (ranked.length === 0)
    throw badLink("no address to reach the server");
  ranked.sort((a, b) => a.priority - b.priority);
  const serverId = ranked.find((candidate) => candidate.serverId)?.serverId;
  return { candidates: ranked.map(({ url, kind, relay }) => ({ url, kind, ...relay ? { relay } : {} })), pairingId, secret, ...serverId ? { serverId } : {} };
};
var redeemPairing = async (link, options = {}) => {
  const parsed = parsePairingLink(link);
  const relay = parsed.candidates.find((candidate) => candidate.relay)?.relay;
  const usable = parsed.candidates.filter((candidate) => candidate.kind === "direct" || candidate.relay && options.relayUrlFor);
  if (usable.length === 0)
    throw new TransportError("RelayOnly", "This pairing link only offers the OpenChamber relay, and the relay is not available here.");
  if (relay && options.relayUrlFor)
    options.warm?.(relay);
  const doFetch = options.fetch ?? fetch;
  const label = options.label ?? CLIENT_LABEL;
  const tried = [];
  const stopped = () => new TransportError("Stopped", "Pairing was stopped because the sync service is stopping.");
  for (const candidate of usable) {
    if (options.signal?.aborted)
      throw stopped();
    const viaRelay = candidate.kind === "relay" && candidate.relay !== undefined && options.relayUrlFor !== undefined;
    const url = viaRelay ? options.relayUrlFor(candidate.relay) : candidate.url;
    const where = viaRelay ? "the relay" : new URL(url).origin;
    const timeout = AbortSignal.timeout(viaRelay ? REDEEM_RELAY_TIMEOUT_MS : options.timeoutMs ?? REDEEM_TIMEOUT_MS);
    try {
      const response = await doFetch(`${url}/api/client-auth/pairing/redeem`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ pairingId: parsed.pairingId, secret: parsed.secret, clientLabel: label, clientKind: "desktop", deviceName: label }),
        redirect: "manual",
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
      });
      const body = await response.json().catch(() => {
        return;
      });
      const bearer = text4(body?.clientToken);
      const deviceId = text4(body?.client?.id);
      if (options.signal?.aborted)
        throw stopped();
      if (response.ok && bearer && deviceId)
        return { url, ...viaRelay ? {} : { direct: url }, ...relay ? { relay } : {}, bearer, deviceId };
      tried.push(`${where}: HTTP ${response.status}`);
    } catch (error) {
      if (options.signal?.aborted)
        throw error instanceof TransportError ? error : stopped();
      tried.push(`${where}: no answer`);
    }
  }
  if (tried.every((entry) => entry.endsWith(": no answer")))
    throw new TransportError("Unreachable", `No address in the pairing link answered (${tried.join("; ")}). Check that the machine is on and reachable from here.`);
  throw new TransportError("RedeemFailed", `No address in the pairing link accepted it (${tried.join("; ")}). The link may be used or expired.`);
};

// src/service/relay/relays.ts
import { createHash as createHash3 } from "node:crypto";

// src/service/relay/codec.ts
var FrameType = {
  HttpRequest: 1,
  HttpBody: 2,
  HttpResponse: 3,
  StreamEnd: 4,
  StreamAbort: 5,
  Ping: 11,
  Pong: 12,
  DeliveryAck: 13
};
var HEADER_BYTES2 = 5;
var MORE = 128;
var MAX_PAYLOAD_BYTES = 64 * 1024 - HEADER_BYTES2 - 5;
var encodeFrame = (type, stream, payload = new Uint8Array(0)) => {
  if (payload.length > MAX_PAYLOAD_BYTES)
    throw new Error("relay payload too large");
  const frame = new Uint8Array(HEADER_BYTES2 + payload.length);
  frame[0] = type;
  new DataView(frame.buffer).setUint32(1, stream);
  frame.set(payload, HEADER_BYTES2);
  return frame;
};
var decodeFrame = (bytes) => {
  if (bytes.length < HEADER_BYTES2)
    throw new Error("relay frame too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { type: bytes[0] & ~MORE, more: (bytes[0] & MORE) !== 0, stream: view.getUint32(1), payload: bytes.slice(HEADER_BYTES2) };
};
var jsonFrame = (type, stream, value) => encodeFrame(type, stream, new TextEncoder().encode(JSON.stringify(value)));
var jsonOf = (payload) => {
  try {
    return JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return;
  }
};
var ackFrame = (received) => {
  const payload = new Uint8Array(8);
  new DataView(payload.buffer).setBigUint64(0, BigInt(received));
  return encodeFrame(FrameType.DeliveryAck, 0, payload);
};
var slices = (bytes) => {
  if (bytes.length === 0)
    return [new Uint8Array(0)];
  const parts = [];
  for (let at = 0;at < bytes.length; at += MAX_PAYLOAD_BYTES)
    parts.push(bytes.slice(at, at + MAX_PAYLOAD_BYTES));
  return parts;
};

// src/service/relay/tunnel.ts
var ACK_BYTES = 16 * 1024;
var ACK_MS = 10;
var HELLO_RETRY_MS = 1000;
var PING_MS = 25000;
var PONG_MS = 15000;
var NULL_BODY = new Set([204, 205, 304]);
var relayError = (code, message) => Object.assign(new Error(message), { code });
var isRecord4 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var messageOf = (error) => error instanceof Error ? error.message : String(error);
var defaultSocket = (url) => new WebSocket(url);
var relaySocketUrl = (info, appVersion) => {
  const url = new URL(info.relayUrl);
  url.searchParams.set("v", String(PROTOCOL_VERSION));
  url.searchParams.set("role", "client");
  url.searchParams.set("serverId", info.serverId);
  url.searchParams.set("appId", "openchamber-sync");
  url.searchParams.set("appVersion", appVersion);
  return url.toString();
};
var bytesOf = (data) => {
  if (data instanceof ArrayBuffer)
    return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return;
};
var openTunnel = (info, options) => {
  const helloMs = options.helloMs ?? 20000;
  let state = "connecting";
  let closeCode;
  let channel;
  let flowControl = false;
  let nextStream = 1;
  let received = 0;
  let acked = 0;
  let lastHeard = Date.now();
  let sendChain = Promise.resolve();
  let recvChain = Promise.resolve();
  const streams = new Map;
  const timers = {};
  let markReady = () => {};
  let markFailed = (_error) => {};
  const ready = new Promise((resolve, reject) => {
    markReady = resolve;
    markFailed = reject;
  });
  ready.catch(() => {});
  const handshake = startHandshake(info.hostEncPubJwk);
  handshake.catch(() => {});
  const clearTimers = () => {
    clearInterval(timers.hello);
    clearTimeout(timers.deadline);
    clearInterval(timers.ping);
    clearTimeout(timers.pong);
    clearTimeout(timers.ack);
  };
  let socket;
  const fail = (code, message) => {
    if (state === "closed")
      return;
    state = "closed";
    closeCode = code;
    clearTimers();
    const error = relayError("RELAY_CLOSED", message);
    markFailed(error);
    for (const stream of streams.values())
      stream.fail(error);
    streams.clear();
    try {
      socket?.close(1000);
    } catch {
      return;
    }
  };
  const send = (frame) => {
    sendChain = sendChain.then(async () => {
      if (state !== "open" || !channel || !socket)
        return;
      const sealed = await channel.seal(frame);
      if (state === "open")
        socket.send(sealed);
    }).catch((error) => fail(undefined, `relay send failed: ${messageOf(error)}`));
  };
  const acknowledge = () => {
    clearTimeout(timers.ack);
    timers.ack = undefined;
    if (received === acked || state !== "open")
      return;
    acked = received;
    send(ackFrame(received));
  };
  const handle = (plain) => {
    const frame = decodeFrame(plain);
    if (frame.type === FrameType.DeliveryAck) {
      fail(1011, "relay sent an unexpected acknowledgement");
      return;
    }
    if (flowControl && frame.stream !== 0) {
      received += plain.length;
      if (received - acked >= ACK_BYTES)
        acknowledge();
      else
        timers.ack ??= setTimeout(acknowledge, ACK_MS);
    }
    lastHeard = Date.now();
    clearTimeout(timers.pong);
    timers.pong = undefined;
    if (frame.type === FrameType.Ping) {
      send(encodeFrame(FrameType.Pong, frame.stream));
      return;
    }
    if (frame.type === FrameType.Pong)
      return;
    if (frame.more) {
      fail(1011, "relay sent a fragmented frame");
      return;
    }
    streams.get(frame.stream)?.frame(frame.type, frame.payload);
  };
  const established = async (raw) => {
    const answer = readyOf(raw);
    if (state === "open") {
      if (!answer)
        fail(1011, "relay sent unexpected plain text");
      return;
    }
    if (!answer)
      return;
    channel = await (await handshake).finish();
    if (state !== "connecting")
      return;
    flowControl = answer.flowControl;
    state = "open";
    clearInterval(timers.hello);
    clearTimeout(timers.deadline);
    lastHeard = Date.now();
    timers.ping = setInterval(() => {
      if (Date.now() - lastHeard < PING_MS)
        return;
      send(encodeFrame(FrameType.Ping, 0));
      timers.pong ??= setTimeout(() => fail(undefined, "relay keepalive timed out"), PONG_MS);
    }, PING_MS);
    timers.ping.unref?.();
    markReady();
  };
  try {
    socket = (options.socket ?? defaultSocket)(relaySocketUrl(info, options.appVersion));
    socket.binaryType = "arraybuffer";
  } catch (error) {
    fail(undefined, `relay connection failed: ${messageOf(error)}`);
  }
  if (socket) {
    const wire = socket;
    timers.deadline = setTimeout(() => fail(undefined, "relay handshake timed out"), helloMs);
    timers.deadline.unref?.();
    wire.onopen = () => {
      handshake.then((started) => {
        if (state !== "connecting")
          return;
        const hello = () => {
          try {
            wire.send(started.hello);
          } catch {
            return;
          }
        };
        hello();
        timers.hello = setInterval(hello, HELLO_RETRY_MS);
        timers.hello.unref?.();
      }, (error) => fail(undefined, `relay key setup failed: ${messageOf(error)}`));
    };
    wire.onmessage = (event) => {
      if (state === "closed")
        return;
      const data = event.data;
      if (typeof data === "string") {
        const retire = retireOf(data);
        if (retire) {
          fail(retire.code, `relay closed the connection (${retire.code})`);
          return;
        }
        recvChain = recvChain.then(() => established(data)).catch((error) => fail(1011, messageOf(error)));
        return;
      }
      const bytes = bytesOf(data);
      if (!bytes)
        return;
      recvChain = recvChain.then(async () => {
        if (state === "closed")
          return;
        if (state !== "open" || !channel) {
          fail(1011, "relay sent data before the handshake");
          return;
        }
        handle(await channel.open(bytes));
      }).catch((error) => fail(1011, messageOf(error)));
    };
    wire.onclose = (event) => fail(event.code, `relay closed the connection (${event.code})`);
    wire.onerror = () => {};
  }
  const request = async (path, init = {}) => {
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    await ready;
    const target = new URL(path, "https://relay.invalid");
    const prepared = new Request(target, { ...init, signal: null });
    const body = prepared.body ? new Uint8Array(await prepared.arrayBuffer()) : undefined;
    signal?.throwIfAborted();
    if (state !== "open")
      throw relayError("RELAY_CLOSED", "relay connection closed");
    const headers = {};
    prepared.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const id = nextStream;
    nextStream += 2;
    return new Promise((resolve, reject) => {
      let controller;
      let answered = false;
      let done = false;
      const finish = () => {
        done = true;
        streams.delete(id);
        signal?.removeEventListener("abort", onAbort);
      };
      const abortStream = (reason) => send(jsonFrame(FrameType.StreamAbort, id, { reason }));
      const failWith = (error) => {
        if (done)
          return;
        finish();
        if (!answered)
          reject(error);
        else {
          try {
            controller?.error(error);
          } catch {
            return;
          }
        }
      };
      function onAbort() {
        if (done)
          return;
        abortStream("aborted");
        failWith(signal?.reason);
        if (signal?.reason instanceof Error && signal.reason.name === "TimeoutError")
          fail(undefined, "a relay request timed out");
      }
      streams.set(id, {
        fail: failWith,
        frame(type, payload) {
          if (done)
            return;
          if (type === FrameType.HttpResponse) {
            if (answered)
              return;
            const head = jsonOf(payload);
            if (!isRecord4(head) || typeof head.status !== "number" || !isRecord4(head.headers)) {
              abortStream("malformed response head");
              failWith(relayError("RELAY_FAILED", "relay sent an unreadable answer"));
              return;
            }
            const empty = NULL_BODY.has(head.status) || prepared.method === "HEAD";
            let response;
            try {
              const answerHeaders = new Headers;
              for (const [name, value] of Object.entries(head.headers)) {
                if (typeof value !== "string")
                  continue;
                try {
                  answerHeaders.append(name, value);
                } catch {
                  continue;
                }
              }
              const stream = empty ? null : new ReadableStream({
                start(own) {
                  controller = own;
                },
                cancel() {
                  if (done)
                    return;
                  finish();
                  abortStream("response body cancelled");
                }
              });
              response = new Response(stream, { status: head.status, headers: answerHeaders });
            } catch {
              abortStream("unusable response head");
              failWith(relayError("RELAY_FAILED", "relay sent an unusable answer"));
              return;
            }
            answered = true;
            resolve(response);
            if (empty)
              finish();
            return;
          }
          if (type === FrameType.HttpBody) {
            if (!answered)
              return;
            try {
              controller?.enqueue(payload);
            } catch {
              return;
            }
            return;
          }
          if (type === FrameType.StreamEnd) {
            if (!answered) {
              failWith(relayError("RELAY_FAILED", "relay stream ended before an answer"));
              return;
            }
            finish();
            try {
              controller?.close();
            } catch {
              return;
            }
            return;
          }
          if (type === FrameType.StreamAbort) {
            const reason = jsonOf(payload);
            failWith(relayError("RELAY_FAILED", isRecord4(reason) && typeof reason.reason === "string" ? `relay stream aborted: ${reason.reason.slice(0, 200)}` : "relay stream aborted"));
          }
        }
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      send(jsonFrame(FrameType.HttpRequest, id, { method: prepared.method, path: target.pathname, query: target.search.replace(/^\?/, ""), headers, hasBody: body !== undefined }));
      if (body)
        for (const part of slices(body))
          send(encodeFrame(FrameType.HttpBody, id, part));
      send(encodeFrame(FrameType.StreamEnd, id));
    });
  };
  return {
    ready,
    get state() {
      return state;
    },
    get active() {
      return streams.size;
    },
    get closeCode() {
      return closeCode;
    },
    fetch: request,
    close: () => fail(1000, "relay connection closed")
  };
};

// src/service/relay/relays.ts
var RELAY_CONNECTING = "RELAY_CONNECTING";
var RELAY_UNAVAILABLE = "RELAY_UNAVAILABLE";
var RELAY_REFUSED = "RELAY_REFUSED";
var RELAY_READY_MS = 6000;
var RELAY_CONNECT_MS = 1e4;
var IDLE_MS = 2 * 60000;
var SWEEP_MS = 30000;
var REFUSED_MS = 60000;
var SUFFIX = ".relay.invalid";
var TERMINAL = new Set([4002, 4010, 4029]);
var hostOf = (info) => `r${createHash3("sha256").update(`${info.relayUrl}
${info.serverId}
${info.hostEncPubJwk.x}
${info.hostEncPubJwk.y}`).digest("hex").slice(0, 32)}${SUFFIX}`;
var messageOf2 = (error) => error instanceof Error ? error.message : String(error);
var createRelays = (options) => {
  const direct = options.fetch ?? fetch;
  const open = options.open ?? ((info) => openTunnel(info, { appVersion: options.appVersion, helloMs: RELAY_CONNECT_MS }));
  const readyMs = options.readyMs ?? RELAY_READY_MS;
  const log = options.log ?? (() => {});
  const infos = new Map;
  const live = new Map;
  const refusedUntil = new Map;
  const listeners = new Set;
  const failed = new Set;
  let sweeper;
  const sweep = () => {
    for (const [host, entry] of live) {
      if (entry.tunnel.state === "closed")
        forgetClosed(host, entry);
      else if (entry.tunnel.active === 0 && Date.now() - entry.usedAt > IDLE_MS) {
        entry.tunnel.close();
        live.delete(host);
      }
    }
    if (live.size === 0 && sweeper !== undefined) {
      clearInterval(sweeper);
      sweeper = undefined;
    }
  };
  const forgetClosed = (host, entry) => {
    if (entry.tunnel.closeCode !== undefined && TERMINAL.has(entry.tunnel.closeCode))
      refusedUntil.set(host, Date.now() + REFUSED_MS);
    live.delete(host);
  };
  const tunnelFor = (host, info) => {
    const known = live.get(host);
    if (known && known.tunnel.state !== "closed")
      return known;
    if (known)
      forgetClosed(host, known);
    if ((refusedUntil.get(host) ?? 0) > Date.now())
      throw relayError(RELAY_REFUSED, "The relay refused the connection for now.");
    const entry = { tunnel: open(info), usedAt: Date.now(), waited: false };
    live.set(host, entry);
    const announce = () => {
      if (!entry.waited)
        return;
      entry.waited = false;
      for (const listener of listeners) {
        try {
          listener(`https://${host}`);
        } catch (error) {
          log(`after the relay connect: ${messageOf2(error)}`);
        }
      }
    };
    entry.tunnel.ready.then(() => {
      failed.delete(host);
      announce();
    }, (error) => {
      const before = failed.has(host);
      failed.add(host);
      log(`relay connection: ${messageOf2(error)}`);
      if (!before)
        announce();
      else
        entry.waited = false;
    });
    if (sweeper === undefined) {
      sweeper = setInterval(sweep, SWEEP_MS);
      sweeper.unref?.();
    }
    return entry;
  };
  const settled = (tunnel, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(() => resolve(false)), readyMs);
    timer.unref?.();
    const onAbort = () => done(() => resolve(false));
    const done = (then) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      then();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    tunnel.ready.then(() => done(() => resolve(true)), (error) => done(() => reject(error)));
  });
  const viaRelay = async (url, init) => {
    const info = infos.get(url.hostname);
    if (!info)
      throw relayError("RELAY_UNKNOWN", "Unknown relay address.");
    const entry = tunnelFor(url.hostname, info);
    entry.usedAt = Date.now();
    init.signal?.throwIfAborted();
    if (entry.tunnel.state === "connecting" && failed.has(url.hostname)) {
      entry.waited = true;
      throw relayError(RELAY_UNAVAILABLE, "The relay could not connect to that machine on the last try.");
    }
    if (entry.tunnel.state === "connecting") {
      let opened;
      try {
        opened = await settled(entry.tunnel, init.signal ?? undefined);
      } catch (error) {
        throw relayError(RELAY_UNAVAILABLE, `The relay could not connect: ${messageOf2(error)}`);
      }
      if (!opened) {
        entry.waited = true;
        throw relayError(RELAY_CONNECTING, "The relay connection is still opening.");
      }
    }
    try {
      return await entry.tunnel.fetch(`${url.pathname}${url.search}`, init);
    } finally {
      entry.usedAt = Date.now();
    }
  };
  const isRelayUrl = (value) => {
    try {
      return new URL(value).hostname.endsWith(SUFFIX);
    } catch {
      return false;
    }
  };
  const routed = async (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    if (!isRelayUrl(raw))
      return direct(input, init);
    if (input instanceof Request)
      throw relayError("RELAY_UNKNOWN", "Relay requests take a URL and options.");
    return viaRelay(new URL(raw), init ?? {});
  };
  return {
    fetch: routed,
    urlFor(info) {
      const host = hostOf(info);
      infos.set(host, info);
      return `https://${host}`;
    },
    warm(info) {
      const host = hostOf(info);
      infos.set(host, info);
      try {
        tunnelFor(host, info).usedAt = Date.now();
      } catch (error) {
        log(`relay connection: ${messageOf2(error)}`);
      }
    },
    isRelayUrl,
    onReady(listener) {
      listeners.add(listener);
    },
    close() {
      for (const entry of live.values())
        entry.tunnel.close();
      live.clear();
      if (sweeper !== undefined)
        clearInterval(sweeper);
      sweeper = undefined;
    }
  };
};

// src/service/machine-file.ts
import { promises as fs2 } from "node:fs";
import path2 from "node:path";
var SETTINGS_FILE2 = "settings.json";
var MAX_SETTINGS_BYTES2 = 8 * 1024 * 1024;
var MACHINE_KEYS = Object.values(CATALOG).filter((entry) => entry.scope === "instance").map((entry) => entry.key);
var MACHINE_SET = new Set(MACHINE_KEYS);
var isMachineUnit = (unit) => MACHINE_SET.has(unit);

class MachineFileUnreadable extends Error {
  constructor() {
    super("settings.json cannot be read");
    this.name = "MachineFileUnreadable";
  }
}
var isRecord5 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var readRaw = async (instanceDir) => {
  const file = path2.join(instanceDir, SETTINGS_FILE2);
  try {
    const stat = await fs2.stat(file);
    if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES2)
      throw new MachineFileUnreadable;
    const parsed = JSON.parse(await fs2.readFile(file, "utf8"));
    if (!isRecord5(parsed))
      throw new MachineFileUnreadable;
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT")
      return {};
    throw error instanceof MachineFileUnreadable ? error : new MachineFileUnreadable;
  }
};
var project = (raw, unit) => {
  if (!MACHINE_SET.has(unit) || !Object.hasOwn(raw, unit))
    return null;
  const value = { [unit]: raw[unit] };
  return validateUnit(unit, value).ok ? value : null;
};
var readMachineValues = async (instanceDir) => {
  const raw = await readRaw(instanceDir);
  return Object.fromEntries(MACHINE_KEYS.map((key) => [key, project(raw, key)]));
};
var writeMachineRows = async (instanceDir, writes, put) => {
  const outcome = { written: [], stale: [], rejected: [] };
  const before = await readRaw(instanceDir);
  const changes = {};
  const sent = [];
  for (const write of writes) {
    if (!MACHINE_SET.has(write.unit) || Object.keys(write.value).length !== 1 || !Object.hasOwn(write.value, write.unit) || !validateUnit(write.unit, write.value).ok) {
      outcome.rejected.push({ unit: write.unit, reason: "not a machine setting Settings Sync copies" });
      continue;
    }
    if (hashOf(project(before, write.unit)) !== write.expectHash) {
      outcome.stale.push(write.unit);
      continue;
    }
    changes[write.unit] = write.value[write.unit];
    sent.push(write);
  }
  if (sent.length === 0)
    return outcome;
  const answer = await put(changes);
  if (!answer.ok) {
    for (const write of sent)
      outcome.rejected.push({ unit: write.unit, reason: answer.text });
    return outcome;
  }
  const after = await readRaw(instanceDir).catch(() => ({}));
  for (const write of sent) {
    if (hashOf(project(after, write.unit)) === hashOf(write.value))
      outcome.written.push(write.unit);
    else
      outcome.rejected.push({ unit: write.unit, reason: "OpenChamber on that machine did not keep this value" });
  }
  return outcome;
};

// src/shared/coding-tools.ts
var TOOL_LABELS = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
var INSTRUCTION_FILES = { claude: "~/.claude/CLAUDE.md", codex: "~/.codex/AGENTS.md", opencode: "~/.config/opencode/AGENTS.md" };
var TOOL_SETTINGS = {
  claude: [
    { key: "model", label: "Model" },
    { key: "effortLevel", label: "Effort level" },
    { key: "alwaysThinkingEnabled", label: "Always think" },
    { key: "fastMode", label: "Fast mode" },
    { key: "outputStyle", label: "Output style" },
    { key: "language", label: "Language" },
    { key: "theme", label: "Theme" },
    { key: "editorMode", label: "Editor mode" },
    { key: "viewMode", label: "View mode" },
    { key: "verbose", label: "Verbose output" },
    { key: "spinnerTipsEnabled", label: "Spinner tips" },
    { key: "showTurnDuration", label: "Show turn duration" },
    { key: "prefersReducedMotion", label: "Reduced motion" },
    { key: "syntaxHighlightingDisabled", label: "Syntax highlighting off" },
    { key: "terminalProgressBarEnabled", label: "Terminal progress bar" },
    { key: "autoCompactEnabled", label: "Auto compact" },
    { key: "respectGitignore", label: "Respect .gitignore" },
    { key: "includeCoAuthoredBy", label: "Co-authored-by line" },
    { key: "includeGitInstructions", label: "Git instructions" },
    { key: "cleanupPeriodDays", label: "Keep sessions (days)" },
    { key: "autoUpdatesChannel", label: "Update channel" },
    { key: "permissions.defaultMode", label: "Default permission mode" }
  ],
  codex: [
    { key: "model", label: "Model" },
    { key: "model_reasoning_effort", label: "Reasoning effort" },
    { key: "model_reasoning_summary", label: "Reasoning summary" },
    { key: "model_verbosity", label: "Verbosity" },
    { key: "plan_mode_reasoning_effort", label: "Plan mode reasoning effort" },
    { key: "review_model", label: "Review model" },
    { key: "personality", label: "Personality" },
    { key: "service_tier", label: "Service tier" },
    { key: "approval_policy", label: "Approval policy" },
    { key: "sandbox_mode", label: "Sandbox mode" },
    { key: "web_search", label: "Web search" },
    { key: "file_opener", label: "File opener" },
    { key: "hide_agent_reasoning", label: "Hide reasoning" },
    { key: "show_raw_agent_reasoning", label: "Show raw reasoning" },
    { key: "check_for_update_on_startup", label: "Check for updates" },
    { key: "project_doc_max_bytes", label: "Instruction file size limit" },
    { key: "tui.theme", label: "Theme" },
    { key: "tui.animations", label: "Animations" },
    { key: "tui.alternate_screen", label: "Alternate screen" },
    { key: "tui.show_tooltips", label: "Tooltips" },
    { key: "tui.vim_mode_default", label: "Vim mode" }
  ],
  opencode: [
    { key: "model", label: "Model" },
    { key: "default_agent", label: "Default agent" },
    { key: "compaction.auto", label: "Auto compaction" },
    { key: "compaction.prune", label: "Prune old tool output" },
    { key: "cli.theme", label: "Theme" }
  ]
};
var TOOL_SETTING_SOURCES = {
  claude: Object.fromEntries(TOOL_SETTINGS.claude.map(({ key }) => [key, `https://code.claude.com/docs/en/settings-reference#${key.toLowerCase().replace(".", "-")}`])),
  codex: Object.fromEntries(TOOL_SETTINGS.codex.map(({ key }) => [key, "https://developers.openai.com/codex/config-reference"])),
  opencode: {
    model: "https://opencode.ai/docs/config/",
    default_agent: "https://opencode.ai/docs/config/",
    "compaction.auto": "https://opencode.ai/docs/config/",
    "compaction.prune": "https://opencode.ai/docs/config/",
    "cli.theme": "https://opencode.ai/docs/cli/config/"
  }
};
var CAPABILITY_WORDS = {
  prompt: "write into the prompt",
  sessions: "read sessions",
  files: "read project files",
  model: "use the selected model",
  shells: "run shell commands",
  microphone: "use the microphone",
  conversation: "start conversations",
  service: "run its own local service with your user rights",
  network: "reach its service on the internet",
  filesystem: "use folders you choose",
  origins: "open listed websites",
  transcript: "read conversation text",
  sessionControl: "start and steer sessions",
  sessionAnswers: "answer permission questions in sessions",
  instructions: "add instructions to sessions",
  skills: "add skills",
  opencodePlugin: "add an OpenCode plugin",
  opencode: "use OpenCode directly",
  links: "add links",
  wake: "wake sessions",
  marks: "mark sessions"
};
var capabilityWords = (ids) => ids.map((id) => CAPABILITY_WORDS[id] ?? id);

// src/service/own-auth.ts
import { promises as fs3 } from "node:fs";
import path3 from "node:path";
var MAX_SETTINGS_BYTES3 = 8 * 1024 * 1024;
var LOGIN_MS = 5000;
var isRecord6 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var OWN_REFUSED = "Settings Sync could not sign in to OpenChamber on this machine.";
var createOwnAuth = (options) => {
  const doFetch = options.fetch ?? fetch;
  const modes = new Map;
  const cookies = new Map;
  const readOwn = async () => {
    try {
      const file = path3.join(options.instanceDir, SETTINGS_FILE);
      const stat = await fs3.stat(file);
      if (!stat.isFile() || stat.size > MAX_SETTINGS_BYTES3)
        return {};
      const root = JSON.parse(await fs3.readFile(file, "utf8"));
      if (!isRecord6(root))
        return {};
      const port = root.desktopLocalPort;
      const password = typeof root.desktopUiPassword === "string" ? root.desktopUiPassword.trim() : "";
      return {
        ...typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 ? { origin: `http://127.0.0.1:${port}` } : {},
        ...password ? { password } : {}
      };
    } catch {
      return {};
    }
  };
  const login = async (origin, signal) => {
    const { password } = await readOwn();
    if (!password)
      return;
    try {
      const timeout = AbortSignal.timeout(LOGIN_MS);
      const response = await doFetch(`${origin}/auth/session`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ password }),
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
      await response.body?.cancel().catch(() => {});
      if (!response.ok)
        return;
      const cookie = response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).filter((value) => /^oc_ui_session(?:_[^=]+)?=/.test(value)).join("; ");
      return cookie || undefined;
    } catch {
      return;
    }
  };
  const ownFetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init.headers);
    const auth = headers.get("authorization") ?? "";
    const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    const { origin } = await readOwn();
    if (input instanceof Request || origin !== url.origin)
      return doFetch(input, init);
    const send = async (mode) => {
      const next = new Headers(headers);
      next.delete("authorization");
      if (mode === "bearer") {
        if (!bearer)
          return;
        next.set("authorization", `Bearer ${bearer}`);
      }
      if (mode === "cookie") {
        const cached = cookies.get(url.origin);
        if (cached) {
          next.set("cookie", cached);
          const response = await doFetch(url, { ...init, headers: next });
          if (response.status !== 401)
            return response;
          await response.body?.cancel().catch(() => {});
          cookies.delete(url.origin);
        }
        const cookie = await login(url.origin, init.signal);
        if (!cookie)
          return;
        cookies.set(url.origin, cookie);
        next.set("cookie", cookie);
      }
      return doFetch(url, { ...init, headers: next });
    };
    const known = modes.get(url.origin);
    const order = [...new Set([...known ? [known] : [], "bearer", "open", "cookie"])];
    let last;
    for (const mode of order) {
      const response = await send(mode);
      if (!response)
        continue;
      if (response.status !== 401) {
        modes.set(url.origin, mode);
        return response;
      }
      if (last)
        await last.body?.cancel().catch(() => {});
      last = response;
    }
    modes.delete(url.origin);
    return last ?? doFetch(url, { ...init, headers });
  };
  return { fetch: ownFetch };
};

// src/service/peer.ts
import { createHash as createHash5, randomBytes as randomBytes2, timingSafeEqual } from "node:crypto";
import { promises as fs5 } from "node:fs";
import path5 from "node:path";

// src/service/prefs-file.ts
import fs4 from "node:fs/promises";
import os from "node:os";
import path4 from "node:path";
import { createHash as createHash4, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
var LOCK_WAIT_MS = 1e4;
var STALE_LOCK_MS = 5 * 60000;
var GUARD_STALE_MS = 1e4;
var RELEASED_RECORD = `{"released":true}
`;
var PREFERENCES_FILE = "preferences.json";
var LOCK_FILE = "settings.json.lock";
var RETRY_ATTEMPTS = 6;
var TRANSIENT_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

class LockError extends Error {
  code;
  constructor(code, message, options) {
    super(message, options);
    this.name = "LockError";
    this.code = code;
  }
}

class PrefsMissing extends Error {
  name = "PrefsMissing";
}

class PrefsMalformed extends Error {
  name = "PrefsMalformed";
}

class PrefsUnsupported extends Error {
  name = "PrefsUnsupported";
}

class InvalidWrite extends Error {
  name = "InvalidWrite";
}

class PrefsChanged extends Error {
  name = "PrefsChanged";
}
var errorCode = (error) => typeof error === "object" && error !== null && ("code" in error) && typeof error.code === "string" ? error.code : undefined;
var isPlainObject2 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var ownerRecord = () => `${JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now(), nonce: randomUUID() })}
`;
var processAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
};
var isAbandoned = (content, mtimeMs, now = Date.now()) => {
  let owner;
  try {
    owner = JSON.parse(content);
  } catch {
    return now - mtimeMs > STALE_LOCK_MS;
  }
  if (isPlainObject2(owner)) {
    if (owner.released === true)
      return true;
    const pid = owner.pid;
    if (typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && owner.host === os.hostname())
      return !processAlive(pid);
  }
  return now - mtimeMs > STALE_LOCK_MS;
};
var sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
var withReclaimGuard = async (lockPath, deadline, operation) => {
  const guard = `${lockPath}.guard`;
  let handle;
  let backoff = 2;
  while (!handle) {
    try {
      handle = await fs4.open(guard, "wx", 384);
    } catch (error) {
      if (errorCode(error) !== "EEXIST")
        return false;
      try {
        const stats = await fs4.lstat(guard);
        if (Date.now() - stats.mtimeMs > GUARD_STALE_MS && await fs4.unlink(guard).then(() => true, () => false))
          continue;
      } catch (statError) {
        if (errorCode(statError) === "ENOENT")
          continue;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0)
        return false;
      await delay(Math.min(backoff, remaining));
      backoff = Math.min(backoff * 2, 50);
    }
  }
  try {
    return await operation();
  } finally {
    await handle.close().catch(() => {});
    await fs4.unlink(guard).catch(() => {});
  }
};
var reclaimAbandoned = async (lockPath) => {
  let handle;
  try {
    handle = await fs4.open(lockPath, "r");
  } catch {
    return false;
  }
  try {
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile())
      return false;
    const content = await handle.readFile("utf8");
    if (!isAbandoned(content, Number(stats.mtimeMs)))
      return false;
    const current = await fs4.lstat(lockPath, { bigint: true });
    if (!sameFile(current, stats))
      return false;
    await fs4.unlink(lockPath);
    return true;
  } catch {
    return false;
  } finally {
    await handle.close().catch(() => {});
  }
};
var unlinkOwned = async (lockPath, owned) => {
  for (let attempt = 1;; attempt += 1) {
    const current = await fs4.lstat(lockPath, { bigint: true });
    if (!sameFile(owned, current))
      throw new LockError("LOCK_FAILED", "lock replaced by another owner");
    try {
      await fs4.unlink(lockPath);
      return;
    } catch (error) {
      if (!TRANSIENT_CODES.has(errorCode(error) ?? "") || attempt === RETRY_ATTEMPTS)
        throw error;
      await delay(25 * attempt);
    }
  }
};
var release = async (lockPath, handle) => {
  try {
    const owned = await handle.stat({ bigint: true });
    await unlinkOwned(lockPath, owned);
  } catch (error) {
    await handle.truncate(0).then(() => handle.write(RELEASED_RECORD, 0, "utf8")).catch(() => {});
    throw new LockError("LOCK_FAILED", `release of ${path4.basename(lockPath)} failed`, { cause: error });
  } finally {
    await handle.close().catch(() => {});
  }
};
var withSettingsLock = async (dataDir, fn, waitMs = LOCK_WAIT_MS) => {
  const lockPath = path4.join(dataDir, LOCK_FILE);
  const deadline = performance.now() + waitMs;
  let handle;
  let reclaimed = false;
  while (!handle) {
    try {
      handle = await fs4.open(lockPath, "wx", 384);
    } catch (error) {
      if (errorCode(error) !== "EEXIST")
        throw new LockError("LOCK_FAILED", `cannot create ${LOCK_FILE}`, { cause: error });
      if (!reclaimed) {
        reclaimed = await withReclaimGuard(lockPath, deadline, () => reclaimAbandoned(lockPath));
        if (reclaimed)
          continue;
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0)
        throw new LockError("LOCK_BUSY", `${LOCK_FILE} is busy`);
      await delay(Math.min(20, remaining));
    }
  }
  try {
    try {
      await handle.writeFile(ownerRecord(), "utf8");
    } catch (error) {
      throw new LockError("LOCK_FAILED", "cannot write owner record", { cause: error });
    }
    return await fn();
  } finally {
    await release(lockPath, handle);
  }
};
var fieldProblem = (key, entry) => {
  if (!isPlainObject2(entry) || !("value" in entry) && !isPlainObject2(entry.surfaces))
    return `field "${key}" is not a { value, updatedAt } entry`;
  if (!isPlainObject2(entry.surfaces))
    return;
  for (const [surface, surfaceEntry] of Object.entries(entry.surfaces)) {
    if (!isSurface(surface) || !isPlainObject2(surfaceEntry) || !("value" in surfaceEntry))
      return `field "${key}" has an invalid surface entry "${surface}"`;
  }
  return;
};
var readPreferences = async (dataDir) => (await loadPreferences(dataDir)).doc;
var loadPreferences = async (dataDir) => {
  const file = path4.join(dataDir, PREFERENCES_FILE);
  let text;
  try {
    text = await fs4.readFile(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT")
      throw new PrefsMissing(`${PREFERENCES_FILE} does not exist`, { cause: error });
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PrefsMalformed(`${PREFERENCES_FILE} is not JSON`, { cause: error });
  }
  if (!isPlainObject2(parsed))
    throw new PrefsMalformed(`${PREFERENCES_FILE} is not an object`);
  if (parsed.version !== 1)
    throw new PrefsUnsupported(`${PREFERENCES_FILE} version ${JSON.stringify(parsed.version) ?? "undefined"} is not 1`);
  if (!isPlainObject2(parsed.fields))
    throw new PrefsMalformed(`${PREFERENCES_FILE} has no fields object`);
  for (const [key, entry] of Object.entries(parsed.fields)) {
    const problem = fieldProblem(key, entry);
    if (problem)
      throw new PrefsMalformed(`${PREFERENCES_FILE}: ${problem}`);
  }
  return { doc: parsed, text };
};
var surfacesOf = (field) => isPlainObject2(field?.surfaces) ? field.surfaces : {};
var assign = (doc, key, slot, value, now) => {
  const field = doc.fields[key];
  if (slot) {
    const surfaces = surfacesOf(field);
    doc.fields[key] = { ...field ?? { updatedAt: 0 }, surfaces: { ...surfaces, [slot]: { ...surfaces[slot], value: structuredClone(value), updatedAt: now } } };
  } else {
    doc.fields[key] = { ...field ?? {}, value: structuredClone(value), updatedAt: now };
  }
};
var unchanged = async (file, original) => {
  try {
    return await fs4.readFile(file, "utf8") === original;
  } catch {
    return false;
  }
};
var replaceFile = async (tmp, target, original) => {
  const attempts = process.platform === "win32" ? RETRY_ATTEMPTS : 1;
  let lastError;
  for (let attempt = 1;attempt <= attempts; attempt += 1) {
    if (!await unchanged(target, original)) {
      await fs4.rm(tmp, { force: true }).catch(() => {});
      throw new PrefsChanged(`${PREFERENCES_FILE} changed while it was being written`);
    }
    try {
      await fs4.rename(tmp, target);
      return;
    } catch (error) {
      lastError = error;
      if (process.platform !== "win32" || !TRANSIENT_CODES.has(errorCode(error) ?? "") || attempt === attempts)
        break;
      await delay(25 * attempt);
    }
  }
  await fs4.rm(tmp, { force: true }).catch(() => {});
  throw lastError;
};
var writeDoc = async (dataDir, doc, original) => {
  const file = path4.join(dataDir, PREFERENCES_FILE);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  await fs4.writeFile(tmp, JSON.stringify(doc, null, 2), { encoding: "utf8", mode: 384 });
  await replaceFile(tmp, file, original);
};
var unitKeys = (unit) => keysOf(unit).filter((key) => Object.hasOwn(CATALOG, key));
var effectiveUnit = (doc, unit) => {
  const slot = slotOf(unit);
  const value = {};
  for (const key of unitKeys(unit)) {
    const field = doc.fields[key];
    if (!field)
      continue;
    const own = slot ? surfacesOf(field)[slot] : undefined;
    const holder = isPlainObject2(own) && Object.hasOwn(own, "value") ? own : field;
    if (isPlainObject2(holder) && Object.hasOwn(holder, "value"))
      value[key] = structuredClone(holder.value);
  }
  return value;
};
var projectUnit = (doc, unit) => {
  const value = stripUnit(effectiveUnit(doc, unit));
  return Object.keys(value).length === 0 ? null : value;
};
var projectionHash = (value) => createHash4("sha256").update(value === null ? "null" : canonical(value)).digest("hex");
var clearKey = (doc, key) => {
  const field = doc.fields[key];
  if (!field || !Object.hasOwn(field, "value"))
    return;
  if (isPlainObject2(field.surfaces) && Object.keys(field.surfaces).length > 0) {
    const rest = { ...field };
    delete rest.value;
    doc.fields[key] = rest;
  } else {
    delete doc.fields[key];
  }
};
var writeRows = async (dataDir, writes, waitMs = LOCK_WAIT_MS) => {
  for (const write of writes) {
    const check = validateUnit(write.unit, write.value);
    if (!check.ok)
      throw new InvalidWrite(check.reason);
    if (Object.keys(write.value).length === 0)
      throw new InvalidWrite(`${write.unit} has no value`);
    if (typeof write.expectHash !== "string" || !/^[0-9a-f]{64}$/.test(write.expectHash))
      throw new InvalidWrite(`${write.unit} needs the hash of the value shown`);
  }
  return withSettingsLock(dataDir, async () => {
    const { doc, text } = await loadPreferences(dataDir);
    const outcome = { written: [], stale: [], rejected: [] };
    const now = Date.now();
    for (const { unit, expectHash, value } of writes) {
      const current = stripUnit(effectiveUnit(doc, unit));
      if (projectionHash(projectUnit(doc, unit)) !== expectHash) {
        outcome.stale.push(unit);
        continue;
      }
      const keys = unitKeys(unit);
      const cleared = keys.filter((key) => !Object.hasOwn(value, key) && CATALOG[key].clearWith !== undefined);
      const merged = { ...current, ...value };
      for (const key of cleared)
        delete merged[key];
      const check = validateUnit(unit, merged);
      if (!check.ok) {
        outcome.rejected.push({ unit, reason: check.reason });
        continue;
      }
      const slot = slotOf(unit);
      for (const [key, keyValue] of Object.entries(value)) {
        assign(doc, key, slot, keyValue, now);
        const companion = CATALOG[key].companion;
        if (companion)
          for (const [extra, extraValue] of Object.entries(companion))
            assign(doc, extra, undefined, extraValue, now);
      }
      for (const key of cleared)
        clearKey(doc, key);
      outcome.written.push(unit);
    }
    if (outcome.written.length === 0)
      return outcome;
    try {
      await writeDoc(dataDir, doc, text);
    } catch (error) {
      if (!(error instanceof PrefsChanged))
        throw error;
      return { written: [], stale: [...outcome.stale, ...outcome.written], rejected: outcome.rejected };
    }
    return outcome;
  }, waitMs);
};

// src/service/peer.ts
var PEER_PATHS = { hello: "/peer/hello", claim: "/peer/claim", read: "/peer/read", write: "/peer/write", release: "/peer/release", tab: "/peer/tab", file: "/peer/file", pack: "/peer/pack" };
var PEER_TABS = ["extensions", "accounts", "harness"];
var TOOLS = ["claude", "codex", "opencode"];
var PEER_MAX_ITEMS = 200;
var CLAIM_FILE = "claim.json";
var RECEIVED_FILE = "received.json";
var RECEIVED_KEPT = 50;
var NOT_MANAGED = "Settings Sync on this machine is not managed from there.";
var HEX16 = /^[0-9a-f]{16}$/;
var HEX64 = /^[0-9a-f]{64}$/;
var INVALID = { ok: false, code: "invalid", text: "The request is malformed." };
var NOT_READY = { ok: false, code: "notReady", text: "The settings file on that machine cannot be read by Settings Sync." };
var isRecord7 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var keyHash = (key) => createHash5("sha256").update(key).digest("hex");
var sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
var newClaimKey = () => randomBytes2(32).toString("hex");
var projectRows = (doc) => Object.fromEntries(ROW_DEFS.map((row) => [row.id, projectUnit(doc, row.id)]));
var emptyDoc = () => ({ version: 1, fields: {} });
var accessOf = (body) => {
  if (typeof body.bearer !== "string" || body.bearer.length === 0 || body.bearer.length > 4096)
    return;
  if (body.serverId !== undefined && (typeof body.serverId !== "string" || body.serverId.length > 200))
    return;
  return { bearer: body.bearer, ...typeof body.serverId === "string" ? { serverId: body.serverId } : {} };
};
var createPeer = (options) => {
  const write = options.write ?? writeRows;
  const now = options.now ?? Date.now;
  const claimFile = path5.join(options.dataDir, CLAIM_FILE);
  const receivedFile = path5.join(options.dataDir, RECEIVED_FILE);
  let receivedQueue = Promise.resolve();
  const readReceived = async () => {
    try {
      const raw = JSON.parse(await fs5.readFile(receivedFile, "utf8"));
      if (!Array.isArray(raw))
        return [];
      return raw.flatMap((entry) => {
        if (!isRecord7(entry) || typeof entry.at !== "number" || !Number.isSafeInteger(entry.at) || typeof entry.rowId !== "string" || !SLOT_BY_ID.has(entry.rowId))
          return [];
        return [{ at: entry.at, rowId: entry.rowId, from: machineText(entry.from, false) ?? "another machine" }];
      }).slice(-RECEIVED_KEPT);
    } catch {
      return [];
    }
  };
  const writeJson = async (file, value) => {
    await fs5.mkdir(options.dataDir, { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${randomBytes2(4).toString("hex")}`;
    try {
      await fs5.writeFile(tmp, JSON.stringify(value), { encoding: "utf8", mode: 384 });
      await fs5.rename(tmp, file);
    } catch (error) {
      await fs5.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  };
  const noteReceived = (rowIds, from) => {
    const run = receivedQueue.then(async () => {
      const at = now();
      const list = [...await readReceived(), ...rowIds.map((rowId) => ({ at, rowId, from }))].slice(-RECEIVED_KEPT);
      await writeJson(receivedFile, list);
    });
    receivedQueue = run.catch(() => {});
    return run.catch((error) => options.log(`saving the received list: ${error instanceof Error ? error.message : String(error)}`));
  };
  const readClaim = async () => {
    try {
      const raw = JSON.parse(await fs5.readFile(claimFile, "utf8"));
      if (!isRecord7(raw) || typeof raw.controlId !== "string" || !HEX16.test(raw.controlId) || typeof raw.keyHash !== "string" || !HEX64.test(raw.keyHash))
        return;
      const name = machineText(raw.controlName, false) ?? "another machine";
      return { controlId: raw.controlId, controlName: name, keyHash: raw.keyHash };
    } catch {
      return;
    }
  };
  const saveClaim = async (record) => {
    if (record === undefined) {
      await fs5.rm(claimFile, { force: true });
      return;
    }
    await writeJson(claimFile, record);
  };
  const authorizedClaim = async (body) => {
    if (!isRecord7(body) || typeof body.key !== "string" || !HEX64.test(body.key))
      return;
    const claim = await readClaim();
    return claim !== undefined && sameHash(claim.keyHash, keyHash(body.key)) ? claim : undefined;
  };
  const authorized = async (body) => await authorizedClaim(body) !== undefined;
  const machineValues = async () => {
    try {
      return await readMachineValues(options.instanceDir);
    } catch (error) {
      options.log(`reading own machine settings: ${error instanceof Error ? error.message : String(error)}`);
      return {};
    }
  };
  const readLocal = async () => {
    let rows;
    try {
      rows = projectRows(await readPreferences(options.instanceDir));
    } catch (error) {
      if (error instanceof PrefsMissing)
        rows = projectRows(emptyDoc());
      else {
        if (!(error instanceof PrefsMalformed || error instanceof PrefsUnsupported))
          options.log(`reading own settings: ${error instanceof Error ? error.message : String(error)}`);
        return NOT_READY;
      }
    }
    return { ok: true, rows: { ...rows, ...await machineValues() } };
  };
  const parseItems = (items) => {
    if (!Array.isArray(items) || items.length === 0 || items.length > PEER_MAX_ITEMS)
      return;
    const seen = new Set;
    const parsed = [];
    for (const item of items) {
      if (!isRecord7(item) || typeof item.rowId !== "string" || !SLOT_BY_ID.has(item.rowId) || seen.has(item.rowId))
        return;
      if (!isRecord7(item.value) || typeof item.expectHash !== "string" || !HEX64.test(item.expectHash))
        return;
      seen.add(item.rowId);
      parsed.push({ rowId: item.rowId, value: item.value, expectHash: item.expectHash });
    }
    return parsed;
  };
  const writeMachine = async (writes, access, results) => {
    if (writes.length === 0)
      return;
    const inventory = options.inventory;
    if (!inventory || !access) {
      for (const { unit } of writes)
        results.set(unit, { result: "invalid", text: "Settings Sync cannot reach OpenChamber on that machine to change its machine settings." });
      return;
    }
    try {
      const outcome = await writeMachineRows(options.instanceDir, writes, (changes) => inventory.putSettings(access, changes));
      for (const unit of outcome.written)
        results.set(unit, { result: "applied" });
      for (const unit of outcome.stale)
        results.set(unit, { result: "stale" });
      for (const { unit, reason } of outcome.rejected)
        results.set(unit, { result: "invalid", text: reason });
    } catch (error) {
      const text = error instanceof MachineFileUnreadable ? "The settings file on that machine cannot be read by Settings Sync." : "Settings Sync on that machine could not change the setting.";
      if (!(error instanceof MachineFileUnreadable))
        options.log(`writing own machine settings: ${error instanceof Error ? error.message : String(error)}`);
      for (const { unit } of writes)
        results.set(unit, { result: "invalid", text });
    }
  };
  const writeLocal = async (items, access) => {
    const results = new Map;
    const writes = [];
    const machineWrites = [];
    for (const item of items) {
      if (Object.keys(item.value).length === 0 || !validateUnit(item.rowId, item.value).ok)
        results.set(item.rowId, { result: "invalid" });
      else
        (isMachineUnit(item.rowId) ? machineWrites : writes).push({ unit: item.rowId, expectHash: item.expectHash, value: item.value });
    }
    await writeMachine(machineWrites, access, results);
    if (writes.length > 0) {
      let refusal;
      try {
        const outcome = await write(options.instanceDir, writes);
        for (const unit of outcome.written)
          results.set(unit, { result: "applied" });
        for (const unit of outcome.stale)
          results.set(unit, { result: "stale" });
        for (const { unit } of outcome.rejected)
          results.set(unit, { result: "invalid" });
      } catch (error) {
        if (error instanceof PrefsMissing)
          refusal = { ok: false, code: "notReady", text: "OpenChamber on that machine has not saved its settings file yet. Change any setting there once, then try again." };
        else if (error instanceof PrefsMalformed || error instanceof PrefsUnsupported)
          refusal = NOT_READY;
        else if (error instanceof LockError)
          refusal = { ok: false, code: "busy", text: "The settings file on that machine is busy. Try again." };
        else {
          options.log(`writing own settings: ${error instanceof Error ? error.message : String(error)}`);
          refusal = { ok: false, code: "failed", text: "Settings Sync on that machine could not save the settings." };
        }
      }
      if (refusal && machineWrites.length === 0)
        return refusal;
      if (refusal)
        for (const { unit } of writes)
          results.set(unit, { result: "invalid", text: refusal.text });
    }
    return { ok: true, results: items.map((item) => ({ rowId: item.rowId, ...results.get(item.rowId) ?? { result: "invalid" } })) };
  };
  const managedBy = async () => {
    const claim = await readClaim();
    return claim === undefined ? undefined : { name: claim.controlName, id: claim.controlId };
  };
  return {
    readLocal,
    writeLocal,
    managedBy,
    async hello() {
      const owner = await managedBy();
      const manages = await (options.managesOthers?.() ?? Promise.resolve(false)).catch(() => false);
      return { version: options.version, instance: options.instanceId(), ...owner ? { managedBy: owner } : {}, ...manages ? { manages: true } : {} };
    },
    async claim(body) {
      if (!isRecord7(body) || typeof body.controlId !== "string" || !HEX16.test(body.controlId) || typeof body.key !== "string" || !HEX64.test(body.key))
        return INVALID;
      if (body.currentKey !== undefined && (typeof body.currentKey !== "string" || !HEX64.test(body.currentKey)))
        return INVALID;
      const name = machineText(body.controlName, false);
      if (name === undefined)
        return INVALID;
      const claim = await readClaim();
      const allowed = claim === undefined || typeof body.currentKey === "string" && sameHash(claim.keyHash, keyHash(body.currentKey)) || claim.controlId === body.controlId && sameHash(claim.keyHash, keyHash(body.key));
      if (!allowed)
        return { ok: false, code: "managedElsewhere", text: `That machine is managed from ${claim.controlName}.`, managedBy: { name: claim.controlName, id: claim.controlId } };
      await saveClaim({ controlId: body.controlId, controlName: name, keyHash: keyHash(body.key) });
      return { ok: true };
    },
    async read(body) {
      if (!await authorized(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      return readLocal();
    },
    async write(body) {
      const claim = await authorizedClaim(body);
      if (!claim || !isRecord7(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      const items = parseItems(body.items);
      if (items === undefined)
        return INVALID;
      const answer = await writeLocal(items, accessOf(body));
      const applied = answer.ok ? answer.results.filter((entry) => entry.result === "applied").map((entry) => entry.rowId) : [];
      if (applied.length > 0)
        await noteReceived(applied, claim.controlName);
      return answer;
    },
    async tab(body) {
      if (!await authorized(body) || !isRecord7(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      const inventory = options.inventory;
      if (!inventory || typeof body.tab !== "string" || !PEER_TABS.includes(body.tab))
        return INVALID;
      if (body.tab === "harness")
        return inventory.harness();
      const access = accessOf(body);
      if (!access)
        return INVALID;
      return body.tab === "extensions" ? inventory.extensions(access) : inventory.accounts(access);
    },
    async file(body) {
      if (!await authorized(body) || !isRecord7(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      if (!options.inventory || typeof body.file !== "string" || !TOOLS.includes(body.file))
        return INVALID;
      return options.inventory.file(body.file);
    },
    async pack(body) {
      if (!await authorized(body) || !isRecord7(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      const access = accessOf(body);
      if (!options.inventory || !access || typeof body.id !== "string" || !/^[\w.@-]{1,120}$/.test(body.id))
        return INVALID;
      return options.inventory.pack(access, body.id);
    },
    received: readReceived,
    async release(body) {
      if (!await authorized(body))
        return { ok: false, code: "notManaged", text: NOT_MANAGED };
      await saveClaim(undefined);
      return { ok: true };
    },
    async reset() {
      await saveClaim(undefined);
    }
  };
};

// src/service/reader.ts
var CALL_TIMEOUT_MS2 = 1e4;
var HEALTH_TIMEOUT_MS = 4000;
var BRIDGE_TIMEOUT_MS = 8000;
var INSTALL_TIMEOUT_MS = 1e5;
var MAX_HEALTH_CHARS = 64 * 1024;
var MAX_BRIDGE_CHARS = 8 * 1024 * 1024;
var BRIDGE_PATH = "/api/guests/openchamber-sync/service/request";
var BRIDGE_BODY_MAX = 36000;
var OTHER_MACHINE = "This address now answers as a different machine. Remove it and add it again.";
var isRecord8 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var base = (target) => target.url.replace(/\/+$/, "");
var signalOf = (ms, signal) => signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
var NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN", "EADDRNOTAVAIL"]);
var causeOf = (error) => {
  const nested = error instanceof Error && error.cause !== null && typeof error.cause === "object" ? error.cause.code : undefined;
  if (typeof nested === "string")
    return nested;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
    return error.name;
  const own = error !== null && typeof error === "object" ? error.code : undefined;
  return typeof own === "string" ? own : "unknown";
};
var unreachable = (target, cause) => ({
  ok: false,
  code: "unreachable",
  error: `Cannot reach ${target.name}.`,
  ...cause === undefined ? {} : { cause, notSent: NOT_SENT.has(cause) }
});
var refused = (target) => ({ ok: false, code: "unauthorized", error: `${target.name} refused the saved access. Remove it and add it again.` });
var readJson = async (response, max) => {
  try {
    const text = await response.text();
    return text.length > max ? undefined : JSON.parse(text);
  } catch {
    return;
  }
};
var readIdentity = async (doFetch, target, signal, timeoutMs = HEALTH_TIMEOUT_MS) => {
  const failed = { ok: false, code: "failed", error: `${target.name} did not say which machine it is.` };
  let response;
  try {
    response = await doFetch(`${base(target)}/health`, { headers: { Accept: "application/json" }, redirect: "manual", signal: signalOf(timeoutMs, signal) });
  } catch (error) {
    return unreachable(target, causeOf(error));
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return failed;
  }
  const body = await readJson(response, MAX_HEALTH_CHARS);
  if (!isRecord8(body))
    return failed;
  const serverId = typeof body.serverId === "string" && body.serverId.trim() ? body.serverId.trim() : undefined;
  const runtime = typeof body.runtime === "string" && body.runtime.length <= 40 ? body.runtime : undefined;
  return { ok: true, ...serverId === undefined ? {} : { serverId }, ...runtime === undefined ? {} : { runtime } };
};
var bridgeProblem = (status, body) => {
  const code = isRecord8(body) && typeof body.error === "string" ? body.error : "";
  const message = isRecord8(body) && typeof body.message === "string" ? body.message : "";
  if (status === 401 || status === 403)
    return "unauthorized";
  if (status === 404 && code === "not-found")
    return "missing";
  if (code === "DISABLED")
    return "disabled";
  if (code === "NO_SERVICE" && message.startsWith("Allow this extension"))
    return "notApproved";
  if (code === "REQUEST_FAILED")
    return "unreachable";
  return "unavailable";
};
var PROBLEM_TEXT = {
  missing: (name) => `Settings Sync is not installed on ${name}.`,
  disabled: (name) => `Settings Sync is turned off on ${name}. Turn it on under Settings → Extensions there.`,
  notApproved: (name) => `Settings Sync is not approved on ${name}.`,
  unavailable: (name) => `Settings Sync on ${name} does not answer right now.`
};
var callBridge = async (doFetch, target, request, signal, timeoutMs = BRIDGE_TIMEOUT_MS) => {
  let response;
  try {
    response = await doFetch(`${base(target)}${BRIDGE_PATH}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${target.bearer}` },
      body: JSON.stringify(request),
      redirect: "manual",
      signal: signalOf(timeoutMs, signal)
    });
  } catch (error) {
    return unreachable(target, causeOf(error));
  }
  const wrapped = await readJson(response, MAX_BRIDGE_CHARS);
  if (!response.ok) {
    const problem = bridgeProblem(response.status, wrapped);
    if (problem === "unreachable")
      return { ...unreachable(target), cause: `HTTP ${response.status} ${isRecord8(wrapped) && typeof wrapped.error === "string" ? wrapped.error.slice(0, 40) : ""}`.trim(), notSent: false };
    if (problem === "unauthorized")
      return refused(target);
    return { ok: false, code: problem, error: PROBLEM_TEXT[problem](target.name) };
  }
  if (!isRecord8(wrapped) || typeof wrapped.status !== "number")
    return { ok: false, code: "unavailable", error: PROBLEM_TEXT.unavailable(target.name) };
  let body;
  try {
    body = typeof wrapped.body === "string" ? JSON.parse(wrapped.body) : wrapped.body;
  } catch {
    body = undefined;
  }
  return { ok: true, status: wrapped.status, body };
};
var EXTENSION_ID = "openchamber-sync";
var EXTENSION_NAME = "Settings Sync";
var TOO_OLD = (name) => `OpenChamber on ${name} is too old for this version of Settings Sync. Update OpenChamber there first.`;
var installPackage = async (doFetch, target, options) => {
  const send = async (path, init) => {
    try {
      return await doFetch(`${base(target)}${path}`, { ...init, redirect: "manual", signal: signalOf(INSTALL_TIMEOUT_MS, options.signal) });
    } catch (error) {
      return { ok: false, code: "unreachable", error: `Cannot reach ${target.name}.`, cause: causeOf(error) };
    }
  };
  const auth = { Accept: "application/json", Authorization: `Bearer ${target.bearer}` };
  const denied = { ok: false, code: "unauthorized", error: `${target.name} refused the saved access. Remove it and add it again.` };
  const presence = async () => {
    const listed = await send("/api/guests", { method: "GET", headers: auth });
    if (!(listed instanceof Response))
      return listed;
    if (listed.status === 401 || listed.status === 403)
      return denied;
    const catalog = listed.ok ? await readJson(listed, MAX_BRIDGE_CHARS) : undefined;
    if (!isRecord8(catalog) || !Array.isArray(catalog.guests))
      return { ok: false, code: "installFailed", error: `${target.name} did not list its extensions.` };
    const present = catalog.guests.find((entry) => isRecord8(entry) && entry.id === EXTENSION_ID);
    if (present !== undefined && !(isRecord8(present) && present.name === EXTENSION_NAME && isRecord8(present.service))) {
      return { ok: false, code: "otherExtension", error: `${target.name} has a different extension using Settings Sync's id. Remove it there first.` };
    }
    return { replace: present !== undefined };
  };
  let found = await presence();
  if ("ok" in found)
    return found;
  let source;
  let gitProblem;
  if (options.gitUrl) {
    const cloned = await send("/api/guests", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ url: options.gitUrl, ...found.replace ? { replace: true } : {} })
    });
    if (cloned instanceof Response) {
      const answer = await readJson(cloned, MAX_HEALTH_CHARS);
      const code = isRecord8(answer) && typeof answer.error === "string" ? answer.error.slice(0, 40) : `HTTP ${cloned.status}`;
      if (cloned.status === 401 || cloned.status === 403)
        return denied;
      if (cloned.ok)
        source = "git";
      else if (code === "host-too-old")
        return { ok: false, code: "uploadRefused", error: TOO_OLD(target.name) };
      else
        gitProblem = code;
    } else if (cloned.cause === "ECONNREFUSED") {
      return cloned;
    } else {
      gitProblem = cloned.cause ?? "no answer";
    }
    if (source === undefined) {
      options.log?.(`installing from Git on ${target.id || "new machine"} did not work: ${gitProblem}; using this machine's copy`);
      found = await presence();
      if ("ok" in found)
        return found;
    }
  }
  if (source === undefined) {
    let zip;
    try {
      zip = await options.zip();
    } catch (error) {
      options.log?.(`packing the installed extension: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, code: "installFailed", error: "Settings Sync could not pack its own files on this machine." };
    }
    const uploaded = await send(`/api/guests/upload${found.replace ? "?replace=true" : ""}`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/octet-stream" },
      body: new Uint8Array(zip)
    });
    if (!(uploaded instanceof Response))
      return uploaded;
    const answer = await readJson(uploaded, MAX_HEALTH_CHARS);
    if (uploaded.status === 401 || uploaded.status === 403)
      return denied;
    if (!uploaded.ok)
      return { ok: false, code: "uploadRefused", error: isRecord8(answer) && answer.error === "host-too-old" ? TOO_OLD(target.name) : `${target.name} did not accept the Settings Sync package.` };
    source = "zip";
  }
  const granted = await send("/api/guests/openchamber-sync/capabilities", {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ granted: ["service"] })
  });
  if (!(granted instanceof Response))
    return granted;
  await granted.body?.cancel().catch(() => {});
  if (granted.status === 401 || granted.status === 403)
    return denied;
  if (!granted.ok)
    return { ok: false, code: "notGranted", error: `${target.name} installed Settings Sync but did not let it run.` };
  const done = { ok: true, source, ...gitProblem === undefined ? {} : { gitProblem } };
  if (!options.enable)
    return done;
  const enabled = await send("/api/guests/openchamber-sync/enabled", {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true })
  });
  if (!(enabled instanceof Response))
    return enabled;
  await enabled.body?.cancel().catch(() => {});
  if (enabled.status === 401 || enabled.status === 403)
    return denied;
  return enabled.ok ? done : { ok: false, code: "installFailed", error: `${target.name} installed Settings Sync but did not turn it on.` };
};
var revokeOwnDevice = async (doFetch, target, deviceId, signal) => {
  const call = (path, method) => doFetch(`${base(target)}${path}`, {
    method,
    headers: { Accept: "application/json", Authorization: `Bearer ${target.bearer}` },
    redirect: "manual",
    signal: signalOf(CALL_TIMEOUT_MS2, signal)
  });
  try {
    if (deviceId === undefined)
      return "notOurs";
    const revoked = await call(`/api/client-auth/clients/${encodeURIComponent(deviceId)}`, "DELETE");
    await revoked.body?.cancel().catch(() => {});
    return revoked.ok ? "revoked" : "failed";
  } catch {
    return "failed";
  }
};
var readDeviceLabel = async (doFetch, target, signal) => {
  let response;
  try {
    response = await doFetch(`${base(target)}/api/client-auth/clients`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${target.bearer}` },
      redirect: "manual",
      signal: signalOf(CALL_TIMEOUT_MS2, signal)
    });
  } catch {
    return { ok: false };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { ok: false };
  }
  const body = await readJson(response, MAX_HEALTH_CHARS);
  const clients = isRecord8(body) && Array.isArray(body.clients) ? body.clients : undefined;
  if (clients === undefined)
    return { ok: false };
  const only = clients.length === 1 && isRecord8(clients[0]) && typeof clients[0].label === "string" ? clients[0].label.trim().slice(0, 60) : undefined;
  const label = only ? machineText(only, false) : undefined;
  return label === undefined ? { ok: true } : { ok: true, label };
};

// src/service/tabs.ts
var TAB_WAIT_MS = 1e4;
var PEER_TAB_MS = 12000;
var INSTALL_MS = 1e5;
var DIFF_LINES = 4000;
var DIFF_CELLS = 4000000;
var MODEL_LIST = 200;
var isRecord9 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var messageOf3 = (error) => error instanceof Error ? error.message : String(error);
var SECTION_LABELS = {
  codeHosts: "Code hosts and accounts",
  gitIdentities: "Git identities",
  trackers: "Issue trackers",
  providers: "OpenCode providers",
  agents: "Agents",
  mcp: "MCP servers"
};
var TOOL_SECTION_LABELS = { settings: "Settings", plugins: "Plugins and marketplaces", mcp: "MCP servers", instructions: "Instruction files" };
var ACCOUNT_ORDER = ["codeHosts", "gitIdentities", "trackers", "providers", "agents", "mcp"];
var TOOL_ORDER = ["claude", "codex", "opencode"];
var TOOL_SECTION_ORDER = ["settings", "plugins", "mcp", "instructions"];
var compareVersions = (a, b) => {
  const parts = (value) => value.split(/[.+-]/).map((part) => /^\d+$/.test(part) ? Number(part) : part);
  const left = parts(a);
  const right = parts(b);
  for (let index = 0;index < Math.max(left.length, right.length); index += 1) {
    const x = left[index];
    const y = right[index];
    if (x === y)
      continue;
    if (x === undefined)
      return -1;
    if (y === undefined)
      return 1;
    if (typeof x === "number" && typeof y === "number")
      return x < y ? -1 : 1;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
};
var isSummaryRow = (value) => isRecord9(value) && typeof value.key === "string" && typeof value.label === "string" && typeof value.text === "string" && typeof value.value === "string";
var compareRows = (data, order, parentId, withModels = false) => {
  const parentRows = parentId === undefined || data[parentId] === undefined ? undefined : new Map(data[parentId].map((entry) => [entry.key, entry]));
  const byMachine = new Map;
  for (const id of order) {
    const map = new Map;
    for (const entry of data[id] ?? [])
      if (!map.has(entry.key))
        map.set(entry.key, entry);
    byMachine.set(id, map);
  }
  const keys = new Map;
  for (const id of [...parentId ? [parentId] : [], ...order])
    for (const entry of data[id] ?? [])
      if (!keys.has(entry.key))
        keys.set(entry.key, entry.label);
  return [...keys].map(([key, label]) => {
    const theirs = parentRows?.get(key);
    const perMachine = {};
    for (const id of order) {
      if (data[id] === undefined) {
        perMachine[id] = null;
        continue;
      }
      const own = byMachine.get(id).get(key);
      let compare;
      if (id === parentId)
        compare = "parent";
      else if (parentRows === undefined)
        compare = "noParent";
      else if (own && theirs)
        compare = own.value === theirs.value ? "same" : "different";
      else if (own)
        compare = "extra";
      else
        compare = theirs ? "missing" : "same";
      if (!own) {
        perMachine[id] = { present: false, compare };
        continue;
      }
      const models = withModels && theirs && id !== parentId && own.models && theirs.models ? { missing: theirs.models.filter((model) => !own.models.includes(model)).slice(0, MODEL_LIST), extra: own.models.filter((model) => !theirs.models.includes(model)).slice(0, MODEL_LIST) } : undefined;
      perMachine[id] = { present: true, text: own.text, compare, ...models && (models.missing.length > 0 || models.extra.length > 0) ? { models } : {} };
    }
    return { key, label, perMachine };
  });
};
var lineDiff = (left, right) => {
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start])
    start += 1;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) {
    endLeft -= 1;
    endRight -= 1;
  }
  const a = left.slice(start, endLeft);
  const b = right.slice(start, endRight);
  const middle = [];
  if (a.length * b.length <= DIFF_CELLS) {
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1;i >= 0; i -= 1) {
      for (let j = b.length - 1;j >= 0; j -= 1) {
        table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        middle.push({ kind: "same", text: a[i] });
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
        middle.push({ kind: "removed", text: a[i] });
        i += 1;
      } else {
        middle.push({ kind: "added", text: b[j] });
        j += 1;
      }
    }
    for (;i < a.length; i += 1)
      middle.push({ kind: "removed", text: a[i] });
    for (;j < b.length; j += 1)
      middle.push({ kind: "added", text: b[j] });
  } else {
    middle.push(...a.map((text) => ({ kind: "removed", text })), ...b.map((text) => ({ kind: "added", text })));
  }
  const lines = [
    ...left.slice(0, start).map((text) => ({ kind: "same", text })),
    ...middle,
    ...left.slice(endLeft).map((text) => ({ kind: "same", text }))
  ];
  return { lines: lines.slice(0, DIFF_LINES), truncated: lines.length > DIFF_LINES };
};
var validExtensions = (body) => isRecord9(body) && body.ok === true && Array.isArray(body.extensions) ? body.extensions.filter((entry) => isRecord9(entry) && typeof entry.id === "string" && typeof entry.name === "string" && ["git", "zip", "folder"].includes(String(entry.source)) && Array.isArray(entry.requested) && Array.isArray(entry.granted)) : undefined;
var validSections = (body) => isRecord9(body) && body.ok === true && Array.isArray(body.sections) ? body.sections.flatMap((section) => isRecord9(section) && ACCOUNT_ORDER.includes(section.id) && Array.isArray(section.rows) ? [{ id: section.id, rows: section.rows.filter(isSummaryRow) }] : []) : undefined;
var validTools = (body) => isRecord9(body) && body.ok === true && Array.isArray(body.tools) ? body.tools.flatMap((tool) => isRecord9(tool) && TOOL_ORDER.includes(tool.id) && Array.isArray(tool.sections) ? [{
  id: tool.id,
  installed: tool.installed === true,
  sections: tool.sections.flatMap((section) => isRecord9(section) && TOOL_SECTION_ORDER.includes(section.id) && Array.isArray(section.rows) ? [{ id: section.id, rows: section.rows.filter(isSummaryRow) }] : [])
}] : []) : undefined;
var validFile = (body) => isRecord9(body) && body.ok === true && (typeof body.text === "string" || body.text === null) ? { ok: true, text: body.text, tooLarge: body.tooLarge === true } : undefined;
var approvedOf = (info) => info.requested.every((capability) => info.granted.includes(capability));
var createTabs = (deps) => {
  const waitMs = deps.waitMs ?? TAB_WAIT_MS;
  const cache = { extensions: new Map, accounts: new Map, harness: new Map };
  const failures = { extensions: new Map, accounts: new Map, harness: new Map };
  const inflight = new Map;
  const working = new Set;
  const fetchSummary = async (tab, machine) => {
    if (machine.local) {
      const access = deps.localAccess();
      if (tab !== "harness" && !access)
        return "This machine's own OpenChamber connection is not known.";
      const answer = tab === "harness" ? await deps.inventory.harness() : tab === "extensions" ? await deps.inventory.extensions(access) : await deps.inventory.accounts(access);
      if (!answer.ok)
        return answer.text;
      return answer;
    }
    const answer = await deps.remote(machine.id, PEER_PATHS.tab, { tab }, PEER_TAB_MS);
    if (!answer.ok)
      return answer.text;
    const extensions = tab === "extensions" ? validExtensions(answer.body) : undefined;
    const sections = tab === "accounts" ? validSections(answer.body) : undefined;
    const tools = tab === "harness" ? validTools(answer.body) : undefined;
    if (extensions)
      return { extensions };
    if (sections)
      return { sections };
    if (tools)
      return { tools };
    return isRecord9(answer.body) && typeof answer.body.text === "string" ? `${machine.name}: ${answer.body.text}` : `Settings Sync on ${machine.name} did not send this list.`;
  };
  const load = (tab, machine) => {
    const key = `${tab}|${machine.id}`;
    const running = inflight.get(key);
    if (running)
      return running;
    const run = fetchSummary(tab, machine).then((result) => {
      if (typeof result === "string")
        failures[tab].set(machine.id, result);
      else {
        cache[tab].set(machine.id, { at: deps.now(), data: result });
        failures[tab].delete(machine.id);
      }
    }, (error) => {
      deps.log(`reading the ${tab} of ${machine.id}: ${messageOf3(error)}`);
      failures[tab].set(machine.id, `Settings Sync could not read ${machine.name}.`);
    }).finally(() => inflight.delete(key));
    inflight.set(key, run);
    return run;
  };
  const gather = async (tab) => {
    const machines = deps.machines();
    const ready = machines.filter((machine) => machine.ready);
    const loads = ready.map((machine) => load(tab, machine));
    let timer;
    await Promise.race([Promise.allSettled(loads), new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs);
      timer.unref?.();
    })]);
    clearTimeout(timer);
    const views = {};
    const data = {};
    for (const machine of machines) {
      const cached = machine.ready ? cache[tab].get(machine.id) : undefined;
      data[machine.id] = cached?.data;
      if (!machine.ready)
        views[machine.id] = { state: "unavailable", text: machine.unavailable ?? `${machine.name} cannot be read right now.` };
      else if (cached)
        views[machine.id] = { state: "ready", at: cached.at };
      else if (failures[tab].has(machine.id) && !inflight.has(`${tab}|${machine.id}`))
        views[machine.id] = { state: "unavailable", text: failures[tab].get(machine.id) };
      else
        views[machine.id] = { state: "loading" };
    }
    return { machines, views, data };
  };
  const extensions = async () => {
    const { machines, views, data } = await gather("extensions");
    const lists = Object.fromEntries(machines.map((machine) => [machine.id, data[machine.id]?.extensions]));
    const parentId = deps.parentId();
    const parentList = parentId === undefined ? undefined : lists[parentId];
    const names = new Map;
    const order = parentId ? [parentId, ...machines.map((machine) => machine.id).filter((id) => id !== parentId)] : machines.map((machine) => machine.id);
    for (const id of order)
      for (const info of lists[id] ?? [])
        if (!names.has(info.id))
          names.set(info.id, info.name);
    const nameOf = (id) => machines.find((machine) => machine.id === id)?.name ?? "that machine";
    const rows = [...names].map(([id, name]) => {
      const perMachine = {};
      const actions = {};
      const parentInfo = parentList?.find((info) => info.id === id);
      const holders = order.flatMap((machineId) => {
        const info = lists[machineId]?.find((entry) => entry.id === id);
        return info ? [{ machineId, info }] : [];
      });
      const newest = holders.map((holder) => holder.info.version).filter((version) => version !== undefined).sort(compareVersions).at(-1);
      for (const machine of machines) {
        const list = lists[machine.id];
        if (list === undefined) {
          perMachine[machine.id] = null;
          continue;
        }
        const info = list.find((entry) => entry.id === id);
        if (!info) {
          perMachine[machine.id] = { present: false };
          if (id === EXTENSION_ID)
            continue;
          const source = holders.find((holder) => holder.info.source !== "folder") ?? holders[0];
          if (!source)
            continue;
          if (source.info.source === "folder") {
            actions[machine.id] = { kind: "refused", from: source.machineId, to: machine.id, text: `Installed from a folder on ${nameOf(source.machineId)}; copy it there by hand.` };
            continue;
          }
          const approvals = approvedOf(source.info) ? capabilityWords(source.info.requested) : [];
          actions[machine.id] = {
            kind: "copy",
            from: source.machineId,
            to: machine.id,
            approvals,
            text: approvals.length > 0 ? `This installs ${source.info.name} on ${machine.name} and approves: ${approvals.join(", ")}.` : `This installs ${source.info.name} on ${machine.name}.`
          };
          continue;
        }
        let compare;
        if (machine.id === parentId)
          compare = "parent";
        else if (!parentList)
          compare = "noParent";
        else if (!parentInfo)
          compare = "different";
        else if (info.version && parentInfo.version) {
          const order = compareVersions(info.version, parentInfo.version);
          compare = order === 0 ? "same" : order < 0 ? "older" : "newer";
        } else
          compare = info.version === parentInfo.version ? "same" : "different";
        perMachine[machine.id] = { ...info, present: true, approved: approvedOf(info), compare };
        if (id !== EXTENSION_ID && info.source === "git" && info.version && newest && compareVersions(info.version, newest) < 0) {
          actions[machine.id] = { kind: "update", to: machine.id, text: `This updates ${info.name} on ${machine.name} from its Git source. Its saved data stays.` };
        }
      }
      return { id, name, self: id === EXTENSION_ID, perMachine, actions };
    });
    return { ok: true, ...parentId ? { parentId } : {}, machines: views, extensions: rows };
  };
  const accounts = async () => {
    const { machines, views, data } = await gather("accounts");
    const order = machines.map((machine) => machine.id);
    const parentId = deps.parentId();
    const sections = ACCOUNT_ORDER.map((id) => {
      const rows = Object.fromEntries(order.map((machineId) => {
        const summary = data[machineId];
        return [machineId, summary?.sections.find((section) => section.id === id)?.rows];
      }));
      return { id, label: SECTION_LABELS[id], rows: compareRows(rows, order, parentId, id === "providers") };
    });
    return { ok: true, ...parentId ? { parentId } : {}, machines: views, sections };
  };
  const harness = async () => {
    const { machines, views, data } = await gather("harness");
    const order = machines.map((machine) => machine.id);
    const parentId = deps.parentId();
    const tools = TOOL_ORDER.map((toolId) => {
      const perMachine = {};
      const toolOf = (machineId) => data[machineId]?.tools.find((tool) => tool.id === toolId);
      for (const machineId of order) {
        const summary = data[machineId];
        perMachine[machineId] = summary === undefined ? null : { installed: toolOf(machineId)?.installed === true };
      }
      const sections = TOOL_SECTION_ORDER.map((sectionId) => {
        const rows = Object.fromEntries(order.map((machineId) => [machineId, data[machineId] === undefined ? undefined : toolOf(machineId)?.sections.find((section) => section.id === sectionId)?.rows ?? []]));
        const compared = compareRows(rows, order, parentId);
        return { id: sectionId, label: TOOL_SECTION_LABELS[sectionId], rows: sectionId === "instructions" ? compared.map((entry) => ({ ...entry, file: toolId })) : compared };
      });
      return { id: toolId, label: TOOL_LABELS[toolId], perMachine, sections };
    });
    return { ok: true, ...parentId ? { parentId } : {}, machines: views, tools };
  };
  const fileOf = async (machine, file) => {
    let answer;
    if (machine.local)
      answer = await deps.inventory.file(file);
    else {
      const remote = await deps.remote(machine.id, PEER_PATHS.file, { file }, PEER_TAB_MS);
      if (!remote.ok)
        return remote.text;
      answer = validFile(remote.body);
    }
    if (!answer || !answer.ok)
      return `Settings Sync on ${machine.name} did not send the file.`;
    return { machineId: machine.id, text: answer.text, tooLarge: answer.tooLarge };
  };
  const diff = async (machineId, file) => {
    const machines = deps.machines();
    const parentId = deps.parentId();
    const parent = machines.find((machine) => machine.id === parentId);
    const machine = machines.find((entry) => entry.id === machineId);
    if (!parent)
      return { ok: false, code: "noParent", text: "Choose a parent first." };
    if (!machine)
      return { ok: false, code: "invalid", text: "That machine is not in the list any more." };
    for (const entry of [parent, machine])
      if (!entry.ready)
        return { ok: false, code: "unavailable", text: entry.unavailable ?? `${entry.name} cannot be read right now.` };
    const [left, right] = await Promise.all([fileOf(parent, file), fileOf(machine, file)]);
    if (typeof left === "string")
      return { ok: false, code: "unavailable", text: left };
    if (typeof right === "string")
      return { ok: false, code: "unavailable", text: right };
    if (left.tooLarge || right.tooLarge)
      return { ok: false, code: "tooLarge", text: "The file is larger than 200 KB on one machine, too large to compare." };
    const split = (side) => side.text === null || side.text === "" ? [] : side.text.split(`
`);
    const { lines, truncated } = lineDiff(split(left), split(right));
    return { ok: true, file, parent: left, machine: right, lines, truncated };
  };
  const send = async (target, route, init) => {
    try {
      const response = await deps.fetch(`${target.url.replace(/\/+$/, "")}${route}`, {
        ...init,
        headers: { Accept: "application/json", Authorization: `Bearer ${target.bearer}`, ...init.headers },
        redirect: "manual",
        signal: AbortSignal.timeout(INSTALL_MS)
      });
      const raw = await response.text();
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        body = undefined;
      }
      return { status: response.status, body };
    } catch (error) {
      return { status: 0, error: messageOf3(error) };
    }
  };
  const freshList = async (machine) => {
    await load("extensions", machine);
    const failure = failures.extensions.get(machine.id);
    if (failure)
      return failure;
    return cache.extensions.get(machine.id)?.data?.extensions ?? `Settings Sync could not read the extensions of ${machine.name}.`;
  };
  const packOf = async (from, id) => {
    if (from.local) {
      const access = deps.localAccess();
      return access ? deps.inventory.pack(access, id) : { ok: false, code: "unavailable", text: "This machine's own OpenChamber connection is not known." };
    }
    const answer = await deps.remote(from.id, PEER_PATHS.pack, { id }, 60000);
    if (!answer.ok)
      return { ok: false, code: "unavailable", text: answer.text };
    const body = answer.body;
    if (isRecord9(body) && body.ok === true && typeof body.zip === "string")
      return { ok: true, zip: body.zip, bytes: Number(body.bytes) || 0 };
    return { ok: false, code: isRecord9(body) && typeof body.code === "string" ? body.code : "failed", text: isRecord9(body) && typeof body.text === "string" ? body.text : `Settings Sync on ${from.name} could not pack the extension.` };
  };
  const refuse = (code, text) => ({ ok: false, code, text });
  const refusedBy = (machine) => machine.local ? OWN_REFUSED : `${machine.name} refused the saved connection. Connect it again in Settings → Remote Instances.`;
  const copyInner = async (extensionId, fromId, toId) => {
    const machines = deps.machines();
    const from = machines.find((machine) => machine.id === fromId);
    const to = machines.find((machine) => machine.id === toId);
    if (!from || !to || from.id === to.id)
      return refuse("invalid", "Pick two different machines from the list.");
    if (extensionId === EXTENSION_ID)
      return refuse("invalid", "Settings Sync itself is installed with Install in the machine list.");
    for (const machine of [from, to])
      if (!machine.ready)
        return refuse("unavailable", machine.unavailable ?? `${machine.name} cannot be read right now.`);
    const [sourceList, targetList] = await Promise.all([freshList(from), freshList(to)]);
    if (typeof sourceList === "string")
      return refuse("unavailable", sourceList);
    if (typeof targetList === "string")
      return refuse("unavailable", targetList);
    const source = sourceList.find((info) => info.id === extensionId);
    if (!source)
      return refuse("notFound", `That extension is not on ${from.name} any more.`);
    const present = targetList.find((info) => info.id === extensionId);
    if (present)
      return refuse("exists", `${source.name} is already on ${to.name}. Settings Sync never replaces an extension, because that erases its saved data there.`);
    if (source.source === "folder")
      return refuse("folder", `Installed from a folder on ${from.name}; copy it there by hand.`);
    const target = await deps.target(to.id);
    if ("ok" in target)
      return refuse("unavailable", target.error);
    let installed;
    if (source.source === "git") {
      if (!source.gitUrl)
        return refuse("installFailed", `${source.name} on ${from.name} does not come from a public https Git address, so Settings Sync does not copy it.`);
      installed = await send(target, "/api/guests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: `${source.gitUrl}${source.ref ? `#${source.ref}` : ""}` }) });
    } else {
      const packed = await packOf(from, extensionId);
      if (!packed.ok)
        return refuse(packed.code === "tooLarge" ? "tooLarge" : "installFailed", packed.text);
      installed = await send(target, "/api/guests/upload", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(Buffer.from(packed.zip, "base64")) });
    }
    const code = "error" in installed ? "unreachable" : isRecord9(installed.body) && typeof installed.body.error === "string" ? installed.body.error : `HTTP ${installed.status}`;
    if (installed.status === 401)
      return refuse("refused", refusedBy(to));
    if (installed.status === 409 || code === "already-installed" || code === "id-taken")
      return refuse("exists", `${source.name} is already on ${to.name}. Settings Sync never replaces an extension, because that erases its saved data there.`);
    if (installed.status < 200 || installed.status >= 300) {
      deps.log(`copying ${extensionId} to ${to.id} failed: ${code}`);
      return refuse("installFailed", `${to.name} did not install ${source.name} (${code.slice(0, 40)}).`);
    }
    cache.extensions.delete(to.id);
    const after = await freshList(to);
    const copied = typeof after === "string" ? undefined : after.find((info) => info.id === extensionId);
    const notes = [];
    if (!source.enabled) {
      const off = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/enabled`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: false }) });
      notes.push(off.status >= 200 && off.status < 300 ? `it is off there, as on ${from.name}` : "turn it off there by hand");
    }
    let approved = false;
    if (copied && approvedOf(source) && copied.requested.length > 0) {
      if (copied.requested.every((capability) => source.granted.includes(capability))) {
        const granted = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/capabilities`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ granted: copied.requested }) });
        approved = granted.status >= 200 && granted.status < 300;
        if (!approved)
          notes.push(`approve it on ${to.name}`);
      } else
        notes.push(`it asks for more there than on ${from.name}; approve it on ${to.name}`);
    }
    cache.extensions.delete(to.id);
    await load("extensions", to);
    return { ok: true, text: `Installed ${source.name} on ${to.name}${approved ? " and approved it" : ""}${notes.length > 0 ? `; ${notes.join("; ")}` : ""}.` };
  };
  const guarded = async (key, work) => {
    if (working.has(key))
      return refuse("busy", "Settings Sync is still working on this extension. Try again in a moment.");
    working.add(key);
    try {
      return await work();
    } finally {
      working.delete(key);
    }
  };
  const copy = (extensionId, from, to) => guarded(`${extensionId}|${to}`, () => copyInner(extensionId, from, to));
  const update = (extensionId, toId) => guarded(`${extensionId}|${toId}`, async () => {
    const machines = deps.machines();
    const to = machines.find((machine) => machine.id === toId);
    if (!to)
      return refuse("invalid", "That machine is not in the list any more.");
    if (!to.ready)
      return refuse("unavailable", to.unavailable ?? `${to.name} cannot be read right now.`);
    const list = await freshList(to);
    if (typeof list === "string")
      return refuse("unavailable", list);
    const info = list.find((entry) => entry.id === extensionId);
    if (!info || info.source !== "git" || extensionId === EXTENSION_ID)
      return refuse("notOffered", `Update there is only offered for an extension installed from Git on ${to.name}.`);
    const target = await deps.target(to.id);
    if ("ok" in target)
      return refuse("unavailable", target.error);
    const answer = await send(target, `/api/guests/${encodeURIComponent(extensionId)}/update`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    cache.extensions.delete(to.id);
    if (answer.status === 401)
      return refuse("refused", refusedBy(to));
    if (answer.status < 200 || answer.status >= 300) {
      const code = "error" in answer ? "unreachable" : isRecord9(answer.body) && typeof answer.body.error === "string" ? answer.body.error : `HTTP ${answer.status}`;
      return refuse("updateFailed", `${to.name} did not update ${info.name} (${code.slice(0, 40)}).`);
    }
    await load("extensions", to);
    return { ok: true, text: `Updated ${info.name} on ${to.name}. Its saved data stays.` };
  });
  const forget = (id) => {
    for (const tab of ["extensions", "accounts", "harness"]) {
      cache[tab].delete(id);
      failures[tab].delete(id);
    }
  };
  return { extensions, accounts, harness, diff, copy, update, forget };
};

// src/service/secure-file.ts
import { execFile } from "node:child_process";
import { constants, promises as fs6 } from "node:fs";
import path6 from "node:path";
import { promisify } from "node:util";
var NOT_OWNER_ONLY = "secret storage is not owner-only; refusing to use it";
var ON_WINDOWS_DRIVE = "secrets folder is on a WSL Windows drive, where file modes are not kept; refusing to store secrets";
var FIXED_REFUSALS = new Set([NOT_OWNER_ONLY, ON_WINDOWS_DRIVE]);
var SDDL_SCRIPT = "$ErrorActionPreference = 'Stop'; [System.Security.AccessControl.DirectorySecurity]::new($env:OPENCHAMBER_SYNC_FOLDER, 'Owner, Access').GetSecurityDescriptorSddlForm('Owner, Access'); [System.Security.AccessControl.FileSecurity]::new($env:OPENCHAMBER_SYNC_FILE, 'Owner, Access').GetSecurityDescriptorSddlForm('Owner, Access')";
var execFileAsync = promisify(execFile);
var runSystemTool = async (system32Exe, args, env) => {
  const exe = path6.join(process.env.SystemRoot ?? "C:\\Windows", "System32", system32Exe);
  const { stdout } = await execFileAsync(exe, args, { windowsHide: true, timeout: 15000, env: env ? { ...process.env, ...env } : undefined });
  return stdout;
};
var codeOf = (error) => error.code;
var failClosed = async (work) => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && FIXED_REFUSALS.has(error.message))
      throw error;
    throw new Error(NOT_OWNER_ONLY, { cause: error });
  }
};
var SECRET_NAME = /^(?:machine|claim)-[0-9a-f]{16}$/;
var secretNameOf = (machineId) => `machine-${machineId}`;
var claimNameOf = (machineId) => `claim-${machineId}`;
var checkName = (name) => {
  if (!SECRET_NAME.test(name))
    throw new Error("unknown secret name");
  return name;
};
var toSecret = (raw) => {
  const value = raw;
  if (typeof value !== "object" || value === null || typeof value.url !== "string" || typeof value.bearer !== "string" || value.deviceId !== undefined && typeof value.deviceId !== "string") {
    throw new Error("secret has the wrong shape");
  }
  const relay = relayInfoOf(value.relay);
  return { url: value.url, bearer: value.bearer, ...value.deviceId === undefined ? {} : { deviceId: value.deviceId }, ...relay ? { relay } : {} };
};
var unescapeMount = (field) => field.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
var covers = (mountPoint, target) => mountPoint === "/" || target === mountPoint || target.startsWith(`${mountPoint}/`);
var onWindowsDrive = (target, mounts) => {
  let best;
  for (const line of mounts.split(`
`)) {
    const [, rawPoint, type, options = ""] = line.trim().split(/\s+/);
    if (!rawPoint || !type)
      continue;
    const point = unescapeMount(rawPoint);
    if (!covers(point, target) || best && best.point.length > point.length)
      continue;
    const drvfs = options.split(/[,;]/).includes("aname=drvfs");
    best = { point, windows: type === "v9fs" || type === "drvfs" || type === "9p" && drvfs };
  }
  return best?.windows ?? false;
};
var existingRealpath = async (target, realpath) => {
  try {
    return await realpath(target);
  } catch (error) {
    const parent = path6.dirname(target);
    if (codeOf(error) !== "ENOENT" || parent === target)
      throw error;
    return path6.posix.join(await existingRealpath(parent, realpath), path6.basename(target));
  }
};
var csvFields = (row) => {
  const field = /"((?:[^"]|"")*)"(,|$)/y;
  const fields = [];
  while (field.lastIndex < row.length) {
    const match = field.exec(row);
    if (!match)
      return;
    fields.push(match[1].replace(/""/g, '"'));
    if (match[2] === "")
      break;
  }
  return field.lastIndex === row.length ? fields : undefined;
};
var sidFromWhoamiCsv = (output) => {
  const fields = csvFields(output.trim());
  return fields?.length === 2 && /^S-1-\d+(?:-\d+)+$/i.test(fields[1]) ? fields[1].toUpperCase() : undefined;
};
var isOwnerOnly = (sddl, sid, kind) => {
  const match = /^O:(S-1-[\d-]+|[A-Z]{2})D:([A-Z]*)((?:\([^()]*\))+)$/i.exec(sddl.trim());
  const owner = sid.toUpperCase();
  if (!match || match[1].toUpperCase() !== owner)
    return false;
  const aces = match[3].slice(1, -1).split(")(").map((ace) => ace.split(";"));
  if (aces.length !== 1 || aces[0].length !== 6)
    return false;
  const [type, flags, rights, , , aceSid] = aces[0];
  if (type !== "A" || rights !== "FA" || aceSid.toUpperCase() !== owner)
    return false;
  return kind === "folder" ? match[2].includes("P") && flags === "OICI" : flags === "" || flags === "ID";
};
var posixOwnerOnly = (stat, mode) => (stat.mode & 511) === mode && (!process.getuid || stat.uid === process.getuid());
var openSecrets = async (dir, overrides = {}) => {
  const io = {
    platform: process.platform,
    readMounts: () => fs6.readFile("/proc/mounts", "utf8"),
    realpath: (target) => fs6.realpath(target),
    run: runSystemTool,
    open: (file, flags, mode) => fs6.open(file, flags, mode),
    ...overrides
  };
  const windows = io.platform === "win32";
  const folder = path6.join(dir, "secrets");
  const fileOf = (name) => path6.join(folder, `${checkName(name)}.json`);
  let sid;
  let prepared;
  const userSid = () => {
    sid ??= io.run("whoami.exe", ["/user", "/fo", "csv", "/nh"]).then((output) => {
      const found = sidFromWhoamiCsv(output);
      if (!found)
        throw new Error("could not read the current user SID");
      return found;
    }).catch((error) => {
      sid = undefined;
      throw error;
    });
    return sid;
  };
  const prepare = async () => {
    if (io.platform === "linux" && onWindowsDrive(await existingRealpath(folder, io.realpath), await io.readMounts())) {
      throw new Error(ON_WINDOWS_DRIVE);
    }
    if (windows) {
      await fs6.mkdir(folder, { recursive: true });
      await io.run("icacls.exe", [folder, "/inheritance:r", "/grant:r", `*${await userSid()}:(OI)(CI)F`]);
      await io.run("icacls.exe", [folder, "/setowner", `*${await userSid()}`]);
    } else {
      await fs6.mkdir(folder, { recursive: true, mode: 448 });
      await fs6.chmod(folder, 448);
    }
  };
  const prepareOnce = () => {
    prepared ??= prepare().catch((error) => {
      prepared = undefined;
      throw error;
    });
    return prepared;
  };
  const verify = async (file, handle) => {
    const folderStat = await fs6.lstat(folder);
    const fileStat = await handle.stat();
    if (!folderStat.isDirectory() || !fileStat.isFile())
      throw new Error(NOT_OWNER_ONLY);
    if (windows) {
      if ((await fs6.lstat(file)).isSymbolicLink())
        throw new Error(NOT_OWNER_ONLY);
      const owner = await userSid();
      const lines = (await io.run("WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SDDL_SCRIPT], { OPENCHAMBER_SYNC_FOLDER: folder, OPENCHAMBER_SYNC_FILE: file })).split(/\r?\n/).filter(Boolean);
      if (lines.length !== 2 || !isOwnerOnly(lines[0], owner, "folder") || !isOwnerOnly(lines[1], owner, "file"))
        throw new Error(NOT_OWNER_ONLY);
    } else if (!posixOwnerOnly(folderStat, 448) || !posixOwnerOnly(fileStat, 384)) {
      throw new Error(NOT_OWNER_ONLY);
    }
  };
  return {
    async get(name) {
      const file = fileOf(name);
      let handle;
      try {
        handle = await io.open(file, windows ? "r" : constants.O_RDONLY | constants.O_NOFOLLOW);
      } catch (error) {
        if (codeOf(error) === "ENOENT")
          return;
        throw new Error(NOT_OWNER_ONLY, { cause: error });
      }
      try {
        await failClosed(() => verify(file, handle));
        let raw;
        try {
          raw = await handle.readFile("utf8");
        } catch (error) {
          throw new Error("secret is unreadable", { cause: error });
        }
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new Error("secret is unreadable");
        }
        return toSecret(parsed);
      } finally {
        await handle.close().catch(() => {});
      }
    },
    async set(name, value) {
      const file = fileOf(name);
      const body = JSON.stringify(toSecret(value));
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let handle;
      try {
        handle = await failClosed(async () => {
          await prepareOnce();
          const created = await io.open(tmp, "wx", 384);
          try {
            if (windows)
              await io.run("icacls.exe", [tmp, "/setowner", `*${await userSid()}`]);
            else
              await created.chmod(384);
            await verify(tmp, created);
          } catch (error) {
            await created.close().catch(() => {});
            throw error;
          }
          return created;
        });
        await handle.writeFile(body, "utf8");
        await handle.sync();
        await handle.close();
        handle = undefined;
        await fs6.rename(tmp, file);
      } catch (error) {
        await handle?.close().catch(() => {});
        await fs6.rm(tmp, { force: true }).catch(() => {});
        throw error;
      }
    },
    async delete(name) {
      await fs6.rm(fileOf(name), { force: true });
    }
  };
};

// src/service/signal.ts
var EVENTS_PATH = "/api/openchamber/events";
var READY_MS = 5000;
var CHANGED_MS = 8000;
var READY = "openchamber:event-stream-ready";
var CHANGED = "openchamber:settings-changed";
var MAX_LINE = 1024 * 1024;
var typeOf = (line) => {
  if (!line.startsWith("data:"))
    return;
  try {
    const parsed = JSON.parse(line.slice(5).trim());
    return parsed !== null && typeof parsed === "object" && typeof parsed.type === "string" ? parsed.type : undefined;
  } catch {
    return;
  }
};
var closedWatch = { changed: async () => "unknown", close: () => {} };
var watchSettings = async (doFetch, target, options = {}) => {
  const abort = new AbortController;
  const stop = () => abort.abort();
  options.signal?.addEventListener("abort", stop, { once: true });
  const close = () => {
    options.signal?.removeEventListener("abort", stop);
    stop();
  };
  let readyResolve = () => {};
  const ready = new Promise((resolve) => {
    readyResolve = resolve;
  });
  let isReady = false;
  let seen = false;
  let ended = false;
  const waiters = new Set;
  const wake = () => {
    for (const waiter of waiters)
      waiter();
  };
  const readyTimer = setTimeout(() => readyResolve(false), options.readyMs ?? READY_MS);
  try {
    const response = await doFetch(`${target.url.replace(/\/+$/, "")}${EVENTS_PATH}`, {
      headers: { Accept: "text/event-stream", Authorization: `Bearer ${target.bearer}` },
      redirect: "manual",
      signal: abort.signal
    });
    if (!response.ok || !response.body) {
      clearTimeout(readyTimer);
      await response.body?.cancel().catch(() => {});
      close();
      return closedWatch;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder;
    (async () => {
      let buffer = "";
      try {
        for (;; ) {
          const { value, done } = await reader.read();
          if (done)
            break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf(`
`);
          while (newline >= 0) {
            const type = typeOf(buffer.slice(0, newline).replace(/\r$/, ""));
            buffer = buffer.slice(newline + 1);
            if (type === READY) {
              isReady = true;
              readyResolve(true);
            } else if (type === CHANGED && isReady) {
              seen = true;
              wake();
            }
            newline = buffer.indexOf(`
`);
          }
          if (buffer.length > MAX_LINE)
            buffer = "";
        }
      } catch {
        ended = true;
      } finally {
        ended = true;
        readyResolve(false);
        wake();
      }
    })();
  } catch {
    clearTimeout(readyTimer);
    close();
    return closedWatch;
  }
  const opened = await ready;
  clearTimeout(readyTimer);
  if (!opened) {
    close();
    return closedWatch;
  }
  return {
    close,
    changed: (ms) => new Promise((resolve) => {
      if (seen) {
        resolve("seen");
        return;
      }
      let timer;
      const check = () => {
        if (!seen && !ended)
          return;
        if (timer)
          clearTimeout(timer);
        waiters.delete(check);
        resolve(seen ? "seen" : "notSeen");
      };
      timer = setTimeout(() => {
        waiters.delete(check);
        resolve(seen ? "seen" : "notSeen");
      }, ms);
      waiters.add(check);
      check();
    })
  };
};

// src/service/control.ts
var POLL_MS = 30000;
var READ_BACK_MS = [3000, 15000];
var NOT_SET_UP = "Not set up yet. Open Settings Sync from Pages in the left sidebar.";
var CHOOSE_PARENT = "Choose a parent machine in Settings Sync.";
var NEEDS_ATTENTION = "A machine needs attention. Open Settings Sync.";
var FROM_REMOTE_INSTANCES = "Name and connection come from Settings → Remote Instances.";
var THIS_MACHINE_TEXT = "This is the machine Settings Sync runs on. It cannot be removed.";
var SWITCHED_OFF = (name) => `Cannot reach ${name}. It may be switched off.`;
var RELAY_CONNECTING_TEXT = (name) => `Connecting to ${name} through OpenChamber's relay.`;
var DIRECT_RECHECK_MS = 2 * 60000;
var RELAY_RETRY_MS = 4000;
var SERVER_ID_MS = 5 * 60000;
var NOTICE_MS = 60 * 60000;
var LABEL_MS = 10 * 60000;
var RETRY_MS = 2000;
var DOWN_MS = 20000;
var ANSWER_MS = 1e4;
var INSTALL_WAIT_MS = 45000;
var BRIDGE_REQUEST_MAX = 78000;
var SECRETS_REFUSED = "The saved access could not be read safely, so Settings Sync does not use it. Its folder must be readable by this user only.";
var messageOf4 = (error) => error instanceof Error ? error.message : String(error);
var isRecord10 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var LOOPBACK2 = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;
var isPlainHttp = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && !LOOPBACK2.test(parsed.hostname);
  } catch {
    return false;
  }
};
var peerRequest = (path, payload) => ({ method: "POST", path, body: JSON.stringify(payload) });
var fitsBridge = (path, payload) => {
  const request = peerRequest(path, payload);
  return request.body.length <= BRIDGE_BODY_MAX && Buffer.byteLength(JSON.stringify(request)) <= BRIDGE_REQUEST_MAX;
};
var createControl = (deps) => {
  const relays = deps.relays ?? createRelays({ appVersion: deps.version, fetch: deps.fetch ?? fetch, log: deps.log });
  const doFetch = relays.fetch;
  const redeem = deps.redeem ?? redeemPairing;
  const newKey = deps.newKey ?? newClaimKey;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const reads = new Map;
  const blocked = {};
  let lastHashes = {};
  let readSeq = 0;
  let secretsRefused = false;
  let queue = Promise.resolve();
  let pollCancel;
  let polling;
  let stopping = false;
  let sentMessage;
  const timers = new Set;
  const readBacks = new Map;
  const mismatched = new Set;
  const selfIds = new Set;
  const serverIds = new Map;
  const timedNotices = new Map;
  const labels = new Map;
  const runtimes = new Map;
  const routes = new Map;
  const directTried = new Map;
  const downUntil = new Map;
  const answerMs = deps.answerMs ?? ANSWER_MS;
  const readConnections = deps.readConnections ?? (async () => []);
  let connections = [];
  const stopSignal = new AbortController;
  const data = () => deps.store.get();
  const controlId = () => data().controlId ?? "";
  const machine = (id) => data().machines.find((item) => item.id === id);
  const nameOf = (id) => machine(id)?.name;
  const isLocal = (record) => record?.source === "app" && record.appKey === LOCAL_KEY;
  const exclusive = (work) => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };
  const secretOf = async (name, label) => {
    try {
      const secret = await deps.secrets.get(name);
      secretsRefused = false;
      return secret;
    } catch (error) {
      secretsRefused = true;
      deps.log(`reading saved access for ${label}: ${messageOf4(error)}`);
      return { ok: false, code: "failed", error: SECRETS_REFUSED };
    }
  };
  const isDown = (url) => (downUntil.get(url) ?? 0) > deps.now();
  const noteDown = (url, failure) => {
    if (relays.isRelayUrl(url)) {
      if (failure.cause === RELAY_UNAVAILABLE || failure.cause === RELAY_REFUSED)
        downUntil.set(url, deps.now() + DOWN_MS);
      return;
    }
    if (failure.cause === "TimeoutError" || failure.cause === "recent")
      downUntil.set(url, deps.now() + DOWN_MS);
  };
  const identityOf = async (id, name, url, retry = true) => {
    if (isDown(url))
      return { ok: false, code: "unreachable", error: `Cannot reach ${name}.`, cause: "recent" };
    let identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok && identity.cause === "TimeoutError" && relays.isRelayUrl(url) && !stopping) {
      deps.log(`health of ${id} timed out through the relay; trying once more on a fresh connection`);
      identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, RELAY_RETRY_MS);
    } else if (!identity.ok && identity.code === "unreachable" && !stopping && retry && identity.cause !== RELAY_CONNECTING) {
      const timedOut = identity.cause === "TimeoutError";
      deps.log(`health of ${id} failed: ${identity.cause ?? "unknown"}${timedOut ? "" : "; trying once more in 2 s"}`);
      if (!timedOut) {
        await wait(RETRY_MS);
        identity = await readIdentity(doFetch, { name, url }, stopSignal.signal, deps.timeouts?.health);
      }
    }
    if (identity.ok)
      downUntil.delete(url);
    else if (identity.code === "unreachable")
      noteDown(url, identity);
    return identity;
  };
  const reachOf = async (record) => {
    if (record.source === "app") {
      const connection = connections.find((entry) => entry.key === record.appKey);
      if (!connection)
        return { ok: false, code: "failed", error: `${record.name} is not in Settings → Remote Instances any more.` };
      const expected = connection.relay?.serverId ?? connection.serverId ?? record.serverId;
      return { direct: connection.url, bearer: connection.token, ...connection.relay ? { relay: connection.relay } : {}, ...expected === undefined ? {} : { expected } };
    }
    return linkReach(record);
  };
  const linkReach = async (record) => {
    const secret = await secretOf(secretNameOf(record.id), record.id);
    if (secret && "ok" in secret)
      return secret;
    if (!secret)
      return { ok: false, code: "unauthorized", error: `The saved access for ${record.name} is missing. Remove it and add it again with a new device link.` };
    const expected = secret.relay?.serverId ?? record.serverId;
    return { direct: secret.url, bearer: secret.bearer, ...secret.relay ? { relay: secret.relay } : {}, ...expected === undefined ? {} : { expected } };
  };
  const verify = async (record, url, expected, retry) => {
    const id = record.id;
    if (expected === undefined && record.source !== "app")
      return { ok: true };
    const identity = await identityOf(id, record.name, url, retry);
    if (!identity.ok)
      return identity;
    runtimes.set(id, identity.runtime ?? "web");
    if (expected === undefined) {
      if (identity.serverId !== undefined && machine(id)) {
        const learned = identity.serverId;
        await deps.store.update((draft) => {
          const entry = draft.machines.find((item) => item.id === id);
          if (entry && entry.serverId === undefined)
            entry.serverId = learned;
        });
      }
      return { ok: true };
    }
    if (identity.serverId !== expected || record.serverId !== undefined && identity.serverId !== record.serverId)
      return { ok: false, code: "otherMachine", error: OTHER_MACHINE };
    return { ok: true };
  };
  const routeTo = async (record, reach) => {
    const id = record.id;
    const chosen = (url, via) => {
      if (routes.get(id) !== via)
        deps.log(`${id} is reached ${via === "relay" ? "through the relay" : "directly"}`);
      routes.set(id, via);
      return { id, name: record.name, url, bearer: reach.bearer };
    };
    if (!reach.relay) {
      if (!reach.direct)
        return { ok: false, code: "unreachable", error: `Cannot reach ${record.name}.` };
      if (mismatched.has(id))
        return { ok: false, code: "otherMachine", error: OTHER_MACHINE };
      const checked = await verify(record, reach.direct, reach.expected, true);
      if (!checked.ok) {
        if (checked.code === "otherMachine")
          mismatched.add(id);
        return checked;
      }
      return chosen(reach.direct, "direct");
    }
    if (reach.direct && (routes.get(id) !== "relay" || deps.now() - (directTried.get(id) ?? 0) >= DIRECT_RECHECK_MS)) {
      directTried.set(id, deps.now());
      const checked = await verify(record, reach.direct, reach.expected, false);
      if (checked.ok)
        return chosen(reach.direct, "direct");
    }
    const relayUrl = relays.urlFor(reach.relay);
    const checked = await verify(record, relayUrl, reach.expected, false);
    if (!checked.ok)
      return checked.code === "unreachable" && checked.cause !== RELAY_CONNECTING ? { ...checked, error: SWITCHED_OFF(record.name) } : checked;
    return chosen(relayUrl, "relay");
  };
  const targetOf = async (id) => {
    const record = machine(id);
    if (!record)
      return { ok: false, code: "failed", error: "That machine is not in the list any more." };
    const reach = await reachOf(record);
    if ("ok" in reach)
      return reach;
    return routeTo(record, reach);
  };
  const mainWindowOf = (id) => {
    const record = machine(id);
    if (isLocal(record))
      return connections.some((entry) => entry.key === LOCAL_KEY) ? "desktop" : "web";
    return runtimes.get(id) === "desktop" ? "desktop" : "web";
  };
  const urlOf = (record) => record.source === "app" ? connections.find((entry) => entry.key === record.appKey)?.url ?? record.url : record.url;
  const mainWindows = () => Object.fromEntries(data().machines.map((item) => [item.id, mainWindowOf(item.id)]));
  const claimKeyOf = async (id) => {
    const secret = await secretOf(claimNameOf(id), id);
    return secret && !("ok" in secret) ? secret.bearer : undefined;
  };
  const bridgeOnce = (target, path, payload, timeoutMs = deps.timeouts?.bridge) => callBridge(doFetch, target, peerRequest(path, payload), stopSignal.signal, timeoutMs);
  const bridgeTo = async (target, path, payload, mode = "read") => {
    if (isDown(target.url))
      return { ok: false, code: "unreachable", error: `Cannot reach ${target.name}.`, cause: "recent" };
    const first = await bridgeOnce(target, path, payload);
    if (first.ok || first.code !== "unreachable" || stopping)
      return first;
    const failure = first;
    noteDown(target.url, failure);
    if (mode === "read" && failure.cause === "TimeoutError" && relays.isRelayUrl(target.url)) {
      deps.log(`bridge ${path} to ${target.id || "new machine"} timed out through the relay; trying once more on a fresh connection`);
      return bridgeOnce(target, path, payload, RELAY_RETRY_MS);
    }
    const again = failure.cause !== "TimeoutError" && failure.cause !== RELAY_CONNECTING && failure.cause !== RELAY_UNAVAILABLE && failure.cause !== RELAY_REFUSED && (mode === "read" || failure.notSent === true);
    deps.log(`bridge ${path} to ${target.id || "new machine"} failed: ${failure.cause ?? "unknown"}${again ? "; trying once more in 2 s" : ""}`);
    if (!again)
      return first;
    await wait(RETRY_MS);
    return bridgeOnce(target, path, payload);
  };
  const isThisMachine = (record) => {
    if (record.source === "app")
      return record.appKey === LOCAL_KEY;
    if (selfIds.has(record.id))
      return true;
    const local = data().machines.find((item) => isLocal(item));
    return record.serverId !== undefined && local?.serverId === record.serverId;
  };
  const valuesOf = () => Object.fromEntries(data().machines.map((item) => [item.id, reads.get(item.id)?.values]));
  const notices = () => {
    const list = [];
    const current = data();
    if (deps.store.resetNotice)
      list.push({ id: "store-reset", tone: "warning", text: deps.store.resetNotice });
    if (secretsRefused)
      list.push({ id: "secrets", tone: "error", text: SECRETS_REFUSED });
    for (const item of current.machines) {
      const failure = reads.get(item.id)?.failure;
      if (failure?.code === "unauthorized" || failure?.code === "otherMachine")
        list.push({ id: `machine-${item.id}`, tone: "error", text: failure.error });
    }
    if (current.parentId !== undefined) {
      const parent = reads.get(current.parentId);
      if (parent && parent.values === undefined)
        list.push({ id: "parent-offline", tone: "warning", text: `The parent, ${nameOf(current.parentId)}, cannot be read right now. Differences show when it is back.` });
    } else if (current.machines.length > 1) {
      list.push({ id: "no-parent", tone: "info", text: "Choose the parent." });
    }
    for (const [id, notice] of timedNotices) {
      if (deps.now() - notice.at > NOTICE_MS)
        timedNotices.delete(id);
      else
        list.push({ id, tone: notice.tone, text: notice.text });
    }
    if (current.machines.length === 1)
      list.push({ id: "one-machine", tone: "info", text: "Add another machine to compare." });
    return list;
  };
  const configurationMessage = () => {
    const current = data();
    if (current.machines.length === 0)
      return NOT_SET_UP;
    if (current.parentId === undefined)
      return CHOOSE_PARENT;
    const attention = secretsRefused || current.machines.some((item) => ["unauthorized", "otherMachine"].includes(reads.get(item.id)?.failure?.code ?? ""));
    return attention ? NEEDS_ATTENTION : null;
  };
  const syncCard = async () => {
    if (!deps.needsConfiguration)
      return;
    const message = configurationMessage();
    if (message === sentMessage)
      return;
    sentMessage = message;
    try {
      await deps.needsConfiguration(message);
    } catch (error) {
      sentMessage = undefined;
      deps.log(`setting the extension card message: ${messageOf4(error)}`);
    }
  };
  const compute = () => {
    const current = data();
    return computeDifferences({
      machineIds: current.machines.map((item) => item.id),
      values: valuesOf(),
      ...current.parentId === undefined ? {} : { parentId: current.parentId },
      follow: current.follow,
      blocked,
      didNotStick: current.didNotStick,
      firstSeen: current.firstSeen,
      lastHashes,
      lastSeenAt: current.lastSeenAt,
      now: deps.now(),
      separate: current.separateWindows,
      mainWindow: mainWindows()
    });
  };
  const persistFirstSeen = async (firstSeen) => {
    const current = data();
    const stale = Object.keys(current.didNotStick).filter((key) => !Object.hasOwn(firstSeen, key) && !Object.hasOwn(firstSeen, `${key.slice(0, key.indexOf("|"))}|${computerIdOf(key.slice(key.indexOf("|") + 1))}`));
    if (JSON.stringify(firstSeen) === JSON.stringify(current.firstSeen) && stale.length === 0)
      return;
    await deps.store.update((draft) => {
      draft.firstSeen = firstSeen;
      for (const key of stale)
        delete draft.didNotStick[key];
    });
  };
  const shownMarks = (kept, separate) => [...new Set(kept.flatMap((rowId) => {
    const row = ROW_BY_ID.get(rowId);
    if (!row)
      return [];
    if (!separate && (row.view === "desktop" || row.view === "web"))
      return [computerIdOf(rowId)];
    if (separate && row.slots)
      return [row.slots.desktop, row.slots.web];
    return [rowId];
  }))];
  const nextMarks = (kept, rowId, on) => {
    const row = ROW_BY_ID.get(rowId);
    if (on)
      return [...new Set([...kept, rowId])];
    if (row.slots)
      return kept.filter((mark) => mark !== rowId && mark !== row.slots.desktop && mark !== row.slots.web);
    const computer = computerIdOf(rowId);
    if ((row.view === "desktop" || row.view === "web") && kept.includes(computer)) {
      const other = `${rowId.split("@")[0]}@${row.view === "desktop" ? "web" : "desktop"}`;
      return [...new Set([...kept.filter((mark) => mark !== rowId && mark !== computer), other])];
    }
    return kept.filter((mark) => mark !== rowId);
  };
  const state = async () => {
    const result = compute();
    await persistFirstSeen(result.firstSeen).catch((error) => deps.log(`saving first-seen times: ${messageOf4(error)}`));
    const current = data();
    const owner = await deps.peer.managedBy().catch(() => {
      return;
    });
    return {
      machines: current.machines.map((item) => {
        const read = reads.get(item.id);
        const online = read?.reachable === true;
        const viaRelay = routes.get(item.id) === "relay";
        const connecting = !online && read?.failure?.cause === RELAY_CONNECTING;
        const error = connecting ? RELAY_CONNECTING_TEXT(item.name) : read?.failure?.error;
        return {
          id: item.id,
          name: item.name,
          online,
          reach: connecting || online && viaRelay ? "relay" : online ? "direct" : "offline",
          ...error ? { error } : {},
          isParent: item.id === current.parentId,
          ...read?.values !== undefined ? { lastReadAt: read.at } : {},
          source: item.source,
          thisMachine: isThisMachine(item),
          copy: read?.copy ?? "unknown",
          ...read?.copyVersion === undefined ? {} : { copyVersion: read.copyVersion },
          ...read?.managedBy === undefined ? {} : { managedBy: read.managedBy },
          ...labels.get(item.id)?.label === undefined || isLocal(item) ? {} : { deviceLabel: labels.get(item.id).label },
          mainWindow: mainWindowOf(item.id),
          plainHttp: !isLocal(item) && !viaRelay && isPlainHttp(urlOf(item))
        };
      }),
      ...current.parentId === undefined ? {} : { parentId: current.parentId },
      ...owner && owner.id !== controlId() ? { managedBy: owner.name } : {},
      categories: CATEGORY_IDS.map((id) => ({ id, label: CATEGORY_LABELS[id], defaultOn: Object.values(CATALOG).find((entry) => entry.category === id).defaultOn })),
      follow: Object.fromEntries(Object.entries(current.follow).map(([id, entry]) => [id, { categories: entry.categories, keepDifferent: shownMarks(entry.keepDifferent, current.separateWindows) }])),
      rows: result.rows,
      counts: result.counts,
      lastSeenAt: current.lastSeenAt,
      history: [...current.history],
      notices: notices(),
      appConnections: connections.map((entry) => ({ key: entry.key, name: entry.name, added: current.machines.some((item) => item.appKey === entry.key) || twinOf(entry) !== undefined })),
      hiddenConnections: connections.filter((entry) => current.hiddenKeys.includes(entry.key) && !current.machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined).map((entry) => ({ key: entry.key, name: entry.name })),
      received: [...await deps.peer.received().catch(() => [])].reverse(),
      separateWindows: current.separateWindows
    };
  };
  const check = async (rowId, value, machineId) => {
    const target = await targetOf(machineId);
    if ("ok" in target)
      return { supported: true, unknown: target.error };
    return deps.availability.check(rowId, value, target);
  };
  const updateBlocked = async () => {
    const current = data();
    const parentId = current.parentId;
    const parentValues = parentId === undefined ? undefined : reads.get(parentId)?.values;
    for (const key of Object.keys(blocked))
      delete blocked[key];
    if (parentValues === undefined || parentId === undefined)
      return;
    const checks = [];
    const defs = displayDefs(current.separateWindows).filter((row) => row.entries.some((entry) => entry.requires !== undefined));
    for (const item of current.machines) {
      if (item.id === parentId)
        continue;
      const values = reads.get(item.id)?.values;
      if (values === undefined)
        continue;
      const needed = defs.flatMap((row) => {
        const parentValue = cellOf(row, parentValues, mainWindowOf(parentId)).value;
        if (parentValue === null)
          return [];
        const defaultOf = parentDefaults(parentValues, parentViewOf(row, mainWindowOf(parentId)));
        const differs = targetSlots(row, cellOf(row, values, mainWindowOf(item.id))).some((slot) => !sameAsParent(row, parentValue, slot.value, defaultOf));
        return differs ? [{ row, parentValue }] : [];
      });
      if (needed.length === 0)
        continue;
      checks.push((async () => {
        for (const { row, parentValue } of needed) {
          const verdict = await check(slotUnitOf(row), parentValue, item.id);
          if (verdict.blocked !== undefined)
            blocked[pairKey(item.id, row.id)] = verdict.blocked;
        }
      })());
    }
    await Promise.all(checks);
  };
  const hello = async (target) => {
    const answer = await bridgeTo(target, PEER_PATHS.hello, {});
    if (!answer.ok)
      return { kind: "problem", answer };
    const body = answer.body;
    if (answer.status !== 200 || !isRecord10(body) || typeof body.version !== "string" || typeof body.instance !== "string")
      return { kind: "outdated" };
    if (body.instance === controlId())
      selfIds.add(target.id);
    const owner = isRecord10(body.managedBy) && typeof body.managedBy.name === "string" && typeof body.managedBy.id === "string" ? { name: body.managedBy.name, id: body.managedBy.id } : undefined;
    return { kind: "hello", hello: { version: body.version, instance: body.instance, ...owner ? { managedBy: owner } : {}, ...body.manages === true ? { manages: true } : {} } };
  };
  const peerRead = async (id) => {
    const record = machine(id);
    if (isLocal(record)) {
      const local = await deps.peer.readLocal();
      return local.ok ? { rows: local.rows } : { reachable: true, copy: "ready", copyVersion: deps.version, failure: { ok: false, code: "failed", error: `${record.name}: ${local.text}` } };
    }
    const target = await targetOf(id);
    if ("ok" in target)
      return { reachable: false, copy: "unknown", failure: target };
    if (!runtimes.has(id)) {
      const identity = await identityOf(id, target.name, target.url);
      if (identity.ok)
        runtimes.set(id, identity.runtime ?? "web");
    }
    const greeted = await hello(target);
    if (greeted.kind === "problem") {
      const { answer } = greeted;
      if (answer.code === "unreachable" || answer.code === "unauthorized" || answer.code === "failed" || answer.code === "otherMachine")
        return { reachable: answer.code !== "unreachable", copy: "unknown", failure: answer };
      const copy = answer.code === "unavailable" ? "unknown" : "missing";
      return { reachable: true, copy, failure: { ok: false, code: "failed", error: answer.error }, ...answer.code === "disabled" ? { disabled: true } : {} };
    }
    if (greeted.kind === "outdated")
      return { reachable: true, copy: "outdated" };
    const { version, managedBy } = greeted.hello;
    if (version !== deps.version)
      return { reachable: true, copy: "outdated", copyVersion: version };
    if (managedBy?.id !== controlId())
      return { reachable: true, copy: "managedElsewhere", copyVersion: version, ...managedBy ? { managedBy: managedBy.name } : {} };
    const key = await claimKeyOf(id);
    if (key === undefined)
      return { reachable: true, copy: "managedElsewhere", copyVersion: version };
    const answer = await bridgeTo(target, PEER_PATHS.read, { key });
    if (!answer.ok)
      return { reachable: answer.code !== "unreachable", copy: "unknown", copyVersion: version, failure: { ok: false, code: answer.code === "unreachable" ? "unreachable" : "failed", error: answer.error } };
    const body = answer.body;
    if (isRecord10(body) && body.ok === true && isRecord10(body.rows)) {
      const rows = body.rows;
      return { rows: Object.fromEntries(ROW_DEFS.map((row) => [row.id, rows[row.id] ?? null])) };
    }
    if (isRecord10(body) && body.code === "notManaged")
      return { reachable: true, copy: "managedElsewhere", copyVersion: version };
    return { reachable: true, copy: "ready", copyVersion: version, failure: { ok: false, code: "failed", error: isRecord10(body) && typeof body.text === "string" ? `${target.name}: ${body.text}` : `Settings Sync on ${target.name} did not answer.` } };
  };
  const refreshLabel = async (id) => {
    const known = labels.get(id);
    if (isLocal(machine(id)) || known && deps.now() - known.at < LABEL_MS)
      return;
    const target = await targetOf(id);
    if ("ok" in target)
      return;
    const answer = await readDeviceLabel(doFetch, target, stopSignal.signal);
    if (answer.ok && machine(id))
      labels.set(id, { at: deps.now(), ...answer.label === undefined ? {} : { label: answer.label } });
  };
  const readOne = async (id) => {
    const seq = ++readSeq;
    await refreshLabel(id).catch((error) => deps.log(`reading the device label: ${messageOf4(error)}`));
    const result = await peerRead(id);
    const previous = reads.get(id);
    if (stopping || previous && previous.seq > seq || !machine(id))
      return;
    if ("rows" in result) {
      reads.set(id, { at: deps.now(), seq, reachable: true, values: result.rows, copy: "ready", copyVersion: deps.version });
      return;
    }
    const keep = result.copy === "unknown" && previous !== undefined && previous.copy !== "unknown" ? { copy: previous.copy, ...previous.copyVersion === undefined ? {} : { copyVersion: previous.copyVersion }, ...previous.managedBy === undefined ? {} : { managedBy: previous.managedBy } } : {};
    reads.set(id, { at: deps.now(), seq, ...result, ...keep });
  };
  const rowsOf = async (id) => {
    const result = await peerRead(id);
    if ("rows" in result)
      return { ok: true, rows: result.rows };
    const name = nameOf(id) ?? "That machine";
    const text = result.failure?.error ?? (result.copy === "missing" ? `Settings Sync is not installed on ${name}.` : result.copy === "outdated" ? `Settings Sync on ${name} needs an update.` : `${name} is managed from another machine.`);
    return { ok: false, kind: result.reachable ? "failed" : "offline", text };
  };
  const afterRead = async () => {
    await updateBlocked();
    const result = compute();
    lastHashes = { ...lastHashes, ...result.hashes };
    await persistFirstSeen(result.firstSeen);
    await syncCard();
  };
  const revoking = new Set;
  const revokePending = async (id) => {
    const record = machine(id);
    if (!record?.pendingRevoke || revoking.has(id) || reads.get(id)?.reachable !== true)
      return;
    revoking.add(id);
    try {
      const link = await linkTarget(record);
      if (link !== undefined && "ok" in link && link.code === "unreachable")
        return;
      if (link !== undefined) {
        const result = "ok" in link ? "notOurs" : await revokeOwnDevice(doFetch, link.target, link.deviceId, stopSignal.signal);
        if (result === "failed")
          return;
        if (result === "notOurs")
          timedNotices.set(`revoke-${id}`, { at: deps.now(), tone: "warning", text: `Settings Sync left its old device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
      }
      await deps.secrets.delete(secretNameOf(id)).catch((error) => deps.log(`deleting saved access: ${messageOf4(error)}`));
      await deps.store.update((draft) => {
        const entry = draft.machines.find((item) => item.id === id);
        if (entry)
          delete entry.pendingRevoke;
      });
    } finally {
      revoking.delete(id);
    }
  };
  const readAll = async (ids) => {
    const list = ids ?? data().machines.map((item) => item.id);
    await Promise.all(list.map(readOne));
    await afterRead();
    await Promise.all(list.map((id) => revokePending(id).catch((error) => deps.log(`removing the old device entry: ${messageOf4(error)}`))));
    const claims = list.filter((id) => machine(id)?.pendingClaim && reads.get(id)?.reachable === true);
    for (const id of claims) {
      await claimIfFree(id).catch((error) => deps.log(`claiming ${id}: ${messageOf4(error)}`));
      await deps.store.update((draft) => {
        const entry = draft.machines.find((item) => item.id === id);
        if (entry)
          delete entry.pendingClaim;
      });
    }
    if (claims.length > 0)
      await Promise.all(claims.map(readOne));
  };
  const history = (draft, text, fields) => {
    draft.history.push({ at: deps.now(), text, ...fields });
  };
  const answer = async () => ({ ok: true, state: await state() });
  const refusal = (code, text) => ({ ok: false, code, text });
  const targetCode = (failure, fallback) => failure.code === "otherMachine" ? "identityMismatch" : failure.code === "failed" ? fallback : failure.code;
  const unknownMachine = () => refusal("unknownMachine", "That machine is not in the list any more.");
  const sameUrl = (a, b) => {
    const hostPort = (value) => {
      const url = new URL(value);
      return `${url.hostname.toLowerCase()}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
    };
    if (!a || !b)
      return false;
    try {
      return hostPort(a) === hostPort(b);
    } catch {
      return a === b;
    }
  };
  const twinOf = (connection, serverId = connection.serverId) => data().machines.find((item) => item.appKey !== connection.key && (serverId !== undefined && item.serverId === serverId || sameUrl(item.url, connection.url)));
  const claim = async (id, target) => {
    const current = await claimKeyOf(id);
    const key = current ?? newKey();
    if (current === undefined)
      await deps.secrets.set(claimNameOf(id), { url: target.url, bearer: key });
    const sent = await bridgeTo(target, PEER_PATHS.claim, { controlId: controlId(), controlName: deps.controlName, key, currentKey: key }, "write");
    if (sent.ok && sent.status === 200 && isRecord10(sent.body) && sent.body.ok === true)
      return { ok: true };
    const owner = sent.ok && isRecord10(sent.body) && isRecord10(sent.body.managedBy) && typeof sent.body.managedBy.name === "string" ? sent.body.managedBy.name : undefined;
    const refused = sent.ok && sent.status === 200 && isRecord10(sent.body) && sent.body.ok === false && (sent.body.code === "managedElsewhere" || sent.body.code === "invalid");
    if (refused && current === undefined)
      await deps.secrets.delete(claimNameOf(id)).catch(() => {});
    return { ok: false, ambiguous: !refused, text: sent.ok ? `Settings Sync on ${target.name} did not accept this machine.` : sent.error, ...owner ? { managedBy: owner } : {} };
  };
  const managesOthers = async () => {
    for (const item of data().machines) {
      if (isThisMachine(item))
        continue;
      const copy = reads.get(item.id)?.copy;
      if (copy === "managedElsewhere" || copy === "missing")
        continue;
      if (await claimKeyOf(item.id) !== undefined)
        return true;
    }
    return false;
  };
  const claimIfFree = async (id) => {
    const target = await targetOf(id);
    if ("ok" in target)
      return;
    const greeted = await hello(target);
    if (greeted.kind !== "hello")
      return;
    if (greeted.hello.managedBy === undefined) {
      const owner = await deps.peer.managedBy().catch(() => {
        return;
      });
      if (greeted.hello.manages === true || owner?.id === greeted.hello.instance) {
        deps.log(`not claiming ${id}: it manages other machines`);
        return "manager";
      }
    }
    if (greeted.hello.version === deps.version && (greeted.hello.managedBy === undefined || greeted.hello.managedBy.id === controlId())) {
      const claimed = await claim(id, target);
      if (!claimed.ok)
        deps.log(`claiming ${id} did not work`);
    }
    return;
  };
  const removeRecord = async (record) => {
    await deps.store.update((draft) => {
      draft.machines = draft.machines.filter((item) => item.id !== record.id);
      if (draft.parentId === record.id)
        delete draft.parentId;
      delete draft.follow[record.id];
      for (const key of Object.keys(draft.firstSeen))
        if (key.startsWith(`${record.id}|`) || draft.parentId === undefined)
          delete draft.firstSeen[key];
      for (const key of Object.keys(draft.didNotStick))
        if (key.startsWith(`${record.id}|`))
          delete draft.didNotStick[key];
      if (record.source === "app" && record.appKey !== undefined && !draft.hiddenKeys.includes(record.appKey))
        draft.hiddenKeys.push(record.appKey);
      history(draft, `Removed ${record.name}.`, { kind: "machineRemoved", to: record.id });
    });
  };
  const release = async (record) => {
    const key = await claimKeyOf(record.id);
    if (key !== undefined && !isLocal(record)) {
      const target = await targetOf(record.id);
      if (!("ok" in target))
        await bridgeTo(target, PEER_PATHS.release, { key }, "write").catch(() => {
          return;
        });
    }
    await deps.secrets.delete(claimNameOf(record.id)).catch(() => {});
  };
  const linkTarget = async (record) => {
    const secret = await secretOf(secretNameOf(record.id), record.id);
    if (secret && "ok" in secret)
      return secret;
    if (!secret)
      return;
    const expected = secret.relay?.serverId ?? record.serverId;
    const target = await routeTo({ ...record, source: "link" }, { direct: secret.url, bearer: secret.bearer, ...secret.relay ? { relay: secret.relay } : {}, ...expected === undefined ? {} : { expected } });
    if ("ok" in target)
      return target;
    return { target, ...secret.deviceId === undefined ? {} : { deviceId: secret.deviceId } };
  };
  const revokeLink = async (record) => {
    const link = await linkTarget(record);
    if (link === undefined)
      return;
    const result = "ok" in link ? "failed" : await revokeOwnDevice(doFetch, link.target, link.deviceId, stopSignal.signal);
    if (result === "notOurs")
      timedNotices.set(`revoke-${record.id}`, { at: deps.now(), tone: "warning", text: `Settings Sync left its old device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
    else if (result === "failed")
      timedNotices.set(`revoke-${record.id}`, { at: deps.now(), tone: "warning", text: `Settings Sync could not remove its device entry on ${record.name}. Remove "Settings Sync" under Settings → Remote Instances on that machine.` });
    await deps.secrets.delete(secretNameOf(record.id)).catch((error) => deps.log(`deleting saved access: ${messageOf4(error)}`));
  };
  const forget = (id) => {
    reads.delete(id);
    runtimes.delete(id);
    routes.delete(id);
    directTried.delete(id);
    labels.delete(id);
    selfIds.delete(id);
    mismatched.delete(id);
    for (const [key, cancels] of readBacks)
      if (key.startsWith(`${id}|`)) {
        for (const cancel of cancels)
          cancel();
        readBacks.delete(key);
      }
    delete lastHashes[id];
    deps.availability.forget(id);
    tabs?.forget(id);
  };
  const add = (input) => exclusive(async () => {
    let parsed;
    try {
      parsed = parsePairingLink(input.link);
    } catch (error) {
      return refusal("badLink", error instanceof Error ? error.message : "This is not a usable OpenChamber device link.");
    }
    const known = data().machines;
    const duplicate = (url, serverId) => known.find((item) => serverId !== undefined && item.serverId === serverId || url !== undefined && sameUrl(item.url, url));
    const early = parsed.candidates.filter((candidate) => candidate.kind === "direct").map((candidate) => duplicate(candidate.url, undefined)).find(Boolean) ?? duplicate(undefined, parsed.serverId);
    if (early)
      return refusal("alreadyAdded", `This machine is already in the list as ${early.name}.`);
    let redeemed;
    try {
      redeemed = await redeem(input.link, { signal: stopSignal.signal, fetch: doFetch, timeoutMs: 6000, relayUrlFor: relays.urlFor, warm: relays.warm });
    } catch (error) {
      if (error instanceof TransportError) {
        if (error.code === "BadLink")
          return refusal("badLink", error.message);
        if (error.code === "Unreachable" || error.code === "Stopped")
          return refusal("unreachable", "The machine did not answer. Check that it is on and reachable from here, then create a new device link and try again.");
        return refusal("unauthorized", "The machine refused the link. It may be used or expired. Create a new device link and try again.");
      }
      throw error;
    }
    const direct = redeemed.direct ?? (relays.isRelayUrl(redeemed.url) ? undefined : redeemed.url);
    const fallback = (() => {
      try {
        return direct ? new URL(direct).hostname : "Machine";
      } catch {
        return "Machine";
      }
    })();
    const name = input.name ?? machineText(fallback.slice(0, 60), false) ?? "Machine";
    const identity = await readIdentity(doFetch, { name, url: redeemed.url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok)
      return refusal("unreachable", "The machine accepted the link but did not say which machine it is. Check that it is reachable from here, then try again with a new device link.");
    if (parsed.serverId !== undefined && identity.serverId !== parsed.serverId)
      return refusal("badLink", "The address in this link answers as a different machine than the link names. Create a new device link on the machine you want to add.");
    const serverId = identity.serverId ?? parsed.serverId;
    const probe = await bridgeTo({ id: "", name, url: redeemed.url, bearer: redeemed.bearer }, PEER_PATHS.hello, {});
    if (!probe.ok && probe.code === "unauthorized")
      return refusal("unauthorized", "The machine accepted the link but then refused it. Create a new device link and try again.");
    if (!probe.ok && probe.code === "unreachable")
      return refusal("unreachable", "The machine accepted the link but then did not answer. Check that it is reachable from here, then try again with a new device link.");
    const late = duplicate(direct, serverId);
    if (late)
      return refusal("alreadyAdded", `This machine is already in the list as ${late.name}.`);
    const id = deps.newId();
    await deps.secrets.set(secretNameOf(id), { url: direct ?? "", bearer: redeemed.bearer, deviceId: redeemed.deviceId, ...redeemed.relay ? { relay: redeemed.relay } : {} });
    try {
      await deps.store.update((draft) => {
        draft.machines.push({ id, name, url: direct ?? "", ...serverId ? { serverId } : {}, addedAt: deps.now(), source: "link" });
        draft.follow[id] = { categories: defaultCategories(), keepDifferent: [] };
        history(draft, `Added ${name}.`, { kind: "machineAdded", to: id });
      });
    } catch (error) {
      await deps.secrets.delete(secretNameOf(id)).catch(() => {});
      throw error;
    }
    await claimIfFree(id);
    await readAll([id]);
    return answer();
  });
  const serverIdOf = async (connection) => {
    const known = serverIds.get(connection.url);
    if (known && deps.now() - known.at < SERVER_ID_MS)
      return known.serverId;
    const identity = await readIdentity(doFetch, { name: connection.name, url: connection.url }, stopSignal.signal, deps.timeouts?.health);
    if (!identity.ok)
      return;
    serverIds.set(connection.url, { at: deps.now(), ...identity.serverId ? { serverId: identity.serverId } : {} });
    return identity.serverId;
  };
  const upgrade = async (record, connection) => {
    await deps.store.update((draft) => {
      const entry = draft.machines.find((item) => item.id === record.id);
      if (!entry)
        return;
      entry.source = "app";
      entry.appKey = connection.key;
      entry.name = connection.name;
      entry.url = connection.url;
      entry.pendingRevoke = true;
      if (connection.serverId !== undefined)
        entry.serverId ??= connection.serverId;
      history(draft, `${record.name} now uses its connection from Settings → Remote Instances.`, { kind: "machineRenamed", to: record.id });
    });
    mismatched.delete(record.id);
    labels.delete(record.id);
    deps.availability.forget(record.id);
  };
  const addApp = (key) => exclusive(async () => {
    if (!data().machines.some((item) => item.appKey === key))
      await syncConnections();
    if (data().hiddenKeys.includes(key) && connections.some((entry) => entry.key === key))
      return showInner(key);
    const existing = data().machines.find((item) => item.appKey === key);
    if (existing) {
      if (!reads.has(existing.id))
        await readAll([existing.id]);
      return answer();
    }
    const connection = connections.find((entry) => entry.key === key);
    const known = connection === undefined ? undefined : twinOf(connection);
    if (!known)
      return refusal("unknownConnection", "That machine is not in Settings → Remote Instances any more.");
    return refusal("alreadyAdded", `This machine is already in the list as ${known.name}.`);
  });
  const showInner = async (key) => {
    if (!connections.some((entry) => entry.key === key))
      return refusal("unknownConnection", "That machine is not in Settings → Remote Instances any more.");
    await deps.store.update((draft) => {
      draft.hiddenKeys = draft.hiddenKeys.filter((entry) => entry !== key);
    });
    await syncConnections();
    const added = data().machines.find((item) => item.appKey === key);
    if (added)
      await readAll([added.id]);
    return answer();
  };
  const show = (key) => exclusive(() => showInner(key));
  const syncConnections = async () => {
    if (!data().controlId) {
      await deps.store.update((draft) => {
        draft.controlId ??= deps.newId();
      });
    }
    connections = await readConnections();
    const changed = data().machines.some((item) => {
      const connection = item.source === "app" ? connections.find((entry) => entry.key === item.appKey) : undefined;
      return connection !== undefined && (connection.name !== item.name || connection.url !== item.url);
    });
    if (changed) {
      await deps.store.update((draft) => {
        for (const item of draft.machines) {
          const connection = item.source === "app" ? connections.find((entry) => entry.key === item.appKey) : undefined;
          if (!connection)
            continue;
          item.name = connection.name;
          item.url = connection.url;
        }
      });
    }
    for (const connection of connections) {
      if (data().machines.some((item) => item.appKey === connection.key))
        continue;
      const known = twinOf(connection);
      if (known?.source === "link")
        await upgrade(known, connection);
    }
    const links = data().machines.filter((item) => item.source === "link" && item.serverId !== undefined);
    if (links.length > 0) {
      for (const connection of connections.filter((entry) => !data().machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined)) {
        const serverId = await serverIdOf(connection);
        if (serverId === undefined || connection.serverId !== undefined && connection.serverId !== serverId)
          continue;
        const record = links.find((item) => item.serverId === serverId && machine(item.id)?.source === "link");
        if (record)
          await upgrade(record, connection);
      }
    }
    const fresh = connections.filter((entry) => !data().hiddenKeys.includes(entry.key) && !data().machines.some((item) => item.appKey === entry.key) && twinOf(entry) === undefined);
    if (fresh.length > 0) {
      const added = [];
      await deps.store.update((draft) => {
        for (const connection of fresh) {
          if (draft.machines.some((item) => item.appKey === connection.key))
            continue;
          const id = deps.newId();
          added.push(id);
          draft.machines.push({
            id,
            name: connection.name,
            url: connection.url,
            ...connection.serverId ? { serverId: connection.serverId } : {},
            addedAt: deps.now(),
            source: "app",
            appKey: connection.key,
            ...connection.key === LOCAL_KEY ? {} : { pendingClaim: true }
          });
          draft.follow[id] = { categories: defaultCategories(), keepDifferent: [] };
          if (connection.key === LOCAL_KEY)
            draft.localOffered = true;
          history(draft, `Added ${connection.name}.`, { kind: "machineAdded", to: id });
        }
      });
      for (const id of added)
        deps.log(`added ${id} from Remote Instances`);
    }
  };
  const remove = (id) => exclusive(async () => {
    const record = machine(id);
    if (!record)
      return unknownMachine();
    if (isThisMachine(record))
      return refusal("thisMachine", THIS_MACHINE_TEXT);
    await release(record);
    if (record.source === "link" || record.pendingRevoke)
      await revokeLink(record);
    await removeRecord(record);
    forget(id);
    await afterRead();
    return answer();
  });
  const rename = (id, name) => exclusive(async () => {
    const record = machine(id);
    if (!record)
      return unknownMachine();
    if (record.source === "app")
      return refusal("notRenamable", FROM_REMOTE_INSTANCES);
    if (record.name === name)
      return answer();
    await deps.store.update((draft) => {
      draft.machines.find((item) => item.id === id).name = name;
      history(draft, `Renamed ${record.name} to ${name}.`, { kind: "machineRenamed", to: id });
    });
    deps.availability.forget(id);
    return answer();
  });
  const installNow = (id) => exclusive(async () => {
    const record = machine(id);
    if (!record)
      return unknownMachine();
    if (isThisMachine(record))
      return refusal("thisMachine", "Settings Sync already runs on this machine.");
    const target = await targetOf(id);
    if ("ok" in target)
      return refusal(targetCode(target, "installFailed"), target.error);
    const waitForCopy = async () => {
      const deadline = deps.now() + INSTALL_WAIT_MS;
      while (deps.now() < deadline && !stopping) {
        const greeted = await hello(target);
        if (greeted.kind === "hello")
          return greeted.hello.version;
        await wait(1000);
      }
      return;
    };
    const updating = reads.get(id)?.copy === "outdated" || reads.get(id)?.copyVersion !== undefined;
    const options = { zip: deps.packageZip, enable: reads.get(id)?.disabled === true, signal: stopSignal.signal, log: deps.log };
    const first = await installPackage(doFetch, target, { ...options, ...deps.gitUrl ? { gitUrl: deps.gitUrl } : {} });
    if (!first.ok)
      return refusal(first.code, first.error);
    let note = first.source === "zip" && deps.gitUrl ? `Installed from this machine's copy; ${record.name} could not reach GitHub.` : undefined;
    let version = await waitForCopy();
    if (first.source === "git" && version !== undefined && version !== deps.version) {
      deps.log(`GitHub has Settings Sync ${version.slice(0, 20)}, this machine ${deps.version}; using this machine's copy`);
      const again = await installPackage(doFetch, target, options);
      if (!again.ok)
        return refusal(again.code, again.error);
      note = `Installed from this machine's copy, because GitHub has a different version (${version.slice(0, 20)}) than this machine (${deps.version}).`;
      version = await waitForCopy();
    }
    if (version !== deps.version) {
      await readAll([id]);
      return refusal("installFailed", `Settings Sync was copied to ${record.name} but has not started there yet. Check again in a minute.`);
    }
    if (await claimIfFree(id) === "manager") {
      const kept = `${updating ? "Updated" : "Installed"} Settings Sync on ${record.name}. ${record.name} manages other machines, so it stays the main machine for them.`;
      note = note === undefined ? kept : `${kept} ${note}`;
    }
    await deps.store.update((draft) => {
      history(draft, `Installed Settings Sync on ${record.name}.`, { to: id });
    });
    await readAll([id]);
    if (note === undefined)
      return answer();
    timedNotices.set(`install-${id}`, { at: deps.now(), tone: "info", text: note });
    return { ok: true, state: await state(), text: note };
  });
  const install = async (id) => {
    const running = installNow(id);
    const result = await within(running, answerMs);
    if (result.done)
      return result.value;
    const name = nameOf(id) ?? "that machine";
    const text = `Still installing Settings Sync on ${name}. Check again in a moment.`;
    timedNotices.set(`install-${id}`, { at: deps.now(), tone: "info", text });
    running.then((late) => {
      if (late.ok)
        timedNotices.delete(`install-${id}`);
      else
        timedNotices.set(`install-${id}`, { at: deps.now(), tone: "warning", text: late.text });
    }, (error) => deps.log(`installing in the background: ${messageOf4(error)}`));
    return { ok: true, state: await state(), text };
  };
  const takeOver = (id) => exclusive(async () => {
    const record = machine(id);
    if (!record)
      return unknownMachine();
    if (isThisMachine(record))
      return answer();
    const target = await targetOf(id);
    if ("ok" in target)
      return refusal(targetCode(target, "claimRefused"), target.error);
    const greeted = await hello(target);
    if (greeted.kind === "hello" && greeted.hello.manages === true && greeted.hello.managedBy?.id !== controlId()) {
      return refusal("managesOthers", `${record.name} manages other machines. Open Settings Sync on ${record.name} and take the machines it manages out of its list first (Stop syncing or Remove), or keep ${record.name} as the main machine.`);
    }
    const claimed = await claim(id, target);
    if (!claimed.ok) {
      if (claimed.managedBy !== undefined)
        return refusal("managedElsewhere", `${record.name} is managed from ${claimed.managedBy}. On ${record.name}, open Settings Sync and choose Manage from here instead, then try again.`);
      return refusal(claimed.ambiguous ? "unreachable" : "claimRefused", claimed.text);
    }
    await deps.store.update((draft) => {
      history(draft, `${record.name} is managed from here now.`, { to: id });
    });
    await readAll([id]);
    return answer();
  });
  const manageHere = () => exclusive(async () => {
    await deps.peer.reset();
    return answer();
  });
  const setParent = (id) => exclusive(async () => {
    const record = machine(id);
    if (!record)
      return unknownMachine();
    if (data().parentId === id)
      return answer();
    await deps.store.update((draft) => {
      draft.parentId = id;
      history(draft, `${record.name} is now the parent.`, { kind: "parent", to: id });
    });
    await afterRead();
    return answer();
  });
  const follow = (input) => exclusive(async () => {
    const record = machine(input.machineId);
    if (!record)
      return unknownMachine();
    if (data().follow[input.machineId]?.categories[input.category] === input.on)
      return answer();
    await deps.store.update((draft) => {
      (draft.follow[input.machineId] ??= { categories: defaultCategories(), keepDifferent: [] }).categories[input.category] = input.on;
      history(draft, `${record.name} ${input.on ? "follows" : "no longer follows"} ${CATEGORY_LABELS[input.category]}.`, { kind: "follow", to: input.machineId, category: input.category, on: input.on });
    });
    await syncCard();
    return answer();
  });
  const keepDifferent = (input) => exclusive(async () => {
    const record = machine(input.machineId);
    if (!record)
      return unknownMachine();
    const kept = data().follow[input.machineId]?.keepDifferent ?? [];
    if (isKept(ROW_BY_ID.get(input.rowId), kept) === input.on)
      return answer();
    const label = rowLabel(ROW_BY_ID.get(input.rowId));
    await deps.store.update((draft) => {
      const entry = draft.follow[input.machineId] ??= { categories: defaultCategories(), keepDifferent: [] };
      entry.keepDifferent = nextMarks(entry.keepDifferent, input.rowId, input.on);
      history(draft, input.on ? `${record.name} keeps ${label} different.` : `${record.name} follows ${label} again.`, { kind: "keepDifferent", to: input.machineId, rowId: input.rowId, on: input.on });
    });
    return answer();
  });
  const writeTo = async (id, items) => {
    const results = {};
    const name = nameOf(id) ?? "That machine";
    const fill = (rows, result) => {
      for (const row of rows)
        results[row.rowId] = result;
    };
    const mapAnswer = (rows, answer) => {
      const body = answer;
      if (!isRecord10(body) || body.ok !== true || !Array.isArray(body.results)) {
        const text = isRecord10(body) && body.code === "notManaged" ? `${name} is managed from another machine now.` : isRecord10(body) && typeof body.text === "string" ? `${name}: ${body.text}` : `${name} did not take the change.`;
        fill(rows, { result: "failed", text });
        return;
      }
      for (const row of rows) {
        const entry = body.results.find((item) => isRecord10(item) && item.rowId === row.rowId);
        const got = entry?.result;
        const said = typeof entry?.text === "string" && entry.text.length > 0 && entry.text.length <= 300 ? `${name}: ${entry.text}` : undefined;
        results[row.rowId] = got === "applied" ? { result: "written" } : got === "stale" ? { result: "stale" } : { result: "failed", text: said ?? `The value cannot be used on ${name}.` };
      }
    };
    if (isLocal(machine(id))) {
      mapAnswer(items, await deps.peer.writeLocal(items, localHostAccess()));
      return results;
    }
    const target = await targetOf(id);
    if ("ok" in target) {
      fill(items, { result: target.code === "unreachable" || target.code === "otherMachine" ? "offline" : "failed", text: target.error });
      return results;
    }
    const key = await claimKeyOf(id);
    if (key === undefined) {
      fill(items, { result: "failed", text: `${name} is managed from another machine.` });
      return results;
    }
    const serverId = machine(id)?.serverId;
    const hostAccess = items.some((item) => isMachineUnit(item.rowId)) ? { bearer: target.bearer, ...serverId === undefined ? {} : { serverId } } : {};
    const chunks = [];
    for (const item of items) {
      const last = chunks.at(-1);
      if (last && fitsBridge(PEER_PATHS.write, { key, ...hostAccess, items: [...last, item] }))
        last.push(item);
      else if (fitsBridge(PEER_PATHS.write, { key, ...hostAccess, items: [item] }))
        chunks.push([item]);
      else
        results[item.rowId] = { result: "failed", text: "This setting is too large to send to another machine." };
    }
    for (const [position, chunk] of chunks.entries()) {
      const sent = await bridgeTo(target, PEER_PATHS.write, { key, ...hostAccess, items: chunk }, "write");
      if (!sent.ok && sent.code === "unreachable") {
        fill(chunk, { result: "uncertain", text: sent.error });
        fill(chunks.slice(position + 1).flat(), { result: "offline", text: sent.error });
        return results;
      }
      if (!sent.ok) {
        fill(chunk, { result: "failed", text: sent.error });
        continue;
      }
      mapAnswer(chunk, sent.status === 200 ? sent.body : undefined);
    }
    return results;
  };
  const writeWatched = async (id, items, pending) => {
    const record = machine(id);
    const watched = items.some((item) => !isMachineUnit(item.rowId));
    let events;
    if (!watched)
      events = undefined;
    else if (isLocal(record)) {
      const local = connections.find((entry) => entry.key === LOCAL_KEY);
      if (local)
        events = { url: local.url, bearer: local.token };
    } else {
      const target = await targetOf(id);
      if (!("ok" in target))
        events = target;
    }
    const timing = deps.signalMs ?? { ready: READY_MS, changed: CHANGED_MS };
    const watch = watched && events ? await watchSettings(doFetch, events, { readyMs: timing.ready, signal: stopSignal.signal }) : undefined;
    let results;
    try {
      results = await writeTo(id, items);
    } catch (error) {
      watch?.close();
      throw error;
    }
    const rowIds = Object.entries(results).filter(([, result]) => result.result === "written").map(([rowId]) => rowId);
    if (rowIds.some(isMachineUnit))
      pending.push(Promise.resolve({ to: id, machine: true, signal: "reload" }));
    if (!rowIds.some((rowId) => !isMachineUnit(rowId))) {
      watch?.close();
      return results;
    }
    const waited = watch ? watch.changed(timing.changed) : Promise.resolve("unknown");
    pending.push(waited.catch(() => "unknown").finally(() => watch?.close()).then((signal) => ({ to: id, machine: false, signal })));
    return results;
  };
  const recordApplied = (draft, item) => {
    delete draft.didNotStick[pairKey(item.to, item.rowId)];
    const setting = rowLabel(ROW_BY_ID.get(item.rowId));
    const text = item.mode === "reset" ? `Reset ${setting} to OpenChamber's default on ${nameOf(item.to)}.` : item.mode === "force" ? `Copied ${setting} from ${nameOf(item.from)} to ${nameOf(item.to)} anyway (${(item.reason ?? "it may not be usable there").replace(/[.\s]+$/, "")}).` : `Copied ${setting} from ${nameOf(item.from)} to ${nameOf(item.to)}.`;
    history(draft, text, { kind: "applied", rowId: item.rowId, from: item.from, to: item.to });
  };
  const readBack = async (item, uncertain, final, cancelled) => {
    const read = await rowsOf(item.to);
    if (!read.ok || stopping || cancelled() || !machine(item.to))
      return false;
    const row = ROW_BY_ID.get(item.rowId);
    const observed = read.rows[item.rowId] ?? null;
    const key = pairKey(item.to, item.rowId);
    const stuck = sameValue(row, item.expected, observed);
    if (uncertain) {
      if (!stuck)
        return false;
      await exclusive(() => deps.store.update((draft) => recordApplied(draft, item)));
      await readAll([item.to]);
      return true;
    }
    const marked = data().didNotStick[key];
    if (stuck && !marked)
      return false;
    if (!stuck && marked?.hash === hashOf(observed))
      return false;
    await exclusive(() => deps.store.update((draft) => {
      if (stuck) {
        delete draft.didNotStick[key];
        return;
      }
      draft.didNotStick[key] = { at: deps.now(), hash: hashOf(observed) };
      if (!marked)
        history(draft, `${rowLabel(row)} did not stick on ${nameOf(item.to)}.`, { kind: "didNotStick", to: item.to, rowId: item.rowId });
    }));
    if (final || !stuck)
      await readAll([item.to]);
    return false;
  };
  const scheduleReadBacks = (item, uncertain) => {
    const key = pairKey(item.to, item.rowId);
    for (const cancel of readBacks.get(key) ?? [])
      cancel();
    const cancels = [];
    readBacks.set(key, cancels);
    let settled = false;
    READ_BACK_MS.forEach((ms, index) => {
      const final = index === READ_BACK_MS.length - 1;
      let cancelled = false;
      const clear = deps.setTimer(() => {
        timers.delete(cancel);
        if (cancelled || stopping || settled)
          return;
        if (final && readBacks.get(key) === cancels)
          readBacks.delete(key);
        readBack(item, uncertain, final, () => cancelled).then((done) => {
          if (done)
            settled = true;
        }).catch((error) => deps.log(`read-back: ${messageOf4(error)}`));
      }, ms);
      const cancel = () => {
        cancelled = true;
        clear();
        timers.delete(cancel);
      };
      timers.add(cancel);
      cancels.push(cancel);
    });
  };
  const apply = (items) => exclusive(async () => {
    const involved = [...new Set(items.flatMap((item) => [item.from, item.to]))].filter((id) => machine(id) && !isLocal(machine(id)));
    await Promise.all(involved.map((id) => targetOf(id)));
    const pending = [];
    const { results, written, uncertain } = await applyItems(items, {
      parentId: data().parentId,
      nameOf,
      read: rowsOf,
      write: (id, rows) => writeWatched(id, rows, pending),
      check,
      mainWindow: mainWindowOf
    });
    for (const { to, machine: machineRows, signal } of await Promise.all(pending)) {
      for (const result of results)
        if (result.to === to && result.result === "applied" && isMachineUnit(result.rowId) === machineRows)
          result.signal = signal;
    }
    if (written.length > 0) {
      await deps.store.update((draft) => {
        for (const item of written)
          recordApplied(draft, item);
      });
    }
    for (const item of written)
      scheduleReadBacks(item, false);
    for (const item of uncertain)
      scheduleReadBacks(item, true);
    const touched = [...new Set(items.flatMap((item) => [item.from, item.to]))].filter((id) => machine(id));
    await readAll(touched);
    return { ok: true, results, state: await state() };
  });
  const setSeparate = (on) => exclusive(async () => {
    if (data().separateWindows === on)
      return answer();
    await deps.store.update((draft) => {
      draft.separateWindows = on;
    });
    return answer();
  });
  const seen = () => exclusive(async () => {
    await deps.store.update((draft) => {
      draft.lastSeenAt = deps.now();
    });
    return answer();
  });
  const poll = () => {
    polling ??= exclusive(syncConnections).catch((error) => deps.log(`reading Remote Instances: ${messageOf4(error)}`)).then(() => readAll()).catch((error) => deps.log(`reading machines: ${messageOf4(error)}`)).finally(() => {
      polling = undefined;
    });
    return polling;
  };
  const within = (work, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ done: false }), ms);
    timer.unref?.();
    work.then((value) => {
      clearTimeout(timer);
      resolve({ done: true, value });
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  const refresh = async () => {
    await within(poll(), answerMs);
    return answer();
  };
  const tabMachines = () => data().machines.map((item) => {
    const local = isLocal(item);
    const read = reads.get(item.id);
    const ready = local || read?.reachable === true && read.copy === "ready";
    let unavailable;
    if (!ready) {
      if (!read)
        unavailable = `${item.name} has not been read yet.`;
      else if (!read.reachable)
        unavailable = read.failure?.error ?? `Cannot reach ${item.name}.`;
      else if (read.copy === "missing")
        unavailable = `Settings Sync is not installed on ${item.name}.`;
      else if (read.copy === "outdated")
        unavailable = `Settings Sync on ${item.name} needs an update to show this.`;
      else if (read.copy === "managedElsewhere")
        unavailable = `${item.name} is managed from ${read.managedBy ?? "another machine"}.`;
      else
        unavailable = read.failure?.error ?? `${item.name} cannot be read right now.`;
    }
    return { id: item.id, name: item.name, local, ready, ...unavailable === undefined ? {} : { unavailable } };
  });
  const localHostAccess = () => {
    const local = connections.find((entry) => entry.key === LOCAL_KEY);
    if (!local)
      return;
    const port = Number(new URL(local.url).port);
    return Number.isInteger(port) && port > 0 ? { bearer: local.token, port, own: true } : undefined;
  };
  const tabs = deps.inventory ? createTabs({
    machines: tabMachines,
    parentId: () => data().parentId,
    inventory: deps.inventory,
    localAccess: localHostAccess,
    remote: async (id, path, payload, timeoutMs) => {
      const target = await targetOf(id);
      if ("ok" in target)
        return { ok: false, text: target.error };
      const key = await claimKeyOf(id);
      if (key === undefined)
        return { ok: false, text: `${target.name} is managed from another machine.` };
      const serverId = machine(id)?.serverId;
      const answer = await callBridge(doFetch, target, peerRequest(path, { ...payload, key, bearer: target.bearer, ...serverId === undefined ? {} : { serverId } }), stopSignal.signal, timeoutMs);
      return answer.ok ? { ok: true, body: answer.body } : { ok: false, text: answer.error };
    },
    target: targetOf,
    fetch: doFetch,
    now: deps.now,
    log: deps.log
  }) : undefined;
  const noTabs = { ok: false, code: "unavailable", text: "This part of Settings Sync is not available here." };
  relays.onReady((url) => {
    downUntil.delete(url);
    if (!stopping)
      poll();
  });
  const schedule = () => {
    if (stopping)
      return;
    pollCancel = deps.setTimer(() => {
      poll().finally(schedule);
    }, POLL_MS);
  };
  return {
    async start() {
      await syncCard();
      await poll();
      schedule();
    },
    async stop() {
      stopping = true;
      pollCancel?.();
      for (const cancel of timers)
        cancel();
      timers.clear();
      stopSignal.abort();
      relays.close();
      await Promise.race([Promise.all([queue, polling]), new Promise((resolve) => setTimeout(resolve, 5000))]);
    },
    controlId,
    managesOthers,
    state,
    add,
    addApp,
    show,
    remove,
    rename,
    install,
    takeOver,
    manageHere,
    setParent,
    follow,
    keepDifferent,
    apply,
    seen,
    refresh,
    setSeparate,
    tabs: {
      extensions: () => tabs ? tabs.extensions() : Promise.resolve(noTabs),
      accounts: () => tabs ? tabs.accounts() : Promise.resolve(noTabs),
      harness: () => tabs ? tabs.harness() : Promise.resolve(noTabs),
      diff: (machineId, file) => tabs ? tabs.diff(machineId, file) : Promise.resolve(noTabs),
      copy: (extensionId, from, to) => tabs ? tabs.copy(extensionId, from, to) : Promise.resolve(noTabs),
      update: (extensionId, to) => tabs ? tabs.update(extensionId, to) : Promise.resolve(noTabs)
    }
  };
};

// src/service/package-zip.ts
import { promises as fs7 } from "node:fs";
import path7 from "node:path";
var PACKAGE_FILES = ["package.json", "icon.svg", "LICENSE", "README.md", "panel/index.html", "panel/main.js", "service/main.js"];
var REQUIRED = ["package.json", "service/main.js", "panel/index.html", "panel/main.js"];
var CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0;bit < 8; bit += 1)
    value = value & 1 ? 3988292384 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});
var crc32 = (data) => {
  let crc = 4294967295;
  for (const byte of data)
    crc = CRC_TABLE[(crc ^ byte) & 255] ^ crc >>> 8;
  return (crc ^ 4294967295) >>> 0;
};
var storedZip = (files) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(67324752, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(2048, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(33639248, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(2048, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(101010256, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
};
var plainEntry = async (file, kind) => {
  let stat;
  try {
    stat = await fs7.lstat(file);
  } catch (error) {
    if (error.code === "ENOENT")
      return false;
    throw error;
  }
  if (stat.isSymbolicLink() || (kind === "file" ? !stat.isFile() : !stat.isDirectory()))
    throw new Error(`${path7.basename(file)} in the installed package is not a plain ${kind}`);
  return true;
};
var packageZip = async (root) => {
  const files = [];
  for (const name of PACKAGE_FILES) {
    const parts = name.split("/");
    let present = true;
    for (let depth = 1;depth < parts.length && present; depth += 1)
      present = await plainEntry(path7.join(root, ...parts.slice(0, depth)), "folder");
    const file = path7.join(root, ...parts);
    if (present)
      present = await plainEntry(file, "file");
    if (!present) {
      if (REQUIRED.includes(name))
        throw new Error(`the installed package has no ${name}`);
      continue;
    }
    files.push({ name, data: await fs7.readFile(file) });
  }
  return storedZip(files);
};

// src/service/inventory.ts
import { createHash as createHash6 } from "node:crypto";
import { promises as fs8 } from "node:fs";
import os2 from "node:os";
import path8 from "node:path";

// node_modules/smol-toml/dist/error.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i = line - 1;i <= line + 1; i++) {
    let l = lines[i - 1];
    if (!l)
      continue;
    codeblock += i.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += `
`;
    if (i === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += `^
`;
    }
  }
  return codeblock;
}

class TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  static x(message, ctx, ptr) {
    throw new TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
}

// node_modules/smol-toml/dist/primitive.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (;ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0;j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = hex >= 48 && hex <= 57 ? hex - 48 : hex >= 65 && hex <= 70 ? hex - 65 + 10 : hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1;
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "\t";
        else if (c === 110)
          parsed += `
`;
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// node_modules/smol-toml/dist/date.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;

class TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match = date.match(DATE_TIME_RE);
        if (match) {
          if (!match[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match[2] && +match[2] > 23) {
            date = "";
          } else {
            offset = match[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso = super.toISOString();
    if (this.isDate())
      return iso.slice(0, 10);
    if (this.isTime())
      return iso.slice(11, 23);
    if (this.#offset === null)
      return iso.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 60000);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
}

// node_modules/smol-toml/dist/extract.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function isDigit(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || delim && (char === delim || char === 44) || char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
      state = 6;
    } else if (!isDigit(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str = str.replaceAll("_", "");
  return state > 1 ? parseFloat(str) : parseInteger(ctx, str, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str = str.replaceAll("_", "");
  return parseInteger(ctx, str, base, startPtr);
}
function parseInteger(ctx, str, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str, type, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str, type, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str += temporalSuffix;
    switch (type) {
      case 1:
        return Temporal.ZonedDateTime.from(str);
      case 2:
        return Temporal.PlainDateTime.from(str);
      case 3:
        return Temporal.PlainDate.from(str);
      case 4:
        return Temporal.PlainTime.from(str);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// node_modules/smol-toml/dist/util.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function skipComment(ctx) {
  for (;ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// node_modules/smol-toml/dist/struct.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = Object.create(null);
  let seen = new Set;
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i = 0;i < key.length; i++) {
      if (i)
        t = hasOwn ? t[k] : t[k] = Object.create(null);
      k = key[i];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(ctx, 125);
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(ctx, 93));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// node_modules/smol-toml/dist/parse.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
function peekTable(ctx, key, table, meta, type) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i = 0;i < key.length; i++) {
    if (i) {
      t = hasOwn ? t[k] : t[k] = Object.create(null);
      m = (state = m[k]).c;
      if (type === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i < key.length - 1 && type === 2 ? 3 : type,
        d: false,
        i: 0,
        c: Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type && !(type === 1 && state.t === 3)) {
    return null;
  }
  if (type === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type === 1) {
    t = hasOwn ? t[k] : t[k] = Object.create(null);
  } else if (type === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1000,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = Object.create(null);
  let meta = Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(ctx, 93);
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(ctx, k, res, meta, isTableArray ? 2 : 1);
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(ctx, k, tbl, m, 0);
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, undefined);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// node_modules/smol-toml/dist/stringify.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
var HAS_WELLFORMED = !!"".isWellFormed;

// node_modules/smol-toml/dist/index.js
/*!
 * Copyright (c) Squirrel Chat et al., All rights reserved.
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * 1. Redistributions of source code must retain the above copyright notice, this
 *    list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holder nor the names of its contributors
 *    may be used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

// src/shared/tabs.ts
var MAX_INSTRUCTION_BYTES = 200 * 1024;

// src/service/scrub.ts
var HIDDEN = "(hidden)";
var PREFIXES = /(^|[^A-Za-z0-9])(sk-[A-Za-z0-9_-]{6,}|sk_[A-Za-z0-9_]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,}|glpat-[A-Za-z0-9_-]{6,}|xox[abposr]-[A-Za-z0-9-]{6,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,})/;
var BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/i;
var PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY/;
var ASSIGNED = /\b(api[_-]?key|apikey|access[_-]?key|secret|token|password|passwd|pwd|authorization|auth[_-]?token|client[_-]?secret|private[_-]?key)\b["']?\s*[:=]\s*["']?[^\s"',;]{4,}/i;
var URL_PART = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
var LONG_TOKEN = /[A-Za-z0-9_+=.-]{24,}/g;
var ABSOLUTE = /^(?:[a-zA-Z]:[\\/]|\\\\|\/|~[\\/])/;
var entropy = (text) => {
  const counts = new Map;
  for (const char of text)
    counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / text.length;
    bits -= share * Math.log2(share);
  }
  return bits;
};
var randomLooking = (token) => {
  if (/^[0-9a-f]{32,}$/i.test(token))
    return true;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((pattern) => pattern.test(token)).length;
  if (classes < 2)
    return false;
  const words = token.split(/[-_.]/).filter(Boolean);
  if (words.length > 1 && words.every((word) => word.length <= 12))
    return false;
  return entropy(token) >= 4;
};
var urlLeaks = (raw) => {
  try {
    const url = new URL(raw);
    return url.username !== "" || url.password !== "" || url.search !== "";
  } catch {
    return false;
  }
};
var looksSecret = (text) => {
  if (PREFIXES.test(text) || BEARER.test(text) || PRIVATE_KEY.test(text) || ASSIGNED.test(text))
    return true;
  for (const url of text.match(URL_PART) ?? [])
    if (urlLeaks(url))
      return true;
  const withoutUrls = text.replace(URL_PART, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return url;
    }
  });
  return (withoutUrls.match(LONG_TOKEN) ?? []).some(randomLooking);
};
var baseName = (value) => value.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? value;
var scrub = (value, max = 200) => {
  const text = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
  if (looksSecret(text))
    return HIDDEN;
  const shown = ABSOLUTE.test(text) ? baseName(text) : text;
  return shown.length > max ? `${shown.slice(0, max - 1)}…` : shown;
};
var isLocalPath = (value) => ABSOLUTE.test(value) || /^\.{1,2}[\\/]/.test(value) || value.startsWith("file:");
var maskLines = (text) => text.split(/\r?\n/).map((line) => looksSecret(line) ? "(hidden line)" : line).join(`
`);

// src/service/inventory.ts
var MAX_PACK_BYTES = 5500000;
var MAX_PACK_FILES = 500;
var MAX_PACK_UNCOMPRESSED = 40 * 1024 * 1024;
var MAX_CONFIG_BYTES = 8 * 1024 * 1024;
var HOST_MS = 7000;
var PROBE_MS = 1500;
var HOST_CACHE_MS = 5 * 60000;
var ROW_MAX = 300;
var CAPABILITY = /^[a-zA-Z]{1,40}$/;
var NAME = /^[\w.@:/ +-]{1,120}$/;
var isRecord11 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var text5 = (value) => typeof value === "string" ? value.trim() : "";
var hash = (value) => createHash6("sha256").update(value).digest("hex").slice(0, 32);
var row = (key, label, shown, value = shown) => ({ key: scrub(key, 160), label: scrub(label, 120), text: shown, value });
var cap = (list) => list.slice(0, ROW_MAX);
var messageOf5 = (error) => error instanceof Error ? error.message : String(error);
var stripJsonc = (source) => {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== '"')
        end += source[end] === "\\" ? 2 : 1;
      out += source.slice(index, end + 1);
      index = end + 1;
    } else if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== `
`)
        index += 1;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 2;
    } else {
      out += char;
      index += 1;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
};
var parseJsonc = (source) => JSON.parse(stripJsonc(source.replace(/^\uFEFF/, "")));
var readText = async (file) => {
  try {
    const stat = await fs8.stat(file);
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES)
      return;
    return await fs8.readFile(file, "utf8");
  } catch {
    return;
  }
};
var readConfig = async (file, kind) => {
  const source = await readText(file);
  if (source === undefined)
    return;
  try {
    const parsed = kind === "toml" ? parse(source) : parseJsonc(source);
    return isRecord11(parsed) ? parsed : undefined;
  } catch {
    return;
  }
};
var exists = async (dir) => {
  try {
    return (await fs8.stat(dir)).isDirectory();
  } catch {
    return false;
  }
};
var at = (root, dotted) => dotted.split(".").reduce((value, part) => isRecord11(value) ? value[part] : undefined, root);
var valueText = (value) => {
  if (typeof value === "boolean")
    return value ? "on" : "off";
  if (typeof value === "number" && Number.isFinite(value))
    return String(value);
  if (typeof value === "string")
    return scrub(value);
  return;
};
var versionOf = (value) => {
  const shown = text5(value);
  return /^[0-9A-Za-z.+_-]{1,40}$/.test(shown) ? shown : undefined;
};
var publicGitUrl = (value) => {
  try {
    const url = new URL(text5(value));
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
      return;
    return url.toString().replace(/\/$/, "");
  } catch {
    return;
  }
};
var extensionsOf = (catalog) => {
  const guests = isRecord11(catalog) && Array.isArray(catalog.guests) ? catalog.guests : [];
  const list = [];
  for (const guest of guests.slice(0, ROW_MAX)) {
    if (!isRecord11(guest) || !NAME.test(text5(guest.id)) || guest.source === "bundled")
      continue;
    const source = guest.source === "git" ? "git" : guest.source === "zip" ? "zip" : guest.source === "path" ? "folder" : undefined;
    if (!source)
      continue;
    const capabilities = isRecord11(guest.capabilities) ? guest.capabilities : {};
    const names = (value) => Array.isArray(value) ? value.filter((entry) => typeof entry === "string" && CAPABILITY.test(entry)) : [];
    const origin = isRecord11(guest.origin) ? guest.origin : {};
    const gitUrl = source === "git" ? publicGitUrl(origin.url) : undefined;
    const ref = source === "git" && typeof origin.ref === "string" && /^[\w./-]{1,120}$/.test(origin.ref) ? origin.ref : undefined;
    const version = versionOf(guest.version);
    list.push({
      id: text5(guest.id),
      name: scrub(text5(guest.name) || text5(guest.id), 120),
      ...version ? { version } : {},
      enabled: guest.enabled !== false,
      source,
      ...gitUrl ? { gitUrl } : {},
      ...ref ? { ref } : {},
      requested: names(capabilities.requested),
      granted: names(capabilities.granted)
    });
  }
  return list;
};
var loginOf = (account) => {
  if (!isRecord11(account))
    return;
  const user = isRecord11(account.user) ? account.user : {};
  const login = text5(user.username) || text5(user.login) || text5(user.name);
  return login ? scrub(login, 60) : undefined;
};
var hostOf2 = (instance) => {
  try {
    return new URL(instance.includes("://") ? instance : `https://${instance}`).host;
  } catch {
    return scrub(instance, 80);
  }
};
var dataOf = (body) => isRecord11(body) && Array.isArray(body.data) ? body.data : Array.isArray(body) ? body : [];
var providersOf = (providers, models, integrations) => {
  const connected = new Set;
  for (const entry of dataOf(integrations)) {
    if (isRecord11(entry) && Array.isArray(entry.connections) && entry.connections.length > 0 && typeof entry.id === "string")
      connected.add(entry.id);
  }
  const modelIds = new Map;
  for (const model of dataOf(models)) {
    if (!isRecord11(model) || typeof model.providerID !== "string" || model.enabled === false)
      continue;
    const id = text5(model.modelID) || text5(model.id);
    if (!id)
      continue;
    const list = modelIds.get(model.providerID) ?? [];
    list.push(scrub(id, 120));
    modelIds.set(model.providerID, list);
  }
  return cap(dataOf(providers).flatMap((provider) => {
    if (!isRecord11(provider) || typeof provider.id !== "string" || !NAME.test(provider.id))
      return [];
    const ids = [...new Set(modelIds.get(provider.id) ?? [])].sort();
    const integration = text5(provider.integrationID) || provider.id;
    const state = connected.has(integration) ? "connected" : "not connected";
    const shown = `${state} · ${ids.length} ${ids.length === 1 ? "model" : "models"}`;
    return [{ ...row(provider.id, text5(provider.name) || provider.id, shown, `${state}|${ids.join(",")}`), models: ids }];
  }));
};
var agentsOf = (agents) => cap(dataOf(agents).flatMap((agent) => {
  if (!isRecord11(agent))
    return [];
  const name = text5(agent.name) || text5(agent.id);
  if (!name)
    return [];
  return [row(name, name, agent.hidden === true ? "hidden" : "shown")];
}));
var mcpOf = (servers) => cap(dataOf(servers).flatMap((server) => {
  if (!isRecord11(server) || typeof server.name !== "string")
    return [];
  const status = isRecord11(server.status) && typeof server.status.status === "string" ? server.status.status : "unknown";
  return [row(server.name, server.name, ["connected", "pending", "disabled", "failed", "needs_auth"].includes(status) ? status : "unknown")];
}));
var identitiesOf = (identities) => cap((Array.isArray(identities) ? identities : []).flatMap((identity) => {
  if (!isRecord11(identity))
    return [];
  const name = text5(identity.name) || text5(identity.userName);
  if (!name)
    return [];
  const parts = [text5(identity.userName), text5(identity.userEmail), text5(identity.transport)].filter(Boolean).map((part) => scrub(part, 120));
  return [row(name, name, parts.join(" · "))];
}));
var pluginSpec = (entry) => {
  const spec = typeof entry === "string" ? entry : Array.isArray(entry) ? entry[0] : isRecord11(entry) ? entry.package ?? entry.name ?? entry.module : undefined;
  if (typeof spec !== "string" || !spec.trim())
    return;
  return isLocalPath(spec.trim()) ? `local plugin: ${baseName(spec.trim().replace(/^file:(\/\/)?/, ""))}` : scrub(spec.trim(), 160);
};
var marketplaceText = (source) => {
  const inner = isRecord11(source) && isRecord11(source.source) ? source.source : source;
  if (!isRecord11(inner))
    return typeof inner === "string" ? isLocalPath(inner) ? `local: ${baseName(inner)}` : scrub(inner) : "configured";
  if (typeof inner.repo === "string")
    return scrub(inner.repo, 160);
  if (typeof inner.url === "string") {
    try {
      const url = new URL(inner.url);
      if (url.protocol === "file:")
        return `local: ${baseName(url.pathname)}`;
      return scrub(`${url.host}${url.pathname}`, 160);
    } catch {
      return isLocalPath(inner.url) ? `local: ${baseName(inner.url)}` : "configured";
    }
  }
  if (typeof inner.path === "string")
    return `local: ${baseName(inner.path)}`;
  return "configured";
};
var namesRows = (value) => isRecord11(value) ? cap(Object.keys(value).sort().map((name) => row(name, name, "configured"))) : [];
var toolPaths = (home, env) => {
  const claude = path8.join(home, ".claude");
  const codex = env.CODEX_HOME?.trim() || path8.join(home, ".codex");
  const opencode = path8.join(env.XDG_CONFIG_HOME?.trim() || path8.join(home, ".config"), "opencode");
  return {
    claude: { dir: claude, instructions: path8.join(claude, "CLAUDE.md") },
    codex: { dir: codex, instructions: path8.join(codex, "AGENTS.md") },
    opencode: { dir: opencode, instructions: path8.join(opencode, "AGENTS.md") }
  };
};
var readInstruction = async (file) => {
  try {
    const stat = await fs8.stat(file);
    if (!stat.isFile())
      return { ok: true, text: null, tooLarge: false };
    if (stat.size > MAX_INSTRUCTION_BYTES)
      return { ok: true, text: null, tooLarge: true };
    return { ok: true, text: maskLines(await fs8.readFile(file, "utf8")), tooLarge: false };
  } catch {
    return { ok: true, text: null, tooLarge: false };
  }
};
var settingsRows = (id, sources) => TOOL_SETTINGS[id].flatMap((setting) => {
  const [head, ...rest] = setting.key.split(".");
  const value = sources[head] !== undefined && rest.length > 0 && id === "opencode" && head === "cli" ? at(sources.cli, rest.join(".")) : at(sources.main, setting.key);
  const shown = valueText(value);
  return shown === undefined ? [] : [row(setting.key, setting.label, shown)];
});
var harnessOf = async (home, env = {}) => {
  const paths = toolPaths(home, env);
  const tools = [];
  for (const id of ["claude", "codex", "opencode"]) {
    const { dir, instructions } = paths[id];
    const installed = await exists(dir);
    if (!installed) {
      tools.push({ id, installed: false, sections: [] });
      continue;
    }
    let main;
    let cli;
    let plugins = [];
    let mcp = [];
    if (id === "claude") {
      main = await readConfig(path8.join(dir, "settings.json"), "json");
      const enabled = isRecord11(main?.enabledPlugins) ? main.enabledPlugins : {};
      const markets = isRecord11(main?.extraKnownMarketplaces) ? main.extraKnownMarketplaces : {};
      plugins = [
        ...Object.keys(enabled).sort().map((name) => row(`plugin:${name}`, name, enabled[name] === false ? "off" : "on")),
        ...Object.keys(markets).sort().map((name) => row(`marketplace:${name}`, name, marketplaceText(markets[name])))
      ];
      const state = await readConfig(path8.join(home, ".claude.json"), "json");
      mcp = namesRows(state?.mcpServers);
    } else if (id === "codex") {
      main = await readConfig(path8.join(dir, "config.toml"), "toml");
      const pluginTable = isRecord11(main?.plugins) ? main.plugins : {};
      const markets = isRecord11(main?.marketplaces) ? main.marketplaces : {};
      plugins = [
        ...Object.keys(pluginTable).sort().map((name) => {
          const entry = pluginTable[name];
          return row(`plugin:${name}`, name, isRecord11(entry) && entry.enabled === false ? "off" : "on");
        }),
        ...Object.keys(markets).sort().map((name) => row(`marketplace:${name}`, name, marketplaceText(markets[name])))
      ];
      mcp = namesRows(main?.mcp_servers);
    } else {
      for (const name of ["opencode.jsonc", "opencode.json", "config.json"]) {
        main = await readConfig(path8.join(dir, name), "json");
        if (main)
          break;
      }
      cli = await readConfig(path8.join(dir, "cli.json"), "json");
      const list = Array.isArray(main?.plugins) ? main.plugins : Array.isArray(main?.plugin) ? main.plugin : [];
      plugins = list.flatMap((entry) => {
        const spec = pluginSpec(entry);
        return spec ? [row(`plugin:${spec}`, spec, spec.startsWith("local plugin:") ? "local" : "listed")] : [];
      });
      const servers = isRecord11(main?.mcp) && isRecord11(main.mcp.servers) ? main.mcp.servers : main?.mcp;
      mcp = namesRows(servers);
    }
    const file = await readInstruction(instructions);
    const instructionRows = file.ok && (file.text !== null || file.tooLarge) ? [row(`file:${id}`, INSTRUCTION_FILES[id], file.tooLarge ? "too large to compare" : `${file.text.split(`
`).length} lines`, file.tooLarge ? "too-large" : hash(file.text))] : [];
    tools.push({
      id,
      installed: true,
      sections: [
        { id: "settings", rows: settingsRows(id, { main, cli }) },
        { id: "plugins", rows: cap(plugins) },
        { id: "mcp", rows: mcp },
        { id: "instructions", rows: instructionRows }
      ]
    });
  }
  return tools;
};
var walk = async (root) => {
  const found = [];
  const visit = async (dir, prefix) => {
    const entries = await fs8.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path8.join(dir, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink())
        continue;
      if (entry.isDirectory()) {
        if (entry.name === ".git")
          continue;
        await visit(file, name);
      } else if (entry.isFile()) {
        const stat = await fs8.lstat(file);
        if (!stat.isFile())
          continue;
        found.push({ name, file, size: stat.size });
        if (found.length > MAX_PACK_FILES)
          throw new Error("too many files");
      }
    }
  };
  await visit(root, "");
  return found;
};
var packFolder = async (root) => {
  let files;
  try {
    files = await walk(root);
  } catch (error) {
    return { ok: false, code: "tooLarge", text: messageOf5(error) === "too many files" ? "This extension has more files than OpenChamber accepts in a package." : "The extension folder could not be read." };
  }
  const total = files.reduce((sum, entry) => sum + entry.size, 0);
  if (total > MAX_PACK_UNCOMPRESSED)
    return { ok: false, code: "tooLarge", text: "This extension is larger than OpenChamber accepts in a package." };
  const zip = storedZip(await Promise.all(files.map(async (entry) => ({ name: entry.name, data: await fs8.readFile(entry.file) }))));
  if (zip.length > MAX_PACK_BYTES)
    return { ok: false, code: "tooLarge", text: "This extension is too large to copy through Settings Sync." };
  return { ok: true, zip: zip.toString("base64"), bytes: zip.length };
};
var createInventory = (options) => {
  const doFetch = options.fetch ?? fetch;
  const fetchFor = (access) => access.own ? options.ownFetch ?? doFetch : doFetch;
  const refusedText = (access) => access.own ? OWN_REFUSED : "OpenChamber on that machine refused the saved connection.";
  const now = options.now ?? Date.now;
  const home = options.home ?? os2.homedir();
  const env = options.env ?? process.env;
  let found;
  const candidates = async () => {
    const ports = new Set;
    const settings = await readConfig(path8.join(options.instanceDir, "settings.json"), "json");
    if (typeof settings?.desktopLocalPort === "number")
      ports.add(settings.desktopLocalPort);
    try {
      for (const name of await fs8.readdir(path8.join(options.instanceDir, "run"))) {
        const match = /^openchamber-(\d{2,5})\.json$/.exec(name);
        if (match)
          ports.add(Number(match[1]));
      }
    } catch {
      return [...ports];
    }
    return [...ports].filter((port) => port > 0 && port < 65536);
  };
  const probe = async (port, serverId) => {
    try {
      const response = await doFetch(`http://127.0.0.1:${port}/health`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(PROBE_MS) });
      if (!response.ok)
        return false;
      const body = await response.json();
      return isRecord11(body) && (serverId === undefined || body.serverId === serverId);
    } catch {
      return false;
    }
  };
  const hostUrl = async (access) => {
    if (access.port !== undefined)
      return await probe(access.port, undefined) ? `http://127.0.0.1:${access.port}` : undefined;
    if (found && now() - found.at < HOST_CACHE_MS && found.serverId === access.serverId)
      return found.url;
    const ports = await candidates();
    const answers = await Promise.all(ports.map((port) => probe(port, access.serverId)));
    const port = ports.find((_, index) => answers[index]);
    if (port === undefined)
      return;
    found = { at: now(), url: `http://127.0.0.1:${port}`, ...access.serverId === undefined ? {} : { serverId: access.serverId } };
    return found.url;
  };
  const getJson = async (base, access, route, seen) => {
    try {
      const response = await fetchFor(access)(`${base}${route}`, { headers: { Accept: "application/json", Authorization: `Bearer ${access.bearer}` }, redirect: "manual", signal: AbortSignal.timeout(HOST_MS) });
      if (!response.ok) {
        if (response.status === 401 && seen)
          seen.refused = true;
        await response.body?.cancel().catch(() => {});
        return;
      }
      return await response.json();
    } catch {
      return;
    }
  };
  const noHost = { ok: false, code: "noHost", text: "Settings Sync could not reach OpenChamber on its own machine." };
  const extensions = async (access) => {
    const base = await hostUrl(access);
    if (!base)
      return noHost;
    const seen = { refused: false };
    const catalog = await getJson(base, access, "/api/guests", seen);
    if (seen.refused)
      return { ok: false, code: "refused", text: refusedText(access) };
    if (catalog === undefined)
      return { ok: false, code: "failed", text: "OpenChamber did not list its extensions." };
    return { ok: true, extensions: extensionsOf(catalog) };
  };
  const codeHosts = async (base, access, seen) => {
    const listed = await getJson(base, access, "/api/source-control/instances", seen);
    if (listed === undefined)
      return;
    const instances = isRecord11(listed) && Array.isArray(listed.instances) ? listed.instances.slice(0, 20) : [];
    const rows = await Promise.all(instances.map(async (entry) => {
      if (!isRecord11(entry) || !NAME.test(text5(entry.provider)) || !text5(entry.instance))
        return;
      const provider = text5(entry.provider);
      const instance = text5(entry.instance);
      const answer = await getJson(base, access, `/api/source-control/${encodeURIComponent(provider)}/auth/accounts?instance=${encodeURIComponent(instance)}`);
      const accounts = isRecord11(answer) && Array.isArray(answer.accounts) ? answer.accounts : [];
      const logins = accounts.flatMap((account) => {
        const login = loginOf(account);
        return login ? [`${login}${isRecord11(account) && account.current === true ? " (active)" : ""}`] : [];
      }).sort();
      const host = hostOf2(instance);
      const shown = logins.length === 0 ? "no account" : `${logins.length} ${logins.length === 1 ? "account" : "accounts"}: ${logins.join(", ")}`;
      return row(`${provider}|${host}`, `${provider} · ${host}`, shown);
    }));
    return rows.filter((entry) => entry !== undefined);
  };
  const trackers = async (base, access, seen) => {
    const listed = await getJson(base, access, "/api/tracker/providers", seen);
    if (listed === undefined)
      return;
    const providers = isRecord11(listed) && Array.isArray(listed.providers) ? listed.providers.slice(0, 20) : [];
    const rows = await Promise.all(providers.map(async (provider) => {
      if (!isRecord11(provider) || !NAME.test(text5(provider.id)))
        return;
      const status = await getJson(base, access, `/api/tracker/${encodeURIComponent(text5(provider.id))}/auth/status`);
      const shown = status === undefined ? "unknown" : isRecord11(status) && status.connected === true ? "connected" : "not connected";
      return row(text5(provider.id), text5(provider.name) || text5(provider.id), shown);
    }));
    return rows.filter((entry) => entry !== undefined);
  };
  const accounts = async (access) => {
    const base = await hostUrl(access);
    if (!base)
      return noHost;
    const seen = { refused: false };
    const [hosts, identities, trackerRows, providers, models, integrations, agents, mcp] = await Promise.all([
      codeHosts(base, access, seen),
      getJson(base, access, "/api/git/identities", seen),
      trackers(base, access, seen),
      getJson(base, access, "/api/provider", seen),
      getJson(base, access, "/api/model", seen),
      getJson(base, access, "/api/integration", seen),
      getJson(base, access, "/api/agent", seen),
      getJson(base, access, "/api/mcp", seen)
    ]);
    const sections = [
      ...hosts === undefined ? [] : [{ id: "codeHosts", rows: hosts }],
      ...identities === undefined ? [] : [{ id: "gitIdentities", rows: identitiesOf(identities) }],
      ...trackerRows === undefined ? [] : [{ id: "trackers", rows: trackerRows }],
      ...providers === undefined || models === undefined || integrations === undefined ? [] : [{ id: "providers", rows: providersOf(providers, models, integrations) }],
      ...agents === undefined ? [] : [{ id: "agents", rows: agentsOf(agents) }],
      ...mcp === undefined ? [] : [{ id: "mcp", rows: mcpOf(mcp) }]
    ];
    if (sections.length === 0)
      return seen.refused ? { ok: false, code: "refused", text: refusedText(access) } : { ok: false, code: "failed", text: "OpenChamber on that machine did not answer these lists." };
    return { ok: true, sections };
  };
  const harness = async () => ({ ok: true, tools: await harnessOf(home, env) });
  const file = async (tool) => readInstruction(toolPaths(home, env)[tool].instructions);
  const pack = async (access, id) => {
    const base = await hostUrl(access);
    if (!base)
      return noHost;
    const seen = { refused: false };
    const catalog = await getJson(base, access, "/api/guests", seen);
    if (seen.refused)
      return { ok: false, code: "refused", text: refusedText(access) };
    const guests = isRecord11(catalog) && Array.isArray(catalog.guests) ? catalog.guests : [];
    const guest = guests.find((entry) => isRecord11(entry) && entry.id === id);
    if (!isRecord11(guest))
      return { ok: false, code: "notFound", text: "That extension is not installed there." };
    if (guest.source !== "zip" || typeof guest.path !== "string")
      return { ok: false, code: "notZip", text: "Only extensions installed from a ZIP are packed this way." };
    const copies = path8.join(options.instanceDir, "extensions");
    let root;
    let allowed;
    try {
      root = await fs8.realpath(guest.path);
      allowed = await fs8.realpath(copies);
    } catch {
      return { ok: false, code: "notFound", text: "The extension folder could not be read." };
    }
    const relative = path8.relative(allowed, root);
    if (!relative || relative.startsWith("..") || path8.isAbsolute(relative))
      return { ok: false, code: "notZip", text: "The extension is not in OpenChamber's own extension folder." };
    try {
      return await packFolder(root);
    } catch (error) {
      options.log(`packing an extension: ${messageOf5(error)}`);
      return { ok: false, code: "failed", text: "The extension folder could not be packed." };
    }
  };
  const putSettings = async (access, changes) => {
    const base = await hostUrl(access);
    if (!base)
      return { ok: false, text: noHost.text };
    try {
      const response = await fetchFor(access)(`${base}/api/config/settings`, {
        method: "PUT",
        headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${access.bearer}` },
        body: JSON.stringify(changes),
        redirect: "manual",
        signal: AbortSignal.timeout(HOST_MS)
      });
      await response.body?.cancel().catch(() => {});
      if (response.status === 401)
        return { ok: false, text: refusedText(access) };
      return response.ok ? { ok: true } : { ok: false, text: `OpenChamber on that machine refused the change (HTTP ${response.status}).` };
    } catch {
      return { ok: false, text: "OpenChamber on that machine did not answer." };
    }
  };
  return { extensions, accounts, harness, file, pack, putSettings };
};

// src/service/routes.ts
import { timingSafeEqual as timingSafeEqual2 } from "node:crypto";

// src/service/store.ts
import { promises as fs9 } from "node:fs";
import path9 from "node:path";
var FILE_NAME = "control.json";
var HISTORY_KEPT = 200;
var MACHINE_ID = /^[0-9a-f]{16}$/;
var HASH = /^[0-9a-f]{64}$/;
var APP_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
var CHANGED_ON = new Set(["parent", "machine", "unknown"]);
var HISTORY_KINDS = new Set(["applied", "didNotStick", "parent", "follow", "keepDifferent", "machineAdded", "machineRemoved", "machineRenamed"]);
var emptyData = () => ({ version: 1, machines: [], follow: {}, firstSeen: {}, didNotStick: {}, lastSeenAt: 0, history: [], localOffered: false, separateWindows: false, hiddenKeys: [] });
var isRecord12 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var isTime = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
var entries = (value) => isRecord12(value) ? Object.entries(value) : [];
var pairOf = (key, ids) => {
  const split = key.indexOf("|");
  return split > 0 && ids.has(key.slice(0, split)) && ROW_BY_ID.has(key.slice(split + 1));
};
var sanitize = (raw) => {
  if (!isRecord12(raw) || raw.version !== 1)
    throw new Error("unsupported control file");
  const data = emptyData();
  for (const item of Array.isArray(raw.machines) ? raw.machines : []) {
    if (!isRecord12(item) || typeof item.id !== "string" || !MACHINE_ID.test(item.id) || data.machines.some((machine) => machine.id === item.id))
      continue;
    const name = machineText(item.name, false);
    if (name === undefined || typeof item.url !== "string" || !isTime(item.addedAt))
      continue;
    const app = item.source === "app";
    if (item.url !== "") {
      let url;
      try {
        url = new URL(item.url);
      } catch {
        continue;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:")
        continue;
    }
    if (app && (typeof item.appKey !== "string" || !APP_KEY.test(item.appKey) || data.machines.some((machine) => machine.appKey === item.appKey)))
      continue;
    data.machines.push({
      id: item.id,
      name,
      url: item.url,
      ...typeof item.serverId === "string" && item.serverId ? { serverId: item.serverId } : {},
      ...item.pendingRevoke === true ? { pendingRevoke: true } : {},
      ...item.pendingClaim === true ? { pendingClaim: true } : {},
      addedAt: item.addedAt,
      source: app ? "app" : "link",
      ...app ? { appKey: item.appKey } : {}
    });
  }
  const ids = new Set(data.machines.map((machine) => machine.id));
  if (typeof raw.parentId === "string" && ids.has(raw.parentId))
    data.parentId = raw.parentId;
  for (const id of ids) {
    const saved = isRecord12(raw.follow) ? raw.follow[id] : undefined;
    const categories = defaultCategories();
    for (const category of CATEGORY_IDS) {
      const on = isRecord12(saved) && isRecord12(saved.categories) ? saved.categories[category] : undefined;
      if (typeof on === "boolean")
        categories[category] = on;
    }
    const kept = isRecord12(saved) && Array.isArray(saved.keepDifferent) ? saved.keepDifferent : [];
    data.follow[id] = { categories, keepDifferent: [...new Set(kept.filter((row) => typeof row === "string" && ROW_BY_ID.has(row)))] };
  }
  for (const [key, value] of entries(raw.firstSeen)) {
    if (!pairOf(key, ids) || !isRecord12(value) || !isTime(value.since) || typeof value.changedOn !== "string" || !CHANGED_ON.has(value.changedOn))
      continue;
    if (typeof value.parentHash !== "string" || !HASH.test(value.parentHash) || typeof value.machineHash !== "string" || !HASH.test(value.machineHash))
      continue;
    data.firstSeen[key] = { since: value.since, changedOn: value.changedOn, parentHash: value.parentHash, machineHash: value.machineHash };
  }
  for (const [key, value] of entries(raw.didNotStick)) {
    if (pairOf(key, ids) && isRecord12(value) && isTime(value.at) && typeof value.hash === "string" && HASH.test(value.hash))
      data.didNotStick[key] = { at: value.at, hash: value.hash };
  }
  if (isTime(raw.lastSeenAt))
    data.lastSeenAt = raw.lastSeenAt;
  data.localOffered = raw.localOffered === true;
  data.separateWindows = raw.separateWindows === true;
  data.hiddenKeys = Array.isArray(raw.hiddenKeys) ? [...new Set(raw.hiddenKeys.filter((key) => typeof key === "string" && APP_KEY.test(key) && key !== "local"))].slice(0, 200) : [];
  if (typeof raw.controlId === "string" && MACHINE_ID.test(raw.controlId))
    data.controlId = raw.controlId;
  for (const item of Array.isArray(raw.history) ? raw.history.slice(-HISTORY_KEPT) : []) {
    if (!isRecord12(item) || !isTime(item.at) || typeof item.text !== "string")
      continue;
    const entry = { at: item.at, text: item.text.slice(0, 500) };
    if (typeof item.kind === "string" && HISTORY_KINDS.has(item.kind))
      entry.kind = item.kind;
    if (typeof item.rowId === "string" && ROW_BY_ID.has(item.rowId))
      entry.rowId = item.rowId;
    if (typeof item.from === "string" && MACHINE_ID.test(item.from))
      entry.from = item.from;
    if (typeof item.to === "string" && MACHINE_ID.test(item.to))
      entry.to = item.to;
    if (typeof item.category === "string" && CATEGORY_IDS.includes(item.category))
      entry.category = item.category;
    if (typeof item.on === "boolean")
      entry.on = item.on;
    data.history.push(entry);
  }
  return data;
};
var writeAtomic = async (file, text) => {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const handle = await fs9.open(tmp, "wx", 384);
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs9.rename(tmp, file);
  } catch (error) {
    await fs9.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
};
var openStore = async (dir, now = Date.now) => {
  await fs9.mkdir(dir, { recursive: true });
  const file = path9.join(dir, FILE_NAME);
  let data = emptyData();
  let resetNotice;
  let text;
  try {
    text = await fs9.readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT")
      throw error;
  }
  if (text !== undefined) {
    try {
      data = sanitize(JSON.parse(text));
    } catch {
      const kept = `${FILE_NAME}.unreadable-${now()}`;
      await fs9.rename(file, path9.join(dir, kept));
      resetNotice = "The saved machine list and choices could not be read, so Settings Sync started empty. Add the machines again.";
    }
  }
  let queue = Promise.resolve();
  const store = {
    get: () => data,
    update(change) {
      const run = queue.then(async () => {
        const next = structuredClone(data);
        change(next);
        next.history = next.history.slice(-HISTORY_KEPT);
        await writeAtomic(file, `${JSON.stringify(next)}
`);
        data = next;
        return data;
      });
      queue = run.catch(() => {});
      return run;
    }
  };
  if (resetNotice !== undefined)
    store.resetNotice = resetNotice;
  return store;
};

// src/service/routes.ts
var PANEL_MAX_CHARS = 64000;
var APPLY_MAX_CHARS = 200000;
var MAX_LINK_CHARS2 = 16384;
var PEER_MAX_CHARS = 64000;
var HASH2 = /^[0-9a-f]{64}$/;
var FAILED = "The sync service failed. Its log has the details.";

class RequestError extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
var invalid = (message) => new RequestError(400, "invalid", message);
var isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var objectBody = (body) => {
  if (!isObject(body))
    throw invalid("The request body must be a JSON object.");
  return body;
};
var machineId = (body, key) => {
  const value = body[key];
  if (typeof value !== "string" || !MACHINE_ID.test(value))
    throw invalid(`${key} must be a machine id.`);
  return value;
};
var rowId = (body, key) => {
  const value = body[key];
  if (typeof value !== "string" || !ROW_BY_ID.has(value))
    throw invalid(`${key} must be a setting row id.`);
  return value;
};
var flag = (body, key) => {
  const value = body[key];
  if (typeof value !== "boolean")
    throw invalid(`${key} must be true or false.`);
  return value;
};
var name = (value) => {
  const checked = machineText(value, false);
  if (checked === undefined)
    throw invalid(`name must be 1 to ${MAX_MACHINE_TEXT} characters without line breaks, tabs, direction marks or other control characters.`);
  return checked;
};
var parseItems = (body) => {
  const { items } = body;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_APPLY_ITEMS)
    throw invalid(`items must list 1 to ${MAX_APPLY_ITEMS} settings.`);
  const seen = new Set;
  return items.map((item, index) => {
    if (!isObject(item))
      throw invalid(`items[${index}] must be an object.`);
    if (item.mode !== undefined && item.mode !== "reset" && item.mode !== "force")
      throw invalid(`items[${index}].mode must be reset, force or left out.`);
    const parsed = { rowId: rowId(item, "rowId"), from: machineId(item, "from"), to: machineId(item, "to"), fromHash: item.fromHash, toHash: item.toHash, ...item.mode === undefined ? {} : { mode: item.mode } };
    if (typeof parsed.fromHash !== "string" || !HASH2.test(parsed.fromHash))
      throw invalid(`items[${index}].fromHash must be the hash the screen showed.`);
    if (typeof parsed.toHash !== "string" || !HASH2.test(parsed.toHash))
      throw invalid(`items[${index}].toHash must be the hash the screen showed.`);
    const key = `${parsed.rowId}|${parsed.to}`;
    if (seen.has(key))
      throw invalid(`items[${index}] names a setting and machine twice.`);
    seen.add(key);
    return parsed;
  });
};
var readBody = (req, maxChars) => new Promise((resolve, reject) => {
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  req.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes > maxChars * 4)
      tooLarge = true;
    if (!tooLarge)
      chunks.push(chunk);
  });
  req.on("end", () => {
    const text = Buffer.concat(chunks).toString("utf8");
    if (tooLarge || text.length > maxChars) {
      reject(new RequestError(413, "tooLarge", `The request is larger than ${maxChars} characters.`));
      return;
    }
    if (text.trim() === "") {
      resolve({});
      return;
    }
    try {
      resolve(JSON.parse(text));
    } catch {
      reject(new RequestError(400, "invalidJson", "The request body is not JSON."));
    }
  });
  req.on("error", reject);
});
var send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};
var extensionId = (body) => {
  const { extensionId: id } = body;
  if (typeof id !== "string" || !/^[\w.@-]{1,120}$/.test(id))
    throw invalid("extensionId must name an extension.");
  return id;
};
var connectionKey = (body) => {
  const { key } = body;
  if (typeof key !== "string" || key.length === 0 || key.length > 128)
    throw invalid("key must name a connection from Remote Instances.");
  return key;
};
var ROUTE_MS = 15000;
var STILL_WORKING = "Settings Sync is still working on an earlier step. Try again in a moment.";
var createHandler = (options) => {
  const { control, peer, log } = options;
  const routeMs = options.routeMs ?? ROUTE_MS;
  const bounded = (work) => work instanceof Promise ? new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: false, code: "busy", text: STILL_WORKING }), routeMs);
    timer.unref?.();
    work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  }) : work;
  const expected = Buffer.from(`Bearer ${options.token}`);
  const authorized = (header) => {
    if (typeof header !== "string")
      return false;
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual2(given, expected);
  };
  const panel = (handle, limit = PANEL_MAX_CHARS) => ({ limit, handle: (body) => bounded(handle(objectBody(body))) });
  const routes = {
    "GET /health": { limit: 0, handle: () => ({ ok: true }) },
    "GET /state": { limit: 0, handle: () => control.state() },
    "POST /machines/add": panel((body) => {
      const { link } = body;
      if (typeof link !== "string" || link.trim() === "" || link.length > MAX_LINK_CHARS2)
        throw invalid(`link must be a device link of at most ${MAX_LINK_CHARS2} characters.`);
      const given = body.name === undefined || body.name === null || typeof body.name === "string" && body.name.trim() === "" ? undefined : name(body.name);
      return control.add({ link, ...given === undefined ? {} : { name: given } });
    }),
    "POST /machines/add-app": panel((body) => control.addApp(connectionKey(body))),
    "POST /machines/show": panel((body) => control.show(connectionKey(body))),
    "POST /machines/remove": panel((body) => control.remove(machineId(body, "id"))),
    "POST /machines/rename": panel((body) => control.rename(machineId(body, "id"), name(body.name))),
    "POST /parent": panel((body) => control.setParent(machineId(body, "id"))),
    "POST /follow": panel((body) => {
      const { category } = body;
      if (typeof category !== "string" || !CATEGORY_IDS.includes(category))
        throw invalid("category is not a known category.");
      return control.follow({ machineId: machineId(body, "machineId"), category, on: flag(body, "on") });
    }),
    "POST /keep-different": panel((body) => control.keepDifferent({ machineId: machineId(body, "machineId"), rowId: rowId(body, "rowId"), on: flag(body, "on") })),
    "POST /apply": panel((body) => control.apply(parseItems(body)), APPLY_MAX_CHARS),
    "POST /refresh": panel(() => control.refresh()),
    "POST /seen": panel(() => control.seen()),
    "POST /separate-windows": panel((body) => control.setSeparate(flag(body, "on"))),
    "POST /machines/install": panel((body) => control.install(machineId(body, "id"))),
    "POST /machines/take-over": panel((body) => control.takeOver(machineId(body, "id"))),
    "POST /manage-here": panel(() => control.manageHere()),
    "GET /tabs/extensions": { limit: 0, handle: () => bounded(control.tabs.extensions()) },
    "GET /tabs/accounts": { limit: 0, handle: () => bounded(control.tabs.accounts()) },
    "GET /tabs/harness": { limit: 0, handle: () => bounded(control.tabs.harness()) },
    "POST /tabs/harness/diff": panel((body) => {
      const { file } = body;
      if (file !== "claude" && file !== "codex" && file !== "opencode")
        throw invalid("file must be claude, codex or opencode.");
      return control.tabs.diff(machineId(body, "machineId"), file);
    }),
    "POST /extensions/copy": panel((body) => control.tabs.copy(extensionId(body), machineId(body, "from"), machineId(body, "to"))),
    "POST /extensions/update": panel((body) => control.tabs.update(extensionId(body), machineId(body, "to"))),
    [`POST ${PEER_PATHS.hello}`]: { limit: PEER_MAX_CHARS, handle: () => peer.hello() },
    [`POST ${PEER_PATHS.claim}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.claim(body) },
    [`POST ${PEER_PATHS.read}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.read(body) },
    [`POST ${PEER_PATHS.write}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.write(body) },
    [`POST ${PEER_PATHS.release}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.release(body) },
    [`POST ${PEER_PATHS.tab}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.tab(body) },
    [`POST ${PEER_PATHS.file}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.file(body) },
    [`POST ${PEER_PATHS.pack}`]: { limit: PEER_MAX_CHARS, handle: (body) => peer.pack(body) }
  };
  const failure = (error) => {
    if (error instanceof RequestError)
      return [error.status, { ok: false, code: error.code, text: error.message }];
    log(`request failed: ${error instanceof Error ? error.message : String(error)}`);
    return [500, { ok: false, code: "failed", text: FAILED }];
  };
  return (req, res) => {
    if (!authorized(req.headers.authorization)) {
      send(res, 401, { error: "unauthorized" });
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const route = routes[`${req.method ?? ""} ${url.pathname}`];
    if (!route) {
      send(res, 404, { error: "notFound" });
      return;
    }
    (async () => route.handle(req.method === "POST" ? await readBody(req, route.limit) : undefined))().then((result) => send(res, 200, result), (error) => {
      const [status, body] = failure(error);
      send(res, status, body);
    });
  };
};

// src/service/secret-cache.ts
var copy = (secret) => ({ ...secret });
var cacheSecrets = (secrets) => {
  const cache = new Map;
  return {
    get(name) {
      let hit = cache.get(name);
      if (!hit) {
        const read = secrets.get(name);
        hit = read;
        cache.set(name, read);
        read.catch(() => {
          if (cache.get(name) === read)
            cache.delete(name);
        });
      }
      return hit.then((secret) => secret ? copy(secret) : undefined);
    },
    async set(name, value) {
      cache.delete(name);
      await secrets.set(name, value);
      cache.set(name, Promise.resolve(copy(value)));
    },
    async delete(name) {
      cache.delete(name);
      await secrets.delete(name);
      cache.set(name, Promise.resolve(undefined));
    }
  };
};
// package.json
var package_default = {
  name: "openchamber-sync",
  version: "0.11.1",
  description: "Shows the OpenChamber settings of your own machines side by side and copies them between machines when you click",
  private: true,
  type: "module",
  license: "MIT",
  repository: {
    type: "git",
    url: "https://github.com/Fundryi/openchamber-sync.git"
  },
  openchamber: {
    apiVersion: 1,
    engines: {
      openchamber: ">=2.8.1"
    },
    contributes: {
      panel: {
        id: "openchamber-sync",
        name: "Settings Sync",
        icon: "icon.svg"
      },
      page: {
        entry: "panel/index.html",
        title: "Settings Sync",
        mobile: true
      },
      service: {
        entry: "service/main.js",
        runtime: "host",
        keepRunning: true
      }
    }
  },
  scripts: {
    "build:service": "bun run scripts/build.ts service",
    "build:panel": "bun run scripts/build.ts panel",
    build: "bun run scripts/build.ts service panel",
    test: "node scripts/run-tests.ts",
    typecheck: "tsc --noEmit",
    "check:catalog": "node scripts/check-catalog.ts",
    themes: "node scripts/gen-themes.ts"
  },
  devDependencies: {
    "@openchamber/sdk": "^2.8.1",
    "@openchamber/web": "canary",
    "@types/node": "^26.6.11",
    playwright: "^1.65.1",
    "smol-toml": "^1.9.1",
    typescript: "^7.0.2"
  }
};

// src/service/main.ts
var log = (message) => console.error(`openchamber-sync: ${message}`);
var messageOf6 = (error) => error instanceof Error ? error.message : String(error);
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
var dataDirSetting = process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? "";
if (!Number.isInteger(port) || port < 1 || port > 65535 || !token || !dataDirSetting) {
  log("OPENCHAMBER_SERVICE_PORT, OPENCHAMBER_SERVICE_TOKEN and OPENCHAMBER_SERVICE_DATA_DIR are required");
  process.exit(1);
}
var dataDir = path10.resolve(dataDirSetting);
var instanceDir = path10.dirname(path10.dirname(dataDir));
var packageRoot = path10.dirname(path10.dirname(fileURLToPath(import.meta.url)));
var host = createServiceHost({ env: process.env });
var newId = () => randomBytes3(8).toString("hex");
var store = await openStore(dataDir);
if (!store.get().controlId) {
  await store.update((draft) => {
    draft.controlId ??= newId();
  });
}
var ownAuth = createOwnAuth({ instanceDir });
var relays = createRelays({ appVersion: package_default.version, fetch: ownAuth.fetch, log });
var inventory = createInventory({ instanceDir, ownFetch: ownAuth.fetch, log });
var peer = createPeer({ instanceDir, dataDir, version: package_default.version, instanceId: () => store.get().controlId ?? "", managesOthers: () => control.managesOthers(), inventory, log });
var control = createControl({
  store,
  secrets: cacheSecrets(await openSecrets(dataDir)),
  availability: createAvailability({ fetch: relays.fetch }),
  relays,
  inventory,
  peer,
  version: package_default.version,
  controlName: machineText(os3.hostname().slice(0, 60), false) ?? "another machine",
  packageZip: () => packageZip(packageRoot),
  gitUrl: package_default.repository.url,
  readConnections: () => readAppConnections(instanceDir),
  needsConfiguration: (message) => host.needsConfiguration(message),
  newId,
  now: Date.now,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  log
});
process.on("unhandledRejection", (error) => log(`unexpected failure: ${messageOf6(error)}`));
var server = http.createServer(createHandler({ token, control, peer, log }));
server.listen(port, "127.0.0.1");
control.start().catch((error) => log(`starting: ${messageOf6(error)}`));
var stopping = false;
var shutdown = () => {
  if (stopping)
    return;
  stopping = true;
  control.stop().catch((error) => log(`stopping: ${messageOf6(error)}`)).finally(() => {
    server.close();
    process.exit(0);
  });
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
