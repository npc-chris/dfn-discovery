import { describe, it, expect } from 'vitest';
import {
  classifyFileDeterministically,
  canAccessAttachment,
} from './staged-intake';

describe('staged-intake deterministic classifier (Tier 1)', () => {
  it('detects STEP 3D model, millimeter units, and assembly flag from ISO-10303-21 header', () => {
    const stepHeader = [
      'ISO-10303-21;',
      'HEADER;',
      'FILE_NAME("gearbox_revB.step");',
      'DATA;',
      '#10 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );',
      '#20 = NEXT_ASSEMBLY_USAGE_OCCURRENCE("NAUO1", "housing", $, #1, #2, $);',
    ].join('\n');

    const res = classifyFileDeterministically('gearbox_revB.step', 'application/step', stepHeader);
    expect(res.role).toBe('3d_model');
    expect(res.confidence).toBeGreaterThanOrEqual(95);
    expect(res.extractedMetadata.units).toBe('mm');
    expect(res.extractedMetadata.isAssembly).toBe(true);
    expect(res.extractedMetadata.detectedRevision).toBe('revB');
  });

  it('detects DXF drawing and extracts $INSUNITS = 4 as mm', () => {
    const dxfSnippet = '0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES';
    const res = classifyFileDeterministically('bracket_plate.dxf', 'image/vnd.dxf', dxfSnippet);
    expect(res.role).toBe('drawing');
    expect(res.extractedMetadata.units).toBe('mm');
    expect(res.confidence).toBeGreaterThanOrEqual(90);
  });

  it('classifies CSV with BOM column headers as bom, and ambiguous CSV as unknown', () => {
    const bomCsv = 'Part Number,Description,Qty,Material,Rev\nP-101,M6 Bolt,12,SS316,A';
    const bomRes = classifyFileDeterministically('fasteners.csv', 'text/csv', bomCsv);
    expect(bomRes.role).toBe('bom');
    expect(bomRes.confidence).toBeGreaterThanOrEqual(90);

    const genericCsv = 'col_a,col_b,col_c\n1,2,3';
    const unknownRes = classifyFileDeterministically('notes_export.csv', 'text/csv', genericCsv);
    expect(unknownRes.role).toBe('unknown');
    expect(unknownRes.confidence).toBeLessThan(75);
  });

  it('returns unknown for ambiguous PDFs lacking drawing or specification cues', () => {
    const ambiguousPdf = '%PDF-1.7\n1 0 obj\n(Hello world summary document)\nendobj';
    const res = classifyFileDeterministically('document_01.pdf', 'application/pdf', ambiguousPdf);
    expect(res.role).toBe('unknown');
    expect(res.confidence).toBeLessThan(75);
  });

  it('classifies PDFs with title block cues as drawing and standard cues as specification', () => {
    const drawingPdf = '%PDF-1.7\nTHIRD ANGLE PROJECTION\nDRAWN BY: A. Okafor\nGD&T TOLERANCE\nSCALE: 1:2';
    expect(classifyFileDeterministically('sheet1.pdf', 'application/pdf', drawingPdf).role).toBe('drawing');

    const specPdf = '%PDF-1.7\nSURFACE FINISH SPECIFICATION\nMIL-A-8625 ANODIZING\nHEAT TREAT T6';
    expect(classifyFileDeterministically('req_doc.pdf', 'application/pdf', specPdf).role).toBe('specification');
  });
});

describe('canAccessAttachment multi-org RBAC matrix', () => {
  const baseAttachment = { orgId: 'org-buyer', ownerUserId: 'user-owner' };

  it('enforces Private: owner or org admin only', () => {
    const att = { ...baseAttachment, accessLevel: 'private' as const };
    expect(canAccessAttachment(att, { userId: 'user-owner', orgId: 'org-buyer', orgRole: 'member' }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-admin', orgId: 'org-buyer', orgRole: 'admin' }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-peer', orgId: 'org-buyer', orgRole: 'member' }).allowed).toBe(false);
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: true, hasSignedNda: true }).allowed).toBe(false);
  });

  it('enforces Organization: same org members only', () => {
    const att = { ...baseAttachment, accessLevel: 'organization' as const };
    expect(canAccessAttachment(att, { userId: 'user-peer', orgId: 'org-buyer', orgRole: 'member' }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: true, hasSignedNda: true }).allowed).toBe(false);
  });

  it('enforces Restricted: same org OR invited external org with signed NDA', () => {
    const att = { ...baseAttachment, accessLevel: 'restricted' as const };
    expect(canAccessAttachment(att, { userId: 'user-peer', orgId: 'org-buyer' }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: true, hasSignedNda: true }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: true, hasSignedNda: false }).allowed).toBe(false);
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: false, hasSignedNda: true }).allowed).toBe(false);
  });

  it('enforces Shared: same org OR any invited participant', () => {
    const att = { ...baseAttachment, accessLevel: 'shared' as const };
    expect(canAccessAttachment(att, { userId: 'user-ext', orgId: 'org-supplier', isInvitedToJob: true, hasSignedNda: false }).allowed).toBe(true);
    expect(canAccessAttachment(att, { userId: 'user-random', orgId: 'org-other', isInvitedToJob: false }).allowed).toBe(false);
  });
});
