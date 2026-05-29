import chalk from 'chalk';

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
const MAX_SAMPLES = 20;

/**
 * Tracks CPU history per PID and renders sparkline graphs.
 */
export class CpuHistory {
  constructor() {
    /** @type {Map<string, number[]>} */
    this.history = new Map();
  }

  /**
   * Record a CPU sample for a given PID.
   */
  record(pid, cpuValue) {
    if (!this.history.has(pid)) {
      this.history.set(pid, []);
    }
    const samples = this.history.get(pid);
    samples.push(cpuValue);
    if (samples.length > MAX_SAMPLES) {
      samples.shift();
    }
  }

  /**
   * Remove entries for PIDs no longer in the active process list.
   */
  cleanup(activePids) {
    const activeSet = new Set(activePids);
    for (const pid of this.history.keys()) {
      if (!activeSet.has(pid)) {
        this.history.delete(pid);
      }
    }
  }

  /**
   * Get a sparkline string for a PID.
   * Returns '-' if fewer than 2 samples exist.
   */
  getSparkline(pid) {
    const samples = this.history.get(pid);
    if (!samples || samples.length < 2) {
      return chalk.gray('-');
    }

    // Map values to sparkline characters
    // Use 0-100 scale (CPU percentage)
    const maxVal = Math.max(...samples, 1); // avoid division by zero
    const sparkline = samples.map(v => {
      const idx = Math.min(Math.round((v / maxVal) * (SPARK_CHARS.length - 1)), SPARK_CHARS.length - 1);
      return SPARK_CHARS[idx];
    }).join('');

    // Determine trend color
    const color = this._getTrendColor(samples);
    return color(sparkline);
  }

  /**
   * Determine color based on trend direction.
   * Compares average of last 3 samples to average of first 3 samples.
   */
  _getTrendColor(samples) {
    if (samples.length < 4) {
      return chalk.yellow;
    }

    const firstAvg = samples.slice(0, 3).reduce((a, b) => a + b, 0) / 3;
    const lastAvg = samples.slice(-3).reduce((a, b) => a + b, 0) / 3;

    if (lastAvg > firstAvg * 1.1) {
      return chalk.red; // trending up
    } else if (lastAvg < firstAvg * 0.9) {
      return chalk.green; // trending down
    }
    return chalk.yellow; // stable
  }

  /**
   * Get the number of samples recorded for a PID.
   */
  getSampleCount(pid) {
    return this.history.get(pid)?.length || 0;
  }
}
