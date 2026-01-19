import { db } from "@/lib/db";
import { issues, statusHistory } from "@/lib/db/schema";
import { createIssueSchema, listIssuesQuerySchema } from "@/lib/validations/issues";
import { getQueueClient, QUEUES, DEFAULT_JOB_OPTIONS } from "@/lib/queue/client";
import { eq, and } from "drizzle-orm";
import { NextRequest } from "next/server";

function generateIssueId(): string {
  const num = Math.floor(Math.random() * 900000) + 100000;
  return `iss_${num}`;
}

// POST /api/issues - Create a new issue
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = createIssueSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { type, transactionId, customerId, amountCents, metadata } = parsed.data;
    const id = generateIssueId();
    const now = new Date();

    // Insert issue
    const [issue] = await db
      .insert(issues)
      .values({
        id,
        type,
        status: "pending",
        customerId,
        transactionId,
        amountCents,
        metadata,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    // Insert initial status history
    await db.insert(statusHistory).values({
      issueId: id,
      fromStatus: null,
      toStatus: "pending",
      changedBy: "system",
    });

    // Enqueue for background processing
    const boss = await getQueueClient();
    await boss.send(
      QUEUES.PROCESS_ISSUE,
      { issueId: id },
      {
        ...DEFAULT_JOB_OPTIONS,
        singletonKey: id, // Idempotency: same issue can't be queued twice
      }
    );

    return Response.json(issue, { status: 201 });
  } catch (error) {
    console.error("Error creating issue:", error);
    return Response.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// GET /api/issues - List issues with optional filtering
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const query = {
      status: searchParams.get("status") ?? undefined,
      type: searchParams.get("type") ?? undefined,
    };

    const parsed = listIssuesQuerySchema.safeParse(query);
    if (!parsed.success) {
      return Response.json(
        { error: "Invalid query parameters", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { status, type } = parsed.data;

    // Build conditions
    const conditions = [];
    if (status) {
      conditions.push(eq(issues.status, status));
    }
    if (type) {
      conditions.push(eq(issues.type, type));
    }

    const result = await db
      .select()
      .from(issues)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(issues.createdAt);

    return Response.json(result);
  } catch (error) {
    console.error("Error listing issues:", error);
    return Response.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
