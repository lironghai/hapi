import { AGENT_MESSAGE_PAYLOAD_TYPE, isObject } from '@hapi/protocol'
import { extractSearchableMessageText, extractVisibleReplyMarkdown, isLiveStreamSnapshot, unwrapRoleWrappedRecordEnvelope } from '@hapi/protocol/messages'
import type { Session, SyncEvent } from '../sync/syncEngine'

type EventEnvelope = {
    type?: unknown
    data?: unknown
}

function extractEventEnvelope(message: unknown): EventEnvelope | null {
    if (!isObject(message)) {
        return null
    }

    if (message.type === 'event') {
        return message as EventEnvelope
    }

    const content = message.content
    if (!isObject(content) || content.type !== 'event') {
        return null
    }

    return content as EventEnvelope
}

export function extractMessageEventType(event: SyncEvent): string | null {
    if (event.type !== 'message-received') {
        return null
    }

    const message = event.message?.content
    const envelope = extractEventEnvelope(message)
    if (!envelope) {
        return null
    }

    const data = isObject(envelope.data) ? envelope.data : null
    const eventType = data?.type
    return typeof eventType === 'string' ? eventType : null
}

export function extractAssistantMessageText(event: SyncEvent, flavor: string | null | undefined): string | null {
    if (event.type !== 'message-received') return null

    const record = unwrapRoleWrappedRecordEnvelope(event.message.content)
    if (!record || (record.role !== 'agent' && record.role !== 'assistant')) return null
    if (isLiveStreamSnapshot(record) || (isObject(record.meta) && record.meta.sentFrom === 'hapi-system')) return null

    const content = record.content
    const data = isObject(content) && isObject(content.data) ? content.data : null
    if (data?.parentToolUseId || data?.parent_tool_use_id || data?.error) return null
    const codex = flavor === 'codex' || (flavor == null && data?.phase != null)
    if (codex && isObject(content) && content.type === AGENT_MESSAGE_PAYLOAD_TYPE && data?.type === 'message') {
        // Older wrappers emit settled replies without a phase.
        if (data.phase != null && data.phase !== 'final_answer') return null
        return typeof data.message === 'string' ? extractVisibleReplyMarkdown(data.message) : null
    }

    // Use the chat's visible-text projection so tool payloads, reasoning,
    // sidechain output and machine-readable footers stay out of external DMs.
    const visible = extractSearchableMessageText(record)
    return visible?.role === 'assistant' ? visible.text : null
}

/** Accepted human inputs in this answer's native turn, newest first. */
export function getReplySourceLocalIds(event: SyncEvent, session: Session): readonly string[] {
    if (event.type !== 'message-received' || session.metadata?.flavor !== 'codex') return []
    const envelope = unwrapRoleWrappedRecordEnvelope(event.message.content)
    const content = envelope?.content
    if (!isObject(content) || content.type !== AGENT_MESSAGE_PAYLOAD_TYPE || !isObject(content.data)) return []
    const data = content.data
    if (data.type !== 'message') return []
    if (data.input_error === 'image_unavailable' && Array.isArray(data.source_local_ids)) {
        // A definitive runner-side image read failure happens before a native turn exists.
        return data.source_local_ids.filter((id): id is string => typeof id === 'string')
    }
    if (typeof data.turn_id !== 'string' || !data.turn_id) return []
    if (Array.isArray(data.source_local_ids)) return data.source_local_ids.filter((id): id is string => typeof id === 'string')

    // Older live wrappers record accepted inputs only in versioned session metadata.
    return Object.entries(session.metadata.conversationHistoryTurns ?? {})
        .filter(([, turn]) => turn === data.turn_id)
        .map(([id]) => id)
        .reverse()
}
