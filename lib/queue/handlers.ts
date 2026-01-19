import { db } from "@/lib/db";
import { issues, statusHistory, decisions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { processIssueWithAI, AgentDecision } from "@/lib/agents";

// Types for human review
export type HumanReviewAwaitingInput = {
  type: "awaiting_review";
  approved: boolean;
  correctAction?: string;
  reasoning?: string;
  aiRecommendedAction?: string | null;
};

export type HumanReviewEscalatedInput = {
  type: "escalated";
  action: string;
  reasoning?: string;
  aiRecommendedAction?: string | null;
};

export type HumanReviewInput = HumanReviewAwaitingInput | HumanReviewEscalatedInput;

export type ProcessIssuePayload = {
  issueId: string;
};

export async function updateIssueStatus(
  issueId: string,
  newStatus: string,
  changedBy: string = "system"
): Promise<void> {
  // Get current status
  const issue = await db.query.issues.findFirst({
    where: eq(issues.id, issueId),
    columns: { status: true },
  });

  if (!issue) {
    throw new Error(`Issue not found: ${issueId}`);
  }

  const oldStatus = issue.status;

  // Update issue status
  await db
    .update(issues)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(issues.id, issueId));

  // Record in status history
  await db.insert(statusHistory).values({
    issueId,
    fromStatus: oldStatus,
    toStatus: newStatus,
    changedBy,
  });
}

async function storeDecision(
  issueId: string,
  decision: AgentDecision,
  decisionType: "ai_recommendation" | "human_review" = "ai_recommendation"
): Promise<void> {
  await db.insert(decisions).values({
    issueId,
    decisionType,
    action: decision.action,
    confidence: decision.confidence,
    reasoning: decision.reasoning,
    humanAgrees: null,
  });
}

export async function processIssue(issueId: string): Promise<void> {
  console.log(`Processing issue: ${issueId}`);

  // Update status to "processing"
  await updateIssueStatus(issueId, "processing", "worker");

  // Fetch issue with related data
  const issue = await db.query.issues.findFirst({
    where: eq(issues.id, issueId),
  });

  if (!issue) {
    throw new Error(`Issue not found: ${issueId}`);
  }

  // Call AI agent to analyze the issue
  // Agent will use tools to fetch customer and transaction data as needed
  console.log(`Calling AI agent for issue: ${issueId}`);
  const decision = await processIssueWithAI({
    issueId: issue.id,
    issueType: issue.type,
    amountCents: issue.amountCents,
    customerId: issue.customerId,
    transactionId: issue.transactionId,
    metadata: issue.metadata as Record<string, unknown>,
  });

  console.log(`AI decision for ${issueId}:`, decision);

  // Store the AI decision
  await storeDecision(issueId, decision);

  // Route based on confidence (3-tier system per spec)
  // >= 90%: Auto-execute, fully resolved
  // 70-89%: Execute but flag for async human review
  // < 70%: No action taken, human decides first
  if (decision.confidence >= 90) {
    // Tier 1: High confidence - auto-execute and resolve
    console.log(`Auto-executing action "${decision.action}" (${decision.confidence}% confidence)`);
    await updateIssueStatus(issueId, "resolved", "ai_agent");

    // TODO: In a real system, we would execute the actual action here:
    // - refund: trigger refund process
    // - deny: send denial notification
    // - retry_payment: queue payment retry
    // - request_payment_method: send customer notification
    // - cancel: cancel transaction/subscription
    // - pause_plan: pause installment plan
    console.log(`Action "${decision.action}" executed automatically`);
  } else if (decision.confidence >= 70) {
    // Tier 2: Medium confidence - execute but flag for human review
    console.log(`Executing action "${decision.action}" with human review flag (${decision.confidence}% confidence)`);
    await updateIssueStatus(issueId, "awaiting_review", "ai_agent");

    // Execute the action (same as tier 1)
    console.log(`Action "${decision.action}" executed, awaiting human review confirmation`);
  } else {
    // Tier 3: Low confidence - no action, human decides first
    console.log(`Escalating to human (${decision.confidence}% confidence) - human must decide before any action`);
    await updateIssueStatus(issueId, "escalated", "ai_agent");
  }

  console.log(`Issue ${issueId} processed successfully`);
}

// Process human review decision
export async function processHumanReview(
  issueId: string,
  input: HumanReviewInput
): Promise<{ success: boolean; message: string; newStatus: string }> {
  console.log(`Processing human review for issue: ${issueId}`, input);

  if (input.type === "awaiting_review") {
    // Action was already executed, human is confirming or rejecting
    if (input.approved) {
      // Human agrees with AI's action
      await db.insert(decisions).values({
        issueId,
        decisionType: "human_review",
        action: input.aiRecommendedAction || "unknown",
        confidence: null,
        reasoning: input.reasoning || "Human approved AI decision",
        humanAgrees: true,
      });

      await updateIssueStatus(issueId, "resolved", "human");

      return {
        success: true,
        message: "Review recorded. Human approved the AI action.",
        newStatus: "resolved",
      };
    } else {
      // Human disagrees - action was wrong
      await db.insert(decisions).values({
        issueId,
        decisionType: "human_review",
        action: input.correctAction!,
        confidence: null,
        reasoning: input.reasoning!,
        humanAgrees: false,
      });

      // Move to escalated for correction
      await updateIssueStatus(issueId, "escalated", "human");

      // TODO: In a real system, queue the corrective action
      console.log(
        `Corrective action needed: ${input.correctAction} (original AI action was: ${input.aiRecommendedAction})`
      );

      return {
        success: true,
        message: `Review recorded. Human disagreed. Correct action: ${input.correctAction}. Issue escalated for correction.`,
        newStatus: "escalated",
      };
    }
  } else {
    // Escalated - human is deciding what action to take
    const humanAgrees = input.action === input.aiRecommendedAction;

    await db.insert(decisions).values({
      issueId,
      decisionType: "human_review",
      action: input.action,
      confidence: null,
      reasoning:
        input.reasoning ||
        (humanAgrees
          ? "Human agreed with AI recommendation"
          : "Human chose different action"),
      humanAgrees,
    });

    // Execute the human's decision
    await updateIssueStatus(issueId, "resolved", "human");

    // TODO: In a real system, execute the action here
    console.log(`Human decided action: ${input.action}`);

    return {
      success: true,
      message: `Human decision recorded: ${input.action}. ${
        humanAgrees ? "Agreed with AI." : "Chose different action than AI."
      }`,
      newStatus: "resolved",
    };
  }
}
