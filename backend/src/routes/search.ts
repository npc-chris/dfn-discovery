/**
 * Platform-wide Search Route
 * Powers the centered TopBar "Search across the platform" (⌘K) palette.
 */

import express, { Router, Request, Response, NextFunction } from 'express';
import { searchPlatformEntities } from '../db/queries';

const router: Router = express.Router();

const ALLOWED_TYPES = new Set(['jobs', 'projects', 'factories', 'standards'] as const);
type SearchEntityType = 'jobs' | 'projects' | 'factories' | 'standards';

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = res.locals.auth;
    const orgId = auth?.orgId || 'unknown';
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (rawQuery.length < 2) {
      res.json({
        query: rawQuery,
        total: 0,
        results: {
          jobs: [],
          projects: [],
          factories: [],
          standards: [],
        },
      });
      return;
    }

    const rawTypes = typeof req.query.types === 'string' ? req.query.types : '';
    const parsedTypes = new Set<SearchEntityType>(
      rawTypes
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter((t): t is SearchEntityType => ALLOWED_TYPES.has(t as SearchEntityType)),
    );
    const activeTypes = parsedTypes.size > 0 ? parsedTypes : new Set<SearchEntityType>(ALLOWED_TYPES);
    const limit = req.query.limit ? Math.min(20, Math.max(1, parseInt(String(req.query.limit), 10) || 5)) : 5;

    const found = await searchPlatformEntities(orgId, rawQuery, {
      types: activeTypes,
      limit,
    });

    const jobs = found.jobs.map((job) => ({
      id: job.id,
      code: job.rfq_code || `RFQ-${job.id.slice(0, 8).toUpperCase()}`,
      title: job.product_name,
      subtitle: `${job.company_name}${job.process_type ? ` · ${job.process_type}` : ''}`,
      stage: job.procurement_stage || 'draft',
      projectId: job.project_id ?? null,
      href: `/?jobId=${job.id}${job.project_id ? `&projectId=${job.project_id}` : ''}`,
    }));

    const projects = found.projects.map((project) => ({
      id: project.id,
      title: project.title,
      status: project.status,
      subtitle: project.description || 'Engineering Assembly Project',
      href: `/?projectId=${project.id}`,
    }));

    const factories = found.factories.map((factory) => ({
      id: factory.id,
      name: factory.factory_name,
      capacityBand: factory.capacity_band,
      locations: factory.locations,
      href: `/network?factoryId=${factory.id}`,
    }));

    const standards = found.standards.map((std) => ({
      id: std.id,
      code: std.standard_code,
      sdo: std.sdo,
      title: std.title,
      category: std.category,
      href: `/ontology?q=${encodeURIComponent(std.standard_code)}`,
    }));

    const total = jobs.length + projects.length + factories.length + standards.length;

    res.json({
      query: rawQuery,
      total,
      results: {
        jobs,
        projects,
        factories,
        standards,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
