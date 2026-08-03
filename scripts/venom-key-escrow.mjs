#!/usr/bin/env node
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const MAGIC = Buffer.from('VNES1');
async function key(path) {
  const s = await stat(path); if ((s.mode & 0o077) !== 0) throw new Error('External escrow key must be mode 600.');
  const b = Buffer.from((await readFile(path, 'utf8')).trim(), 'base64url');
  if (b.length !== 32) throw new Error('External escrow key must decode to 32 bytes.');
  return b;
}
function seal(data, k) { const n=randomBytes(12), c=createCipheriv('aes-256-gcm',k,n); return Buffer.concat([MAGIC,n,c.update(data),c.final(),c.getAuthTag()]); }
function open(data, k) { if(!data.subarray(0,5).equals(MAGIC)) throw new Error('Invalid escrow bundle.'); const n=data.subarray(5,17), tag=data.subarray(-16), c=createDecipheriv('aes-256-gcm',k,n); c.setAuthTag(tag); return Buffer.concat([c.update(data.subarray(17,-16)),c.final()]); }

async function exportBundle(configDir, keyFile, output) {
  const root=resolve(configDir), files=[];
  async function collect(dir, prefix='') {
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      const absolute=join(dir,entry.name), relative=join(prefix,entry.name);
      if(entry.isDirectory()) await collect(absolute,relative);
      else if(entry.isFile()) files.push({ path:relative, mode:(await stat(absolute)).mode & 0o777, data:(await readFile(absolute)).toString('base64') });
    }
  }
  await collect(root);
  if(!files.some(f=>f.path==='venombot.env')) throw new Error('venombot.env is missing from escrow source.');
  const payload=Buffer.from(JSON.stringify({format:1,createdAt:new Date().toISOString(),files}));
  await writeFile(output,seal(payload,await key(keyFile)),{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({ok:true,action:'export',output:resolve(output),files:files.length,offHostRequired:true}));
}
async function restoreBundle(bundle,keyFile,outDir) {
  const out=resolve(outDir); await mkdir(out,{mode:0o700,recursive:true});
  if((await readdir(out)).length) throw new Error('Escrow restore directory must be empty.');
  const payload=JSON.parse(open(await readFile(bundle),await key(keyFile)).toString('utf8'));
  for(const file of payload.files) {
    if(typeof file.path!=='string'||file.path.includes('..')||file.path.startsWith('/')) throw new Error('Unsafe escrow path.');
    const target=join(out,file.path); await mkdir(resolve(target,'..'),{recursive:true,mode:0o700});
    await writeFile(target,Buffer.from(file.data,'base64'),{mode:file.mode & 0o640,flag:'wx'}); await chmod(target,file.mode & 0o640);
  }
  console.log(JSON.stringify({ok:true,action:'restore',output:out,files:payload.files.length,createdAt:payload.createdAt}));
}
const [action,a,b,c]=process.argv.slice(2);
try { if(action==='export'&&a&&b&&c) await exportBundle(a,b,c); else if(action==='restore'&&a&&b&&c) await restoreBundle(a,b,c); else throw new Error('Usage: venom-key-escrow.mjs export <config-dir> <external-key> <output> | restore <bundle> <external-key> <empty-dir>'); }
catch(error){ console.error(JSON.stringify({ok:false,error:error instanceof Error?error.message:String(error)})); process.exit(1); }
