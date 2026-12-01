# Feishu and Lark

The Hub uses the official Node SDK and an outbound WebSocket. An optional project-group mapping connects a group to one dedicated Codex session. Create an internal app, enable its bot, give it access to messages sent privately to the bot and permission to send as the bot, then publish it for the intended users. In Events and Callbacks, select long connection delivery and subscribe to the message event `im.message.receive_v1` and card callback `card.action.trigger`.

Set `FEISHU_APP_ID` and `FEISHU_APP_SECRET` before starting the Hub. The default service is Feishu. Set `FEISHU_BASE_URL=https://open.larksuite.com` for Lark. `FEISHU_ENABLED=false` turns the integration off. `FEISHU_NOTIFICATION=false` keeps chat commands available and turns off outgoing session notifications.

In a private chat with the bot, send `/bind <CLI_API_TOKEN>` for the default namespace or `/bind <CLI_API_TOKEN>:<namespace>` for a named namespace. Use the token configured on the Hub. Feishu receives that token as part of your private message. Each app-specific user binding belongs to one namespace. Several people can bind to the same namespace, so each of them can read the session notifications and act on permission requests there.

| Command | Action |
| --- | --- |
| `/sessions` or `/list` | List active sessions in the bound namespace. |
| `/send <session_id> <message>` | Send a message and select the session for later messages. A unique session ID prefix is accepted. |
| `/cmds` | List slash commands for the selected session, or the most recently updated active session. |
| `/allow <request_id>` or `/deny <request_id>` | Answer a pending permission request by full ID or unique prefix. |
| `/help` | Show available commands. |

Other messages and slash commands go to the selected session, or to the only active session. Successful submissions and ready events are silent. For a Codex turn associated with a private Feishu prompt, the answer quotes that prompt in the sender’s chat. Other bound users receive the answer as a regular message. If a turn has several accepted prompts from the same person, their answer quotes the most recent one. Markdown answers use Feishu rich-text posts so clients can render GFM tables, links and fenced code blocks. Long answers split between Markdown blocks when possible. An individual block larger than the rich-text budget is delivered in full as plain text. A deleted parent, an older prompt without a verified reply destination, or a turn without a known Feishu source uses normal private messages. Routing and submission errors are reported in the private chat.

For Codex messages with an explicit phase, the bot forwards only `final_answer`. Reasoning, tool output and live text snapshots stay in HAPI. Older clients that omit the phase can also send completed progress messages to Feishu.

Permission requests include Allow and Deny buttons. For an agent question requiring a typed answer, open the session in HAPI.

If notifications are missing, verify that the app is published, the WebSocket connected, notifications are enabled and the active session is in your bound namespace. If you change the app ID, bind again with the new bot.

## Project groups and screenshots

In `settings.json`, set `feishuGroupBindings` to an array of objects with `chatId`, `namespace` and the full HAPI `sessionId`. Each group and each session can appear only once. Restart the Hub to apply changes. Mention the bot with `/groupid` to discover the group ID. Only explicit mentions in configured groups enter a session. The final answer replies to the original message in that same group. Account binding and permission requests use private chat. A dedicated session must be active and should have the project permissions appropriate for everyone in its group.

Private chat accepts an image or a rich post with images and a caption. In a group, put the bot mention, pictures and question in the same post. The bot downloads message resources and delivers the images to the session's Runner for Codex vision input. The application needs `im:message.group_at_msg:readonly` for group mentions and `im:message:readonly` (or another supported read scope) for image download. See the [setup guide](../../../FEISHU_SETUP.md).
