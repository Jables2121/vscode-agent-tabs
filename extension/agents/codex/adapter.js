'use strict';
const {encodeReply,promptData,Server,findBinary,list,history,messages}=require('./server');
const extensionId='openai.chatgpt';
const agent={id:'codex',name:'Codex',canOpen:true,
  archiveWarning:' Codex may also archive its subagent chats.',
  capabilities:{rename:true,export:true,steer:true,images:true,attachments:true,approvals:true,plan:true,fork:true,archive:true,workspace:true,context:true,usage:true}};

function usage(snapshot){
  const week=[snapshot?.primary,snapshot?.secondary].find(w=>w?.windowDurationMins===10080);
  return {label:'Weekly',remaining:Number.isFinite(week?.usedPercent)?Math.max(0,Math.min(100,100-week.usedPercent)):null,
    reset:week?.resetsAt};
}
async function open(vscode,id){
  if(!/^[0-9a-z_-]+$/i.test(id))return;
  const uri=vscode.Uri.from({scheme:vscode.env.uriScheme,authority:extensionId,path:'/local/'+id});
  if(!await vscode.env.openExternal(uri))throw Error('Open this thread by name in the official Codex view.');
}

const fs=require('node:fs'),path=require('node:path');
const {localPath,validUsage}=require('../../common');
// Read only the end of the server-identified local rollout. Never resume a chat for usage.
async function savedUsage(thread,home=process.env.CODEX_HOME||path.join(require('node:os').homedir(),'.codex')){
  const file=localPath(thread.path);
  if(!file||!/^[a-f0-9-]{36}$/i.test(thread.id)||!path.basename(file).endsWith('-'+thread.id+'.jsonl'))return;
  const root=localPath(path.resolve(home,'sessions'));
  const inside=(dir,name)=>/^\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl$/.test(path.relative(dir,name).replaceAll('\\','/'));
  if(!inside(root,file)||/^[\\/]{2}/.test(file))return;
  let handle;
  try{
    const real=await fs.promises.realpath(file);
    if(!inside(await fs.promises.realpath(root),real)||path.basename(real)!==path.basename(file))return;
    handle=await fs.promises.open(real,'r');
    const stat=await handle.stat();
    if(!stat.isFile())return;
    const length=Math.min(stat.size,1024*1024),buf=Buffer.alloc(length);
    const {bytesRead}=await handle.read(buf,0,length,stat.size-length);
    const lines=buf.toString('utf8',0,bytesRead).split('\n');
    for(let i=lines.length-1;i>=(length<stat.size?1:0);i--){
      if(!lines[i].includes('"token_count"'))continue;
      let event;
      try{event=JSON.parse(lines[i])}catch{continue}
      if(event.type!=='event_msg'||event.payload?.type!=='token_count')continue;
      const info=event.payload.info;
      const value={used:info?.last_token_usage?.total_tokens,limit:info?.model_context_window,at:Date.parse(event.timestamp)||stat.mtimeMs};
      if(validUsage(value))return value;
    }
  }catch{}finally{await handle?.close().catch(()=>{})}
}
function normalize(emit,method,p){
  const {threadId,turnId,itemId,item}=p;
  const send=(name,data)=>emit(name,{threadId,turnId,...data});
  switch(method){
    case 'account/rateLimits/updated':
      if(!p.rateLimits?.limitId||p.rateLimits.limitId==='codex')return emit('usage',usage(p.rateLimits));
      break;
    case 'thread/tokenUsage/updated':return send('context',{used:p.tokenUsage?.last?.totalTokens,limit:p.tokenUsage?.modelContextWindow});
    case 'item/tool/requestUserInput':return send('question',{questions:p.questions});
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':return send('approval',{...p,isCommand:method.startsWith('item/command')});
    case 'turn/started':return send('started',{turnId:p.turn.id});
    case 'turn/completed':return send('completed',{turnId:p.turn.id,status:p.turn.status,error:p.turn.error?.message});
    case 'item/agentMessage/delta':
    case 'item/plan/delta':return send('delta',{item:itemId,text:p.delta});
    case 'item/commandExecution/outputDelta':return send('output',{item:itemId,text:p.delta});
    case 'item/started':{
      if(item?.type==='commandExecution')send('output',{item:item.id,command:item.command});
      if(item?.type==='fileChange')send('changes',{item:item.id,paths:item.changes?.map(c=>c.path)});
      const text={commandExecution:'Running a command…',fileChange:'Editing files…',webSearch:'Searching…',reasoning:'Thinking',mcpToolCall:'Using a tool…'}[item?.type];
      if(text)send('activity',{text});
      break;
    }
    case 'item/completed':
      if(item?.type==='commandExecution'){
        send('command',{item:item.id,command:item.command,output:item.aggregatedOutput?.slice(-32000),
          exit:item.exitCode,failed:item.status==='failed'||(typeof item.exitCode==='number'&&item.exitCode!==0)});
      }else if(['fileChange','webSearch','mcpToolCall','agentMessage'].includes(item?.type)){
        if(item.questions?.length){
          const {text,questions}=promptData(item);
          send('suggestions',{item:item.id,text,items:questions,time:item.createdAt});
        }
        send('activity',{text:item.phase==='final_answer'?'':'Thinking'});
      }
      break;
    case 'local/declined':send('notice',{text:'An additional permission or unsupported request was declined. Use the official Codex view for approvals.'});
  }
}

function encode({text,files,images,replies}){
    if(replies)text=encodeReply(replies);
    const refs=files.filter(x=>!x.image).map(x=>JSON.stringify(x.path));
    const prompt=refs.length?text+'\n\nReferenced files and folders:\n'+refs.join('\n'):text;
    const input=prompt.trim()?[{type:'text',text:prompt,text_elements:[]}]:[];
    for(const file of files)if(file.image)input.push({type:'localImage',path:file.path});
    for(const url of images)input.push({type:'image',url});
    return input;
}

// Keep Codex's model provider separate from the agent that owns the conversation.
class Codex extends Server{
  constructor(vscode,cwd,onEvent,onClose){
    super(findBinary(vscode.extensions.getExtension(extensionId)?.extensionPath),cwd,(method,p)=>normalize(onEvent,method,p),onClose);
  }
  async chats(archived=false){
    return (await list(this,archived)).map(t=>({...t,agent:agent.id,writable:t.provider==='openai'}));
  }
  async limits(){
    const r=await this.call('account/rateLimits/read');
    return usage(r.rateLimitsByLimitId?.codex??r.rateLimits);
  }
  async models(){
    const r=await this.call('model/list',{includeHidden:false,limit:100});
    return r.data.filter(x=>!x.hidden&&x.model).map(x=>({
      id:x.model,name:x.displayName||x.model,default:x.defaultReasoningEffort,isDefault:x.isDefault,
      efforts:['low','medium','high','xhigh','ultra'].filter(level=>
        x.supportedReasoningEfforts?.some(e=>e.reasoningEffort===level))
    }));
  }
  history(id,n){return history(this,id,n)}
  async exportPage(threadId,cursor){
    const page=await this.call('thread/turns/list',{threadId,limit:20,sortDirection:'desc',itemsView:'full',cursor});
    return {rows:messages(page.data.slice().reverse()),nextCursor:page.nextCursor};
  }
  async authorize(){
    const r=await this.call('account/read',{refreshToken:false});
    if(r.account?.type!=='chatgpt')throw Error('Replies require a ChatGPT sign-in and the OpenAI provider. Check the official Codex view. No message was sent.');
  }
  async verified(request){
    const res=await request;
    const access={readOnly:'read',workspaceWrite:'workspace'}[res.sandbox?.type];
    return {id:res.thread?.id,cwd:res.cwd,roots:res.runtimeWorkspaceRoots,access,
      writable:res.modelProvider==='openai',model:res.model,
      reasoningEffort:res.reasoningEffort??res.thread?.reasoningEffort};
  }
  async read(threadId){
    const {thread}=await this.call('thread/read',{threadId,includeTurns:false});
    return {id:thread?.id,cwd:thread?.cwd,state:thread?.status?.type,model:thread?.model,
      reasoningEffort:thread?.reasoningEffort,updatedAt:thread?.updatedAt,path:thread?.path,
      writable:thread?.modelProvider==='openai',readOnlyReason:'Codex did not confirm the OpenAI provider. Refresh Agent Tabs first.'};
  }
  resume({threadId,cwd,roots}){
    return this.verified(this.call('thread/resume',{threadId,cwd,runtimeWorkspaceRoots:roots,excludeTurns:true}));
  }
  rename(threadId,name){return this.call('thread/name/set',{threadId,name})}
  archive(threadId,restore){return this.call(restore?'thread/unarchive':'thread/archive',{threadId})}
  create({roots,...options},source){
    const args={...options,runtimeWorkspaceRoots:roots,modelProvider:'openai',approvalPolicy:'on-request'};
    return this.verified(source?this.call('thread/fork',{...args,threadId:source,excludeTurns:true,deferGoalContinuation:true}):
      this.call('thread/start',args));
  }
  async start(threadId,cwd,{reviewer,mode,selected,...overrides},input){
    if(reviewer)Object.assign(overrides,{approvalsReviewer:reviewer,approvalPolicy:'on-request'});
    if(mode)overrides.collaborationMode={mode,settings:{model:selected,reasoning_effort:overrides.effort||null,developer_instructions:null}};
    const {turn}=await this.call('turn/start',{threadId,cwd,...overrides,input:encode(input)});
    return {turnId:turn.id};
  }
  steer(threadId,expectedTurnId,input){return this.call('turn/steer',{threadId,expectedTurnId,input:encode(input)})}
  interrupt(threadId,turnId){return this.call('turn/interrupt',{threadId,turnId})}
}
module.exports={agent,Client:Codex,savedUsage,open};
