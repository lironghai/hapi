import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import * as lark from '@larksuiteoapi/node-sdk'
import { Readable } from 'node:stream'
import { Store } from '../store'
import type { Session, SyncEngine } from '../sync/syncEngine'
import { FeishuBot } from './bot'
import type { FeishuGroupBinding } from '../config/settings'

const appId = 'cli_0123456789abcdef'
const platform = 'feishu:' + appId

function session(id: string, namespace: string, requests: Record<string, { tool: string; arguments: unknown }> = {}) {
    return { id, namespace, active: true, metadata: { name: id }, agentState: { requests } } as Session
}

describe('Feishu WebSocket events', () => {
    let bot: FeishuBot
    let store: Store
    let dispatcher: lark.EventDispatcher
    let token: string
    let sessions: Session[]
    let groupBindings: FeishuGroupBinding[]
    const send = mock(async (_id: string, _payload: unknown) => {})
    const approve = mock(async (_id: string, _requestId: string) => {})
    const deny = mock(async (_id: string, _requestId: string) => {})
    const reaction = mock(async (_request: { path: { message_id: string }; data: { reaction_type: { emoji_type: string } } }): Promise<{ code: number }> => ({ code: 0 }))
    const commands = mock(async () => ({ success: true, commands: [{ name: 'compact' }] }))
    const reply = mock(async (_payload: { path: { message_id: string }; data: { content: string } }): Promise<{ code?: number }> => ({}))
    const create = mock(async (_payload: { data: { receive_id: string; msg_type: string; content: string } }) => ({}))

    beforeEach(async () => {
        token = 'test-token'
        sessions = [session('alpha-main', 'alpha'), session('beta-main', 'beta')]
        groupBindings = []
        store = new Store(':memory:')
        bot = new FeishuBot({
            appId, appSecret: 'test-secret', cliApiToken: () => token, store, groupBindings,
            syncEngine: {
                getSessionsByNamespace: (ns: string) => sessions.filter((s) => s.namespace === ns),
                getSessionByNamespace: (id: string, ns: string) => sessions.find((s) => s.id === id && s.namespace === ns),
                sendMessage: send,
                approvePermission: approve,
                denyPermission: deny,
                listSlashCommands: commands
            } as unknown as SyncEngine
        })
        Object.defineProperty(bot['apiClient'], 'im', { value: { message: { reply, create }, messageReaction: { create: reaction } } })
        spyOn(lark.WSClient.prototype, 'start').mockImplementation(async ({ eventDispatcher }) => {
            dispatcher = eventDispatcher
        })
        await bot.start()
    })

    afterEach(() => {
        bot.stop()
        store.close()
        mock.restore()
        for (const fn of [send, approve, deny, commands, reply, create, reaction]) fn.mockClear()
    })

    function dispatch(type: string, event: Record<string, unknown>) {
        return dispatcher.invoke({ schema: '2.0', header: { event_type: type, app_id: appId }, event }, { needCheck: false })
    }

    function receive(text: string, openId = 'alice', overrides: Record<string, unknown> = {}) {
        return dispatch('im.message.receive_v1', {
            sender: { sender_type: 'user', sender_id: { open_id: openId } },
            message: { chat_type: 'p2p', message_type: 'text', message_id: 'om_1', content: JSON.stringify({ text }) },
            ...overrides
        })
    }

    function click(openId: string, sessionId: string, requestId: string, action = 'approve') {
        return dispatch('card.action.trigger', {
            operator: { open_id: openId },
            action: { tag: 'button', value: { sessionId, requestId, action } }
        })
    }

    function groupMessage(chatId: string, id: string, text: string, mentioned = 'ou_bot', sender = 'alice') {
        return receive(text, sender, { message: {
            chat_type: 'group', chat_id: chatId, message_type: 'text', message_id: id,
            content: JSON.stringify({ text }),
            mentions: mentioned ? [{ key: '@_user_1', id: { open_id: mentioned } }] : []
        } })
    }

    function configureGroup() {
        sessions[0].metadata!.flavor = 'codex'
        groupBindings.push({ chatId: 'oc_project', namespace: 'alpha', sessionId: 'alpha-main' })
        return spyOn(bot['apiClient'], 'request').mockResolvedValue({ code: 0, bot: { open_id: 'ou_bot' } })
    }

    it('routes only verified mentions in the configured group and keeps all management commands private', async () => {
        const identity = configureGroup()
        await groupMessage('oc_project', 'om_plain', '@_user_1 forged', '')
        expect(identity).not.toHaveBeenCalled()
        await groupMessage('oc_project', 'om_other', '@_user_1 other bot', 'ou_other')
        await groupMessage('oc_unconfigured', 'om_unconfigured', '@_user_1 hello')
        expect(reply).not.toHaveBeenCalled()
        await groupMessage('oc_unconfigured', 'om_id', '@_user_1 /groupid')
        expect(reply.mock.lastCall![0].data.content).toBe(JSON.stringify({ text: 'oc_unconfigured' }))
        await groupMessage('oc_project', 'om_bind', '@_user_1 /bind test-token:alpha')
        await groupMessage('oc_project', 'om_allow', '@_user_1 /allow pending')
        expect(store.users.getUser(platform, 'alice')).toBeNull()
        expect(approve).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
        expect(reaction).not.toHaveBeenCalled()
        await groupMessage('oc_project', 'om_question', '@_user_1 请分析')
        expect(identity).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledWith('alpha-main', { text: '请分析', sentFrom: 'feishu', localId: expect.stringContaining('feishu-group:') })
        expect(reaction).toHaveBeenCalledTimes(1)
    })

    it('quotes only same-group inputs once; stale, mixed, unsigned and personal turns never leak', async () => {
        configureGroup()
        store.users.addUser(platform, 'alice', 'alpha')
        await groupMessage('oc_project', 'om_first', '@_user_1 first')
        const first = (send.mock.lastCall![1] as { localId: string }).localId
        await groupMessage('oc_project', 'om_second', '@_user_1 second', 'ou_bot', 'bob')
        const second = (send.mock.lastCall![1] as { localId: string }).localId
        await bot.sendMessage(sessions[0], 'second', [second, first])
        expect(reply).toHaveBeenCalledTimes(1)
        expect(reply.mock.lastCall![0].path.message_id).toBe('om_second')
        await bot.sendMessage(sessions[0], 'first', [first])
        expect(reply.mock.lastCall![0].path.message_id).toBe('om_first')
        reply.mockClear()
        await bot.sendMessage(sessions[0], 'mixed', [first, 'web-local'])
        await bot.sendMessage(sessions[0], 'web or uncorrelated')
        await bot.sendMessage(sessions[0], 'forged', [first.replace('om_first', 'om_other')])
        groupBindings[0] = { ...groupBindings[0], chatId: 'oc_replacement' }
        await bot.sendMessage(sessions[0], 'rebound', [first])
        groupBindings.length = 0
        await bot.sendMessage(sessions[0], 'unbound', [first])
        expect(reply).not.toHaveBeenCalled()
        expect(create).not.toHaveBeenCalled()
    })

    it('keeps private input out of dedicated sessions, and keeps approvals in authorized DMs', async () => {
        configureGroup()
        store.users.addUser(platform, 'operator', 'alpha')
        await receive('private prompt', 'operator')
        await receive('/send alpha-main private prompt', 'operator')
        expect(send).not.toHaveBeenCalled()
        sessions[0].agentState!.requests = { 'approval': { tool: 'Bash', arguments: {} } }
        await bot.sendPermissionRequest(sessions[0])
        expect(create.mock.lastCall![0].data).toMatchObject({ receive_id: 'operator', msg_type: 'interactive' })
        await groupMessage('oc_project', 'om_deny', '@_user_1 /deny approval')
        expect(deny).not.toHaveBeenCalled()
        await receive('/deny approval', 'operator')
        expect(deny).toHaveBeenCalledWith('alpha-main', 'approval')
        sessions[0].active = false
        await groupMessage('oc_project', 'om_offline', '@_user_1 hello')
        expect(reply.mock.lastCall![0].data.content).toContain('未在线')
        expect(send).not.toHaveBeenCalled()
    })

    it('falls back only to the configured source chat when an original group message was recalled', async () => {
        configureGroup()
        await groupMessage('oc_project', 'om_parent', '@_user_1 question')
        const source = (send.mock.lastCall![1] as { localId: string }).localId
        reply.mockResolvedValueOnce({ code: 230110 })
        await bot.sendMessage(sessions[0], 'answer', [source])
        expect(create.mock.lastCall![0]).toMatchObject({ params: { receive_id_type: 'chat_id' }, data: { receive_id: 'oc_project' } })
        create.mockClear()
        reply.mockRejectedValueOnce(new Error('timeout'))
        await bot.sendMessage(sessions[0], 'answer', [source])
        expect(create).not.toHaveBeenCalled()
    })

    it('routes a caption and image together, downloading only after private binding or an authorized group mention', async () => {
        configureGroup()
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUXsAAAAASUVORK5CYII=', 'base64')
        const download = mock(async () => ({ getReadableStream: () => Readable.from([png]) }))
        const upload = mock(async () => ({ success: true, path: '/runner/uploads/img.png' }))
        Object.assign(bot['apiClient'].im, { messageResource: { get: download } })
        Object.assign(bot['config'].syncEngine, { uploadFile: upload })
        const post = {
            chat_type: 'group', chat_id: 'oc_project', message_type: 'post', message_id: 'om_post',
            content: JSON.stringify({ content: [[
                { tag: 'at', user_id: '@_user_1' }, { tag: 'img', image_key: 'img_example' },
                { tag: 'text', text: ' 解释这个报错' }
            ]] })
        }
        await receive('', 'alice', { message: { ...post, mentions: [{ key: '@_user_1', id: { open_id: 'ou_someone' } }] } })
        await receive('', 'bob', { message: { ...post, chat_type: 'p2p' } })
        expect(download).not.toHaveBeenCalled()
        await receive('', 'alice', { message: { ...post, mentions: [{ key: '@_user_1', id: { open_id: 'ou_bot' } }] } })
        expect(download).toHaveBeenCalledTimes(1)
        expect(upload).toHaveBeenCalledTimes(1)
        expect(send.mock.lastCall).toMatchObject(['alpha-main', { text: '解释这个报错', attachments: [{ mimeType: 'image/png' }] }])
        store.users.addUser(platform, 'bob', 'beta')
        await receive('', 'bob', { message: { chat_type: 'p2p', message_type: 'image', message_id: 'om_image', content: '{"image_key":"img_dm"}' } })
        expect(send.mock.lastCall).toMatchObject(['beta-main', { text: '', attachments: [{ mimeType: 'image/png' }] }])
    })

    it('requires a current token, a private human sender, and an app-scoped open ID', async () => {
        await receive('/bind wrong:alpha')
        expect(store.users.getUsersByPlatform(platform)).toEqual([])
        await receive('/bind test-token:alpha', 'alice', { sender: { sender_type: 'user' }, open_id: 'injected' })
        await receive('/bind test-token:alpha', 'alice', { sender: { sender_type: 'app', sender_id: { open_id: 'app' } } })
        await receive('/bind test-token:alpha', 'alice', {
            message: { chat_type: 'group', message_type: 'text', message_id: 'om_2', content: '{"text":"/bind test-token:alpha"}' }
        })
        expect(reply).toHaveBeenCalledTimes(1)
        expect(store.users.getUsersByPlatform(platform)).toEqual([])

        await receive('/bind test-token:alpha')
        await receive('/bind test-token:alpha', 'bob')
        await receive('/bind test-token:beta')
        expect(store.users.getUsersByPlatformAndNamespace(platform, 'alpha').map((u) => u.platformUserId).sort())
            .toEqual(['alice', 'bob'])
        expect(store.users.getUsersByPlatformAndNamespace(platform, 'beta')).toEqual([])
        token = 'new-token'
        await receive('/bind test-token', 'carol')
        expect(store.users.getUser(platform, 'carol')).toBeNull()
        await receive('/bind new-token', 'carol')
        expect(store.users.getUser(platform, 'carol')?.namespace).toBe('default')
    })

    it('routes prompts and agent commands only to active sessions in the bound namespace', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        store.users.addUser('feishu:another-app', 'other', 'beta')
        await receive('/send beta-main hello')
        await receive('hello', 'other')
        expect(send).not.toHaveBeenCalled()
        sessions.push(session('alpha-secondary', 'alpha'))
        await receive('/send alp ambiguous')
        await receive('ambiguous')
        expect(send).not.toHaveBeenCalled()
        expect(reply).toHaveBeenCalledTimes(4)
        reply.mockClear()
        await receive('/send alpha-s code\n    indented')
        expect(send).toHaveBeenCalledWith('alpha-secondary', {
            text: 'code\n    indented', sentFrom: 'feishu', localId: expect.stringContaining(platform + ':om_1:')
        })
        await receive('/compact')
        expect(send.mock.lastCall?.[0]).toBe('alpha-secondary')
        await receive('continue')
        expect(send.mock.lastCall?.[0]).toBe('alpha-secondary')
        expect(reply).not.toHaveBeenCalled()
        await receive('/cmds')
        expect(commands).toHaveBeenCalledWith('alpha-secondary', 'claude')
        expect(reply.mock.lastCall?.[0].data.content).toContain('/compact')
        await receive('/sessions')
        expect(reply.mock.lastCall?.[0].data.content).not.toContain('beta-main')
    })

    it('starts one native OnIt reaction per routed message without waiting for the reaction', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        const calls: string[] = []
        let finish!: (result: { code: number }) => void
        reaction.mockImplementationOnce(() => {
            calls.push('reaction')
            return new Promise((resolve) => { finish = resolve })
        })
        send.mockImplementationOnce(async () => { calls.push('send') })
        await receive('/sessions')
        await receive('/send unknown hello')
        await receive('unbound prompt', 'bob')
        expect(reaction).not.toHaveBeenCalled()
        reply.mockClear()

        try {
            await receive('question')
            expect(calls).toEqual(['reaction', 'send'])
            await receive('question')
            expect(reaction).toHaveBeenCalledTimes(1)
            expect(reaction).toHaveBeenCalledWith({
                path: { message_id: 'om_1' },
                data: { reaction_type: { emoji_type: 'OnIt' } }
            })
            expect(reply).not.toHaveBeenCalled()
        } finally {
            finish?.({ code: 0 })
        }
    })

    it('still submits the prompt when the reaction is denied', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        const warning = spyOn(console, 'warn').mockImplementation(() => {})
        reaction.mockRejectedValueOnce(new Error('private diagnostics'))
        await receive('/send alpha-main hello')
        expect(reaction).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledTimes(1)
        expect(reply).not.toHaveBeenCalled()
        expect(JSON.stringify(warning.mock.calls)).not.toContain('private diagnostics')
    })

    it('replies when submitting a prompt fails', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        send.mockRejectedValueOnce(new Error('internal details'))
        await receive('hello')
        expect(JSON.parse(reply.mock.lastCall![0].data.content)).toEqual({ text: 'HAPI could not process this request.' })
    })

    it('delivers just the assistant text and stays quiet when the session becomes ready', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        store.users.addUser(platform, 'bob', 'beta')
        const active = sessions[0]
        active.metadata!.path = '/projects/alpha'
        await bot.sendMessage(active, 'Done.\n\n    indented')
        await bot.sendReady(active)
        expect(create).toHaveBeenCalledTimes(1)
        expect(create.mock.lastCall?.[0].data).toEqual({
            receive_id: 'alice', msg_type: 'text', content: JSON.stringify({ text: 'Done.\n\n    indented' })
        })
    })

    async function submit(parent: string, openId: string, text: string): Promise<string> {
        await receive(text, openId, {
            message: { chat_type: 'p2p', message_type: 'text', message_id: parent, content: JSON.stringify({ text }) }
        })
        return (send.mock.lastCall![1] as { localId: string }).localId
    }

    it('quotes the turn’s own prompt for each sender and sends normal DMs to other recipients', async () => {
        for (const id of ['alice', 'bob', 'cal']) store.users.addUser(platform, id, 'alpha')
        sessions.push(session('alpha-two', 'alpha'))
        const first = await submit('om_first', 'alice', '/send alpha-main hi')
        const second = await submit('om_second', 'alice', 'follow up')
        const third = await submit('om_third', 'bob', '/send alpha-main hello')
        await submit('om_elsewhere', 'alice', '/send alpha-two another session')
        expect(reply).not.toHaveBeenCalled()
        const text = 'word'.repeat(501)
        await bot.sendMessage(sessions[0], text, [first, third])
        const parents = reply.mock.calls.map(([args]) => args.path.message_id)
        expect(parents.filter((id) => id === 'om_first')).toHaveLength(2)
        expect(parents.filter((id) => id === 'om_third')).toHaveLength(2)
        expect(parents).toHaveLength(4)
        expect(create.mock.calls.map(([args]) => args.data.receive_id)).toEqual(['cal', 'cal'])

        reply.mockClear()
        await bot.sendMessage(sessions[0], 'second answer', [second, first])
        expect(reply.mock.calls.map(([args]) => args.path.message_id)).toEqual(['om_second'])
    })

    it('rejects forged or out-of-scope parents and unsigned legacy identifiers', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        const source = await submit('om_real', 'alice', 'hello')
        await bot.sendMessage(sessions[0], 'answer', [source.replace('om_real', 'om_unrelated'), platform + ':om_real'])
        await bot.sendMessage(session('other', 'alpha'), 'answer', [source])
        await bot.sendMessage(sessions[0], 'answer', [source.replace(appId, 'another-app')])
        expect(reply).not.toHaveBeenCalled()
        expect(create).toHaveBeenCalledTimes(3)
    })

    it('falls back to direct delivery for a deleted parent, but never resends after an ambiguous error', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        const source = await submit('om_real', 'alice', 'hello')
        reply.mockRejectedValueOnce({ response: { status: 400, data: { code: 230110 } } })
        await bot.sendMessage(sessions[0], 'x'.repeat(2001), [source])
        expect(reply).toHaveBeenCalledTimes(1)
        expect(create).toHaveBeenCalledTimes(2)
        create.mockClear()
        reply.mockRejectedValueOnce(new Error('network timeout'))
        await bot.sendMessage(sessions[0], 'could already have arrived', [source])
        expect(create).not.toHaveBeenCalled()
    })

    it('quotes Markdown tables as native rich text and preserves the same content in peer DMs', async () => {
        for (const id of ['alice', 'bob']) store.users.addUser(platform, id, 'alpha')
        const source = await submit('om_table', 'alice', 'show tools')
        const markdown = '## Tools\n\n| Server | Purpose |\n| --- | --- |\n| **HAPI** | Run jobs |'
        await bot.sendMessage(sessions[0], markdown, [source])
        const expected = { msg_type: 'post', content: JSON.stringify({
            zh_cn: { title: '', content: [[{ tag: 'md', text: markdown }]] }
        }) }
        expect(reply.mock.lastCall?.[0]).toEqual({ path: { message_id: 'om_table' }, data: expected })
        expect(create.mock.lastCall?.[0].data).toEqual({ receive_id: 'bob', ...expected })
    })

    it('only falls back to plain text on a definitive Markdown format rejection', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        const source = await submit('om_format', 'alice', 'test')
        reply.mockRejectedValueOnce({ response: { data: { code: 230001 } } })
        await bot.sendMessage(sessions[0], '**answer**', [source])
        expect(reply.mock.calls.map(([args]) => [args.path.message_id, args.data])).toEqual([
            ['om_format', expect.objectContaining({ msg_type: 'post' })],
            ['om_format', { msg_type: 'text', content: JSON.stringify({ text: '**answer**' }) }]
        ])
        reply.mockClear()
        reply.mockRejectedValueOnce(new Error('network timeout'))
        await bot.sendMessage(sessions[0], '**answer**', [source])
        expect(reply).toHaveBeenCalledTimes(1)
        expect(create).not.toHaveBeenCalled()
    })

    it('sends every part of a long answer in order to each bound recipient', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        store.users.addUser(platform, 'bob', 'alpha')
        const text = '文'.repeat(1999) + '🚀\n\n' + 'a'.repeat(2500)
        await bot.sendMessage(sessions[0], text)
        for (const id of ['alice', 'bob']) {
            const parts = create.mock.calls
                .filter(([payload]) => payload.data.receive_id === id)
                .map(([payload]) => JSON.parse(payload.data.content).text as string)
            expect(parts.length).toBeGreaterThan(1)
            expect(parts.every((part) => Array.from(part).length <= 2000)).toBe(true)
            expect(parts.some((part) => part.includes('🚀'))).toBe(true)
            expect(parts.join('')).toBe(text)
        }
    })

    it('validates the actual card operator and live request before every decision', async () => {
        const request = { tool: 'Bash', arguments: { command: 'pwd' } }
        sessions = [
            session('alpha-main', 'alpha', { 'request-1': request, 'request-2': request }),
            session('beta-main', 'beta', { 'foreign-request': request })
        ]
        store.users.addUser(platform, 'alice', 'alpha')
        store.users.addUser(platform, 'bob', 'beta')
        await bot.sendPermissionRequest(sessions[0])
        const delivery = create.mock.lastCall?.[0].data
        expect(delivery?.receive_id).toBe('alice')
        expect(delivery?.msg_type).toBe('interactive')
        const value = JSON.parse(delivery!.content).elements[1].actions[0].value
        expect(value).toEqual({ action: 'approve', sessionId: 'alpha-main', requestId: 'request-1' })
        await click('bob', value.sessionId, value.requestId)
        await dispatch('card.action.trigger', { open_id: 'alice', action: { value } })
        await click('alice', value.sessionId, 'stale-request')
        await receive('/allow request-')
        await receive('/allow foreign-request')
        expect(approve).not.toHaveBeenCalled()
        expect(await click('alice', value.sessionId, value.requestId)).toMatchObject({ toast: { type: 'success' } })
        expect(approve).toHaveBeenCalledWith('alpha-main', 'request-1')
        await receive('/deny request-2')
        expect(deny).toHaveBeenCalledWith('alpha-main', 'request-2')
    })

    it('sends questions without permission buttons and directs the operator to HAPI', async () => {
        store.users.addUser(platform, 'alice', 'alpha')
        sessions = [session('alpha-main', 'alpha', {
            question: { tool: 'request_user_input', arguments: { questions: [{ question: 'Which color?' }] } }
        })]
        await bot.sendPermissionRequest(sessions[0])
        expect(create.mock.lastCall?.[0].data).toMatchObject({ msg_type: 'text', receive_id: 'alice' })
        expect(create.mock.lastCall?.[0].data.content).toContain('Which color?')
        await receive('/allow question')
        await click('alice', 'alpha-main', 'question')
        expect(approve).not.toHaveBeenCalled()
    })

    it('closes the active socket once and can restart', async () => {
        const close = spyOn(lark.WSClient.prototype, 'close')
        await bot.start()
        expect(lark.WSClient.prototype.start).toHaveBeenCalledTimes(1)
        bot.stop()
        bot.stop()
        expect(close).toHaveBeenCalledTimes(1)
        expect(close).toHaveBeenCalledWith({ force: true })
        await bot.start()
        expect(lark.WSClient.prototype.start).toHaveBeenCalledTimes(2)
    })
})
