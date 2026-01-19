// Resolution actions the agent can recommend
export type AgentAction =
  | "refund"                 // Issue refund to customer
  | "deny"                   // Deny the request/claim
  | "retry_payment"          // Retry the failed payment
  | "request_payment_method" // Ask customer for new payment method
  | "cancel"                 // Cancel the transaction/plan
  | "pause_plan";            // Pause installment plan

export interface AgentDecision {
  action: AgentAction;
  confidence: number; // 0-100, >=70 means auto-execute, <70 means escalate for human review
  reasoning: string;
}

export interface IssueContext {
  issue: {
    id: string;
    type: string;
    amountCents: number;
    metadata: Record<string, unknown>;
    createdAt: Date;
  };
  customer: {
    id: string;
    name: string;
    lifetimeSpendCents: number;
    riskScore: string;
    disputesFiled: number;
    disputesWon: number;
    successfulPayments: number;
    failedPayments: number;
  };
  transaction: {
    id: string;
    merchant: string;
    amountCents: number;
    status: string;
    failureReason?: string | null;
    installmentPlan?: {
      totalInstallments: number;
      installmentsPaid: number;
    } | null;
    shipping?: {
      status: string;
      trackingNumber?: string;
      estimatedDelivery?: string;
    } | null;
  };
}
