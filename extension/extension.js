'use strict';
const vscode=require('vscode');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {Server,findBinary,list,history}=require('./server');
function activate(ctx){
  let models=[],optionsEpoch=0;
  function usage(snapshot){
    const week=[snapshot?.primary,snapshot?.secondary].find(w=>w?.windowDurationMins===10080);
    post('usage',{remaining:Number.isFinite(week?.usedPercent)?Math.max(0,Math.min(100,100-week.usedPercent)):null,
      reset:week?.resetsAt});
  }
  function options(s){
    const epoch=++optionsEpoch;
    const current=()=>epoch===optionsEpoch&&s===connection;
    s.call('account/rateLimits/read').then(r=>{
      if(current())usage(r.rateLimitsByLimitId?.codex??r.rateLimits);
    }).catch(()=>{if(current())usage(null)});
    s.call('model/list',{includeHidden:false,limit:100}).then(r=>{
      if(!current())return;
      models=r.data.filter(x=>!x.hidden&&x.model).map(x=>({
        id:x.model,name:x.displayName||x.model,default:x.defaultReasoningEffort,
        efforts:(x.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort)
      }));
      post('models',{models});
    }).catch(()=>{if(current()){models=[];post('models',{models})}});
  }
  let connection,connecting,view,threads=new Map(),loading=0;
  const running=new Map(), loaded=new Set(),limits=new Map();
  const folders=()=> (vscode.workspace.workspaceFolders||[]).filter(x=>x.uri.scheme==='file').map(x=>x.uri.fsPath);
  const post=(type,data={})=>view?.webview.postMessage({type,...data});
  const fail=(e,id)=>post('problem',{id,message:String(e.message||e).slice(0,500)});
  const checkLocal=()=>{
    if(!vscode.workspace.isTrusted||vscode.env.remoteName||!folders().length)throw Error('Open a trusted local folder in VS Code to use Saved Chats.');
  };
  function inProject(cwd){
    return !!cwd && folders().some(root=>{
      const r=path.relative(root,cwd);
      return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);
    });
  }
  async function ensure(){
    checkLocal();
    if(connecting)return connecting;
    if(connection&&!connection.dead)return connection;
    const file=findBinary(vscode.extensions.getExtension('openai.chatgpt')?.extensionPath);
    const s=new Server(file,folders()[0],event,e=>{
      if(s!==connection)return;
      connection=undefined;loaded.clear();running.clear();post('offline',{message:e.message});
    });
    connection=s;
    connecting=s.init();
    try{return await connecting}catch(e){s.dispose();throw e}finally{connecting=null}
  }
  async function refresh(restore){
    const count=++loading, s=await ensure();
    options(s);
    const found=await list(s);
    if(count!==loading)return;
    const next=new Map(found.map(t=>[t.id,{...t,local:inProject(t.cwd)}]));
    for(const id of running.keys())if(!next.has(id)&&threads.has(id))next.set(id,threads.get(id));
    threads=next;
    post('list',{items:[...threads.values()],restore:restore?ctx.workspaceState.get('layout',{}):null,running:[...running.keys()]});
  }
  async function read(id,more=false){
    if(!threads.has(id)||running.has(id))return;
    const n=Math.min(300,(limits.get(id)||20)+(more?30:0));limits.set(id,n);
    const data=await history(await ensure(),id,n);
    if(!running.has(id))post('history',{id,...data,more:data.more&&n<300});
  }
  function event(method,p){
    if(method==='account/rateLimits/updated'){
      if(!p.rateLimits?.limitId||p.rateLimits.limitId==='codex')usage(p.rateLimits);
      return;
    }
    const id=p.threadId;
    const task=running.get(id);
    if(!task)return;
    if(method==='turn/started'){task.turnId=p.turn.id;post('activity',{id,text:'Working…'})}
    if(method==='item/agentMessage/delta')post('delta',{id,item:p.itemId,text:p.delta});
    if(method==='item/started'){
      const label={commandExecution:'Running a command…',fileChange:'Editing files…',webSearch:'Searching…',agentMessage:'Responding…',mcpToolCall:'Using a tool…'}[p.item?.type];
      if(label)post('activity',{id,text:label});
    }
    if(method==='local/declined')post('notice',{id,text:'An additional permission or unsupported request was declined. Use the official Codex view for approvals.'});
    if(method==='turn/completed'&&(!task.turnId||task.turnId===p.turn.id)){
      running.delete(id);
      post('done',{id,error:p.turn.error?.message});
      read(id).catch(e=>fail(e,id));refresh(false).catch(e=>fail(e));
    }
  }
  async function send(id,text,model,effort){
    checkLocal();
    const t=threads.get(id);
    if(!t||running.has(id)||!text?.trim())return;
    const task={};running.set(id,task);
    try{
      if(!inProject(t.cwd))throw Error('Open the original folder to reply. This tab is available for reading.');
      const s=await ensure();
      const overrides={};
      if(model||effort){
        const choice=models.find(x=>x.id===model);
        if(!choice||(effort&&!choice.efforts.includes(effort)))throw Error('Model or reasoning level unavailable. Refresh and choose again.');
        overrides.model=model;
        if(effort)overrides.effort=effort;
      }
      const account=await s.call('account/read',{refreshToken:false});
      if(account.account?.type!=='chatgpt'||t.provider!=='openai')throw Error('Replies require a ChatGPT sign-in and the OpenAI provider. Check the official Codex view. No message was sent.');
      const state=await s.call('thread/read',{threadId:id,includeTurns:false});
      if(state.thread?.status?.type==='active'||(await history(s,id,1)).active)throw Error('This chat appears busy. Finish the current turn in Codex first.');
      if(!inProject(state.thread.cwd)||state.thread.cwd!==t.cwd||state.thread.modelProvider!=='openai')throw Error('The thread location or provider changed. Refresh Saved Chats first.');
      if(!loaded.has(id)){
        const res=await s.call('thread/resume',{threadId:id,excludeTurns:true});
        if(res.thread?.id!==id||!inProject(res.cwd)||res.modelProvider!=='openai'||!['readOnly','workspaceWrite'].includes(res.sandbox?.type))
          throw Error('The session did not resume with the expected folder, OpenAI provider and sandbox. Continue in the official Codex view.');
        loaded.add(id);
      }
      post('sent',{id,text});
      const reply=await s.call('turn/start',{threadId:id,...overrides,input:[{type:'text',text,text_elements:[]}]});
      task.turnId=reply.turn.id;
    }catch(e){
      running.delete(id);post('rejected',{id,text,message:e.message});loaded.delete(id);
    }
  }
  async function handle(m){
    const id=m.id;
    if(m.type==='ready'||m.type==='refresh')return refresh(m.type==='ready');
    if(m.type==='layout'){
      const valid=a=>Array.isArray(a)?[...new Set(a.filter(x=>threads.has(x)))]:[];
      return ctx.workspaceState.update('layout',{tabs:valid(m.tabs),pins:valid(m.pins),active:threads.has(m.active)?m.active:null});
    }
    if(!threads.has(id))return;
    switch(m.type){
      case 'read':return read(id,m.more);
      case 'send':if(typeof m.text==='string')return send(id,m.text,m.model,m.effort);break;
      case 'file':{
        checkLocal();
        const cwd=threads.get(id).cwd;
        if(!inProject(cwd)||typeof m.href!=='string'||/^[a-z]+:|^[\\/]{2}/i.test(m.href))return;
        const file=path.resolve(cwd,decodeURIComponent(m.href.split('#')[0]));
        if(!inProject(file)||!inProject(await fs.promises.realpath(file)))throw Error('Link is outside the workspace.');
        const uri=vscode.Uri.file(file);
        if((await fs.promises.stat(file)).isDirectory())await vscode.commands.executeCommand('revealInExplorer',uri);
        else await vscode.window.showTextDocument(uri,{preview:true});
        break;
      }
      case 'stop':{
        const turnId=running.get(id)?.turnId;
        if(turnId)return (await ensure()).call('turn/interrupt',{threadId:id,turnId});
        throw Error('The turn has not started yet. Try Stop again when it starts.');
      }
      case 'official':{
        if(!/^[0-9a-z_-]+$/i.test(id)||running.has(id))return;
        const uri=vscode.Uri.from({scheme:vscode.env.uriScheme,authority:'openai.chatgpt',path:'/local/'+id});
        if(!await vscode.env.openExternal(uri))throw Error('Open this thread by name in the official Codex view.');
        break;
      }
    }
  }
  function dispose(){const s=connection;connection=undefined;s?.dispose();loaded.clear();running.clear()}
  ctx.subscriptions.push(
    {dispose},
    vscode.commands.registerCommand('savedChatTabs.show',()=>vscode.commands.executeCommand('savedChatTabs.panel.focus')),
    vscode.window.registerWebviewViewProvider('savedChatTabs.panel',{
      resolveWebviewView(v){
        view=v;
        const w=v.webview;
        w.options={enableScripts:true,localResourceRoots:[]};
        const resource=name=>fs.readFileSync(path.join(ctx.extensionPath,name),'utf8');
        const nonce=randomBytes(18).toString('hex');
        const listener=w.onDidReceiveMessage(m=>handle(m).catch(e=>fail(e,m.id)));
        v.onDidDispose(()=>{listener.dispose();if(view===v)view=undefined});
        w.html=resource('panel.html').replaceAll('NONCE',nonce).replace('/*CSS*/',()=>resource('style.css')).replace('/*JS*/',()=>resource('marked.min.js')+'\n;'+resource('panel.js'));
      }
    },{webviewOptions:{retainContextWhenHidden:true}})
  );
}
module.exports={activate};
