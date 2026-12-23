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
          if(msg.method==='item/tool/requestUserInput'){
            Promise.resolve().then(()=>onEvent(msg.method,msg.params||{})).catch(()=>null).then(answers=>{
              if(!this.dead)this.write({id:msg.id,result:{answers:answers||{}}});
            });
          }else if(['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(msg.method)){
              // A single explicit decision applies only to this request.
            Promise.resolve().then(()=>onEvent(msg.method,msg.params||{})).catch(()=>false).then(ok=>{
              this.write({id:msg.id,result:{decision:ok===true?'accept':'decline'}});
            });
          }else{
            this.write({id:msg.id,error:{code:-32601,message:'Unsupported in Agent Tabs'}});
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
    await this.call('initialize',{capabilities:{experimentalApi:true},clientInfo:{name:'saved_chat_tabs',title:'Agent Tabs',version:require('../../package.json').version}});
    this.write({method:'initialized',params:{}});
    return this;
  }
  async close(){
    if(this.dead)return;
    await new Promise(resolve=>{
      const timeout=setTimeout(()=>this.child.kill(),3000);
      this.child.once('close',()=>{clearTimeout(timeout);resolve()});
      this.child.stdin.end();
    });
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
    cwd:t.cwd||'',model:t.model||'',reasoningEffort:t.reasoningEffort,provider:t.modelProvider,updated:t.updatedAt||0};
}
async function list(server,archived=false){
  let cursor;const seen=new Set(), found=new Map();
  do{
    const page=await server.call('thread/list',{currentAccountOnly:true,limit:100,archived,sortKey:'updated_at',
      sourceKinds:['vscode','cli','appServer'],cursor});
    for(const t of page.data)if(visible(t))found.set(t.id,info(t));
    cursor=page.nextCursor;
    if(!cursor||seen.has(cursor))break;
    seen.add(cursor);
  }while(found.size<2000 && seen.size<50);
  return [...found.values()].sort((a,b)=>b.updated-a.updated);
}
function recordEdit(files,c){
  if(!c.path)return;
  const target=c.kind?.move_path||c.path;
  const file=files.get(c.path)||files.get(target)||{path:target,added:0,removed:0,patch:'',missing:false};
  if(target!==c.path)files.delete(c.path);
  file.path=target;files.set(target,file);
  const diff=c.diff?.replace(/\r\n/g,'\n');
  if(!diff){file.missing=true;return}
  const lines=diff.split('\n');
  if(lines.at(-1)==='')lines.pop();
  const unified=lines.some(line=>/^@@ -\d/.test(line));
  const raw=!unified&&['add','delete'].includes(c.kind?.type);
  let hunk=!unified,found=false;
  for(let i=0;i<lines.length;i++){
    if(raw)lines[i]=(c.kind.type==='add'?'+':'-')+lines[i];
    const line=lines[i];
    if(!raw&&line.startsWith('@@')){hunk=true;continue}
    if(!hunk)continue;
    if(!raw&&!unified&&((line.startsWith('--- ')&&lines[i+1]?.startsWith('+++ '))||
      (line.startsWith('+++ ')&&lines[i-1]?.startsWith('--- '))))continue;
    if(line.startsWith('+')){file.added++;found=true}
    if(line.startsWith('-')){file.removed++;found=true}
  }
  if(!found)file.missing=true;
  if(!file.truncated){
    const patch=file.patch+(file.patch?'\n\n':'')+lines.join('\n');
    file.truncated=patch.length>100000;
    file.patch=patch.slice(0,100000);
  }
}
// A question is metadata on an agent message. Its reply is a separate user input.
const opening='<send_user_message_question_reply>',closing='</send_user_message_question_reply>';
function encodeReply(rows){
  if(!Array.isArray(rows)||!rows.length||!rows.every(row=>typeof row.questionItemId==='string'&&
    typeof row.question==='string'&&typeof row.answer==='string'&&row.answer.trim()))throw Error('Invalid question response.');
  return [opening,JSON.stringify(rows),closing].join('\n');
}
function decodeReply(text){
  text=text.trim();
  if(!text.startsWith(opening)||!text.endsWith(closing))return;
  try{
    const data=JSON.parse(text.slice(opening.length,-closing.length)),rows=Array.isArray(data)?data:[data];
    encodeReply(rows);
    return rows;
  }catch{}
}
function promptData(x){
  const questions=x.questions.map((q,i)=>({...q,id:JSON.stringify(['request_user_input_async',x.id,i])}));
  let text=x.text?.trim()||'';
  // Only strip a trailing list when it reproduces the structured choices exactly.
  for(const q of [...questions].reverse()){
    const pos=text.lastIndexOf(q.title);
    if(pos<0)continue;
    const lines=text.slice(pos+q.title.length).split('\n').map(s=>s.trim().replace(/^(?:[-*+•]|\d+[.)])\s+/,'')).filter(Boolean);
    if(!lines.length||JSON.stringify(lines)===JSON.stringify(q.options))text=text.slice(0,pos).trimEnd();
  }
  return {text:[text,...questions.map(q=>q.title)].filter(Boolean).join('\n\n'),questions};
}
function messages(turns){
  const rows=[];
  for(const t of turns){
    const steps=[],files=new Map(),answers=[];
    const start=rows.length;
    for(const x of t.items||[]){
      if(x.type==='userMessage'||(x.type==='steeringUserMessage'&&(x.status==='accepted'||x.steerAcknowledged))){
        const images=[],parts=[];
        for(const y of x.content||[]){
          if(y.type==='image'||y.type==='localImage'){
            if(typeof y.url==='string'&&/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$/i.test(y.url))images.push(y.url);
            else parts.push('Image unavailable in saved history');
          }else if(y.type==='text')parts.push(y.text||'');
          else parts.push(y.text||y.name||'['+y.type+']');
        }
        const text=parts.filter(Boolean).join('\n'),replies=decodeReply(text);
        if(replies)rows.push(...answers.splice(0));
        rows.push({who:'You',text:replies?replies.map(r=>r.question+'\n'+r.answer).join('\n\n'):text,replies,images,time:x.createdAt??t.startedAt});
      }
      if(x.type==='agentMessage'&&(x.text||x.questions?.length)){
        if(x.phase==='commentary'&&!x.questions?.length)steps.push({text:x.text});
        else answers.push({who:'Codex',...(x.questions?.length?{...promptData(x),pendingQuestions:t.status==='inProgress'}:{text:x.text||''}),time:x.createdAt??t.completedAt});
      }
      if(x.type==='plan'&&x.text)answers.push({who:'Codex',text:x.text,time:t.completedAt});
      if(x.type==='commandExecution'){
        const command={command:x.command||'',output:(x.aggregatedOutput||'').slice(-32000),exit:x.exitCode};
        if(x.status==='failed'||(typeof x.exitCode==='number'&&x.exitCode!==0))steps.push({label:'Command failed'});
        else if(x.status==='inProgress')steps.push({label:'Running a command…'});
        else if(steps.at(-1)?.commands)steps.at(-1).commands++;
        else steps.push({commands:1});
        (steps.at(-1).runs??=[]).push(command);
      }
      if(x.type==='webSearch')steps.push({label:'Searched the web'});
      if(x.type==='mcpToolCall')steps.push({label:'Used '+(x.tool||'a tool')});
      if(x.type==='fileChange'&&x.changes?.length){
        const applied=!x.status||x.status==='completed';
        steps.push({label:(applied?'Edited ':x.status==='inProgress'?'Editing ':'Edit '+x.status+' · ')+
          x.changes.map(c=>c.path?.split(/[\\/]/).pop()).join(', ')});
        if(applied)for(const c of x.changes)recordEdit(files,c);
      }
    }
    const duration=t.durationMs??(Number.isFinite(t.startedAt)&&Number.isFinite(t.completedAt)?(t.completedAt-t.startedAt)*1000:null);
    if(steps.length)rows.push({who:'Work',steps,duration,active:t.status==='inProgress'});
    rows.push(...answers);
    if(files.size)rows.push({who:'Changes',files:[...files.values()]});
    if(t.error?.message)rows.push({who:'Error',text:t.error.message});
    let prompt=true;
    for(const [index,row] of rows.slice(start).entries()){
      if(!['You','Codex'].includes(row.who))continue;
      row.key=JSON.stringify([t.id||row.time,index,row.who]);
      if(row.who==='You'&&prompt){
        if(t.id&&t.status!=='inProgress')row.before=t.id;
        prompt=false;
      }
    }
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
module.exports={promptData,encodeReply,Server,findBinary,list,history,visible,info,messages};
