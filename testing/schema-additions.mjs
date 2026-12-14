import { isDeepStrictEqual } from 'node:util';

// Keep the previously reviewed catalog fingerprint intact. Each additive column
// must match an explicit definition and inherit exactly a reviewed peer's grants.
export function reviewSchemaAdditions(rows, additionalColumns = []) {
  const excluded = new Set();
  for (const column of additionalColumns) {
    const actual = rows.filter(row => row.kind === 'column' && row.name === column.name);
    if (actual.length !== 1 || !isDeepStrictEqual(actual[0].definition, column.definition)) {
      throw new Error(`Unexpected definition for reviewed column ${column.name}`);
    }
    const peerPrefix = `${column.grantsLike}.`;
    const newPrefix = `${column.name}.`;
    const peerGrants = rows.filter(row => row.kind === 'column_grant' && row.name.startsWith(peerPrefix));
    const newGrants = rows.filter(row => row.kind === 'column_grant' && row.name.startsWith(newPrefix));
    const expected = peerGrants.map(row => ({ ...row, name: newPrefix + row.name.slice(peerPrefix.length) })).sort((a, b) => a.name.localeCompare(b.name));
    const actualGrants = [...newGrants].sort((a, b) => a.name.localeCompare(b.name));
    if (!peerGrants.length || !isDeepStrictEqual(actualGrants, expected)) {
      throw new Error(`Unexpected grants for reviewed column ${column.name}`);
    }
    excluded.add(actual[0]);
    newGrants.forEach(row => excluded.add(row));
  }
  return rows.filter(row => !excluded.has(row));
}
