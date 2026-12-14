/** Governed reference data (versioned together) + the single engine instance. */
import { readFileSync } from 'node:fs';
import { createEngine } from '../src/cps-engine.js';

const load = p => JSON.parse(readFileSync(new URL('../data/' + p, import.meta.url), 'utf8'));

export const data = {
  catalog: load('catalog.v1.0.json'),
  levels: load('levels.v1.0.json'),
  rosetta: load('rosetta.v1.0.json'),
  questions: load('leveling-questions.v1.0.json'),
  market: load('demo-market.json'),
  company: load('demo-company.json'),
};

export const CATALOG_VERSION = data.catalog.catalogVersion;
export const MATCHER_VERSION = 'tfidf-1.0';

export const engine = createEngine({
  catalog: data.catalog.jobs,
  levels: data.levels.levels,
  rosetta: data.rosetta.readAcross,
  systems: data.rosetta.systems,
  questions: data.questions.factors,
});

export const jobByCode = Object.fromEntries(data.catalog.jobs.map(j => [j.code, j]));
