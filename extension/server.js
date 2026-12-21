'use strict';
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const path=require('node:path');
const fs=require('node:fs');

function findBinary(dir, platform=process.platform, arch=process.arch){
  if(!dir) throw Error('Enable the official OpenAI Codex extension in this VS Code profile, then refresh.');
  const os={win32:'windows',linux:'linux',darwin:'macos'}[platform];
  const cpu=arch==='arm64'?'aarch64':'x86_64';
  const exe=platform==='win32'?'codex.exe':'codex';
  for(const folder of [os+'-'+cpu,platform+'-'+arch,cpu+'-pc-windows-msvc/codex','']){
    const file=path.join(dir,'bin',folder,exe);
    if(fs.existsSync(file)&&fs.statSync(file).isFile())return file;
  }
  throw Error('No bundled Codex executable was found in '+dir+'. The official Codex view remains available.');
}

class Server {
  constructor(file,cwd,onEvent,onClose,env=process.env){
    this.seq=0;this.pending=new Map();this.dead=false;
    const p=this.child=spawn(file,['app-server'],{cwd,env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
    const stop=err=>{
      if(this.dead)return;
      this.dead=true;
      for(const task of this.pending.values())task.reject(err);
      this.pending.clear();onClose(err);
    };
    p.on('error',stop);p.stdin.on('error',stop);
    p.on('close',code=>stop(Error('Codex stopped ('+code+'). Refresh to reconnect.')));
    createInterface({input:p.stdout}).on('line',line=>{
      let msg;try{msg=JSON.parse(line)}catch{return}
      if(msg.method){
        if(msg.id!=null){
          if(['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(msg.method)){
            // Never grant session-wide permissions. Only a native confirmation can accept.
            Promise.resolve().then(()=>onEvent(msg.method,msg.params||{})).catch(()=>false).then(ok=>{
              this.write({id:msg.id,result:{decision:ok===true?'accept':'decline'}});
            });
          }else{
            this.write({id:msg.id,error:{code:-32601,message:'Unsupported in Saved Chats'}});
            onEvent('local/declined',msg.params||{});
          }
        }else onEvent(msg.method,msg.params||{});
        return;
      }
      const job=this.pending.get(msg.id);
      if(!job)return;
      this.pending.delete(msg.id);
      if(msg.error)job.reject(Object.assign(Error(msg.error.message||'Codex error'),{code:msg.error.code}));
      else job.resolve(msg.result);
    });
  }
  write(v){if(!this.dead)this.child.stdin.write(JSON.stringify(v)+'\n')}
  call(method,params={}){
    if(this.dead)return Promise.reject(Error('Codex disconnected. Refresh to retry.'));
    const id=++this.seq;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.pending.delete(id);reject(Error(method+' timed out. Check the thread in Codex before retrying.'));
      },60000);
      this.pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}});
      this.write({method,params,id});
    });
  }
  async init(){
    await this.call('initialize',{clientInfo:{name:'saved_chat_tabs',title:'Saved Chat Tabs',version:require('./package.json').version}});
    this.write({method:'initialized',params:{}});
    return this;
  }
  dispose(){this.child.stdin.end();this.child.kill()}
}
function visible(t){
  return !!t.id && ['cli','vscode','appServer'].includes(t.source) && !t.parentThreadId && !t.agentRole && !t.agentNickname && !t.ephemeral &&
    !/guardian|subagent|review_bot/i.test(t.originator||'') &&
    ![t.name,t.preview,t.threadSource].some(s=>/^\s*(?:guardian(?:[ _-]+review)?\b|sub[ _-]?agent\b)/i.test(s||''));
}
function info(t){
  return {id:t.id,title:(t.name||t.preview||'Untitled chat').replace(/\s+/g,' ').trim().slice(0,160),
    cwd:t.cwd||'',model:t.model||'',provider:t.modelProvider,updated:t.updatedAt||0};
}
async function list(server){
  let cursor;const seen=new Set(), found=new Map();
  do{
    const page=await server.call('thread/list',{currentAccountOnly:true,limit:100,archived:false,sortKey:'updated_at',
      sourceKinds:['vscode','cli','appServer'],cursor});
    for(const t of page.data)if(visible(t))found.set(t.id,info(t));
    cursor=page.nextCursor;
    if(!cursor||seen.has(cursor))break;
    seen.add(cursor);
  }while(found.size<2000 && seen.size<50);
  return [...found.values()].sort((a,b)=>b.updated-a.updated);
}
function messages(turns){
  const rows=[];
  for(const t of turns){
    for(const x of t.items||[]){
      if(x.type==='userMessage')rows.push({who:'You',text:x.content.map(y=>y.text||y.name||'['+y.type+']').join('\n')});
      if(x.type==='agentMessage'&&x.text)rows.push({who:x.phase==='commentary'?'Progress':'Codex',text:x.text});
      if(x.type==='fileChange')rows.push({who:'Changes',text:(x.changes||[]).map(c=>c.path).join('\n')});
    }
    if(t.error?.message)rows.push({who:'Error',text:t.error.message});
  }
  return rows;
}
async function history(server,id,limit){
  let turns,more;
  try{
    const page=await server.call('thread/turns/list',{threadId:id,limit,sortDirection:'desc',itemsView:'full'});
    turns=page.data.slice().reverse();more=!!page.nextCursor;
  }catch(e){
    if(![-32600,-32601,-32602].includes(e.code)&&!/unknown (method|variant)/i.test(e.message))throw e;
    const data=await server.call('thread/read',{threadId:id,includeTurns:true});
    turns=data.thread.turns.slice(-limit);more=data.thread.turns.length>limit;
  }
  return {messages:messages(turns),more,active:turns.at(-1)?.status==='inProgress'};
}
module.exports={Server,findBinary,list,history,visible,info,messages};
