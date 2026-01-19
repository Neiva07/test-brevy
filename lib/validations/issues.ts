import { z } from "zod";

const declineMetadataSchema = z.object({
  errorCode: z.string(),
  autoRetryCount: z.number().int().optional(),
  isRecurring: z.boolean().optional(),
});

const missedInstallmentMetadataSchema = z.object({
  installmentNumber: z.number().int().positive(),
  daysOverdue: z.number().int().nonnegative(),
});

const disputeMetadataSchema = z.object({
  reason: z.string(),
  daysSincePurchase: z.number().int().nonnegative(),
});

const refundRequestMetadataSchema = z.object({
  reason: z.string(),
  daysSincePurchase: z.number().int().nonnegative(),
});

export const createIssueSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("decline"),
    transactionId: z.string().min(1),
    customerId: z.string().min(1),
    amountCents: z.number().int().positive(),
    metadata: declineMetadataSchema,
  }),
  z.object({
    type: z.literal("missed_installment"),
    transactionId: z.string().min(1),
    customerId: z.string().min(1),
    amountCents: z.number().int().positive(),
    metadata: missedInstallmentMetadataSchema,
  }),
  z.object({
    type: z.literal("dispute"),
    transactionId: z.string().min(1),
    customerId: z.string().min(1),
    amountCents: z.number().int().positive(),
    metadata: disputeMetadataSchema,
  }),
  z.object({
    type: z.literal("refund_request"),
    transactionId: z.string().min(1),
    customerId: z.string().min(1),
    amountCents: z.number().int().positive(),
    metadata: refundRequestMetadataSchema,
  }),
]);

export type CreateIssueInput = z.infer<typeof createIssueSchema>;

export const listIssuesQuerySchema = z.object({
  status: z
    .enum(["pending", "processing", "awaiting_review", "resolved", "escalated"])
    .optional(),
  type: z
    .enum(["decline", "missed_installment", "dispute", "refund_request"])
    .optional(),
});

export type ListIssuesQuery = z.infer<typeof listIssuesQuerySchema>;

const agentActionSchema = z.enum([
  "refund",
  "deny",
  "retry_payment",
  "request_payment_method",
  "cancel",
  "pause_plan",
]);

export const reviewAwaitingSchema = z
  .object({
    approved: z.boolean(),
    correctAction: agentActionSchema.optional(),
    reasoning: z.string().optional(),
  })
  .refine(
    (data) => {
      if (!data.approved) {
        return data.correctAction !== undefined && data.reasoning !== undefined;
      }
      return true;
    },
    {
      message:
        "When approved is false, correctAction and reasoning are required",
    }
  );

export type ReviewAwaitingInput = z.infer<typeof reviewAwaitingSchema>;

export const reviewEscalatedSchema = z.object({
  action: agentActionSchema,
  reasoning: z.string().optional(),
});

export type ReviewEscalatedInput = z.infer<typeof reviewEscalatedSchema>;

export const reviewIssueSchema = z.union([
  reviewAwaitingSchema,
  reviewEscalatedSchema,
]);

export type ReviewIssueInput = z.infer<typeof reviewIssueSchema>;
