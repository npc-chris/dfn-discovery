import crypto from 'node:crypto';
import { db } from '../db/client';
import { attachments } from '../db/schema';
import { and, eq } from 'drizzle-orm';
import { createAIProviderAdapter } from './ai-providers';

export type GenericFileRole =
  | '3d_model'
  | 'drawing'
  | 'bom'
  | 'specification'
  | 'archive'
  | 'supporting_doc'
  | 'unknown';

export type FileAccessLevel = 'private' | 'organization' | 'restricted' | 'shared';

export type FileParseStatus = 'processing' | 'ready' | 'failed' | 'conflict';

export type FileStatusText = 'Reading' | 'Ready' | 'Try again' | 'Try again later';

export const VALID_FILE_ROLES: readonly GenericFileRole[] = [
  '3d_model',
  'drawing',
  'bom',
  'specification',
  'archive',
  'supporting_doc',
  'unknown',
];

export const VALID_ACCESS_LEVELS: readonly FileAccessLevel[] = [
  'private',
  'organization',
  'restricted',
  'shared',
];

export interface StagedFileInput {
  sessionId: string;
  orgId: string;
  ownerUserId?: string;
  filename: string;
  mimeType?: string;
  sizeBytes: number;
  headerSnippet?: string;
  versionTag?: string;
  accessLevel?: FileAccessLevel;
}

export interface ClassificationResult {
  role: GenericFileRole;
  confidence: number; // 0..100
  source: 'deterministic' | 'ai' | 'manual';
  extractedMetadata: {
    units?: string;
    isAssembly?: boolean;
    detectedRevision?: string;
    reason?: string;
  };
}

export interface StagedAttachmentRecord {
  id: string;
  draftSessionId: string;
  jobId: string | null;
  orgId: string;
  ownerUserId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  role: GenericFileRole;
  accessLevel: FileAccessLevel;
  versionTag: string;
  status: FileParseStatus;
  statusText: FileStatusText;
  classificationSource: 'deterministic' | 'ai' | 'manual';
  classificationConfidence: number;
  extractedMetadata: Record<string, unknown>;
  uploadedAt: string;
}

export interface AccessCheckCaller {
  userId: string;
  orgId: string;
  orgRole?: 'owner' | 'admin' | 'member' | 'viewer';
  isInvitedToJob?: boolean;
  hasSignedNda?: boolean;
}

export interface AccessCheckAttachment {
  orgId: string;
  ownerUserId?: string | null;
  accessLevel: FileAccessLevel;
}

const CONFIDENCE_THRESHOLD = 75;

// In-memory fallback store for local dev / environments without an active Postgres connection
const memorySessions = new Map<string, Map<string, StagedAttachmentRecord>>();

function getMemorySession(sessionId: string): Map<string, StagedAttachmentRecord> {
  let session = memorySessions.get(sessionId);
  if (!session) {
    session = new Map();
    memorySessions.set(sessionId, session);
  }
  return session;
}

/**
 * Multi-org / multi-user file access control enforcement.
 * Decoupled from file role: strictly evaluates who may access the file.
 */
export function canAccessAttachment(
  attachment: AccessCheckAttachment,
  caller: AccessCheckCaller,
): { allowed: boolean; reason: string } {
  const isSameOrg = caller.orgId === attachment.orgId;
  const isOwner = Boolean(attachment.ownerUserId && caller.userId === attachment.ownerUserId);
  const isOrgAdmin = isSameOrg && (caller.orgRole === 'owner' || caller.orgRole === 'admin');

  switch (attachment.accessLevel) {
    case 'private':
      if (isOwner || isOrgAdmin) {
        return { allowed: true, reason: 'Owner or organization administrator access' };
      }
      return { allowed: false, reason: 'File is marked Private to its owner' };

    case 'organization':
      if (isSameOrg) {
        return { allowed: true, reason: 'Same-organization member access' };
      }
      return { allowed: false, reason: 'File is restricted to the owning organization' };

    case 'restricted':
      if (isSameOrg) {
        return { allowed: true, reason: 'Owning organization access' };
      }
      if (caller.isInvitedToJob && caller.hasSignedNda) {
        return { allowed: true, reason: 'Approved NDA-verified external partner access' };
      }
      return {
        allowed: false,
        reason: 'File is Restricted; requires job invitation and signed NDA',
      };

    case 'shared':
      if (isSameOrg || caller.isInvitedToJob) {
        return { allowed: true, reason: 'Shared with job participants' };
      }
      return { allowed: false, reason: 'Caller is not an invited participant on this job' };

    default:
      return { allowed: false, reason: 'Unknown access level' };
  }
}

/**
 * Tier 1: Deterministic header & structural sniffer (<50ms, zero external calls).
 * Inspects file bytes/headers first rather than blindly trusting extensions.
 */
export function classifyFileDeterministically(
  filename: string,
  mimeType = '',
  headerSnippet = '',
): ClassificationResult {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const sample = headerSnippet.slice(0, 16384);
  const upper = sample.toUpperCase();
  const lowerName = filename.toLowerCase();

  // Extract revision hint from filename if present (e.g. _revA, _v2.1, -R3)
  const revMatch = filename.match(/(?:^|[-_\s])(rev[\s._-]?[a-z0-9]+|v\d+(?:\.\d+)?)(?=[-_.\s]|$)/i);
  const detectedRevision = revMatch ? revMatch[1].replace(/[_-]/g, ' ').trim() : undefined;

  // 1. STEP (ISO-10303-21)
  if (upper.includes('ISO-10303-21') || ext === 'step' || ext === 'stp') {
    const isAssembly =
      upper.includes('NEXT_ASSEMBLY_USAGE_OCCURRENCE') ||
      upper.includes('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION');
    let units: string | undefined;
    if (upper.includes('CONVERSION_BASED_UNIT') && upper.includes('INCH')) {
      units = 'in';
    } else if (upper.includes('SI_UNIT') && upper.includes('MILLI')) {
      units = 'mm';
    }
    return {
      role: '3d_model',
      confidence: upper.includes('ISO-10303-21') ? 98 : 90,
      source: 'deterministic',
      extractedMetadata: {
        units,
        isAssembly,
        detectedRevision,
        reason: upper.includes('ISO-10303-21')
          ? 'Verified ISO-10303-21 STEP header'
          : 'STEP extension match',
      },
    };
  }

  // 2. IGES / STL / Parasolid / Native 3D CAD
  if (
    ['iges', 'igs', 'stl', 'obj', 'sldprt', 'sldasm', 'prt', 'x_t', 'x_b', 'sat', 'glb', 'gltf', '3mf'].includes(
      ext,
    ) ||
    upper.startsWith('SOLID ')
  ) {
    return {
      role: '3d_model',
      confidence: 94,
      source: 'deterministic',
      extractedMetadata: {
        isAssembly: ext === 'sldasm',
        detectedRevision,
        reason: `Recognized 3D CAD format (.${ext || 'stl'})`,
      },
    };
  }

  // 3. DXF / DWG 2D CAD drawings
  if (ext === 'dxf' || ext === 'dwg' || (upper.includes('SECTION') && upper.includes('ENTITIES'))) {
    let units: string | undefined;
    const insUnitsMatch = sample.match(/\$INSUNITS\s*\r?\n\s*70\s*\r?\n\s*(\d+)/i);
    if (insUnitsMatch) {
      if (insUnitsMatch[1] === '4') units = 'mm';
      else if (insUnitsMatch[1] === '1') units = 'in';
    }
    return {
      role: 'drawing',
      confidence: 95,
      source: 'deterministic',
      extractedMetadata: {
        units,
        detectedRevision,
        reason: 'Recognized 2D CAD drawing format',
      },
    };
  }

  // 4. Archives
  if (['zip', '7z', 'tar', 'gz', 'rar'].includes(ext) || sample.startsWith('PK\x03\x04')) {
    return {
      role: 'archive',
      confidence: 96,
      source: 'deterministic',
      extractedMetadata: {
        detectedRevision,
        reason: 'Compressed archive container',
      },
    };
  }

  // 5. Tabular files (CSV / TSV / XLSX) — check for BOM column headers
  if (['csv', 'tsv', 'xlsx', 'xls'].includes(ext) || mimeType.includes('spreadsheet') || mimeType.includes('csv')) {
    const firstLine = sample.split(/\r?\n/)[0]?.toLowerCase() || '';
    const bomSignals = ['part', 'qty', 'quantity', 'item', 'material', 'rev', 'sku', 'component', 'bom', 'fastener'];
    const headerHits = bomSignals.filter((sig) => firstLine.includes(sig)).length;
    const nameHasBom = /\bbom\b|parts[-_\s]?list|bill[-_\s]?of[-_\s]?mat/i.test(lowerName);

    if (headerHits >= 2 || nameHasBom) {
      return {
        role: 'bom',
        confidence: headerHits >= 2 ? 93 : 86,
        source: 'deterministic',
        extractedMetadata: {
          detectedRevision,
          reason: headerHits >= 2 ? 'Detected structured BOM columns in header row' : 'BOM filename pattern',
        },
      };
    }

    return {
      role: 'unknown',
      confidence: 55,
      source: 'deterministic',
      extractedMetadata: {
        detectedRevision,
        reason: 'Spreadsheet lacks clear BOM header columns',
      },
    };
  }

  // 6. PDF / Documents — inspect text signals conservatively; fall back to unknown if ambiguous
  if (ext === 'pdf' || sample.startsWith('%PDF-') || ['doc', 'docx', 'txt', 'md'].includes(ext)) {
    const drawingKeywords = ['GD&T', 'THIRD ANGLE', 'PROJECTION', 'DRAWN BY', 'TITLE BLOCK', 'UNLESS OTHERWISE SPECIFIED', 'SCALE:'];
    const specKeywords = ['SPECIFICATION', 'ASTM', 'MIL-A-', 'ISO 2768', 'HEAT TREAT', 'SURFACE FINISH', 'ANODIZ', 'COATING', 'INSPECTION'];

    const drawingHits = drawingKeywords.filter((k) => upper.includes(k)).length;
    const specHits = specKeywords.filter((k) => upper.includes(k)).length;

    if (drawingHits >= 2 || /\b(dwg|drawing|blueprint|print)\b/i.test(lowerName)) {
      return {
        role: 'drawing',
        confidence: drawingHits >= 2 ? 86 : 78,
        source: 'deterministic',
        extractedMetadata: {
          detectedRevision,
          reason: 'Matched technical drawing cues',
        },
      };
    }

    if (specHits >= 2 || /\b(spec|specification|finish|standard|requirement|qc|inspection)\b/i.test(lowerName)) {
      return {
        role: 'specification',
        confidence: specHits >= 2 ? 85 : 78,
        source: 'deterministic',
        extractedMetadata: {
          detectedRevision,
          reason: 'Matched specification cues',
        },
      };
    }

    return {
      role: 'unknown',
      confidence: 45,
      source: 'deterministic',
      extractedMetadata: {
        detectedRevision,
        reason: 'Document requires content inspection or manual role selection',
      },
    };
  }

  // 7. Images — supporting context unless ambiguous
  if (['png', 'jpg', 'jpeg', 'webp', 'tiff', 'bmp'].includes(ext) || mimeType.startsWith('image/')) {
    return {
      role: 'supporting_doc',
      confidence: 78,
      source: 'deterministic',
      extractedMetadata: {
        detectedRevision,
        reason: 'Image attachment classified as supporting documentation',
      },
    };
  }

  return {
    role: 'unknown',
    confidence: 20,
    source: 'deterministic',
    extractedMetadata: {
      detectedRevision,
      reason: 'Unrecognized file format',
    },
  };
}

/**
 * Tier 2: Lightweight AI model classifier for ambiguous files (confidence < 75).
 * Only runs when an AI provider API key is configured; returns unknown if still below threshold.
 */
async function classifyWithModel(
  filename: string,
  mimeType: string,
  headerSnippet: string,
  fallback: ClassificationResult,
): Promise<ClassificationResult> {
  const providerName = (process.env.AI_PROVIDER as 'google' | 'openai' | 'anthropic' | undefined) || 'google';
  const apiKey = process.env[`${providerName.toUpperCase()}_API_KEY`];
  if (!apiKey) {
    return fallback;
  }

  try {
    const provider = createAIProviderAdapter(
      {
        provider: providerName,
        apiKey,
      },
      process.env.AI_FAST_MODEL || process.env.AI_MODEL,
    );

    const instructions = [
      'Classify this engineering/manufacturing upload into EXACTLY ONE of these roles:',
      '3d_model, drawing, bom, specification, archive, supporting_doc, unknown.',
      'Return JSON with keys: role, confidence (0-100), reason.',
      'If uncertain (<75 confidence), set role to "unknown".',
    ].join(' ');

    const res = await provider.extract({
      jobId: `intake-${filename}`,
      jobData: {
        filename,
        mimeType: mimeType || 'unknown',
        snippet: headerSnippet.slice(0, 1200),
      },
      instructions,
    });

    const extracted = (res.extracted || {}) as {
      role?: string;
      confidence?: number;
      reason?: string;
    };

    const rawConfidence =
      extracted.confidence !== undefined
        ? Number(extracted.confidence)
        : Math.round((res.confidence || 0) * 100);
    const confidence = Math.max(0, Math.min(100, Math.round(rawConfidence || 0)));
    const candidateRole = VALID_FILE_ROLES.includes(extracted.role as GenericFileRole)
      ? (extracted.role as GenericFileRole)
      : 'unknown';

    return {
      role: confidence >= CONFIDENCE_THRESHOLD ? candidateRole : 'unknown',
      confidence,
      source: 'ai',
      extractedMetadata: {
        ...fallback.extractedMetadata,
        reason: extracted.reason || 'Classified by AI model',
      },
    };
  } catch {
    return fallback;
  }
}

/**
 * Classifies and stages a file prior to job creation.
 */
export async function stageAndClassifyFile(input: StagedFileInput): Promise<StagedAttachmentRecord> {
  const tier1 = classifyFileDeterministically(
    input.filename,
    input.mimeType || '',
    input.headerSnippet || '',
  );

  const classification =
    tier1.confidence < CONFIDENCE_THRESHOLD && input.headerSnippet
      ? await classifyWithModel(input.filename, input.mimeType || '', input.headerSnippet, tier1)
      : tier1;

  const finalRole: GenericFileRole =
    classification.confidence >= CONFIDENCE_THRESHOLD ? classification.role : 'unknown';

  const accessLevel: FileAccessLevel =
    input.accessLevel && VALID_ACCESS_LEVELS.includes(input.accessLevel)
      ? input.accessLevel
      : 'organization';

  const versionTag = input.versionTag || classification.extractedMetadata.detectedRevision || 'v1.0';
  const id = crypto.randomUUID();
  const uploadedAt = new Date().toISOString();

  const record: StagedAttachmentRecord = {
    id,
    draftSessionId: input.sessionId,
    jobId: null,
    orgId: input.orgId,
    ownerUserId: input.ownerUserId || null,
    filename: input.filename,
    mimeType: input.mimeType || 'application/octet-stream',
    sizeBytes: input.sizeBytes,
    role: finalRole,
    accessLevel,
    versionTag,
    status: 'ready',
    statusText: 'Ready',
    classificationSource: classification.source,
    classificationConfidence: classification.confidence,
    extractedMetadata: classification.extractedMetadata,
    uploadedAt,
  };

  // Persist to Postgres if configured; fall back cleanly to memory session store
  try {
    const [inserted] = await db
      .insert(attachments)
      .values({
        id,
        job_id: null,
        draft_session_id: input.sessionId,
        org_id: input.orgId,
        owner_user_id: input.ownerUserId || null,
        filename: record.filename,
        mime_type: record.mimeType,
        size_bytes: record.sizeBytes,
        source_type: 'staged_intake',
        file_role: record.role,
        access_level: record.accessLevel,
        version_tag: record.versionTag,
        parse_status: record.status,
        status_text: record.statusText,
        classification_source: record.classificationSource,
        classification_confidence: record.classificationConfidence,
        extracted_metadata: record.extractedMetadata,
      })
      .returning();

    if (inserted) {
      record.id = inserted.id;
      record.uploadedAt = inserted.uploaded_at.toISOString();
    }
  } catch {
    getMemorySession(input.sessionId).set(record.id, record);
  }

  return record;
}

export async function listStagedFiles(sessionId: string): Promise<StagedAttachmentRecord[]> {
  try {
    const rows = await db
      .select()
      .from(attachments)
      .where(eq(attachments.draft_session_id, sessionId));

    if (rows.length > 0) {
      return rows.map((r) => ({
        id: r.id,
        draftSessionId: r.draft_session_id || sessionId,
        jobId: r.job_id,
        orgId: r.org_id,
        ownerUserId: r.owner_user_id,
        filename: r.filename,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        role: (VALID_FILE_ROLES.includes(r.file_role as GenericFileRole)
          ? r.file_role
          : 'unknown') as GenericFileRole,
        accessLevel: (VALID_ACCESS_LEVELS.includes(r.access_level as FileAccessLevel)
          ? r.access_level
          : 'organization') as FileAccessLevel,
        versionTag: r.version_tag || 'v1.0',
        status: (r.parse_status as FileParseStatus) || 'ready',
        statusText: (r.status_text as FileStatusText) || 'Ready',
        classificationSource:
          (r.classification_source as 'deterministic' | 'ai' | 'manual') || 'deterministic',
        classificationConfidence: r.classification_confidence ?? 0,
        extractedMetadata: (r.extracted_metadata as Record<string, unknown>) || {},
        uploadedAt: r.uploaded_at.toISOString(),
      }));
    }
  } catch {
    // Fall through to memory store
  }

  return Array.from(getMemorySession(sessionId).values());
}

export async function updateStagedFile(
  sessionId: string,
  fileId: string,
  updates: {
    role?: GenericFileRole;
    accessLevel?: FileAccessLevel;
    versionTag?: string;
  },
): Promise<StagedAttachmentRecord | null> {
  try {
    const patch: Record<string, unknown> = {};
    if (updates.role && VALID_FILE_ROLES.includes(updates.role)) {
      patch.file_role = updates.role;
      patch.classification_source = 'manual';
      patch.classification_confidence = 100;
    }
    if (updates.accessLevel && VALID_ACCESS_LEVELS.includes(updates.accessLevel)) {
      patch.access_level = updates.accessLevel;
    }
    if (updates.versionTag !== undefined) {
      patch.version_tag = updates.versionTag;
    }

    const [updated] = await db
      .update(attachments)
      .set(patch)
      .where(and(eq(attachments.id, fileId as any), eq(attachments.draft_session_id, sessionId)))
      .returning();

    if (updated) {
      return {
        id: updated.id,
        draftSessionId: updated.draft_session_id || sessionId,
        jobId: updated.job_id,
        orgId: updated.org_id,
        ownerUserId: updated.owner_user_id,
        filename: updated.filename,
        mimeType: updated.mime_type,
        sizeBytes: updated.size_bytes,
        role: updated.file_role as GenericFileRole,
        accessLevel: updated.access_level as FileAccessLevel,
        versionTag: updated.version_tag || 'v1.0',
        status: (updated.parse_status as FileParseStatus) || 'ready',
        statusText: (updated.status_text as FileStatusText) || 'Ready',
        classificationSource:
          (updated.classification_source as 'deterministic' | 'ai' | 'manual') || 'manual',
        classificationConfidence: updated.classification_confidence ?? 100,
        extractedMetadata: (updated.extracted_metadata as Record<string, unknown>) || {},
        uploadedAt: updated.uploaded_at.toISOString(),
      };
    }
  } catch {
    // Fall through to memory store
  }

  const session = getMemorySession(sessionId);
  const existing = session.get(fileId);
  if (!existing) return null;

  const merged: StagedAttachmentRecord = {
    ...existing,
    ...(updates.role && VALID_FILE_ROLES.includes(updates.role)
      ? { role: updates.role, classificationSource: 'manual', classificationConfidence: 100 }
      : {}),
    ...(updates.accessLevel && VALID_ACCESS_LEVELS.includes(updates.accessLevel)
      ? { accessLevel: updates.accessLevel }
      : {}),
    ...(updates.versionTag !== undefined ? { versionTag: updates.versionTag } : {}),
  };
  session.set(fileId, merged);
  return merged;
}

export async function deleteStagedFile(sessionId: string, fileId: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(attachments)
      .where(and(eq(attachments.id, fileId as any), eq(attachments.draft_session_id, sessionId)))
      .returning();
    if (deleted.length > 0) return true;
  } catch {
    // Fall through to memory store
  }

  return getMemorySession(sessionId).delete(fileId);
}

/**
 * Promotes all staged attachments in a draft session onto a newly created job.
 */
export async function promoteStagedSessionToJob(
  sessionId: string,
  jobId: string,
): Promise<{ promotedCount: number; attachmentIds: string[] }> {
  try {
    const updated = await db
      .update(attachments)
      .set({ job_id: jobId as any, source_type: 'file' })
      .where(eq(attachments.draft_session_id, sessionId))
      .returning({ id: attachments.id });

    if (updated.length > 0) {
      return {
        promotedCount: updated.length,
        attachmentIds: updated.map((r) => r.id),
      };
    }
  } catch {
    // Fall through to memory store
  }

  const session = getMemorySession(sessionId);
  const ids: string[] = [];
  session.forEach((rec) => {
    rec.jobId = jobId;
    ids.push(rec.id);
  });
  return { promotedCount: ids.length, attachmentIds: ids };
}
