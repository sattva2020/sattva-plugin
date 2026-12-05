// Lets cards.mjs import hooks/sattva.ts, which pulls in the mod's .tsx files. Node strips types from .ts on its own,
// but not from .tsx, so this hook transpiles .tsx with TypeScript (JSX becomes plain calls that only run inside the
// engine; loading the module never calls them). Needs `typescript` reachable through NODE_PATH.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ts = createRequire(import.meta.url)('typescript');
export async function load(url, context, next) {
  if (!url.endsWith('.tsx')) return next(url, context);
  const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h', jsxFragmentFactory: 'Fragment', verbatimModuleSyntax: false },
    fileName: fileURLToPath(url),
  });
  return { format: 'module', source: outputText, shortCircuit: true };
}
