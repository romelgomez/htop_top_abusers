import { execSync } from 'child_process';
import chalk from 'chalk';

/** Cache for parent process name lookups */
const parentNameCache = new Map();

/**
 * Get top processes sorted by CPU or Memory usage.
 * Includes PID, PPID, UID, CPU%, MEM%, and full command args.
 */
export function getTopProcesses(sortBy = 'cpu', limit = 20) {
  try {
    const command = `ps -e -o pid,ppid,uid,pcpu,pmem,args | sort -k4 -nr | head -n ${limit + 1}`;
    const output = execSync(command, { encoding: 'utf-8' });

    const lines = output.trim().split('\n');
    const processes = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      const parts = line.split(/\s+/);

      if (parts.length >= 6) {
        const pid = parts[0];
        const ppid = parts[1];
        const uid = parts[2];
        const cpu = parseFloat(parts[3]);
        const mem = parseFloat(parts[4]);
        const fullCommand = parts.slice(5).join(' ');

        const { shortName, processType, details } = parseProcessInfo(fullCommand);

        processes.push({
          pid,
          ppid,
          uid,
          cpu: cpu.toFixed(1),
          mem: mem.toFixed(1),
          command: shortName,
          fullCommand,
          processType,
          details,
          isGroupHeader: false,
        });
      }
    }

    return processes;
  } catch (error) {
    console.error(chalk.red('Error fetching processes:'), error.message);
    return [];
  }
}

/**
 * Parse process info from the full command args to extract meaningful details.
 */
export function parseProcessInfo(fullCommand) {
  let shortName = fullCommand;
  let processType = '';
  let details = '';

  // Extract binary name from path
  const pathMatch = fullCommand.match(/^(\/[^\s]+)/);
  if (pathMatch) {
    const pathParts = pathMatch[1].split('/');
    shortName = pathParts[pathParts.length - 1];

    // For .app bundles, get the app name
    const appMatch = fullCommand.match(/\/([^/]+)\.app\//);
    if (appMatch) {
      shortName = appMatch[1];
    }
  }

  // Chrome/Chromium-based browser details
  if (fullCommand.includes('Google Chrome') || fullCommand.includes('Chromium') || fullCommand.includes('Microsoft Edge') || fullCommand.includes('Brave')) {
    const typeMatch = fullCommand.match(/--type=(\w+)/);
    if (typeMatch) {
      processType = typeMatch[1];
    } else {
      processType = 'main/browser';
    }

    const extMatch = fullCommand.match(/--extension-process/);
    if (extMatch) processType = 'extension';

    const siteMatch = fullCommand.match(/--site-per-process/);
    if (siteMatch && processType === 'renderer') {
      details = 'tab renderer';
    }

    if (processType === 'gpu-process') details = 'GPU acceleration';
    if (processType === 'utility') {
      const serviceMatch = fullCommand.match(/--utility-sub-type=([^\s]+)/);
      if (serviceMatch) details = serviceMatch[1].split('.').pop();
    }
  }

  // Firefox
  if (fullCommand.includes('firefox') || fullCommand.includes('Firefox')) {
    const typeMatch = fullCommand.match(/--type=(\w+)/);
    if (typeMatch) processType = typeMatch[1];
    if (fullCommand.includes('contentproc')) processType = 'content';
    if (fullCommand.includes('gpu')) processType = 'gpu';
  }

  // Electron apps
  if (fullCommand.includes('Electron') || fullCommand.includes('electron')) {
    const typeMatch = fullCommand.match(/--type=(\w+)/);
    if (typeMatch) processType = typeMatch[1];
  }

  return { shortName, processType, details };
}

/**
 * Get parent process name by PPID. Results are cached.
 */
export function getParentName(ppid) {
  if (parentNameCache.has(ppid)) {
    return parentNameCache.get(ppid);
  }

  try {
    const output = execSync(`ps -p ${ppid} -o comm= 2>/dev/null`, { encoding: 'utf-8', timeout: 2000 }).trim();
    const name = output.split('/').pop() || output;
    parentNameCache.set(ppid, name);
    return name;
  } catch {
    parentNameCache.set(ppid, '-');
    return '-';
  }
}

/**
 * Get set of PIDs with open network connections.
 * Runs lsof once and parses the output.
 */
export function getNetworkPids() {
  try {
    const output = execSync('lsof -i -n -P 2>/dev/null | awk \'NR>1{print $2}\'', {
      encoding: 'utf-8',
      timeout: 3000,
    });
    const pids = new Set();
    for (const line of output.trim().split('\n')) {
      const pid = line.trim();
      if (pid) pids.add(pid);
    }
    return pids;
  } catch {
    return new Set();
  }
}

/**
 * Group related processes (Chrome, Firefox, Electron apps) under a header.
 *
 * @param {Array} processes - List of process objects
 * @returns {Array} Process list with group headers inserted
 */
export function groupProcesses(processes) {
  const groups = new Map(); // appName -> { indices, totalCpu, totalMem }
  const groupPatterns = [
    { name: 'Google Chrome', pattern: /Google Chrome/i },
    { name: 'Firefox', pattern: /firefox/i },
    { name: 'VS Code', pattern: /Code Helper|Code$|Electron.*code/i },
    { name: 'Slack', pattern: /Slack/i },
    { name: 'Discord', pattern: /Discord/i },
    { name: 'Spotify', pattern: /Spotify/i },
    { name: 'Safari', pattern: /Safari|WebKit/i },
    { name: 'Microsoft Edge', pattern: /Microsoft Edge/i },
    { name: 'Brave', pattern: /Brave/i },
  ];

  // Find which processes belong to which group
  for (let i = 0; i < processes.length; i++) {
    const proc = processes[i];
    for (const { name, pattern } of groupPatterns) {
      if (pattern.test(proc.fullCommand)) {
        if (!groups.has(name)) {
          groups.set(name, { indices: [], totalCpu: 0, totalMem: 0 });
        }
        const group = groups.get(name);
        group.indices.push(i);
        group.totalCpu += parseFloat(proc.cpu);
        group.totalMem += parseFloat(proc.mem);
        break;
      }
    }
  }

  // Only group if there are 2+ processes in the group
  const validGroups = new Map();
  for (const [name, data] of groups) {
    if (data.indices.length >= 2) {
      validGroups.set(name, data);
    }
  }

  if (validGroups.size === 0) {
    return processes;
  }

  // Build the grouped process list
  const groupedIndices = new Set();
  for (const data of validGroups.values()) {
    for (const idx of data.indices) {
      groupedIndices.add(idx);
    }
  }

  const result = [];

  // Add group headers and their children first
  for (const [name, data] of validGroups) {
    // Group header (synthetic entry)
    result.push({
      pid: '-',
      ppid: '-',
      uid: '-',
      cpu: data.totalCpu.toFixed(1),
      mem: data.totalMem.toFixed(1),
      command: `${name} (${data.indices.length})`,
      fullCommand: '',
      processType: 'group',
      details: `${data.indices.length} processes`,
      isGroupHeader: true,
    });

    // Add child processes with indented names
    for (const idx of data.indices) {
      const proc = { ...processes[idx] };
      proc.command = `  \u251C\u2500 ${proc.command}`;
      result.push(proc);
    }
  }

  // Add non-grouped processes
  for (let i = 0; i < processes.length; i++) {
    if (!groupedIndices.has(i)) {
      result.push(processes[i]);
    }
  }

  return result;
}

/**
 * Try to get Chrome tab titles via AppleScript (macOS only).
 */
export function getChromeTabTitles() {
  try {
    const script = `
      tell application "System Events"
        if exists (processes where name is "Google Chrome") then
          tell application "Google Chrome"
            set tabInfo to ""
            repeat with w in windows
              repeat with t in tabs of w
                set tabInfo to tabInfo & (id of t) & "|||" & (title of t) & "|||" & (URL of t) & "\\n"
              end repeat
            end repeat
            return tabInfo
          end tell
        end if
      end tell
    `;
    const output = execSync(`osascript -e '${script.replace(/'/g, "'\\''")}'`, {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const tabs = [];
    for (const line of output.trim().split('\n')) {
      const parts = line.split('|||');
      if (parts.length >= 3) {
        tabs.push({ id: parts[0].trim(), title: parts[1].trim(), url: parts[2].trim() });
      }
    }
    return tabs;
  } catch {
    return [];
  }
}
