import { describe, it, expect, beforeAll } from "vitest";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3005";

async function api(path: string, options?: RequestInit) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, ok: res.ok };
}

async function waitForStatus(
  issueId: string,
  targetStatuses: string[],
  maxWaitMs = 30000
): Promise<{ issue: any; decisions: any[] }> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const { data } = await api(`/api/issues/${issueId}`);
    if (data?.issue && targetStatuses.includes(data.issue.status)) {
      return data;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  const { data } = await api(`/api/issues/${issueId}`);
  return data;
}

describe("Issue Processing Integration Tests", () => {
  let serverAvailable = false;

  beforeAll(async () => {
    const { ok } = await api("/api/issues");
    serverAvailable = ok;
    if (!serverAvailable) {
      console.log("Server not running - skipping integration tests");
    }
  });

  describe("POST /api/issues", () => {
    it("creates issue and returns pending status", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_create_001",
          type: "refund_request",
          transactionId: "txn_5521",
          customerId: "cust_042",
          amountCents: 5000,
          metadata: { reason: "changed_mind", daysSincePurchase: 5 },
        }),
      });

      expect(status).toBe(201);
      expect(data.issue.status).toBe("pending");
      expect(data.jobId).toBeDefined();
    });

    it("returns existing issue if ID already exists (idempotency)", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_create_001",
          type: "refund_request",
          transactionId: "txn_5521",
          customerId: "cust_042",
          amountCents: 5000,
          metadata: { reason: "changed_mind", daysSincePurchase: 5 },
        }),
      });

      expect(status).toBe(200);
      expect(data.issue.id).toBe("test_create_001");
    });
  });

  describe("GET /api/issues", () => {
    it("returns list of issues", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues");

      expect(status).toBe(200);
      expect(Array.isArray(data)).toBe(true);
    });

    it("filters by status", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues?status=pending");

      expect(status).toBe(200);
      expect(Array.isArray(data)).toBe(true);
      for (const issue of data) {
        expect(issue.status).toBe("pending");
      }
    });

    it("filters by type", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues?type=refund_request");

      expect(status).toBe(200);
      expect(Array.isArray(data)).toBe(true);
      for (const issue of data) {
        expect(issue.type).toBe("refund_request");
      }
    });
  });

  describe("GET /api/issues/:id", () => {
    it("returns issue with full context", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues/test_create_001");

      expect(status).toBe(200);
      expect(data.issue).toBeDefined();
      expect(data.customer).toBeDefined();
      expect(data.transaction).toBeDefined();
      expect(data.statusHistory).toBeDefined();
    });

    it("returns 404 for non-existent issue", async () => {
      if (!serverAvailable) return;

      const { status } = await api("/api/issues/non_existent_id");

      expect(status).toBe(404);
    });
  });

  describe("Issue Processing Flow", () => {
    it("processes issue and reaches terminal state", async () => {
      if (!serverAvailable) return;

      const { status, data } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_flow_001",
          type: "refund_request",
          transactionId: "txn_5521",
          customerId: "cust_042",
          amountCents: 2500,
          metadata: { reason: "changed_mind", daysSincePurchase: 3 },
        }),
      });

      expect([200, 201]).toContain(status);

      const result = await waitForStatus(
        "test_flow_001",
        ["resolved", "awaiting_review", "escalated"],
        60000
      );

      expect(["resolved", "awaiting_review", "escalated"]).toContain(result.issue?.status);
      expect(result.decisions?.length).toBeGreaterThan(0);
      expect(result.decisions?.[0]?.action).toBeDefined();
      expect(result.decisions?.[0]?.confidence).toBeDefined();
    });
  });

  describe("Human Review Flow", () => {
    it("allows human to approve awaiting_review issue", async () => {
      if (!serverAvailable) return;

      const createRes = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_review_001",
          type: "dispute",
          transactionId: "txn_7234",
          customerId: "cust_091",
          amountCents: 15000,
          metadata: { reason: "item_not_received", daysSincePurchase: 10 },
        }),
      });

      expect([200, 201]).toContain(createRes.status);

      const processed = await waitForStatus(
        "test_review_001",
        ["resolved", "awaiting_review", "escalated"],
        60000
      );

      if (processed.issue?.status === "awaiting_review") {
        const { status, data } = await api("/api/issues/test_review_001/review", {
          method: "POST",
          body: JSON.stringify({ approved: true }),
        });

        expect(status).toBe(200);
        expect(data.newStatus).toBe("resolved");
      }
    });

    it("allows human to decide on escalated issue", async () => {
      if (!serverAvailable) return;

      const createRes = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_escalated_001",
          type: "dispute",
          transactionId: "txn_8891",
          customerId: "cust_103",
          amountCents: 50000,
          metadata: { reason: "unauthorized", daysSincePurchase: 45 },
        }),
      });

      expect([200, 201]).toContain(createRes.status);

      const processed = await waitForStatus(
        "test_escalated_001",
        ["resolved", "awaiting_review", "escalated"],
        60000
      );

      if (processed.issue?.status === "escalated") {
        const { status, data } = await api("/api/issues/test_escalated_001/review", {
          method: "POST",
          body: JSON.stringify({ action: "deny", reasoning: "Fraud suspected" }),
        });

        expect(status).toBe(200);
        expect(data.newStatus).toBe("resolved");
      }
    });

    it("rejects review on non-reviewable issue", async () => {
      if (!serverAvailable) return;

      const details = await api("/api/issues/test_create_001");

      if (details.data?.issue?.status === "pending" || details.data?.issue?.status === "processing") {
        const { status } = await api("/api/issues/test_create_001/review", {
          method: "POST",
          body: JSON.stringify({ approved: true }),
        });

        expect(status).toBe(400);
      }
    });
  });

  describe("Idempotency", () => {
    it("resubmitting resolved issue returns existing without reprocessing", async () => {
      if (!serverAvailable) return;

      await waitForStatus("test_flow_001", ["resolved", "awaiting_review", "escalated"], 60000);

      const { data: before } = await api("/api/issues/test_flow_001");
      const decisionCountBefore = before.decisions?.length || 0;

      const { status } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_flow_001",
          type: "refund_request",
          transactionId: "txn_5521",
          customerId: "cust_042",
          amountCents: 2500,
          metadata: { reason: "changed_mind", daysSincePurchase: 3 },
        }),
      });

      expect(status).toBe(200);

      const { data: after } = await api("/api/issues/test_flow_001");
      expect(after.decisions?.length).toBe(decisionCountBefore);
    });
  });

  describe("Validation", () => {
    it("rejects invalid issue type", async () => {
      if (!serverAvailable) return;

      const { status } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          id: "test_invalid_001",
          type: "invalid_type",
          transactionId: "txn_5521",
          customerId: "cust_042",
          amountCents: 1000,
          metadata: {},
        }),
      });

      expect(status).toBe(400);
    });

    it("rejects missing required fields", async () => {
      if (!serverAvailable) return;

      const { status } = await api("/api/issues", {
        method: "POST",
        body: JSON.stringify({
          type: "refund_request",
        }),
      });

      expect(status).toBe(400);
    });
  });
});
