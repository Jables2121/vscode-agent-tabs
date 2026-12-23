'use strict';
const api=acquireVsCodeApi();
const el=id=>document.getElementById(id);
function displayFolder(path=''){
  return (path||'').replace(/^[a-z](?=:(?:[\\/]|$))/,letter=>letter.toUpperCase());
}
const tell=(type,data={})=>api.postMessage({type,...data});
const state=new Map();
let chats=new Map(),tabs=[],pins=[],active=null,picker=true,ready=false;
const log=el('log'),draft=el('draft');
let agents=[];
const catalogs=new Map(),usageByAgent=new Map();
const ownerOf=t=>agents.find(a=>a.id===t?.agent);
const catalog=t=>catalogs.get(t?.agent)||[];
const agentName=t=>ownerOf(t)?.name||t?.agent||'Other';
const supports=(id,feature)=>!!ownerOf(chats.get(id))?.capabilities?.[feature];
const defaultAgent=()=>agents.find(a=>a.id===prefs.agent)?.id||agents[0]?.id;
const agentPrefs=id=>prefs.byAgent?.[id]||(id==='codex'?prefs:{});
const choice=el('choice'),settings=el('settings'),model=el('model'),effort=el('effort');
const menus=[['choice','settings'],['approval','approvals'],['add','adding']];
function menu(open){
  for(const [trigger,popup] of menus){
    el(popup).hidden=trigger!==open;el(trigger).setAttribute('aria-expanded',String(trigger===open));
  }
}
function toggleSettings(show){menu(show?'choice':null)}
for(const [trigger,popup] of menus)el(trigger).onclick=()=>menu(el(popup).hidden?trigger:null);
const autoReview=new Set();
const manualReview=new Set(),closed=[],collapsed=new Set();
let prefs={};
let owners=new Map(),lastClick;
const marksButton=button('⚐','Show bookmarked messages in this chat',()=>{
  const st=item(active);
  storeScroll();
  if(!st.markedOnly)st.beforeMarks=st.scroll;
  st.markedOnly=!st.markedOnly;
  st.scroll=st.markedOnly?0:st.beforeMarks;
  controls();transcript();
});
const exportButton=button('⇩','Export conversation as Markdown',()=>tell('export',{id:active}));
el('meta').append(marksButton,exportButton);
el('switchOwner').onclick=()=>tell('switch',{id:active});
function owner(){
  const name=owners.get(active);
  el('owner').hidden=!name;
  el('ownerName').textContent=name?'Open in '+name:'';
}
function messageTools(box,m,st){
  if(!m.key)return;
  const id=active;
  const marked=st.marks.has(m.key);
  const tools=node('div','messageTools');
  const toggle=button('',marked?'Remove bookmark':'Bookmark message',()=>{
    if(marked)st.marks.delete(m.key);else st.marks.add(m.key);
    tell('marks',{id,keys:[...st.marks]});
    storeScroll();controls();transcript();
  },marked?'flag marked':'flag');
  tools.append(toggle);
  if(supports(id,'fork')&&m.before&&m.text&&chats.get(id)?.local&&!st.busy&&!st.external){
    tools.append(button('Edit & branch','Create a new chat before this turn and edit its text. Reattach images separately.',()=>{
      tell('branch',{id,before:m.before,text:m.text});
    }));
  }
  box.append(tools);
}
const composer=el('composer');
// Claim external file drags before VS Code switches to its editor drop overlay.
function fileDrag(e){
  return !draft.disabled&&Array.from(e.dataTransfer?.types||[]).some(t=>
    /^(files|text\/uri-list|resourceurls|codefiles)$/i.test(t));
}
document.ondragenter=e=>{
  if(fileDrag(e)){e.preventDefault();e.stopPropagation()}
};
document.ondragover=e=>{
  if(fileDrag(e)){e.preventDefault();e.stopPropagation()}
};
composer.ondragenter=e=>{
  if(fileDrag(e))composer.classList.toggle('dropTarget',true);
};
composer.ondragleave=e=>{
  if(!composer.contains(e.relatedTarget))composer.classList.toggle('dropTarget',false);
};
composer.ondragover=e=>{
  if(!draft.disabled){e.preventDefault();e.dataTransfer.dropEffect='copy'}
};
composer.ondrop=async e=>{
  composer.classList.toggle('dropTarget',false);
  e.stopPropagation?.();
  e.preventDefault();
  const id=active,st=item(id),dt=e.dataTransfer;
  if(draft.disabled||st.waiting||st.pasting||st.steering||!supports(id,'attachments'))return;
  const uris=dt.getData('text/uri-list').split(/\r?\n/).filter(x=>/^file:/i.test(x));
  if(!uris.length){
    for(const type of ['resourceurls','codefiles']){
      try{
        const values=JSON.parse(dt.getData(type));
        for(const value of values){
          if(typeof value!=='string')continue;
          if(/^file:/i.test(value))uris.push(value);
          else if(/^[a-z]:[\\/]/i.test(value))uris.push('file:///'+value.replaceAll('\\','/').split('/').map(encodeURIComponent).join('/'));
        }
      }catch{}
      if(uris.length)break;
    }
  }
  if(uris.length){tell('drop',{id,uris});return}
  const files=Array.from(dt.files||[]);
  if(files.length&&files.every(f=>/^image\/(png|jpeg|webp)$/i.test(f.type)))
    return draft.onpaste({clipboardData:{files},preventDefault(){}});
  // Chromium strips native paths from some Explorer drops.
  if(files.length&&files.length<=20&&files.every(f=>f.size>0)&&files.reduce((n,f)=>n+f.size,0)<=20*1024*1024){
    st.pasting=true;controls();
    try{
      const copies=await Promise.all(files.map(async f=>({name:f.name,data:await f.arrayBuffer()})));
      st.note='';
      tell('dropCopies',{id,copies});
    }catch{st.note='Could not read the dropped document. Use + to select it.'}
    finally{st.pasting=false;if(active===id)controls()}
    return;
  }
  st.note='Use + for folders, empty files or drops over 20 files or 20 MB.';
  if(active===id)controls();
};
const elapsed=node('span','elapsed');
el('meta').append(elapsed);
function updateTime(){
  const st=state.get(active);
  elapsed.hidden=picker||!st?.busy;
  if(elapsed.hidden)return;
  st.started??=Date.now();
  const seconds=Math.floor((Date.now()-st.started)/1000);
  elapsed.textContent=(seconds>=60?Math.floor(seconds/60)+'m ':'')+seconds%60+'s';
}
if(typeof setInterval==='function')setInterval(updateTime,1000);
const contextLabel=node('span','');contextLabel.id='context';el('weekly').append(contextLabel);
el('newChat').onclick=()=>tell('new',{agent:defaultAgent()});
el('forkChat').onclick=()=>{menu();tell('fork',{id:active})};
el('tabs').onwheel=e=>{
  const bar=el('tabs');
  if(e.deltaY&&bar.scrollWidth>bar.clientWidth){e.preventDefault();bar.scrollLeft+=e.deltaY}
};
if(typeof setInterval==='function')setInterval(()=>{
  if(ready&&prefs.refresh!==false&&!document.hidden)tell('poll');
},60000);
function renderUsage(){
  const id=picker?defaultAgent():chats.get(active)?.agent;
  const usage=usageByAgent.get(id),st=picker?null:state.get(active);
  const valid=Number.isFinite(usage?.remaining);
  el('usageLabel').hidden=!valid;
  el('usageLabel').textContent=valid?usage.label||'Usage':'';
  el('remaining').textContent=valid?usage.remaining+'% remaining':'';
  const date=new Date(usage?.reset*1000);
  el('reset').textContent=valid&&usage.reset&&Number.isFinite(date.valueOf())?'Resets '+date.toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
  contextLabel.textContent=st?.context||'';
  contextLabel.title=st?.tokens||'';
  contextLabel.hidden=!st?.context;
  el('weekly').hidden=(!picker&&el('composer').hidden)||(!valid&&!st?.context);
}
function defaultLevels(saved){
  const m=catalogs.get(el('defaultAgent').value)?.find(x=>x.id===el('defaultModel').value);
  fill(el('defaultEffort'),[['','Model default'],...(m?.efforts||[]).map(e=>[e,labels(e)])],m?.efforts.includes(saved)?saved:'');
}
el('defaultModel').onchange=()=>defaultLevels();
let pendingDefaults,editingAgent;
function loadDefaults(){
  editingAgent=el('defaultAgent').value;
  const saved=pendingDefaults[editingAgent]||agentPrefs(editingAgent);
  const models=catalogs.get(editingAgent)||[];
  fill(el('defaultModel'),[['','Follow each chat'],...models.map(m=>[m.id,m.name])],saved.model||'');
  defaultLevels(saved.effort);
  el('defaultReview').value=saved.reviewer||'user';
  el('defaultReviewLabel').hidden=!agents.find(a=>a.id===editingAgent)?.capabilities?.approvals;
}
function captureDefaults(){
  pendingDefaults[editingAgent]={model:el('defaultModel').value,effort:el('defaultEffort').value,reviewer:el('defaultReview').value};
}
el('defaultAgent').onchange=()=>{captureDefaults();loadDefaults()};
el('preferences').onclick=()=>{
  pendingDefaults={...prefs.byAgent};
  fill(el('defaultAgent'),agents.map(a=>[a.id,a.name]),defaultAgent());
  loadDefaults();el('groupBy').value=prefs.group||'category';
  el('notify').checked=prefs.notify!==false;
  el('autoRefresh').checked=prefs.refresh!==false;el('protectPins').checked=prefs.protect!==false;
  el('prefs').showModal();
};
el('cancelPrefs').onclick=()=>el('prefs').close();
el('savePrefs').onclick=()=>{
  captureDefaults();
  const {model,effort,reviewer}=pendingDefaults.codex||prefs;
  prefs={group:el('groupBy').value,model,effort,reviewer,byAgent:pendingDefaults,agent:editingAgent,
    refresh:el('autoRefresh').checked,protect:el('protectPins').checked,notify:el('notify').checked};
  tell('preferences',{prefs});el('prefs').close();
  for(const [id,st] of state)if(!st.busy)defaults(id,st);
  paint();
};
function defaults(id,st){
  const t=chats.get(id),prefs=agentPrefs(t?.agent);
  if(!st.customModel){
    const m=catalog(t).find(x=>x.id===prefs.model);
    st.model=m?.id;
    st.effort=m?.efforts.includes(prefs.effort)?prefs.effort:undefined;
  }
  st.reviewer=manualReview.has(id)?'user':autoReview.has(id)?'auto_review':prefs.reviewer||'user';
}
for(const [id,reviewer] of [['ask','user'],['auto','auto_review']]){
  el(id).onclick=()=>{
    if(reviewer==='auto_review')autoReview.add(active);else autoReview.delete(active);
    if(reviewer==='user')manualReview.add(active);else manualReview.delete(active);
    item(active).reviewer=reviewer;menu();controls();save();
  };
}
for(const id of ['addFiles','addFolders']){
  el(id).onclick=()=>{menu();tell('attach',{id:active,folder:id==='addFolders'})};
}
el('mic').onclick=()=>{menu();tell(item(active).listening?'cancelVoice':'voice',{id:active})};
function previews(st){
  const area=el('previews');
  area.replaceChildren();
  for(const shot of st.images){
    const remove=button('','Remove screenshot',()=>{
      st.images=st.images.filter(x=>x!==shot);previews(st);controls();draft.focus();
    },'shot');
    const image=node('img','');image.alt='Pasted screenshot';image.src=shot.url;
    remove.append(image,node('span','','×'));area.append(remove);
  }
}
draft.onpaste=async e=>{
  const files=Array.from(e.clipboardData?.files||[]).filter(f=>/^image\/(png|jpeg|webp)$/i.test(f.type));
  if(!files.length)return;
  e.preventDefault();
  const id=active,st=item(id);
  if(draft.disabled||st.waiting||st.steering||st.pasting)return;
  if(!supports(id,'images')){st.note='This agent cannot accept images.';controls();return}
  if([...st.images,...files].reduce((sum,f)=>sum+f.size,0)>20*1024*1024){
    st.note='Pasted images exceed 20 MB. Remove an image or paste a smaller screenshot.';controls();return;
  }
  st.pasting=true;controls();
  try{
    const shots=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve({url:reader.result,size:file.size});
      reader.onerror=reader.onabort=()=>reject(Error('Could not read the screenshot. Try pasting again.'));
      reader.readAsDataURL(file);
    })));
    st.images.push(...shots);st.note='';
  }catch(e){st.note=e.message}
  finally{
    st.pasting=false;
    if(id===active&&!picker){previews(st);controls()}
  }
};
function chips(st){
  const list=el('files');list.replaceChildren();
  for(const f of st.files){
    const chip=button(f.name+'  ×','Remove '+f.path,()=>{
      st.files=st.files.filter(x=>x.path!==f.path);tell('remove',{id:active,path:f.path});controls();
    });
    chip.disabled=!!(st.waiting||st.steering);list.append(chip);
  }
}
function labels(s){return s==='low'?'Light':s==='xhigh'?'Extra high':s.charAt(0).toUpperCase()+s.slice(1)}
function fill(select,values,value){
  select.replaceChildren();
  for(const [id,label] of values){
    const option=node('option','',label);option.value=id;select.append(option);
  }
  select.value=value;
}
function defaultEffort(m){
  return m?.efforts.includes(m.default)?m.default:m?.efforts[0];
}
el('agent').onchange=()=>{
  const target=el('agent').value;
  const current=chats.get(active)?.agent;
  el('agent').value=current;
  if(target!==current&&!item(active).busy&&agents.some(a=>a.id===target))
    tell('new',{agent:target});
};
function choices(){
  if(!active)return;
  const t=chats.get(active),models=catalog(t);
  fill(el('agent'),agents.map(a=>[a.id,a.name]),t.agent);
  const st=item(active),selected=models.find(x=>x.id===st.model);
  const current=chats.get(active)?.model;
  const match=models.find(x=>x.id===current);
  const resolved=selected||match||(!current&&(models.find(x=>x.isDefault)||models[0]));
  const name=resolved?.name||current||'Models unavailable';
  // An inherited level is display information, never an implicit turn override.
  const saved=chats.get(active)?.reasoningEffort;
  const inherited=selected?st.effort:saved;
  const supported=resolved?.efforts.includes(inherited);
  const shown=supported?inherited:defaultEffort(resolved);
  const source=supported?(selected?'Selected level':'Chat setting'):'Model default';
  fill(model,models.map(x=>[x.id,x.name]),resolved?.id||'');
  if(!resolved){
    const savedModel=node('option','',name);
    savedModel.value=current||'';savedModel.disabled=true;
    model.append(savedModel);model.value=savedModel.value;
  }
  const levels=resolved?.efforts||[];
  const options=levels.map(level=>[level,labels(level)]);
  fill(effort,options,shown||'');
  el('reason').hidden=!levels.length;
  effort.title=source;
  effort.onchange=()=>{
    if(st.busy||!levels.includes(effort.value))return;
    st.customModel=true;st.model=resolved.id;st.effort=effort.value;choices();
  };
  const detail=shown?labels(shown)+(supported?'':' (default)'):'Default';
  choice.textContent=levels.length?name+' · '+detail:name;
  choice.title=choice.textContent+' — '+(models.length?(shown?source:'No reasoning level reported'):'Models unavailable. Refresh to retry.');
  choice.disabled=(!models.length&&agents.length<2)||st.busy;
  if(choice.disabled)toggleSettings(false);
}
model.onchange=()=>{
  const st=item(active),m=catalog(chats.get(active)).find(x=>x.id===model.value);
  if(!m||st.busy)return choices();
  st.customModel=true;st.model=m.id;st.effort=defaultEffort(m);choices();
};
document.onclick=e=>{if(!menus.some(([a,b])=>el(a).contains(e.target)||el(b).contains(e.target)))menu()};
const tabMenu=el('tabMenu');
document.onpointerdown=e=>{if(!tabMenu.contains(e.target))tabMenu.hidden=true};
document.onkeydown=e=>{
  if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key?.toLowerCase()==='t'){
    e.preventDefault();reopen();return;
  }
  if(e.key==='Escape'){
    menu();tabMenu.hidden=true;
    el('slashes').hidden=true;
    if(!findBar.hidden)closeFind();
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!picker&&!viewer.open){
    e.preventDefault();findBar.hidden=false;query.focus();query.select();findMatches();
  }
};
function setDraft(id,text){
  const st=item(id);
  if(st.draft===text)return;
  const changed=!!st.draft!==!!text;
  st.draft=text;tell('draft',{id,text});if(changed)strip();
}
function item(id){
  if(!state.has(id)){
    const st={queue:[],draft:'',files:[],images:[],reviews:[],questions:[],seenQuestions:new Set(),messages:null,live:new Map(),note:'',activity:'',busy:false,scroll:null};
    defaults(id,st);state.set(id,st);
    st.marks=new Set();
  }
  return state.get(id);
}
function node(tag,cls,text){
  const n=document.createElement(tag);n.className=cls;
  if(text)n.textContent=text;
  return n;
}
function button(label,title,act,cls=''){
  const b=node('button',cls,label);b.title=title;b.setAttribute('aria-label',title);
  b.onclick=act;return b;
}
const sort=el('sort'),titles=new Intl.Collator(undefined,{sensitivity:'base',numeric:true});
function save(){tell('layout',{tabs,pins,active,autoReview:[...autoReview],manualReview:[...manualReview],sort:sort.value,collapsed:[...collapsed]})}
function banner(s){el('error').textContent=s;el('error').hidden=!s}
function storeScroll(){
  if(active&&!picker){
    const st=item(active);st.draft=draft.value;
    st.scroll=log.scrollHeight-log.scrollTop-log.clientHeight<28?null:log.scrollTop;
  }
}
function request(id,more=false){
  const st=item(id);if(st.busy||st.loading)return;
  if(st.readFailed){st.readFailed=false;st.note=''}
  st.loading=true;tell('read',{id,more});
}
function openTab(id){
  storeScroll();if(!chats.has(id))return;
  if(!tabs.includes(id))tabs.push(id);
  active=id;picker=false;item(id).unread=false;item(id).outcome='';
  save();request(id);tell('windows');paint();if(!draft.disabled)draft.focus();
}
function reopen(){
  while(closed.length){
    const {id,index}=closed.pop();
    if(chats.has(id)&&!tabs.includes(id)){tabs.splice(index,0,id);openTab(id);return}
  }
}
function closeGroup(id,right){
  const ids=right?tabs.slice(tabs.indexOf(id)+1):tabs.filter(k=>k!==id);
  for(const k of ids.reverse())if(prefs.protect===false||!pins.includes(k))closeTab(k);
}
function closeTab(id){
  if(item(id).busy)return;
  if(!tabs.includes(id))return;
  closed.push({id,index:tabs.indexOf(id)});if(closed.length>50)closed.shift();
  const idx=tabs.indexOf(id);tabs=tabs.filter(x=>x!==id);
  if(id===active){active=tabs[idx]||tabs.at(-1)||null;picker=!active||picker;if(active)request(active)}
  if(item(id).listening)tell('cancelVoice',{id});
  const st=item(id);
  if(!st.queue.length&&!st.draft&&!st.files.length&&!st.images.length&&!st.pasting){
    if(chats.get(id)?.empty&&!pins.includes(id)&&!st.changing){
      tell('abandon',{id});chats.delete(id);
    }
    state.delete(id);
  }
  save();paint();
}
function pin(id){
  pins=pins.includes(id)?pins.filter(x=>x!==id):[id,...pins];
  save();if(picker)results();else controls();
}
let dragging=null;
function tabActions(box,id,st){
  box.onmousedown=e=>{if(e.button===1)e.preventDefault()};
  box.onauxclick=e=>{
    if(e.button!==1)return;
    e.preventDefault();if(!st.busy)closeTab(id);
  };
  box.draggable=true;
  box.ondragstart=e=>{
    dragging=id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-saved-chat',id);
  };
  box.ondragend=()=>{dragging=null;box.classList.toggle('drop',false)};
  box.ondragover=e=>{
    if(!dragging||dragging===id)return;
    e.preventDefault();box.classList.toggle('drop',true);
  };
  box.ondragleave=()=>box.classList.toggle('drop',false);
  box.ondrop=e=>{
    e.preventDefault();box.classList.toggle('drop',false);
    if(!dragging||dragging===id||!tabs.includes(dragging))return;
    const to=tabs.indexOf(id);
    tabs.splice(tabs.indexOf(dragging),1);tabs.splice(to,0,dragging);
    dragging=null;save();strip();
  };
  box.oncontextmenu=e=>{
    e.preventDefault();
    tabMenu.replaceChildren();
    const add=(text,fn,disabled=false)=>{
      const b=button(text,text,()=>{tabMenu.hidden=true;fn()});
      b.disabled=disabled;tabMenu.append(b);
    };
    if(supports(id,'rename'))add('Rename…',()=>tell('rename',{id}));
    add(pins.includes(id)?'Unpin':'Pin',()=>pin(id));
    if(supports(id,'archive'))add('Archive…',()=>tell('archive',{id}),st.busy||!!st.listening);
    add('Close',()=>closeTab(id),st.busy);
    add('Close others',()=>closeGroup(id,false));
    add('Close tabs to right',()=>closeGroup(id,true));
    add('Reopen closed tab',reopen,!closed.length);
    if(supports(id,'fork'))add('Fork chat',()=>tell('fork',{id}),st.busy);
    tabMenu.hidden=false;
    tabMenu.style.left=Math.max(0,Math.min(e.clientX,window.innerWidth-tabMenu.offsetWidth))+'px';
    tabMenu.style.top=Math.max(0,Math.min(e.clientY,window.innerHeight-tabMenu.offsetHeight))+'px';
    tabMenu.children[0].focus();
  };
}
function strip(){
  tabMenu.hidden=true;
  const bar=el('tabs');bar.replaceChildren();el('picker').classList.toggle('active',picker);
  for(const id of tabs){
    const t=chats.get(id),st=item(id);if(!t)continue;
    const box=node('div','tab'+(id===active&&!picker?' active':''));
    const status=st.reviews.length?'⚠':st.questions.length?'?':st.busy?'◌':st.outcome||(st.unread?'●':'');
    const hint={'⚠':'Awaiting approval','?':'Awaiting answer','◌':'Working','✓':'Completed','✕':'Failed','■':'Stopped'}[status];
    const b=button([status,st.draft?'✎':'',t.title].filter(Boolean).join(' '),[t.title,hint,st.draft?'Unsent draft':''].filter(Boolean).join(' · '),()=>openTab(id));
    const close=button('×','Close '+t.title,()=>closeTab(id),'close');close.disabled=st.busy;
    const preview=[...(st.messages||[])].reverse().find(x=>x.who===agentName(t)&&x.text)?.text;
    if(preview)b.title+='\n'+preview.replace(/\s+/g,' ').slice(0,240);
    if(owners.has(id))b.title+='\nOpen in '+owners.get(id);
    b.onmouseenter=()=>{if(!st.messages&&!st.busy)request(id)};
    // The first click rebuilds the strip, replacing the target of the second click.
    b.onclick=e=>{
      if(supports(id,'rename')&&e?.detail&&lastClick?.id===id&&Date.now()-lastClick.time<420){
        lastClick=null;tell('rename',{id});return;
      }
      lastClick=e?.detail?{id,time:Date.now()}:null;openTab(id);
    };
    tabActions(box,id,st);box.append(b,close);bar.append(box);
    if(id===active&&!picker)box.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}
let archivedChats=[],archiveLoading=false;
const moving=new Set();
const inArchive=()=>el('scope').value==='archived';
function fetchArchive(){
  archiveLoading=true;results();tell('archives');
}
function results(){
  const area=el('results');area.replaceChildren();
  const archived=inArchive();
  if(archived&&archiveLoading){area.append(node('p','sub','Loading archived chats…'));return}
  const q=el('search').value.trim().toLowerCase();
  const source=archived?archivedChats:[...chats.values()];
  const filtered=source.filter(t=>(el('scope').value!=='local'||t.inWorkspace)&&(t.title+' '+t.cwd).toLowerCase().includes(q));
  const byAgent=sort.value==='agent',grouped=byAgent||sort.value==='groups',byFolder=prefs.group==='workspace';
  const prefix=t=>t.title.match(/^([^:]{1,32}):/u)?.[1].trim().toUpperCase();
  if(sort.value!=='recent')filtered.sort((a,b)=>titles.compare(a.title,b.title));
  for(const pinned of [true,false]){
    const group=filtered.filter(t=>pins.includes(t.id)===pinned);
    if(!group.length)continue;
    if(pinned||!grouped)area.append(node('div','group',(pinned?'Pinned':sort.value==='title'?'A–Z':'Recent')+'  ·  '+group.length));
    const categories=grouped&&!byAgent&&!pinned&&!byFolder;
    const displayTitle=t=>categories&&prefix(t)?t.title.slice(t.title.indexOf(':')+1).trim()||t.title:t.title;
    const buckets=new Map();
    for(const t of group){
      const key=byAgent&&!pinned?agentName(t):categories?prefix(t)||'Other':grouped&&!pinned?displayFolder(t.cwd)||'Local':'';
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(t);
    }
    for(const key of [...buckets.keys()].sort(titles.compare)){
      const list=buckets.get(key),token=JSON.stringify([byAgent?'agent':byFolder?'workspace':'category',key]);
      if(key){
        if(categories)list.sort((a,b)=>titles.compare(displayTitle(a),displayTitle(b)));
        const folded=!q&&collapsed.has(token);
        const heading=button('',key,()=>{
          if(folded)collapsed.delete(token);else collapsed.add(token);
          save();results();
        },'bucket');
        heading.append(node('span','bucketLabel',(folded?'▸ ':'▾ ')+key+' · '+list.length));
        heading.setAttribute('aria-expanded',String(!folded));
        heading.disabled=!!q;
        area.append(heading);
        if(folded)continue;
      }
    for(const t of list){
      const row=node('div','row'+(tabs.includes(t.id)?' open':''));
      const folder=displayFolder(t.cwd),title=t.title+' — '+folder;
      const b=archived?node('div','entry'):button('',title,()=>openTab(t.id),'entry');
      b.title=title;
      if(!archived){
        // Suppress middle-button autoscroll without taking focus from search.
        b.onmousedown=e=>{if(e.button===1)e.preventDefault()};
        b.onauxclick=e=>{
          if(e.button!==1)return;
          e.preventDefault();
          if(tabs.includes(t.id)||!chats.has(t.id)||moving.has(t.id))return;
          tabs.push(t.id);
          row.classList.add('open');
          save();strip();
        };
      }
      const dt=t.updated?new Date(t.updated*1000).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
      const name=folder.split(/[\\/]/).filter(Boolean).pop()||'Local';
      b.append(node('span','title',(item(t.id).busy?'◌ ':'')+displayTitle(t)),node('span','sub',name+'  ·  '+dt));
      row.append(b);
      if(!archived)row.append(button(pinned?'★':'☆',(pinned?'Unpin ':'Pin ')+t.title,()=>pin(t.id),'star'+(pinned?' pinned':'')));
      const label=archived?'Restore':'Archive';
      const action=button(moving.has(t.id)?'…':label,label+' '+t.title,()=>{
        banner('');moving.add(t.id);results();tell(archived?'restore':'archive',{id:t.id});
      },'archiveAction');
      action.disabled=moving.has(t.id)||item(t.id).busy||!!item(t.id).listening;
      if(ownerOf(t)?.capabilities?.archive)row.append(action);
      area.append(row);
    }
    }
  }
  if(!filtered.length)area.append(node('p','sub',source.length?'No matching chats.':archived?'No archived chats.':'No local chats found. Open a chat in your agent and refresh.'));
}
function showReview(st){
  const r=st.reviews[0],box=el('review');
  box.hidden=!r;
  if(!r){box.requestKey=null;el('reviewAction').textContent='';return}
  if(box.requestKey===r.key)return;
  box.requestKey=r.key;
  el('reviewTitle').textContent=(r.command?'Allow this command?':'Allow these file changes?')+
    (st.reviews.length>1?' ('+st.reviews.length+' pending)':'');
  el('reasonText').textContent=r.reason||'Review the requested action before continuing.';
  el('reviewFolder').textContent=[displayFolder(r.cwd),r.host].filter(Boolean).join('\n');
  el('reviewLabel').textContent=r.command?'Full command':'Affected files';
  el('reviewAction').textContent=r.action;
  el('reviewDetails').open=!r.command||!r.reason;
  el('reviewBody').scrollTop=0;
  for(const id of ['decline','allow']){
    el(id).disabled=false;
    el(id).onclick=()=>{
      if(r.id!==active||st.reviews[0]!==r||picker)return;
      el('decline').disabled=el('allow').disabled=true;
      tell('decision',{id:r.id,key:r.key,allow:id==='allow'});
    };
  }
}
function addQuestions(id,st,items){
  const fresh=items.filter(q=>q.id&&!st.seenQuestions.has(q.id));
  if(!fresh.length)return;
  for(const q of fresh)st.seenQuestions.add(q.id);
  st.questions.push({id,key:fresh[0].id,async:true,items:fresh});
}
function showQuestions(st){
  const area=el('questions'),request=st.questions[0];
  area.hidden=!request;
  if(!request){area.key=null;area.replaceChildren();return}
  const index=request.index||0,values=request.values??=[],q=request.items[index];
  const blocked=!!(request.async&&(st.waiting||st.steering||st.external||st.readFailed||st.recovering||
    !chats.get(active)?.local||!chats.get(active)?.writable||(st.busy&&(!st.turnId||!supports(active,'steer')))));
  const key=JSON.stringify([active,request.key,index,!!blocked,!!request.pending,!!st.listening]);
  if(area.key===key)return;
  area.key=key;area.replaceChildren();
  const last=index===request.items.length-1;
  function submit(value){
    if(st.questions[0]!==request||(request.index||0)!==index||request.pending||active!==request.id)return;
    if(value!==undefined&&blocked)return;
    values[index]=value;
    if(!last){request.index=index+1;showQuestions(st);return}
    if(!request.async){
      request.pending=true;
      tell('answer',{id:request.id,key:request.key,values});return;
    }
    const replies=request.items.flatMap((item,i)=>values[i]?[{questionItemId:item.id,question:item.title,answer:values[i]}]:[]);
    if(!replies.length){st.questions.shift();strip();controls();return}
    if(blocked)return;
    request.pending=true;st.note='';
    const entry={text:replies.map(r=>r.answer).join('\n'),replies,request,files:[],images:[]};
    if(st.busy){
      entry.turnId=st.turnId;st.steering=entry;st.scroll=null;
      tell('steer',{id:request.id,turnId:st.turnId,...payload(entry)});
    }else start(request.id,st,entry);
    controls();
  }
  const header=node('div','questionHeader');
  header.append(node('span','questionIcon'),node('span','',request.async?'Question':'Awaiting response'),
    node('span','',request.items.length>1?(index+1)+' of '+request.items.length:''));
  const close=button('×','Dismiss question',()=>{
    if(request.pending)return;
    if(request.async){st.questions.shift();strip();controls()}
    else tell('answer',{id:request.id,key:request.key,values:[]});
  });
  header.append(close);area.append(header);
  const title=q.question||q.title;
  const heading=node('div','questionTitle');format(heading,title);area.append(heading);
  const disabled=!!(blocked||request.pending||st.listening);
  const choices=(q.options||[]).map((option,i)=>{
    const label=typeof option==='string'?option:option.label;
    const b=button('',label,()=>submit(label),'answerChoice');
    b.removeAttribute('title');
    b.append(node('span','answerNumber',String(i+1)),node('span','',label+(option.description?' — '+option.description:'')));
    b.disabled=disabled;area.append(b);return b;
  });
  const footer=node('div','questionFooter'),input=node('input','');
  input.placeholder='Or write your own response';input.value=values[index]||'';
  input.type=q.isSecret?'password':'text';input.disabled=disabled;
  input.setAttribute('aria-label',title);
  const send=button(last?'Send':'Next','Send response',()=>submit(input.value.trim()),'primary');
  input.oninput=()=>{values[index]=input.value;send.disabled=disabled||!input.value.trim()};
  input.oninput();
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!send.disabled)send.click()}
  };
  area.onkeydown=e=>{
    if(e.target===input||e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(/^[1-9]$/.test(e.key)&&choices[e.key-1]){e.preventDefault();choices[e.key-1].click()}
  };
  const skip=button('Skip','Skip question',()=>submit(undefined),'skipQuestion');
  skip.disabled=!!request.pending;
  footer.append(node('span','pencilIcon'),input);
  if(!el('mic').hidden&&!q.isSecret){
    const mic=button(st.listening?'■':'🎙','Dictate answer',()=>{
      tell(st.listening?'cancelVoice':'voice',{id:request.id,questionKey:[request.key,index]});
    });
    if(!st.listening&&el('mic').firstElementChild)mic.replaceChildren(el('mic').firstElementChild.cloneNode(true));
    mic.disabled=!!request.pending;footer.append(mic);
  }
  footer.append(skip,send);area.append(footer);area.scrollTop=0;
}
function finishQuestion(st,entry,failed){
  if(!entry?.request)return;
  entry.request.pending=false;
  if(!failed)st.questions=st.questions.filter(q=>q!==entry.request);
}
function controls(){
  if(!active||picker)return;
  const t=chats.get(active),st=item(active);
  owner();updateTime();
  marksButton.textContent=st.markedOnly?'⚑ All':'⚐'+(st.marks.size?' '+st.marks.size:'');
  marksButton.setAttribute('aria-pressed',String(!!st.markedOnly));
  const folder=displayFolder(t.cwd);
  const extra=(t.roots||[]).filter(root=>root!==t.cwd);
  el('folder').textContent=folder+(extra.length?' +'+extra.length:'');
  el('folder').title=['Change chat workspace',folder,...extra.map(displayFolder)].join('\n');
  el('folder').disabled=!!(st.busy||st.external||st.listening||st.changing||!supports(active,'workspace')||!t.writable);
  el('pin').textContent=pins.includes(active)?'★ Pinned':'☆ Pin';
  exportButton.hidden=!supports(active,'export');
  const official=el('official');
  official.hidden=!ownerOf(t)?.canOpen;
  official.textContent='Open in '+agentName(t)+' ↗';
  official.disabled=st.busy;
  showReview(st);
  showQuestions(st);

  el('plan').hidden=st.mode!=='plan';
  el('togglePlan').textContent=st.mode==='plan'?'Exit plan mode':'Plan mode';
  el('togglePlan').disabled=el('plan').disabled=el('forkChat').disabled=st.busy;
  el('togglePlan').hidden=!supports(active,'plan');
  el('forkChat').hidden=!supports(active,'fork');
  el('approval').hidden=!supports(active,'approvals');
  el('addFiles').hidden=el('addFolders').hidden=!supports(active,'attachments');
  el('add').hidden=el('addFiles').hidden&&el('togglePlan').hidden&&el('forkChat').hidden;
  slashMenu(st);
  const locked=!st.busy&&(!t.local||!t.writable||!!st.external);
  el('locked').hidden=!locked;
  el('composer').hidden=locked;renderUsage();
  if(locked){
    menu();
    if(st.listening)tell('cancelVoice',{id:active});
    const action=el('lockAction');
    const open=!t.local&&t.cwd;
    el('lockTitle').textContent=!t.local?'This chat belongs to another workspace':
      st.external?'This chat is active elsewhere':'This chat is read-only';
    const available=!!open&&t.writable;
    for(const type of ['continueHere','addWorkspace']){
      const b=el(type);
      b.hidden=!available;
      b.disabled=!!st.changing;
      b.onclick=()=>{
        if(st.changing)return;
        st.changing=true;st.note='';controls();
        tell(type,{id:t.id,cwd:t.cwd});
      };
    }
    action.disabled=!!st.changing;
    el('lockDetail').textContent=open?folder:
      !t.local?'The original folder is unavailable.':st.external?'Wait for the current turn to finish, then retry.':'This chat is read-only.';
    action.textContent=open?'Open folder':'Retry';
    action.title=open?'Open '+folder+' in a new VS Code window':'Refresh this chat';
    action.onclick=()=>open?tell('openFolder',{id:t.id}):el('refresh').click();
  }
  const note=st.note;
  el('notice').hidden=!note;el('notice').textContent=note;
  const warning=st.restartWarning;
  if(warning&&note===warning.message&&warning.cwd===t.cwd&&!st.busy&&!st.changing){
    el('notice').append(document.createTextNode(' '),button('Continue to VS Code','Add the folder and let VS Code confirm the restart',()=>{
      st.changing=true;st.note='';st.restartWarning=null;controls();
      tell('addWorkspace',{id:t.id,cwd:warning.cwd,proceed:true});
    },'file'));
  }
  draft.disabled=!!locked||(!st.busy&&(st.messages===null||st.readFailed||!!st.recovering))||!!st.changing;
  draft.readOnly=!!st.waiting;
  const content=hasDraft(st),stop=st.busy&&!content;
  const send=el('send');
  send.className=stop?'stop':'';
  send.textContent=stop?'':'↑';
  send.title=stop?'Stop':st.busy?'Queue follow-up (Enter)':'Send (Enter) · Shift+Enter for a new line';
  send.setAttribute('aria-label',send.title);
  choice.disabled=st.busy||(agents.length<2&&!catalog(t).length);
  send.disabled=!!(st.waiting||st.pasting||st.listening||draft.disabled||(st.busy?!st.turnId:!content));
  draft.placeholder=st.busy?'Add a follow-up…':'Continue this chat…';
  renderQueue(st);
  for(const b of el('previews').children)b.disabled=!!st.waiting;
  el('approval').textContent=st.reviewer==='auto_review'?'Approve for me':'Ask for approval';
  el('approval').title=el('approval').textContent;
  el('ask').setAttribute('aria-pressed',String(st.reviewer==='user'));
  el('auto').setAttribute('aria-pressed',String(st.reviewer==='auto_review'));
  el('approval').disabled=st.busy;
  el('add').disabled=!!(draft.disabled||st.waiting||st.steering);
  el('mic').disabled=!st.listening&&(draft.disabled||st.busy);
  el('mic').setAttribute('aria-pressed',String(!!st.listening));
  el('mic').title=st.listening?'Cancel dictation':'Dictate with Windows';
  el('mic').setAttribute('aria-label',el('mic').title);
  el('status').textContent=st.listening?'Listening… Click the microphone to cancel.':'';
  updateActivity(st);
  chips(st);
}
// Let the Markdown lexer handle code spans and fenced examples before citations.
marked.use({extensions:[{
  name:'fileCitation',level:'inline',
  start(src){return src.indexOf(':codex-file-citation{')},
  tokenizer(src){
    const match=/^:codex-file-citation\{((?:[^"}\r\n]|"[^"\r\n]*")*)\}/.exec(src);
    if(!match)return;
    const file=/(?:^|\s)path="([^"]+)"/.exec(match[1])?.[1];
    if(!file||!/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(file))return;
    return {type:'fileCitation',raw:match[0],file};
  }
}]});
function format(box,text){
  // Only consume lexer tokens. Never inject chat HTML or fetch images.
  function render(parent,tokens){
    for(const t of tokens){
      const add=(tag,cls='',value)=>{const n=node(tag,cls,value);parent.append(n);return n};
      switch(t.type){
        case 'space':break;
        case 'hr':case 'br':add(t.type);break;
        case 'paragraph':render(add('p'),t.tokens);break;
        case 'heading':render(add('h'+t.depth),t.tokens);break;
        case 'strong':case 'em':case 'del':case 'blockquote':render(add(t.type),t.tokens);break;
        case 'code':{
          const block=add('div','codeblock');
          const head=node('div','language',t.lang?.split(/\s/)[0]||'Code');
          head.append(button('Copy','Copy code',()=>tell('copy',{id:active,text:t.text})));
          block.append(head);
          block.append(node('pre','',t.text));break;
        }
        case 'codespan':add('code','',t.raw.replace(/^`+|`+$/g,'').replace(/\n/g,' '));break;
        case 'list':{
          const list=add(t.ordered?'ol':'ul');if(t.ordered)list.start=t.start;
          for(const entry of t.items){
            const li=node('li','');list.append(li);
            if(entry.task)li.append(node('span','',entry.checked?'☑ ':'☐ '));
            render(li,entry.tokens);
          }break;
        }
        case 'table':{
          const table=node('table','');add('div','table').append(table);
          for(const [i,row] of [t.header,...t.rows].entries()){
            const tr=node('tr','');table.append(tr);
            row.forEach((cell,j)=>{
              const td=node(i?'td':'th',t.align[j]||'');tr.append(td);render(td,cell.tokens);
            });
          }break;
        }
        case 'fileCitation':{
          const id=active,href=t.file;
          const label=href.split(/[\\/]/).pop()||href;
          parent.append(button(label,href,()=>tell('file',{id,href,citation:true}),'file'));
          break;
        }
        case 'link':{
          let link=parent;
          if(/^https?:\/\//i.test(t.href)){
            link=add('a');link.href=t.href;link.title=t.href;link.rel='noopener noreferrer';
          }else if(/^[a-z]:[\\/]/i.test(t.href)||!/^(?:[a-z][\w+.-]*:|[\\/]{2}|#)/i.test(t.href)){
            const id=active;
            link=button('',t.href,()=>tell('file',{id,href:t.href}),'file');parent.append(link);
          }
          render(link,t.tokens);break;
        }
        case 'image':add('span','',t.text||'Image');break;
        case 'escape':add('span','',t.raw.slice(1));break;
        default:if(t.tokens)render(parent,t.tokens);else parent.append(document.createTextNode(t.raw));
      }
    }
  }
  try{render(box,marked.lexer(String(text)))}catch{box.textContent=text}
}
const activity=node('div','activity');
activity.setAttribute('role','status');
function updateActivity(st){
  const text=st.busy?(st.activity||(st.questions[0]?.async?'Thinking':'')):'';
  if(st.busy&&st.outputs?.size){
    const open=activity.children[0]?.open;
    const details=runDetails({text:text||'Running…',runs:[...st.outputs.values()]});
    details.open=!!open;activity.replaceChildren(details);
  }else if(activity.textContent!==text||activity.children.length)activity.textContent=text;
  if(log.lastElementChild!==activity)log.append(activity);
}
function commandLabel(n){return 'Ran '+n+(n===1?' command':' commands')}
function runDetails(row){
  const details=node('details','run');
  details.append(node('summary','',row.text));
  for(const r of row.runs||[]){
    details.append(node('pre','',[r.command,r.output,Number.isInteger(r.exit)?'Exit '+r.exit:''].filter(Boolean).join('\n')||'No recorded output'));
  }
  return details;
}
function workRow(m){
  const box=node('details','work');
  let title=m.active?'Thinking':'Work details';
  if(!m.active&&Number.isFinite(m.duration)&&m.duration>=0){
    const n=Math.round(m.duration/1000);
    title='Worked for '+(n>=3600?Math.floor(n/3600)+'h ':'')+
      (n>=60?Math.floor(n/60)%60+'m ':'')+(n===0?'<1':n%60)+'s';
  }
  box.append(node('summary','',title));
  const body=node('div','steps');
  for(const step of m.steps){
    if(step.runs){body.append(runDetails({text:step.commands?commandLabel(step.commands):step.label,runs:step.runs}));continue}
    const row=node('div',step.label?'action':'comment',step.label);
    if(step.text)format(row,step.text);
    body.append(row);
  }
  box.append(body);log.append(box);
}
function editCard(files){
  const card=node('div','edits'),head=node('div','editHead'),info=node('div','editInfo');
  function counts(list){
    const row=node('span','counts');
    if(list.some(f=>f.missing)){row.textContent='—';row.title='Line counts unavailable';return row}
    const sum=k=>list.reduce((n,f)=>n+f[k],0);
    row.append(node('span','plus','+'+sum('added')),node('span','minus','−'+sum('removed')));
    return row;
  }
  const amount=n=>n+(n===1?' file':' files');
  info.append(node('strong','','Edited '+amount(files.length)),counts(files));
  const paths=files.map(f=>f.path.replaceAll('\\','/').split('/'));
  let prefix=0;
  while(paths.every(p=>prefix<p.length-1&&p[prefix]===paths[0][prefix]))prefix++;
  let all=false;
  const entries=files.map((file,i)=>{
    const block=node('div','editFile'),preview=node('pre','patch');
    const name=node('span','editName',paths[i].slice(prefix).join('/'));
    const toggle=button('',file.path,()=>{expand(preview.hidden);sync()},'editToggle');
    toggle.append(name,counts([file]));
    block.append(toggle,preview);
    if(file.patch)block.append(button('Open diff ↗','Compare recorded hunks in VS Code',()=>tell('diff',{id:active,file}),'nativeDiff'));
    function expand(show){
      toggle.setAttribute('aria-expanded',String(show));
      preview.hidden=!show;
      if(show&&!preview.textContent){
        const lines=(file.patch||'No saved diff available.').split('\n');
        for(const line of lines){
          const cls=line.startsWith('+')?'plus':line.startsWith('-')?'minus':'';
          preview.append(node('span',cls,line+'\n'));
        }
        if(file.truncated)preview.append(node('span','', 'Preview truncated.'));
      }
    }
    expand(false);return {block,preview,expand};
  });
  const view=button('','Toggle all recorded diffs',()=>{
    const show=entries.some(e=>e.preview.hidden);
    if(show)all=true;
    for(const entry of entries)entry.expand(show);
    sync();
  },'viewEdits');
  const more=button('','Toggle file list',()=>{all=!all;sync()},'moreEdits');
  function sync(){
    for(const [i,e] of entries.entries()){
      e.block.hidden=i>=3&&!all;if(e.block.hidden)e.expand(false);
    }
    view.disabled=!files.some(f=>f.patch);
    view.textContent=entries.every(e=>!e.preview.hidden)?'Hide changes':'View changes';
    more.hidden=files.length<=3;
    more.textContent=all?'Show fewer files  ⌃':'Show '+amount(files.length-3).replace(' ',' more ')+'  ⌄';
    more.setAttribute('aria-expanded',String(all));
  }
  head.append(node('span','editIcon','±'),info,view);
  card.append(head,...entries.map(e=>e.block),more);sync();log.append(card);
}
const viewer=el('viewer'),fullImage=el('fullImage');
fullImage.onclick=()=>fullImage.classList.toggle('zoom');
el('dismiss').onclick=()=>viewer.close();
viewer.onclick=e=>{if(e.target===viewer)viewer.close()};
viewer.onclose=()=>fullImage.removeAttribute('src');
const findBar=el('findBar'),query=el('query');
let hits=[],hit=0;
function closeFind(){
  findBar.hidden=true;hits=[];
  CSS.highlights.delete('results');CSS.highlights.delete('currentMatch');
  log.focus();
}
function selectHit(direction,scroll=true){
  CSS.highlights.delete('currentMatch');
  if(!hits.length){el('matches').textContent=query.value?'0 results':'';return}
  hit=(hit+direction+hits.length)%hits.length;
  const range=hits[hit];
  CSS.highlights.set('currentMatch',new Highlight(range));
  el('matches').textContent=(hit+1)+' / '+hits.length;
  if(scroll){
    const details=range.startContainer.parentElement.closest('details');
    if(details)details.open=true;
    log.scrollTop+=range.getBoundingClientRect().top-log.getBoundingClientRect().top-log.clientHeight/2;
  }
}
function findMatches(scroll=true){
  if(findBar.hidden)return;
  hits=[];CSS.highlights.delete('results');
  if(query.value){
    const walker=document.createTreeWalker(log,NodeFilter.SHOW_TEXT);
    const term=new RegExp(query.value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      if(n.parentElement.closest('button,[hidden]'))continue;
      for(const m of n.data.matchAll(term)){
        const range=document.createRange();
        range.setStart(n,m.index);range.setEnd(n,m.index+m[0].length);hits.push(range);
      }
    }
    const marks=new Highlight();
    for(const range of hits)marks.add(range);
    CSS.highlights.set('results',marks);
  }
  if(scroll||hit>=hits.length)hit=0;
  selectHit(0,scroll);
}
query.oninput=()=>findMatches();
query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();selectHit(e.shiftKey?-1:1)}};
el('previous').onclick=()=>selectHit(-1);
el('next').onclick=()=>selectHit(1);
el('closeFind').onclick=closeFind;
function updateJump(){el('jump').hidden=log.scrollHeight-log.scrollTop-log.clientHeight<48}
log.onscroll=updateJump;
el('jump').onclick=()=>{item(active).scroll=null;log.scrollTop=log.scrollHeight;updateJump()};
if(typeof ResizeObserver!=='undefined')new ResizeObserver(updateJump).observe(log);
const listLine=/^([ \t]*)([-+*•]|(\d{1,9})[.)])([ \t]+)(.*)$/;
function fenceAfter(line,fence){
  const marker=line.match(/^\s*(`{3,}|~{3,})(.*)$/);
  if(!marker)return fence;
  if(!fence)return marker[1];
  return marker[1].startsWith(fence)&&!marker[2].trim()?'':fence;
}
function userText(text){
  let fence='';
  return text.split('\n').map(line=>{
    fence=fenceAfter(line,fence);
    return fence?line:line.replace(/^([ \t]*)[-+*](?=[ \t]+)/,'$1•');
  }).join('\n');
}
function currentList(field){
  const pos=field.selectionStart;
  if(!Number.isInteger(pos)||pos!==field.selectionEnd)return;
  const prefix=field.value.slice(0,pos),start=prefix.lastIndexOf('\n')+1;
  const match=prefix.slice(start).match(listLine);
  if(!match)return;
  let fence='';
  for(const line of prefix.slice(0,start).split('\n'))fence=fenceAfter(line,fence);
  if(!fence)return {match,start,pos};
}
function typedBullet(field,e){
  if(e?.inputType!=='insertText'||e.data!==' '||e.isComposing)return;
  const row=currentList(field);
  if(row&&row.match[2]==='-'&&row.match[3]===undefined&&row.match[4]===' '&&!row.match[5])
    field.setRangeText('• ',row.pos-2,row.pos,'end');
}
function continueList(field,e){
  const row=currentList(field);
  if(!row)return;
  const {match,start,pos}=row;
  const [,indent,marker,number,space,body]=match;
  const tail=field.value.slice(pos).split('\n',1)[0];
  if(!body.trim()&&tail.trim())return;
  e.preventDefault();
  if(!body.trim())field.setRangeText('',start,pos+tail.length,'end');
  else{
    const next=number?String(Number(number)+1)+marker.at(-1):marker;
    field.setRangeText('\n'+indent+next+space,pos,pos,'end');
  }
  field.oninput();
  if(field.selectionEnd===field.value.length)field.scrollTop=field.scrollHeight;
}
// Measure the full text inside the clipped viewport so wrapping follows sidebar width.
const folds=typeof ResizeObserver==='undefined'?null:new ResizeObserver(entries=>{
  for(const {target} of entries)target.updateFold();
});
function userMessage(box,text,row){
  const expanded=item(active).expanded??=new Set();
  const key=row.key||row;
  const viewport=node('div','userViewport'),body=node('div','userText',text);
  const toggle=button('','Expand message',()=>{
    if(expanded.has(key))expanded.delete(key);else expanded.add(key);
    render();
    if(!expanded.has(key))toggle.scrollIntoView({block:'nearest'});
  },'foldMessage');
  function render(){
    const open=expanded.has(key);
    viewport.className=open?'userViewport expanded':'userViewport';
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=toggle.hidden?'':open?'Show less ⌃':'Show more ⌄';
    toggle.setAttribute('aria-label',open?'Collapse message':'Expand message');
    toggle.removeAttribute('title');
  }
  viewport.append(body);box.append(viewport,toggle);
  toggle.hidden=true;
  body.updateFold=()=>{
    const height=parseFloat(getComputedStyle(body).lineHeight);
    toggle.hidden=body.scrollHeight<=14*height+1;
    render();
  };
  if(folds)folds.observe(body);
  else toggle.hidden=text.split('\n').length<=14;
  render();
}
function article(who,text,images=[],time,replies,row){
  if(who==='You')text=userText(text);
  const box=node('article',who.toLowerCase());
  let stamp;
  if(time){
    const date=new Date(typeof time==='number'&&time<1e12?time*1000:time);
    if(Number.isFinite(date.valueOf())){
      box.title=date.toLocaleString();
      if(row?.questions?.length)stamp=date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
    }
  }
  if(who==='You'&&images.length){
    box.className+=' illustrated';
    const gallery=node('div','gallery');
    for(const [i,url] of images.entries()){
      const thumb=button('','View screenshot '+(i+1),()=>{
        fullImage.src=url;fullImage.className='';viewer.showModal();
      },'thumb');
      const img=node('img','');img.alt='Screenshot '+(i+1);img.loading='lazy';
      img.onerror=()=>{thumb.disabled=true;thumb.textContent='Image unavailable'};
      img.src=url;thumb.append(img);gallery.append(thumb);
    }
    box.append(gallery);
    if(text.trim()){const caption=node('div','caption');userMessage(caption,text,row);box.append(caption)}
    log.append(box);return box;
  }
  if(!['You',agentName(chats.get(active))].includes(who))box.append(node('span','tag',who));
  if(replies?.length){
    for(const reply of replies)box.append(node('div','quotedQuestion',reply.question),node('div','',reply.answer));
  }else if(who==='You')userMessage(box,text,row);
  else if(who==='Changes')box.append(document.createTextNode(text));
  else format(box,text);
  if(row?.questions?.length){
    box.className+=' questionMessage';
    const last=box.lastElementChild;
    if(stamp)(last?.tagName?.toLowerCase()==='p'?last:box).append(node('time','questionTime',stamp));
  }
  if(who===agentName(chats.get(active))&&text){
    box.append(button('','Copy response',()=>tell('copy',{id:active,text}),'copyReply'));
  }
  log.append(box);return box;
}
function transcript(){
  if(!active||picker)return;
  const st=item(active);
  folds?.disconnect();
  log.replaceChildren();
  if(st.more)log.append(button('Load earlier messages','Load earlier messages',()=>{
    st.oldHeight=log.scrollHeight;request(active,true);
  }));
  if(st.messages===null)log.append(node('p','sub',st.note?'Unable to load messages.':'Loading conversation…'));
  for(const m of st.messages||[]){
    if(st.markedOnly&&!st.marks.has(m.key))continue;
    if(m.who==='Work')workRow(m);
    else if(m.who==='Changes'&&m.files?.length)editCard(m.files);
    else messageTools(article(m.who,m.text,m.images,m.time,m.replies,m),m,st);
  }
  if(st.markedOnly&&!st.messages?.some(m=>st.marks.has(m.key)))log.append(node('p','sub',st.more?'No bookmarks here. Load earlier messages.':'No bookmarked messages here.'));
  for(const live of st.live.values()){
    if(live.command){live.box=runDetails(live);log.append(live.box)}
    else live.box=article(live.who||agentName(chats.get(active)),live.text,live.images,live.time,live.replies,live);
  }
  updateActivity(st);
  log.scrollTop=st.scroll??log.scrollHeight;
  if(st.oldHeight){log.scrollTop=log.scrollHeight-st.oldHeight;delete st.oldHeight}
  updateJump();findMatches(false);
}
function paint(){
  tell('visible',{id:picker?null:active});
  el('quote').hidden=true;
  if(picker&&!findBar.hidden)closeFind();
  for(const [id,st] of state)if(st.listening&&(picker||active!==id))tell('cancelVoice',{id});
  toggleSettings(false);
  strip();el('library').hidden=!picker;el('conversation').hidden=el('composer').hidden=picker;
  if(picker){el('queue').hidden=true;el('locked').hidden=true;renderUsage();results();return}
  draft.value=item(active).draft;previews(item(active));choices();controls();transcript();
}
el('picker').onclick=()=>{storeScroll();picker=!picker||!active;paint();if(picker)el('search').focus()};
el('refresh').onclick=()=>{banner('');tell('refresh');if(picker&&inArchive())fetchArchive()};
el('scope').onchange=()=>{if(inArchive())fetchArchive();else results()};el('search').oninput=results;
sort.onchange=()=>{results();el('results').scrollTop=0;save()};
el('pin').onclick=()=>pin(active);
el('folder').onclick=()=>{
  const st=item(active);
  if(st.busy||st.changing)return;
  st.changing=true;st.note='';controls();tell('workspace',{id:active});
};
el('official').onclick=()=>tell('official',{id:active});
let selectedText='';
document.onselectionchange=()=>{
  const s=window.getSelection();
  selectedText=s&&!s.isCollapsed&&log.contains(s.anchorNode)&&log.contains(s.focusNode)?s.toString().trim():'';
  el('quote').hidden=!selectedText||draft.disabled;
};
function quote(text,reply=''){
  if(!text||draft.disabled||draft.readOnly)return;
  draft.value+=(draft.value?'\n\n':'')+text.split('\n').map(line=>'> '+line).join('\n')+'\n\n'+reply;
  draft.oninput();draft.focus();el('quote').hidden=true;
}
el('quote').onmousedown=e=>e.preventDefault();
el('quote').onclick=()=>quote(selectedText);
function mode(value){
  const st=item(active);if(st.busy)return;
  st.mode=value;menu();controls();draft.focus();
}
el('togglePlan').onclick=()=>mode(item(active).mode==='plan'?'default':'plan');
el('plan').onclick=()=>mode('default');
const shortcuts={
  plan:()=>mode('plan'),default:()=>mode('default'),new:()=>el('newChat').click(),
  fork:()=>el('forkChat').click(),model:()=>menu('choice'),permissions:()=>menu('approval'),
  settings:()=>el('preferences').click(),rename:()=>tell('rename',{id:active}),
  status:()=>{const st=item(active);st.note=[displayFolder(chats.get(active).cwd),st.tokens||'Context unavailable',el('remaining').textContent].join(' · ');controls()}
};
function available(key){
  const feature={rename:'rename',plan:'plan',default:'plan',fork:'fork',permissions:'approvals'}[key];
  return !feature||supports(active,feature);
}
function slashMenu(st){
  const area=el('slashes');area.replaceChildren();
  const keys=!st.busy&&/^\/[a-z]*$/i.test(draft.value)?Object.keys(shortcuts).filter(available).filter(k=>('/'+k).startsWith(draft.value.toLowerCase())):[];
  area.hidden=!keys.length;
  for(const key of keys)area.append(button('/'+key,'/'+key,e=>{e?.stopPropagation();runShortcut(key)}));
}
function runShortcut(key){
  draft.value='';draft.oninput();shortcuts[key]();
}
draft.oninput=e=>{typedBullet(draft,e);setDraft(active,draft.value);controls()};
// Keep the newest line visible when the growing composer reaches its height limit.
if(typeof ResizeObserver!=='undefined'){
  new ResizeObserver(()=>{
    if(active&&!picker&&item(active).scroll===null&&findBar.hidden)log.scrollTop=log.scrollHeight;
  }).observe(draft);
}
draft.onkeydown=e=>{
  if(e.key!=='Enter'||e.altKey||e.isComposing||e.keyCode===229)return;
  if(draft.readOnly){e.preventDefault();return}
  if(e.shiftKey)return continueList(draft,e);
  e.preventDefault();
  if(!e.repeat&&hasDraft(item(active))&&!el('send').disabled)el('send').click();
};
function hasDraft(st){return !!(draft.value.trim()||st.images.length||st.files.length)}
function payload(entry){
  return {replies:entry.replies,queueKey:entry.key,text:entry.text,paths:entry.files.map(f=>f.path),images:entry.images.map(x=>x.url)};
}
function start(id,st,entry){
  st.outcome='';
  st.sending=entry;st.advance=false;
  st.busy=true;st.turnId=null;st.waiting=true;st.activity='Connecting…';st.note='';st.scroll=null;
  st.started=Date.now();st.markedOnly=false;
  tell('send',{id,mode:st.mode,model:st.model,effort:st.effort,reviewer:supports(id,'approvals')?st.reviewer:undefined,...payload(entry)});
}
function pause(st){
  st.advance=false;
  for(const q of st.queue)q.paused=true;
}
function saveQueue(id,st,added){
  // Only transfer screenshots once, even when the user edits or reorders a row.
  tell('queue',{id,rows:st.queue.map(q=>({key:q.key,text:q.text,editing:q.editing,cwd:q.cwd,
    files:q.files,images:q===added?q.images:undefined,missing:q.missing}))});
}
function resetTurn(st){
  st.started=st.turnId=st.pending=st.sending=null;
  st.busy=st.waiting=false;st.activity='';st.outputs?.clear();
}
function renderQueue(st){
  const list=el('queue');
  list.hidden=!st.queue.length||el('composer').hidden;
  list.replaceChildren();
  for(const q of st.queue){
    const row=node('div','queued');
    const label=[q.missing&&('Reattach '+q.missing+' item(s) · click to edit'),q.text,...q.files.map(f=>f.name),q.images.length&&('📷 '+q.images.length)].filter(Boolean).join(' · ');
    const pending=q===st.steering||q===st.sending;
    const edit=button((q.paused?'Paused · ':'')+label,'Return to empty composer · '+label,()=>{
      st.queue.splice(st.queue.indexOf(q),1);
      draft.value=q.text;setDraft(active,q.text);st.images=q.images;st.files=q.files;
      if(q.missing)st.note='Reattach '+q.missing+' item(s) before sending.';
      saveQueue(active,st);
      previews(st);controls();draft.focus();
    },'summary');
    edit.disabled=!!(pending||hasDraft(st)||st.files.length||st.pasting||st.waiting||st.listening);
    const action=button(pending?'Sending…':st.busy?'↪ Steer':'↑ Send',st.busy?'Steer current turn':'Send now',()=>{
      if(st.busy){
        st.steering=q;q.turnId=st.turnId;st.note='';st.scroll=null;
        tell('steer',{id:active,turnId:q.turnId,...payload(q)});
      }else start(active,st,q);
      strip();controls();
    });
    action.hidden=st.busy&&!supports(active,'steer');
    action.disabled=!!(q.missing||draft.disabled||st.steering||st.waiting||st.listening||(st.busy&&!st.turnId));
    const remove=button('','Remove queued follow-up',()=>{
      st.queue.splice(st.queue.indexOf(q),1);
      for(const f of q.files)tell('remove',{id:active,path:f.path});
      saveQueue(active,st);
      controls();
    },'remove');
    remove.disabled=pending;
    row.append(edit,action,remove);
    const revise=button('✎','Edit queued message',()=>{
      q.editing??=q.text;
      const field=node('textarea','inlineEdit');field.value=q.editing;
      field.oninput=e=>{typedBullet(field,e);q.editing=field.value;saveQueue(active,st)};
      const cancel=()=>{delete q.editing;saveQueue(active,st);controls()};
      field.setAttribute('aria-label','Queued message');
      const commit=()=>{
        if(!field.value.trim()&&!q.images.length&&!q.files.length)return;
        q.text=field.value;cancel();
      };
      field.onkeydown=e=>{
        if(e.key==='Escape')cancel();
        if(e.key!=='Enter'||e.isComposing||e.keyCode===229||e.altKey)return;
        if(e.shiftKey)return continueList(field,e);
        e.preventDefault();commit();
      };
      row.replaceChildren(field,button('Save','Save edit',commit),button('×','Cancel edit',cancel));
      if(row.isConnected)field.focus();
    });
    revise.disabled=pending||!!q.missing;row.append(revise);
    if(st.queue.length>1){
      for(const offset of [-1,1]){
        const index=st.queue.indexOf(q),target=index+offset;
        const move=button(offset<0?'↑':'↓',offset<0?'Move up':'Move down',()=>{
          st.queue.splice(index,1);st.queue.splice(target,0,q);saveQueue(active,st);controls();
        });
        move.disabled=pending||!st.queue[target];row.append(move);
      }
    }
    list.append(row);
    if(q.editing!==undefined){
      const previouslyFocused=document.activeElement===draft;
      revise.onclick();if(previouslyFocused)draft.focus();
    }
  }
}
el('send').onclick=()=>{
  const st=item(active);
  if(el('send').disabled)return;
  const shortcut=draft.value.trim().slice(1).toLowerCase();
  if(!st.busy&&draft.value.startsWith('/')&&Object.hasOwn(shortcuts,shortcut)&&available(shortcut)){
    runShortcut(shortcut);return;
  }
  toggleSettings(false);
  if(!hasDraft(st)){
    if(st.busy){pause(st);tell('stop',{id:active})}
    return;
  }
  const entry={text:draft.value,files:st.files,images:st.images};
  if(st.busy){
    entry.cwd=chats.get(active).cwd;entry.key=crypto.randomUUID();
    st.queue.push(entry);saveQueue(active,st,entry);
    draft.value='';setDraft(active,'');st.files=[];st.images=[];previews(st);controls();
    el('queue').scrollTop=el('queue').scrollHeight;draft.focus();
  }else{start(active,st,entry);strip();controls();log.scrollTop=log.scrollHeight}
};
window.addEventListener('message',e=>{
  const m=e.data,id=m.id;
  if(m.type==='selectChat'){openTab(id);return}
  if(m.type==='owners'){owners=new Map(m.entries);owner();strip();return}
  if(m.type==='created'){
    chats.set(m.chat.id,m.chat);
    if(m.draft)setDraft(m.chat.id,m.draft);
    openTab(m.chat.id);return;
  }
  if(m.type==='archiveList'){
    archiveLoading=false;archivedChats=m.items;
    if(m.message)banner(m.message);
    if(picker&&inArchive())results();return;
  }
  if(m.type==='moveError'){banner(m.message);return}
  if(m.type==='moveEnd'){moving.delete(id);if(picker)results();return}
  if(m.type==='moved'){
    if(m.restore)archivedChats=archivedChats.filter(t=>t.id!==id);
    else{
      storeScroll();chats.delete(id);
      tabs=tabs.filter(k=>k!==id);pins=pins.filter(k=>k!==id);
      if(active===id){active=null;picker=true}
      save();
    }
    paint();if(inArchive())fetchArchive();return;
  }
  if(m.type==='usage'||m.type==='offline'){
    if(m.type==='offline')usageByAgent.delete(m.agent);
    else usageByAgent.set(m.agent,m);
    renderUsage();
    if(m.type==='usage')return;
  }
  if(m.type==='models'){
    catalogs.set(m.agent,m.models);
    for(const [id,st] of state){
      if(chats.get(id)?.agent!==m.agent)continue;
      if(!st.customModel){defaults(id,st);continue}
      const model=m.models.find(x=>x.id===st.model);
      if(!model)st.model=undefined;
      if(!model?.efforts.includes(st.effort))st.effort=defaultEffort(model);
    }
    if(!picker&&active){choices();controls()}return;
  }
  if(m.type==='list'){
    el('refresh').title='Refresh saved chats · v'+m.version;
    storeScroll();banner(m.warning||'');
    agents=m.agents;
    chats=new Map(m.items.map(t=>[t.id,t]));
    owners=new Map(m.owners||[]);
    const layout=m.restore||{};
    if(!ready)prefs=m.prefs||{};
    const restoring=k=>chats.has(k)&&(!ready||m.recovered?.includes(chats.get(k).agent));
    for(const k of layout.manualReview||[])if(restoring(k))manualReview.add(k);
    for(const k of layout.autoReview||[])if(restoring(k))autoReview.add(k);
    for(const [k,text] of m.drafts||[])if(restoring(k))item(k).draft=text;
    for(const [k,rows] of m.queues||[])if(restoring(k)){
      const st=item(k);
      st.queue=rows.map(q=>({...q,paused:true}));
      st.note='Restored follow-ups are paused. Check history before sending.';
    }
    if(ready&&m.recovered?.length){
      for(const [saved,current] of [[layout.tabs,tabs],[layout.pins,pins]]){
        saved?.forEach((k,i)=>{if(restoring(k)&&!current.includes(k))current.splice(i,0,k)});
      }
      if(!active&&restoring(layout.active))active=layout.active;
    }
    if(!ready){
      ({tabs=[],pins=[],active=null}=layout);picker=!active;
      for(const token of layout.collapsed||[])collapsed.add(token);
      // Preserve the old grouped A–Z view on upgrade, including folder grouping.
      sort.value=layout.sort==='recent'?'recent':
        layout.collapsed?layout.sort||'groups':prefs.group===''?'title':'groups';
      sort.disabled=false;
    }
    ready=true;
    tabs=tabs.filter(k=>chats.has(k));pins=pins.filter(k=>chats.has(k));
    if(!tabs.includes(active)){active=tabs[0]||null;picker=!active||picker}
    for(const k of m.running||[]){
      const st=item(k);
      if(!st.busy){
        st.busy=true;st.activity='Thinking';st.messages??=[];
        tell('read',{id:k});
      }
    }
    for(const [k,turnId,key,steering] of m.turns||[]){
      const st=item(k);
      st.turnId=turnId;
      if(!turnId){st.waiting=true;st.sending??=st.queue.find(q=>q.key===key)}
      if(steering&&!st.steering){
        st.steering=st.queue.find(q=>q.key===steering);
        if(st.steering)st.steering.turnId=turnId;
      }
    }
      if(m.selectId&&chats.has(m.selectId)){
        if(!tabs.includes(m.selectId))tabs.push(m.selectId);
        active=m.selectId;picker=false;item(active).unread=false;save();
      }else if(m.missing){
        picker=true;banner('This chat was not found in this folder. Check your agent account and refresh the chat list.');
      }
    if(active&&!picker&&!item(active).busy)request(active);
    paint();return;
  }
  if(m.type==='offline'||(m.type==='problem'&&!id)){
    banner(m.message);if(!ready)el('results').textContent='Use ↻ to reconnect.';
    if(m.type==='offline'){
      for(const [key,st] of state){
        if(chats.get(key)?.agent!==m.agent)continue;
        if(st.busy||st.loading||st.advance){
          st.recovering=true;st.note='Connection lost. Refresh and check history before retrying.';
        }
        pause(st);resetTurn(st);st.steering=null;st.loading=false;st.live.clear();
        st.questions=st.questions.filter(q=>q.async);for(const q of st.questions)q.pending=false;st.reviews=[];
      }
      strip();controls();transcript();
    }
    return;
  }
  const st=item(id),shown=id===active&&!picker;
  if(m.type==='snapshot'){
    if(st.busy){
      for(const row of m.messages)if(row.replies)for(const r of row.replies)st.seenQuestions.add(r.questionItemId);
      for(const row of m.messages)if(row.pendingQuestions)addQuestions(id,st,row.questions);
      if(shown)showQuestions(st);
      st.messages=m.messages;st.marks=new Set(m.marks);
      if(shown)transcript();
    }
    return;
  }
  if(m.type==='context'){
    st.context='Context '+Math.round(100*m.used/m.limit)+'%';
    st.tokens=m.used.toLocaleString()+' / '+m.limit.toLocaleString()+' tokens used'+(m.at?' · Last reported '+new Date(m.at).toLocaleString():'');
    if(shown)renderUsage();return;
  }
  if(m.type==='question'||m.type==='answered'){
    if(m.type==='question')st.questions.unshift(m);
    else st.questions=st.questions.filter(q=>q.key!==m.key);
    strip();if(shown){showQuestions(st);updateActivity(st)}return;
  }
  if(m.type==='suggestions'){
    const live=st.live.get(m.item)||{text:m.text||''};
    live.text=m.text;live.time=m.time||live.time||Date.now();live.questions=m.items;
    st.live.set(m.item,live);
    addQuestions(id,st,m.items);strip();
    if(shown){controls();transcript()}return;
  }
  if(m.type==='output'){
    st.outputs??=new Map();
    const run=st.outputs.get(m.item)||{};
    if(m.command)run.command=m.command;
    run.output=((run.output||'')+(m.text||'')).slice(-32000);
    st.outputs.set(m.item,run);
    if(shown)updateActivity(st);
    return;
  }
  if(m.type==='workspaceEnd'){
    st.restartWarning=m.restartFolder?{cwd:m.restartFolder,message:m.message}:null;
    st.changing=false;st.note=m.message||'';
    if(m.folder&&chats.has(id))Object.assign(chats.get(id),m.folder);
    if(shown){controls();if(m.folder&&!draft.disabled)draft.focus()}
    return;
  }
  if(m.type==='review'||m.type==='reviewClosed'){
    if(m.type==='review')st.reviews.push(m);
    else st.reviews=st.reviews.filter(r=>r.key!==m.key);
    strip();if(shown)showReview(st);return;
  }
  if(m.type==='attachments'){
    const reserved=new Set(st.queue.flatMap(q=>q.files.map(f=>f.path)));
    st.files=m.files.filter(f=>!reserved.has(f.path));
    if(shown)controls();return;
  }
  if(m.type==='voice'){
    st.listening=!!m.listening;
    if(st.listening&&!shown){tell('cancelVoice',{id});return}
    if(m.questionKey){
      const [key,i]=m.questionKey,q=st.questions.find(q=>q.key===key);
      if(m.text&&q&&(q.index||0)===i&&!q.pending)q.values[i]=[q.values[i],m.text].filter(Boolean).join(' ');
      el('questions').key=null;
    }else if(m.text)setDraft(id,st.draft+(st.draft&&!/\s$/.test(st.draft)?' ':'')+m.text);
    st.note=m.message||'';
    if(shown){draft.value=st.draft;controls();draft.focus()}
    return;
  }
  if(m.type==='command'){
    const output=st.outputs?.get(m.item);st.outputs?.delete(m.item);
    const last=Array.from(st.live.values()).at(-1);
    const row=last?.count&&!m.failed?last:{command:true,count:0};
    if(row!==last)st.live.set(Symbol(),row);
    (row.runs??=[]).push({command:m.command||output?.command,output:m.output||output?.output,exit:m.exit});
    row.text=m.failed?'Command failed':commandLabel(++row.count);
    st.activity='Thinking';
    if(shown){
      const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      const box=runDetails(row);
      if(row.box)row.box.replaceChildren(...Array.from(box.children));
      else{row.box=box;log.append(box)}
      updateActivity(st);
      if(bottom)log.scrollTop=log.scrollHeight;
    }
    return;
  }
  if(m.type==='delta'){
    st.activity='';
    let live=st.live.get(m.item);
    if(!live){live={text:'',time:Date.now()};st.live.set(m.item,live)}
    live.text+=m.text;
    if(shown&&!live.queued){
      live.queued=true;
      requestAnimationFrame(()=>{
      live.queued=false;
      if(active!==id||picker||st.live.get(m.item)!==live)return;
      const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      if(!live.box)live.box=article(agentName(chats.get(id)),'',[],live.time);
      live.box.replaceChildren();format(live.box,live.text);
      if(!findBar.hidden)findMatches(false);
      updateActivity(st);
      if(bottom)log.scrollTop=log.scrollHeight;
      });
    }
    return;
  }
  if(m.type==='activity'){
    st.activity=m.text;
    if(shown){
      const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      updateActivity(st);if(bottom)log.scrollTop=log.scrollHeight;
    }
    return;
  }
  if(m.type==='problem'){if(st.advance)pause(st);st.readFailed=st.loading;st.loading=false;st.note=m.message}
  if(m.type==='history'){
    if(m.marks)st.marks=new Set(m.marks);
    if(st.busy){st.loading=false;return}
    if(m.folder&&chats.has(id)){Object.assign(chats.get(id),m.folder);if(shown)choices()}
    if(shown&&st.messages)storeScroll();
    const answered=new Set(m.messages.flatMap(row=>(row.replies||[]).map(r=>r.questionItemId)));
    st.questions=st.questions.filter(q=>!q.async||!q.items.some(item=>answered.has(item.id)));
    if(st.recovering){st.recovering=false;st.note='Reconnected. Check history before retrying any unsent messages.'}
    st.loading=false;st.readFailed=false;st.messages=m.messages;st.more=m.more;st.external=m.active;st.live.clear();
    if(st.advance){
      st.advance=false;
      if(st.queue[0]?.cwd!==chats.get(id)?.cwd){pause(st);st.note='Folder changed. Review queued messages before sending.'}
      if(!m.active&&tabs.includes(id)&&chats.get(id)?.local&&st.queue.length&&!st.queue[0].paused&&st.queue[0].editing===undefined)
        start(id,st,st.queue[0]);
    }
  }
  if(m.type==='steerFailed'||m.type==='steered'){
    const q=st.steering;
    if(!q||q.turnId!==m.turnId)return;
    st.steering=null;finishQuestion(st,q,m.type==='steerFailed');
    if(m.type==='steerFailed'){pause(st);st.note=q.request?'Answer delivery failed. Check the history before retrying.':m.message}
    else{
      st.queue=st.queue.filter(entry=>entry!==q);saveQueue(id,st);
      const images=q.images.map(shot=>shot.url);
      if(st.busy&&st.turnId===m.turnId){
        st.live.set(Symbol(),{who:'You',time:Date.now(),images,replies:q.replies,text:[m.text,...m.files.map(f=>f.name)].filter(Boolean).join('\n')});
      }else request(id);
    }
  }
  if(m.type==='sent'){
    st.turnId=m.turnId;
    const entry=st.sending;st.sending=null;
    const images=(entry?.images||[]).map(shot=>shot.url);
    if(chats.has(id))chats.get(id).empty=false;
    if(entry?.request)finishQuestion(st,entry,false);
    else if(st.queue.includes(entry)){st.queue=st.queue.filter(q=>q!==entry);saveQueue(id,st)}
    else{
      st.images=[];st.files=[];
      if(st.draft===m.text)setDraft(id,'');
      if(shown){previews(st);draft.value=st.draft}
    }
    st.waiting=false;st.activity='Thinking';
    st.pending={who:'You',time:Date.now(),images,replies:m.replies,text:[m.text,...(m.files||[]).map(f=>f.name)].join('\n')};
    (st.messages??=[]).push(st.pending);
  }
  if(m.type==='rejected'){
    if(!shown)st.outcome='✕';
    finishQuestion(st,st.sending,true);pause(st);st.sending=null;st.waiting=false;st.busy=false;st.note=m.message;
    if(st.pending&&st.messages?.at(-1)===st.pending)st.messages.pop();st.pending=null;
    if(shown)draft.value=st.draft;
  }
  if(m.type==='notice')st.note=m.text;
  if(m.type==='done'){
    st.outcome=shown?'':m.error||m.status==='failed'?'✕':m.status==='interrupted'?'■':'✓';
    if(m.status==='completed'&&!m.error&&!st.questions.length&&!st.steering&&st.queue.length&&!st.queue[0].paused&&st.queue[0].editing===undefined)st.advance=true;
    else pause(st);
    resetTurn(st);st.unread=!shown;if(m.error)st.note=m.error;
  }
  strip();if(picker)results();
  if(shown){controls();transcript()}
});
tell('ready');
