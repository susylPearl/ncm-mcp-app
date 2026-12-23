# NCM MCP server

An [MCP](https://modelcontextprotocol.io) server for the [Nepal Can Move](https://nepalcanmove.com) (NCM) logistics API.
It lets Claude (or any MCP client) look up branches and delivery charges, create delivery orders and pickup tickets,
and track orders.

This repo also contains [`order-app/`](order-app/), a separate phone web app that creates NCM orders from a photo
of an order sheet. See [order-app/README.md](order-app/README.md).

## Tools

| Tool | What it does | Changes data |
|---|---|---|
| `list_branches` | Lists NCM branches (name, code, phone, address, areas covered). Optional `search` filters by name, code, address or area. | No |
| `get_delivery_charge` | Delivery charge between two branches for a delivery type (default Door2Door). | No |
| `create_order` | Creates a delivery order: receiver, phone(s), address, pickup and destination branch, COD amount, package, weight (default 1 kg), delivery type (default Door2Door). | **Yes** |
| `create_ticket` | Creates a support ticket (`General`, `Order Processing`, `Return`, `Pickup`). Pickup tickets need a `branch`. | **Yes** |
| `get_order` | Full details of an order, including its last status. | No |
| `get_order_status` | Status history of an order, latest first. | No |
| `get_order_comments` | Comments posted on an order. | No |

Branch names must match `list_branches` exactly. In production, `create_order` and `create_ticket` create real orders
and pickup requests, so the tool descriptions tell the model to confirm with the user first.

## Requirements

- Node.js 18 or later
- An NCM vendor API token (from the NCM vendor portal)

## Setup

```
git clone https://github.com/susylPearl/ncm-mcp.git
cd ncm-mcp
npm install
```

### Configuration

| Variable | Meaning |
|---|---|
| `NCM_API_TOKEN` | Your NCM API token. Needed for every tool except `list_branches`. |
| `NCM_ENV` | `demo` (default, uses demo.nepalcanmove.com) or `production` (portal.nepalcanmove.com). |

Start with `demo` to try things out; switch to `production` when you want real orders.

### Add to Claude Code

```
claude mcp add ncm -e NCM_API_TOKEN=your-token -e NCM_ENV=production -- node /full/path/to/ncm-mcp/index.js
```

Then run `/mcp` (or reload the window) to connect.

### Add to Claude Desktop or another MCP client

Add this to the client's MCP config (for Claude Desktop: `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ncm": {
      "command": "node",
      "args": ["/full/path/to/ncm-mcp/index.js"],
      "env": {
        "NCM_API_TOKEN": "your-token",
        "NCM_ENV": "production"
      }
    }
  }
}
```

Keep your token out of the repo: put it only in your client's config.

## Shop rules for Claude

[CLAUDE.md](CLAUDE.md) holds the shop's ordering rules for Claude Code sessions in this folder: pickup branch,
always adding the NCM delivery charge to COD, confirming orders in a table before creating them, and sending a pickup
ticket when a batch has 5 or more orders. The pickup phone and address go in `CLAUDE.local.md`, which is gitignored.
Create it yourself:

```markdown
- Pickup phone: 98XXXXXXXX
- Pickup address: your pickup address
```

## Development

After editing `index.js`, check it with `node --check index.js`, then reconnect the server in your client
(`/mcp` in Claude Code) so the changes take effect.
