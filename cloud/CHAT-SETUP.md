# Setting up the chat

The app's chat needs two accounts of yours: **Cloudflare**, which runs a small program (a *Worker*) that keeps
your AI key secret, and the **Anthropic Console**, which sells the AI's answers. Everything else in the app works
without this. You do it once, on a computer. Menu names come from both companies' guides on 2026-12-31 and can change.

What it costs: Cloudflare is free. Anthropic is prepaid: you buy at least **$5 USD** of credit and each question
uses a fraction of a cent. The chat stops by itself at **$2 USD a month** unless you choose another amount.

Never paste the AI key into the app, this repository or a chat with anyone, Claude included. It goes in one place: step 5.

## 1. Anthropic Console: account, credit, limit
1. Go to [platform.claude.com](https://platform.claude.com) and make an account. It's separate from claude.ai.
2. If you pay for Claude **Max**, **Ultra** or **Team**, look in claude.ai → **Settings** → **Billing** →
   **API credits** first: those plans can include monthly credit, so you may not need to buy any. Pro doesn't.
3. Otherwise open [Billing](https://platform.claude.com/spending/billing) and buy **$5** of credit. Leave
   **auto-reload** off, so it can never charge the card by itself.
4. Open [Spend limits](https://platform.claude.com/spending/spend-limits) → **Monthly spend limit** → set **$5**.
   This is the second guard: it holds even if the chat's own limit had a mistake in it.

## 2. Cloudflare: account
Make a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up). Skip anything that asks for a
website or a paid plan.

**The Apple Calendar link uses the same account.** If you've made it, skip this step. The two are separate Workers:
`pomegranate-calendar` and `pomegranate-chat`. Only the chat needs the steps below.

## 3. Make the Worker
1. **Workers & Pages** → **Create application** → **Start with Hello World!** → name it `pomegranate-chat` → **Deploy**.
2. **Edit code** → delete everything there → paste all of `cloud/chat-worker.js` → **Deploy**.

## 4. Give it somewhere to count the spending
1. In the main menu: **D1 SQL database** (Cloudflare's small free database) → **Create Database** → name it
   `pomegranate-chat` → **Create**. You don't add any tables; the Worker does that.
2. Back in the `pomegranate-chat` Worker: **Bindings** → **Add binding** → **D1 database**. Variable name `DB`
   (capitals), database `pomegranate-chat` → **Add binding**.

## 5. Add the secrets
First collect two things:
- **Your user id**: in Pomegranate, Settings → Sync, while signed in, next to "Your user id". (Or Firebase console →
  **Authentication** → **Users** → the **User UID** column.)
- **An AI key**: in the Anthropic Console, **API keys** → **Create key**, named `pomegranate-chat`. It's shown once,
  so keep that tab open until it's pasted.

Then in the Worker: **Settings** → **Variables and Secrets** → **Add**, once for each row:

| Type | Name | Value |
|---|---|---|
| Secret | `ANTHROPIC_API_KEY` | the AI key |
| Secret | `OWNER_UID` | your user id |
| Text | `MONTHLY_LIMIT_USD` | `2`, or the monthly amount you want in US dollars |

Press **Deploy**.

## 6. Connect the app
Copy the Worker's address (`https://pomegranate-chat.NAME.workers.dev`). It isn't secret. Give it to Claude, or put it
in `CHAT_HOST` at the top of `chat.js` yourself. Then publish the site.

## If something is wrong
- **"The chat isn't set up properly yet"**: a name in step 4 or 5 is misspelled, the key was deleted in the Console,
  or the app is open at an address that isn't in `ORIGINS` in the Worker.
- **"Only set up for the owner's account"**: `OWNER_UID` isn't the id of the account you're signed in with.
- **"Run out of credit"**: buy more in the Console.
- **You think the key leaked**: Console → **API keys** → delete it. The chat stops at once. Make a new key and
  replace `ANTHROPIC_API_KEY`.
- **Turn the chat off for good**: delete the key, then the `pomegranate-chat` Worker and database.

## How the monthly limit works
Before each request the Worker sets aside the most it could cost, and puts back what wasn't used once Claude reports
the real usage. So it stops up to about 1.5 cents early and doesn't pass the limit, even with two devices asking at
once. It starts again on the 1st, at midnight UTC. To change it, edit `MONTHLY_LIMIT_USD`.

To change the AI model, edit `MODEL` at the top of `chat-worker.js` and paste the file again. Bigger models cost 20 to
40 times more, so the same limit covers far fewer questions.

## What is sent
Your messages, and only what a question needs: tasks, plans, project steps, focus totals or habits. The journal and
budget are never sent unless you switch each one on in the chat. It goes through your Worker to Anthropic. The Worker
stores only the month's cost and a per-minute count, and it can't change anything in the app: every change is made by
the app itself, after you press Approve.

Tests, with made-up data and a stand-in for Claude (they cost nothing): `node chat.test.mjs` in this folder, and
`chat-tests.html` from a local server.
