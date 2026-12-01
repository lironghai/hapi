import { logger } from '@/ui/logger';
import { getAgentAvailability } from '@/agent/agentAvailability';
import { listCursorModels } from './cursorModels';

/** Background fill of shared cursor-models cache; does not block runner startup. */
export function scheduleCursorModelsPrewarm(): void {
    if (!getAgentAvailability('cursor').available) return;
    void listCursorModels().catch((error) => {
        logger.debug('[RUNNER RUN] Cursor model pre-warm failed', error);
    });
}
