import type { AttachmentMetadata } from '@/api/types';
import { MAX_UPLOAD_BYTES } from '@/modules/common/attachmentLimits';
import { readBoundedAttachmentFile } from '@/modules/common/attachmentFile';
import { detectImageMimeType } from '@/modules/common/generatedImages';
import { isAuthorizedUploadFile, isPathWithinUploadDir } from '@/modules/common/handlers/uploads';
import type { UserInput } from '../appServerTypes';

/** Read only files uploaded to this runner for this session, through a verified file handle. */
export async function buildFeishuImageInput(
    text: string, images: readonly AttachmentMetadata[], sessionId: string
): Promise<UserInput[]> {
    const input: UserInput[] = text ? [{ type: 'text', text }] : [];
    let remaining = MAX_UPLOAD_BYTES;
    for (const image of images) {
        if (!isPathWithinUploadDir(image.path, sessionId)) throw new Error('Invalid uploaded image path');
        const bytes = await readBoundedAttachmentFile(image.path, remaining,
            identity => isAuthorizedUploadFile(image.path, sessionId, identity));
        const mime = detectImageMimeType(bytes);
        if (!mime || mime !== image.mimeType) throw new Error('Invalid uploaded image format');
        remaining -= bytes.length;
        input.push({ type: 'image', url: 'data:' + mime + ';base64,' + bytes.toString('base64') });
    }
    return input;
}
