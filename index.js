#!/usr/bin/env node

import { execSync } from 'child_process';
import inquirer from 'inquirer';
import chalk from 'chalk';
import Table from 'cli-table3';

const CPU_RED_THRESHOLD = 50;
const CPU_YELLOW_THRESHOLD = 20;
const MEM_RED_THRESHOLD = 50;
const MEM_YELLOW_THRESHOLD = 20;

/**
 * Get top processes sorted by CPU or Memory usage
 */
function getTopProcesses(sortBy = 'cpu', limit = 20) {
  try {
    const command = `ps -e -o pid,pcpu,pmem,args | sort -k2 -nr | head -n ${limit + 1}`;
    const output = execSync(command, { encoding: 'utf-8' });

    const lines = output.trim().split('\n');
    const processes = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      const parts = line.split(/\s+/);

      if (parts.length >= 4) {
        const pid = parts[0];
        const cpu = parseFloat(parts[1]);
        const mem = parseFloat(parts[2]);
        const fullCommand = parts.slice(3).join(' ');

        // Extract short name and process details
        const { shortName, processType, details } = parseProcessInfo(fullCommand);

        processes.push({
          pid,
          cpu: cpu.toFixed(1),
          mem: mem.toFixed(1),
          command: shortName,
          fullCommand,
          processType,
          details,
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
 * Parse process info from the full command args to extract meaningful details
 */
function parseProcessInfo(fullCommand) {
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
      processType = typeMatch[1]; // renderer, gpu-process, utility, extension, etc.
    } else {
      processType = 'main/browser';
    }

    // Extension info
    const extMatch = fullCommand.match(/--extension-process/);
    if (extMatch) processType = 'extension';

    // Renderer site details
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
 * Try to get Chrome tab titles via AppleScript (macOS only)
 */
function getChromeTabTitles() {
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

/**
 * Build an ASCII bar for a value (0-100 scale)
 */
function buildBar(value, maxWidth = 30) {
  const filled = Math.round((value / 100) * maxWidth);
  const empty = maxWidth - filled;

  let color;
  if (value > CPU_RED_THRESHOLD) color = chalk.red;
  else if (value > CPU_YELLOW_THRESHOLD) color = chalk.yellow;
  else color = chalk.green;

  return color('█'.repeat(filled)) + chalk.gray('░'.repeat(empty)) + ' ' + color(value.toFixed(1) + '%');
}

/**
 * Display processes in a table with inline bar graph
 */
function displayProcessTable(processes, sortBy) {
  console.clear();
  console.log(chalk.bold.cyan('\n  Top 20 Resource Abusers\n'));
  console.log(chalk.gray(`  Sorted by: ${sortBy.toUpperCase()}\n`));

  const table = new Table({
    head: [
      chalk.bold.white('#'),
      chalk.bold.white('PID'),
      chalk.bold.white('CPU'),
      chalk.bold.white('MEM %'),
      chalk.bold.white('PROCESS'),
      chalk.bold.white('TYPE'),
      chalk.bold.white('DETAILS'),
    ],
    colWidths: [4, 9, 38, 9, 22, 14, 24],
    style: {
      head: ['cyan'],
      border: ['gray'],
    },
    wordWrap: true,
  });

  processes.forEach((proc, idx) => {
    const cpuVal = parseFloat(proc.cpu);
    const memVal = parseFloat(proc.mem);
    const isRed = cpuVal > CPU_RED_THRESHOLD;
    const cpuColor = isRed ? chalk.red : cpuVal > CPU_YELLOW_THRESHOLD ? chalk.yellow : chalk.white;
    const memColor = memVal > MEM_RED_THRESHOLD ? chalk.red : memVal > MEM_YELLOW_THRESHOLD ? chalk.yellow : chalk.white;

    const rankLabel = isRed ? chalk.red.bold(`${idx + 1}`) : chalk.gray(`${idx + 1}`);
    const commandDisplay = isRed ? chalk.red(proc.command.substring(0, 20)) : chalk.green(proc.command.substring(0, 20));

    table.push([
      rankLabel,
      chalk.yellow(proc.pid),
      buildBar(cpuVal),
      memColor(proc.mem + '%'),
      commandDisplay,
      chalk.magenta(proc.processType || '-'),
      chalk.gray((proc.details || '-').substring(0, 22)),
    ]);
  });

  console.log(table.toString());

  // Show red process summary
  const redProcesses = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD);
  if (redProcesses.length > 0) {
    console.log(chalk.red.bold(`\n  !! ${redProcesses.length} process(es) above ${CPU_RED_THRESHOLD}% CPU`));
    console.log(chalk.gray(`  Use "Quick kill top abuser" to instantly SIGKILL the worst offender\n`));
  }

  console.log('');
}

/**
 * Display detailed info panel for red (high CPU) processes
 */
function displayRedProcessDetails(processes) {
  const redProcesses = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD);
  if (redProcesses.length === 0) {
    console.log(chalk.green('\n  No processes above the red threshold.\n'));
    return;
  }

  console.log(chalk.red.bold(`\n  === Detailed Info: ${redProcesses.length} High-CPU Process(es) ===\n`));

  for (const proc of redProcesses) {
    console.log(chalk.red.bold(`  PID ${proc.pid} — ${proc.command}`));
    console.log(chalk.white(`    CPU: ${proc.cpu}%  |  MEM: ${proc.mem}%`));
    if (proc.processType) console.log(chalk.magenta(`    Type: ${proc.processType}`));
    if (proc.details) console.log(chalk.gray(`    Details: ${proc.details}`));
    console.log(chalk.gray(`    Full command: ${proc.fullCommand.substring(0, 120)}`));

    // Try to get extra info via lsof (open files/ports)
    try {
      const lsofOut = execSync(`lsof -p ${proc.pid} 2>/dev/null | head -5`, { encoding: 'utf-8', timeout: 3000 });
      if (lsofOut.trim()) {
        console.log(chalk.gray(`    Open files (first 5):`));
        for (const line of lsofOut.trim().split('\n').slice(1)) {
          console.log(chalk.gray(`      ${line.trim().substring(0, 100)}`));
        }
      }
    } catch { /* skip */ }

    // For Chrome, try to correlate with tab info
    if (proc.command.includes('Chrome') || proc.command.includes('Google Chrome')) {
      const tabs = getChromeTabTitles();
      if (tabs.length > 0) {
        console.log(chalk.cyan(`    Chrome has ${tabs.length} open tab(s):`));
        for (const tab of tabs.slice(0, 5)) {
          const domain = tab.url.match(/https?:\/\/([^/]+)/)?.[1] || tab.url.substring(0, 40);
          console.log(chalk.cyan(`      - ${tab.title.substring(0, 50)} (${domain})`));
        }
        if (tabs.length > 5) console.log(chalk.gray(`      ... and ${tabs.length - 5} more`));
      }
    }

    console.log('');
  }
}

/**
 * Kill a process by PID
 * Automatically retries with sudo if permission is denied
 */
function killProcess(pid, signal = 'SIGTERM') {
  try {
    execSync(`kill -${signal} ${pid}`, { encoding: 'utf-8', stdio: 'pipe' });
    return { success: true, usedSudo: false };
  } catch (error) {
    const errorMsg = error.message.toLowerCase();
    const isPermissionError = errorMsg.includes('operation not permitted') ||
                             errorMsg.includes('permission denied') ||
                             error.status === 1;

    if (isPermissionError) {
      try {
        console.log(chalk.yellow(`  Warning: Permission denied for PID ${pid}, attempting with sudo...`));
        execSync(`sudo kill -${signal} ${pid}`, { encoding: 'utf-8', stdio: 'inherit' });
        return { success: true, usedSudo: true };
      } catch (sudoError) {
        return { success: false, usedSudo: true, error: sudoError.message };
      }
    }

    return { success: false, usedSudo: false, error: error.message };
  }
}

/**
 * Quick kill: auto-select top red process and SIGKILL it
 */
async function quickKillTopAbuser(processes) {
  const redProcesses = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD);

  if (redProcesses.length === 0) {
    console.log(chalk.green('\n  No processes above the red threshold. Nothing to kill.\n'));
    await new Promise(resolve => setTimeout(resolve, 1500));
    return;
  }

  const top = redProcesses[0];
  console.log(chalk.red.bold(`\n  Top abuser: PID ${top.pid} — ${top.command} (CPU: ${top.cpu}%, Type: ${top.processType || 'N/A'})`));
  console.log(chalk.red(`  Full: ${top.fullCommand.substring(0, 100)}`));

  const result = killProcess(top.pid, 'SIGKILL');
  if (result.success) {
    const sudoNote = result.usedSudo ? ' (with sudo)' : '';
    console.log(chalk.green.bold(`\n  Killed PID ${top.pid}${sudoNote}\n`));
  } else {
    console.log(chalk.red(`\n  Failed to kill PID ${top.pid}: ${result.error || 'unknown error'}\n`));
  }

  await new Promise(resolve => setTimeout(resolve, 2000));
}

/**
 * Main interactive loop
 */
async function main() {
  let sortBy = 'cpu';
  let running = true;

  while (running) {
    const processes = getTopProcesses(sortBy, 20);

    if (processes.length === 0) {
      console.log(chalk.red('No processes found or error occurred.'));
      process.exit(1);
    }

    displayProcessTable(processes, sortBy);

    const redCount = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD).length;

    const choices = [
      { name: chalk.red.bold(`  Quick kill top abuser (SIGKILL)`) + (redCount > 0 ? chalk.red(` [${redCount} red]`) : chalk.gray(' [none]')), value: 'quick_kill' },
      new inquirer.Separator(),
      { name: '  Refresh', value: 'refresh' },
      { name: '  Sort by CPU', value: 'sort_cpu' },
      { name: '  Sort by Memory', value: 'sort_mem' },
      { name: '  Details on red processes', value: 'details' },
      new inquirer.Separator(),
      { name: '  Kill a process (SIGTERM)', value: 'kill_term' },
      { name: '  Force kill a process (SIGKILL)', value: 'kill_force' },
      { name: '  Exit', value: 'exit' }
    ];

    const { action } = await inquirer.prompt([
      {
        type: 'list',
        name: 'action',
        message: 'Action:',
        choices,
        default: redCount > 0 ? 'quick_kill' : 'refresh',
      }
    ]);

    switch (action) {
      case 'quick_kill':
        await quickKillTopAbuser(processes);
        break;

      case 'refresh':
        break;

      case 'sort_cpu':
        sortBy = 'cpu';
        break;

      case 'sort_mem':
        sortBy = 'mem';
        break;

      case 'details':
        displayRedProcessDetails(processes);
        await inquirer.prompt([{ type: 'input', name: 'ok', message: 'Press Enter to continue...' }]);
        break;

      case 'kill_term':
      case 'kill_force': {
        const signal = action === 'kill_force' ? 'SIGKILL' : 'SIGTERM';
        const { selectedProcesses } = await inquirer.prompt([
          {
            type: 'checkbox',
            name: 'selectedProcesses',
            message: `Select processes to kill (${signal}):`,
            choices: processes.map(proc => {
              const cpuVal = parseFloat(proc.cpu);
              const label = cpuVal > CPU_RED_THRESHOLD ? chalk.red : cpuVal > CPU_YELLOW_THRESHOLD ? chalk.yellow : chalk.white;
              return {
                name: label(`${proc.pid.padEnd(8)} CPU: ${proc.cpu}%  MEM: ${proc.mem}%  ${proc.command} ${proc.processType ? `[${proc.processType}]` : ''}`),
                value: proc.pid,
                checked: cpuVal > CPU_RED_THRESHOLD,
              };
            }),
            pageSize: 15,
          }
        ]);

        if (selectedProcesses.length > 0) {
          const { confirm } = await inquirer.prompt([
            {
              type: 'confirm',
              name: 'confirm',
              message: chalk.red(`Kill ${selectedProcesses.length} process(es) with ${signal}?`),
              default: false,
            }
          ]);

          if (confirm) {
            let success = 0;
            let failed = 0;
            let sudoUsed = 0;

            for (const pid of selectedProcesses) {
              const result = killProcess(pid, signal);
              if (result.success) {
                if (result.usedSudo) {
                  console.log(chalk.green(`  Killed process ${pid} (with sudo)`));
                  sudoUsed++;
                } else {
                  console.log(chalk.green(`  Killed process ${pid}`));
                }
                success++;
              } else {
                const errorDetail = result.error ? `: ${result.error}` : '';
                console.log(chalk.red(`  Failed to kill process ${pid}${errorDetail}`));
                failed++;
              }
            }

            console.log(chalk.cyan(`\n  ${success} killed${sudoUsed > 0 ? ` (${sudoUsed} with sudo)` : ''}, ${failed} failed`));
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }
        break;
      }

      case 'exit':
        console.log(chalk.cyan('\n  Goodbye!\n'));
        running = false;
        break;
    }
  }
}

main().catch(error => {
  console.error(chalk.red('Fatal error:'), error);
  process.exit(1);
});
