/**
 * How the server reads what clients send, and writes its answers.
 *
 * Clients write their input with superjson: the values as plain JSON, and annotations for what JSON cannot say. This reader
 * follows the two that our inputs need: `undefined`, and the numbers that JSON lacks. Anything else stays as JSON wrote it:
 * a date is its ISO text, a Set is an array, an object that sat in two places is two equal ones. A procedure that wants
 * another type converts it in its input schema (`z.coerce.date()`).
 *
 * The work is in proportion to the size of the input: every value is copied once, and an annotation can only change a value
 * that is there.
 *
 * It also reads the same on every runtime. In the Edge sandbox of `next dev` and `next start` the parsed request belongs to
 * another realm, where superjson does not recognize plain objects and leaves `undefined` as null (superjson#302).
 */
import { transformer } from './trpc.transformer';


export const serverTransformer = {
  input: {
    serialize: transformer.serialize, // tRPC's type asks for it: only clients write inputs
    deserialize: readClientInput,
  },
  output: transformer,
} as const;


type Container = Record<string, unknown>; // an object, or an array by its indices

const NUMBERS_NOT_IN_JSON: ReadonlySet<unknown> = new Set(['NaN', 'Infinity', '-Infinity', '-0']);


function readClientInput(wire: any): any {
  const root: Container = { input: _copyJson(wire?.json) };
  _applyAnnotations(root, 'input', wire?.meta?.values);
  return root.input;
}


/** A copy made of this realm's objects and arrays. As in superjson, a `__proto__` key is left out. */
function _copyJson(value: unknown): unknown {
  if (typeof value !== 'object' || value === null)
    return value;

  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value)
      items.push(_copyJson(item));
    return items;
  }

  const copy: Container = {};
  for (const key of Object.keys(value))
    if (key !== '__proto__')
      copy[key] = _copyJson((value as Container)[key]);
  return copy;
}


/**
 * Restores `parent[key]` and what is inside it.
 * @param annotation superjson's tree: `[type]`, `[type, inside]` or `inside`, an object from paths to more of the same.
 */
function _applyAnnotations(parent: Container, key: string, annotation: unknown): void {
  const [type, inside] = Array.isArray(annotation) ? annotation : [undefined, annotation];
  const value = parent[key];

  if (type === 'undefined' && value === null)
    parent[key] = undefined;
  else if (type === 'number' && NUMBERS_NOT_IN_JSON.has(value))
    parent[key] = Number(value);

  if (_isContainer(value) && _isContainer(inside))
    for (const path of Object.keys(inside)) {
      const keys = _pathToKeys(path);
      const lastKey = keys.pop()!;
      const container = _valueAt(value, keys);
      if (_isContainer(container) && Object.hasOwn(container, lastKey))
        _applyAnnotations(container, lastKey, inside[path]);
    }
}

function _isContainer(value: unknown): value is Container {
  return typeof value === 'object' && value !== null;
}

/** The value found by following the keys, or undefined when one is not there. */
function _valueAt(value: unknown, keys: string[]): unknown {
  for (const key of keys) {
    if (!_isContainer(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

/** superjson's paths: 'a.0.b' -> ['a', '0', 'b']. A backslash escapes a dot or a backslash that belongs to a key. */
function _pathToKeys(path: string): string[] {
  if (!path.includes('\\'))
    return path.split('.');

  const keys: string[] = [];
  let key = '';
  for (let i = 0; i < path.length; i++) {
    const char = path[i];
    if (char === '.') {
      keys.push(key);
      key = '';
    } else if (char === '\\' && (path[i + 1] === '.' || path[i + 1] === '\\'))
      key += path[++i];
    else
      key += char;
  }
  keys.push(key);
  return keys;
}
