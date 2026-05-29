import chalk from 'chalk';

/**
 * System-critical processes that must NEVER be killed.
 * Killing these can crash the system, freeze the display, or corrupt data.
 */
const NEVER_KILL = new Set([
  // Kernel & init
  'kernel_task', 'launchd',
  // Login & session
  'loginwindow', 'WindowServer', 'SystemUIServer', 'UserEventAgent',
  // Desktop
  'Finder', 'Dock', 'Spotlight', 'SpotlightNetHelper',
  // Audio & media
  'coreaudiod', 'coremediaserviced', 'coremediaiod',
  // Core system services
  'coreservicesd', 'cfprefsd', 'distnoted', 'notifyd',
  // Logging
  'logd', 'syslogd', 'diagnosticd',
  // File system
  'fseventsd', 'mds', 'mds_stores', 'diskarbitrationd',
  // Directory & auth
  'opendirectoryd', 'securityd', 'trustd', 'tccd', 'sandboxd',
  // Networking
  'configd', 'airportd', 'bluetoothd', 'CommCenter', 'symptomsd', 'nsurlsessiond',
  // Power & hardware
  'powerd', 'watchdogd', 'thermald', 'IOHIDEventSystemPlugIns',
  // Other critical
  'coreduetd', 'ReportCrash', 'launchservicesd', 'lsd',
  'accessoryupdaterd', 'mediaremoted', 'corebrightnessd',
]);

/**
 * Patterns for processes that are SAFE to kill.
 * These are typically child/helper processes of apps that will recover gracefully.
 */
const SAFE_TO_KILL_PATTERNS = [
  // Chrome / Chromium helpers
  /Google Chrome Helper/i,
  /Chromium Helper/i,
  /Microsoft Edge Helper/i,
  /Brave Browser Helper/i,
  /Opera Helper/i,
  // Firefox content processes
  /firefox.*contentproc/i,
  /Firefox.*content/i,
  // Safari web content (not the main Safari process)
  /Safari Web Content/i,
  /com\.apple\.WebKit\.WebContent/i,
  /com\.apple\.WebKit\.GPU/i,
  // Electron app helpers (VS Code, Slack, Discord, etc.)
  /Code Helper \(Renderer\)/i,
  /Code Helper \(GPU\)/i,
  /Code Helper \(Plugin\)/i,
  /Slack Helper/i,
  /Discord Helper/i,
  /Spotify Helper/i,
  /Electron Helper/i,
  // Generic renderer/GPU sub-processes
  /Helper \(Renderer\)/i,
  /Helper \(GPU\)/i,
];

/**
 * Processes that warrant a warning before killing.
 * Not system-critical, but killing them may lose data or affect running services.
 */
const WARN_KILL = new Set([
  // Main browser processes (tabs will be lost)
  'Google Chrome', 'Firefox', 'Safari', 'Microsoft Edge', 'Brave Browser', 'Opera',
  // Terminals (sessions will be lost)
  'Terminal', 'iTerm2', 'Alacritty', 'kitty', 'WezTerm', 'Hyper',
  // Development tools
  'Xcode', 'Activity Monitor',
  // Databases & servers
  'postgres', 'mysqld', 'mongod', 'redis-server', 'nginx', 'httpd', 'Apache',
  // Containers
  'Docker', 'Docker Desktop', 'containerd', 'dockerd',
  // Remote
  'sshd', 'ssh',
  // Editors
  'Code', 'Cursor',
]);

/**
 * Classify a process by its safety level.
 *
 * @param {Object} proc - Process object with pid, command, fullCommand, processType, uid
 * @returns {{ safety: 'protected'|'warn'|'safe'|'unknown', reason: string }}
 */
export function classifyProcess(proc) {
  const pid = parseInt(proc.pid, 10);
  const uid = parseInt(proc.uid, 10);

  // PID 0 and 1 are always protected
  if (pid === 0 || pid === 1) {
    return { safety: 'protected', reason: 'system PID' };
  }

  // Root-owned processes (UID 0) are protected by default
  if (uid === 0) {
    // But check if it matches a safe-to-kill pattern first (some helpers run as root)
    for (const pattern of SAFE_TO_KILL_PATTERNS) {
      if (pattern.test(proc.fullCommand)) {
        return { safety: 'safe', reason: 'known helper process' };
      }
    }
    return { safety: 'protected', reason: 'root-owned process' };
  }

  // Check NEVER_KILL list
  if (NEVER_KILL.has(proc.command)) {
    return { safety: 'protected', reason: 'system-critical process' };
  }

  // Check SAFE_TO_KILL patterns (check fullCommand for better matching)
  for (const pattern of SAFE_TO_KILL_PATTERNS) {
    if (pattern.test(proc.fullCommand)) {
      return { safety: 'safe', reason: 'known helper process' };
    }
  }

  // Check by process type for browser sub-processes
  if (proc.processType) {
    const safeTypes = ['renderer', 'gpu-process', 'utility', 'extension', 'content'];
    if (safeTypes.includes(proc.processType)) {
      return { safety: 'safe', reason: `browser ${proc.processType} sub-process` };
    }
  }

  // Check WARN_KILL list
  if (WARN_KILL.has(proc.command)) {
    return { safety: 'warn', reason: 'may lose data or active sessions' };
  }

  return { safety: 'unknown', reason: 'unclassified process' };
}

/**
 * Check if a process is safe for quick kill (no confirmation needed).
 */
export function isQuickKillable(proc) {
  return classifyProcess(proc).safety === 'safe';
}

/**
 * Get a formatted safety label for display in the table.
 */
export function getSafetyLabel(proc) {
  const { safety, reason } = classifyProcess(proc);

  switch (safety) {
    case 'protected':
      return chalk.blue('SAFE');
    case 'warn':
      return chalk.yellow('WARN');
    case 'safe':
      return chalk.red('KILL');
    case 'unknown':
    default:
      return chalk.gray('--');
  }
}

/**
 * Get a detailed safety description for the detail panel.
 */
export function getSafetyDetail(proc) {
  const { safety, reason } = classifyProcess(proc);

  switch (safety) {
    case 'protected':
      return chalk.blue(`PROTECTED: ${reason}`);
    case 'warn':
      return chalk.yellow(`WARNING: ${reason}`);
    case 'safe':
      return chalk.green(`Safe to kill: ${reason}`);
    case 'unknown':
    default:
      return chalk.gray(`Unknown: ${reason}`);
  }
}
