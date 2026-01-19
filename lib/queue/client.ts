import { PgBoss, SendOptions } from "pg-boss";

let boss: PgBoss | null = null;
let started = false;

// Queue names - defined first so they can be used in getQueueClient
export const QUEUES = {
  PROCESS_ISSUE: "process-issue",
} as const;

export async function getQueueClient(): Promise<PgBoss> {
  if (boss && started) {
    return boss;
  }

  if (!boss) {
    boss = new PgBoss({
      connectionString: process.env.DATABASE_URL,
      schema: process.env.PG_BOSS_SCHEMA || "pgboss",
    });

    boss.on("error", (error: Error) => {
      console.error("pg-boss error:", error);
    });
  }

  if (!started) {
    await boss.start();
    await boss.createQueue(QUEUES.PROCESS_ISSUE);
    started = true;
    console.log("pg-boss started and queue ready");
  }

  return boss;
}

export async function startQueue(): Promise<PgBoss> {
  return getQueueClient();
}

export async function stopQueue(): Promise<void> {
  if (boss) {
    await boss.stop();
    console.log("pg-boss stopped");
    boss = null;
  }
}

// Job options with retry configuration
export const DEFAULT_JOB_OPTIONS: SendOptions = {
  retryLimit: 3,
  retryDelay: 30, // 30 seconds
  retryBackoff: true, // exponential backoff
};
