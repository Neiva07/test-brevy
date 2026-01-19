import { db } from "@/lib/db";
import { issues, statusHistory, decisions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { processIssueWithAI, AgentDecision } from "@/lib/agents";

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
  const issue = await db.query.issues.findFirst({
    where: eq(issues.id, issueId),
    columns: { status: true },
  });

  if (!issue) {
    throw new Error(`Issue not found: ${issueId}`);
  }

  const oldStatus = issue.status;

  await db
    .update(issues)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(issues.id, issueId));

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

  const issue = await db.query.issues.findFirst({
    where: eq(issues.id, issueId),
  });

  if (!issue) {
    throw new Error(`Issue not found: ${issueId}`);
  }

  const terminalStates = ["resolved", "escalated", "awaiting_review"];
  if (terminalStates.includes(issue.status)) {
    console.log(`Issue ${issueId} already in terminal state: ${issue.status}, skipping`);
    return;
  }

  await updateIssueStatus(issueId, "processing", "worker");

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

  await storeDecision(issueId, decision);

  // Route based on confidence: ≥90% resolved, 70-89% awaiting_review, <70% escalated
  if (decision.confidence >= 90) {
    console.log(`Auto-executing action "${decision.action}" (${decision.confidence}% confidence)`);
    await updateIssueStatus(issueId, "resolved", "ai_agent");
    console.log(`Action "${decision.action}" executed automatically`);
  } else if (decision.confidence >= 70) {
    console.log(`Executing action "${decision.action}" with human review flag (${decision.confidence}% confidence)`);
    await updateIssueStatus(issueId, "awaiting_review", "ai_agent");
    console.log(`Action "${decision.action}" executed, awaiting human review confirmation`);
  } else {
    console.log(`Escalating to human (${decision.confidence}% confidence) - human must decide before any action`);
    await updateIssueStatus(issueId, "escalated", "ai_agent");
  }

  console.log(`Issue ${issueId} processed successfully`);
}

export async function processHumanReview(
  issueId: string,
  input: HumanReviewInput
): Promise<{ success: boolean; message: string; newStatus: string }> {
  console.log(`Processing human review for issue: ${issueId}`, input);

  if (input.type === "awaiting_review") {
    if (input.approved) {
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
      await db.insert(decisions).values({
        issueId,
        decisionType: "human_review",
        action: input.correctAction!,
        confidence: null,
        reasoning: input.reasoning!,
        humanAgrees: false,
      });

      await updateIssueStatus(issueId, "escalated", "human");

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

    await updateIssueStatus(issueId, "resolved", "human");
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
