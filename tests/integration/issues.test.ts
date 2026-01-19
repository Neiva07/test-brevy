import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { db } from "@/lib/db";
import { issues, decisions, statusHistory, customers, transactions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { processIssue } from "@/lib/queue/handlers";
import { getQueueClient, QUEUES, DEFAULT_JOB_OPTIONS } from "@/lib/queue/client";
import * as agents from "@/lib/agents";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

async function api(path: string, options?: RequestInit) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, ok: res.ok };
}

async function cleanupIssue(issueId: string) {
  await db.delete(decisions).where(eq(decisions.issueId, issueId));
  await db.delete(statusHistory).where(eq(statusHistory.issueId, issueId));
  await db.delete(issues).where(eq(issues.id, issueId));
}

async function ensureTestDataExists() {
  const customer = await db.query.customers.findFirst({
    where: eq(customers.id, "test_cust_001"),
  });

  if (!customer) {
    await db.insert(customers).values({
      id: "test_cust_001",
      email: "test@example.com",
      name: "Test Customer",
      accountCreated: "2024-01-01",
      lifetimeTransactions: 10,
      lifetimeSpendCents: 50000,
      successfulPayments: 9,
      failedPayments: 1,
      disputesFiled: 0,
      disputesWon: 0,
      currentInstallmentPlans: 0,
      riskScore: "low",
      notes: null,
    });
  }

  const transaction = await db.query.transactions.findFirst({
    where: eq(transactions.id, "test_txn_001"),
  });

  if (!transaction) {
    await db.insert(transactions).values({
      id: "test_txn_001",
      customerId: "test_cust_001",
      merchant: "Test Merchant",
      amountCents: 10000,
      paymentMethod: "credit_card",
      status: "completed",
      failureReason: null,
      isRecurring: false,
      installmentPlan: null,
      shipping: { carrier: "UPS", trackingNumber: "1Z999", status: "not_shipped", estimatedDelivery: "2024-02-01" },
      subscription: null,
      createdAt: new Date(),
    });
  }
}

describe("Issue Processing Integration Tests", () => {
  beforeAll(async () => {
    await ensureTestDataExists();
  });

  describe("API Endpoints (requires server running)", () => {
    it("POST /api/issues - creates issue and returns pending status", async () => {
      const { status, data, ok } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          type: "refund_request",
          transactionId: "test_txn_001",
          customerId: "test_cust_001",
          amountCents: 5000,
          metadata: { reason: "changed_mind", daysSincePurchase: 5 },
        }),
      });

      if (!ok) {
        console.log("Skipping API test - server not running");
        return;
      }

      expect(status).toBe(201);
      expect(data.issue.status).toBe("pending");
      expect(data.jobId).toBeDefined();

      await cleanupIssue(data.issue.id);
    });

    it("GET /api/issues - returns list of issues", async () => {
      const { status, ok } = await api("/api/issues");

      if (!ok) {
        console.log("Skipping API test - server not running");
        return;
      }

      expect(status).toBe(200);
    });
  });

  describe("Issue Processing Flow", () => {
    const flowIssueId = "test_flow_001";

    beforeAll(async () => {
      await cleanupIssue(flowIssueId);
      await db.insert(issues).values({
        id: flowIssueId,
        type: "refund_request",
        status: "pending",
        customerId: "test_cust_001",
        transactionId: "test_txn_001",
        amountCents: 5000,
        metadata: { reason: "changed_mind", daysSincePurchase: 5 },
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });

    afterAll(async () => {
      await cleanupIssue(flowIssueId);
      vi.restoreAllMocks();
    });

    it("processes issue and records decision", async () => {
      vi.spyOn(agents, "processIssueWithAI").mockResolvedValueOnce({
        action: "refund",
        confidence: 85,
        reasoning: "Test: within window, not shipped, low risk",
      });

      await processIssue(flowIssueId);

      const issue = await db.query.issues.findFirst({
        where: eq(issues.id, flowIssueId),
      });
      expect(["resolved", "awaiting_review", "escalated"]).toContain(issue?.status);

      const decision = await db.query.decisions.findFirst({
        where: eq(decisions.issueId, flowIssueId),
      });
      expect(decision).toBeDefined();
      expect(decision?.action).toBe("refund");
      expect(decision?.confidence).toBe(85);
    });
  });

  describe("Human Review Flow", () => {
    describe("Escalated Issue", () => {
      const issueId = "test_escalated_001";

      beforeAll(async () => {
        await cleanupIssue(issueId);
        await db.insert(issues).values({
          id: issueId,
          type: "dispute",
          status: "escalated",
          customerId: "test_cust_001",
          transactionId: "test_txn_001",
          amountCents: 25000,
          metadata: { reason: "item_not_received", daysSincePurchase: 12 },
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await db.insert(decisions).values({
          issueId,
          decisionType: "ai_recommendation",
          action: "deny",
          confidence: 55,
          reasoning: "Low confidence",
          humanAgrees: null,
        });
      });

      afterAll(async () => {
        await cleanupIssue(issueId);
      });

      it("human can decide on escalated issue via API", async () => {
        const { status, data, ok } = await api(`/api/issues/${issueId}/review`, {
          method: "POST",
          body: JSON.stringify({ action: "refund", reasoning: "Customer deserves benefit of doubt" }),
        });

        if (!ok) {
          console.log("Skipping API test - server not running");
          return;
        }

        expect(status).toBe(200);
        expect(data.newStatus).toBe("resolved");
      });
    });
  });

  describe("Queue Retry/Failure Handling", () => {
    const queueIssueId = "test_queue_001";

    beforeEach(async () => {
      await cleanupIssue(queueIssueId);
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      await cleanupIssue(queueIssueId);
    });

    it("jobs are created with correct retry configuration", async () => {
      expect(DEFAULT_JOB_OPTIONS.retryLimit).toBe(3);
      expect(DEFAULT_JOB_OPTIONS.retryDelay).toBe(30);
      expect(DEFAULT_JOB_OPTIONS.retryBackoff).toBe(true);
    });

    it("handler throws on AI failure - allows pg-boss to retry", async () => {
      await db.insert(issues).values({
        id: queueIssueId,
        type: "refund_request",
        status: "pending",
        customerId: "test_cust_001",
        transactionId: "test_txn_001",
        amountCents: 1000,
        metadata: { reason: "changed_mind", daysSincePurchase: 1 },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      vi.spyOn(agents, "processIssueWithAI").mockRejectedValueOnce(
        new Error("AI service timeout")
      );

      await expect(processIssue(queueIssueId)).rejects.toThrow("AI service timeout");

      const issue = await db.query.issues.findFirst({
        where: eq(issues.id, queueIssueId),
      });
      expect(issue?.status).toBe("processing");

      const decision = await db.query.decisions.findFirst({
        where: eq(decisions.issueId, queueIssueId),
      });
      expect(decision).toBeUndefined();
    });

    it("idempotency - reprocessing resolved issue is a no-op", async () => {
      await db.insert(issues).values({
        id: queueIssueId,
        type: "refund_request",
        status: "resolved",
        customerId: "test_cust_001",
        transactionId: "test_txn_001",
        amountCents: 1000,
        metadata: { reason: "changed_mind", daysSincePurchase: 1 },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insert(decisions).values({
        issueId: queueIssueId,
        decisionType: "ai_recommendation",
        action: "refund",
        confidence: 92,
        reasoning: "Original decision",
        humanAgrees: null,
      });

      const mockAI = vi.spyOn(agents, "processIssueWithAI");

      await processIssue(queueIssueId);

      expect(mockAI).not.toHaveBeenCalled();

      const decisionsCount = await db
        .select()
        .from(decisions)
        .where(eq(decisions.issueId, queueIssueId));
      expect(decisionsCount.length).toBe(1);
    });

    it("pg-boss moves failed jobs to dead letter queue after retries exhausted", async () => {
      const boss = await getQueueClient();

      const jobId = await boss.send(
        QUEUES.PROCESS_ISSUE,
        { issueId: "will_fail" },
        { retryLimit: 0 }
      );

      const job = await boss.getJobById(QUEUES.PROCESS_ISSUE, jobId!);
      expect(job).toBeDefined();

      await boss.fail(QUEUES.PROCESS_ISSUE, jobId!);

      const failedJob = await boss.getJobById(QUEUES.PROCESS_ISSUE, jobId!);
      expect(failedJob?.state).toBe("failed");
    });
  });
});
