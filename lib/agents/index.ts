import { query, createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { SYSTEM_PROMPT, buildIssuePrompt } from "./prompts";
import {
  executeGetCustomerProfile,
  executeGetShippingStatus,
  executeGetPaymentRetryInfo,
  executeGetInstallmentStatus,
  executeCheckRefundEligibility,
} from "./tools";
import { AgentDecision } from "./types";

export interface ProcessIssueInput {
  issueId: string;
  issueType: string;
  amountCents: number;
  customerId: string;
  transactionId: string;
  metadata: Record<string, unknown>;
}

// Create MCP server with our custom tools
function createIssueResolutionMcpServer() {
  return createSdkMcpServer({
    name: "issue-resolution-tools",
    version: "1.0.0",
    tools: [
      tool(
        "get_customer_profile",
        "Get customer profile including risk score, payment history, and lifetime value. Use this to assess customer trustworthiness.",
        { customer_id: z.string().describe("The customer ID (e.g., cust_042)") },
        async (args) => {
          try {
            const result = await executeGetCustomerProfile(args.customer_id);
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          } catch (error) {
            return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
          }
        }
      ),
      tool(
        "get_shipping_status",
        "Get shipping/delivery status for a transaction. Use this for disputes about items not received.",
        { transaction_id: z.string().describe("The transaction ID (e.g., txn_5521)") },
        async (args) => {
          try {
            const result = await executeGetShippingStatus(args.transaction_id);
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          } catch (error) {
            return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
          }
        }
      ),
      tool(
        "get_payment_retry_info",
        "Get payment retry history and failure details. Use this for declined payments.",
        {
          transaction_id: z.string().describe("The transaction ID"),
          issue_id: z.string().optional().describe("The issue ID to get retry count from metadata"),
        },
        async (args) => {
          try {
            const result = await executeGetPaymentRetryInfo(args.transaction_id, args.issue_id);
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          } catch (error) {
            return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
          }
        }
      ),
      tool(
        "get_installment_status",
        "Get installment plan details. Use this for missed installment issues.",
        { transaction_id: z.string().describe("The transaction ID") },
        async (args) => {
          try {
            const result = await executeGetInstallmentStatus(args.transaction_id);
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          } catch (error) {
            return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
          }
        }
      ),
      tool(
        "check_refund_eligibility",
        "Check if a transaction is eligible for refund based on time window and shipping status.",
        {
          transaction_id: z.string().describe("The transaction ID"),
          days_since_purchase: z.number().describe("Days since the purchase was made"),
        },
        async (args) => {
          try {
            const result = await executeCheckRefundEligibility(
              args.transaction_id,
              args.days_since_purchase
            );
            return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
          } catch (error) {
            return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
          }
        }
      ),
    ],
  });
}

export async function processIssueWithAI(
  input: ProcessIssueInput
): Promise<AgentDecision> {
  const prompt = buildIssuePrompt({
    issueId: input.issueId,
    issueType: input.issueType,
    amountDollars: input.amountCents / 100,
    customerId: input.customerId,
    transactionId: input.transactionId,
    metadata: input.metadata,
  });

  let responseText = "";

  // Create the MCP server with our tools
  const mcpServer = createIssueResolutionMcpServer();

  // Use the Agent SDK to query Claude with tools via MCP
  for await (const message of query({
    prompt,
    options: {
      systemPrompt: SYSTEM_PROMPT,
      mcpServers: {
        "issue-resolution-tools": mcpServer,
      },
      maxTurns: 10, // Allow multiple turns for tool use
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
    },
  })) {
    // Collect the assistant's text response
    if (message.type === "assistant" && message.message?.content) {
      for (const block of message.message.content) {
        if ("text" in block) {
          responseText += block.text;
        }
      }
    }

    // Log tool progress for debugging
    if (message.type === "tool_progress") {
      console.log(`Tool in progress: ${message.tool_name}`);
    }
  }

  // Parse the JSON response
  const decision = parseAgentResponse(responseText);
  return decision;
}

function parseAgentResponse(text: string): AgentDecision {
  // Try to extract JSON from the response (may be in code block)
  const jsonMatch =
    text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/\{[\s\S]*\}/);

  const jsonString = jsonMatch ? jsonMatch[1] || jsonMatch[0] : null;

  if (!jsonString) {
    console.error("No JSON found in agent response:", text);
    return {
      action: "deny",
      confidence: 0,
      reasoning:
        "Failed to parse agent response. Defaulting to deny with zero confidence for human review.",
    };
  }

  try {
    const parsed = JSON.parse(jsonString);

    // Validate the response structure
    const validActions = [
      "refund",
      "deny",
      "retry_payment",
      "request_payment_method",
      "cancel",
      "pause_plan",
    ];

    if (!validActions.includes(parsed.action)) {
      throw new Error(`Invalid action: ${parsed.action}`);
    }

    if (
      typeof parsed.confidence !== "number" ||
      parsed.confidence < 0 ||
      parsed.confidence > 100
    ) {
      throw new Error(`Invalid confidence: ${parsed.confidence}`);
    }

    if (typeof parsed.reasoning !== "string") {
      throw new Error("Missing reasoning");
    }

    return {
      action: parsed.action,
      confidence: parsed.confidence,
      reasoning: parsed.reasoning,
    };
  } catch (error) {
    console.error("Failed to parse agent response:", error, text);
    return {
      action: "deny",
      confidence: 0,
      reasoning: `Failed to parse agent response: ${error}. Defaulting to deny with zero confidence for human review.`,
    };
  }
}

export type { AgentDecision } from "./types";
export type { AgentAction } from "./types";
