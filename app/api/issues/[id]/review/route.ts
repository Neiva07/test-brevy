import { db } from "@/lib/db";
import { issues, decisions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  reviewAwaitingSchema,
  reviewEscalatedSchema,
} from "@/lib/validations/issues";
import { processHumanReview } from "@/lib/queue/handlers";

type Params = { params: Promise<{ id: string }> };

// POST /api/issues/:id/review - Submit human review decision
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = await request.json();

    // Get the issue
    const issue = await db.query.issues.findFirst({
      where: eq(issues.id, id),
    });

    if (!issue) {
      return Response.json({ error: "Issue not found" }, { status: 404 });
    }

    // Check if issue is in a reviewable state
    if (issue.status !== "awaiting_review" && issue.status !== "escalated") {
      return Response.json(
        {
          error: `Issue is not reviewable. Current status: ${issue.status}. Must be 'awaiting_review' or 'escalated'.`,
        },
        { status: 400 }
      );
    }

    // Get the AI recommendation for this issue
    const aiDecision = await db.query.decisions.findFirst({
      where: eq(decisions.issueId, id),
      orderBy: (decisions, { desc }) => [desc(decisions.createdAt)],
    });

    // Validate based on current status
    if (issue.status === "awaiting_review") {
      // Action was already executed, human is approving/rejecting
      const parsed = reviewAwaitingSchema.safeParse(body);
      if (!parsed.success) {
        return Response.json(
          { error: "Invalid request", details: parsed.error.flatten() },
          { status: 400 }
        );
      }

      const result = await processHumanReview(id, {
        type: "awaiting_review",
        approved: parsed.data.approved,
        correctAction: parsed.data.correctAction,
        reasoning: parsed.data.reasoning,
        aiRecommendedAction: aiDecision?.action,
      });

      return Response.json(result);
    } else {
      // Escalated - no action taken, human is deciding
      const parsed = reviewEscalatedSchema.safeParse(body);
      if (!parsed.success) {
        return Response.json(
          { error: "Invalid request", details: parsed.error.flatten() },
          { status: 400 }
        );
      }

      const result = await processHumanReview(id, {
        type: "escalated",
        action: parsed.data.action,
        reasoning: parsed.data.reasoning,
        aiRecommendedAction: aiDecision?.action,
      });

      return Response.json(result);
    }
  } catch (error) {
    console.error("Error processing review:", error);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
