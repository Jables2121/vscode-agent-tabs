const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {visible,findBinary}=require('./extension/agents/codex/server');
assert.deepEqual(require('./extension/package.json').activationEvents,['*']);
const pkg=require('./extension/package.json');
assert.equal(pkg.displayName,'Agent Tabs');
assert.equal(pkg.publisher+'.'+pkg.name,'local-tools-jb.saved-chat-tabs');
const container=pkg.contributes.viewsContainers.secondarySidebar[0];
assert.equal(container.id,'savedChatTabs');
assert.equal(container.title,'Agents');
assert.equal(pkg.contributes.views.savedChatTabs[0].name,'Agents');
assert.equal(pkg.contributes.views.savedChatTabs[0].id,'savedChatTabs.panel');
assert.deepEqual(pkg.contributes.commands,[{command:'savedChatTabs.show',title:'Agent Tabs: Open Sidebar'}]);
const manifest=fs.readFileSync(path.join(__dirname,'extension.vsixmanifest'),'utf8');
assert(manifest.includes('<DisplayName>'+pkg.displayName+'</DisplayName>'));
assert(manifest.includes('Id="'+pkg.name+'"')&&manifest.includes('Publisher="'+pkg.publisher+'"'));
console.log('Agent Tabs branding and upgrade identity passed');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'saved-tabs-test-')),base=path.join(__dirname,'extension');
process.on('exit',()=>fs.rmSync(root,{recursive:true,force:true}));
const winpath=path.join(root,'mock','bin','windows-x86_64');
fs.mkdirSync(winpath,{recursive:true});
fs.writeFileSync(path.join(winpath,'codex.exe'),'');
assert.equal(findBinary(path.join(root,'mock'),'win32','x64'),path.join(winpath,'codex.exe'));
assert.equal(visible({id:'1',source:'vscode',name:'Guardian review'}),false);
assert.equal(visible({id:'2',source:{subAgent:'review'},name:'test'}),false);
assert.equal(visible({id:'3',source:'appServer',name:'Test',parentThreadId:'id'}),false);
console.log('Windows path selection and metadata exclusions passed');
let provider,storage={},listeners=[],sent=0,useMock=false,answer;
const archivedIds=new Set();
const image=path.join(root,'example.png');
const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
fs.writeFileSync(image,'');
const sample=['CONFIG: Feeder','GIT: Example','REVIEW: Example','Build fixtures','Guardian review','Subtask']
 .map((name,i)=>({id:String(i),name,source:'vscode',parentThreadId:i===5?'0':null,cwd:root,modelProvider:'openai'}));
// Replace the entire server in memory. Tests never start Codex or access any real user data.
class FakeServer {
  constructor(file,cwd,event,disconnect){this.notify=event;this.disconnect=disconnect;this.changed=fake?.changed;fake=this}
  async init(){return this}
  async close(){this.closed=true}
  dispose(){}
  async call(name,p={}){
    switch(name){
      case 'model/list':return {data:[{model:'test',displayName:'Example',supportedReasoningEfforts:['max','ultra','low','persistent','medium','high','xhigh'].map(reasoningEffort=>({reasoningEffort})),defaultReasoningEffort:'low'},{model:'hidden',hidden:true}]};
      case 'account/rateLimits/read':return {rateLimits:{primary:{windowDurationMins:300,usedPercent:92},secondary:{windowDurationMins:10080,usedPercent:14,resetsAt:1800000000}}};
      case 'thread/list':{
        const items=sample.filter(t=>archivedIds.has(t.id)===p.archived);
        return p.cursor?{data:items.slice(3)}:{data:items.slice(0,3),nextCursor:'next'};
      }
      case 'thread/archive':archivedIds.add(p.threadId);return {};
      case 'thread/start':
      case 'thread/fork':{
        this.branchPoint=p.beforeTurnId;
        if(name==='thread/fork'){assert.equal(p.threadId,'0');assert(p.deferGoalContinuation)}
        const thread={...sample[0],name:'Synthetic chat',id:String(sample.length)};
        sample.push(thread);
        return {thread,cwd:root,modelProvider:'openai',model:'test',sandbox:{type:'workspaceWrite'},runtimeWorkspaceRoots:[root]};
      }
      case 'thread/name/set':sample[Number(p.threadId)].name=p.name;return {};
      case 'thread/unarchive':archivedIds.delete(p.threadId);return {thread:sample[Number(p.threadId)]};
      case 'account/read':return {account:useMock?{type:'chatgpt'}:null};
      case 'thread/turns/list':return {data:[{items:[{type:'agentMessage',text:p.threadId==='0'?'External encoder scale':'Feeder.st'}],status:'completed'}]};
      case 'thread/read':return {thread:this.changed?.id===p.threadId?this.changed:sample[Number(p.threadId)]};
      case 'thread/resume':
        if(this.conflicts>0){this.conflicts--;throw Error('thread 0 already has an active writer')}
        if(p.runtimeWorkspaceRoots){
          this.changed={...sample[Number(p.threadId)],cwd:p.cwd};
          this.roots=p.runtimeWorkspaceRoots;
          return {thread:this.changed,cwd:p.cwd,runtimeWorkspaceRoots:this.roots,modelProvider:'openai',sandbox:{type:'workspaceWrite'}};
        }
        assert.equal(path.relative(root,p.cwd),'');
        return {thread:{id:p.threadId},cwd:root,modelProvider:'openai',sandbox:{type:'workspaceWrite'}};
      case 'turn/steer':
        assert.equal(p.threadId,'0');assert.equal(p.expectedTurnId,'abc');
        this.steers??=[];this.steers.push(p.input);
        if(this.holdSteer)await new Promise(resolve=>{this.releaseSteer=resolve});
        if(this.rejectSteer)throw Error('Turn finished');
        return {turnId:p.expectedTurnId};
      case 'turn/interrupt':this.interruptedTurn=p.turnId;return {};
      case 'turn/start':
        this.mode=p.collaborationMode;
        assert.equal(path.relative(root,p.cwd),'');
        if(this.rejectStart)throw Error('Mock start rejected');
        if(this.holdStart)await new Promise(resolve=>{this.release=resolve});
        assert(useMock);assert.equal(p.threadId,storage.tabs[0]);assert.equal(p.model,'test');assert.equal(p.effort,'high');
        assert.equal(p.approvalsReviewer,sent?'user':'auto_review');assert.equal(p.approvalPolicy,'on-request');assert(!p.sandboxPolicy);
        if(!sent){
          assert.equal(p.input[2].type,'image');assert.equal(p.input[2].url,screenshot);
          assert.equal(p.input[1].type,'localImage');assert.equal(p.input[1].path,image);
          assert(p.input[0].text.includes(JSON.stringify(root)));assert(p.input[0].text.includes(JSON.stringify(path.join(winpath,'codex.exe'))));
        }else{
          assert.equal(p.input.length,1);
          if(sent===2){assert.equal(p.input[0].type,'image');assert.equal(p.input[0].url,screenshot)}
        }
        this.lastInput=p.input;
        sent++;return {turn:{id:'abc'}};
      default:throw Error('Unexpected method '+name);
    }
  }
}
const serverModule=require('./extension/agents/codex/server');
const turnFixture={durationMs:93000,startedAt:1700000000,completedAt:1700000093,status:'completed',items:[
  {type:'userMessage',content:[{text:'Test edits'}]},
  {type:'agentMessage',phase:'commentary',text:'Checking files'},
  {type:'commandExecution',status:'completed'},
  {type:'fileChange',status:'completed',changes:[
    {path:'C:\\demo\\src\\main.js',kind:{type:'update'},diff:'--- a/main.js\n+++ b/main.js\n@@ -1 +1 @@\n-old\n+new'},
    {path:'C:/demo/src/new.js',kind:{type:'add'},diff:'first\nsecond\n'},
    {path:'C:/demo/old.js',kind:{type:'delete'},diff:'removed\n'},
    {path:'C:/demo/test.js',kind:{type:'update'},diff:'@@ -1 +1 @@\n-a\n+b'}
  ]},
  {type:'fileChange',status:'completed',changes:[{path:'C:\\demo\\src\\main.js',diff:'@@ -1 +1 @@\n+again'}]},
  {type:'fileChange',status:'failed',changes:[{path:'failed.js',diff:'+oops'}]},
  {type:'agentMessage',phase:'final_answer',text:'Finished'}
]};
const fixtureRows=serverModule.messages([turnFixture]);
assert.deepEqual(fixtureRows.map(x=>x.who),['You','Work','Codex','Changes']);
assert.equal(fixtureRows[3].files.length,4);
assert.equal(fixtureRows[3].files[0].added,2);
assert.equal(serverModule.messages([{...turnFixture,durationMs:null,startedAt:100,completedAt:126}])[1].duration,26000);
serverModule.Server=FakeServer;
serverModule.findBinary=()=>'<test stub>';
const vs={
  Uri:{file:fsPath=>({scheme:'file',fsPath}),from:o=>({...o,toString:()=>o.path})},
  window:{registerWebviewViewProvider(id,p){provider=p},onDidChangeWindowState(fn){this.focusChanged=fn},showWarningMessage:async()=>answer,
    showOpenDialog:async opts=>(opts.canSelectFolders?[root]:[image,path.join(winpath,'codex.exe')]).map(vs.Uri.file)},
  workspace:{workspaceFolders:[{uri:{scheme:'file',fsPath:root}}],isTrusted:true,registerTextDocumentContentProvider(s,p){this.provider=p;return {dispose(){}}},
    onDidChangeWorkspaceFolders(fn){this.changedFolders=fn;return {dispose(){}}},
    updateWorkspaceFolders(index,count,folder){
      assert.equal(index,this.workspaceFolders.length);assert.equal(count,0);
      if(this.rejectAdd)return false;
      this.workspaceFolders.push(folder);this.changedFolders();return true;
    }},
  commands:{registerCommand(){},executeCommand(...args){this.last=args}},env:{uriScheme:'vscode'},
  extensions:{getExtension(id){assert.equal(id,'openai.chatgpt');return {extensionPath:root+'/mock'}}}
};
const Module=require('module'),load=Module._load;
Module._load=function(id,...args){return id==='vscode'?vs:load.call(this,id,...args)};
const ext=require('./extension/extension');Module._load=load;
if(process.platform==='linux'){
  const alias=fs.existsSync('/home')&&fs.realpathSync.native('/home')==='/var/home';
  assert.equal(ext.sameFolder('/home/user/project','/var/home/user/project'),alias);
  assert.equal(ext.localPath('/home/user/project/..'),alias?'/var/home/user':'/home/user');
  assert.equal(ext.localPath('/home-extra/user'),'/home-extra/user');
  assert.equal(ext.localPath('/home/../etc'),'/etc');
  assert(!ext.sameFolder('/home/user/project','/home/user/Project'));
  assert(!ext.sameFolder('/home/user/project','/var/home/user/project2'));
  console.log('Linux home alias and path boundaries passed, alias active:',alias);
}
const drafts=new Map();
const ctx={subscriptions:[],globalStorageUri:vs.Uri.file(path.join(root,'storage')),workspaceState:{
  get:key=>key==='layout'?storage:drafts.get(key),
  update:(key,val)=>{if(key==='layout')storage=val;else drafts.set(key,val)}
},extensionPath:base};
const preferences=new Map();
ctx.globalState={get:key=>preferences.get(key),update:(key,value)=>preferences.set(key,value)};
const dropRoot=ctx.globalStorageUri.fsPath;
fs.mkdirSync(dropRoot,{recursive:true});
const hostKey=require('node:crypto').createHash('sha256').update(require('node:os').hostname()).digest('hex').slice(0,12);
const old=new Date(Date.now()-25*3600000);
const exited=require('node:child_process').spawnSync(process.execPath,['-e','process.exit(0)'],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
assert.equal(exited.status,0);
function fixtureDrop(pid,age,extra=false){
  const dir=fs.mkdtempSync(path.join(dropRoot,pid?'drop-'+hostKey+'-'+pid+'-':'drop-'));
  const file=path.join(dir,'test.pdf');
  fs.writeFileSync(file,'test');
  if(extra)fs.writeFileSync(path.join(dir,'unexpected'),'keep');
  if(age==='old')fs.utimesSync(file,old,old);
  fs.utimesSync(dir,old,old);
  return file;
}
const survivors=[fixtureDrop(process.pid,'old'),fixtureDrop(exited.pid,'recent'),fixtureDrop(null,'old'),fixtureDrop(exited.pid,'old',true)];
const expiredDrop=fixtureDrop(exited.pid,'old');
ext.activate(ctx);
const vm=require('vm');
class Element{
 constructor(tagName,id){Object.assign(this,{tagName,id,children:[],className:'',value:'',text:'',scrollTop:0,scrollHeight:400,clientHeight:400,classList:{toggle:()=>{},add:name=>{this.className+=' '+name}}})}
 set textContent(s){this.text=s;this.children=[]}
 get textContent(){return this.text+this.children.map(x=>x.textContent).join('')}
 get lastElementChild(){return this.children.at(-1)}
 append(...args){this.children=this.children.filter(child=>!args.includes(child));this.children.push(...args)}
 replaceChildren(...args){this.text='';this.children=args}
 setAttribute(k,v){this[k]=v}
 removeAttribute(k){delete this[k]}
 showModal(){this.open=true}
 close(){this.open=false;this.onclose?.()}
 focus(){} select(){} scrollIntoView(){}
 click(){assert(!this.disabled,'disabled: '+this.id);this.onclick()}
}
const wait=async f=>{for(let n=0;n<200;n++){if(f())return;await new Promise(r=>setTimeout(r,20))}throw Error('Timed out '+f)};
let fields,sendToUI,fake,doc,disposeView;
const get=id=>fields[id];
const findRow=name=>get('results').children.find(row=>row.className.startsWith('row')&&row.textContent.includes(name));
const tab=n=>get('tabs').children[n].children[0];
async function launch(){
 let html;
 const web={postMessage:m=>{if(m.type==='problem'||m.type==='offline')console.error(m);sendToUI({data:m})},onDidReceiveMessage:f=>{listeners.push(f);return {dispose(){listeners.pop()}}},set html(s){html=s}};
 provider.resolveWebviewView({webview:web,visible:true,onDidDispose(fn){disposeView=fn}});
 assert.equal(html.includes('id="mic" hidden'),process.platform!=='win32');
 const ids=[...html.matchAll(/id="(\w+)"/g)].map(m=>m[1]);fields=Object.fromEntries(ids.map(id=>[id,new Element('',id)]));
 const script=html.match(/<script nonce=".+?">([\s\S]*?)<\/script>/)[1];
 const document={createElement:s=>new Element(s),getElementById:get,createTextNode:s=>({textContent:s})};
 doc=document;get('findBar').hidden=true;get('tabMenu').style={};
 document.createTreeWalker=()=>{
   const text={data:get('log').textContent,parentElement:{closest:()=>null}};
   let done=false;return {nextNode(){if(!done){done=true;return text}}};
 };
 document.createRange=()=>({setStart(node){this.startContainer=node},setEnd(){},getBoundingClientRect:()=>({top:50})});
 get('log').getBoundingClientRect=()=>({top:0});
 const context={document,requestAnimationFrame:f=>f(),window:{addEventListener:(k,f)=>sendToUI=f},acquireVsCodeApi:()=>({postMessage:m=>listeners.at(-1)(m)})};
 class Highlight extends Set{constructor(...ranges){super(ranges)}}
 Object.assign(context,{crypto:require('node:crypto'),CSS:{highlights:new Map()},Highlight,NodeFilter:{SHOW_TEXT:4}});
 context.FileReader=class{readAsDataURL(file){this.result=file.url;this.onload()}};
 vm.runInNewContext(script,context);await wait(()=>findRow('')||get('tabs').children.length>0)
 assert.equal(context.displayFolder('g:\\Example'),'G:\\Example');
 assert.equal(context.displayFolder('c:/Users/Example'),'C:/Users/Example');
 for(const path of ['\\\\server\\share','/home/example','D:\\MixedCase',''])assert.equal(context.displayFolder(path),path);
}
function type(s){get('draft').value=s;get('draft').oninput()}
function stubTurn(){
 const id=storage.tabs[0];
 for(const text of ['**sample',' reply**'])sendToUI({data:{type:'delta',id,item:'xyz',text}});
 assert(get('log').textContent.includes('sample reply'));assert(!get('log').textContent.includes('**sample'));
}
(async()=>{
 try{
  await launch();
  await wait(()=>!fs.existsSync(path.dirname(expiredDrop)));
  for(const file of survivors){
    assert.equal(fs.readFileSync(file,'utf8'),'test');
    const dir=path.dirname(file);
    assert.equal(path.dirname(dir),dropRoot);
    fs.renameSync(dir,path.join(root,path.basename(dir)));
  }
  console.log('Startup removed an expired orphan and preserved live, recent, legacy and unexpected drops');
  {
    const id='abcde123-4567-4000-8000-123456789abc';
    const dir=path.join(root,'sessions','2026','12','18');
    fs.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,'rollout-example-'+id+'.jsonl');
    const line=n=>JSON.stringify({type:'event_msg',payload:{type:'token_count',info:{last_token_usage:{total_tokens:n},model_context_window:100}}});
    fs.writeFileSync(file,['x'.repeat(1100000),line(12),line(34),'{"broken":'].join('\n'));
    assert.equal((await ext.savedUsage({id,path:file},root)).used,34);
    assert.equal(await ext.savedUsage({id,path:file},dir),undefined);
    assert.equal(await ext.savedUsage({id:id.toUpperCase(),path:file},root),undefined);
  }
  assert.equal(vs.commands.last,undefined,'ordinary launches must not force the sidebar open');
  const listTitles=()=>get('results').children.filter(n=>n.className.startsWith('row')).map(x=>x.children[0].children[0].textContent);
  const setSort=value=>{get('sort').value=value;get('sort').onchange()};
  const buckets=()=>get('results').children.filter(n=>n.className==='bucket');
  assert.equal(get('sort').value,'groups');
  assert.deepEqual(listTitles(),['Feeder','Example','Build fixtures','Example']);
  assert(findRow('Feeder').children[0].title.startsWith('CONFIG: Feeder'));
  buckets()[0].click();assert(!findRow('Feeder'));
  disposeView();await launch();
  assert.equal(get('sort').value,'groups');assert(!findRow('Feeder'));
  get('search').value='config:';get('search').oninput();assert.deepEqual(listTitles(),['Feeder']);
  get('search').value='';get('search').oninput();assert(!findRow('Feeder'));
  buckets()[0].click();setSort('title');assert.equal(buckets().length,0);
  disposeView();await launch();assert.equal(get('sort').value,'title');
  const rows=listTitles();
  assert.deepEqual(rows,['Build fixtures','CONFIG: Feeder','GIT: Example','REVIEW: Example']);
  setSort('recent');assert.deepEqual(listTitles(),sample.slice(0,4).map(x=>x.name));
  assert.equal(buckets().length,0);
  assert.equal(storage.sort,'recent');
  const drag=()=>{
    get('tabs').children[0].ondragstart({dataTransfer:{setData(){}}});
    get('tabs').children[1].ondrop({preventDefault(){}});
  };
  setSort('title');assert.deepEqual(listTitles(),rows);
  console.log('Filtered sample chats',rows);assert.equal(rows.length,4);assert(!rows.some(x=>/Guardian|Subtask/.test(x)));
  findRow('CONFIG:').children[1].click();
  assert.equal(storage.pins.length,1);
  setSort('groups');assert.equal(listTitles()[0],'CONFIG: Feeder');
  assert(!buckets().some(b=>b.textContent.includes('CONFIG')));
  setSort('title');
  console.log('Grouped titles, persistent collapse, temporary search expansion, flat views and pins passed');
  assert.deepEqual(listTitles(),[rows[1],rows[0],...rows.slice(2)]);
  const archiveButton=()=>findRow('Build fixtures')?.children.at(-1);
  const scope=value=>{get('scope').value=value;get('scope').onchange()};
  archiveButton().click();await wait(()=>archiveButton()?.disabled===false);
  assert.equal(archivedIds.size,0);
  answer='Archive';sample[3].status={type:'active'};
  archiveButton().click();await wait(()=>get('error').textContent.includes('active'));
  assert.equal(archivedIds.size,0);delete sample[3].status;
  findRow('Build fixtures').children[1].click();
  findRow('Build fixtures').children[0].click();
  await wait(()=>get('log').textContent.includes('Feeder.st'));
  type('Unsent');get('picker').click();
  archiveButton().click();await wait(()=>!findRow('Build fixtures'));
  assert(archivedIds.has('3'));assert(!storage.tabs.includes('3'));assert(!storage.pins.includes('3'));assert(storage.pins.includes('0'));
  scope('archived');await wait(()=>archiveButton()?.textContent==='Restore');
  assert.deepEqual(listTitles(),['Build fixtures']);
  answer='Restore';archiveButton().click();await wait(()=>get('results').textContent.includes('No archived chats'));
  scope('all');await wait(()=>archiveButton()?.textContent==='Archive');
  assert.equal(archivedIds.size,0);answer=undefined;
  console.log('Archive cancellation, active chat protection, tab and pin cleanup and restore passed');
  setSort('recent');
  get('search').value='feeder';get('search').oninput();assert(!findRow('GIT:'));
  get('search').value='';get('search').oninput();
  findRow('CONFIG:').children[0].click();
  await wait(()=>get('log').textContent.includes('External encoder scale'));
  type('Draft 1');get('picker').click();
  get('search').value='git';get('search').oninput();get('results').scrollTop=42;
  const gitRow=findRow('GIT:'),entry=gitRow.children[0];
  let prevented=0;
  const middle={button:1,preventDefault(){prevented++}};
  entry.onauxclick({...middle,button:2});assert.equal(storage.tabs.length,1);
  entry.onmousedown(middle);entry.onauxclick(middle);entry.onauxclick(middle);
  assert.equal(prevented,3);assert.equal(storage.active,'0');
  assert.deepEqual([...storage.tabs],['0','1']);assert.equal(get('tabs').children.length,2);
  assert(!get('library').hidden&&get('conversation').hidden&&gitRow.className.includes('open'));
  assert.equal(get('search').value,'git');assert.equal(get('results').scrollTop,42);
  drag();assert.deepEqual([...storage.tabs],['1','0']);assert.equal(storage.active,'0');drag();
  get('tabs').children[1].onauxclick(middle);
  assert.deepEqual([...storage.tabs],['0']);assert(!get('library').hidden);
  get('tabs').children[0].oncontextmenu({preventDefault(){}});
  assert.deepEqual(get('tabMenu').children.map(b=>b.textContent),['Rename…','Unpin','Archive…','Close','Close others','Close tabs to right','Reopen closed tab','Fork chat']);
  vs.window.showInputBox=async()=>'Renamed test';
  get('tabMenu').children[0].click();await wait(()=>tab(0).textContent.includes('Renamed test'));
  vs.window.showInputBox=async()=>'CONFIG: Feeder';
  await listeners.at(-1)({type:'rename',id:'0'});
  console.log('Tab reordering, middle-click close and rename passed');
  console.log('Middle-click background tabs, duplicate prevention and list position passed');
  get('search').value='';get('search').oninput();findRow('GIT:').children[0].click();
  await wait(()=>get('log').textContent.includes('Feeder.st'));
  type('Draft 2');tab(0).click();assert.equal(get('draft').value,'Draft 1');
  assert(get('log').textContent.includes('External encoder scale'));
  tab(1).click();assert.equal(get('draft').value,'Draft 2');assert.equal(storage.tabs.length,2);
  console.log('Sample history, switching, filter, separate drafts and pin passed');
  const workspace=vs.workspace.workspaceFolders[0].uri;
  workspace.fsPath=winpath;
  get('refresh').click();await wait(()=>!get('locked').hidden&&get('composer').hidden);
  assert(get('weekly').hidden&&get('draft').disabled&&get('notice').hidden);
  assert(get('lockDetail').textContent.includes(root));assert.equal(get('lockAction').textContent,'Open folder');
  get('lockAction').click();await wait(()=>vs.commands.last);
  assert.deepEqual(vs.commands.last,['vscode.openFolder',vs.Uri.file(root),true]);
  const dir=ctx.globalStorageUri.fsPath;
  const request=path.join(dir,fs.readdirSync(dir)[0]);
  const payload=JSON.parse(fs.readFileSync(request,'utf8'));
  assert.equal(payload.id,'1');assert(!JSON.stringify(payload).includes('Draft 2'));
  vs.commands.last=null;
  vs.window.focusChanged({focused:true});
  await new Promise(resolve=>setTimeout(resolve,30));
  assert(fs.existsSync(request));assert.equal(vs.commands.last,null);
  get('picker').click();assert(!get('weekly').hidden);get('picker').click();
  workspace.fsPath=root;get('refresh').click();await wait(()=>get('locked').hidden&&!get('composer').hidden);
  assert.equal(get('draft').value,'Draft 2');assert(!get('weekly').hidden);
  sendToUI({data:{type:'history',id:'1',messages:[],active:true}});
  assert.equal(get('lockAction').textContent,'Retry');assert(get('composer').hidden);
  assert(get('continueHere').hidden&&get('addWorkspace').hidden);
  get('lockAction').click();await wait(()=>!get('composer').hidden);
  assert.equal(get('draft').value,'Draft 2');
  console.log('Workspace notice, new-window action, active-turn retry and draft recovery passed');
  get('send').click();await wait(()=>get('notice').textContent.includes('Replies require a ChatGPT'));
  assert.equal(sent,0);console.log('Absent account, no API send passed');
  workspace.fsPath=winpath;get('refresh').click();await wait(()=>!get('locked').hidden);
  assert.equal(get('lockDetail').textContent,root);
  assert(!get('continueHere').hidden&&!get('addWorkspace').hidden);
  vs.workspace.isTrusted=false;get('continueHere').click();
  await wait(()=>get('notice').textContent.includes('trusted local folder'));assert(!get('locked').hidden);
  vs.workspace.isTrusted=true;
  get('continueHere').click();await wait(()=>!get('draft').disabled);
  assert.equal(get('draft').value,'Draft 2');assert.equal(workspace.fsPath,winpath);
  assert.equal(vs.commands.last,null);assert.equal(vs.workspace.workspaceFolders.length,1);
  const folderMenu=vs.window.showQuickPick;
  let choices;
  vs.window.showQuickPick=async items=>{
    choices=items;
    return items.find(x=>x.label==='Add to workspace');
  };
  vs.TabInputCustom=class{};
  vs.window.tabGroups={all:[{tabs:[{label:'Controls.md',input:new vs.TabInputCustom()},{label:'Software.md',input:new vs.TabInputCustom()}]}]};
  get('folder').click();
  await wait(()=>get('notice').textContent.includes('Controls.md'));
  assert.equal(choices[0].detail,undefined);
  assert(get('notice').textContent.includes('Software.md'));
  assert.equal(vs.workspace.workspaceFolders.length,1);
  assert.equal(get('draft').value,'Draft 2');
  get('notice').children.find(n=>n.textContent==='Continue to VS Code').click();
  await wait(()=>vs.workspace.workspaceFolders.length===2&&!get('folder').disabled);
  vs.window.tabGroups.all=[];
  console.log('Single-line folder action, custom editor warning and explicit continuation passed');
  assert.equal(choices[0].description,root);
  assert.equal(vs.workspace.workspaceFolders[1].uri.fsPath,root);
  assert.equal(storage.active,'1');assert.equal(get('draft').value,'Draft 2');
  assert.equal(vs.commands.last,null);assert(!fake.changed);
  get('folder').click();await wait(()=>!get('folder').disabled);
  assert(!choices.some(x=>x.label==='Add to workspace'));
  vs.window.showQuickPick=folderMenu;
  vs.workspace.workspaceFolders.pop();vs.workspace.changedFolders();
  await wait(()=>vs.workspace.workspaceFolders.length===1);
  console.log('Continue here followed by folder menu addition and duplicate prevention passed');
  tab(0).click();await wait(()=>!get('locked').hidden);
  vs.workspace.rejectAdd=true;
  get('addWorkspace').click();await wait(()=>get('notice').textContent.includes('could not add'));
  assert(!get('locked').hidden);
  vs.workspace.rejectAdd=false;
  const update=vs.workspace.updateWorkspaceFolders,timer=global.setTimeout;
  let expire;
  try{
    vs.workspace.updateWorkspaceFolders=()=>true;
    global.setTimeout=(fn,ms,...args)=>ms===10000?(expire=fn,undefined):timer(fn,ms,...args);
    await listeners.at(-1)({type:'addWorkspace',id:'0',cwd:root});
    await listeners.at(-1)({type:'addWorkspace',id:'0',cwd:root});
    assert(get('notice').textContent.includes('previous folder'));
    expire();
  }finally{vs.workspace.updateWorkspaceFolders=update;global.setTimeout=timer}
  get('addWorkspace').click();
  await wait(()=>!get('draft').disabled&&vs.workspace.workspaceFolders.length===2);
  assert.equal(vs.workspace.workspaceFolders[1].uri.fsPath,root);
  assert.equal(get('draft').value,'Draft 1');assert.equal(storage.active,'0');
  assert.equal(vs.commands.last,null);
  vs.workspace.workspaceFolders.pop();vs.workspace.changedFolders();
  await wait(()=>!get('locked').hidden);
  workspace.fsPath=root;
  console.log('Continue here isolation, trust, draft retention, workspace addition, rejection and removal passed');
  fake.notify('thread/tokenUsage/updated',{threadId:'1',tokenUsage:{last:{totalTokens:26},modelContextWindow:100}});
  ctx.subscriptions[0].dispose();ctx.subscriptions=[];
  storage={tabs:['0'],pins:['0'],active:'0',sort:'recent',autoReview:['1']};
  ext.activate(ctx);
  await wait(()=>vs.commands.last?.[0]==='savedChatTabs.panel.focus');
  assert(!fs.existsSync(request));
  await launch();await wait(()=>get('log').textContent.includes('Feeder.st'));
  assert(get('weekly').textContent.includes('Context 26%'));
  fake.notify('thread/tokenUsage/updated',{threadId:'1',tokenUsage:{last:{totalTokens:12},modelContextWindow:null}});
  assert(get('weekly').textContent.includes('Context 26%'));
  console.log('Saved context recovery, reload persistence and missing readings passed');
  assert.equal(get('draft').value,'Draft 2');assert.equal(drafts.get('draft.0'),'Draft 1');
  assert.equal(get('approval').textContent,'Approve for me');
  get('ask').click();assert.equal(storage.autoReview.length,0);
  assert.equal(storage.active,'1');assert.deepEqual([...storage.tabs],['0','1']);
  assert.deepEqual([...storage.pins],['0']);assert(!get('conversation').hidden);
  vs.commands.last=null;
  fs.writeFileSync(request,JSON.stringify({...payload,expires:Date.now()-1}));
  vs.window.focusChanged({focused:true});
  await wait(()=>fs.readdirSync(dir).length===0);
  assert.equal(vs.commands.last,null);
  fs.writeFileSync(request,JSON.stringify({...payload,id:'0'}));
  vs.window.focusChanged({focused:true});
  await wait(()=>storage.active==='0'&&get('log').textContent.includes('External encoder scale'));
  assert.deepEqual([...storage.tabs],['0','1']);
  console.log('Folder-specific sidebar focus, selected chat, existing tabs, one-time use and expiry passed');
  {
    const choose=async index=>{
      vs.window.showQuickPick=async(items,opts)=>opts.canPickMany?items:items[index]||items.at(-1);
      await listeners.at(-1)({type:'workspace',id:'0'});
    };
    answer=undefined;await choose(0);assert(!fake.changed);
    answer='Change workspace';
    vs.workspace.workspaceFolders.push({uri:vs.Uri.file(winpath)});
    await choose(2);
    assert.deepEqual(fake.roots,[winpath,root]);
    assert.equal(get('folder').textContent,winpath+' +1');
    await listeners.at(-1)({type:'refresh'});
    assert.equal(get('folder').textContent,winpath+' +1');
    assert.equal(sample[0].cwd,root);
    const previous=fake;
    await choose(3);assert(previous.closed);assert.deepEqual(fake.roots,[root]);
    assert.equal(get('folder').textContent,root);
    vs.workspace.workspaceFolders.pop();
    workspace.fsPath=winpath;
    vs.commands.last=null;
    answer=undefined;await choose(1);
    assert.equal(vs.commands.last,null);assert(!fs.existsSync(request));
    answer='Change workspace';await choose(1);
    assert.equal(vs.commands.last,null);assert(!fs.existsSync(request));
    assert.equal(workspace.fsPath,winpath);
    assert(get('notice').textContent.includes('Workspace changed'));
    assert(get('locked').hidden);assert.equal(get('folder').textContent,root);
    get('picker').click();scope('local');assert(!findRow('CONFIG:'));
    scope('all');assert(findRow('CONFIG:'));get('picker').click();
    console.log('Confirmed external chats excluded from This workspace passed');
    tab(1).click();await wait(()=>!get('locked').hidden);
    tab(0).click();await wait(()=>get('locked').hidden);
    workspace.fsPath=root;
    console.log('Same-window folder confirmation, cancellation and chat isolation passed');
    vs.workspace.isTrusted=false;await choose(0);vs.workspace.isTrusted=true;
    assert(get('notice').textContent.includes('trusted local folder'));
    assert.equal(sent,0);
    fake.changed=null;preferences.clear();answer=undefined;
    console.log('Workspace cancellation, custom roots, stale list, restore and trust checks passed');
  }
  assert.equal(get('sort').value,'recent');
  const openOrder=storage.tabs.slice();setSort('title');
  assert.deepEqual(storage.tabs,openOrder);assert.equal(storage.sort,'title');
  console.log('Alphabetical sorting, pinned grouping, recent order, persistence and tab order passed');
  tab(0).click();await wait(()=>get('log').textContent.includes('External encoder scale'));
  assert.equal(get('remaining').textContent,'86% remaining');assert(get('reset').textContent);
  fake.notify('account/rateLimits/updated',{rateLimits:{primary:{windowDurationMins:300,usedPercent:7}}});
  assert.equal(get('remaining').textContent,'');assert(get('usageLabel').hidden);
  fake.notify('account/rateLimits/updated',{rateLimits:{primary:{windowDurationMins:10080,usedPercent:27}}});
  assert.equal(get('remaining').textContent,'73% remaining');
  get('choice').click();assert(!get('settings').hidden);assert.equal(get('model').children.length,1);
  assert.equal(get('agent').value,'codex');assert.equal(get('official').textContent,'Open in Codex ↗');
  const chooseLevel=s=>{get('effort').value=s;get('effort').onchange()};
  const offered=['Light','Medium','High','Extra high','Ultra'];
  assert.deepEqual(get('effort').children.filter(n=>n.value).map(n=>n.textContent),offered);
  sample[0].model='test';sample[0].reasoningEffort='ultra';
  await listeners.at(-1)({type:'read',id:'0'});
  assert.equal(get('choice').textContent,'Example · Ultra');
  assert.equal(get('effort').value,'ultra');assert.equal(get('model').value,'test');
  sample[0].reasoningEffort=null;
  await listeners.at(-1)({type:'read',id:'0'});
  assert.equal(get('choice').textContent,'Example · Light (default)');
  chooseLevel('medium');assert(get('choice').textContent.includes('Medium'));
  sample[0].reasoningEffort='high';
  await listeners.at(-1)({type:'read',id:'0'});
  assert.equal(get('choice').textContent,'Example · Medium');
  assert.equal(get('model').value,'test');
  get('model').value='test';get('model').onchange();assert.equal(get('effort').value,'low');
  console.log('Saved reasoning, labeled fallback, five supported levels and tab precedence passed');
  chooseLevel('xhigh');assert(get('choice').textContent.includes('Extra high'));
  chooseLevel('high');
  tab(1).click();assert.equal(get('model').value,'test');tab(0).click();assert.equal(get('effort').value,'high');
  await listeners.at(-1)({type:'send',id:'0',text:'Test',model:'hidden'});
  assert(get('notice').textContent.includes('unavailable'));
  const md='### Build verification\n\n| Check | Result |\n|---|---|\n| **Test** | ✅ Passed |\n\n1. *Item*\n\n[File](./test.md) [site](https://example.org) [bad](javascript:alert(1))\n\n```js\na < b\n```\n\n<img src=x>';
  sendToUI({data:{type:'history',id:'0',messages:[{who:'Codex',text:md}]}});
  const walk=n=>[n,...(n.children||[]).flatMap(walk)];
  const showRows=messages=>sendToUI({data:{type:'history',id:'0',messages}});
  {
    const pdf=path.join(root,'Handwheel Wiring #1.pdf');
    fs.writeFileSync(pdf,'fixture');
    const href=pdf.replaceAll('\\','/');
    const cite=':codex-file-citation{path="'+href+'" purpose="output"}';
    const example=':codex-file-citation{path="G:/Example/output/pdf/Example-Guide.pdf" purpose="output"}';
    showRows([{who:'Codex',text:example+'\n\nSee '+cite+' and `'+cite+'`.'}]);
    const links=walk(get('log')).filter(n=>n.className==='file');
    assert.equal(links.length,2);
    assert.equal(links[0].textContent,'Example-Guide.pdf');
    assert.equal(links[1].title,href);
    assert(walk(get('log')).some(n=>n.tagName==='code'&&n.textContent===cite));
    const original=vs.env.openExternal,opened=[];
    vs.env.openExternal=async uri=>{opened.push(uri.fsPath);return true};
    links[1].click();
    await wait(()=>opened.length===1);
    assert.equal(opened[0],fs.realpathSync.native(pdf));
    for(const bad of ['../outside.pdf','https://example.org/test.pdf','//host/share/test.pdf','missing.pdf']){
      await listeners.at(-1)({type:'file',id:'0',href:bad,citation:true});
    }
    assert.equal(opened.length,1);
    vs.env.openExternal=original;
    console.log('File citation labels, code examples, PDF opening and invalid paths passed');
  }
  const savedImages=()=>walk(get('log')).filter(n=>n.tagName==='img');
  const saved=serverModule.messages([{items:[{type:'userMessage',content:[
    {type:'text',text:'See screenshots'},{type:'image',url:screenshot},{type:'image',url:screenshot}
  ]}]}]);
  showRows(saved);
  assert.equal(savedImages().length,2);assert.equal(get('log').textContent,'See screenshots');
  walk(get('log')).find(n=>n.className==='thumb').click();
  assert(get('viewer').open);assert.equal(get('fullImage').src,screenshot);
  get('dismiss').click();assert(!get('viewer').open);assert(!get('fullImage').src);
  showRows(serverModule.messages([{items:[{type:'userMessage',content:[
    {type:'image',url:'https://example.org/private.png'},{type:'localImage',path:'local.png'},
    {type:'image',url:'data:image/svg+xml;base64,AAAA'}
  ]}]}]));
  assert.equal(savedImages().length,0);assert(get('log').textContent.includes('Image unavailable'));
  console.log('Saved screenshots, captions, preview dialog and unavailable images passed');
  showRows(fixtureRows);
  const [,work,final,card]=get('log').children;
  assert.equal(work.tagName,'details');assert(!work.open);
  assert.equal(work.children[0].textContent,'Worked for 1m 33s');
  assert(work.textContent.includes('Checking files'));assert.equal(final.textContent,'Finished');
  assert(work.textContent.includes('Ran 1 command'));
  assert.equal(final.title,new Date(1700000093000).toLocaleString());
  doc.onkeydown({key:'f',ctrlKey:true,preventDefault(){}});
  assert(!get('findBar').hidden);
  get('query').value='.js';get('query').oninput();
  assert.equal(get('matches').textContent,'1 / '+(get('log').textContent.split('.js').length-1));
  get('next').click();assert(get('matches').textContent.startsWith('2 /'));
  get('previous').click();assert(get('matches').textContent.startsWith('1 /'));
  doc.onkeydown({key:'Escape'});assert(get('findBar').hidden);
  console.log('Find navigation, literal query, Escape and hover timestamp passed');
  vs.env.clipboard={writeText:text=>{vs.copied=text}};
  final.children.find(n=>n.className==='copyReply').click();assert.equal(vs.copied,'Finished');
  final.children.at(-1).children[0].click();
  assert.equal(drafts.get('marks.0')[0],fixtureRows[2].key);
  get('meta').children[0].click();assert(get('log').textContent.includes('Finished'));assert(!get('log').textContent.includes('Checking files'));
  get('meta').children[0].click();
  assert(tab(0).title.includes('Finished'));
  const peer=path.join(ctx.globalStorageUri.fsPath,'window-'+'a'.repeat(24)+'.json');
  const publishPeer=time=>fs.writeFileSync(peer,JSON.stringify({ids:['1'],name:'Other project',time}));
  publishPeer(Date.now());await listeners.at(-1)({type:'windows'});
  assert(tab(1).title.includes('Open in Other project'));
  await listeners.at(-1)({type:'switch',id:'1'});
  assert.equal(vs.commands.last[0],'workbench.action.switchWindow');
  publishPeer(Date.now()-30000);await listeners.at(-1)({type:'windows'});
  assert(!tab(1).title.includes('Open in Other project'));fs.unlinkSync(peer);
  get('log').scrollHeight=900;get('log').scrollTop=0;get('log').onscroll();
  assert(!get('jump').hidden);get('jump').click();assert(get('jump').hidden);
  get('log').scrollHeight=400;
  const [head,first,,,fourth,more]=card.children;
  assert(head.textContent.includes('Edited 4 files+5−3'));
  assert.equal(first.children[0].children[0].textContent,'src/main.js');
  first.children.at(-1).click();
  assert.equal(vs.commands.last[0],'vscode.diff');
  assert(vs.workspace.provider.provideTextDocumentContent(vs.commands.last[1]).includes('old'));
  assert(vs.workspace.provider.provideTextDocumentContent(vs.commands.last[2]).includes('again'));
  assert(fourth.hidden);assert(more.textContent.includes('Show 1 more file'));
  more.click();assert(!fourth.hidden);more.click();assert(fourth.hidden);
  first.children[0].click();assert(first.children[1].textContent.includes('+again'));
  head.children[2].click();assert(!fourth.hidden&&!fourth.children[1].hidden);
  head.children[2].click();assert(first.children[1].hidden);
  showRows(serverModule.messages([{items:[{type:'fileChange',changes:[{path:'missing.txt'}]}]}]));
  assert(get('log').textContent.includes('Work details'));assert(get('log').textContent.includes('Edited 1 file—'));
  console.log('Turn timing, collapsed progress, file totals, overflow, missing data and diff previews passed');
  showRows([{who:'Codex',text:md}]);
  const nodes=walk(get('log'));
  nodes.find(n=>n.title==='Copy code').click();assert.equal(vs.copied,'a < b');
  vs.window.showSaveDialog=async()=>vs.Uri.file(path.join(root,'export.md'));
  vs.workspace.fs={writeFile:(uri,data)=>fs.promises.writeFile(uri.fsPath,data)};
  await listeners.at(-1)({type:'export',id:'0'});
  assert(fs.readFileSync(path.join(root,'export.md'),'utf8').includes('## Codex\n\nExternal encoder scale'));
  for(const tag of ['h3','table','th','td','strong','ol','em','pre','button'])assert(nodes.some(n=>n.tagName===tag),tag);
  assert.deepEqual(nodes.filter(n=>n.tagName==='a').map(n=>n.href),['https://example.org']);
  assert(!nodes.some(n=>n.tagName==='img'));
  console.log('Markdown, safe links, weekly usage and per-tab model selection passed');
  const bytes=Uint8Array.of(37,80,68,70,0,255);
  const pdf={name:'drawing.pdf',size:bytes.length,text:async()=>'%PDF\0',arrayBuffer:async()=>bytes.buffer};
  const drop={dataTransfer:{types:['Files'],files:[pdf],getData:()=>''},preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true}};
  doc.ondragenter(drop);assert(drop.prevented&&drop.stopped);
  answer=undefined;
  await get('composer').ondrop(drop);
  assert.equal(get('files').children.length,0);
  answer='Attach';
  await get('composer').ondrop(drop);
  await wait(()=>get('files').children.length===1);
  const chip=get('files').children[0],copy=chip.title.slice('Remove '.length);
  assert.equal(path.basename(copy),pdf.name);
  assert(path.basename(path.dirname(copy)).startsWith('drop-'+hostKey+'-'+process.pid+'-'));
  assert.deepEqual(fs.readFileSync(copy),Buffer.from(bytes));
  chip.click();assert(!fs.existsSync(copy));answer=undefined;
  const csv=Buffer.from('item,count\nsample,3\n');
  const beforeDrop=get('draft').value;
  drop.dataTransfer.files=[{name:'sample.csv',size:csv.length,text:async()=>csv.toString(),arrayBuffer:async()=>Uint8Array.from(csv).buffer}];
  answer='Attach';
  await get('composer').ondrop(drop);
  await wait(()=>get('files').children.length===1);
  assert.equal(get('draft').value,beforeDrop);
  assert.deepEqual(fs.readFileSync(get('files').children[0].title.slice('Remove '.length)),csv);
  get('files').children[0].click();answer=undefined;
  console.log('Document drag capture, cancellation, binary attachment and removal passed');
  get('add').click();get('addFiles').click();await wait(()=>get('files').children.length===2);
  get('addFolders').click();await wait(()=>get('files').children.length===3);
  get('approval').click();get('auto').click();
  assert.deepEqual([...storage.autoReview],['0']);
  tab(1).click();assert.equal(get('files').children.length,0);assert.equal(get('approval').textContent,'Ask for approval');
  tab(0).click();assert.equal(get('files').children.length,3);assert.equal(get('approval').textContent,'Approve for me');
  useMock=true;type('Hello');
  sample[0].cwd=winpath;
  get('send').click();await wait(()=>get('notice').textContent.includes('folder changed'));
  assert.equal(sent,0);assert.equal(get('draft').value,'Hello');
  sample[0].cwd=root;sample[0].modelProvider='other';
  get('send').click();await wait(()=>get('notice').textContent.includes('OpenAI provider'));
  assert.equal(sent,0);assert.equal(get('draft').value,'Hello');
  sample[0].modelProvider='openai';
  sample[0].cwd=process.platform==='win32'?path.toNamespacedPath(root.toUpperCase()):root+path.sep;
  sendToUI({data:{type:'voice',id:'0',listening:true}});assert(get('send').disabled);
  sendToUI({data:{type:'voice',id:'0',text:'world'}});assert.equal(get('draft').value,'Hello world');assert.equal(sent,0);
  const enter=(flags={})=>{
    let prevented=false;
    get('draft').onkeydown({key:'Enter',preventDefault(){prevented=true},...flags});
    return prevented;
  };
  assert(!enter({shiftKey:true}));assert(!enter({isComposing:true}));assert(enter({repeat:true}));
  {
    const field=get('draft'),original=field.value;
    field.setRangeText=(insert,start,end)=>{
      field.value=field.value.slice(0,start)+insert+field.value.slice(end);
      field.selectionStart=field.selectionEnd=start+insert.length;
    };
    const place=(value,pos=value.length)=>{
      type(value);field.selectionStart=field.selectionEnd=pos;
    };
    const space=()=>field.oninput({inputType:'insertText',data:' '});
    const newline=()=>enter({shiftKey:true});
    place('- ');space();assert.equal(field.value,'• ');
    place('• one');assert(newline());assert.equal(field.value,'• one\n• ');
    assert(newline());assert.equal(field.value,'• one\n');
    place('  - first');assert(newline());assert.equal(field.value,'  - first\n  - ');
    place('9. firstsecond',8);assert(newline());assert.equal(field.value,'9. first\n10. second');
    assert.equal(field.selectionStart,13);
    place('~~~\n- ');space();assert.equal(field.value,'~~~\n- ');assert(!newline());
    place('normal - text');assert(!newline());
    place('- hello');field.selectionStart=2;assert(!newline());
    showRows([{who:'You',text:'- first\n* next\n~~~\n- code\n~~~'}]);
    assert(get('log').textContent.includes('• first\n• next\n~~~\n- code'));
    const long={who:'You',key:'long',text:Array.from({length:18},(_,i)=>'Line '+i).join('\n')};
    showRows([long]);
    const fold=()=>walk(get('log')).find(n=>n.className==='foldMessage');
    assert(!fold().hidden);fold().click();assert.equal(fold()['aria-expanded'],'true');
    showRows([long]);assert.equal(fold().textContent,'Show less ⌃');
    fold().click();assert.equal(fold()['aria-expanded'],'false');
    assert(get('log').textContent.includes('Line 17'));
    place(original);
    console.log('Typed bullets, numbered lists, indentation, list exit, selections, fences and history passed');
  }
  assert(!get('send').disabled);assert.equal(sent,0);
  const paste=async(files)=>{
    let prevented=false;
    await get('draft').onpaste({clipboardData:{files},preventDefault(){prevented=true}});
    return prevented;
  };
  const shot={type:'image/png',size:68,url:screenshot};
  assert(!await paste([]));assert(await paste([shot]));
  await get('composer').ondrop({preventDefault(){},dataTransfer:{files:[shot],getData:()=>''}});
  assert.equal(get('previews').children.length,2);
  get('previews').children[0].click();assert.equal(get('previews').children.length,1);
  tab(1).click();assert.equal(get('previews').children.length,0);
  tab(0).click();assert.equal(get('previews').children[0].children[0].src,screenshot);
  fake.rejectStart=true;get('send').click();
  await wait(()=>get('notice').textContent.includes('Mock start rejected'));
  assert.equal(get('previews').children.length,1);
  assert.equal(get('draft').value,'Hello world');assert.equal(get('files').children.length,3);
  fake.rejectStart=false;fake.conflicts=4;assert(enter());
  await wait(()=>get('notice').textContent.includes('Another window'));
  assert.equal(fake.conflicts,0);assert.equal(sent,0);
  assert.equal(get('draft').value,'Hello world');assert.equal(get('files').children.length,3);
  assert.equal(get('previews').children.length,1);
  fake.conflicts=2;fake.holdStart=true;assert(enter());
  await wait(()=>fake.release);assert.equal(get('draft').value,'Hello world');
  assert(get('draft').readOnly);assert(enter({shiftKey:true}));assert.equal(get('draft').value,'Hello world');
  assert(enter());assert.equal(sent,0);
  fake.holdStart=false;fake.release();await wait(()=>sent===1);
  assert(!get('draft').readOnly);
  assert.equal(fake.conflicts,0);
  vs.window.focusChanged({focused:false});
  await new Promise(resolve=>setTimeout(resolve,550));
  assert(!fake.closed);vs.window.focusChanged({focused:true});
  assert(enter());assert.equal(sent,1);
  console.log('Enter, Shift+Enter, composition, held key, rejected send and delayed acknowledgement passed');
  sample[0].cwd=root;
  console.log('Equivalent workspace paths accepted, changed folder and provider blocked');
  assert.equal(get('draft').value,'');
  assert(!drafts.get('draft.0'));
  const activity=()=>get('log').lastElementChild.textContent;
  assert.equal(activity(),'Thinking');assert.equal(get('status').textContent,'');
  stubTurn();assert.equal(activity(),'');
  const event=(method,type,id)=>fake.notify('item/'+method,{threadId:'0',turnId:'abc',item:{type,id}});
  event('completed','agentMessage','xyz');assert.equal(activity(),'Thinking');
  event('started','commandExecution','cmd1');assert(activity().includes('Running a command…'));
  fake.notify('item/commandExecution/outputDelta',{threadId:'0',turnId:'abc',itemId:'cmd1',delta:'synthetic output'});
  assert(get('log').textContent.includes('synthetic output'));
  for(const id of ['cmd1','cmd2','cmd2'])event('completed','commandExecution',id);
  assert(get('log').textContent.includes('synthetic output'));
  assert(get('log').children.at(-2).textContent.includes('Ran 2 commands'));
  assert.equal(activity(),'Thinking');
  fake.notify('thread/tokenUsage/updated',{threadId:'0',tokenUsage:{last:{totalTokens:25},modelContextWindow:100}});
  assert(get('weekly').textContent.includes('Context 25%'));
  const pendingQuestion=fake.notify('item/tool/requestUserInput',{threadId:'0',turnId:'abc',questions:[
    {id:'q',question:'Choose one',options:[{label:'First',description:'Example'}]},
    {id:'more',question:'Additional information'}]});
  get('questions').children[2].click();
  tab(1).click();assert(get('questions').hidden);tab(0).click();
  const field=walk(get('questions')).find(n=>n.tagName==='input');field.value='Example reply';field.oninput();
  get('questions').children.at(-1).children.at(-1).click();
  const answers=await pendingQuestion;
  assert.equal(answers.q.answers[0],'First');assert.equal(answers.more.answers[0],'Example reply');
  assert(get('questions').hidden);
  console.log('Native diff, token usage, multiple-choice and freeform questions across tabs passed');
  tab(1).click();assert(!get('log').textContent.includes('Thinking'));
  assert(!get('weekly').textContent.includes('Context 25%'));
  tab(0).click();assert.equal(activity(),'Thinking');
  assert(get('log').children.at(-2).textContent.includes('Ran 2 commands'));
  console.log('Inline Thinking, streaming, grouped commands and tab isolation passed');
  assert.equal(get('previews').children.length,0);
  assert.equal(get('files').children.length,0);
  const approve=()=>fake.notify('item/commandExecution/requestApproval',{threadId:'0',turnId:'abc',command:'echo sample'});
  const denied=approve();
  assert(!get('review').hidden);assert.equal(get('reviewAction').textContent,'echo sample');
  get('decline').click();assert.equal(await denied,false);assert(get('review').hidden);
  const allowed=approve();
  const fileReview=fake.notify('item/fileChange/requestApproval',{threadId:'0',turnId:'abc',grantRoot:root});
  tab(1).click();assert(get('review').hidden);tab(0).click();assert(!get('review').hidden);
  get('allow').click();assert.equal(await allowed,true);
  assert.equal(get('reviewAction').textContent,root);assert(get('reviewDetails').open);
  vs.workspace.isTrusted=false;get('allow').click();assert.equal(await fileReview,false);vs.workspace.isTrusted=true;
  const expired=approve();
  fake.notify('turn/completed',{threadId:'0',turn:{id:'abc'}});
  assert.equal(await expired,false);assert(get('review').hidden);
  console.log('Inline decisions, queue, tab isolation, trust, cancellation and remembered review mode passed');
  await wait(()=>!get('approval').disabled);get('ask').click();type('Second');assert(enter({ctrlKey:true}));await wait(()=>sent===2);
  console.log('Files, folder, image, approval modes, manual review and simulated dictation passed');
  console.log('Tab restore and simulated reply routing passed');
  fake.notify('turn/completed',{threadId:'0',turn:{id:'abc'}});
  await wait(()=>!get('approval').disabled);
  assert(await paste([shot]));assert.equal(get('draft').value,'');assert(!get('send').disabled);
  assert(enter());await wait(()=>sent===3);
  assert.equal(savedImages().at(-1).src,screenshot);
  assert(!get('log').textContent.includes('[image]'));
  assert.equal(get('previews').children.length,0);
  console.log('Screenshot previews, removal, tab isolation, retry, text paste and image-only send passed');
  {
    const prompt={type:'agentMessage',id:'call_test',text:'Which label?\n\n- Alpha\n- Bravo',
      questions:[{title:'Which label?',options:['Alpha','Bravo']}]};
    const ask=item=>fake.notify('item/completed',{threadId:'0',turnId:'abc',item});
    const choice=()=>walk(get('questions')).find(n=>n.className==='answerChoice');
    const custom=()=>walk(get('questions')).find(n=>n.tagName==='input');
    type('Separate draft');ask(prompt);
    assert(!choice().title);assert.equal(choice()['aria-label'],'Alpha');
    assert.equal(activity(),'Thinking');
    assert(!get('weekly').hidden);
    assert(walk(get('log')).some(n=>n.className==='questionTime'&&n.textContent));
    assert(walk(get('questions')).some(n=>n.className==='questionIcon'));
    assert(!get('questions').hidden);
    assert.equal(get('log').textContent.split('Which label?').length,2);
    assert(!get('log').textContent.includes('Bravo'));
    fake.rejectSteer=true;choice().click();
    await wait(()=>get('notice').textContent.includes('Answer delivery failed'));
    assert(!get('questions').hidden);fake.rejectSteer=false;
    choice().click();await wait(()=>get('questions').hidden);
    const raw=fake.steers.at(-1)[0].text;
    assert.equal(raw,serverModule.encodeReply([{questionItemId:'["request_user_input_async","call_test",0]',question:'Which label?',answer:'Alpha'}]));
    assert.equal(get('draft').value,'Separate draft');
    assert(get('log').textContent.includes('Alpha'));
    const history=serverModule.messages([{items:[prompt,{type:'userMessage',content:[{type:'text',text:raw}]}]}]);
    assert.equal(history[0].text,'Which label?');assert.equal(history[1].replies[0].answer,'Alpha');
    ask(prompt);assert(get('questions').hidden);
    ask({...prompt,id:'call_multi',questions:[...prompt.questions,{title:'Other?',options:null}]});
    choice().click();custom().value='Typed response';custom().oninput();
    tab(1).click();tab(0).click();assert.equal(custom().value,'Typed response');
    get('questions').children.at(-1).children.at(-1).click();
    await wait(()=>get('questions').hidden);
    assert(fake.steers.at(-1)[0].text.includes('Typed response'));
    ask({...prompt,id:'skip'});walk(get('questions')).find(n=>n.className==='skipQuestion').click();
    assert(get('questions').hidden);assert.equal(fake.steers.length,3);
    delete fake.steers;type('');
    console.log('Question cards, immediate steering, failed delivery, custom answers, skip and quoted history passed');
  }
  {
  const rows=()=>get('queue').children;
  const action=i=>rows()[i].children[1].click();
  assert.equal(get('send').className,'stop');assert.equal(get('send').title,'Stop');
  type('Also check this');assert.equal(get('send').textContent,'↑');
  assert.equal(get('send').className,'');
  assert(!enter({shiftKey:true}));assert(enter());assert(enter());
  assert.equal(get('send').className,'stop');assert.equal(fake.interruptedTurn,undefined);
  type('Later');get('send').click();type('Later');enter();
  assert.equal(rows().length,3);assert(!fake.steers);
  rows()[2].children[3].click();rows()[2].children[0].value='Revised';rows()[2].children[1].click();
  rows()[2].children[4].click();assert(rows()[1].textContent.includes('Revised'));
  rows()[1].children[5].click();assert(rows()[2].textContent.includes('Revised'));
  rows()[2].children[2].click();assert.equal(rows().length,2);
  action(0);await wait(()=>rows().length===1);
  assert.equal(fake.steers[0][0].text,'Also check this');
  assert(get('log').textContent.includes('Also check this'));assert.equal(sent,3);
  type('Include image');await paste([shot]);enter();fake.rejectSteer=true;action(1);
  await wait(()=>get('notice').textContent.includes('Turn finished'));
  assert.equal(rows().length,2);
  fake.rejectSteer=false;fake.holdSteer=true;action(1);
  await wait(()=>fake.releaseSteer);type('Next draft');tab(1).click();
  assert(get('queue').hidden);fake.releaseSteer();tab(0).click();await wait(()=>rows().length===1);
  assert.equal(get('draft').value,'Next draft');assert.equal(fake.steers[2][1].url,screenshot);
  fake.releaseSteer=null;fake.rejectSteer=true;enter();action(1);await wait(()=>fake.releaseSteer);
  get('send').click();await wait(()=>fake.interruptedTurn==='abc');
  const complete=()=>fake.notify('turn/completed',{threadId:'0',turn:{id:'abc',status:'completed'}});
  complete();fake.releaseSteer();await wait(()=>!rows()[0].children[1].disabled);
  assert.equal(rows().length,2);assert.equal(sent,3);
  rows()[0].children[2].click();rows()[0].children[0].click();
  assert.equal(get('draft').value,'Next draft');enter();await wait(()=>sent===4);
  type('One');enter();type('Two');enter();type('Unsent');
  complete();await wait(()=>sent===5);assert.equal(fake.lastInput[0].text,'One');
  assert.equal(get('draft').value,'Unsent');assert.equal(rows().length,1);
  complete();await wait(()=>sent===6);assert.equal(fake.lastInput[0].text,'Two');
  assert.equal(rows().length,0);assert.equal(get('draft').value,'Unsent');
  console.log('Queue order, steering, stop, screenshots, tab isolation, retry and completion race passed');
  complete();await wait(()=>!get('choice').disabled);
  type('/plan');enter();assert(!get('plan').hidden);
  type('Sample plan');enter();await wait(()=>sent===7);assert.equal(fake.mode.mode,'plan');
  assert(get('meta').children.find(n=>n.className==='elapsed').textContent.endsWith('s'));
  vs.window.showInformationMessage=async text=>{vs.notification=text};
  tab(1).click();complete();await wait(()=>tab(0).textContent.includes('✓'));
  assert(vs.notification.includes('completed'));
  const idleServer=fake;
  vs.window.focusChanged({focused:false});
  await wait(()=>idleServer.closed);
  vs.window.focusChanged({focused:true});
  get('refresh').click();await wait(()=>fake!==idleServer);
  console.log('Idle writer handoff, active turn protection, conflict recovery and draft retention passed');
  get('preferences').click();get('groupBy').value='category';get('defaultModel').value='test';
  get('defaultModel').onchange();
  assert.deepEqual(get('defaultEffort').children.slice(1).map(n=>n.textContent),offered);
  get('defaultEffort').value='high';get('savePrefs').click();
  get('picker').click();assert.equal(buckets().length,0);
  setSort('groups');assert(buckets().some(b=>b.textContent.includes('GIT · 1')));
  get('tabs').children[1].oncontextmenu({preventDefault(){}});
  get('tabMenu').children[4].click();assert.equal(storage.tabs.length,2);
  get('tabs').children[1].onauxclick(middle);
  doc.onkeydown({key:'T',ctrlKey:true,shiftKey:true,preventDefault(){}});assert.equal(storage.active,'1');
  tab(0).click();get('forkChat').click();await wait(()=>storage.active==='6');
  assert.equal(get('model').value,'test');
  get('newChat').click();await wait(()=>storage.active==='7'&&!get('draft').disabled);
  sendToUI({data:{type:'history',id:'7',messages:[{who:'Codex',text:'Example',questions:[{title:'Choose one',options:['Option 1']}]}]}});
  assert(get('questions').hidden);assert(!get('log').textContent.includes('Option 1'));
  get('tabs').scrollWidth=600;get('tabs').clientWidth=200;get('tabs').scrollLeft=0;
  get('tabs').onwheel({deltaY:80,preventDefault(){}});assert.equal(get('tabs').scrollLeft,80);
  sample[2].name='External change';await listeners.at(-1)({type:'poll'});
  get('picker').click();assert(get('results').textContent.includes('External change'));
  tab(0).onclick({detail:1});await wait(()=>get('log').textContent.includes('External encoder scale'));
  vs.window.showInputBox=async()=>'Double clicked';
  tab(0).onclick({detail:2});await wait(()=>tab(0).textContent.includes('Double clicked'));
  showRows(serverModule.messages([{...turnFixture,id:'turn-a'}]));
  walk(get('log')).find(n=>n.textContent==='Edit & branch'&&n.tagName==='button').click();
  await wait(()=>storage.active==='8');assert.equal(fake.branchPoint,'turn-a');
  assert.equal(get('draft').value,'Test edits');assert.equal(sent,7);
  console.log('Bookmarks, window indicator, notifications, export, code copy, drop, rename and edit branch passed');
  console.log('Plan mode, queued edits, completion marker, settings, protected pins, reopen, fork, create and automatic refresh passed');
  tab(storage.tabs.indexOf('7')).click();type('');
  get('tabs').children[storage.tabs.indexOf('7')].onauxclick(middle);
  const abandoned=fake;
  vs.window.focusChanged({focused:false});await wait(()=>abandoned.closed);
  vs.window.focusChanged({focused:true});
  tab(0).click();await wait(()=>fake!==abandoned&&!get('draft').disabled);
  type('Recovery test');enter();await wait(()=>sent===8);
  type('First');enter();type('Second');await paste([shot]);enter();
  assert.equal(drafts.get('queue.0').length,2);
  assert(!JSON.stringify(drafts.get('queue.0')).includes(screenshot));
  disposeView();
  await launch();await wait(()=>get('log').textContent.includes('External encoder scale'));
  assert.equal(get('send').title,'Stop');assert(!get('send').disabled&&!get('draft').disabled);
  assert.equal(rows().length,2);assert(!rows()[1].children[1].disabled);
  action(1);await wait(()=>rows().length===1);
  assert.equal(fake.steers[0][1].url,screenshot);
  type('Replacement');await paste([shot]);enter();
  type('Third');enter();assert.equal(rows().length,3);
  fake.notify('item/commandExecution/outputDelta',{threadId:'0',itemId:'old',delta:'old output'});
  assert(get('log').textContent.includes('old output'));
  const lost=fake;lost.disconnect(Error('Mock disconnect'));
  assert(get('draft').disabled);assert(!get('log').textContent.includes('old output'));
  await wait(()=>fake!==lost&&!get('draft').disabled);
  assert.equal(sent,8);assert(rows()[0].textContent.includes('Paused'));
  type('After recovery');enter();await wait(()=>sent===9);
  lost.notify('turn/completed',{threadId:'0',turn:{id:'abc',status:'completed'}});
  assert.equal(get('send').title,'Stop');assert(!get('log').textContent.includes('old output'));
  complete();await wait(()=>!get('choice').disabled);
  ctx.subscriptions[0].dispose();ctx.subscriptions=[];ext.activate(ctx);await launch();
  await wait(()=>get('log').textContent.includes('External encoder scale'));
  assert.equal(sent,9);assert.equal(rows().length,3);
  assert(rows()[0].textContent.includes('First'));assert(rows()[2].textContent.includes('Third'));
  assert(rows()[1].textContent.includes('Reattach'));assert(rows()[1].children[1].disabled);
  for(let i=0;i<3;i++)rows()[0].children[2].click();
  assert.equal(rows().length,0);
  assert(!drafts.get('queue.0'));
  console.log('Abandoned chat release, sidebar recreation, offline recovery and paused queue persistence passed');
  // A UI-only adapter fixture. No external account or live conversation.
  const emit=data=>sendToUI({data});
  const demo={id:'demo',name:'Demo',canOpen:true};
  const demoChat={id:'fixture',agent:'demo',title:'Demo chat',local:true,writable:true,cwd:root,model:'basic'};
  emit({type:'models',agent:'demo',models:[
    {id:'basic',name:'Basic',efforts:[]},
    {id:'deep',name:'Deep',default:'brief',efforts:['brief','extended']},
    {id:'fast',name:'Fast',default:'unsupported',efforts:['quick','extended']}
  ]});
  emit({type:'list',agents:[{id:'codex',name:'Codex',canOpen:true},demo],
    items:[{...demoChat,id:'other',agent:'codex',title:'Another chat'},demoChat],selectId:'fixture'});
  emit({type:'history',id:'fixture',messages:[]});
  assert.equal(get('agent').value,'demo');assert.equal(get('official').textContent,'Open in Demo ↗');
  assert(get('reason').hidden&&get('weekly').hidden);
  assert.deepEqual(get('model').children.map(n=>n.value),['basic','deep','fast']);
  assert.equal(get('model').value,'basic');
  get('model').value='deep';get('model').onchange();
  assert(!get('reason').hidden);assert.deepEqual(get('effort').children.map(n=>n.value),['brief','extended']);
  chooseLevel('extended');assert.equal(get('choice').textContent,'Deep · Extended');
  get('model').value='fast';get('model').onchange();
  assert.equal(get('effort').value,'quick');
  assert.deepEqual(get('effort').children.map(n=>n.value),['quick','extended']);
  get('model').value='deep';get('model').onchange();assert.equal(get('effort').value,'brief');
  get('model').value='basic';get('model').onchange();assert(get('reason').hidden);
  assert.equal(get('choice').textContent,'Basic');
  emit({type:'usage',agent:'demo',label:'Daily',remaining:55});
  assert.equal(get('usageLabel').textContent,'Daily');assert.equal(get('remaining').textContent,'55% remaining');
  emit({type:'usage',agent:'codex',label:'Weekly',remaining:80});
  assert.equal(get('remaining').textContent,'55% remaining');
  get('picker').click();setSort('agent');
  assert.equal(storage.sort,'agent');assert.deepEqual(buckets().map(b=>b.textContent),['▾ Codex · 1','▾ Demo · 1']);
  get('picker').click();
  const beforeSwitch=sample.length;
  get('agent').value='codex';get('agent').onchange();
  await wait(()=>sample.length===beforeSwitch+1&&get('agent').value==='codex');
  assert.equal(get('model').value,'test');
  assert.equal(get('effort').value,'high');
  assert.deepEqual(get('model').children.map(n=>n.value),['test']);
  console.log('Agent-specific models, reasoning, usage, open label and grouping passed');
  }
  ctx.subscriptions[0].dispose();ctx.subscriptions=[];
  const codex=require('./extension/agents/codex/adapter');
  const {Registry}=require('./extension/agents/registry');
  assert.throws(()=>new Registry([codex,codex]),/duplicate/);
  assert.throws(()=>new Registry([codex]).get('codex').key('demo:0'),/Invalid/);
  let second,unavailable=true,access='unsupported';
  const shared={id:'0',title:'Parallel fixture',cwd:root,local:true,writable:true,model:'basic',updated:1};
  class DemoClient{
    constructor(vscode,cwd,emit,disconnect){Object.assign(this,{emit,disconnect});second=this}
    async init(){}
    dispose(){}
    async close(){}
    async chats(){if(unavailable)throw Error('Demo unavailable');return [shared]}
    async models(){return [{id:'basic',name:'Basic',efforts:[],isDefault:true}]}
    async read(id){assert.equal(id,'0');return shared}
    async history(id){assert.equal(id,'0');return {messages:[{who:'Demo',text:'Demo history'}]}}
    async authorize(){}
    async resume({threadId}){
      assert.equal(threadId,'0');
      return {id:threadId,writable:true,cwd:root,access,roots:[root]};
    }
    async start(id,cwd,settings,input){
      assert.equal(id,'0');assert.equal(settings.reviewer,undefined);
      this.received=input.text;
      return {turnId:'abc'};
    }
  }
  storage={tabs:['0','demo:0'],active:'0',pins:['0','demo:0'],manualReview:['demo:0']};
  drafts.set('draft.0','Codex only');drafts.set('draft.demo:0','Demo only');
  sample[0].cwd=root;fake.changed=null;
  ext.activate(ctx,[codex,{agent:{id:'demo',name:'Demo',capabilities:{}},Client:DemoClient}]);
  await launch();
  await wait(()=>get('log').textContent.includes('External encoder scale'));
  assert.equal(get('tabs').children.length,1);
  get('sort').value='recent';get('sort').onchange();
  assert.deepEqual([...storage.tabs],['0','demo:0']);
  assert.deepEqual([...storage.pins],['0','demo:0']);
  assert.deepEqual([...storage.manualReview],['demo:0']);
  unavailable=false;
  await listeners.at(-1)({type:'refresh'});
  assert.equal(get('tabs').children.length,2);
  assert.equal(get('draft').value,'Codex only');
  tab(1).click();
  await wait(()=>get('log').textContent.includes('Demo history'));
  assert.equal(get('pin').textContent,'★ Pinned');
  get('tabs').children[1].oncontextmenu({preventDefault(){}});
  assert(!/Rename|Archive|Fork/.test(get('tabMenu').textContent));
  assert(get('meta').children.at(-1).hidden);
  console.log('Unavailable agent layout recovery, capability menus and independent chat state passed');
  assert.equal(get('draft').value,'Demo only');
  assert(get('approval').hidden&&get('add').hidden&&get('official').hidden&&get('weekly').hidden);
  get('preferences').click();
  get('defaultAgent').value='demo';get('defaultAgent').onchange();
  get('defaultModel').value='basic';get('savePrefs').click();
  assert.equal(drafts.get('preferences').byAgent.demo.model,'basic');
  assert.notEqual(drafts.get('preferences').byAgent.codex.model,'basic');
  get('send').click();await wait(()=>get('notice').textContent.includes('Unsupported sandbox'));
  assert.equal(second.received,undefined);
  assert.equal(get('draft').value,'Demo only');
  access='read';
  get('send').click();await wait(()=>second.received==='Demo only');
  type('queued');get('send').click();
  assert.equal(drafts.get('queue.demo:0')[0].text,'queued');assert(!drafts.get('queue.0'));
  tab(0).click();await wait(()=>!get('draft').disabled);
  assert.equal(get('draft').value,'Codex only');
  assert(!get('approval').hidden);
  const before=sent;
  get('send').click();await wait(()=>get('send').title==='Stop');
  assert.equal(sent,before+1);
  second.emit('delta',{threadId:'0',turnId:'abc',item:'same',text:'Demo stream'});
  assert(!get('log').textContent.includes('Demo stream'));
  second.disconnect(Error('Mock demo disconnect'));
  second.emit('completed',{threadId:'0',turnId:'abc',status:'completed'});
  fake.notify('item/agentMessage/delta',{threadId:'0',turnId:'abc',itemId:'same',delta:'Codex stream'});
  assert(get('log').textContent.includes('Codex stream'));
  assert.equal(get('send').title,'Stop');
  fake.notify('turn/completed',{threadId:'0',turn:{id:'abc',status:'completed'}});
  await wait(()=>!get('choice').disabled);
  assert.equal(sent,before+1);
  fake.notify('item/completed',{threadId:'0',item:{type:'agentMessage',id:'late',questions:[{title:'Still there?',options:['Yes']}]}});
  assert(get('questions').hidden);
  type('Start test');get('send').click();await wait(()=>get('send').title==='Stop');
  fake.notify('item/completed',{threadId:'0',turnId:'abc',item:{type:'agentMessage',id:'late',questions:[{title:'Still there?',options:['Yes']}]}});
  fake.notify('turn/completed',{threadId:'0',turn:{id:'abc',status:'completed'}});
  await wait(()=>!get('choice').disabled&&!get('questions').hidden);
  type('Keep this draft');
  get('questions').children[2].click();
  await wait(()=>get('questions').hidden&&sent===before+3);
  assert(fake.lastInput[0].text.includes('send_user_message_question_reply'));
  assert.equal(get('draft').value,'Keep this draft');
  console.log('Late question answer sent as a follow-up with draft preserved');
  console.log('Two agents with identical chat and turn IDs, isolated defaults, drafts, queue, streaming and disconnect passed');
 }finally{ctx.subscriptions[0].dispose()}
})().catch(e=>{console.error(e);process.exitCode=1})
