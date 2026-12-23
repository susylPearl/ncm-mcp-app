# NCM orders: how this shop works

This folder holds the `ncm` MCP server (index.js) for Nepal Can Move. Sessions here are mostly for creating delivery orders and pickup requests, often from a photo of a handwritten order sheet.

## Orders
- Pickup branch: `LUBHU`. Delivery type Door2Door, weight 1 kg, unless told otherwise.
- Find the destination branch with `list_branches` (search the town or area). If more than one branch could cover the address, pick the one whose name or covered areas match best and mention the alternative.
- **Always add NCM's delivery charge to the COD.** Look it up with `get_delivery_charge` (from `LUBHU` to the destination branch) and add it to the amount given, whether that is a handwritten total (often marked "dx") or a typed "COD: N".
- Put the items in `package` (e.g. "D cup bra x2 (36), cotton panty x3").
- Before calling `create_order`, show one table of all orders (receiver, phone, address, branch, package, items, delivery, cash to collect) and wait for a go-ahead. Ask about anything unreadable or doubtful (crossed-out digits, phone numbers that are not 10 digits, addresses in Nepali you cannot read) instead of guessing.

## Pickup request
After all orders in a batch are created, if the batch has **5 or more orders**, create a pickup ticket right away (the order go-ahead covers it):
- `ticket_type`: `Pickup`
- `branch`: `Tinkune` (always; NCM rejects LUBHU / Lubhu / LUBH1 for tickets)
- `message`: `<pickup phone>, No. of Packets: N, Address: <pickup address>` where N is the number of orders created; the pickup phone and address are in `CLAUDE.local.md` (not committed)

Fewer than 5 orders: no ticket.

## Report back
Finish with a table of every order: receiver, **order ID**, branch, delivery charge and cash to collect, plus the pickup ticket number if one was created. The order IDs get written on the parcels, so make them easy to read.

## Phone app
`order-app/` is a separate Cloudflare Worker web app (Gemini reads photos) that applies the same rules for the user's wife on her phone. Its rules live in `order-app/wrangler.toml` [vars] and `order-app/src/worker.js`; keep them in step with this file. See `order-app/README.md`.

## Changing the server
After editing index.js, run `node --check index.js`, then the user must reconnect `ncm` (`/mcp` or reload the window) before new tools work.
