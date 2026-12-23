'use strict';
const path=require('node:path'),fs=require('node:fs');
// Atomic Fedora systems alias /home to /var/home. Keep project symlinks
// unresolved here so checkRoots and file links still check both paths.
const varHome=(()=>{
  if(process.platform!=='linux')return false;
  try{return fs.realpathSync.native('/home')==='/var/home'}catch{return false}
})();
function localPath(value){
  if(typeof value!=='string'||!path.isAbsolute(value))return '';
  // Windows may return a verbatim drive prefix from a canonicalized thread path.
  if(process.platform==='win32')value=value.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
  const resolved=path.resolve(value);
  return varHome&&(resolved==='/home'||resolved.startsWith('/home/'))?'/var'+resolved:resolved;
}
function sameFolder(a,b){
  const left=localPath(a),right=localPath(b);
  return !!left&&!!right&&path.relative(left,right)==='';
}
function validUsage(value){
  return Number.isSafeInteger(value?.used)&&value.used>=0&&Number.isSafeInteger(value.limit)&&value.limit>0;
}
module.exports={localPath,sameFolder,validUsage};
