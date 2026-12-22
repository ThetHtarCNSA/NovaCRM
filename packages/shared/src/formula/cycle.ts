import { parseFormula } from './parser';
import type { FormulaFieldMeta } from './types';

/**
 * Circular references between formula fields of one object.
 *
 * The graph maps each formula field (lower-case API name) to the fields its
 * formula refers to. Formulas that do not parse have no edges (they cannot be
 * saved, so they only appear in old data).
 */
export type FormulaGraph = ReadonlyMap<string, readonly string[]>;

export function formulaDependencyGraph(
  fields: readonly FormulaFieldMeta[],
  except?: string,
): FormulaGraph {
  const graph = new Map<string, string[]>();
  const skip = except?.toLowerCase();
  for (const field of fields) {
    const key = field.apiName.toLowerCase();
    if (field.type !== 'formula' || key === skip) continue;
    const parsed = parseFormula(field.formula ?? '');
    graph.set(key, parsed.ok ? parsed.references.map((r) => r.toLowerCase()) : []);
  }
  return graph;
}

/**
 * The path from `from` back to `target` through formula references
 * (lower-case API names, starting with `from`, ending with `target`), or null
 * when `from` does not lead to `target`.
 */
export function findFormulaPath(
  graph: FormulaGraph,
  from: string,
  target: string,
): string[] | null {
  const goal = target.toLowerCase();
  const visited = new Set<string>();
  const walk = (name: string, path: string[]): string[] | null => {
    if (name === goal) return [...path, name];
    if (visited.has(name)) return null;
    visited.add(name);
    for (const next of graph.get(name) ?? []) {
      const found = walk(next, [...path, name]);
      if (found) return found;
    }
    return null;
  };
  return walk(from.toLowerCase(), []);
}
