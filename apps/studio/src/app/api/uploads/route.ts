import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { guardRequest } from '@/lib/security/guard';
import { jsonError, requireRole, requireViewer } from '@/lib/security/http';
import { allowedUploadPath, MAX_UPLOAD_BYTES } from '@/lib/uploads';

/**
 * Issues client upload tokens for Vercel Blob (Req 21.1, 21.2). The browser sends the file straight to Blob; this route
 * only checks the session and limits the token to the user's own folder, video files, and 2 GB.
 */
export async function POST(req: Request): Promise<Response> {
  const blocked = guardRequest(req);
  if (blocked) return blocked;
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  const forbidden = requireRole(viewer, 'editor');
  if (forbidden) return forbidden;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return jsonError(503, 'NOT_CONFIGURED', 'Uploads are not configured on this Studio.');
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return jsonError(400, 'BAD_REQUEST', 'Invalid upload request.');
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!allowedUploadPath(pathname, viewer.workspace.id)) throw new Error('Uploads go to your own folder.');
        return { allowedContentTypes: ['video/*', 'audio/*', 'image/png', 'image/jpeg', 'image/webp'], maximumSizeInBytes: MAX_UPLOAD_BYTES, addRandomSuffix: true, tokenPayload: JSON.stringify({ workspaceId: viewer.workspace.id, userId: viewer.id }) };
      },
      onUploadCompleted: async () => {
        // Nothing to record: the chat message carries the URL, and the media server checks it belongs to this user.
      },
    });
    return Response.json(result);
  } catch (e) {
    return jsonError(400, 'UPLOAD_REFUSED', e instanceof Error ? e.message : 'Upload refused.');
  }
}
