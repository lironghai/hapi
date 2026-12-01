import { randomUUID } from 'node:crypto'
import type * as lark from '@larksuiteoapi/node-sdk'
import { isObject } from '@hapi/protocol'
import type { AttachmentMetadata } from '@hapi/protocol/types'
import type { Store } from '../store'
import type { SyncEngine } from '../sync/syncEngine'

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_MESSAGE_BYTES = 20 * 1024 * 1024

export class FeishuMediaError extends Error {}

export function parseFeishuContent(type: string, raw: string, botMentionKeys: readonly string[] = []): {
    text: string
    imageKeys: string[]
} | null {
    if (!['text', 'image', 'post'].includes(type)) return null
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { throw new FeishuMediaError('无法读取这条飞书消息。') }
    if (!isObject(parsed)) throw new FeishuMediaError('无法读取这条飞书消息。')
    const keys = new Set(botMentionKeys)
    const stripMentions = (value: string) => value.replace(/@_user_\d+\b/g, key => keys.has(key) ? '' : key)
    const images = new Set<string>()
    function addImage(value: unknown): void {
        if (typeof value !== 'string' || !/^img_[\w-]{1,250}$/.test(value)) throw new FeishuMediaError('图片缺少有效的飞书资源标识。')
        images.add(value)
        if (images.size > MAX_IMAGES) throw new FeishuMediaError('每条消息最多支持 4 张图片。')
    }
    if (type === 'text') return typeof parsed.text === 'string' ? { text: stripMentions(parsed.text).trim(), imageKeys: [] } : null
    if (type === 'image') {
        addImage(parsed.image_key)
        return { text: '', imageKeys: [...images] }
    }

    // Receive events normally contain a resolved locale. Also accept the localized post form.
    const post = Array.isArray(parsed.content) ? parsed :
        [parsed.zh_cn, parsed.en_us, ...Object.values(parsed)].find(v => isObject(v) && Array.isArray(v.content))
    if (!isObject(post) || !Array.isArray(post.content)) throw new FeishuMediaError('无法读取这条飞书图文消息。')
    const lines: string[] = []
    if (typeof post.title === 'string' && post.title) lines.push(stripMentions(post.title))
    for (const row of post.content) {
        if (!Array.isArray(row)) continue
        let text = ''
        for (const span of row) {
            if (!isObject(span)) continue
            if (span.tag === 'img') addImage(span.image_key)
            else if (span.tag === 'at' && typeof span.user_id === 'string') {
                if (!keys.has(span.user_id)) text += typeof span.user_name === 'string' ? '@' + span.user_name : span.user_id
            } else if (span.tag === 'a') {
                if (typeof span.text === 'string') text += span.text
                if (typeof span.href === 'string' && span.href !== span.text) text += ' ' + span.href
            } else if (typeof span.text === 'string') text += stripMentions(span.text)
        }
        lines.push(text)
    }
    return { text: lines.join('\n').trim(), imageKeys: [...images] }
}

function imageFormat(bytes: Buffer): { mime: string; ext: string } {
    if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
        bytes.toString('ascii', 12, 16) === 'IHDR') return { mime: 'image/png', ext: 'png' }
    if (bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
    if (bytes.length >= 13 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return { mime: 'image/gif', ext: 'gif' }
    if (bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
    throw new FeishuMediaError('无法识别图片格式，请发送 PNG、JPEG、GIF 或 WebP 图片。')
}

async function downloadImage(client: lark.Client, messageId: string, imageKey: string, limit: number): Promise<Buffer> {
    const resource = await client.im.messageResource.get({
        path: { message_id: messageId, file_key: imageKey }, params: { type: 'image' }
    })
    const stream = resource.getReadableStream()
    const chunks: Buffer[] = []
    let size = 0
    const tooLarge = () => new FeishuMediaError('图片过大：每张最多 10 MiB，每条消息合计最多 20 MiB。')
    const timeout = setTimeout(() => stream.destroy(new Error('Download timeout')), 30_000)
    try {
        if (Number(resource.headers?.['content-length']) > limit) throw tooLarge()
        for await (const chunk of stream) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += buffer.length
            if (size > limit) throw tooLarge()
            chunks.push(buffer)
        }
        return Buffer.concat(chunks, size)
    } finally {
        clearTimeout(timeout)
        stream.destroy()
    }
}

type Prompt = { text: string; sentFrom: 'feishu'; localId: string }
const inFlight = new WeakMap<SyncEngine, Map<string, Promise<void>>>()

export async function sendFeishuPrompt(client: lark.Client, engine: SyncEngine, sessionId: string, messageId: string,
    imageKeys: readonly string[], payload: Prompt, store: Store): Promise<void> {
    if (!imageKeys.length) return engine.sendMessage(sessionId, payload)
    if (imageKeys.length > MAX_IMAGES) throw new FeishuMediaError('每条消息最多支持 4 张图片。')
    let pending = inFlight.get(engine)
    if (!pending) { pending = new Map(); inFlight.set(engine, pending) }
    const key = JSON.stringify([sessionId, payload.localId])
    const previous = pending.get(key)
    if (previous) return previous
    const persisted = () => store.messages.getLocalMessageStates(sessionId, [payload.localId]).length > 0
    if (persisted()) return

    async function submit(): Promise<void> {
        const attachments: AttachmentMetadata[] = []
        let total = 0
        let submitting = false
        try {
            for (const [index, imageKey] of imageKeys.entries()) {
                const bytes = await downloadImage(client, messageId, imageKey, Math.min(MAX_IMAGE_BYTES, MAX_MESSAGE_BYTES - total))
                const { mime, ext } = imageFormat(bytes)
                total += bytes.length
                const filename = 'feishu-image-' + (index + 1) + '.' + ext
                const upload = await engine.uploadFile(sessionId, filename, bytes.toString('base64'), mime)
                if (!upload.success || !upload.path) throw new FeishuMediaError('图片未能传到目标会话，请确认 Runner 在线后重试。')
                attachments.push({ id: randomUUID(), filename, mimeType: mime, size: bytes.length, path: upload.path })
            }
            submitting = true
            await engine.sendMessage(sessionId, { ...payload, attachments })
        } catch (error) {
            // sendMessage can throw after the durable insert. Keep files owned by an accepted prompt.
            if (submitting && persisted()) return
            await Promise.allSettled(attachments.map(a => engine.deleteUploadFile(sessionId, a.path)))
            if (error instanceof FeishuMediaError) throw error
            throw new FeishuMediaError('图片处理失败，请检查飞书消息读取权限和 Runner 连接后重试。')
        }
    }
    const operation = submit()
    pending.set(key, operation)
    try { await operation } finally { pending.delete(key) }
}
