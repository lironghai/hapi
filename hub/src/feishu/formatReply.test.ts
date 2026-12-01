import { describe, expect, it } from 'bun:test'
import { formatFeishuReply, serializeFeishuPart } from './formatReply'

describe('Feishu Markdown replies', () => {
    it('keeps ordinary chat, including a literal comparison, as a text message', () => {
        expect(formatFeishuReply('2 < 3')).toEqual([{ type: 'text', text: '2 < 3' }])
    })

    it('renders example Feishu mention markup literally without notifying anyone', () => {
        const source = 'The example is `<at user_id="all"></at>`'
        const part = serializeFeishuPart(formatFeishuReply(source)[0])
        expect(part.msg_type).toBe('post')
        expect(JSON.parse(part.content).zh_cn.content).toEqual([[{ tag: 'text', text: source }]])
    })

    it('keeps each complete table and fenced code block together in long answers', () => {
        const table = '| MCP | Purpose |\n| --- | --- |\n' + '| **DeepWiki** | 查询仓库 |\n'.repeat(180)
        const code = '```js\n' + 'console.log("hello");\n\n'.repeat(400) + '```'
        const source = [table, code, table, code].join('\n\n')
        const parts = formatFeishuReply(source)
        expect(parts.length).toBeGreaterThan(1)
        const texts = parts.map(part => {
            expect(part.type).toBe('post')
            const data = serializeFeishuPart(part)
            expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThan(30 * 1024)
            return JSON.parse(data.content).zh_cn.content[0][0].text as string
        })
        expect(texts.join('')).toBe(source)
        expect(texts.reduce((count, text) => count + text.split(table).length - 1, 0)).toBe(2)
        expect(texts.reduce((count, text) => count + text.split(code).length - 1, 0)).toBe(2)
    })

    it('preserves an oversized indivisible Markdown block as bounded whole Unicode text', () => {
        const source = '```json\n' + '"🚀\\'.repeat(5000) + '\n```'
        const parts = formatFeishuReply(source)
        expect(parts.length).toBeGreaterThan(1)
        const texts = parts.map(part => {
            expect(part.type).toBe('text')
            const data = serializeFeishuPart(part)
            expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThan(30 * 1024)
            return JSON.parse(data.content).text as string
        })
        expect(texts.join('')).toBe(source)
        expect(texts.every(s => !/[\uD800-\uDBFF]$/.test(s))).toBe(true)
    })
})
