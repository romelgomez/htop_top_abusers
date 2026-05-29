#!/usr/bin/env node

import { execSync } from 'child_process';
import inquirer from 'inquirer';
import chalk from 'chalk';
import Table from 'cli-table3';

import { classifyProcess, isQuickKillable, getSafetyLabel, getSafetyDetail } from './lib/process-safety.js';
import { CpuHistory } from './lib/sparkline.js';
import {
  getTopProcesses,
  getParentName,
  getNetworkPids,
  groupProcesses,
  getChromeTabTitles,
} from './lib/process-utils.js';

const CPU_RED_THRESHOLD = 50;
const CPU_YELLOW_THRESHOLD = 20;
const MEM_RED_THRESHOLD = 50;
const MEM_YELLOW_THRESHOLD = 20;

const cpuHistory = new CpuHistory();

/**
 * Build an ASCII bar for a value (0-100 scale).
 */
function buildBar(value, maxWidth = 25) {
  const filled = Math.round((value / 100) * maxWidth);
  const empty = maxWidth - filled;

  let color;
  if (value > CPU_RED_THRESHOLD) color = chalk.red;
  else if (value > CPU_YELLOW_THRESHOLD) color = chalk.yellow;
  else color = chalk.green;

  return color('\u2588'.repeat(filled)) + chalk.gray('\u2591'.repeat(empty)) + ' ' + color(value.toFixed(1) + '%');
}

/**
 * Get responsive column config based on terminal width.
 */
function getColumnConfig() {
  const width = process.stdout.columns || 120;

  if (width >= 160) {
    return {
      mode: 'wide',
      heads: ['#', 'PID', 'CPU', 'MEM %', 'PROCESS', 'TYPE', 'SAFETY', 'TREND'],
      widths: [4, 9, 33, 9, 20, 14, 8, 22],
      showType: true,
      showSafety: true,
      showTrend: true,
      barWidth: 25,
      nameLen: 18,
    };
  } else if (width >= 120) {
    return {
      mode: 'medium',
      heads: ['#', 'PID', 'CPU', 'MEM %', 'PROCESS', 'SAFETY', 'TREND'],
      widths: [4, 9, 33, 9, 22, 8, 22],
      showType: false,
      showSafety: true,
      showTrend: true,
      barWidth: 25,
      nameLen: 20,
    };
  } else {
    return {
      mode: 'narrow',
      heads: ['#', 'PID', 'CPU', 'MEM', 'PROCESS', 'SAFETY'],
      widths: [4, 9, 23, 7, 18, 8],
      showType: false,
      showSafety: true,
      showTrend: false,
      barWidth: 15,
      nameLen: 16,
    };
  }
}

/**
 * Display processes in a table with bar graph, safety labels, and sparklines.
 */
function displayProcessTable(processes, sortBy, grouped, networkPids) {
  console.clear();
  console.log(chalk.bold.cyan('\n  Top 20 Resource Abusers\n'));

  const flags = [];
  flags.push(`Sorted: ${sortBy.toUpperCase()}`);
  if (grouped) flags.push('Grouped: ON');
  console.log(chalk.gray(`  ${flags.join('  |  ')}\n`));

  const col = getColumnConfig();

  const table = new Table({
    head: col.heads.map(h => chalk.bold.white(h)),
    colWidths: col.widths,
    style: { head: ['cyan'], border: ['gray'] },
    wordWrap: true,
  });

  processes.forEach((proc, idx) => {
    const cpuVal = parseFloat(proc.cpu);
    const memVal = parseFloat(proc.mem);
    const isRed = cpuVal > CPU_RED_THRESHOLD;
    const memColor = memVal > MEM_RED_THRESHOLD ? chalk.red : memVal > MEM_YELLOW_THRESHOLD ? chalk.yellow : chalk.white;

    const rankLabel = proc.isGroupHeader
      ? chalk.cyan.bold('*')
      : isRed ? chalk.red.bold(`${idx + 1}`) : chalk.gray(`${idx + 1}`);

    // Process name with optional NET badge
    let nameDisplay = proc.command.substring(0, col.nameLen);
    if (proc.isGroupHeader) {
      nameDisplay = chalk.cyan.bold(nameDisplay);
    } else if (isRed) {
      nameDisplay = chalk.red(nameDisplay);
    } else {
      nameDisplay = chalk.green(nameDisplay);
    }

    // Append NET indicator
    if (networkPids.has(proc.pid)) {
      nameDisplay += ' ' + chalk.cyan('NET');
    }

    const row = [
      rankLabel,
      proc.isGroupHeader ? chalk.cyan('-') : chalk.yellow(proc.pid),
      buildBar(cpuVal, col.barWidth),
      memColor(proc.mem + '%'),
      nameDisplay,
    ];

    if (col.showType) {
      row.push(chalk.magenta((proc.processType || '-').substring(0, 12)));
    }

    if (col.showSafety) {
      row.push(proc.isGroupHeader ? chalk.cyan('-') : getSafetyLabel(proc));
    }

    if (col.showTrend) {
      row.push(proc.isGroupHeader ? '' : cpuHistory.getSparkline(proc.pid));
    }

    table.push(row);
  });

  console.log(table.toString());

  // Red process summary
  const redProcesses = processes.filter(p => !p.isGroupHeader && parseFloat(p.cpu) > CPU_RED_THRESHOLD);
  const safeRed = redProcesses.filter(p => isQuickKillable(p));
  if (redProcesses.length > 0) {
    console.log(chalk.red.bold(`\n  !! ${redProcesses.length} process(es) above ${CPU_RED_THRESHOLD}% CPU`) +
      (safeRed.length > 0
        ? chalk.green(` (${safeRed.length} safe to kill)`)
        : chalk.yellow(' (none safe to quick-kill)')));
  }

  console.log('');
}

/**
 * Display detailed info panel for red (high CPU) processes.
 */
function displayRedProcessDetails(processes, networkPids) {
  const redProcesses = processes.filter(p => !p.isGroupHeader && parseFloat(p.cpu) > CPU_RED_THRESHOLD);
  if (redProcesses.length === 0) {
    console.log(chalk.green('\n  No processes above the red threshold.\n'));
    return;
  }

  console.log(chalk.red.bold(`\n  === Detailed Info: ${redProcesses.length} High-CPU Process(es) ===\n`));

  for (const proc of redProcesses) {
    console.log(chalk.red.bold(`  PID ${proc.pid} -- ${proc.command}`));
    console.log(chalk.white(`    CPU: ${proc.cpu}%  |  MEM: ${proc.mem}%`));
    console.log(`    Safety: ${getSafetyDetail(proc)}`);
    if (proc.processType) console.log(chalk.magenta(`    Type: ${proc.processType}`));
    if (proc.details) console.log(chalk.gray(`    Details: ${proc.details}`));

    // Parent process
    const parentName = getParentName(proc.ppid);
    console.log(chalk.gray(`    Parent: PID ${proc.ppid} (${parentName})`));

    // Network activity
    if (networkPids.has(proc.pid)) {
      console.log(chalk.cyan(`    Network: active connections`));
    }

    // Full command
    console.log(chalk.gray(`    Full cmd: ${proc.fullCommand.substring(0, 120)}`));

    // Sparkline history
    const sparkline = cpuHistory.getSparkline(proc.pid);
    const samples = cpuHistory.getSampleCount(proc.pid);
    if (samples >= 2) {
      console.log(chalk.gray(`    CPU trend (${samples} samples): `) + sparkline);
    }

    // Open files via lsof
    try {
      const lsofOut = execSync(`lsof -p ${proc.pid} 2>/dev/null | head -5`, { encoding: 'utf-8', timeout: 3000 });
      if (lsofOut.trim()) {
        console.log(chalk.gray(`    Open files (first 5):`));
        for (const line of lsofOut.trim().split('\n').slice(1)) {
          console.log(chalk.gray(`      ${line.trim().substring(0, 100)}`));
        }
      }
    } catch { /* skip */ }

    // Chrome tab info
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
 * Kill a process by PID. Automatically retries with sudo if permission is denied.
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
 * Sleep helper with countdown display.
 */
function sleepWithCountdown(seconds) {
  return new Promise(resolve => {
    let remaining = seconds;
    const interval = setInterval(() => {
      remaining--;
      if (remaining > 0) {
        process.stdout.write(chalk.yellow(`  ${remaining}... `));
      } else {
        clearInterval(interval);
        console.log('');
        resolve();
      }
    }, 1000);
    process.stdout.write(chalk.yellow(`  ${remaining}... `));
  });
}

/**
 * Quick kill: auto-select top SAFE red process and SIGKILL it.
 * Skips protected and warn processes. Shows countdown before killing.
 */
async function quickKillTopAbuser(processes) {
  const redProcesses = processes.filter(p => !p.isGroupHeader && parseFloat(p.cpu) > CPU_RED_THRESHOLD);

  if (redProcesses.length === 0) {
    console.log(chalk.green('\n  No processes above the red threshold. Nothing to kill.\n'));
    await new Promise(resolve => setTimeout(resolve, 1500));
    return;
  }

  // Find the first SAFE process to kill
  let target = null;
  for (const proc of redProcesses) {
    const classification = classifyProcess(proc);
    if (classification.safety === 'safe') {
      target = proc;
      break;
    } else {
      console.log(chalk.yellow(`  Skipping PID ${proc.pid} (${proc.command}) -- ${classification.reason}`));
    }
  }

  if (!target) {
    console.log(chalk.yellow('\n  No safe-to-kill process found among red processes.'));
    console.log(chalk.gray('  Use manual kill (SIGTERM/SIGKILL) with caution.\n'));
    await new Promise(resolve => setTimeout(resolve, 2000));
    return;
  }

  console.log(chalk.red.bold(`\n  Target: PID ${target.pid} -- ${target.command} (CPU: ${target.cpu}%, Type: ${target.processType || 'N/A'})`));
  console.log(chalk.red(`  Full: ${target.fullCommand.substring(0, 100)}`));
  console.log(chalk.yellow('\n  Killing in... (Ctrl+C to abort)'));

  await sleepWithCountdown(3);

  const result = killProcess(target.pid, 'SIGKILL');
  if (result.success) {
    const sudoNote = result.usedSudo ? ' (with sudo)' : '';
    console.log(chalk.green.bold(`\n  Killed PID ${target.pid}${sudoNote}\n`));
  } else {
    console.log(chalk.red(`\n  Failed to kill PID ${target.pid}: ${result.error || 'unknown error'}\n`));
  }

  await new Promise(resolve => setTimeout(resolve, 1500));
}

/**
 * Auto-refresh mode: refreshes display every N seconds.
 * Exits when any key is pressed.
 */
async function autoRefreshLoop(sortBy, grouped) {
  const REFRESH_INTERVAL = 3000;

  console.log(chalk.cyan('\n  Auto-refresh mode started. Press any key to stop.\n'));

  return new Promise(resolve => {
    let stopped = false;

    const refresh = () => {
      if (stopped) return;

      const processes = getTopProcesses(sortBy, 20);
      if (processes.length === 0) return;

      // Record CPU history
      for (const proc of processes) {
        cpuHistory.record(proc.pid, parseFloat(proc.cpu));
      }
      cpuHistory.cleanup(processes.map(p => p.pid));

      const networkPids = getNetworkPids();
      const displayList = grouped ? groupProcesses(processes) : processes;

      displayProcessTable(displayList, sortBy, grouped, networkPids);
      console.log(chalk.cyan.bold('  AUTO-REFRESH ON (3s)') + chalk.gray(' -- press any key to return to menu'));

      if (!stopped) {
        setTimeout(refresh, REFRESH_INTERVAL);
      }
    };

    // Set up keypress listener
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.once('data', () => {
        stopped = true;
        process.stdin.setRawMode(false);
        process.stdin.pause();
        resolve();
      });
    }

    refresh();
  });
}

/**
 * Main interactive loop.
 */
async function main() {
  let sortBy = 'cpu';
  let running = true;
  let grouped = false;

  while (running) {
    const processes = getTopProcesses(sortBy, 20);

    if (processes.length === 0) {
      console.log(chalk.red('No processes found or error occurred.'));
      process.exit(1);
    }

    // Record CPU history for sparklines
    for (const proc of processes) {
      cpuHistory.record(proc.pid, parseFloat(proc.cpu));
    }
    cpuHistory.cleanup(processes.map(p => p.pid));

    // Get network PIDs
    const networkPids = getNetworkPids();

    // Apply grouping if enabled
    const displayList = grouped ? groupProcesses(processes) : processes;

    displayProcessTable(displayList, sortBy, grouped, networkPids);

    const redCount = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD).length;
    const safeRedCount = processes.filter(p => parseFloat(p.cpu) > CPU_RED_THRESHOLD && isQuickKillable(p)).length;

    const choices = [
      {
        name: chalk.red.bold(`  Quick kill top abuser (SIGKILL)`) +
          (safeRedCount > 0
            ? chalk.green(` [${safeRedCount} safe / ${redCount} red]`)
            : redCount > 0
              ? chalk.yellow(` [${redCount} red, 0 safe]`)
              : chalk.gray(' [none]')),
        value: 'quick_kill',
      },
      new inquirer.Separator(),
      { name: '  Refresh', value: 'refresh' },
      { name: '  Sort by CPU', value: 'sort_cpu' },
      { name: '  Sort by Memory', value: 'sort_mem' },
      { name: `  Toggle grouping ${grouped ? chalk.green('[ON]') : chalk.gray('[OFF]')}`, value: 'toggle_group' },
      { name: '  Auto-refresh (3s)', value: 'auto_refresh' },
      { name: '  Details on red processes', value: 'details' },
      new inquirer.Separator(),
      { name: '  Kill a process (SIGTERM)', value: 'kill_term' },
      { name: '  Force kill a process (SIGKILL)', value: 'kill_force' },
      { name: '  Exit', value: 'exit' },
    ];

    const { action } = await inquirer.prompt([
      {
        type: 'list',
        name: 'action',
        message: 'Action:',
        choices,
        default: safeRedCount > 0 ? 'quick_kill' : 'refresh',
      },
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

      case 'toggle_group':
        grouped = !grouped;
        break;

      case 'auto_refresh':
        await autoRefreshLoop(sortBy, grouped);
        break;

      case 'details':
        displayRedProcessDetails(processes, networkPids);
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
              const classification = classifyProcess(proc);
              const isProtected = classification.safety === 'protected';
              const isSafe = classification.safety === 'safe';
              const isRed = cpuVal > CPU_RED_THRESHOLD;

              let label;
              if (isProtected) {
                label = chalk.blue(`${proc.pid.padEnd(8)} CPU: ${proc.cpu}%  ${proc.command} [PROTECTED - ${classification.reason}]`);
              } else if (classification.safety === 'warn') {
                label = chalk.yellow(`${proc.pid.padEnd(8)} CPU: ${proc.cpu}%  ${proc.command} [WARN] ${proc.processType ? `[${proc.processType}]` : ''}`);
              } else if (isSafe) {
                const c = isRed ? chalk.red : chalk.green;
                label = c(`${proc.pid.padEnd(8)} CPU: ${proc.cpu}%  ${proc.command} [SAFE] ${proc.processType ? `[${proc.processType}]` : ''}`);
              } else {
                const c = isRed ? chalk.yellow : chalk.white;
                label = c(`${proc.pid.padEnd(8)} CPU: ${proc.cpu}%  ${proc.command} ${proc.processType ? `[${proc.processType}]` : ''}`);
              }

              return {
                name: label,
                value: proc.pid,
                checked: isSafe && isRed,
                disabled: isProtected ? chalk.blue('protected') : false,
              };
            }),
            pageSize: 15,
          },
        ]);

        if (selectedProcesses.length > 0) {
          // Check if any selected processes are in the WARN category
          const warnSelected = selectedProcesses.filter(pid => {
            const proc = processes.find(p => p.pid === pid);
            return proc && classifyProcess(proc).safety === 'warn';
          });

          let shouldProceed = true;

          if (warnSelected.length > 0) {
            const warnNames = warnSelected.map(pid => {
              const proc = processes.find(p => p.pid === pid);
              return `${proc.command} (PID ${pid})`;
            }).join(', ');

            const { confirm } = await inquirer.prompt([
              {
                type: 'confirm',
                name: 'confirm',
                message: chalk.yellow(`WARNING: ${warnNames} may cause data loss. Continue with ${signal}?`),
                default: false,
              },
            ]);
            shouldProceed = confirm;
          } else {
            const { confirm } = await inquirer.prompt([
              {
                type: 'confirm',
                name: 'confirm',
                message: chalk.red(`Kill ${selectedProcesses.length} process(es) with ${signal}?`),
                default: false,
              },
            ]);
            shouldProceed = confirm;
          }

          if (shouldProceed) {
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
