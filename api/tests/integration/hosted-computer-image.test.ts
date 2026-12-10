import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

// Explicit opt-in; only an already-built local image, never pull or use a live
// hosted session. The image supplies Linux UID semantics; current source is
// bundled into stdin so this test exercises the actual executor under review.
const image = process.env.WEAVZ_COMPUTER_TEST_IMAGE
if (image && !/^(?:localhost\/)?weavz-hosted-computer:[a-zA-Z0-9_.-]+$/.test(image)) throw new Error('Use an existing local weavz-hosted-computer image')
describe.skipIf(!image)('hosted computer real-image checkpoint boundary', () => {
  it('checkpoints browser-private workspace resources without granting the agent their permissions or following outside links', async () => {
    const result = await build({
      entryPoints: [resolve(import.meta.dirname, '../../../workers/computer-control/container/runtime.ts')],
      bundle: true, write: false, format: 'esm', platform: 'node', target: 'node22', external: ['node:*', 'ws'], logLevel: 'silent',
    })
    const driver = `
import * as fixtureFs from 'node:fs/promises';
import fixtureAssert from 'node:assert/strict';
await fixtureFs.chown('/workspace',1001,1000); await fixtureFs.chmod('/workspace',0o2770);
const fixtureExecutor = createLinuxDesktopExecutor();
const fixtureContext = {signal:new AbortController().signal,assertActive(){}};
await fixtureExecutor.importWorkspace({version:1,files:[{path:'restored.txt',base64:'cmVzdG9yZWQ='}]});
fixtureAssert.equal((await fixtureFs.stat('/workspace/restored.txt')).uid,1001,'Import must stay untrusted UID');
await fixtureFs.writeFile('/workspace/native-https.html','<title>Example Domain</title>');
await fixtureFs.chown('/workspace/native-https.html',1000,1000); await fixtureFs.chmod('/workspace/native-https.html',0o660);
await fixtureFs.mkdir('/workspace/native-https_files',{mode:0o700}); await fixtureFs.chown('/workspace/native-https_files',1000,1000);
await fixtureFs.writeFile('/workspace/native-https_files/saved_resource.html','Browser resource');
await fixtureFs.chown('/workspace/native-https_files/saved_resource.html',1000,1000); await fixtureFs.chmod('/workspace/native-https_files/saved_resource.html',0o600);
fixtureAssert.match((await fixtureExecutor.execute('file_read',{path:'native-https.html'},fixtureContext)).content,/Example Domain/);
await fixtureAssert.rejects(fixtureExecutor.execute('file_read',{path:'native-https_files/saved_resource.html'},fixtureContext));
const fixtureManifest = await fixtureExecutor.exportWorkspace();
fixtureAssert.deepEqual(fixtureManifest.files.map(f=>f.path).sort(),['native-https.html','native-https_files/saved_resource.html','restored.txt']);
await fixtureExecutor.execute('file_write',{path:'agent.txt',content:'agent'},fixtureContext);
fixtureAssert.equal((await fixtureFs.stat('/workspace/agent.txt')).uid,1001,'File write must stay untrusted UID');
fixtureAssert.equal((await fixtureExecutor.execute('shell_exec',{command:'id -u',timeoutSeconds:3},fixtureContext)).stdout.trim(),'1001','Shell must stay untrusted UID');
await fixtureFs.mkdir('/run/weavz',{recursive:true}); await fixtureFs.writeFile('/run/weavz/Xauthority','fixture-private-cookie',{mode:0o600});
await fixtureAssert.rejects(fixtureExecutor.execute('shell_exec',{command:'cat /run/weavz/Xauthority',timeoutSeconds:3},fixtureContext));
await fixtureAssert.rejects(fixtureExecutor.execute('file_read',{path:'../run/weavz/Xauthority'},fixtureContext));
await fixtureFs.symlink('/run/weavz','/workspace/outside-directory');
await fixtureAssert.rejects(fixtureExecutor.exportWorkspace()); await fixtureFs.unlink('/workspace/outside-directory');
await fixtureFs.symlink('/run/weavz/Xauthority','/workspace/outside-file');
await fixtureAssert.rejects(fixtureExecutor.exportWorkspace()); await fixtureFs.unlink('/workspace/outside-file');
await fixtureFs.link('/run/weavz/Xauthority','/workspace/outside-hardlink');
await fixtureAssert.rejects(fixtureExecutor.exportWorkspace()); await fixtureFs.unlink('/workspace/outside-hardlink');
console.log(JSON.stringify({checkpointFiles:fixtureManifest.files.length,agentUid:1001,trustedExport:true,outsideLinksDenied:true}));
`
    const name = `weavz-checkpoint-fixture-${crypto.randomUUID()}`
    try {
      const run = spawnSync('/usr/local/bin/docker', ['run', '--rm', '-i', '--pull', 'never', '--name', name, '--platform', 'linux/amd64', '--network', 'none', '--memory', '256m', '--cpus', '1', '--pids-limit', '64', '--entrypoint', 'node', image!, '--input-type=module'], {
        input: `${result.outputFiles[0].text}\n${driver}`, encoding: 'utf8', timeout: 40_000, maxBuffer: 2 * 1024 * 1024,
      })
      expect(run.status, run.stderr || run.error?.message).toBe(0)
      expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({ checkpointFiles: 3, agentUid: 1001, trustedExport: true, outsideLinksDenied: true })
    } finally {
      spawnSync('/usr/local/bin/docker', ['rm', '-f', name], { encoding: 'utf8', timeout: 10_000 })
    }
  }, 60_000)
})
