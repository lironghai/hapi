import { splitMarkdownBlocks } from '@hapi/protocol/messages'

export type FeishuPart =
    | { type: 'text' | 'post' | 'literal'; text: string }
    | { type: 'interactive'; card: object }

// Leave room for the recipient, API fields and serializer overhead under the 30 KB rich-text limit.
const markdownBudget = 26 * 1024
const markdownSyntax = /[*_`~\[\]|]|^ {0,3}(?:#{1,6}\s|>|[-+]\s|\d+[.)]\s|-{3,}\s*$)|(?:https?:\/\/|www\.)/im

function plainParts(text: string, type: 'text' | 'literal' = 'text'): FeishuPart[] {
    return (text.match(/[\s\S]{1,2000}/gu) ?? []).map(chunk => ({ type, text: chunk }))
}

// Each Markdown string is escaped once inside content and again in the API request JSON.
function encodedBytes(text: string): number {
    return Buffer.byteLength(JSON.stringify(JSON.stringify(text)))
}

export function formatFeishuReply(text: string): FeishuPart[] {
    // Both text and md interpret Feishu's <at> extension. Literal post spans safely show examples.
    if (/<at(?:\s|>)/i.test(text)) return plainParts(text, 'literal')
    if (!markdownSyntax.test(text)) return plainParts(text)
    if (encodedBytes(text) <= markdownBudget) return [{ type: 'post', text }]

    // A split through a pipe table or a code fence makes the next post render as bare text.
    const parts: FeishuPart[] = []
    let pending = ''
    let bytes = 0
    let blocks: string[]
    try {
        blocks = splitMarkdownBlocks(text)
    } catch {
        return plainParts(text)
    }
    for (const block of blocks) {
        const blockBytes = encodedBytes(block)
        if (pending && bytes + blockBytes > markdownBudget) {
            parts.push({ type: 'post', text: pending })
            pending = ''
            bytes = 0
        }
        if (blockBytes > markdownBudget) {
            // A single oversized block cannot fit in one rich-text message. Keep its full source.
            parts.push(...plainParts(block))
        } else {
            pending += block
            bytes += blockBytes
        }
    }
    if (pending) parts.push({ type: 'post', text: pending })
    return parts
}

export function serializeFeishuPart(part: FeishuPart) {
    if (part.type === 'interactive') return { msg_type: 'interactive', content: JSON.stringify(part.card) }
    if (part.type === 'text') return { msg_type: 'text', content: JSON.stringify({ text: part.text }) }
    const tag = part.type === 'post' ? 'md' : 'text'
    return { msg_type: 'post', content: JSON.stringify({ zh_cn: { title: '', content: [[{ tag, text: part.text }]] } }) }
}
