import { createHmac } from 'node:crypto'
import * as lark from '@larksuiteoapi/node-sdk'
import { isObject } from '@hapi/protocol'
import type { Session, SyncEngine } from '../sync/syncEngine'
import type { Store } from '../store'
import type { FeishuGroupBinding } from '../config/settings'
import type { NotificationChannel } from '../notifications/notificationTypes'
import { composeInputRequestNotification, getFirstPendingRequest, isInputRequestTool } from '../notifications/inputRequest'
import { getAgentName, getSessionName } from '../notifications/sessionInfo'
import { parseAccessToken } from '../utils/accessToken'
import { constantTimeEquals } from '../utils/crypto'
import { buildPermissionCard } from './cardBuilder'
import { formatFeishuReply, serializeFeishuPart, type FeishuPart } from './formatReply'
import { FeishuMediaError, parseFeishuContent, sendFeishuPrompt } from './inboundMedia'

export interface FeishuBotConfig {
    syncEngine: SyncEngine
    appId: string
    appSecret: string
    cliApiToken: () => string
    baseUrl?: string
    encryptKey?: string | null
    verificationToken?: string | null
    groupBindings?: readonly FeishuGroupBinding[]
    store: Store
}

// SDK failures can include request bodies, credentials and messages. Report only the category.
const sdkLogging = {
    loggerLevel: lark.LoggerLevel.error,
    logger: {
        error: () => console.error('[FeishuBot] Feishu SDK request failed.'),
        warn: () => {},
        info: () => {},
        debug: () => {},
        trace: () => {}
    }
}
const bindFirst = 'Not bound. Send /bind <CLI_API_TOKEN[:namespace]> in this private chat.'
const chooseSession = 'Use /sessions to list active sessions, then /send <session_id> <message> to select one.'
const help = [
    '/bind <CLI_API_TOKEN[:namespace]> — bind this account',
    '/sessions — list active sessions',
    '/send <session_id> <message> — send and select a session',
    '/cmds — list agent commands for the selected session',
    '/allow <request_id> or /deny <request_id> — answer a permission request',
    '/help — show these commands',
    'Other messages and slash commands go to the selected session, or the only active session.'
].join('\n')

interface MessageEvent {
    app_id?: string
    sender?: { sender_type: string; sender_id?: { open_id?: string } }
    message?: {
        chat_type: string
        chat_id?: string
        message_type: string
        message_id: string
        content: string
        mentions?: Array<{ key: string; id?: { open_id?: string } }>
    }
}

export class FeishuBot implements NotificationChannel {
    private readonly apiClient: lark.Client
    private wsClient: lark.WSClient | null = null
    private readonly currentSessions = new Map<string, string>()
    private readonly recentlyAcknowledged = new Set<string>()
    private readonly platform: string
    private botIdentity: Promise<string | null> | undefined

    constructor(private readonly config: FeishuBotConfig) {
        // Open IDs are scoped to the Feishu application that issued them.
        this.platform = `feishu:${config.appId}`
        this.apiClient = new lark.Client({
            appId: config.appId,
            appSecret: config.appSecret,
            domain: config.baseUrl ?? lark.Domain.Feishu,
            appType: lark.AppType.SelfBuild,
            // SDK error objects can contain request bodies and Authorization headers.
            ...sdkLogging
        })
    }

    async start(): Promise<void> {
        if (this.wsClient) return
        const dispatcher = new lark.EventDispatcher({
            verificationToken: this.config.verificationToken ?? undefined,
            encryptKey: this.config.encryptKey ?? undefined,
            ...sdkLogging
        }).register({
            'im.message.receive_v1': (data) => this.handleMessage(data),
            'card.action.trigger': (data: unknown) => this.handleCardAction(data)
        })
        const client = new lark.WSClient({
            appId: this.config.appId,
            appSecret: this.config.appSecret,
            domain: this.config.baseUrl ?? lark.Domain.Feishu,
            ...sdkLogging,
            onReady: () => console.log('[FeishuBot] WebSocket connected'),
            onError: () => {
                if (this.wsClient === client) this.stop()
                console.error('[FeishuBot] WebSocket connection failed. Check the app credentials and network.')
            }
        })
        this.wsClient = client
        try {
            await client.start({ eventDispatcher: dispatcher })
        } catch {
            if (this.wsClient === client) this.stop()
            console.error('[FeishuBot] Could not start WebSocket connection.')
        }
    }

    stop(): void {
        this.wsClient?.close({ force: true })
        this.wsClient = null
    }

    private getBotOpenId(): Promise<string | null> {
        // Feishu mentions identify bots by open_id, which is different from the app_id.
        this.botIdentity ??= this.apiClient.request<{ code: number; bot?: { open_id?: string } }>({
            url: '/open-apis/bot/v3/info', method: 'GET'
        }).then(response => {
            if (response.code === 0 && response.bot?.open_id) return response.bot.open_id
            throw new Error('Missing bot identity')
        }).catch(() => {
            this.botIdentity = undefined
            console.warn('[FeishuBot] Could not verify bot identity for group mentions.')
            return null
        })
        return this.botIdentity
    }

    private async handleMessage({ app_id, sender, message }: MessageEvent): Promise<void> {
        if (app_id && app_id !== this.config.appId) return
        const openId = sender?.sender_id?.open_id
        if (sender?.sender_type !== 'user' || !openId || !message?.message_id) return
        const group = message.chat_type === 'group'
        let mentionKeys: string[] = []
        if (group) {
            if (!message.chat_id || !message.mentions?.length) return
            const self = await this.getBotOpenId()
            if (!self) return
            mentionKeys = message.mentions.filter(m => m.id?.open_id === self && m.key).map(m => m.key)
            if (!mentionKeys.length) return
            mentionKeys.push(self)
        } else if (message.chat_type !== 'p2p') return
        let result: string | null
        try {
            const parsed = parseFeishuContent(message.message_type, message.content, mentionKeys)
            if (!parsed || (!parsed.text && !parsed.imageKeys.length)) return
            result = group
                ? await this.runGroupPrompt(message.chat_id!, parsed.text, message.message_id, parsed.imageKeys)
                : await this.runCommand(openId, parsed.text, message.message_id, parsed.imageKeys)
        } catch (error) {
            if (group && !this.groupByChat(message.chat_id!)) return
            result = error instanceof FeishuMediaError ? error.message : 'HAPI could not process this request.'
        }
        if (result === null) return
        try {
            await this.apiClient.im.message.reply({
                path: { message_id: message.message_id },
                data: { msg_type: 'text', content: JSON.stringify({ text: result }) }
            })
        } catch {
            console.error('[FeishuBot] Failed to reply to message.')
        }
    }

    private groupByChat(chatId: string): FeishuGroupBinding | undefined {
        return this.config.groupBindings?.find(binding => binding.chatId === chatId)
    }

    private groupBySession(session: Session): FeishuGroupBinding | undefined {
        return this.config.groupBindings?.find(binding => binding.sessionId === session.id && binding.namespace === session.namespace)
    }

    private async runGroupPrompt(chatId: string, text: string, messageId: string, imageKeys: string[]): Promise<string | null> {
        if (text.toLowerCase() === '/groupid' && !imageKeys.length) return chatId
        const binding = this.groupByChat(chatId)
        if (!binding) return null
        if (text.startsWith('/') || /^(?:bind|allow|approve|deny|reject)(?:\s|$)/iu.test(text)) {
            return '请在机器人私聊中使用命令。'
        }
        const session = this.config.syncEngine.getSessionByNamespace(binding.sessionId, binding.namespace)
        if (!session?.active || session.metadata?.flavor !== 'codex') return '项目群绑定的 Codex 会话未在线，请联系管理员在 HAPI 中重新打开。'
        const localId = this.groupPromptId(session, chatId, messageId)
        void this.acknowledgePrompt(messageId)
        await sendFeishuPrompt(this.apiClient, this.config.syncEngine, session.id, messageId, imageKeys,
            { text, sentFrom: 'feishu', localId }, this.config.store)
        return null
    }

    private async runCommand(openId: string, text: string, messageId: string, imageKeys: string[]): Promise<string | null> {
        const [word, ...args] = text.split(/\s+/u)
        const command = word.toLowerCase().replace(/^\//u, '')
        if (command === 'bind') {
            const parsed = args.length === 1 ? parseAccessToken(args[0]) : null
            if (!parsed || !constantTimeEquals(parsed.baseToken, this.config.cliApiToken())) return 'Invalid access token.'
            // INSERT OR IGNORE preserves any prior binding, including on concurrent attempts.
            const user = this.config.store.users.addUser(this.platform, openId, parsed.namespace)
            return user.namespace === parsed.namespace
                ? `Bound to namespace: ${user.namespace}`
                : 'This account is already bound to another namespace.'
        }
        if (command === 'help' || command === 'start') return help

        const namespace = this.config.store.users.getUser(this.platform, openId)?.namespace
        if (!namespace) return bindFirst
        const engine = this.config.syncEngine
        const active = engine.getSessionsByNamespace(namespace).filter((session) => session.active)
        if (command === 'sessions' || command === 'list') {
            if (!active.length) return 'No active sessions.'
            return active.map((session) => [
                `${getSessionName(session)} (${getAgentName(session)})`, session.id, session.metadata?.path,
                session.metadata?.summary?.text
            ].filter(Boolean).join('\n')).join('\n\n')
        }
        if (['allow', 'approve', 'deny', 'reject'].includes(command)) {
            if (args.length !== 1) return `Usage: /${command} <request_id>`
            const matches = active.flatMap((session) => Object.keys(session.agentState?.requests ?? {})
                .filter((id) => id.startsWith(args[0])).map((id) => ({ session, id })))
            const exact = matches.filter(({ id }) => id === args[0])
            const candidates = exact.length ? exact : matches
            if (candidates.length !== 1) return 'No unique pending request matches this ID. Check the permission card.'
            const { session, id } = candidates[0]
            return this.answerPermission(session, id, command === 'allow' || command === 'approve')
        }

        const personal = active.filter(session => !this.groupBySession(session))
        const selected = personal.find((session) => session.id === this.currentSessions.get(openId))
        let target = selected ?? (personal.length === 1 ? personal[0] : undefined)
        let prompt = text
        if (command === 'send') {
            const parts = /^\S+\s+(\S+)(?:\s+([\s\S]+))?$/u.exec(text)
            if (!parts || (!parts[2] && !imageKeys.length)) return 'Usage: /send <session_id> <message>'
            const matches = personal.filter((session) => session.id.startsWith(parts[1]))
            target = matches.find((session) => session.id === parts[1]) ?? (matches.length === 1 ? matches[0] : undefined)
            if (!target) return 'No unique active session matches this ID.'
            prompt = parts[2] ?? ''
        }
        if (command === 'commands' || command === 'cmds') {
            target ??= personal.reduce<Session | undefined>((latest, session) =>
                !latest || session.updatedAt > latest.updatedAt ? session : latest, undefined)
            if (!target) return 'No active sessions.'
            const response = await engine.listSlashCommands(target.id, target.metadata?.flavor ?? 'claude')
            if (!response.success || !response.commands?.length) return 'No slash commands found.'
            const lines = response.commands.map((item) => `/${item.name}${item.description ? ' — ' + item.description : ''}`).join('\n')
            return [getSessionName(target), target.metadata?.path, lines].filter(Boolean).join('\n')
        }
        if (!target) return personal.length ? chooseSession : 'No active private sessions.'

        const localId = this.promptId(target, openId, messageId)
        void this.acknowledgePrompt(messageId)
        await sendFeishuPrompt(this.apiClient, engine, target.id, messageId, imageKeys,
            { text: prompt, sentFrom: 'feishu', localId }, this.config.store)
        this.currentSessions.set(openId, target.id)
        return null
    }

    private async acknowledgePrompt(messageId: string): Promise<void> {
        // Feishu can redeliver message events, including while the first reaction is in flight.
        if (this.recentlyAcknowledged.has(messageId)) return
        if (this.recentlyAcknowledged.size >= 1024) {
            this.recentlyAcknowledged.delete(this.recentlyAcknowledged.values().next().value!)
        }
        this.recentlyAcknowledged.add(messageId)
        try {
            const result = await this.apiClient.im.messageReaction.create({
                path: { message_id: messageId },
                data: { reaction_type: { emoji_type: 'OnIt' } }
            })
            if (!result.code) return
        } catch {
            // The optional receipt must not reject the prompt or expose SDK diagnostics.
        }
        console.warn('[FeishuBot] Could not add receipt reaction. Check im:message.reactions:write_only and connectivity.')
    }

    private async handleCardAction(data: unknown) {
        const error = (content: string) => ({ toast: { type: 'error', content } })
        if (!isObject(data) || (data.app_id && data.app_id !== this.config.appId) ||
            !isObject(data.operator) || typeof data.operator.open_id !== 'string' || !data.operator.open_id ||
            !isObject(data.action) || !isObject(data.action.value)) return error('Invalid card action.')
        const { action, requestId, sessionId } = data.action.value
        const context = isObject(data.context) ? data.context : {}
        const chatId = context.open_chat_id ?? data.open_chat_id
        if (context.chat_type === 'group' || data.chat_type === 'group' ||
            (typeof chatId === 'string' && this.groupByChat(chatId))) return error('请在机器人私聊中审批。')
        if ((action !== 'approve' && action !== 'deny') || typeof requestId !== 'string' || typeof sessionId !== 'string') {
            return error('Invalid card action.')
        }
        const namespace = this.config.store.users.getUser(this.platform, data.operator.open_id)?.namespace
        if (!namespace) return error(bindFirst)
        const session = this.config.syncEngine.getSessionByNamespace(sessionId, namespace)
        if (!session?.active) return error('This permission request is unavailable.')
        try {
            const content = await this.answerPermission(session, requestId, action === 'approve')
            return { toast: { type: 'success', content } }
        } catch {
            return error('This permission request is unavailable. Open HAPI to check its status.')
        }
    }

    private async answerPermission(session: Session, requestId: string, allow: boolean): Promise<string> {
        const requests = session.agentState?.requests
        if (!requests || !Object.hasOwn(requests, requestId) || isInputRequestTool(requests[requestId].tool)) {
            throw new Error('Request cannot be answered here.')
        }
        if (allow) {
            await this.config.syncEngine.approvePermission(session.id, requestId)
            return 'Permission approved.'
        }
        await this.config.syncEngine.denyPermission(session.id, requestId)
        return 'Permission denied.'
    }

    // Client-supplied local IDs may reach the same transcript. Sign the reply destination
    // at verified Feishu ingress so a transcript alone cannot choose another private chat.
    private promptId(session: Session, openId: string, messageId: string): string {
        const signature = createHmac('sha256', this.config.appSecret)
            .update(JSON.stringify([this.platform, session.namespace, session.id, openId, messageId]))
            .digest('base64url')
        return `${this.platform}:${messageId}:${signature}`
    }

    private groupPromptId(session: Session, chatId: string, messageId: string): string {
        const signature = createHmac('sha256', this.config.appSecret)
            .update(JSON.stringify(['group', this.platform, session.namespace, session.id, chatId, messageId]))
            .digest('base64url')
        return `feishu-group:${this.config.appId}:${messageId}:${signature}`
    }

    private replyParent(session: Session, openId: string, sourceLocalIds: readonly string[]): string | undefined {
        for (const localId of sourceLocalIds) {
            const [platform, appId, messageId, signature] = localId.split(':')
            if (platform !== 'feishu' || appId !== this.config.appId || !messageId || signature?.length !== 43) continue
            if (constantTimeEquals(localId, this.promptId(session, openId, messageId))) return messageId
        }
        return undefined
    }

    private async deliveryCode(request: Promise<{ code?: number }>): Promise<number> {
        try {
            return (await request).code ?? 0
        } catch (error) {
            if (!isObject(error) || !isObject(error.response) || !isObject(error.response.data)
                || typeof error.response.data.code !== 'number' || !error.response.data.code) throw error
            return error.response.data.code
        }
    }

    private async deliver(parts: FeishuPart[], idType: 'open_id' | 'chat_id', id: string, parentId?: string): Promise<void> {
        try {
            const send = async (part: FeishuPart) => {
                const data = serializeFeishuPart(part)
                if (parentId) {
                    const code = await this.deliveryCode(this.apiClient.im.message.reply({ path: { message_id: parentId }, data }))
                    if (code !== 230011 && code !== 230110 && code !== 99992354) return code
                    parentId = undefined
                }
                return this.deliveryCode(this.apiClient.im.message.create({
                    params: { receive_id_type: idType }, data: { receive_id: id, ...data }
                }))
            }
            for (const part of parts) {
                let code = await send(part)
                if (part.type === 'post' && (code === 230001 || code === 230002)) {
                    code = await send({ type: 'text', text: part.text })
                }
                if (code) throw new Error('Feishu message rejected')
            }
        } catch {
            console.error('[FeishuBot] Failed to deliver notification.')
        }
    }

    private async notifyPrivate(session: Session, parts: FeishuPart[], sourceLocalIds: readonly string[] = []): Promise<void> {
        if (!session.active) return
        const users = this.config.store.users.getUsersByPlatformAndNamespace(this.platform, session.namespace)
        for (const user of users) {
            await this.deliver(parts, 'open_id', user.platformUserId, this.replyParent(session, user.platformUserId, sourceLocalIds))
        }
    }

    async sendReady(_session: Session): Promise<void> {
        // The assistant's reply is sufficient in a private chat.
    }

    async sendPermissionRequest(session: Session): Promise<void> {
        const pending = getFirstPendingRequest(session)
        if (!pending) return
        const input = composeInputRequestNotification(session, pending)
        if (input) {
            await this.notifyPrivate(session, [{ type: 'text', text: `${input.title}\n${input.body}\nOpen the session in HAPI to answer.` }])
            return
        }
        await this.notifyPrivate(session, [{ type: 'interactive', card: buildPermissionCard(session, pending) }])
    }

    async sendMessage(session: Session, text: string, sourceLocalIds: readonly string[] = []): Promise<void> {
        if (!session.active) return
        const group = this.groupBySession(session)
        if (group) {
            if (session.metadata?.flavor !== 'codex' || !sourceLocalIds.length) return
            // Only a turn consisting entirely of prompts from this group may publish its answer there.
            let latestParent: string | undefined
            for (const localId of sourceLocalIds) {
                const messageId = localId.split(':')[2]
                if (!messageId || !constantTimeEquals(localId, this.groupPromptId(session, group.chatId, messageId))) return
                latestParent ??= messageId
            }
            await this.deliver(formatFeishuReply(text), 'chat_id', group.chatId, latestParent)
            return
        }
        // An operator may remove or change a group binding before an answer arrives.
        if (sourceLocalIds.some(id => id.startsWith('feishu-group:'))) return
        await this.notifyPrivate(session, formatFeishuReply(text), sourceLocalIds)
    }
}
