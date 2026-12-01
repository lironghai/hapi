import { describe, expect, it } from 'bun:test'
import type { SyncEvent } from '../sync/syncEngine'
import { extractAssistantMessageText, extractMessageEventType } from './eventParsing'

describe('extractMessageEventType', () => {
    it('returns the event type from a role-wrapped envelope', () => {
        const event: SyncEvent = {
            type: 'message-received',
            sessionId: 'session-1',
            message: {
                id: 'message-1',
                seq: 1,
                localId: null,
                createdAt: 0,
                content: {
                    role: 'agent',
                    content: {
                        id: 'event-1',
                        type: 'event',
                        data: { type: 'ready' }
                    },
                }
            }
        }

        expect(extractMessageEventType(event)).toBe('ready')
    })

    it('returns the event type from a direct envelope', () => {
        const event: SyncEvent = {
            type: 'message-received',
            sessionId: 'session-1',
            message: {
                id: 'message-2',
                seq: 2,
                localId: null,
                createdAt: 0,
                content: {
                    type: 'event',
                    data: { type: 'ready' }
                }
            }
        }

        expect(extractMessageEventType(event)).toBe('ready')
    })

    it('returns null when the envelope is missing', () => {
        const event: SyncEvent = {
            type: 'message-received',
            sessionId: 'session-1',
            message: {
                id: 'message-3',
                seq: 3,
                localId: null,
                createdAt: 0,
                content: {
                    role: 'agent',
                    content: {
                        type: 'text',
                        text: 'hello'
                    }
                }
            }
        }

        expect(extractMessageEventType(event)).toBeNull()
    })

    it('returns null for non-message events', () => {
        const event: SyncEvent = {
            type: 'session-updated',
            sessionId: 'session-1'
        }

        expect(extractMessageEventType(event)).toBeNull()
    })
})

describe('extractAssistantMessageText for Codex notifications', () => {
    const markdown = [
        'Apply the change below, then see [details](https://example.test/fix).',
        '',
        '```html',
        '    <!-- keep the code example intact -->',
        '```'
    ].join('\n')
    it.each([
        [{ phase: 'commentary' }, null],
        [{ phase: 'partial_answer' }, null],
        [{ phase: 'unknown-phase' }, null],
        [{ phase: 'final_answer' }, 'Visible reply'],
        [{}, 'Visible reply'],
        [{ phase: null }, 'Visible reply'],
        [{ phase: 'final_answer', streamSnapshot: true, live: true }, null],
        [{ phase: 'commentary', streamSnapshot: true, live: false }, null],
        [{ phase: 'final_answer', streamSnapshot: true, live: false }, 'Visible reply'],
        [{ phase: 'final_answer', message: markdown + '\n<!-- private -->\nAGENT_NOTIFY_SUMMARY {"status":"done","summary":"private"}' }, markdown],
        [{ phase: 'final_answer', message: '<!-- private -->' }, null],
        [{ type: 'reasoning' }, null],
        [{ type: 'agent-run-trace', message: { type: 'message', message: 'child reply', phase: 'final_answer' } }, null]
    ] as const)('filters projected message %j', (fields, expected) => {
        const event: SyncEvent = {
            type: 'message-received', sessionId: 'session',
            message: {
                id: 'id', seq: 1, localId: null, createdAt: 0,
                content: { role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Visible reply', ...fields } } }
            }
        }
        expect(extractAssistantMessageText(event, 'codex')).toBe(expected)
    })

    it('keeps the existing text projection for other agents using the same envelope', () => {
        const event: SyncEvent = {
            type: 'message-received', sessionId: 'session',
            message: { id: 'id', seq: 1, localId: null, createdAt: 0, content: {
                role: 'agent', content: { type: 'codex', data: { type: 'message', message: '**Reply**\nbody' } }
            } }
        }
        expect(extractAssistantMessageText(event, 'pi')).toBe('Reply body')
    })
})
