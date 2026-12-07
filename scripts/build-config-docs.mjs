#!/usr/bin/env node
// @ts-check
// Generates docs/configuration.md from schemas/config.schema.json (13-REQ-15) on two levels
// (13-REQ-35): "Basics" with the options most projects change ("x-basics", in the groups and order
// of BASICS), "Advanced reference" with every public option, its type, allowed values, default and
// description, and the appendix "Internals" with the internal options ("x-internal") and the values
// of the presets ("x-preset", 13-REQ-32). The schema is the single source of the options, defaults
// and descriptions; the output is committed and CI runs this script with --check (13-AC-04).
//
// The schema descriptions refer to specification items, which stay out of the public docs:
// sanitize() removes them, and the generator fails when a reference is left over.
//
// Usage: node scripts/build-config-docs.mjs [--check]
//   --check  do not write; exit 1 when the committed file differs from the generated one
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = join(root, 'schemas');
const outFile = join(root, 'docs/configuration.md');

/** @param {string} name @returns {any} */
const readSchema = (name) => JSON.parse(readFileSync(join(schemaDir, name), 'utf8'));

// --- Spec references ------------------------------------------------------------------------

const SPEC_ID = String.raw`(?:\d{2}-(?:REQ|AC|D|PERF|STAT)-\d+[a-z]?|(?:D|ADR|NF|P|R|S|V)-\d{2,4})`;
/** One part of a parenthesised group that is only a reference. */
const STRONG_PART = new RegExp(
  String.raw`^(?:behaviou?r:\s*)?(?:${SPEC_ID}|\d{2}|\d{2},?\s*chapters?\s+\d+(?:\.\d+)?|chapters?\s+\d+(?:\.\d+)?)$`,
);
/** A section number, a reference only next to other references, e.g. "(00, 4.5)". */
const WEAK_PART = /^\d+(?:\.\d+)*$/;
/** Anything that still looks like a reference after sanitizing. */
const LEFTOVER = new RegExp(
  String.raw`\b${SPEC_ID}\b|<pkg>|<PKG>|\bchapters?\s+\d|\(\s*\d{2}\s*[,)]`,
  'i',
);

/**
 * Removes specification references from a schema description and replaces the package
 * placeholders. A parenthesised group made only of references goes away entirely; references
 * inside a group that also has text are dropped from it. Throws when a reference is left.
 * @param {string} text
 * @returns {string}
 */
export function sanitize(text) {
  let out = text.replaceAll('<PKG>_', 'PW_PERF_').replaceAll('<pkg>', 'pw-perf');
  out = out.replace(/\s*\(([^()]*)\)/g, (group, /** @type {string} */ inner) => {
    const parts = inner.split(/[,;]/).map((part) => part.trim());
    const strong = parts.map((part) => STRONG_PART.test(part));
    if (parts.every((part, i) => strong[i] || WEAK_PART.test(part))) return '';
    if (!strong.some(Boolean)) return group;
    const kept = parts.filter((_, i) => !strong[i]);
    const space = /^\s/.test(group) ? ' ' : '';
    return `${space}(${kept.join(', ')})`;
  });
  out = out.replace(/\s+([.,;:])/g, '$1').trim();
  const leftover = LEFTOVER.exec(out);
  if (leftover !== null) {
    throw new Error(
      `a specification reference is left in a config description: "${leftover[0]}" in "${out}"`,
    );
  }
  return out;
}

// --- Schema walking ---------------------------------------------------------------------------

/**
 * Resolves "$ref" (local "#/$defs/..." and "common.schema.json#/$defs/...") recursively. The
 * annotations next to a "$ref" win over those of the target.
 * @param {any} node
 * @param {any} schema the document the node belongs to
 * @returns {any}
 */
function resolve(node, schema) {
  if (node === null || typeof node !== 'object' || typeof node.$ref !== 'string') return node;
  const [file, pointer = ''] = node.$ref.split('#');
  const doc = file === '' ? schema : readSchema(file);
  /** @type {any} */
  let target = doc;
  for (const segment of pointer.split('/').filter(Boolean)) target = target[segment];
  const { $ref: _ref, ...siblings } = node;
  return { ...resolve(target, doc), ...siblings, $doc: doc };
}

/**
 * Puts placeholders and wildcards such as `<prefix>.<kind>[.<env>].json` or
 * `checks.*.margin` in code spans, so Markdown shows them as written.
 * @param {string} text
 * @returns {string}
 */
export function markdown(text) {
  return text.replace(/[^\s()]*[<*][^\s(),;]*/g, (token) => {
    const end = /[.:]$/.test(token) ? token.slice(-1) : '';
    return `\`${token.slice(0, token.length - end.length)}\`${end}`;
  });
}

/** @param {unknown} value */
const code = (value) => `\`${JSON.stringify(value)}\``;

/**
 * Human-readable type of a schema node.
 * @param {any} raw
 * @param {any} schema
 * @returns {string}
 */
function typeOf(raw, schema) {
  if (raw?.$ref === '#/$defs/urlPattern') return '[URL pattern](#url-patterns)';
  const node = resolve(raw, schema);
  const doc = node.$doc ?? schema;
  if (Array.isArray(node.oneOf))
    return node.oneOf.map((/** @type {any} */ n) => typeOf(n, doc)).join(' or ');
  if (Object.hasOwn(node, 'const')) return code(node.const);
  if (Array.isArray(node.enum)) return `one of ${node.enum.map(code).join(', ')}`;
  /** @type {string[]} */
  const limits = [];
  switch (node.type) {
    case 'integer':
    case 'number': {
      if (node.minimum !== undefined && node.maximum !== undefined) {
        limits.push(`${node.minimum} to ${node.maximum}`);
      } else if (node.minimum !== undefined) {
        limits.push(`at least ${node.minimum}`);
      } else if (node.maximum !== undefined) {
        limits.push(`at most ${node.maximum}`);
      }
      return limits.length === 0 ? node.type : `${node.type} (${limits.join(', ')})`;
    }
    case 'string': {
      if (node.pattern !== undefined) limits.push(`matching \`${node.pattern}\``);
      if (node.minLength !== undefined && node.minLength > 0) {
        limits.push(`at least ${node.minLength} character${node.minLength === 1 ? '' : 's'}`);
      }
      if (node.maxLength !== undefined) limits.push(`at most ${node.maxLength} characters`);
      return limits.length === 0 ? 'string' : `string (${limits.join(', ')})`;
    }
    case 'array': {
      if (node.minItems !== undefined && node.minItems > 0) {
        limits.push(`at least ${node.minItems} item${node.minItems === 1 ? '' : 's'}`);
      }
      if (node.uniqueItems === true) limits.push('no duplicates');
      const items = typeOf(node.items ?? {}, doc);
      return `array of ${items}${limits.length === 0 ? '' : `; ${limits.join(', ')}`}`;
    }
    case 'object': {
      if (node.properties === undefined && typeof node.additionalProperties === 'object') {
        const names = node.propertyNames?.pattern;
        const keys = names === undefined ? 'string' : `keys matching \`${names}\``;
        return `object with ${keys} and values of type ${typeOf(node.additionalProperties, doc)}`;
      }
      return 'object';
    }
    case 'boolean':
      return 'boolean';
    case 'null':
      return '`null`';
    default:
      return 'any';
  }
}

/** Options whose generated text needs more than the schema gives. */
export const NOTES = {
  'keys.keyBuilder': {
    type: 'function `({ method, url, resourceType, operation }) => string | undefined` (TypeScript or JavaScript config only)',
    description:
      'Builds the endpoint key of a request yourself. Return a string to use it as the key, or `undefined` to fall back to the built-in rules. For calls of the `request` fixture, `page.request` and `context.request` it gets `resourceType: "request"`, and the key gets the prefix `request ` after it. `operation` holds the operation names read by [`keys.operations`](#keysoperations), or `null`; the request body is never passed. Not allowed in a JSON config file; the run report records it as `"[function]"`.',
  },
  'keys.operations': {
    type: 'array of `{ type: "graphql" | "trpc", match: URL pattern }`',
    description:
      'Endpoints that get a key per operation, such as `POST /graphql#GetTickets` instead of one `POST /graphql` for every GraphQL call. `match` is tested against the URL path without the query; the first matching entry wins. See [Operations](#operations).',
  },
  'keys.idPatterns.number': { description: 'Path segments made only of digits.' },
  'keys.idPatterns.uuid': { description: 'UUIDs in any letter case.' },
  $schema: {
    description:
      'Optional, for editor support in a JSON config file: `"./node_modules/playwright-performance-regression/schemas/config.schema.json"`.',
  },
  'run.apiOnly': {
    after: [
      'A project with API tests and browser tests in one Playwright config measures both on 1 worker. To measure the API tests on more workers, give them their own config (or set the option from an environment variable in the perf config) and run them as a separate perf run:',
      '',
      '```ts',
      '// playwright.api.config.ts: only the API tests, which never open a browser',
      "import { defineConfig } from '@playwright/test';",
      "import { withPerf } from 'playwright-performance-regression/config';",
      '',
      'export default withPerf(',
      "  defineConfig({ testDir: './tests/api', workers: 8 }),",
      '  { run: { apiOnly: true } },',
      ');',
      '```',
      '',
      'After changing `run.apiOnly`, derive thresholds again: the thresholds run then uses another number of workers.',
    ].join('\n'),
  },
};

/**
 * @typedef {{ path: string, depth: number, node: any, raw: any, leaf: boolean, internal: boolean }} Option
 */

/**
 * Every option of the schema in document order, objects with properties before their children.
 * @param {any} schema
 * @returns {Option[]}
 */
export function listOptions(schema) {
  /** @type {Option[]} */
  const out = [];
  /** @param {any} node @param {string} prefix @param {number} depth */
  /** @param {any} node @param {string} prefix @param {number} depth @param {boolean} inside */
  const visit = (node, prefix, depth, inside) => {
    for (const [name, raw] of Object.entries(node.properties ?? {})) {
      const path = prefix === '' ? name : `${prefix}.${name}`;
      const resolved = resolve(raw, schema);
      const leaf = resolved.properties === undefined;
      const internal = inside || resolved['x-internal'] === true;
      const option = { path, depth, node: resolved, raw, leaf, internal };
      out.push(option);
      if (leaf) continue;
      const start = out.length;
      visit(resolved, path, depth + 1, internal);
      // An object whose options are all internal is internal too (e.g. advanced).
      option.internal ||= out.slice(start).every((child) => child.internal);
    }
  };
  visit(schema, '', 0, false);
  return out;
}

const PRESET_PREFIX = 'Internal: set by thresholds.preset.';
/** Internal options used by the thresholds run: a change needs a new thresholds run (03-REQ-33). */
const THRESHOLDS_RUN_OPTIONS = [
  'thresholds.method.frequentMinSamplesPerPass',
  'thresholds.method.fallbackSpread',
  'thresholds.method.minSamples',
  'thresholds.hysteresis',
  'checks.errors.margin',
  'checks.nonSuccess.margin',
];
/** @param {string} path */
const appliesFrom = (path) =>
  THRESHOLDS_RUN_OPTIONS.some((p) => path === p || path.startsWith(`${p}.`))
    ? 'next thresholds run'
    : 'next test run';

/**
 * Values of an option in strict / normal / loose, or null when the preset does not set it.
 * @param {Option} option
 * @returns {[unknown, unknown, unknown] | null}
 */
function presetValues(option) {
  const text = option.raw.description ?? option.node.description ?? '';
  if (!option.leaf || !text.startsWith(PRESET_PREFIX)) return null;
  const preset = option.node['x-preset'] ?? {};
  const normal = option.node.default;
  return [preset.strict ?? normal, normal, preset.loose ?? normal];
}

/**
 * Default of a leaf, from its own "default" or from the default object of its parent (e.g.
 * checks.slowShare.t.api).
 * @param {Option} option
 * @param {Option[]} options
 * @returns {unknown}
 */
function defaultOf(option, options) {
  if (Object.hasOwn(option.node, 'default')) return option.node.default;
  const cut = option.path.lastIndexOf('.');
  const parent = options.find((o) => o.path === option.path.slice(0, cut));
  return parent?.node.default?.[option.path.slice(cut + 1)];
}

/**
 * The section of docs/performance-testing-101.md that explains the effect of an internal option
 * (13-REQ-32, 13-REQ-36), by the longest matching path prefix: [anchor, heading].
 * @type {Readonly<Record<string, [string, string]>>}
 */
const EXPLAINED_IN = {
  'checks.slowShare': ['median-and-p95', 'Median and p95'],
  'checks.errors.margin': ['failing-responses', 'Failing responses'],
  'checks.nonSuccess.margin': ['failing-responses', 'Failing responses'],
  'thresholds.method': ['smallest-detectable-slowdown', 'Smallest detectable slowdown'],
  'thresholds.method.shrinkWeight': ['noise', 'Noise'],
  'thresholds.method.fallbackSpread': ['noise', 'Noise'],
  'thresholds.method.frequentMinSamplesPerPass': [
    'why-some-endpoints-detect-only-big-slowdowns',
    'Why some endpoints detect only big slowdowns',
  ],
  'thresholds.method.approximateSpread': ['approximate-usual-time', 'Approximate usual time'],
  'thresholds.method.confirmationPasses': [
    'why-a-slowdown-must-repeat-in-3-passes',
    'Why a slowdown must repeat in 3 passes',
  ],
  'thresholds.method.environmentWarnFactor': [
    'when-everything-got-slower',
    'When everything got slower',
  ],
  'thresholds.method.lowSensitivityFactor': [
    'why-some-endpoints-detect-only-big-slowdowns',
    'Why some endpoints detect only big slowdowns',
  ],
  'thresholds.method.lowSensitivityShare': [
    'why-some-endpoints-detect-only-big-slowdowns',
    'Why some endpoints detect only big slowdowns',
  ],
  'thresholds.method.minSamples': ['sample-and-cold-sample', 'Sample and cold sample'],
  'thresholds.hysteresis': ['the-usual-time-of-an-endpoint', 'The usual time of an endpoint'],
  'thresholds.loosenWarnRelative': [
    'the-usual-time-of-an-endpoint',
    'The usual time of an endpoint',
  ],
  'thresholds.workloadShift': ['workload-context', 'Workload context'],
  advanced: ['sample-and-cold-sample', 'Sample and cold sample'],
};

/**
 * Link to the section of the 101 page for an internal option; throws when none matches, so a new
 * internal option cannot go without one.
 * @param {string} path
 * @returns {string}
 */
export function explainedIn(path) {
  const prefix = Object.keys(EXPLAINED_IN)
    .filter((p) => path === p || path.startsWith(`${p}.`))
    .sort((a, b) => b.length - a.length)[0];
  const target = prefix === undefined ? undefined : EXPLAINED_IN[prefix];
  if (target === undefined) throw new Error(`No section of performance-testing-101.md for ${path}`);
  return `[${target[1]}](performance-testing-101.md#${target[0]})`;
}

/** Description without the "Internal" prefix, sanitized. @param {Option} option */
function internalText(option) {
  const text = String(option.raw.description ?? option.node.description ?? '');
  const bare = text.replace(/^Internal(?:: set by thresholds\.preset)?\.\s*/u, '');
  return markdown(sanitize(bare));
}

const INTERNALS = `## Internals

These options are set by \`thresholds.preset\` or by the package. You do not need them in everyday
work: to catch smaller slowdowns use \`thresholds.preset: 'strict'\`, for fewer false alarms
\`'loose'\`. Setting any of them gives the warning \`CONFIG_INTERNAL_OPTION\`; the value still applies.
They exist to calibrate the comparison method. Their names and meaning do not change within a major
version; their values may change in a minor release after calibration, always with an entry in the
CHANGELOG. A changed value used by the thresholds run (marked "next thresholds run") takes
effect only after you derive thresholds again.
`;

/**
 * The appendix "Internals" (13-REQ-32): the table of thresholds.method, then the other internal
 * options in schema order.
 * @param {Option[]} options
 * @param {any} schema
 * @returns {string[]}
 */
function internals(options, schema) {
  const internal = options.filter((o) => o.internal);
  const method = internal.filter((o) => o.path.startsWith('thresholds.method.'));
  /** @type {string[]} */
  const lines = [INTERNALS, '### `thresholds.method`', ''];
  const methodNode = internal.find((o) => o.path === 'thresholds.method');
  if (methodNode !== undefined) lines.push(internalText(methodNode), '');
  lines.push(
    '| Option | `strict` | `normal` | `loose` | Meaning | Applies from |',
    '|---|---|---|---|---|---|',
  );
  for (const option of method) {
    const values = presetValues(option) ?? [
      option.node.default,
      option.node.default,
      option.node.default,
    ];
    const from = appliesFrom(option.path);
    lines.push(
      `| \`${option.path}\` | ${values.map(code).join(' | ')} | ${internalText(option)} More: ${explainedIn(option.path)}. | ${from} |`,
    );
  }
  lines.push('');
  for (const option of internal) {
    if (option.path === 'thresholds.method' || option.path.startsWith('thresholds.method.'))
      continue;
    lines.push(`### \`${option.path}\``, '', internalText(option), '');
    if (option.leaf) {
      lines.push(`- Type: ${typeOf(option.raw, schema)}`);
      const values = presetValues(option);
      if (values !== null) {
        lines.push(`- \`strict\` / \`normal\` / \`loose\`: ${values.map(code).join(' / ')}`);
      } else {
        lines.push(`- Default: ${code(defaultOf(option, options))}`);
      }
      if (appliesFrom(option.path) === 'next thresholds run') {
        lines.push('- Applies from: next thresholds run');
      }
      lines.push(`- Explained in: ${explainedIn(option.path)}`);
      lines.push('');
    } else {
      const children = Object.keys(option.node.properties).map(
        (name) => `[\`${name}\`](#${anchor(`${option.path}.${name}`)})`,
      );
      lines.push(`Options: ${children.join(', ')}.`, '');
    }
  }
  return lines;
}

/** GitHub heading anchor of an option heading such as "### `run.env`". */
export const anchor = (/** @type {string} */ path) =>
  path
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/ /g, '-');

const INTRO = `# Configuration

<!-- Generated by scripts/build-config-docs.mjs from schemas/config.schema.json.
     Do not edit by hand: change the schema and run \`pnpm gen:docs\`. -->

Most projects change only the options in [Basics](#basics); every other option has a default that
fits most projects, and without a config all defaults apply.

- [Basics](#basics): the options teams change, with an example each.
- [Advanced reference](#advanced-reference): every option with its type, default and allowed values.
- [Internals](#internals): the values of the comparison method that \`thresholds.preset\` sets.
- New to performance testing? [Performance testing 101 for QA](performance-testing-101.md)
  explains what "usually", "limit" and "confirmed" mean.
- Coming from 1.x: options removed in 2.0 are listed in
  [Upgrading](upgrading.md#removed-options-20).

## Where the config lives

Put the config in \`pw-perf.config.ts\` next to \`playwright.config.ts\` (\`.mts\`, \`.js\`, \`.mjs\`,
\`.cjs\` and \`.json\` work too) and pass it to \`withPerf()\`:

\`\`\`ts
// pw-perf.config.ts
import { definePerfConfig, perfDefaults } from 'playwright-performance-regression';

export default definePerfConfig({
  keys: { origins: { 'https://api.example.com': 'api' } },
  measure: { exclude: [...perfDefaults.measure.exclude, 'intercom.io'] },
});
\`\`\`

\`\`\`ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import { withPerf } from 'playwright-performance-regression/config';
import perfConfig from './pw-perf.config';

export default withPerf(defineConfig({ /* your config */ }), perfConfig);
\`\`\`

- \`definePerfConfig()\` returns its argument unchanged; it only adds type checking. Passing the
  object inline as the second argument of \`withPerf()\` works the same way.
- In a CommonJS \`playwright.config.js\`, a TypeScript config file loaded with \`require()\` arrives
  as \`.default\`: \`withPerf(config, require('./pw-perf.config').default)\`.
- A JSON config can point to the schema for editor completion:
  \`"$schema": "./node_modules/playwright-performance-regression/schemas/config.schema.json"\`.
- Objects are merged with the defaults; an array you set replaces the default array. To extend a
  default list, spread \`perfDefaults\` as in the example above.
- URL patterns may be \`RegExp\` objects and \`keys.keyBuilder\` may be a function only in a
  TypeScript or JavaScript config; a JSON config uses \`{ "regex": "...", "flags": "..." }\`.
- \`PW_PERF_ENV\` overrides \`run.env\`, and \`PW_PERF_PASSES\` overrides \`run.passes.thresholds\`
  in a thresholds run (see [Running](cli.md)). A measurement run has 1 pass and up to 2
  confirmation passes, without an option.
- An invalid config stops the run before any test with a list of all problems; see
  [Troubleshooting](troubleshooting.md).
`;

const URL_PATTERNS = `### URL patterns

\`measure.include\`, \`measure.exclude\` and \`keys.extraIdPatterns\` take a list of patterns:

- a string matches as a case-sensitive substring of the full URL (for \`keys.extraIdPatterns\`:
  a whole path segment, literally);
- \`{ "regex": "...", "flags": "..." }\` is a JavaScript regular expression;
- in a TypeScript or JavaScript config, a \`RegExp\` works as well.

The \`g\` and \`y\` flags are ignored, so a pattern matches the same way on every call.

Example: ids that the built-in \`keys.idPatterns\` miss, such as \`ord.1000\`, \`2026-Q4-17\` or the
fixed id \`demo-tenant\`, split one endpoint into many keys (the run warns with
\`NORMALIZE_HIGH_CARDINALITY\`). Each pattern is tested against one whole path segment:

\`\`\`ts
keys: {
  extraIdPatterns: [
    /^ord\\.[0-9]+$/, // GET /orders/ord.1000 → GET /orders/:id
    /^[0-9]{4}-Q[1-4]-[0-9]+$/, // GET /reports/2026-Q4-17 → GET /reports/:id
    'demo-tenant', // GET /t/demo-tenant/users → GET /t/:id/users
  ],
}
\`\`\`

In a JSON config: \`"extraIdPatterns": [{ "regex": "^ord\\\\.[0-9]+$" }, "demo-tenant"]\`.
`;

const OPERATIONS = `### Operations

GraphQL and tRPC send every call to one URL, so by default all of them share one key, such as
\`POST /graphql\`: a fast and a slow operation mix in one distribution, and a regression of one
operation hides in the median. \`keys.operations\` gives such endpoints a key per operation:

\`\`\`ts
keys: {
  operations: [
    { type: 'graphql', match: '/graphql' }, // Apollo, urql, Relay; Hasury: '/v1/graphql'
    { type: 'trpc', match: /^\\/api\\/trpc\\// }, // Next.js with tRPC
  ],
}
\`\`\`

In a JSON config: \`"operations": [{ "type": "trpc", "match": { "regex": "^/api/trpc/" } }]\`.
\`match\` is a [URL pattern](#url-patterns) tested against the path without the query (a string is
a substring of the path); the first matching entry wins.

| Request | Key |
|---|---|
| \`POST /graphql\` with \`operationName: "GetTickets"\` (or \`query GetTickets { … }\`) | \`POST /graphql#GetTickets\` |
| \`GET /graphql?query=…&operationName=GetTickets\` | \`GET /graphql#GetTickets\` |
| a batch of \`GetUser\` and \`GetTickets\` (Apollo \`BatchHttpLink\`) | \`POST /graphql#GetTickets+GetUser\` |
| a batch of more than 10 operations | the first 10 sorted names, then \`+…(N)\` with the number of names |
| a query without a name (\`{ tickets { id } }\`) | \`POST /graphql#anonymous\` |
| an automatic persisted query without \`operationName\` | \`POST /graphql#persisted\` |
| \`GET /api/trpc/post.byId?input=…\` | \`GET /api/trpc#post.byId\` |
| \`GET /api/trpc/user.me,post.list?batch=1\` | \`GET /api/trpc#post.list+user.me\` |
| no name can be read | \`POST /graphql\`, as without the option (\`COLLECTOR_OPERATION_UNKNOWN\`) |

- **GraphQL** names come from \`operationName\`, else from the first named operation of
  \`query\`; uploads (\`multipart/form-data\`) from the \`operations\` field. Names must follow the
  GraphQL name rules (at most 100 characters).
- **tRPC** names are the procedure names in the path, comma-separated in a batch; the request
  body is never read for tRPC.
- **Batches** are timed as one request: the key of a batch is the time of the whole request, not
  of a single operation. Names are sorted, so the same batch in another order gets the same key.
- A key with an operation has no query part.
- **Privacy:** the request body is read only for \`POST\` requests matching a \`graphql\` entry (and
  the \`data\` or \`multipart\` option of \`request.post()\` calls), up to 64 KB, in the test
  worker. Only the operation names are kept; the body is never written to the sample batch, the
  report or the thresholds files.
- **Thresholds:** enabling or changing \`keys.operations\` changes the keys and the normalization
  fingerprint (\`THRESHOLDS_SOURCE_MISMATCH\`). The old \`POST /graphql\` entry is no longer seen
  (\`THRESHOLDS_UNSEEN_ENTRIES\`) and the operation keys get the default thresholds
  (\`THRESHOLDS_KEYS_ON_DEFAULTS\`) until you derive thresholds again: run
  \`PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 <your test command>\`, review the diff and commit the
  files.
- **\`keys.keyBuilder\`** still comes first: it gets the names as \`operation\`; when it returns
  \`undefined\`, the built-in key with the operation part is used.
- GraphQL subscriptions over WebSocket are not measured.
`;

/**
 * The groups of "Basics" (13-REQ-35) in their order, with the order of the options in a group and
 * a short example of each. Which options belong to a group is written in the schema ("x-basics");
 * the generator fails when the schema and this list differ.
 */
export const BASICS = [
  {
    group: 'measure',
    title: 'What to measure',
    options: [
      { path: 'run.grep', example: "run: { grep: '@perf' }, // only tests tagged @perf" },
      { path: 'measure.api', example: 'measure: { api: false }, // only test.step durations' },
      { path: 'measure.steps', example: 'measure: { steps: false }, // only requests' },
      {
        path: 'measure.exclude',
        example:
          "measure: { exclude: [...perfDefaults.measure.exclude, 'intercom.io'] }, // keep the defaults",
        // run.apiOnly is not a Basics option, only a sentence under the group (13-REQ-45).
        after:
          'If your measured tests never open a browser (API tests only), set run.apiOnly: true in the perf config: perf runs then use the workers of your Playwright config (at most the CPU cores) instead of 1 and take less time. [Reference](#runapionly)',
      },
    ],
  },
  {
    group: 'names',
    title: 'Environments and endpoint names',
    options: [
      { path: 'run.env', example: "run: { env: 'staging' }, // pw-perf-thresholds.staging.json" },
      {
        path: 'keys.origins',
        example: "keys: { origins: { 'https://api.example.com': 'api' } },",
      },
      {
        path: 'keys.operations',
        example: "keys: { operations: [{ type: 'graphql', match: '/graphql' }] },",
      },
    ],
  },
  {
    group: 'sensitivity',
    title: 'Sensitivity and confirmation',
    options: [
      {
        path: 'thresholds.preset',
        example: "thresholds: { preset: 'loose' }, // a shared, noisy environment",
      },
      { path: 'run.confirm', example: 'run: { confirm: false }, // tests that must not run twice' },
      { path: 'run.passes.thresholds', example: 'run: { passes: { thresholds: 7 } },' },
    ],
  },
  {
    group: 'ci',
    title: 'CI',
    options: [
      {
        path: 'report.jobSummary',
        example: 'report: { jobSummary: false }, // no GitHub Actions job summary',
        after:
          'To turn it off for one run, set `PW_PERF_JOB_SUMMARY=0`. What the summary shows and how to post it to a pull request: [Markdown summary](ci.md#markdown-summary).',
      },
    ],
  },
];

const BASICS_EXAMPLE = `A config with a few of these options:

\`\`\`ts
// pw-perf.config.ts
import { definePerfConfig, perfDefaults } from 'playwright-performance-regression';

export default definePerfConfig({
  run: { grep: '@perf' },
  measure: { exclude: [...perfDefaults.measure.exclude, 'intercom.io'] },
  keys: {
    origins: { 'https://api.example.com': 'api' },
    operations: [{ type: 'graphql', match: '/graphql' }],
  },
  thresholds: { preset: 'loose' },
});
\`\`\`
`;

/**
 * First sentence of a description: up to the first period followed by a space or the end, not
 * counting "e.g." and "i.e.".
 * @param {string} text
 * @returns {string}
 */
export function firstSentence(text) {
  const match = /^.*?(?<!\b(?:e\.g|i\.e))\.(?=\s|$)/su.exec(text);
  return (match?.[0] ?? text).trim();
}

/**
 * Description of a public option as the docs show it (NOTES first, then the schema).
 * @param {Option} option
 * @returns {string | undefined}
 */
function descriptionOf(option) {
  const note = /** @type {Record<string, { type?: string, description?: string }>} */ (NOTES)[
    option.path
  ];
  const description = note?.description ?? option.raw.description ?? option.node.description;
  return description === undefined ? undefined : markdown(sanitize(description));
}

/**
 * Checks that the options with "x-basics" in the schema are those of BASICS, in the same groups,
 * and that none of them is internal.
 * @param {Option[]} options
 */
function checkBasics(options) {
  const fromSchema = options
    .filter((o) => (o.raw['x-basics'] ?? o.node['x-basics']) !== undefined)
    .map((o) => `${o.path}:${o.raw['x-basics'] ?? o.node['x-basics']}`)
    .sort();
  const fromList = BASICS.flatMap((g) => g.options.map((o) => `${o.path}:${g.group}`)).sort();
  if (JSON.stringify(fromSchema) !== JSON.stringify(fromList)) {
    throw new Error(
      `"x-basics" in the schema (${fromSchema.join(', ')}) differs from BASICS (${fromList.join(', ')})`,
    );
  }
  const internal = options.filter((o) => o.internal && o.node['x-basics'] !== undefined);
  if (internal.length > 0) {
    throw new Error(`an internal option is in Basics: ${internal.map((o) => o.path).join(', ')}`);
  }
}

/**
 * The section "Basics" (13-REQ-35): each option as a paragraph, without a heading of its own, so
 * the anchors of the options stay in "Advanced reference".
 * @param {Option[]} options
 * @returns {string[]}
 */
function basics(options) {
  /** @type {string[]} */
  const lines = [
    '## Basics',
    '',
    'The options teams change. Each links to its full description in the [Advanced reference](#advanced-reference).',
    '',
  ];
  for (const group of BASICS) {
    lines.push(`### ${group.title}`, '');
    for (const entry of group.options) {
      const option = options.find((o) => o.path === entry.path);
      if (option === undefined) throw new Error(`no option ${entry.path} in the schema`);
      const description = descriptionOf(option) ?? '';
      lines.push(
        `**\`${option.path}\`** · default ${code(option.node.default)} · [Reference](#${anchor(option.path)})`,
        '',
        firstSentence(description),
        '',
        '```ts',
        entry.example,
        '```',
        '',
      );
      if ('after' in entry && entry.after !== undefined) lines.push(entry.after, '');
    }
  }
  lines.push(BASICS_EXAMPLE);
  return lines;
}

/** @returns {Promise<string>} */
export async function generate() {
  const schema = readSchema('config.schema.json');
  const all = listOptions(schema);
  checkBasics(all);
  const options = all.filter((option) => !option.internal);
  /** @type {Map<string, string>} */
  const groupOf = new Map(
    BASICS.flatMap((g) =>
      g.options.map((o) => /** @type {[string, string]} */ ([o.path, g.title])),
    ),
  );
  /** @type {string[]} */
  const lines = [INTRO, ...basics(options)];
  lines.push(
    '## Advanced reference',
    '',
    'Every option with its type, default and allowed values. Options marked "Basics" are also explained, with an example, in [Basics](#basics).',
    '',
  );
  for (const option of options) {
    const indent = '  '.repeat(option.depth);
    lines.push(`${indent}- [\`${option.path}\`](#${anchor(option.path)})`);
  }
  lines.push(
    '- [URL patterns](#url-patterns)',
    '- [Operations](#operations)',
    '',
    'Internal options of the comparison method: [Internals](#internals).',
    '',
  );
  for (const option of options) {
    const note =
      /** @type {Record<string, { type?: string, description?: string, after?: string }>} */ (
        NOTES
      )[option.path];
    lines.push(`### \`${option.path}\``, '');
    const description = descriptionOf(option);
    if (description !== undefined) lines.push(description, '');
    if (option.leaf) {
      lines.push(`- Type: ${note?.type ?? typeOf(option.raw, schema)}`);
      if (Object.hasOwn(option.node, 'default')) {
        lines.push(`- Default: ${code(option.node.default)}`);
      } else {
        lines.push('- Default: none');
      }
      const group = groupOf.get(option.path);
      if (group !== undefined) lines.push(`- Basics: [${group}](#${anchor(group)})`);
      lines.push('');
      if (note?.after !== undefined) lines.push(note.after, '');
    } else {
      const children = Object.keys(option.node.properties)
        .filter((name) => !all.find((o) => o.path === `${option.path}.${name}`)?.internal)
        .map((name) => `[\`${name}\`](#${anchor(`${option.path}.${name}`)})`);
      lines.push(`Options: ${children.join(', ')}.`, '');
    }
  }
  lines.push(URL_PATTERNS, OPERATIONS, ...internals(all, schema));
  const options_ = (await prettier.resolveConfig(outFile)) ?? {};
  return prettier.format(lines.join('\n'), { ...options_, filepath: outFile });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const text = await generate();
  /** @type {string | null} */
  let current;
  try {
    current = readFileSync(outFile, 'utf8');
  } catch {
    current = null;
  }
  const name = relative(root, outFile);
  if (check) {
    if (current !== text) {
      console.error(`${name} is out of date: run \`pnpm gen:docs\` and commit the result.`);
      process.exit(1);
    }
    console.log(`${name} is up to date.`);
  } else {
    writeFileSync(outFile, text);
    console.log(`wrote ${name}`);
  }
}
