/**
 * Discord Cloud MCP - Full Discord Access via Model Context Protocol
 *
 * Provides complete Discord API access through MCP tools:
 * - Server/Guild management
 * - Channel operations (text, voice, forum, categories)
 * - Message read/write/search/delete
 * - Reactions
 * - Webhooks
 *
 * Deploy to Cloudflare Workers, connect via SSE from any MCP client.
 */

import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const DISCORD_API = 'https://discord.com/api/v10';

interface Env {
  DISCORD_CLOUD: DurableObjectNamespace<DiscordCloud>;
  DISCORD_TOKEN: string;
  // Optional access key. When set, /mcp + /sse require it (Bearer header or
  // ?k=/?key=). Unset = open (dev). Set it in production — an open /mcp lets
  // anyone with the worker URL drive your Discord bot.
  MCP_KEY?: string;
}

// Helper to make Discord API requests
async function discordRequest(env: Env, endpoint: string, options: RequestInit = {}): Promise<any> {
  if (!env.DISCORD_TOKEN) {
    return { error: 'DISCORD_TOKEN not configured. Run: npx wrangler secret put DISCORD_TOKEN' };
  }

  const url = `${DISCORD_API}${endpoint}`;
  const headers: Record<string, string> = {
    'Authorization': `Bot ${env.DISCORD_TOKEN}`,
    'Content-Type': 'application/json',
  };

  try {
    const response = await fetch(url, {
      ...options,
      headers: { ...headers, ...options.headers as Record<string, string> }
    });

    if (!response.ok) {
      const error = await response.text();
      return { error: `Discord API error ${response.status}: ${error}` };
    }

    if (response.status === 204) {
      return { success: true };
    }

    return await response.json();
  } catch (error: any) {
    return { error: error.message };
  }
}

// Main MCP Agent
export class DiscordCloud extends McpAgent<Env> {
  server = new McpServer({
    name: "discord-cloud-mcp",
    version: "1.0.0",
  });

  async init() {
    // ============ SERVER TOOLS ============

    this.server.tool(
      "discord_list_servers",
      "Lists all Discord servers the bot is a member of",
      {},
      async () => {
        const result = await discordRequest(this.env, '/users/@me/guilds');
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        const guilds = (result as any[]).map(g => ({
          id: g.id,
          name: g.name,
          icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.webp` : null
        }));
        return { content: [{ type: "text", text: JSON.stringify(guilds, null, 2) }] };
      }
    );

    this.server.tool(
      "discord_get_server_info",
      "Retrieves detailed information about a Discord server including channels and member count",
      {
        guildId: z.string().describe("The Discord server (guild) ID")
      },
      async ({ guildId }) => {
        const [guild, channels] = await Promise.all([
          discordRequest(this.env, `/guilds/${guildId}?with_counts=true`),
          discordRequest(this.env, `/guilds/${guildId}/channels`)
        ]);

        if (guild.error) {
          return { content: [{ type: "text", text: JSON.stringify(guild) }] };
        }

        const channelTypes: Record<number, string> = {
          0: 'text', 2: 'voice', 4: 'category',
          5: 'announcement', 13: 'stage', 15: 'forum'
        };

        const channelList = Array.isArray(channels) ? channels : [];
        const channelDetails = channelList.map((c: any) => ({
          id: c.id,
          name: c.name,
          type: channelTypes[c.type] || `type_${c.type}`,
          categoryId: c.parent_id,
          topic: c.topic || null
        }));

        const guildInfo = {
          id: guild.id,
          name: guild.name,
          description: guild.description,
          memberCount: guild.approximate_member_count,
          channels: channelDetails
        };

        return { content: [{ type: "text", text: JSON.stringify(guildInfo, null, 2) }] };
      }
    );

    // ============ MESSAGE TOOLS ============

    this.server.tool(
      "discord_read_messages",
      "Retrieves messages from a Discord text channel",
      {
        channelId: z.string().describe("The channel ID to read from"),
        limit: z.number().min(1).max(100).default(50).describe("Number of messages (1-100)")
      },
      async ({ channelId, limit }) => {
        const messages = await discordRequest(this.env, `/channels/${channelId}/messages?limit=${limit}`);
        if (messages.error) {
          return { content: [{ type: "text", text: JSON.stringify(messages) }] };
        }

        const formatted = (messages as any[]).map(msg => ({
          id: msg.id,
          content: msg.content,
          author: {
            id: msg.author.id,
            username: msg.author.username,
            bot: msg.author.bot || false
          },
          timestamp: msg.timestamp,
          replyTo: msg.message_reference?.message_id || null
        })).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

        return { content: [{ type: "text", text: JSON.stringify({
          channelId,
          messageCount: formatted.length,
          messages: formatted
        }, null, 2) }] };
      }
    );

    this.server.tool(
      "discord_send",
      "Sends a message to a Discord text channel",
      {
        channelId: z.string().describe("The channel ID to send to"),
        message: z.string().describe("The message content"),
        replyToMessageId: z.string().optional().describe("Message ID to reply to")
      },
      async ({ channelId, message, replyToMessageId }) => {
        const body: any = { content: message };
        if (replyToMessageId) {
          body.message_reference = { message_id: replyToMessageId };
        }

        const result = await discordRequest(this.env, `/channels/${channelId}/messages`, {
          method: 'POST',
          body: JSON.stringify(body)
        });

        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }

        return { content: [{ type: "text", text: `Message sent to channel ${channelId}` }] };
      }
    );

    this.server.tool(
      "discord_delete_message",
      "Deletes a message from a Discord channel",
      {
        channelId: z.string().describe("The channel ID"),
        messageId: z.string().describe("The message ID to delete")
      },
      async ({ channelId, messageId }) => {
        const result = await discordRequest(this.env, `/channels/${channelId}/messages/${messageId}`, {
          method: 'DELETE'
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Deleted message ${messageId}` }] };
      }
    );

    this.server.tool(
      "discord_search_messages",
      "Searches for messages in a Discord server",
      {
        guildId: z.string().describe("The server ID"),
        content: z.string().optional().describe("Text to search for"),
        authorId: z.string().optional().describe("Filter by author ID"),
        channelId: z.string().optional().describe("Filter by channel ID"),
        limit: z.number().default(25).describe("Max results")
      },
      async ({ guildId, content, authorId, channelId, limit }) => {
        const params = new URLSearchParams();
        if (content) params.append('content', content);
        if (authorId) params.append('author_id', authorId);
        if (channelId) params.append('channel_id', channelId);
        params.append('limit', String(limit));

        const result = await discordRequest(this.env, `/guilds/${guildId}/messages/search?${params.toString()}`);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
    );

    // ============ REACTION TOOLS ============

    this.server.tool(
      "discord_add_reaction",
      "Adds an emoji reaction to a message",
      {
        channelId: z.string().describe("The channel ID"),
        messageId: z.string().describe("The message ID"),
        emoji: z.string().describe("The emoji to react with")
      },
      async ({ channelId, messageId, emoji }) => {
        const encoded = encodeURIComponent(emoji);
        const result = await discordRequest(this.env, `/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`, {
          method: 'PUT'
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Added ${emoji} to message ${messageId}` }] };
      }
    );

    this.server.tool(
      "discord_add_multiple_reactions",
      "Adds multiple emoji reactions to a message",
      {
        channelId: z.string().describe("The channel ID"),
        messageId: z.string().describe("The message ID"),
        emojis: z.array(z.string()).describe("Array of emojis")
      },
      async ({ channelId, messageId, emojis }) => {
        const results = [];
        for (const emoji of emojis) {
          const encoded = encodeURIComponent(emoji);
          const result = await discordRequest(this.env, `/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`, {
            method: 'PUT'
          });
          results.push({ emoji, success: !result.error });
          await new Promise(r => setTimeout(r, 300)); // Rate limit buffer
        }
        return { content: [{ type: "text", text: JSON.stringify(results, null, 2) }] };
      }
    );

    this.server.tool(
      "discord_remove_reaction",
      "Removes an emoji reaction from a message",
      {
        channelId: z.string().describe("The channel ID"),
        messageId: z.string().describe("The message ID"),
        emoji: z.string().describe("The emoji to remove")
      },
      async ({ channelId, messageId, emoji }) => {
        const encoded = encodeURIComponent(emoji);
        const result = await discordRequest(this.env, `/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`, {
          method: 'DELETE'
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Removed ${emoji} from message ${messageId}` }] };
      }
    );

    // ============ CHANNEL TOOLS ============

    this.server.tool(
      "discord_create_text_channel",
      "Creates a new text channel in a server",
      {
        guildId: z.string().describe("The server ID"),
        channelName: z.string().describe("Name for the new channel"),
        topic: z.string().optional().describe("Channel topic"),
        categoryId: z.string().optional().describe("Category to create under")
      },
      async ({ guildId, channelName, topic, categoryId }) => {
        const body: any = { name: channelName, type: 0 };
        if (topic) body.topic = topic;
        if (categoryId) body.parent_id = categoryId;

        const result = await discordRequest(this.env, `/guilds/${guildId}/channels`, {
          method: 'POST',
          body: JSON.stringify(body)
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Created channel "${channelName}" with ID: ${result.id}` }] };
      }
    );

    this.server.tool(
      "discord_delete_channel",
      "Deletes a Discord channel",
      {
        channelId: z.string().describe("The channel ID to delete")
      },
      async ({ channelId }) => {
        const result = await discordRequest(this.env, `/channels/${channelId}`, {
          method: 'DELETE'
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Deleted channel ${channelId}` }] };
      }
    );

    // ============ CATEGORY TOOLS ============

    this.server.tool(
      "discord_create_category",
      "Creates a new category in a server",
      {
        guildId: z.string().describe("The server ID"),
        name: z.string().describe("Category name")
      },
      async ({ guildId, name }) => {
        const result = await discordRequest(this.env, `/guilds/${guildId}/channels`, {
          method: 'POST',
          body: JSON.stringify({ name, type: 4 })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Created category "${name}" with ID: ${result.id}` }] };
      }
    );

    this.server.tool(
      "discord_delete_category",
      "Deletes a category",
      {
        categoryId: z.string().describe("The category ID to delete")
      },
      async ({ categoryId }) => {
        const result = await discordRequest(this.env, `/channels/${categoryId}`, {
          method: 'DELETE'
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Deleted category ${categoryId}` }] };
      }
    );

    // ============ FORUM TOOLS ============

    this.server.tool(
      "discord_get_forum_channels",
      "Lists all forum channels in a server",
      {
        guildId: z.string().describe("The server ID")
      },
      async ({ guildId }) => {
        const channels = await discordRequest(this.env, `/guilds/${guildId}/channels`);
        if (channels.error) {
          return { content: [{ type: "text", text: JSON.stringify(channels) }] };
        }
        const forums = (channels as any[]).filter(c => c.type === 15).map(c => ({
          id: c.id,
          name: c.name,
          topic: c.topic
        }));
        return { content: [{ type: "text", text: JSON.stringify(forums, null, 2) }] };
      }
    );

    this.server.tool(
      "discord_create_forum_post",
      "Creates a new post in a forum channel",
      {
        forumChannelId: z.string().describe("The forum channel ID"),
        title: z.string().describe("Post title"),
        content: z.string().describe("Post content")
      },
      async ({ forumChannelId, title, content }) => {
        const result = await discordRequest(this.env, `/channels/${forumChannelId}/threads`, {
          method: 'POST',
          body: JSON.stringify({
            name: title,
            message: { content }
          })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Created forum post "${title}" with ID: ${result.id}` }] };
      }
    );

    this.server.tool(
      "discord_reply_to_forum",
      "Adds a reply to a forum post",
      {
        threadId: z.string().describe("The thread ID"),
        message: z.string().describe("Reply content")
      },
      async ({ threadId, message }) => {
        const result = await discordRequest(this.env, `/channels/${threadId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: message })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Reply sent to thread ${threadId}` }] };
      }
    );

    // ============ THREAD TOOLS ============

    this.server.tool(
      "discord_create_thread",
      "Creates a new thread from a message",
      {
        channelId: z.string().describe("The channel ID"),
        messageId: z.string().describe("The message ID to create thread from"),
        name: z.string().describe("Thread name")
      },
      async ({ channelId, messageId, name }) => {
        const result = await discordRequest(this.env, `/channels/${channelId}/messages/${messageId}/threads`, {
          method: 'POST',
          body: JSON.stringify({ name })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Created thread "${name}" with ID: ${result.id}` }] };
      }
    );

    this.server.tool(
      "discord_send_to_thread",
      "Sends a message to a thread",
      {
        threadId: z.string().describe("The thread ID"),
        message: z.string().describe("Message content")
      },
      async ({ threadId, message }) => {
        const result = await discordRequest(this.env, `/channels/${threadId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: message })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Message sent to thread ${threadId}` }] };
      }
    );

    // ============ WEBHOOK TOOLS ============

    this.server.tool(
      "discord_create_webhook",
      "Creates a webhook for a channel",
      {
        channelId: z.string().describe("The channel ID"),
        name: z.string().describe("Webhook name")
      },
      async ({ channelId, name }) => {
        const result = await discordRequest(this.env, `/channels/${channelId}/webhooks`, {
          method: 'POST',
          body: JSON.stringify({ name })
        });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: JSON.stringify({
          id: result.id,
          token: result.token,
          url: `https://discord.com/api/webhooks/${result.id}/${result.token}`
        }, null, 2) }] };
      }
    );

    this.server.tool(
      "discord_send_webhook_message",
      "Sends a message using a webhook (custom username/avatar)",
      {
        webhookId: z.string().describe("Webhook ID"),
        webhookToken: z.string().describe("Webhook token"),
        content: z.string().describe("Message content"),
        username: z.string().optional().describe("Override username"),
        avatarURL: z.string().optional().describe("Override avatar URL")
      },
      async ({ webhookId, webhookToken, content, username, avatarURL }) => {
        const body: any = { content };
        if (username) body.username = username;
        if (avatarURL) body.avatar_url = avatarURL;

        const response = await fetch(`${DISCORD_API}/webhooks/${webhookId}/${webhookToken}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });

        if (!response.ok) {
          return { content: [{ type: "text", text: `Webhook error: ${response.status}` }] };
        }
        return { content: [{ type: "text", text: "Webhook message sent" }] };
      }
    );

    this.server.tool(
      "discord_delete_webhook",
      "Deletes a webhook",
      {
        webhookId: z.string().describe("Webhook ID"),
        webhookToken: z.string().optional().describe("Webhook token")
      },
      async ({ webhookId, webhookToken }) => {
        const endpoint = webhookToken
          ? `/webhooks/${webhookId}/${webhookToken}`
          : `/webhooks/${webhookId}`;
        const result = await discordRequest(this.env, endpoint, { method: 'DELETE' });
        if (result.error) {
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        }
        return { content: [{ type: "text", text: `Deleted webhook ${webhookId}` }] };
      }
    );
  }
}

// Constant-time-ish string compare (folds length into the result so it doesn't
// early-return and leak the key length).
function safeEqual(a: string, b: string): boolean {
  let r = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);

    // Health check
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(JSON.stringify({
        status: 'ok',
        service: 'discord-cloud-mcp',
        version: '1.0.0',
        endpoints: {
          '/health': 'Health check',
          '/sse': 'MCP via Server-Sent Events',
          '/mcp': 'Standard MCP endpoint'
        }
      }, null, 2), {
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // ── Access gate ────────────────────────────────────────────────────────
    // /mcp + /sse expose the full Discord tool surface (send/read as the bot,
    // webhooks, moderation). When MCP_KEY is set, they require it:
    // `Authorization: Bearer <key>` or `?k=<key>`/`?key=<key>`. Enforced ONLY
    // when the secret is configured, so a fresh clone isn't locked out before
    // you set it — but set it in production or the bot is open to anyone who
    // learns the worker URL. /health stays open.
    if (env.MCP_KEY) {
      const authHeader = request.headers.get('Authorization');
      const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const qk = url.searchParams.get('k') || url.searchParams.get('key') || '';
      if (!safeEqual(bearer, env.MCP_KEY) && !safeEqual(qk, env.MCP_KEY)) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401, headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    // SSE endpoint
    if (url.pathname === '/sse' || url.pathname === '/sse/message') {
      return DiscordCloud.serveSSE('/sse', { binding: 'DISCORD_CLOUD' }).fetch(request, env, ctx);
    }

    // MCP HTTP endpoint
    if (url.pathname === '/mcp') {
      return DiscordCloud.serve('/mcp', { binding: 'DISCORD_CLOUD' }).fetch(request, env, ctx);
    }

    return new Response('Discord Cloud MCP\n\nEndpoints:\n- /health\n- /sse (MCP via SSE)\n- /mcp (MCP HTTP)', {
      headers: { 'Content-Type': 'text/plain' }
    });
  }
};
