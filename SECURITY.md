# 🛡️ Security & Privacy

Discord Cloud is an MCP server for Discord bot integration, deployed on Cloudflare Workers. This document explains how your data is handled and how to secure your deployment.

---

## 🔒 REQUIRED: Set an Access Key

**The `/mcp` and `/sse` endpoints expose your bot's full tool surface — sending/reading messages, webhooks, moderation, all as your bot.** Set the `MCP_KEY` secret or those endpoints are open to anyone who learns your worker URL (they leak easily — screenshots, chat logs). Without the key, someone with the URL drives your bot using the token your worker already holds; they never need your bot token.

```bash
wrangler secret put MCP_KEY   # any long random string
```

Then send it on every MCP request as either:
- `Authorization: Bearer <MCP_KEY>`, or
- `?k=<MCP_KEY>` / `?key=<MCP_KEY>`  (for clients that can't set headers)

> **Migration note:** the gate is enforced *only when `MCP_KEY` is set*, so pulling this repo won't lock you out before you configure it — but an unset key means an **open bot.** Set the key and update your client to send it in the same change, or a live session locks out the moment you set it. `/health` stays open.

---

## 🔑 Key Security Features

### Your Bot, Your Worker

When you deploy Discord Cloud, it runs on **your own** Cloudflare account with **your own** Discord bot. You control the bot token, the worker, and what servers it can access.

> **What this means:** Your Discord bot is yours. The messages it reads, the servers it accesses—all controlled by your Discord application settings and your Cloudflare deployment. No shared bots, no shared access.

### Bot Token Security

Your Discord bot token is stored as a **Cloudflare environment secret**, never in code.

> **What this means:** The bot token is the key to your bot's identity. Storing it as an encrypted environment secret means it's never visible in your repository, even if your code is public.

### Scoped Permissions

Discord bots only have access to what you explicitly grant them. Configure your bot with **minimum necessary permissions**.

> **What this means:** If your bot only needs to read messages in specific channels, don't give it admin access. Principle of least privilege—only grant what's actually needed.

### No Message Storage

Discord Cloud processes commands in real-time. Messages are not logged, stored, or cached beyond the request lifecycle.

> **What this means:** When your bot reads a message to respond, that message isn't saved anywhere. No database of conversations, no history beyond what Discord itself maintains.

---

## 🔐 Best Practices

### Enable 2FA Everywhere

| Platform | Why It Matters |
|----------|----------------|
| **Discord** | Protects your bot application and developer portal |
| **Cloudflare** | Protects your worker deployment |
| **GitHub** | Protects your code if the repo is connected |

### Regenerate Compromised Tokens

If you suspect your bot token has been exposed:
1. Go to Discord Developer Portal
2. Regenerate the token immediately
3. Update your Cloudflare environment secret

### Audit Bot Server Access

Periodically review which servers your bot is in. Remove it from servers where it's no longer needed.

---

## 🔍 Transparency

This project is fully open source. You can audit every line of code. There are no hidden endpoints, no telemetry, no data collection.

Your bot, your rules.
