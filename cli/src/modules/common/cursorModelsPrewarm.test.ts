import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const listCursorModelsMock = vi.hoisted(() => vi.fn());
const getAgentAvailabilityMock = vi.hoisted(() => vi.fn());

vi.mock('@/agent/agentAvailability', () => ({
    getAgentAvailability: getAgentAvailabilityMock
}));

vi.mock('./cursorModels', () => ({
    listCursorModels: listCursorModelsMock
}));

import { scheduleCursorModelsPrewarm } from './cursorModelsPrewarm';

beforeEach(() => {
    getAgentAvailabilityMock.mockReturnValue({ agent: 'cursor', available: true });
});

afterEach(() => {
    listCursorModelsMock.mockReset();
    getAgentAvailabilityMock.mockReset();
});

describe('scheduleCursorModelsPrewarm', () => {
    test('does not launch a Cursor probe when the agent is not installed', async () => {
        getAgentAvailabilityMock.mockReturnValue({ agent: 'cursor', available: false, reason: 'not_found' });
        listCursorModelsMock.mockResolvedValue({ success: false, error: 'agent not installed' });

        scheduleCursorModelsPrewarm();
        await Promise.resolve();

        expect(listCursorModelsMock).not.toHaveBeenCalled();
    });

    test('starts a background listCursorModels call', async () => {
        listCursorModelsMock.mockResolvedValue({
            success: true,
            availableModels: [],
            currentModelId: null
        });

        scheduleCursorModelsPrewarm();

        await Promise.resolve();

        expect(listCursorModelsMock).toHaveBeenCalledTimes(1);
    });

    test('swallows listCursorModels failures', async () => {
        listCursorModelsMock.mockRejectedValue(new Error('agent missing'));

        scheduleCursorModelsPrewarm();

        await Promise.resolve();

        expect(listCursorModelsMock).toHaveBeenCalledTimes(1);
    });
});
