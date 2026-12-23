# NCM Orders: phone app

A small web app for creating Nepal Can Move orders from a photo of the order sheet.
It runs on Cloudflare Workers (free), reads photos with Google Gemini (free tier) and talks to the NCM API.

**What it does:** photo → orders on editable cards (branch matched, NCM delivery charge added to COD) →
Create → order IDs in large text. If 5 or more orders are created together, it also sends a pickup
ticket to NCM (branch Tinkune). Settings are in `wrangler.toml` under `[vars]`.

## One-time setup

You need: a free Google account (for Gemini), a free Cloudflare account, and your NCM API token
(the same one the `ncm` MCP server uses).

1. **Gemini key:** go to https://aistudio.google.com, sign in, choose **Get API key** → **Create API key**. Copy it.
2. **Open a terminal in this folder** (`ncm-mcp/order-app`) and run:
   ```
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
   `wrangler login` opens the browser to sign in to Cloudflare. `deploy` prints the app's address,
   like `https://ncm-orders.<your-name>.workers.dev`.
3. **Add the secrets** (each command asks you to paste the value; it is stored only in Cloudflare):
   ```
   npx wrangler secret put NCM_API_TOKEN
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put APP_PIN
   npx wrangler secret put PICKUP_PHONE
   npx wrangler secret put PICKUP_ADDRESS
   ```
   `PICKUP_PHONE` and `PICKUP_ADDRESS` go into the pickup ticket message; without them the app skips the ticket and says so.
   Use a PIN of at least 6 digits. Anyone with the address and the PIN can create orders on your NCM account.
4. **On the phone**, open the address in the browser and enter the PIN.
   - Android (Chrome): menu ⋮ → **Add to Home screen**.
   - iPhone (Safari): Share → **Add to Home Screen**.

## Using it
1. Tap **Add order photo**, take or choose the photo (several photos at once are fine).
2. Check every card. Yellow boxes list what the model was unsure about. Fix the name, phone, address,
   branch or item total if needed. The delivery charge comes from NCM; cash to collect = items + delivery.
3. Tap **Create N orders** and confirm. Each order ID appears in large text: write it on the parcel.
4. **Recent** (top right) lists the orders created on this phone.

Typed orders: **Type an order**, fill the card; the branch is suggested from the address.

## Changing things
- Edit `wrangler.toml` `[vars]` (pickup branch, ticket branch, minimum orders for a pickup ticket, Gemini model), then run `npx wrangler deploy` again.
- To change the pickup phone or address: `npx wrangler secret put PICKUP_PHONE` / `PICKUP_ADDRESS`.
- If Google retires the Gemini model, change `GEMINI_MODEL` to a current Flash model.
- To change the PIN: `npx wrangler secret put APP_PIN`.

## Testing on the computer
Copy `.dev.vars.example` to `.dev.vars`, fill in the values, run `npm run dev` and open http://localhost:8787.
This uses the real NCM account: creating orders here creates real orders.

## Privacy note
On Gemini's free tier, Google may use the photos (customer names, phones, addresses) to improve its products.
Switch to a paid Gemini key, or another model, if that is a concern.
