const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

// Run the real worker and both real dependencies in an isolated Worker-like
// context. Only their known static module boundaries are adapted for the
// CommonJS Node 20 test runner; no production functions are replaced.
function replaceOnce(source, pattern, replacement, filename) {
  const matches = [...source.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))];
  if (matches.length !== 1) {
    throw new Error(`Worker test loader: expected one ${pattern} in ${filename}, found ${matches.length}`);
  }
  return source.replace(pattern, replacement);
}

function loadProductionWorker(HTMLRewriter) {
  const context = vm.createContext({
    URL, Request, Response, Headers, Promise, HTMLRewriter
  });
  const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
  const evaluate = (name, source, parameters = [], values = []) =>
    vm.compileFunction('"use strict";\n' + source, parameters, {
      filename: path.join(ROOT, name),
      parsingContext: context
    })(...values);
  const defaultExport = /^export default\s*\{/m;

  const coreName = '_worker_core.js';
  const baseWorker = evaluate(coreName, replaceOnce(
    read(coreName), defaultExport, 'return {', coreName
  ));

  const gateName = 'mobile_boot_gate.js';
  const gate = evaluate(gateName, replaceOnce(
    read(gateName),
    /^export \{ isHomePagePath, transformHomeBoot \};\s*$/m,
    'return { isHomePagePath, transformHomeBoot };',
    gateName
  ));

  const workerName = '_worker.js';
  let source = read(workerName);
  source = replaceOnce(source,
    /^import baseWorker from '\.\/_worker_core\.js';$/m, '', workerName);
  source = replaceOnce(source,
    /^import \{ isHomePagePath, transformHomeBoot \} from '\.\/mobile_boot_gate\.js';$/m,
    '', workerName);
  source = replaceOnce(source, defaultExport, 'return {', workerName);

  const worker = evaluate(workerName, source,
    ['baseWorker', 'isHomePagePath', 'transformHomeBoot'],
    [baseWorker, gate.isHomePagePath, gate.transformHomeBoot]);
  if (typeof worker?.fetch !== 'function') throw new Error('Worker test loader: missing real fetch handler');
  return worker;
}

module.exports = { loadProductionWorker };
