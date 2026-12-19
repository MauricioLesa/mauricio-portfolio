/**
 * Writes infra/bootstrap/{base,api,site}.json (research R4):
 *
 *   cd infra && npx tsx scripts/write-bootstrap-templates.ts
 *
 * base.json is the template the pinned CDK CLI prints with `cdk bootstrap --show-template --json`;
 * api.json and site.json are its patches (lib/bootstrap-templates.ts). Run it after every aws-cdk
 * upgrade, review the diff, and bootstrap again (docs/deploy-api.md). It needs no AWS credentials and
 * is kept from finding any.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BOOTSTRAPS, type Template } from '../lib/bootstrap-templates';

const infraDir = resolve(__dirname, '..');
const outDir = join(infraDir, 'bootstrap');
const cliVersion = (JSON.parse(readFileSync(join(infraDir, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }).devDependencies['aws-cdk'];

const noCredentials = { AWS_CONFIG_FILE: 'none', AWS_SHARED_CREDENTIALS_FILE: 'none', AWS_EC2_METADATA_DISABLED: 'true', AWS_PROFILE: '' };
const shown = spawnSync('npx', ['cdk', 'bootstrap', '--show-template', '--json'], {
  cwd: infraDir,
  encoding: 'utf8',
  env: { ...process.env, ...noCredentials },
  shell: process.platform === 'win32',
});
if (shown.status !== 0) {
  console.error(shown.stderr);
  process.exit(1);
}

const base = JSON.parse(shown.stdout) as Template;
base.Metadata = { GeneratedBy: `cdk bootstrap --show-template --json, aws-cdk ${cliVersion}` };

const write = (name: string, template: Template) => writeFileSync(join(outDir, name), `${JSON.stringify(template, null, 2)}\n`);
write('base.json', base);
for (const [name, bootstrap] of Object.entries(BOOTSTRAPS)) write(`${name}.json`, bootstrap.build(base));
console.log(`write-bootstrap-templates: base.json, api.json and site.json from aws-cdk ${cliVersion}`);
