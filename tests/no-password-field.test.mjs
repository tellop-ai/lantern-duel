/**
 * The password-field patterns Tellop reads at the "Put it online" press (`AGENTS.md` rule 1, "Sign-in is Tellop's").
 *
 * An app you put online never asks for a password. Online, every app shares Tellop's app address, and Tellop never
 * asks for a password there: a visitor signs in on Tellop's own address, through `components/ui/tellop-sign-in.jsx`.
 * A password field in an app online would teach people to type a password into a page that is not Tellop's. An app
 * on this Mac may have a sign-in, a sign-up, a password field or an account screen of its own when the person asks
 * for one, so this file never reads the app itself: Tellop's online check does, at the press, with these patterns.
 *
 * The test plants a field in each way it can be written, so a pattern that finds nothing fails.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

/** The folders that hold the app's own code, and what is skipped inside them. */
const FOLDERS = ['app', 'components', 'hooks', 'lib'];
const SKIPPED = new Set(['node_modules', 'generated']);
const CODE = /\.(?:[cm]?js|jsx|tsx?)$/u;
/**
 * A field of the password kind, however it is written: an attribute, a prop, a property, or what it fills, on one
 * line or across lines.
 */
const PASSWORD = [
  /\btype\s*[:=]\s*\{?\s*(['"`])password\1/giu,
  /\bautocomplete\s*[:=]\s*\{?\s*(['"`])(?:current|new)-password\1/giu,
];

/** Each password field under `root`'s code folders, as `file:line`. */
function passwordFields(root) {
  const found = [];
  let read = 0;
  const walk = (folder) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const at = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) walk(at);
      } else if (entry.isFile() && CODE.test(entry.name)) {
        read += 1;
        const text = readFileSync(at, 'utf8');
        const lines = new Set();
        for (const pattern of PASSWORD) {
          for (const match of text.matchAll(pattern)) lines.add(text.slice(0, match.index).split('\n').length);
        }
        const file = path.relative(root, at).split(path.sep).join('/');
        for (const line of [...lines].sort((a, b) => a - b)) found.push(`${file}:${line}`);
      }
    }
  };
  for (const folder of FOLDERS) walk(path.join(root, folder));
  return { found, read };
}

const planted = mkdtempSync(path.join(tmpdir(), 'no-password-field-'));
after(() => rmSync(planted, { recursive: true, force: true }));

test('the check finds a planted password field, in each way it can be written, and passes an ordinary field', () => {
  mkdirSync(path.join(planted, 'app', 'giris'), { recursive: true });
  mkdirSync(path.join(planted, 'components'), { recursive: true });
  writeFileSync(path.join(planted, 'app', 'giris', 'page.jsx'), [
    "import { Input } from '@/components/ui/input';",
    'export default function Page() {',
    '  return <form><Input name="email" type="email" /><Input name="sifre" type="password" /></form>;',
    '}',
  ].join('\n'));
  writeFileSync(path.join(planted, 'components', 'kinds.jsx'), [
    "const a = <Input type={'password'} />;",
    "const b = <Input type={`PASSWORD`} />;",
    "const c = { type: 'password' };",
    "field.type = 'password';",
    '<Input autoComplete="current-password" />',
    "<Input autocomplete='new-password' />",
    '<Input type="text" name="password-hint" placeholder="password" />',
    '<Input name="pin" type=',
    '  "password" />',
  ].join('\n'));
  const { found, read } = passwordFields(planted);
  assert.equal(read, 2);
  assert.deepEqual(found, [
    'app/giris/page.jsx:3',
    'components/kinds.jsx:1', 'components/kinds.jsx:2', 'components/kinds.jsx:3', 'components/kinds.jsx:4',
    'components/kinds.jsx:5', 'components/kinds.jsx:6', 'components/kinds.jsx:8',
  ]);
});

