import { Router, Request, Response, NextFunction } from 'express';
import { AppError } from '../middleware/error';
import {
  stageAndClassifyFile,
  listStagedFiles,
  updateStagedFile,
  deleteStagedFile,
  promoteStagedSessionToJob,
  canAccessAttachment,
  VALID_FILE_ROLES,
  VALID_ACCESS_LEVELS,
  GenericFileRole,
  FileAccessLevel,
} from '../services/staged-intake';

const router: Router = Router();

function getOrgContext(req: Request): { orgId: string; userId?: string } {
  const auth = (req as any).auth as { orgId?: string; userId?: string } | undefined;
  return {
    orgId: auth?.orgId || (req.headers['x-org-id'] as string) || 'local-dev-org',
    userId: auth?.userId || (req.headers['x-user-id'] as string) || undefined,
  };
}

/**
 * POST /api/v1/intake/sessions/:sessionId/files
 * Stages and classifies a file prior to job creation.
 */
router.post('/sessions/:sessionId/files', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sessionId } = req.params;
    const { filename, mimeType, sizeBytes, headerSnippet, versionTag, accessLevel } = req.body || {};

    if (!sessionId || !filename || typeof filename !== 'string') {
      throw new AppError(400, 'sessionId and filename are required');
    }

    if (accessLevel !== undefined && !VALID_ACCESS_LEVELS.includes(accessLevel)) {
      throw new AppError(400, `Invalid accessLevel. Expected one of: ${VALID_ACCESS_LEVELS.join(', ')}`);
    }

    const { orgId, userId } = getOrgContext(req);
    const staged = await stageAndClassifyFile({
      sessionId,
      orgId,
      ownerUserId: userId,
      filename,
      mimeType: typeof mimeType === 'string' ? mimeType : undefined,
      sizeBytes: Number(sizeBytes) || 0,
      headerSnippet: typeof headerSnippet === 'string' ? headerSnippet : undefined,
      versionTag: typeof versionTag === 'string' ? versionTag : undefined,
      accessLevel: accessLevel as FileAccessLevel | undefined,
    });

    res.status(201).json(staged);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/intake/sessions/:sessionId/files
 * Lists all staged files for a draft intake session.
 */
router.get('/sessions/:sessionId/files', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sessionId } = req.params;
    const files = await listStagedFiles(sessionId);
    res.json({ sessionId, files });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/v1/intake/sessions/:sessionId/files/:fileId
 * Updates a staged file's role, accessLevel, or versionTag.
 */
router.patch(
  '/sessions/:sessionId/files/:fileId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { sessionId, fileId } = req.params;
      const { role, accessLevel, versionTag } = req.body || {};

      if (role !== undefined && !VALID_FILE_ROLES.includes(role)) {
        throw new AppError(400, `Invalid role. Expected one of: ${VALID_FILE_ROLES.join(', ')}`);
      }
      if (accessLevel !== undefined && !VALID_ACCESS_LEVELS.includes(accessLevel)) {
        throw new AppError(
          400,
          `Invalid accessLevel. Expected one of: ${VALID_ACCESS_LEVELS.join(', ')}`,
        );
      }

      const updated = await updateStagedFile(sessionId, fileId, {
        role: role as GenericFileRole | undefined,
        accessLevel: accessLevel as FileAccessLevel | undefined,
        versionTag: typeof versionTag === 'string' ? versionTag : undefined,
      });

      if (!updated) {
        throw new AppError(404, 'Staged file not found');
      }

      res.json(updated);
    } catch (error) {
      next(error);
    }
  },
);

/**
 * DELETE /api/v1/intake/sessions/:sessionId/files/:fileId
 * Removes a staged file from the draft session.
 */
router.delete(
  '/sessions/:sessionId/files/:fileId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { sessionId, fileId } = req.params;
      const deleted = await deleteStagedFile(sessionId, fileId);
      if (!deleted) {
        throw new AppError(404, 'Staged file not found');
      }
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/intake/sessions/:sessionId/promote
 * Binds all staged files in a draft session to a newly created job.
 */
router.post('/sessions/:sessionId/promote', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sessionId } = req.params;
    const { jobId } = req.body || {};
    if (!jobId || typeof jobId !== 'string') {
      throw new AppError(400, 'jobId is required');
    }
    const result = await promoteStagedSessionToJob(sessionId, jobId);
    res.json({ sessionId, jobId, ...result });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/intake/attachments/check-access
 * Evaluates multi-org / multi-user access policy for a file.
 */
router.post('/attachments/check-access', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { attachment, caller } = req.body || {};
    if (!attachment || !caller) {
      throw new AppError(400, 'attachment and caller are required');
    }
    const decision = canAccessAttachment(attachment, caller);
    res.json(decision);
  } catch (error) {
    next(error);
  }
});

export default router;
