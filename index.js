#!/usr/bin/env node
// MCP server for the Nepal Can Move (NCM) logistics API.
// Config (environment variables):
//   NCM_API_TOKEN  - your API token from the NCM vendor portal (required for order tools)
//   NCM_ENV        - "demo" (default) or "production"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL =
  (process.env.NCM_ENV || "demo").toLowerCase() === "production"
    ? "https://portal.nepalcanmove.com"
    : "https://demo.nepalcanmove.com";
const TOKEN = (process.env.NCM_API_TOKEN || "").trim();

async function ncm(method, path, { query, body } = {}) {
  const url = new URL(path, BASE_URL);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));

  const headers = { Accept: "application/json" };
  if (TOKEN) headers.Authorization = `Token ${TOKEN}`;
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = typeof data === "object" && data !== null ? JSON.stringify(data) : String(data);
    throw new Error(`NCM API ${method} ${path} failed (HTTP ${res.status}): ${msg.slice(0, 1000)}`);
  }
  return data;
}

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = (err) => ({ content: [{ type: "text", text: String(err.message || err) }], isError: true });
const wrap = (fn) => async (args) => {
  try {
    return ok(await fn(args));
  } catch (err) {
    return fail(err);
  }
};

const server = new McpServer({ name: "ncm", version: "1.0.0" });

server.registerTool(
  "list_branches",
  {
    title: "List NCM branches",
    description:
      "List Nepal Can Move branches (name, code, phone, areas covered). Use this to find valid branch names for create_order's pickup_branch and destination_branch. Optionally filter by text in the branch name, code or covered areas.",
    inputSchema: {
      search: z.string().optional().describe("Case-insensitive filter, e.g. 'butwal' or an area/tole name"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(async ({ search }) => {
    const branches = await ncm("GET", "/api/v2/branches");
    const q = (search || "").toLowerCase();
    return branches
      .filter(
        (b) =>
          !q ||
          [b.name, b.code, b.areas_covered, b.address].some((f) => String(f || "").toLowerCase().includes(q)),
      )
      .map(({ name, code, phone, address, branch_type, surcharge, areas_covered }) => ({
        name,
        code,
        phone,
        address,
        branch_type,
        surcharge,
        areas_covered,
      }));
  }),
);

// NCM's shipping-rate API names delivery types differently from order creation.
const RATE_TYPES = {
  Door2Door: "Pickup/Collect",
  Branch2Door: "Send",
  Door2Branch: "D2B",
  B2B: "B2B",
};

server.registerTool(
  "get_delivery_charge",
  {
    title: "Get NCM delivery charge",
    description:
      "Look up the delivery charge NCM will apply between two branches, before creating an order. Use it to add the delivery charge into create_order's cod_charge when the customer pays for delivery. Branch names must match list_branches exactly.",
    inputSchema: {
      pickup_branch: z.string().min(1).describe("NCM branch the parcel is sent from, e.g. 'LUBHU'"),
      destination_branch: z.string().min(1).describe("NCM branch that delivers to the receiver, e.g. 'POKHARA'"),
      delivery_type: z
        .enum(["Door2Door", "Branch2Door", "Door2Branch", "B2B"])
        .optional()
        .describe("Same values as create_order; defaults to Door2Door"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(({ pickup_branch, destination_branch, delivery_type }) =>
    ncm("GET", "/api/v1/shipping-rate", {
      query: {
        creation: pickup_branch,
        destination: destination_branch,
        type: RATE_TYPES[delivery_type ?? "Door2Door"],
      },
    }),
  ),
);

server.registerTool(
  "create_order",
  {
    title: "Create NCM delivery order",
    description:
      "Create a new delivery order in Nepal Can Move. This creates a real order (in production it will be picked up and delivered), so confirm the details with the user before calling. Branch names must match list_branches exactly.",
    inputSchema: {
      name: z.string().min(1).describe("Receiver's full name"),
      phone: z.string().min(1).describe("Receiver's primary phone number"),
      phone2: z.string().optional().describe("Receiver's secondary phone number"),
      cod_charge: z.number().min(0).describe("Cash to collect on delivery, in NPR (0 if prepaid)"),
      address: z.string().min(1).describe("Receiver's delivery address"),
      pickup_branch: z.string().min(1).describe("NCM branch the parcel is sent from (sent to NCM as 'fbranch')"),
      destination_branch: z.string().min(1).describe("NCM branch that delivers to the receiver (sent to NCM as 'branch')"),
      package: z.string().optional().describe("Package description, e.g. 'Shoes, 1 pair'"),
      vref_id: z.string().optional().describe("Your own reference / order number"),
      instruction: z.string().optional().describe("Delivery instructions for the rider"),
      delivery_type: z
        .enum(["Door2Door", "Branch2Door", "Door2Branch", "B2B"])
        .optional()
        .describe("Defaults to Door2Door"),
      weight: z.number().positive().optional().describe("Weight in kg (defaults to 1)"),
    },
  },
  wrap(async (a) => {
    const body = {
      name: a.name,
      phone: a.phone,
      phone2: a.phone2 ?? "",
      cod_charge: a.cod_charge.toFixed(2),
      address: a.address,
      fbranch: a.pickup_branch,
      branch: a.destination_branch,
      package: a.package ?? "",
      vref_id: a.vref_id ?? "",
      instruction: a.instruction ?? "",
      delivery_type: a.delivery_type ?? "Door2Door",
      weight: String(a.weight ?? 1),
    };
    return ncm("POST", "/api/v1/order/create", { body });
  }),
);

server.registerTool(
  "create_ticket",
  {
    title: "Create NCM support ticket",
    description:
      "Create a support ticket with Nepal Can Move, e.g. a Pickup ticket asking NCM to collect parcels. This sends a real request to NCM, so confirm the details with the user before calling. For a Pickup ticket, branch is required and must be one of the vendor's assigned pickup branches; a good message is 'phone, No. of Packets: N, Address: ...'.",
    inputSchema: {
      ticket_type: z
        .enum(["General", "Order Processing", "Return", "Pickup"])
        .describe("General, Order Processing, Return (return/refund) or Pickup (pickup scheduling or issues)"),
      message: z.string().min(1).max(500).describe("Description of the request, at most 500 characters"),
      branch: z.string().optional().describe("Pickup branch as NCM's ticket form names it, e.g. 'Tinkune'. Required when ticket_type is Pickup"),
    },
  },
  wrap(async ({ ticket_type, message, branch }) => {
    if (ticket_type === "Pickup" && !branch) throw new Error("branch is required for a Pickup ticket");
    const body = { ticket_type, message };
    if (branch) body.branch = branch;
    return ncm("POST", "/api/v2/vendor/ticket/create/new", { body });
  }),
);

server.registerTool(
  "get_order",
  {
    title: "Get NCM order details",
    description: "Get full details of a Nepal Can Move order, including its last delivery status.",
    inputSchema: { order_id: z.union([z.string(), z.number()]).describe("NCM order ID") },
    annotations: { readOnlyHint: true },
  },
  wrap(({ order_id }) => ncm("GET", "/api/v1/order", { query: { id: order_id } })),
);

server.registerTool(
  "get_order_status",
  {
    title: "Get NCM order status history",
    description: "Get the status history of a Nepal Can Move order (latest status first).",
    inputSchema: { order_id: z.union([z.string(), z.number()]).describe("NCM order ID") },
    annotations: { readOnlyHint: true },
  },
  wrap(({ order_id }) => ncm("GET", "/api/v1/order/status", { query: { id: order_id } })),
);

server.registerTool(
  "get_order_comments",
  {
    title: "Get NCM order comments",
    description: "Get the comments NCM staff and you have posted on an order.",
    inputSchema: { order_id: z.union([z.string(), z.number()]).describe("NCM order ID") },
    annotations: { readOnlyHint: true },
  },
  wrap(({ order_id }) => ncm("GET", "/api/v1/order/comment", { query: { id: order_id } })),
);

await server.connect(new StdioServerTransport());
console.error(`NCM MCP server running against ${BASE_URL}${TOKEN ? "" : " (no NCM_API_TOKEN set)"}`);
