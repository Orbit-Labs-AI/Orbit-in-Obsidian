import { PiRunner } from './runner.mjs';
import { pipelineConfig } from './tasks.mjs';

// Per-job processes, never concurrent writers of the same Pi session file.
// The database scheduler enforces these rules too, including after a restart.
export class RunnerPool {
  constructor(config, sessionDir, factory = () => new PiRunner(config, sessionDir)) {
    this.capacity = pipelineConfig(config).maxConcurrentTasks;
    this.factory = factory;
    this.runners = new Map();
  }
  get activeJobs() { return [...this.runners.values()].map(entry => entry.runner.active || entry); }
  get active() { return this.activeJobs[0] || null; } // compatible status consumers
  async run(job, onPid = () => {}) {
    const entries = [...this.runners.values()];
    if (entries.length >= this.capacity || this.runners.has(job.id)) throw new Error('Runner pool is full');
    if (entries.some(entry => entry.job.session_id === job.session_id)) throw new Error('Session already running');
    if (job.task_mode !== 'read' && entries.some(entry => entry.job.task_mode !== 'read')) throw new Error('Writer already running');
    const runner = this.factory(job);
    this.runners.set(job.id, { runner, job, started: Date.now(), lastTool: '' });
    try { return await runner.run(job, onPid); }
    finally { this.runners.delete(job.id); }
  }
  cancel(reason = 'user') { for (const { runner } of this.runners.values()) runner.cancel(reason); }
  cancelJobs(ids, reason = 'user') { for (const id of ids) this.runners.get(id)?.runner.cancel(reason); }
}
