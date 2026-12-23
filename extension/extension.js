'use strict';
const vscode=require('vscode');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {execFile}=require('node:child_process');
const speechScript=`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$engine=New-Object System.Speech.Recognition.SpeechRecognitionEngine
try {
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.SetInputToDefaultAudioDevice()
  $result=$engine.Recognize([TimeSpan]::FromSeconds(10))
  if($result){[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($result.Text)))}
} finally {$engine.Dispose()}
`;
const {Registry,Session}=require('./agents/registry');
const codex=require('./agents/codex/adapter');
const {localPath,sameFolder,validUsage}=require('./common');
// Older versions didn't record an owner. Never guess whether those drops are idle.
const dropPrefix='drop-'+createHash('sha256').update(require('node:os').hostname()).digest('hex').slice(0,12)+'-';
async function cleanOrphanDrops(directory){
  const cutoff=Date.now()-24*60*60*1000;
  const io=fs.promises;
  const entries=await io.readdir(directory,{withFileTypes:true}).catch(()=>[]);
  for(const entry of entries){
    if(!entry.isDirectory()||!entry.name.startsWith(dropPrefix))continue;
    const owner=/^([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(entry.name.slice(dropPrefix.length));
    if(!owner)continue;
    // Signal 0 only checks existence. Access errors and reused PIDs defer cleanup.
    try{process.kill(Number(owner[1]),0);continue}catch(error){if(error.code!=='ESRCH')continue}
    const dir=path.join(directory,entry.name);
    try{
      const stat=await io.lstat(dir);
      if(!stat.isDirectory()||stat.mtimeMs>=cutoff)continue;
      const contents=await io.readdir(dir);
      if(contents.length===1){
        const file=path.join(dir,contents[0]),info=await io.lstat(file);
        if(!info.isFile()||info.mtimeMs>=cutoff)continue;
        await io.unlink(file);
      }else if(contents.length)continue;
      await io.rmdir(dir);
    }catch{} // Locked files or another window cleaning the same folder.
  }
}
function activate(ctx,adapters=[codex]){
  const registry=new Registry(adapters);
  const owner=id=>registry.owner(id);
  const supports=(id,feature)=>!!owner(id).agent.capabilities[feature];
  const usageKey=id=>'context.'+id;
  function reportUsage(id,value){
    post('context',{id,...value});
    void Promise.resolve(ctx.globalState.update(usageKey(id),value)).catch(()=>{});
  }
  const attachments=new Map();
  // Keep attachment bytes in this host only. A new host must ask for them again.
  const queues=new Map();
  function saveQueue(id,rows){
    const previous=queues.get(id);
    rows=rows.map(q=>({...q,images:q.images??previous?.find(old=>old.key===q.key)?.images??[]}));
    if(rows.length)queues.set(id,rows);
    else queues.delete(id);
    const saved=rows.map(q=>({key:q.key,text:q.text,editing:q.editing,cwd:q.cwd,
      missing:q.missing||q.images.length+q.files.length,images:[],files:[]}));
    return ctx.workspaceState.update('queue.'+id,saved.length?saved:undefined);
  }
  function acceptedInput(id,key,text){
    // Delivery can complete while the webview is gone.
    const rows=queues.get(id)||ctx.workspaceState.get('queue.'+id);
    if(key&&rows)void Promise.resolve(saveQueue(id,rows.filter(q=>q.key!==key))).catch(e=>fail(e));
    if(!key&&ctx.workspaceState.get('draft.'+id)===text)
      void Promise.resolve(ctx.workspaceState.update('draft.'+id,undefined)).catch(e=>fail(e));
  }
  const freshChats=new Map(),questions=new Map(),diffs=new Map();
  function answer(key,values){
    const q=questions.get(key);if(!q)return;
    questions.delete(key);
    const valid=running.get(q.id)===q.task&&vscode.workspace.isTrusted;
    const entries=valid&&Array.isArray(values)?q.items.flatMap((item,i)=>
      typeof values[i]==='string'&&values[i].trim()?[[item.id,{answers:[values[i]]}]]:[]):[];
    q.resolve(Object.fromEntries(entries));post('answered',{id:q.id,key});
  }
  function showDiff(file){
    if(!file||typeof file.patch!=='string'||!file.patch||file.patch.length>100000)return;
    const before=[],after=[];
    for(const line of file.patch.split('\n')){
      if(/^(@@|diff --git |index |--- |\+\+\+ )/.test(line))continue;
      if(!line.startsWith('+'))before.push(line.replace(/^[- ]/,''));
      if(!line.startsWith('-'))after.push(line.replace(/^[+ ]/,''));
    }
    const name=path.basename(String(file.path)),key=randomBytes(10).toString('hex');
    const uri=(side,lines)=>{
      const u=vscode.Uri.from({scheme:'saved-chat-diff',path:'/'+key+'/'+side+'/'+name});
      diffs.set(u.toString(),lines.join('\n'));return u;
    };
    while(diffs.size>=80)diffs.delete(diffs.keys().next().value);
    return vscode.commands.executeCommand('vscode.diff',uri('before',before),uri('after',after),name+' · Recorded hunks'+(file.truncated?' (partial)':''));
  }
  let recording;
  function stopVoice(){
    if(!recording)return;
    const {child,id}=recording;recording=null;child.kill();post('voice',{id});
  }
  async function dictate(id,questionKey){
    checkLocal();
    if(recording){stopVoice();return}
    if(process.platform!=='win32')throw Error('Voice typing requires Windows.');
    const owner=view;
    if(await vscode.window.showInformationMessage('Dictate into “'+threads.get(id).title+'”?',
      {modal:true,detail:'Windows will listen locally for one phrase, up to 30 seconds. Review the draft before sending.'},'Start dictation')!=='Start dictation')return;
    if(recording||!owner?.visible||owner!==view||!threads.has(id))return;
    checkLocal();
    const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const child=execFile(exe,['-NoProfile','-NonInteractive','-Command',speechScript],
      {windowsHide:true,timeout:30000},(err,out)=>{
        if(recording?.child!==child)return;
        recording=null;
        const text=err?'':Buffer.from(out.trim(),'base64').toString('utf8');
        post('voice',{id,questionKey,text,message:err?'Dictation stopped. Check Windows microphone permissions and speech language.':text?'':'No speech detected. Try again.'});
      });
    recording={child,id};post('voice',{id,listening:true});
  }
  async function attach(id,folder){
    checkLocal();
    const t=threads.get(id);
    if(!allowedFolder(id,t.cwd)||running.get(id)?.steering)return;
    const picks=await vscode.window.showOpenDialog({defaultUri:vscode.Uri.file(t.cwd),canSelectFiles:!folder,
      canSelectFolders:folder,canSelectMany:true,openLabel:folder?'Add folders':'Add files'});
    if(!picks?.length)return;
    const entries=attachments.get(id)||new Map();
    for(const uri of picks){
      if(uri.scheme!=='file')throw Error('Choose local files or folders.');
      const file=uri.fsPath;
      entries.set(file,{path:file,name:path.basename(file)||file,folder,image:!folder&&/\.(png|jpe?g|webp)$/i.test(file)});
    }
    attachments.set(id,entries);post('attachments',{id,files:[...entries.values()]});
  }
  let view,threads=new Map(),loading=0,needsRestore=false;
  function options(s){
    const entry=s.entry,agent=entry.agent.id,epoch=++entry.epoch;
    const current=()=>epoch===entry.epoch&&s.current;
    if(entry.agent.capabilities.usage)s.client.limits().catch(()=>null).then(data=>{
      if(current())post('usage',{...data,agent});
    });
    s.client.models().catch(()=>[]).then(models=>{
      if(current()){entry.models=models;post('models',{agent,models})}
    });
  }
  let destination,checking=false;
  // Only share a short-lived thread ID between windows. Never write into the project.
  function requestFile(cwd){
    const dir=localPath(cwd);
    const key=createHash('sha256').update(process.platform==='win32'?dir.toLowerCase():dir).digest('hex');
    return path.join(ctx.globalStorageUri.fsPath,'open-'+key+'.json');
  }
  async function openWorkspace(cwd,id){
    const file=requestFile(cwd),token=randomBytes(12).toString('hex');
    await fs.promises.mkdir(path.dirname(file),{recursive:true});
    const temp=file+'.'+token;
    try{
      await fs.promises.writeFile(temp,JSON.stringify({id,token,expires:Date.now()+120000}),{flag:'wx'});
      await fs.promises.rename(temp,file);
      await vscode.commands.executeCommand('vscode.openFolder',vscode.Uri.file(cwd),true);
    }catch(e){
      await fs.promises.unlink(temp).catch(()=>{});
      const data=await fs.promises.readFile(file,'utf8').catch(()=>null);
      if(data&&JSON.parse(data).token===token)await fs.promises.unlink(file).catch(()=>{});
      throw e;
    }
  }
  async function checkDestination(){
    if(checking||!vscode.workspace.isTrusted||vscode.env.remoteName||!folders().length)return;
    checking=true;
    try{
      const roots=folders(),cwd=roots.at(-1),file=roots.length===1?requestFile(cwd):additionFile(roots);
      const claimed=file+'.'+randomBytes(12).toString('hex');
      try{await fs.promises.rename(file,claimed)}catch(e){if(e.code==='ENOENT')return;throw e}
      let data;
      try{data=JSON.parse(await fs.promises.readFile(claimed,'utf8'))}
      finally{void fs.promises.unlink(claimed).catch(()=>{})}
      if(!(data.expires>Date.now())||typeof data.id!=='string'||!inProject(cwd))return;
      destination={id:data.id,cwd};
      const existing=view;
      await vscode.commands.executeCommand('savedChatTabs.panel.focus');
      if(existing&&existing===view&&destination)await refresh(true);
    }catch(e){
      vscode.window.showWarningMessage('Agent Tabs could not open the requested chat. '+e.message);
    }finally{checking=false}
  }
  let archived=new Map(),archiveEpoch=0;
  const moving=new Set();
  const running=new Map(), loaded=new Map(),limits=new Map();
  const reviews=new Map();
  function finishReview(key,allow=false){
    const r=reviews.get(key);
    if(!r)return;
    reviews.delete(key);
    const valid=running.get(r.id)===r.task&&(!r.task.turnId||r.task.turnId===r.turnId)&&
      vscode.workspace.isTrusted&&allowedFolder(r.id,r.cwd)&&sameFolder(threads.get(r.id)?.cwd,r.cwd);
    r.resolve(allow===true&&valid);
    post('reviewClosed',{id:r.id,key});
  }
  function cancelReviews(id){
    for(const [key,q] of questions)if(!id||id===q.id)answer(key);
    for(const [key,r] of reviews)if(id===undefined||r.id===id)finishReview(key);
  }
  const folders=()=> (vscode.workspace.workspaceFolders||[]).filter(x=>x.uri.scheme==='file').map(x=>x.uri.fsPath);
  const post=(type,data={})=>view?.webview.postMessage({type,...data});
  const fail=(e,id)=>post('problem',{id,message:String(e.message||e).slice(0,500)});
  const checkLocal=()=>{
    if(!vscode.workspace.isTrusted||vscode.env.remoteName||!folders().length)throw Error('Open a trusted local folder in VS Code to use Agent Tabs.');
  };
  // An explicit selection is scoped to this chat and extension-host session.
  const confirmed=new Map();
  function allowedFolder(id,cwd){
    return inProject(cwd)||sameFolder(confirmed.get(id),cwd);
  }
  function inProject(cwd){
    const dir=localPath(cwd);
    return !!dir && folders().some(root=>{
      const r=path.relative(localPath(root),dir);
      return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);
    });
  }
  // Unsubscribing alone can leave the writer lock alive in the app server.
  const writers=new WeakSet();
  let focused=vscode.window.state?.focused??true,releaseTimer;
  function clearLoaded(entry){
    for(const id of loaded.keys())if(owner(id)===entry)loaded.delete(id);
  }
  async function closeIdle(s){
    const entry=s.entry;
    entry.connection=undefined;clearLoaded(entry);
    entry.closing=s.close();
    try{await entry.closing}finally{entry.closing=undefined}
  }
  function scheduleRelease(){
    clearTimeout(releaseTimer);
    if(focused&&view&&view.visible!==false)return;
    releaseTimer=setTimeout(()=>{
      if(focused&&view&&view.visible!==false)return;
      for(const entry of registry.all){
        const s=entry.connection;
        if(!writers.has(s)||s.dead||[...freshChats.values()].some(t=>t.empty&&owner(t.id)===entry))continue;
        if([...running.keys(),...moving].some(id=>owner(id)===entry)||entry.creating||entry.connecting||s.pending?.size){
          scheduleRelease();continue;
        }
        closeIdle(s).catch(e=>fail(e));
      }
    },400);
  }
  async function resume(s,params){
    for(let attempt=0;;attempt++){
      checkLocal();
      if(!s.current||s.dead)throw Error('Connection changed. Try again.');
      try{
        const result=await s.resume(params);
        writers.add(s);
        scheduleRelease();
        return result;
      }catch(e){
        if(!/already has an active writer/i.test(e.message))throw e;
        if(attempt===3)throw Error('Another window or agent session has this chat open. Finish the turn there and close that chat or switch away from Agents. Then retry here. Your message was not sent.');
        await new Promise(resolve=>setTimeout(resolve,300*(attempt+1)));
      }
    }
  }
  function disconnect(entry,e){
    entry.connection=undefined;clearLoaded(entry);
    const interrupted=[...running.keys()].filter(id=>owner(id)===entry);
    for(const id of interrupted){cancelReviews(id);running.delete(id)}
    post('offline',{agent:entry.agent.id,message:entry.agent.name+' · '+e.message});
    // Re-read only. Never retry a submitted message.
    if(interrupted.length)entry.reconnectTimer=setTimeout(()=>{
      if(!disposed&&view?.visible&&!entry.connection&&!entry.connecting)refresh(false).catch(e=>fail(e));
    },750);
  }
  const ensure=id=>connect(owner(id));
  async function connect(entry){
    if(entry.closing)await entry.closing;
    checkLocal();
    if(entry.connecting)return entry.connecting;
    if(entry.connection&&!entry.connection.dead)return entry.connection;
    const s=new Session(entry,vscode,folders()[0],event,disconnect);
    entry.connection=s;
    entry.connecting=Promise.resolve().then(()=>s.client.init()).then(()=>{
      if(!s.current||s.dead)throw Error('Connection changed. Try again.');
      return s;
    });
    try{return await entry.connecting}catch(e){
      if(s.current)entry.connection=undefined;
      s.dispose();throw e;
    }finally{entry.connecting=null}
  }
  async function listChats(archive,silent=false){
    const entries=registry.all.filter(e=>!archive||e.agent.capabilities.archive);
    const lists=await Promise.allSettled(entries.map(async entry=>{
      const s=await connect(entry);
      if(!archive&&(!silent||!entry.epoch))options(s);
      const chats=await s.chats(archive);
      if(!s.current)throw Error('Connection changed. Try again.');
      return chats;
    }));
    if(lists.length&&lists.every(r=>r.status==='rejected'))throw lists[0].reason;
    const errors=lists.flatMap((r,i)=>r.status==='rejected'?[entries[i].agent.name+' · '+r.reason.message]:[]);
    const items=lists.flatMap((r,i)=>{
      if(r.status==='fulfilled')return r.value;
      const entry=entries[i];
      return [...(archive?archived:threads).values()].filter(t=>t.agent===entry.agent.id);
    }).sort((a,b)=>b.updated-a.updated);
    const available=entries.filter((_,i)=>lists[i].status==='fulfilled').map(e=>e.agent.id);
    return {items,available,warning:errors.join(' · ')};
  }
  async function verifiedFolder(id,listed,reported){
    if(!allowedFolder(id,listed)||!allowedFolder(id,reported))return false;
    if(sameFolder(listed,reported))return true;
    // A Windows junction or short path may name the same project directory.
    const resolve=dir=>fs.promises.realpath(localPath(dir)).catch(()=>null);
    const [a,b]=await Promise.all([resolve(listed),resolve(reported)]);
    return inProject(a)&&sameFolder(a,b);
  }
  const folderKey=id=>'chatFolder.'+id;
  const savedFolder=id=>ctx.globalState.get(folderKey(id));
  const label=dir=>dir.replace(/^[a-z](?=:)/,c=>c.toUpperCase());
  function folderInfo(t,cwd){
    const saved=savedFolder(t.id);
    const roots=sameFolder(saved?.cwd,cwd)?[cwd,...saved.roots.filter(r=>!sameFolder(r,cwd))]:[cwd];
    return {cwd,roots,inWorkspace:inProject(cwd),local:allowedFolder(t.id,cwd)};
  }
  async function actualFolder(s,t){
    const thread=await s.read(t.id);
    if(thread?.id!==t.id||!localPath(thread.cwd))throw Error('Could not verify the chat folder. Refresh Agent Tabs.');
    return thread;
  }
  // A failed initial list is not evidence that saved chats were deleted.
  // Hold each agent's layout until its first successful list for this view.
  let pendingAgents=new Set();
  const pendingChat=id=>typeof id==='string'&&pendingAgents.has(registry.agentId(id));
  function preservePending(current,saved=[]){
    const merged=[...current];
    saved.forEach((id,index)=>{
      if(pendingChat(id)&&!merged.includes(id))merged.splice(index,0,id);
    });
    return merged;
  }
  async function refresh(restore,silent=false){
    if(restore)needsRestore=true;
    const count=++loading,{items:found,warning,available}=await listChats(false,silent);
    if(count!==loading)return;
    const next=new Map(found.map(t=>[t.id,{...t,listed:t.cwd,...folderInfo(t,savedFolder(t.id)?.cwd||t.cwd)}]));
    for(const [id,t] of freshChats){
      if(t.empty||!next.has(id))next.set(id,t);
      else freshChats.delete(id);
    }
    const recovered=available.filter(id=>pendingAgents.has(id));
    if(silent&&!destination&&!needsRestore&&!recovered.length){
      const summary=map=>JSON.stringify([...map.values()].map(t=>[t.id,t.title,t.updated,t.listed,t.model,t.reasoningEffort]));
      if(summary(next)===summary(threads))return;
    }
    const target=destination;
    const chat=target&&next.get(target.id);
    if(chat){
      const current=await actualFolder(await ensure(chat.id),chat);
      Object.assign(chat,folderInfo(chat,localPath(current.cwd)));
      if(count!==loading)return;
    }
    for(const id of running.keys())if(!next.has(id)&&threads.has(id))next.set(id,threads.get(id));
    threads=next;
    const selectId=chat?.local&&sameFolder(target.cwd,chat.cwd)?chat.id:undefined;
    restore=needsRestore;
    if(restore){
      const cached=new Set(found.map(t=>t.agent));
      pendingAgents=new Set(registry.all.map(e=>e.agent.id).filter(id=>!available.includes(id)&&!cached.has(id)));
    }
    const hydrate=restore?[...threads.keys()]:[...threads.keys()].filter(id=>recovered.includes(owner(id).agent.id));
    const delivered=await post('list',{warning,recovered,agents:registry.all.map(e=>e.agent),items:[...threads.values()],restore:restore||recovered.length?ctx.workspaceState.get('layout',{}):null,
      queues:hydrate.map(id=>[id,queues.get(id)||ctx.workspaceState.get('queue.'+id)]).filter(([,rows])=>rows?.length),
      prefs:ctx.workspaceState.get('preferences',{group:'category'}),owners:[...peers],
      drafts:hydrate.map(id=>[id,ctx.workspaceState.get('draft.'+id)]).filter(([,text])=>text),
      running:[...running.keys()],turns:[...running].map(([id,t])=>[id,t.accepted?t.turnId:null,t.queueKey,t.steering]),
      selectId,missing:!!target&&!selectId,version:require('./package.json').version});
    if(delivered!==false&&view&&count===loading){
      for(const id of recovered)pendingAgents.delete(id);
      needsRestore=false;
      if(destination===target)destination=undefined;
    }
  }
  async function chooseWorkspace(t,original){
    const options=[
      {label:'Use current workspace',description:folders().map(label).join(' · ')},
      {label:'Choose folder…',description:'Use one local folder'},
      {label:'Manage workspace folders…',description:'Select folders from this VS Code workspace'},
      {label:'Restore original folder',description:label(original)}
    ];
    const pick=(items,opts)=>vscode.window.showQuickPick(items,{title:t.title,...opts});
    const cwd=t.cwd;
    const add={label:'Add to workspace',description:label(cwd||'')};
    const canAdd=cwd&&!inProject(cwd)&&allowedFolder(t.id,cwd);
    const choice=await pick(canAdd?[add,...options]:options,{placeHolder:'Change chat workspace'});
    if(!choice)return;
    if(choice===add)return {addFolder:cwd};
    if(choice===options[3])return [original];
    if(choice===options[1]){
      const [uri]=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Use folder'})||[];
      if(!uri)return;
      if(uri.scheme!=='file')throw Error('Choose a local folder.');
      return [uri.fsPath];
    }
    const candidates=folders();
    if(inProject(t.cwd)&&!candidates.some(f=>sameFolder(f,t.cwd))&&choice===options[2])candidates.push(t.cwd);
    let items=candidates.map(dir=>({label:label(dir),dir,picked:t.roots.some(r=>sameFolder(r,dir))}));
    if(choice===options[2])items=await pick(items,{canPickMany:true,placeHolder:'Choose one or more folders for this chat'});
    if(!items?.length)return;
    const primary=items.length===1?items[0]:await pick(items,{placeHolder:'Choose the working folder for commands and relative paths'});
    if(primary)return [primary.dir,...items.filter(x=>x!==primary).map(x=>x.dir)];
  }
  async function checkRoots(roots,external){
    checkLocal();
    for(const dir of roots){
      const real=await fs.promises.realpath(dir);
      const approved=roots.length===1&&sameFolder(external,dir)&&sameFolder(real,external);
      if((!approved&&(!inProject(dir)||!inProject(real)))||!(await fs.promises.stat(dir)).isDirectory())
        throw Error('Open all selected folders in a trusted workspace or confirm a single folder again.');
    }
  }
  function validateResume(res,id,cwd,roots){
    if(res.id!==id||!res.writable||!sameFolder(cwd,res.cwd))
      throw Error('The agent did not confirm the selected chat, provider and folder. Refresh Agent Tabs.');
    if(!['read','workspace'].includes(res.access))
      throw Error('Unsupported sandbox. Check your agent permissions.');
    if(roots&&(!Array.isArray(res.roots)||roots.length!==res.roots.length||
      !roots.every(dir=>res.roots.some(r=>sameFolder(dir,r)))))
      throw Error('The agent did not confirm all selected folders. Refresh Agent Tabs and check the workspace.');
  }
  async function releaseWorkspace(s,id,status){
    if(!s.current||s.dead)throw Error('Connection changed. Try again.');
    if(!loaded.has(id)&&status!=='idle')return false;
    // A loaded thread can keep the old cwd even after unsubscribe acknowledges.
    if([...running.keys()].some(k=>owner(k)===s.entry)||moving.size>1)throw Error('Wait for other Agent Tabs tasks to finish before switching folders.');
    await closeIdle(s);
    return true;
  }
  // A single-folder window can restart its extension host during this transition.
  function additionFile(roots){
    const key=createHash('sha256').update(JSON.stringify(roots.map(localPath))).digest('hex');
    return path.join(ctx.globalStorageUri.fsPath,'add-'+key+'.json');
  }
  let adding=false,pendingAddition,additionTimer;
  function finishAddition(){
    clearTimeout(additionTimer);
    adding=false;
    if(pendingAddition){
      void fs.promises.unlink(pendingAddition).catch(()=>{});
      pendingAddition=undefined;
    }
  }
  async function addFolder(id,cwd){
    if(adding)throw Error('Wait for the previous folder change to finish.');
    const roots=folders(),restart=roots.length===1&&!vscode.workspace.workspaceFile;
    const file=additionFile([...roots,cwd]);
    adding=true;
    let accepted=false;
    try{
      if(restart){
        await fs.promises.mkdir(path.dirname(file),{recursive:true});
        await fs.promises.writeFile(file,JSON.stringify({id,expires:Date.now()+120000}));
        pendingAddition=file;
        if(running.size||recording||creating()||moving.size>1||[...freshChats.values()].some(t=>t.empty))
          throw Error('Finish active work and send any new chat’s first message before adding a folder. You can also use Continue here.');
      }
      checkLocal();
      if(JSON.stringify(roots)!==JSON.stringify(folders()))throw Error('Workspace changed. Try again.');
      accepted=vscode.workspace.updateWorkspaceFolders(roots.length,0,{uri:vscode.Uri.file(cwd)});
      if(!accepted)throw Error('VS Code could not add the folder. Check Explorer and try again.');
      // VS Code may accept the request and then cancel the restart without an event.
      if(adding)additionTimer=setTimeout(finishAddition,10000);
    }finally{
      if(!accepted){
        adding=false;
        if(pendingAddition){pendingAddition=undefined;await fs.promises.unlink(file).catch(()=>{})}
      }
    }
  }
  async function useChatFolder(id,expected,add,proceed){
    if(moving.has(id))return post('workspaceEnd',{id,message:'A folder change is in progress.'});
    moving.add(id);
    let result,message='';
    try{result=await applyChatFolder(id,expected,add,proceed)}
    catch(e){message=e.message}
    finally{moving.delete(id);post('workspaceEnd',{id,message,...result})}
  }
  async function applyChatFolder(id,expected,add,proceed=false){
    checkLocal();
    const t=threads.get(id),cwd=localPath(t.cwd);
    if(!cwd||/^[\\/]{2}/.test(cwd)||!sameFolder(cwd,expected)||running.has(id)||!t.writable)
      throw Error('Check the chat and its folder, then refresh Agent Tabs.');
    const current=await actualFolder(await ensure(id),t);
    if(!sameFolder(cwd,current.cwd)||!current.writable)
      throw Error('The chat folder or provider changed. Refresh Agent Tabs.');
    const info=folderInfo(t,cwd);
    if(!add&&info.roots.length>1)throw Error('This chat uses multiple folders. Add them to the workspace first.');
    await checkRoots([cwd],cwd);
    if(!inProject(cwd)){
      if(add){
        // Switching from a single folder restarts the extension host. Custom
        // editors can veto that restart even when their documents are saved.
        if(!proceed&&folders().length===1&&!vscode.workspace.workspaceFile&&vscode.TabInputCustom){
          const editors=vscode.window.tabGroups.all.flatMap(group=>group.tabs)
            .filter(tab=>tab.input instanceof vscode.TabInputCustom).map(tab=>tab.label);
          if(editors.length){
            const names=[...new Set(editors)].join(', ');
            return {restartFolder:cwd,message:'Adding a second folder restarts extensions. Save and close these custom editors, then retry to avoid a restart prompt: '+names};
          }
        }
        await addFolder(id,cwd);
        return;
      }
      confirmed.set(id,cwd);
    }
    const folder=folderInfo(t,cwd);
    Object.assign(t,folder);
    return {folder};
  }
  async function changeWorkspace(id){
    const t=threads.get(id);
    if(!t||moving.has(id))return post('workspaceEnd',{id,message:'Wait for the chat update to finish.'});
    moving.add(id);
    let result,message='';
    try{
      checkLocal();
      if(!supports(id,'workspace')||running.has(id)||recording?.id===id||!t.writable)throw Error('Choose an idle chat that supports workspace changes.');
      const original=savedFolder(id)?.original||localPath(t.listed)||t.cwd;
      const selected=await chooseWorkspace(t,original);
      if(!selected)return;
      if(selected.addFolder){result=await applyChatFolder(id,selected.addFolder,true);return}
      const roots=selected.map(localPath),cwd=roots[0];
      checkLocal();
      if(!cwd||/^[\\/]{2}/.test(cwd)||!(await fs.promises.stat(cwd).catch(()=>null))?.isDirectory())
        throw Error('This folder is unavailable. Choose an existing local folder.');
      let s=await ensure(id);
      const current=await actualFolder(s,t);
      if(current.state==='active')throw Error('Wait for the current turn to finish first.');
      const external=!inProject(cwd)&&roots.length===1?cwd:undefined;
      if(external&&!sameFolder(cwd,await fs.promises.realpath(cwd)))
        throw Error('Select the actual folder instead of a junction or symbolic link.');
      const detail=['Current folder',label(localPath(current.cwd)),'','New working folder',label(cwd),
        ...(roots.length>1?['','Additional folders',...roots.slice(1).map(label)]:[]),'',
        ...(external?['This folder is outside the open workspace. Allow this chat to work there in this window until reload?','']:[]),
        'This updates the saved chat. Future commands and edits can use the selected folders.'].join('\n');
      if(await vscode.window.showWarningMessage('Change workspace for “'+t.title+'”?',{modal:true,detail},'Change workspace')!=='Change workspace')return;
      const latest=await actualFolder(s,t);
      if(!sameFolder(latest.cwd,current.cwd)||!latest.writable||!threads.has(id))throw Error('Chat changed. Refresh and try again.');
      if(latest.state==='active'||(await s.history(id,1)).active)throw Error('Wait for the current turn to finish first.');
      await checkRoots(roots,external);
      if(await releaseWorkspace(s,id,latest.state)){
        s=await ensure(id);
        const fresh=await actualFolder(s,t);
        if(!sameFolder(fresh.cwd,current.cwd)||!fresh.writable||fresh.state==='active')
          throw Error('Chat changed while reconnecting. Refresh and try again.');
      }
      await checkRoots(roots,external);
      const res=await resume(s,{threadId:id,cwd,roots});
      validateResume(res,id,cwd,roots);
      await checkRoots(roots,external);
      await ctx.globalState.update(folderKey(id),{original,cwd,roots});
      if(external)confirmed.set(id,external);else confirmed.delete(id);
      loaded.set(id,{cwd,roots});
      Object.assign(threads.get(id),folderInfo(t,cwd));
      message='Workspace changed to '+label(cwd);
      await refresh(false);
    }catch(e){message='Workspace change failed · '+e.message}
    finally{moving.delete(id);post('workspaceEnd',{id,message,...result})}
  }
  async function loadArchive(){
    const epoch=++archiveEpoch;
    try{
      const {items,warning}=await listChats(true);
      if(epoch!==archiveEpoch)return;
      archived=new Map(items.map(t=>[t.id,t]));
      post('archiveList',{items,message:warning});
    }catch(e){
      if(epoch===archiveEpoch)post('archiveList',{items:[],message:e.message});
    }
  }
  async function moveChat(id,restore){
    if(moving.has(id))return;
    moving.add(id);
    const action=restore?'Restore':'Archive';
    try{
      checkLocal();
      const t=(restore?archived:threads).get(id);
      if(!t)throw Error('Chat list changed. Refresh and try again.');
      if(running.has(id)||recording?.id===id)throw Error('Finish the current turn or dictation first.');
      if(!supports(id,'archive'))throw Error('Archiving is unavailable for this agent.');
      const detail=restore?'Return this conversation to your active chats.':
        'This closes its tab and removes its pin here. You can restore the conversation from Archived.'+(owner(id).agent.archiveWarning||'');
      const answer=await vscode.window.showWarningMessage(action+' “'+t.title+'”?',
        {modal:true,detail:t.cwd+'\n\n'+detail},action);
      if(answer!==action)return;
      const s=await ensure(id);
      if(!restore){
        const thread=await s.read(id);
        if(thread?.id!==id||!sameFolder(thread.cwd,t.cwd))throw Error('Chat changed. Refresh and try again.');
        if(thread.state==='active'||(await s.history(id,1)).active)
          throw Error('This chat is active. Wait for the turn to finish before archiving.');
      }
      checkLocal();
      await s.archive(id,restore);
      loaded.delete(id);limits.delete(id);freshChats.delete(id);
      if(restore)archived.delete(id);
      else threads.delete(id);
      post('moved',{id,restore});
      await refresh(false);
    }catch(e){post('moveError',{message:e.message})}
    finally{moving.delete(id);post('moveEnd',{id})}
  }
  async function read(id,more=false){
    if(!threads.has(id))return;
    const task=running.get(id);
    if(task){
      const data=await (await ensure(id)).history(id,limits.get(id)||20);
      if(running.get(id)===task)post('snapshot',{id,...data,marks:ctx.workspaceState.get('marks.'+id,[])});
      return;
    }
    const cached=ctx.globalState.get(usageKey(id));
    if(supports(id,'context')&&validUsage(cached))post('context',{id,...cached});
    if(freshChats.get(id)?.empty)return post('history',{id,messages:[],more:false,active:false});
    const n=Math.min(300,(limits.get(id)||20)+(more?30:0));limits.set(id,n);
    const s=await ensure(id),t=threads.get(id);
    if(!t)return;
    const [data,current]=await Promise.all([s.history(id,n),actualFolder(s,t)]);
    if(!s.current)return;
    if(!running.has(id)&&threads.get(id)===t){
      if(s.entry.agent.capabilities.context&&!more&&(!cached||current.updatedAt*1000>cached.at)){
        void Promise.resolve().then(()=>s.entry.adapter.savedUsage?.({...current,id:s.raw(id)})).then(value=>{
          const latest=ctx.globalState.get(usageKey(id));
          if(s.current&&validUsage(value)&&!running.has(id)&&threads.has(id)&&(!latest||value.at>latest.at))reportUsage(id,value);
        }).catch(()=>{}); // Optional usage data must never block opening a chat.
      }
      const folder=folderInfo(t,localPath(current.cwd));
      folder.model=current.model||t.model;
      folder.reasoningEffort=current.reasoningEffort===undefined?t.reasoningEffort:current.reasoningEffort;
      Object.assign(t,folder);
      post('history',{id,...data,folder,marks:ctx.workspaceState.get('marks.'+id,[]),more:data.more&&n<300});
    }else if(!running.has(id)&&threads.has(id))return read(id,more);
  }
  function event(entry,method,p){
    if(method==='usage'&&entry.agent.capabilities.usage)return post('usage',{...p,agent:entry.agent.id});
    const id=p.threadId;
    if(!id)return;
    if(method==='context'&&entry.agent.capabilities.context){
      const {used,limit}=p;
      if(threads.has(id)&&validUsage({used,limit}))reportUsage(id,{used,limit,at:Date.now()});
      return;
    }
    const task=running.get(id);
    if(!task)return;
    if(method==='question'){
      if(!view||!vscode.workspace.isTrusted||!p.questions?.length||(task.turnId&&task.turnId!==p.turnId))return {};
      const key=randomBytes(16).toString('hex');
      return new Promise(resolve=>{
        questions.set(key,{id,task,resolve,items:p.questions});
        notify(id,'Waiting for an answer');
        Promise.resolve(post('question',{id,key,items:p.questions})).then(ok=>{if(ok===false)answer(key)},()=>answer(key));
      });
    }
    if(method==='approval'){
      if(!entry.agent.capabilities.approvals)return false;
      if(task.turnId&&task.turnId!==p.turnId)return false;
      const t=threads.get(id),command=p.isCommand;
      if(!t||!allowedFolder(id,t.cwd)||!vscode.workspace.isTrusted)return false;
      const action=command?p.command||p.networkApprovalContext?.host:p.grantRoot||task.changes?.get(p.itemId);
      if(!action){post('notice',{id,text:'Missing approval details. Request declined. Review in the agent.'});return false}
      if(!view)return false;
      const key=randomBytes(16).toString('hex');
      return new Promise(resolve=>{
        reviews.set(key,{id,task,turnId:p.turnId,cwd:t.cwd,resolve});
        notify(id,'Approval needed');
        const request={id,key,command,reason:p.reason,action,cwd:p.cwd||t.cwd,host:p.networkApprovalContext?.host};
        Promise.resolve(post('review',request)).then(ok=>{if(ok===false)finishReview(key)},()=>finishReview(key));
      });
    }
    if(task.turnId&&p.turnId&&task.turnId!==p.turnId)return;
    if(method==='started'){task.turnId=p.turnId;task.accept?.();post('activity',{id,text:'Thinking'})}
    if(method==='changes'){
      task.changes??=new Map();
      task.changes.set(p.item,p.paths?.join('\n'));
    }
    if(method==='command'){
      task.completed??=new Set();
      if(p.item&&task.completed.has(p.item))return;
      task.completed.add(p.item);
    }
    if(method==='suggestions')notify(id,'Question available');
    if(['activity','output','delta','command','suggestions','notice'].includes(method))post(method,{...p,id});
    if(method==='completed'&&(!task.turnId||task.turnId===p.turnId)){
      cancelReviews(id);
      running.delete(id);
      notify(id,p.error?'Reply failed':'Turn '+p.status);
      post('done',{id,status:p.status,error:p.error});
      read(id).catch(e=>fail(e,id));refresh(false).catch(e=>fail(e));
    }
  }
  async function prepareInput(id,text,paths,images){
    const files=paths.map(file=>attachments.get(id)?.get(file));
    for(const file of files){
      if(!file)throw Error('Remove missing attachments and try again.');
      const stat=await fs.promises.stat(file.path);
      if(!(file.folder?stat.isDirectory():stat.isFile()))throw Error('Attachment type changed. Select it again.');
    }
    if(files.length&&!supports(id,'attachments'))throw Error('This agent cannot accept attachments.');
    if((files.some(f=>f.image)||images?.length)&&!supports(id,'images'))throw Error('This agent cannot accept images.');
    if(!Array.isArray(images))throw Error('Invalid pasted images.');
    let bytes=0;
    for(const url of images){
      if(typeof url!=='string'||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url))
        throw Error('Invalid pasted image. Please paste it again.');
      bytes+=Buffer.byteLength(url.slice(url.indexOf(',')+1),'base64');
      if(bytes>20*1024*1024)throw Error('Pasted images exceed 20 MB.');

    }
    return {input:{text,images,files},files};
  }
  function consumeFiles(id,files){
    for(const file of files)attachments.get(id)?.delete(file.path);
    post('attachments',{id,files:[...(attachments.get(id)?.values()||[])]});
  }
  async function steer({id,turnId,text,paths=[],images=[],queueKey,replies}){
    const task=running.get(id),s=task&&owner(id).connection;
    if(task?.steering)return post('steerFailed',{id,turnId,message:'Another response is being sent. Try again.'});
    if(task)task.steering=queueKey||true;
    try{
      const verify=()=>{
        checkLocal();
        if(!task?.accepted||!turnId||task.turnId!==turnId||running.get(id)!==task||!s||s.dead||!s.current)
          throw Error('The turn ended or changed. Your follow-up is still queued.');
        const t=threads.get(id);
        if(!t||!t.writable||!allowedFolder(id,t.cwd)||!sameFolder(task.cwd,t.cwd))
          throw Error('The chat folder or provider changed. Refresh Agent Tabs.');
      };
      verify();
      const {input,files}=await prepareInput(id,text,paths,images);
      if(!supports(id,'steer'))throw Error('This agent cannot steer an active turn.');
      if(!text.trim()&&!files.length&&!images.length)throw Error('Enter a follow-up first.');
      verify();
      const reply=await s.steer(id,turnId,{...input,replies});
      if(reply.turnId!==turnId)throw Error('Unexpected turn response. Check history before retrying.');
      if(!replies)acceptedInput(id,queueKey,text);
      post('steered',{id,turnId,text,files});
      consumeFiles(id,files);
    }catch(e){
      post('steerFailed',{id,turnId,message:'Could not steer · '+e.message});
    }finally{if(task)task.steering=false}
  }
  async function send(id,text,model,effort,reviewer,paths=[],images=[],mode,queueKey,replies){
    if(moving.has(id))return post('rejected',{id,text,message:'Wait for the chat update to finish.'});
    const t=threads.get(id);
    if(running.has(id))return post('activity',{id,text:'Already working…'});
    if(!t||(!text?.trim()&&!images?.length&&!paths?.length))return post('rejected',{id,text,message:'Refresh Agent Tabs and check the message before sending.'});
    const task={queueKey};running.set(id,task);
    let stage='Checking chat';
    try{
      checkLocal();
      if(!allowedFolder(id,t.cwd))throw Error('Open the original folder to reply. This tab is available for reading.');
      const s=await ensure(id);
      const overrides={},models=s.entry.models;
      if(reviewer){
        if(!['user','auto_review'].includes(reviewer))throw Error('Unsupported approval mode.');
        if(!supports(id,'approvals'))throw Error('Unsupported approval mode.');
        overrides.reviewer=reviewer;
      }
      const {input,files}=await prepareInput(id,text,paths,images);
      if(model||effort){
        const choice=models.find(x=>x.id===model);
        if(!choice||(effort&&!choice.efforts.includes(effort)))throw Error('Model or reasoning level unavailable. Refresh and choose again.');
        overrides.model=model;
        if(effort)overrides.effort=effort;
      }
      await s.client.authorize();
      if(!t.writable)throw Error('This chat is read-only.');
      const empty=freshChats.get(id)?.empty;
      const state=empty?t:await s.read(id);
      if(state?.state==='active'||(!empty&&(await s.history(id,1)).active))throw Error('This chat appears busy. Finish the current turn in the agent first.');
      if(state?.id!==id)throw Error('The agent returned a different chat. Refresh Agent Tabs first.');
      const cwd=localPath(state.cwd);
      if(!await verifiedFolder(id,t.cwd,cwd))throw Error('The chat folder changed. Refresh Agent Tabs first.\nListed folder: '+t.cwd+'\nReported folder: '+(cwd||'Unavailable'));
      if(!state.writable)throw Error(state.readOnlyReason||'The agent did not confirm write access. Refresh Agent Tabs first.');
      if(!sameFolder(loaded.get(id)?.cwd,cwd)){
        stage='Resuming chat';
        const res=await resume(s,{threadId:id,cwd});
        validateResume(res,id,cwd,savedFolder(id)&&t.roots);
        const roots=res.roots?.length?res.roots:[cwd];
        await checkRoots(roots,confirmed.get(id));
        loaded.set(id,{cwd,roots,model:res.model});
      }
      if(mode==='plan'||mode==='default'){
        const selected=model||loaded.get(id)?.model||t.model||models.find(x=>x.isDefault)?.id||models[0]?.id;
        if(!selected)throw Error('Choose a model to switch modes.');
        if(!supports(id,'plan'))throw Error('Plan mode unavailable.');
        Object.assign(overrides,{mode,selected});
      }
      checkLocal();
      if(!allowedFolder(id,cwd))throw Error('The workspace changed. Refresh Agent Tabs.');
      stage='Starting reply';
      await checkRoots(loaded.get(id).roots,confirmed.get(id));
      task.cwd=t.cwd;
      task.accept=()=>{
        task.accept=null;
        task.accepted=true;
        t.empty=false;
        if(!replies)acceptedInput(id,queueKey,text);
        freshChats.delete(id);
        scheduleRelease();
        post('sent',{id,text,files,replies,turnId:task.turnId});
        consumeFiles(id,files);
      };
      const reply=await s.start(id,cwd,overrides,{...input,replies});
      if(!reply.turnId||(task.turnId&&task.turnId!==reply.turnId))throw Error('Unexpected turn response. Check history before retrying.');
      task.turnId=reply.turnId;
      if(running.get(id)===task)task.accept?.();
    }catch(e){
      if(task.accepted||running.get(id)!==task)return;
      cancelReviews(id);running.delete(id);
      post('rejected',{id,text,message:stage+' failed · '+e.message});if(!freshChats.has(id))loaded.delete(id);
    }
  }
  const creating=()=>registry.all.some(e=>e.creating);
  let visibleChat,disposed=false,updating=false;
  const peers=new Map(),session=randomBytes(12).toString('hex');
  const directory=ctx.globalStorageUri.fsPath;
  if(ctx.globalStorageUri.scheme==='file'&&!vscode.env.remoteName)void cleanOrphanDrops(directory);
  const presence=path.join(directory,'window-'+session+'.json');
  let published=false;
  function syncWindows(){
    if(updating)return updating.then(syncWindows);
    if(disposed||!vscode.workspace.isTrusted||vscode.env.remoteName)return;
    updating=scanWindows();
    return updating;
  }
  async function scanWindows(){
    try{
      const ids=[...new Set([...loaded.keys(),...running.keys()])];
      if(ids.length){
        await fs.promises.mkdir(directory,{recursive:true});
        await fs.promises.writeFile(presence,JSON.stringify({ids,name:vscode.workspace.name||path.basename(folders()[0]||'')||'VS Code',time:Date.now()}));
        published=true;
      }else if(published){
        await fs.promises.unlink(presence).catch(()=>{});published=false;
      }
      const next=new Map();
      for(const name of await fs.promises.readdir(directory).catch(()=>[])){
        if(!/^window-[a-f0-9]{24}\.json$/.test(name))continue;
        const file=path.join(directory,name);
        if(file===presence)continue;
        try{
          const data=JSON.parse(await fs.promises.readFile(file,'utf8'));
          if(Date.now()-data.time>12000)continue;
          for(const id of data.ids)if(threads.has(id)&&!ids.includes(id))next.set(id,data.name);
        }catch{} // A peer may be updating or closing.
      }
      if(JSON.stringify([...next])!==JSON.stringify([...peers])){
        peers.clear();for(const [id,name] of next)peers.set(id,name);
        post('owners',{entries:[...peers]});
      }
    }catch{}finally{
      updating=false;
      if(disposed&&published)void fs.promises.unlink(presence).catch(()=>{});
    }
  }
  const heartbeat=setInterval(()=>{if(view||published||loaded.size)void syncWindows()},3000);
  function notify(id,detail){
    if((focused&&view?.visible&&visibleChat===id)||ctx.workspaceState.get('preferences')?.notify===false)return;
    const title=threads.get(id)?.title||'Agent Tabs';
    void vscode.window.showInformationMessage?.(title+' · '+detail,'Open chat').then(async choice=>{
      if(choice!=='Open chat'||disposed)return;
      await vscode.commands.executeCommand('savedChatTabs.panel.focus');
      post('selectChat',{id});
    }).catch(e=>fail(e,id));
  }
  async function exportChat(id){
    checkLocal();
    const t=threads.get(id);
    const filename=t.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().slice(0,100)||'Chat';
    const uri=await vscode.window.showSaveDialog({title:'Export saved conversation',filters:{Markdown:['md']},
      defaultUri:vscode.Uri.file(path.join(folders()[0],filename+'.md'))});
    if(!uri)return;
    if(uri.scheme!=='file'||!uri.fsPath.toLowerCase().endsWith('.md'))throw Error('Choose a local Markdown file.');
    const s=await ensure(id),pages=[],seen=new Set();
    let cursor;
    do{
      const page=await s.exportPage(id,cursor);
      const lines=[];
      for(const row of page.rows){
        if(!['You',s.entry.agent.name].includes(row.who))continue;
        lines.push('## '+row.who,row.text);
        if(row.images?.length)lines.push('_'+row.images.length+' image attachment(s) omitted._');
      }
      pages.unshift(lines.join('\n\n'));
      cursor=page.nextCursor;
      if(cursor&&seen.has(cursor))throw Error('Repeated history page. Export cancelled.');
      seen.add(cursor);
    }while(cursor);
    checkLocal();
    await vscode.workspace.fs.writeFile(uri,Buffer.from(['# '+t.title,...pages].join('\n\n')+'\n'));
    vscode.window.showInformationMessage?.('Exported '+path.basename(uri.fsPath));
  }
  const copies=new Set();
  function discardCopy(file){
    if(!copies.delete(file))return;
    try{fs.unlinkSync(file);fs.rmdirSync(path.dirname(file))}catch{}
  }
  async function dropCopies(id,items){
    checkLocal();
    const chat=threads.get(id);
    if(!allowedFolder(id,chat.cwd)||running.get(id)?.steering)return;
    if(!Array.isArray(items)||!items.length||items.length>20)throw Error('Drop up to 20 documents.');
    let total=0;
    for(const {name,data} of items){
      if(typeof name!=='string'||!name||/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(name)||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))throw Error('Unsupported document name.');
      if(!require('node:util').types.isArrayBuffer(data)||!data.byteLength||
        (total+=data.byteLength)>20*1024*1024)throw Error('Invalid document or drop exceeds 20 MB.');
    }
    const detail='VS Code did not provide original paths. Temporary copies will be available until the extension closes. Use + to reference originals instead.\n\n'+items.map(f=>f.name).join('\n');
    if(await vscode.window.showWarningMessage('Attach copies to '+chat.title+'?',{modal:true,detail},'Attach')!=='Attach')return;
    checkLocal();
    const valid=()=>!disposed&&threads.get(id)?.cwd===chat.cwd&&allowedFolder(id,chat.cwd);
    if(!valid())return;
    const added=[];
    try{
      await fs.promises.mkdir(directory,{recursive:true});
      for(const {name,data} of items){
        const dir=await fs.promises.mkdtemp(path.join(directory,dropPrefix+process.pid+'-'));
        const file=path.join(dir,name);
        copies.add(file);
        added.push({name,path:file,folder:false,image:/\.(png|jpe?g|webp)$/i.test(name)});
        await fs.promises.writeFile(file,Buffer.from(data),{flag:'wx',mode:0o600});
      }
      if(!valid())throw Error('Chat changed. Drop the documents again.');
    }catch(error){for(const file of added)discardCopy(file.path);throw error}
    const entries=attachments.get(id)||new Map();
    for(const file of added)entries.set(file.path,file);
    attachments.set(id,entries);post('attachments',{id,files:[...entries.values()]});
  }
  async function dropFiles(id,uris){
    checkLocal();
    if(!allowedFolder(id,threads.get(id).cwd)||running.get(id)?.steering)return;
    const added=[];
    for(const value of uris){
      const uri=vscode.Uri.parse(value,true);
      if(uri.scheme!=='file'||uri.authority||!path.isAbsolute(uri.fsPath)||/^[\\/]{2}/.test(uri.fsPath))
        throw Error('Drop local files or folders only.');
      const file=uri.fsPath,stat=await fs.promises.stat(file);
      if(!stat.isFile()&&!stat.isDirectory())throw Error('Unsupported file type.');
      added.push({path:file,name:path.basename(file),folder:stat.isDirectory(),image:stat.isFile()&&/\.(png|jpe?g|webp)$/i.test(file)});
    }
    if(!added.length)return;
    if(await vscode.window.showWarningMessage('Attach dropped items to '+threads.get(id).title+'?',{modal:true,detail:added.map(f=>f.path).join('\n')},'Attach')!=='Attach')return;
    const entries=attachments.get(id)||new Map();
    for(const file of added)entries.set(file.path,file);
    attachments.set(id,entries);post('attachments',{id,files:[...entries.values()]});
  }
  async function createChat(source,beforeTurnId,draft,agentId){
    const entry=source?owner(source):registry.get(agentId??registry.all[0].agent.id);
    const {agent}=entry;
    if(source&&!agent.capabilities.fork)throw Error('This agent cannot fork chats.');
    if(entry.creating)return;
    entry.creating=true;
    try{
      const s=await connect(entry),origin=threads.get(source);
      if(source&&(!origin||running.has(source)||moving.has(source)||!origin.writable||freshChats.get(source)?.empty))
        throw Error('Choose an idle, saved chat to fork.');
      let cwd=origin?.cwd||folders()[0];
      if(!source&&folders().length>1){
        cwd=(await vscode.window.showQuickPick(folders().map(dir=>({label:label(dir),dir})),{placeHolder:'New chat working folder'}))?.dir;
        if(!cwd)return;
      }
      const roots=origin?.roots||[cwd];
      await checkRoots(roots);
      await s.client.authorize();
      if(source){
        const current=await actualFolder(s,origin);
        if(!sameFolder(current.cwd,cwd)||current.state==='active')throw Error('Refresh the chat and wait for it to finish first.');
      }
      const args={cwd,roots};
      if(beforeTurnId){
        if(!source||typeof beforeTurnId!=='string'||typeof draft!=='string')throw Error('Invalid branch point.');
        args.beforeTurnId=beforeTurnId;
      }
      const res=await s.create(args,source);
      const id=res.id;
      if(!id||id===source)throw Error('The agent did not return a new chat.');
      validateResume(res,id,cwd,roots);
      const t={id,agent:agent.id,writable:true,title:source?'Fork · '+origin.title:'New chat',model:res.model,
        reasoningEffort:res.reasoningEffort,cwd,listed:cwd,roots,inWorkspace:true,local:true,empty:!source,updated:Date.now()/1000};
      loaded.set(id,{cwd,roots,model:res.model});freshChats.set(id,t);threads.set(id,t);
      writers.add(s);
      scheduleRelease();
      post('created',{chat:t,draft:beforeTurnId?draft:undefined});
    }finally{entry.creating=false}
  }
  async function handle(m){
    const id=m.id;
    if(m.type==='visible'){visibleChat=id;return}
    if(m.type==='windows')return syncWindows();
    if(m.type==='decision'){
      if(reviews.get(m.key)?.id===id)finishReview(m.key,m.allow);
      return;
    }
    if(m.type==='ready'||m.type==='refresh')return refresh(m.type==='ready');
    if(m.type==='poll'){
      if(view?.visible&&!moving.size&&!creating()&&!registry.all.some(e=>e.connecting)&&!running.size)await refresh(false,true);
      return;
    }
    if(m.type==='new'||m.type==='fork')return createChat(m.type==='fork'?id:undefined,undefined,undefined,m.agent).catch(e=>fail(e));
    if(m.type==='preferences'){
      const {model,effort,reviewer,group,refresh,protect,notify}=m.prefs;
      return ctx.workspaceState.update('preferences',{model,effort,reviewer,byAgent:m.prefs.byAgent,agent:m.prefs.agent,group,refresh,protect,notify});
    }
    if(m.type==='archives')return loadArchive();
    if(m.type==='queue'&&threads.has(id)&&Array.isArray(m.rows))return saveQueue(id,m.rows);
    if(m.type==='abandon'&&freshChats.get(id)?.empty&&!running.has(id)&&!moving.has(id)){
      freshChats.delete(id);loaded.delete(id);threads.delete(id);limits.delete(id);
      scheduleRelease();
      return;
    }
    if(m.type==='archive'||m.type==='restore')return moveChat(id,m.type==='restore');
    if(m.type==='layout'){
      const saved=ctx.workspaceState.get('layout',{});
      const valid=key=>preservePending(Array.isArray(m[key])?[...new Set(m[key].filter(x=>threads.has(x)))]:[],saved[key]);
      const active=threads.has(m.active)?m.active:pendingChat(saved.active)?saved.active:null;
      return ctx.workspaceState.update('layout',{tabs:valid('tabs'),pins:valid('pins'),active,
          autoReview:valid('autoReview'),manualReview:valid('manualReview'),
          collapsed:Array.isArray(m.collapsed)?m.collapsed.filter(k=>typeof k==='string'):[],
          sort:['title','recent','agent'].includes(m.sort)?m.sort:'groups'});
    }
    if(m.type==='steer'&&typeof m.text==='string')return steer(m);
    if(m.type==='send'&&typeof m.text==='string')return send(id,m.text,m.model,m.effort,m.reviewer,m.paths,m.images,m.mode,m.queueKey,m.replies);
    if(!threads.has(id))return;
    if(['rename','export'].includes(m.type)&&!supports(id,m.type))throw Error('This agent does not support '+m.type+'.');
    if(['attach','drop','dropCopies'].includes(m.type)&&!supports(id,'attachments'))throw Error('Attachments unavailable for this agent.');
    switch(m.type){
      case 'diff':return showDiff(m.file);
      case 'branch':return createChat(id,m.before,m.text);
      case 'export':return exportChat(id);
      case 'drop':return dropFiles(id,m.uris);
      case 'dropCopies':return dropCopies(id,m.copies);
      case 'switch':if(peers.has(id))return vscode.commands.executeCommand('workbench.action.switchWindow');return;
      case 'marks':if(Array.isArray(m.keys))return ctx.workspaceState.update('marks.'+id,m.keys.filter(k=>typeof k==='string'));return;
      case 'answer':if(questions.get(m.key)?.id===id)answer(m.key,m.values);return;
      case 'draft':
        if(typeof m.text==='string')return ctx.workspaceState.update('draft.'+id,m.text||undefined);
        break;
      case 'copy':
        if(typeof m.text==='string')await vscode.env.clipboard.writeText(m.text);
        break;
      case 'rename':{
        checkLocal();
        const t=threads.get(id);
        const name=(await vscode.window.showInputBox({title:'Rename chat',value:t.title,
          prompt:'This changes the title in the agent as well as Agent Tabs.'}))?.trim();
        if(!name||name===t.title||!threads.has(id)||moving.has(id))return;
        const s=await ensure(id);
        await s.rename(id,name);
        return refresh(false);
      }
      case 'read':return read(id,m.more);
      case 'workspace':return changeWorkspace(id);
      case 'continueHere':case 'addWorkspace':return useChatFolder(id,m.cwd,m.type==='addWorkspace',m.proceed===true);
      case 'openFolder':{
        checkLocal();
        const cwd=localPath(threads.get(id).cwd);
        if(inProject(cwd))return refresh(false);
        if(!path.isAbsolute(cwd)||/^[\\/]{2}/.test(cwd)||!(await fs.promises.stat(cwd).catch(()=>null))?.isDirectory())
          throw Error('The original folder is unavailable. Check its location and refresh Agent Tabs.');
        return openWorkspace(cwd,id);
      }
      case 'attach':return attach(id,m.folder===true);
      case 'remove':if(attachments.get(id)?.delete(m.path))discardCopy(m.path);break;
      case 'voice':return dictate(id,m.questionKey);
      case 'cancelVoice':if(recording?.id===id)stopVoice();break;
      case 'file':{
        checkLocal();
        const cwd=threads.get(id).cwd;
        if(!allowedFolder(id,cwd))throw Error('Open the chat folder or choose Continue here to use file links.');
        if(typeof m.href!=='string')return;
        const target=m.citation===true?m.href:decodeURIComponent(m.href.split('#')[0]);
        if(!target||/^[\\/]{2}|[\x00-\x1f]/.test(target)||target.replace(/^[a-z]:(?=[\\/])/i,'').includes(':'))throw Error('Unsupported file link.');
        const file=path.resolve(cwd,target);
        const inside=p=>{
          if(inProject(p))return true;
          if(!sameFolder(confirmed.get(id),cwd))return false;
          const relative=path.relative(localPath(cwd),localPath(p));
          return relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
        };
        if(!inside(file))throw Error('Link is outside the workspace.');
        const real=await fs.promises.realpath(file).catch(e=>{
          if(e.code==='ENOENT')throw Error('File not found: '+file);
          throw e;
        });
        if(!inside(real))throw Error('Link is outside the workspace.');
        const uri=vscode.Uri.file(real);
        if((await fs.promises.stat(real)).isDirectory())await vscode.commands.executeCommand('revealInExplorer',uri);
        else if(/\.pdf$/i.test(file)&&/\.pdf$/i.test(real)){
          if(!await vscode.env.openExternal(uri))throw Error('Could not open PDF: '+file);
        }else await vscode.commands.executeCommand('vscode.open',uri,{preview:true});
        break;
      }
      case 'stop':{
        cancelReviews(id);
        const turnId=running.get(id)?.turnId;
        if(turnId)return (await ensure(id)).interrupt(id,turnId);
        throw Error('The turn has not started yet. Try Stop again when it starts.');
      }
      case 'official':{
        if(!running.has(id)&&owner(id).agent.canOpen)return owner(id).adapter.open(vscode,owner(id).raw(id));
        break;
      }
    }
  }
  function dispose(){
    disposed=true;view=undefined;loading++;clearInterval(heartbeat);clearTimeout(additionTimer);
    for(const file of copies)discardCopy(file);
    if(published)void fs.promises.unlink(presence).catch(()=>{});
    clearTimeout(releaseTimer);cancelReviews();stopVoice();
    for(const entry of registry.all){
      clearTimeout(entry.reconnectTimer);
      const s=entry.connection;entry.connection=undefined;s?.dispose();
    }
    loaded.clear();running.clear();
  }
  ctx.subscriptions.push(
    {dispose},
    vscode.workspace.onDidChangeWorkspaceFolders(()=>{
      finishAddition();
      if(view)refresh(false).catch(e=>fail(e));
    }),
    vscode.workspace.registerTextDocumentContentProvider('saved-chat-diff',{provideTextDocumentContent:uri=>diffs.get(uri.toString())||''}),
    vscode.window.onDidChangeWindowState(state=>{
      focused=state.focused;
      scheduleRelease();
      if(focused)checkDestination();
    }),
    vscode.commands.registerCommand('savedChatTabs.show',()=>vscode.commands.executeCommand('savedChatTabs.panel.focus')),
    vscode.window.registerWebviewViewProvider('savedChatTabs.panel',{
      resolveWebviewView(v){
        view=v;
        scheduleRelease();
        const w=v.webview;
        w.options={enableScripts:true,localResourceRoots:[]};
        const resource=name=>fs.readFileSync(path.join(ctx.extensionPath,name),'utf8');
        const nonce=randomBytes(18).toString('hex');
        const listener=w.onDidReceiveMessage(m=>handle(m).catch(e=>fail(e,m.id)));
        v.onDidChangeVisibility?.(()=>{if(view===v){if(!v.visible)stopVoice();scheduleRelease()}});
        v.onDidDispose(()=>{listener.dispose();if(view===v){
          cancelReviews();stopVoice();
          for(const [id,entries] of attachments){
            const keep=new Set(queues.get(id)?.flatMap(q=>q.files.map(f=>f.path)));
            for(const file of entries.keys())if(!keep.has(file))entries.delete(file);
          }
          view=undefined;scheduleRelease();
        }});
        w.html=resource('panel.html').replace('MIC_VISIBILITY',process.platform==='win32'?'':'hidden')
          .replaceAll('NONCE',nonce).replace('/*CSS*/',()=>resource('style.css')).replace('/*JS*/',()=>resource('marked.min.js')+'\n;'+resource('panel.js'));
      }
    },{webviewOptions:{retainContextWhenHidden:true}})
  );
  // Check early without starting Codex or forcing a view on ordinary launches.
  // Focusing a view can itself wait for activation to finish.
  void checkDestination();
}
module.exports={activate,savedUsage:codex.savedUsage,localPath,sameFolder};
