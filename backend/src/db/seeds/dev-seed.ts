/**
 * Idempotent Local Development Seed for DFN Discovery (`org_id = 'unknown'`)
 * Ensures the local Project Dashboard (http://localhost:3002) renders real
 * Postgres-backed projects, RFQs, factories, quotes, recommendations, and telemetry.
 */

import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import {
  projects,
  jobs,
  factories,
  recommendations,
  quotes,
  project_activities,
  standards_catalog,
} from '../schema';
import { CANONICAL_STANDARDS_FIXTURES } from './standards-seed';
import { importStandardsBulk } from '../../services/standards-service';

const DEV_ORG_ID = 'unknown';

export async function runDevSeed() {
  // 1. Ensure canonical SDO standards are seeded
  const existingStandards = await db.select().from(standards_catalog).limit(1);
  if (existingStandards.length === 0) {
    await importStandardsBulk(CANONICAL_STANDARDS_FIXTURES);
  }

  // 2. Check if dev org already has a project
  const existingProjects = await db
    .select()
    .from(projects)
    .where(eq(projects.org_id, DEV_ORG_ID))
    .limit(1);

  if (existingProjects.length > 0) {
    console.log(`[dev-seed] Existing dev project found for org '${DEV_ORG_ID}', skipping.`);
    return;
  }

  // 3. Seed primary assembly project
  const [project] = await db
    .insert(projects)
    .values({
      org_id: DEV_ORG_ID,
      title: 'Gearbox Housing Assembly',
      description: 'Low-volume CNC aluminum housing, shaft, and mounting bracket run for agro-processing drivetrain.',
      status: 'active',
      budget_ceiling_ngn: 15_000_000,
      target_delivery_date: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      delivery_location: { country: 'Nigeria', region: 'Southwest', state: 'Lagos', lga: 'Ikeja' },
      created_by: 'adebayo-ops',
    })
    .returning();

  // 4. Seed vetted Nigerian cluster factories
  const [f1, f2] = await db
    .insert(factories)
    .values([
      {
        org_id: DEV_ORG_ID,
        factory_name: 'Precision Works Lagos',
        capabilities: { processes: ['cnc_milling', 'cnc_turning', 'surface_grinding'], max_envelope_mm: { x: 800, y: 500, z: 450 } },
        materials: ['aluminum_6061', 'mild_steel', 'stainless_304'],
        capacity_band: 'high',
        locations: [{ country: 'Nigeria', region: 'Southwest', state: 'Lagos', lga: 'Ikeja' }],
        certifications: ['NIS ISO 9001:2015'],
        verified_sources: ['cac', 'son_audit'],
        active: true,
      },
      {
        org_id: DEV_ORG_ID,
        factory_name: 'Apex Tooling Ltd (Ogun)',
        capabilities: { processes: ['cnc_milling', 'sheet_metal', 'anodizing'], max_envelope_mm: { x: 1000, y: 600, z: 500 } },
        materials: ['aluminum_6061', 'aluminum_7075', 'carbon_steel'],
        capacity_band: 'medium',
        locations: [{ country: 'Nigeria', region: 'Southwest', state: 'Ogun', lga: 'Ota' }],
        certifications: ['ISO 9001:2015'],
        verified_sources: ['cac', 'cluster_vetting'],
        active: true,
      },
      {
        org_id: DEV_ORG_ID,
        factory_name: 'Aba Industrial Foundry',
        capabilities: { processes: ['sand_casting', 'cnc_turning', 'heat_treatment'], max_envelope_mm: { x: 600, y: 600, z: 400 } },
        materials: ['cast_iron', 'aluminum_6061', 'brass'],
        capacity_band: 'medium',
        locations: [{ country: 'Nigeria', region: 'Southeast', state: 'Abia', lga: 'Aba North' }],
        certifications: ['NIS 368:1997'],
        verified_sources: ['cac'],
        active: true,
      },
    ])
    .returning();

  // 5. Seed RFQs across pipeline stages
  const [rfq1, , rfq3] = await db
    .insert(jobs)
    .values([
      {
        org_id: DEV_ORG_ID,
        created_by: 'adebayo-ops',
        project_id: project.id,
        rfq_code: 'JOB-2026-041',
        company_name: 'Apex AgroDrive',
        product_name: 'Gearbox Housing (Al 6061-T6)',
        process_type: 'cnc_milling',
        material_type: 'aluminum_6061',
        volume_band: 'medium',
        location: { country: 'Nigeria', region: 'Southwest', state: 'Lagos', lga: 'Ikeja' },
        status: 'recommended',
        procurement_stage: 'source',
        target_ceiling_ngn: 15_000_000,
        metadata: {
          cad_telemetry: {
            envelope_mm: { x: 240, y: 185, z: 120 },
            discrete_bodies: 2,
          },
        },
      },
      {
        org_id: DEV_ORG_ID,
        created_by: 'adebayo-ops',
        project_id: project.id,
        rfq_code: 'JOB-2026-042',
        company_name: 'Apex AgroDrive',
        product_name: 'Splined Output Shaft (SS 304)',
        process_type: 'cnc_turning',
        material_type: 'stainless_304',
        volume_band: 'low',
        location: { country: 'Nigeria', region: 'Southwest', state: 'Ogun', lga: 'Ota' },
        status: 'draft',
        procurement_stage: 'draft',
        target_ceiling_ngn: 4_200_000,
      },
      {
        org_id: DEV_ORG_ID,
        created_by: 'adebayo-ops',
        project_id: project.id,
        rfq_code: 'JOB-2026-043',
        company_name: 'Apex AgroDrive',
        product_name: 'Motor Mount Bracket (Anodized)',
        process_type: 'sheet_metal',
        material_type: 'aluminum_6061',
        volume_band: 'medium',
        location: { country: 'Nigeria', region: 'Southeast', state: 'Abia', lga: 'Aba North' },
        status: 'published',
        procurement_stage: 'commit',
        target_ceiling_ngn: 3_100_000,
      },
    ])
    .returning();

  // 6. Seed recommendations for rfq1 & rfq3
  await db.insert(recommendations).values([
    {
      job_id: rfq1.id,
      factory_id: f1.id,
      org_id: DEV_ORG_ID,
      fit_score: 94,
      feasibility_score: 92,
      confidence_score: 89,
      rank: 1,
      component_scores: {
        processMatch: 96,
        materialMatch: 95,
        capacityMatch: 92,
        geographyAndLogistics: 95,
        marketAccess: 88,
        evidenceConfidence: 90,
      },
      evidence: [
        { source: 'son_audit', claim: 'Verified 5-axis CNC tolerance ±0.015mm on Al 6061-T6', confidence: 0.94 },
      ],
    },
    {
      job_id: rfq1.id,
      factory_id: f2.id,
      org_id: DEV_ORG_ID,
      fit_score: 88,
      feasibility_score: 86,
      confidence_score: 84,
      rank: 2,
      component_scores: {
        processMatch: 90,
        materialMatch: 92,
        capacityMatch: 84,
        geographyAndLogistics: 86,
        marketAccess: 85,
        evidenceConfidence: 84,
      },
      evidence: [
        { source: 'cluster_vetting', claim: 'Ogun corridor anodizing + milling line active', confidence: 0.86 },
      ],
    },
  ]);

  // 7. Seed quotes for rfq1 & rfq3
  await db.insert(quotes).values([
    {
      job_id: rfq1.id,
      factory_id: f1.id,
      org_id: DEV_ORG_ID,
      unit_price_ngn: 71_000,
      total_price_ngn: 14_200_000,
      lead_time_days: 7,
      status: 'submitted',
      terms: '50% mobilization / 50% post-FAI',
    },
    {
      job_id: rfq1.id,
      factory_id: f2.id,
      org_id: DEV_ORG_ID,
      unit_price_ngn: 73_500,
      total_price_ngn: 14_700_000,
      lead_time_days: 5,
      status: 'submitted',
      terms: '40% mobilization / 60% delivery',
    },
    {
      job_id: rfq3.id,
      factory_id: f2.id,
      org_id: DEV_ORG_ID,
      unit_price_ngn: 14_500,
      total_price_ngn: 2_900_000,
      lead_time_days: 6,
      status: 'awarded',
      terms: 'Escrow milestone 1 funded',
    },
  ]);

  // 8. Seed activity telemetry
  await db.insert(project_activities).values([
    {
      project_id: project.id,
      job_id: rfq1.id,
      org_id: DEV_ORG_ID,
      event_type: 'quote_submitted',
      title: 'Quote Submitted',
      description: 'Precision Works Lagos submitted ₦14,200,000 (7 days) for JOB-2026-041',
      severity: 'success',
      actor: 'Precision Works Lagos',
    },
    {
      project_id: project.id,
      job_id: rfq1.id,
      org_id: DEV_ORG_ID,
      event_type: 'quote_submitted',
      title: 'Quote Submitted',
      description: 'Apex Tooling Ltd (Ogun) submitted ₦14,700,000 (5 days) for JOB-2026-041',
      severity: 'info',
      actor: 'Apex Tooling Ltd (Ogun)',
    },
    {
      project_id: project.id,
      job_id: rfq3.id,
      org_id: DEV_ORG_ID,
      event_type: 'quote_awarded',
      title: 'Quote Awarded',
      description: 'Motor Mount Bracket awarded to Apex Tooling Ltd (Ogun) for ₦2,900,000',
      severity: 'success',
      actor: 'adebayo-ops',
    },
  ]);

  console.log(`[dev-seed] Seeded Gearbox Housing Assembly project + 3 RFQs + 3 factories for org '${DEV_ORG_ID}'.`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('dev-seed.ts')) {
  runDevSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[dev-seed] Failed:', err);
      process.exit(1);
    });
}
