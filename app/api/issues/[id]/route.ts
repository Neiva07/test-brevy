import { db } from "@/lib/db";
import { issues, customers, transactions, statusHistory, decisions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

type Params = { params: Promise<{ id: string }> };

// GET /api/issues/:id - Get issue with full context
export async function GET(request: Request, { params }: Params) {
  try {
    const { id } = await params;

    // Get issue with relations
    const issue = await db.query.issues.findFirst({
      where: eq(issues.id, id),
    });

    if (!issue) {
      return Response.json(
        { error: "Issue not found" },
        { status: 404 }
      );
    }

    const [customer, transaction, history, issueDecisions] = await Promise.all([
      db.query.customers.findFirst({
        where: eq(customers.id, issue.customerId),
      }),
      db.query.transactions.findFirst({
        where: eq(transactions.id, issue.transactionId),
      }),
      db
        .select()
        .from(statusHistory)
        .where(eq(statusHistory.issueId, id))
        .orderBy(statusHistory.changedAt),
      db
        .select()
        .from(decisions)
        .where(eq(decisions.issueId, id))
        .orderBy(decisions.createdAt),
    ]);

    return Response.json({
      issue,
      customer,
      transaction,
      statusHistory: history,
      decisions: issueDecisions,
    });
  } catch (error) {
    console.error("Error fetching issue:", error);
    return Response.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
