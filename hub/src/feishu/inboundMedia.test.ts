import { describe, expect, it, mock } from 'bun:test'
import { Readable } from 'node:stream'
import type * as lark from '@larksuiteoapi/node-sdk'
import type { Store } from '../store'
import type { SyncEngine } from '../sync/syncEngine'
import { parseFeishuContent, sendFeishuPrompt } from './inboundMedia'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+5OcAAAAASUVORK5CYII=', 'base64')
const payload = { text: '这个报错是为什么', localId: 'signed-origin', sentFrom: 'feishu' as const }

function fixture() {
    let persisted = false
    const get = mock(async () => ({ headers: {}, getReadableStream: () => Readable.from([png]) }))
    const uploadFile = mock(async () => ({ success: true, path: 'runner-upload/1.png' }))
    const sendMessage = mock(async () => { persisted = true })
    const deleteUploadFile = mock(async () => ({ success: true }))
    const client = { im: { messageResource: { get } } } as unknown as lark.Client
    const engine = { uploadFile, sendMessage, deleteUploadFile } as unknown as SyncEngine
    const store = { messages: { getLocalMessageStates: () => persisted ? [{}] : [] } } as unknown as Store
    const send = (keys: string[]) => sendFeishuPrompt(client, engine, 'session', 'om_1', keys, payload, store)
    return { get, uploadFile, sendMessage, deleteUploadFile, send, persisted: () => { persisted = true } }
}

describe('Feishu message resource attachments', () => {
    it('parses standalone images, mixed posts and only the authenticated bot mention placeholders', () => {
        expect(parseFeishuContent('image', '{"image_key":"img_v3_test"}')).toEqual({ text: '', imageKeys: ['img_v3_test'] })
        const post = { title: '', content: [
            [{ tag: 'at', user_id: '@_user_1' }, { tag: 'img', image_key: 'img_one' }],
            [{ tag: 'text', text: payload.text }, { tag: 'at', user_id: '@_user_10', user_name: 'Alice' }]
        ] }
        expect(parseFeishuContent('post', JSON.stringify(post), ['@_user_1'])).toEqual({ text: payload.text + '@Alice', imageKeys: ['img_one'] })
        expect(parseFeishuContent('post', JSON.stringify({ zh_cn: post, en_us: post }), ['@_user_1'])?.imageKeys).toEqual(['img_one'])
        expect(parseFeishuContent('text', JSON.stringify({ text: '@_user_1 @_user_10 hi' }), ['@_user_1'])?.text).toBe('@_user_10 hi')
        expect(() => parseFeishuContent('image', '{"image_key":"https://example.invalid/test"}')).toThrow()
        expect(() => parseFeishuContent('post', JSON.stringify({ content: [Array.from({ length: 5 }, (_, i) => ({
            tag: 'img', image_key: 'img_' + i
        }))] }))).toThrow('4')
    })

    it('downloads the authenticated message resource and uploads and enqueues it once, including on redelivery', async () => {
        const f = fixture()
        await Promise.all([f.send(['img_one']), f.send(['img_one'])])
        await f.send(['img_one'])
        expect(f.get).toHaveBeenCalledTimes(1)
        expect(f.get).toHaveBeenCalledWith({ path: { message_id: 'om_1', file_key: 'img_one' }, params: { type: 'image' } })
        expect(f.uploadFile).toHaveBeenCalledWith('session', 'feishu-image-1.png', png.toString('base64'), 'image/png')
        expect(f.sendMessage).toHaveBeenCalledTimes(1)
        expect(f.sendMessage).toHaveBeenCalledWith('session', { ...payload, attachments: [expect.objectContaining({
            filename: 'feishu-image-1.png', mimeType: 'image/png', size: png.length, path: 'runner-upload/1.png'
        })] })
    })

    it('cleans up a partial multi-image upload without sending a partial question', async () => {
        const f = fixture()
        f.get.mockResolvedValueOnce({ headers: {}, getReadableStream: () => Readable.from([png]) })
            .mockResolvedValueOnce({ headers: {}, getReadableStream: () => Readable.from([Buffer.from('not an image')]) })
        await expect(f.send(['img_one', 'img_two'])).rejects.toThrow('格式')
        expect(f.sendMessage).not.toHaveBeenCalled()
        expect(f.deleteUploadFile).toHaveBeenCalledWith('session', 'runner-upload/1.png')
    })

    it('rejects oversized streams even without Content-Length', async () => {
        const f = fixture()
        f.get.mockResolvedValueOnce({ headers: {}, getReadableStream: () => Readable.from([Buffer.alloc(10 * 1024 * 1024), Buffer.from([0])]) })
        await expect(f.send(['img_one'])).rejects.toThrow('10 MiB')
        expect(f.uploadFile).not.toHaveBeenCalled()
    })

    it('keeps accepted uploads when submission reports a late error, and cleans unaccepted uploads', async () => {
        for (const committed of [false, true]) {
            const f = fixture()
            f.sendMessage.mockImplementationOnce(async () => { if (committed) f.persisted(); throw new Error('internal transport info') })
            if (committed) await f.send(['img_one'])
            else await expect(f.send(['img_one'])).rejects.toThrow('图片处理失败')
            expect(f.deleteUploadFile).toHaveBeenCalledTimes(committed ? 0 : 1)
        }
    })
})
