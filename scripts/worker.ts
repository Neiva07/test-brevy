import "dotenv/config";
import { Job } from "pg-boss";
import { startQueue, stopQueue, QUEUES } from "../lib/queue/client";
import { processIssue, ProcessIssuePayload } from "../lib/queue/handlers";

async function main() {
  console.log("Starting worker...");

  const boss = await startQueue();

  // Register handler for process-issue queue
  await boss.work<ProcessIssuePayload>(
    QUEUES.PROCESS_ISSUE,
    { pollingIntervalSeconds: 2 }, // Check for new jobs every 2 seconds
    async (jobs: Job<ProcessIssuePayload>[]) => {
      // pg-boss v12 sends jobs in batches
      for (const job of jobs) {
        const { issueId } = job.data;

        try {
          await processIssue(issueId);
        } catch (error) {
          console.error(`Error processing issue ${issueId}:`, error);
          throw error; // Re-throw to trigger retry
        }
      }
    }
  );

  console.log(`Worker listening on queue: ${QUEUES.PROCESS_ISSUE}`);

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    await stopQueue();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("Worker failed to start:", error);
  process.exit(1);
});
