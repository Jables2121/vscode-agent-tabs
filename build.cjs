'use strict';
// Portable VSIX packaging. Requires only Node built-ins available in VS Code.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
process.chdir(__dirname);
const pkg = require('./extension/package.json');
assert.match(pkg.version,/^\d+\.\d+\.\d+$/);
assert.equal(pkg.publisher+'.'+pkg.name,'local-tools-jb.saved-chat-tabs');
const test = spawnSync(process.execPath, ['test.cjs'], {stdio:'inherit'});
if (test.error) throw test.error;
if (test.status !== 0) throw Error('Tests failed. No VSIX built.');
const files = ['[Content_Types].xml','extension.vsixmanifest',
  ...['package.json','README.md','LICENSE.txt','extension.js','common.js','agents/registry.js','agents/codex/server.js','agents/codex/adapter.js','panel.html',
      'marked.min.js','Marked License.md','panel.js','style.css','tabs.svg'].map(f=>'extension/'+f)];
function crc32(buf) {
  let crc = -1;
  for (const byte of buf) {
    crc ^= byte;
    for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (~crc)>>>0;
}
// Store a small, deterministic uncompressed ZIP with forward-slash paths.
const body=[],index=[];
let offset=0;
for(const file of files){
  const name=Buffer.from(file);
  let data=fs.readFileSync(file);
  if(file.endsWith('.js')) new vm.Script(data.toString(),{filename:file});
  if(file==='extension.vsixmanifest'){
    const template=data.toString();
    assert(template.includes('{{VERSION}}'));
    data=Buffer.from(template.replaceAll('{{VERSION}}',pkg.version));
  }
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);
  local.writeUInt16LE(0x21,12);
  local.writeUInt32LE(crc32(data),14);
  local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);
  local.writeUInt16LE(name.length,26);
  const central=Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);
  local.copy(central,6,4);
  central.writeUInt32LE(offset,42);
  body.push(local,name,data);index.push(central,name);
  offset+=local.length+name.length+data.length;
}
const end=Buffer.alloc(22),directory=Buffer.concat(index);
end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
const out=path.join('dist','Agent-Tabs-'+pkg.version+'.vsix');
fs.mkdirSync('dist',{recursive:true});
const bytes=Buffer.concat([...body,directory,end]);
fs.writeFileSync(out,bytes);
assert(fs.readFileSync(out).equals(bytes));
console.log('Built '+path.resolve(out));
