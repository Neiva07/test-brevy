import "dotenv/config";
import issuesData from "../data/payment_issues.json";

const BASE_URL = process.env.API_URL || "http://localhost:3005";

interface PaymentIssue {
  id: string;
  type: string;
  transaction_id: string;
  customer_id: string;
  amount?: number;
  amount_due?: number;
  error_code?: string;
  auto_retry_count?: number;
  is_recurring?: boolean;
  installment_number?: number;
  installments_total?: number;
  days_overdue?: number;
  reason?: string;
  days_since_purchase?: number;
  installment_plan?: boolean;
  installments_paid?: number;
}

function transformIssue(issue: PaymentIssue) {
  const amountCents = Math.round((issue.amount ?? issue.amount_due ?? 0) * 100);

  let metadata: Record<string, unknown> = {};

  switch (issue.type) {
    case "decline":
      metadata = {
        errorCode: issue.error_code,
        autoRetryCount: issue.auto_retry_count ?? 0,
        isRecurring: issue.is_recurring ?? false,
      };
      break;
    case "missed_installment":
      metadata = {
        installmentNumber: issue.installment_number,
        daysOverdue: issue.days_overdue,
      };
      break;
    case "dispute":
      metadata = {
        reason: issue.reason,
        daysSincePurchase: issue.days_since_purchase,
      };
      break;
    case "refund_request":
      metadata = {
        reason: issue.reason,
        daysSincePurchase: issue.days_since_purchase,
      };
      break;
  }

  return {
    id: issue.id,
    type: issue.type,
    transactionId: issue.transaction_id,
    customerId: issue.customer_id,
    amountCents,
    metadata,
  };
}

async function submitIssue(issue: PaymentIssue) {
  const payload = transformIssue(issue);

  const res = await fetch(`${BASE_URL}/api/issues`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  return { status: res.status, data };
}

async function getIssueDetails(issueId: string) {
  const res = await fetch(`${BASE_URL}/api/issues/${issueId}`);
  const data = await res.json();
  return data;
}

async function waitForProcessing(issueId: string, maxWaitMs = 30000) {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const details = await getIssueDetails(issueId);
    const status = details.issue?.status;

    if (status && status !== "pending" && status !== "processing") {
      return details;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return await getIssueDetails(issueId);
}

async function main() {
  console.log("=".repeat(70));
  console.log("SUBMITTING 5 PAYMENT ISSUES FOR PROCESSING");
  console.log("=".repeat(70));
  console.log();

  const results = [];

  for (const issue of issuesData as PaymentIssue[]) {
    console.log(`\n[${ issue.id }] Submitting ${issue.type}...`);

    const { status, data } = await submitIssue(issue);

    if (status !== 201) {
      console.log(`  ❌ Failed to submit: ${JSON.stringify(data)}`);
      continue;
    }

    console.log(`  ✓ Created: ${data.issue.id} (job: ${data.jobId})`);
    console.log(`  ⏳ Waiting for processing...`);

    const details = await waitForProcessing(data.issue.id);
    const decision = details.decisions?.[0];

    results.push({
      originalId: issue.id,
      issueId: data.issue.id,
      type: issue.type,
      amount: issue.amount ?? issue.amount_due,
      status: details.issue?.status,
      action: decision?.action,
      confidence: decision?.confidence,
      reasoning: decision?.reasoning,
    });

    console.log(`  📋 Status: ${details.issue?.status}`);
    if (decision) {
      console.log(`  🤖 Action: ${decision.action} (${decision.confidence}% confidence)`);
      console.log(`  💭 Reasoning: ${decision.reasoning?.substring(0, 100)}...`);
    }
  }

  console.log("\n");
  console.log("=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));
  console.log();
  console.log("| Issue | Type | Amount | Status | Action | Confidence |");
  console.log("|-------|------|--------|--------|--------|------------|");

  for (const r of results) {
    console.log(
      `| ${r.originalId} | ${r.type} | $${r.amount?.toFixed(2)} | ${r.status} | ${r.action ?? "N/A"} | ${r.confidence ?? "N/A"}% |`
    );
  }

  console.log();
  console.log("Routing breakdown:");
  const resolved = results.filter((r) => r.status === "resolved").length;
  const awaiting = results.filter((r) => r.status === "awaiting_review").length;
  const escalated = results.filter((r) => r.status === "escalated").length;
  console.log(`  - Auto-resolved (≥90%): ${resolved}`);
  console.log(`  - Awaiting review (70-89%): ${awaiting}`);
  console.log(`  - Escalated (<70%): ${escalated}`);
}

main().catch(console.error);
