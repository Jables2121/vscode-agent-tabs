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
let models=[];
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
for(const [id,reviewer] of [['ask','user'],['auto','auto_review']]){
  el(id).onclick=()=>{
    if(reviewer==='auto_review')autoReview.add(active);else autoReview.delete(active);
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
function labels(s){return s==='xhigh'?'Extra high':s.charAt(0).toUpperCase()+s.slice(1)}
function fill(select,values,value){
  select.replaceChildren();
  for(const [id,label] of values){
    const option=node('option','',label);option.value=id;select.append(option);
  }
  select.value=value;
}
function choices(){
  if(!active)return;
  const st=item(active),selected=models.find(x=>x.id===st.model);
  const current=chats.get(active)?.model;
  const match=models.find(x=>x.id===current);
  const resolved=selected||match||models.find(x=>x.isDefault)||models[0];
  const name=match?.name||current||'Chat default';
  fill(model,[['','Use chat setting'],...models.map(x=>[x.id,x.name])],selected?.id||'');
  const levels=resolved?.efforts||[];
  effort.replaceChildren();
  if(!selected&&!match&&resolved)effort.append(node('small','','Selecting a level uses '+resolved.name));
  if(!levels.length)effort.append(node('small','','No adjustable reasoning levels for this model.'));
  for(const level of levels){
    const b=button(labels(level),labels(level),()=>{
      st.model=resolved.id;st.effort=level;choices();menu();choice.focus();
    });
    b.setAttribute('aria-pressed',String(st.effort===level));effort.append(b);
  }
  choice.textContent=selected?selected.name+(st.effort?' · '+labels(st.effort):''):name;
  choice.title=models.length?'Choose model and reasoning for this chat':'Models unavailable. Refresh to retry.';
  choice.disabled=!models.length||st.busy;
  if(choice.disabled)toggleSettings(false);
}
model.onchange=()=>{
  const st=item(active),m=models.find(x=>x.id===model.value);
  st.model=m?.id;st.effort=m?.efforts.includes(m.default)?m.default:m?.efforts[0];choices();
};
document.onclick=e=>{if(!menus.some(([a,b])=>el(a).contains(e.target)||el(b).contains(e.target)))menu()};
const tabMenu=el('tabMenu');
document.onpointerdown=e=>{if(!tabMenu.contains(e.target))tabMenu.hidden=true};
document.onkeydown=e=>{
  if(e.key==='Escape'){
    menu();tabMenu.hidden=true;
    if(!findBar.hidden)closeFind();
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!picker&&!viewer.open){
    e.preventDefault();findBar.hidden=false;query.focus();query.select();findMatches();
  }
};
function setDraft(id,text){
  const st=item(id);
  if(st.draft===text)return;
  st.draft=text;tell('draft',{id,text});
}
function item(id){
  if(!state.has(id))state.set(id,{queue:[],draft:'',files:[],images:[],reviews:[],reviewer:autoReview.has(id)?'auto_review':'user',messages:null,live:new Map(),note:'',activity:'',busy:false,scroll:null});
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
function save(){tell('layout',{tabs,pins,active,autoReview:[...autoReview],sort:sort.value})}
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
  active=id;picker=false;item(id).unread=false;
  save();request(id);paint();if(!draft.disabled)draft.focus();
}
function closeTab(id){
  if(item(id).busy)return;
  const idx=tabs.indexOf(id);tabs=tabs.filter(x=>x!==id);
  if(id===active){active=tabs[idx]||tabs.at(-1)||null;picker=!active||picker;if(active)request(active)}
  if(item(id).listening)tell('cancelVoice',{id});
  if(!item(id).queue.length&&!item(id).draft&&!item(id).files.length&&!item(id).images.length&&!item(id).pasting)state.delete(id);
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
    add('Rename…',()=>tell('rename',{id}));
    add(pins.includes(id)?'Unpin':'Pin',()=>pin(id));
    add('Archive…',()=>tell('archive',{id}),st.busy||!!st.listening);
    add('Close',()=>closeTab(id),st.busy);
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
    const b=button((st.reviews.length?'⚠ ':st.busy?'◌ ':st.unread?'● ':'')+t.title,t.title,()=>openTab(id));
    const close=button('×','Close '+t.title,()=>closeTab(id),'close');close.disabled=st.busy;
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
  const alphabetical=sort.value==='title';
  if(alphabetical)filtered.sort((a,b)=>titles.compare(a.title,b.title));
  for(const pinned of [true,false]){
    const group=filtered.filter(t=>pins.includes(t.id)===pinned);
    if(!group.length)continue;
    area.append(node('div','group',(pinned?'Pinned':alphabetical?'A–Z':'Recent')+'  ·  '+group.length));
    for(const t of group){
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
      b.append(node('span','title',(item(t.id).busy?'◌ ':'')+t.title),node('span','sub',name+'  ·  '+dt));
      row.append(b);
      if(!archived)row.append(button(pinned?'★':'☆',(pinned?'Unpin ':'Pin ')+t.title,()=>pin(t.id),'star'+(pinned?' pinned':'')));
      const label=archived?'Restore':'Archive';
      const action=button(moving.has(t.id)?'…':label,label+' '+t.title,()=>{
        banner('');moving.add(t.id);results();tell(archived?'restore':'archive',{id:t.id});
      },'archiveAction');
      action.disabled=moving.has(t.id)||item(t.id).busy||!!item(t.id).listening;
      row.append(action);
      area.append(row);
    }
  }
  if(!filtered.length)area.append(node('p','sub',source.length?'No matching chats.':archived?'No archived chats.':'No local Codex chats found. Refresh after opening a chat in Codex.'));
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
function controls(){
  if(!active||picker)return;
  const t=chats.get(active),st=item(active);
  const folder=displayFolder(t.cwd);
  const extra=(t.roots||[]).filter(root=>root!==t.cwd);
  el('folder').textContent=folder+(extra.length?' +'+extra.length:'');
  el('folder').title=['Change chat workspace',folder,...extra.map(displayFolder)].join('\n');
  el('folder').disabled=!!(st.busy||st.external||st.listening||st.changing||t.provider!=='openai');
  el('pin').textContent=pins.includes(active)?'★ Pinned':'☆ Pin';
  el('official').disabled=st.busy;
  showReview(st);
  const locked=!st.busy&&(!t.local||t.provider!=='openai'||!!st.external);
  el('locked').hidden=!locked;
  el('weekly').hidden=el('composer').hidden=locked;
  if(locked){
    menu();
    if(st.listening)tell('cancelVoice',{id:active});
    const action=el('lockAction');
    const open=!t.local&&t.cwd;
    el('lockTitle').textContent=!t.local?'This chat belongs to another workspace':
      st.external?'This chat is active elsewhere':'This chat is read-only';
    el('lockDetail').textContent=open?'To reply, open '+folder:
      !t.local?'The original folder is unavailable.':st.external?'Wait for the current turn to finish, then retry.':'Replies require an OpenAI chat.';
    action.textContent=open?'Open folder':'Retry';
    action.title=open?'Open '+folder+' in a new VS Code window':'Refresh this chat';
    action.onclick=()=>open?tell('openFolder',{id:t.id}):el('refresh').click();
  }
  const note=st.note;
  el('notice').hidden=!note;el('notice').textContent=note;
  draft.disabled=!!locked||st.messages===null||st.readFailed||!!st.changing;
  const content=hasDraft(st),stop=st.busy&&!content;
  const send=el('send');
  send.className=stop?'stop':'';
  send.textContent=stop?'':'↑';
  send.title=stop?'Stop':st.busy?'Queue follow-up (Enter)':'Send (Enter) · Shift+Enter for a new line';
  send.setAttribute('aria-label',send.title);
  choice.disabled=st.busy||!models.length;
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
          if(t.lang)block.append(node('div','language',t.lang.split(/\s/)[0]));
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
        case 'link':{
          let link=parent;
          if(/^https?:\/\//i.test(t.href)){
            link=add('a');link.href=t.href;link.title=t.href;link.rel='noopener noreferrer';
          }else if(!/^(?:[a-z][\w+.-]*:|[\\/]{2}|#)/i.test(t.href)){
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
  const text=st.busy?st.activity:'';
  if(activity.textContent!==text)activity.textContent=text;
  if(log.lastElementChild!==activity)log.append(activity);
}
function commandLabel(n){return 'Ran '+n+(n===1?' command':' commands')}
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
    if(step.commands){body.append(node('div','commands',commandLabel(step.commands)));continue}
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
function article(who,text,images=[],time){
  const box=node('article',who.toLowerCase());
  if(time){
    const date=new Date(typeof time==='number'&&time<1e12?time*1000:time);
    if(Number.isFinite(date.valueOf()))box.title=date.toLocaleString();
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
    if(text.trim())box.append(node('div','caption',text));
    log.append(box);return box;
  }
  if(!['You','Codex'].includes(who))box.append(node('span','tag',who));
  if(who==='You'||who==='Changes')box.append(document.createTextNode(text));else format(box,text);
  if(who==='Codex'&&text){
    box.append(button('','Copy response',()=>tell('copy',{id:active,text}),'copyReply'));
  }
  log.append(box);return box;
}
function transcript(){
  if(!active||picker)return;
  const st=item(active);
  log.replaceChildren();
  if(st.more)log.append(button('Load earlier messages','Load earlier messages',()=>{
    st.oldHeight=log.scrollHeight;request(active,true);
  }));
  if(st.messages===null)log.append(node('p','sub',st.note?'Unable to load messages.':'Loading conversation…'));
  for(const m of st.messages||[]){
    if(m.who==='Work')workRow(m);
    else if(m.who==='Changes'&&m.files?.length)editCard(m.files);
    else article(m.who,m.text,m.images,m.time);
  }
  for(const live of st.live.values()){
    if(live.command){live.box=node('div','commands',live.text);log.append(live.box)}
    else live.box=article(live.who||'Codex',live.text,live.images,live.time);
  }
  updateActivity(st);
  log.scrollTop=st.scroll??log.scrollHeight;
  if(st.oldHeight){log.scrollTop=log.scrollHeight-st.oldHeight;delete st.oldHeight}
  updateJump();findMatches(false);
}
function paint(){
  if(picker&&!findBar.hidden)closeFind();
  for(const [id,st] of state)if(st.listening&&(picker||active!==id))tell('cancelVoice',{id});
  toggleSettings(false);
  strip();el('library').hidden=!picker;el('conversation').hidden=el('composer').hidden=picker;
  if(picker){el('queue').hidden=true;el('weekly').hidden=false;el('locked').hidden=true;results();return}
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
draft.oninput=()=>{setDraft(active,draft.value);controls()};
// Keep the newest line visible when the growing composer reaches its height limit.
if(typeof ResizeObserver!=='undefined'){
  new ResizeObserver(()=>{
    if(active&&!picker&&item(active).scroll===null&&findBar.hidden)log.scrollTop=log.scrollHeight;
  }).observe(draft);
}
draft.onkeydown=e=>{
  if(e.key!=='Enter'||e.shiftKey||e.altKey||e.isComposing||e.keyCode===229)return;
  e.preventDefault();
  if(!e.repeat&&hasDraft(item(active))&&!el('send').disabled)el('send').click();
};
function hasDraft(st){return !!(draft.value.trim()||st.images.length||st.files.length)}
function payload(entry){
  return {text:entry.text,paths:entry.files.map(f=>f.path),images:entry.images.map(x=>x.url)};
}
function start(id,st,entry){
  st.sending=entry;st.advance=false;
  st.busy=true;st.turnId=null;st.waiting=true;st.activity='Connecting…';st.note='';st.scroll=null;
  tell('send',{id,model:st.model,effort:st.effort,reviewer:st.reviewer,...payload(entry)});
}
function pause(st){
  st.advance=false;
  for(const q of st.queue)q.paused=true;
}
function renderQueue(st){
  const list=el('queue');
  list.hidden=!st.queue.length||el('composer').hidden;
  list.replaceChildren();
  for(const q of st.queue){
    const row=node('div','queued');
    const label=[q.text,...q.files.map(f=>f.name),q.images.length&&('📷 '+q.images.length)].filter(Boolean).join(' · ');
    const pending=q===st.steering||q===st.sending;
    const edit=button((q.paused?'Paused · ':'')+label,'Return to empty composer · '+label,()=>{
      st.queue.splice(st.queue.indexOf(q),1);
      draft.value=q.text;setDraft(active,q.text);st.images=q.images;st.files=q.files;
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
    action.disabled=!!(draft.disabled||st.steering||st.waiting||st.listening||(st.busy&&!st.turnId));
    const remove=button('','Remove queued follow-up',()=>{
      st.queue.splice(st.queue.indexOf(q),1);
      for(const f of q.files)tell('remove',{id:active,path:f.path});
      controls();
    },'remove');
    remove.disabled=pending;
    row.append(edit,action,remove);
    if(st.queue.length>1){
      const first=button('↑','Move to front',()=>{
        st.queue.splice(st.queue.indexOf(q),1);st.queue.unshift(q);controls();
      });
      first.disabled=pending||q===st.queue[0];row.append(first);
    }
    list.append(row);
  }
}
el('send').onclick=()=>{
  const st=item(active);
  if(el('send').disabled)return;
  toggleSettings(false);
  if(!hasDraft(st)){
    if(st.busy){pause(st);tell('stop',{id:active})}
    return;
  }
  const entry={text:draft.value,files:st.files,images:st.images};
  if(st.busy){
    st.queue.push(entry);
    draft.value='';setDraft(active,'');st.files=[];st.images=[];previews(st);controls();
    el('queue').scrollTop=el('queue').scrollHeight;draft.focus();
  }else{start(active,st,entry);strip();controls();log.scrollTop=log.scrollHeight}
};
window.addEventListener('message',e=>{
  const m=e.data,id=m.id;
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
    const valid=Number.isFinite(m.remaining);
    el('remaining').textContent=valid?m.remaining+'% remaining':'Usage unavailable';
    const date=new Date(m.reset*1000);
    el('reset').textContent=valid&&m.reset&&Number.isFinite(date.valueOf())?'Resets '+date.toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
    if(m.type==='usage')return;
  }
  if(m.type==='models'){
    models=m.models;
    for(const st of state.values()){
      const m=models.find(x=>x.id===st.model);
      if(!m||(st.effort&&!m.efforts.includes(st.effort)))st.model=st.effort=undefined;
    }
    if(!picker)choices();return;
  }
  if(m.type==='list'){
    el('refresh').title='Refresh saved chats · v'+m.version;
    storeScroll();banner('');
    chats=new Map(m.items.map(t=>[t.id,t]));
    if(!ready){
      const layout=m.restore||{};
        for(const k of layout.autoReview||[])if(chats.has(k))autoReview.add(k);
        for(const [k,text] of m.drafts||[])if(chats.has(k))item(k).draft=text;
      ({tabs=[],pins=[],active=null}=layout);picker=!active;
      sort.value=layout.sort==='recent'?'recent':'title';sort.disabled=false;
    }
    ready=true;
    tabs=tabs.filter(k=>chats.has(k));pins=pins.filter(k=>chats.has(k));
    if(!tabs.includes(active)){active=tabs[0]||null;picker=!active||picker}
    for(const k of m.running||[])item(k).busy=true;
    for(const [k,turnId] of m.turns||[])item(k).turnId=turnId;
      if(m.selectId&&chats.has(m.selectId)){
        if(!tabs.includes(m.selectId))tabs.push(m.selectId);
        active=m.selectId;picker=false;item(active).unread=false;save();
      }else if(m.missing){
        picker=true;banner('This chat was not found in this folder. Check your Codex account and refresh the chat list.');
      }
    if(active&&!picker&&!item(active).busy)request(active);
    paint();return;
  }
  if(m.type==='offline'||(m.type==='problem'&&!id)){
    banner(m.message);if(!ready)el('results').textContent='Use ↻ to reconnect.';
    if(m.type==='offline'){for(const st of state.values()){pause(st);st.sending=null;st.busy=false;st.loading=false;st.waiting=false;st.turnId=st.steering=null}strip();controls()}
    return;
  }
  const st=item(id),shown=id===active&&!picker;
  if(m.type==='workspaceEnd'){
    st.changing=false;st.note=m.message||'';
    if(shown)controls();return;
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
    if(m.text)setDraft(id,st.draft+(st.draft&&!/\s$/.test(st.draft)?' ':'')+m.text);
    st.note=m.message||'';
    if(shown){draft.value=st.draft;controls();draft.focus()}
    return;
  }
  if(m.type==='command'){
    const last=Array.from(st.live.values()).at(-1);
    const row=last?.count&&!m.failed?last:{command:true,count:0};
    if(row!==last)st.live.set(Symbol(),row);
    row.text=m.failed?'Command failed':commandLabel(++row.count);
    st.activity='Thinking';
    if(shown){
      const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      if(!row.box){row.box=node('div','commands');log.append(row.box)}
      row.box.textContent=row.text;updateActivity(st);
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
      if(!live.box)live.box=article('Codex','',[],live.time);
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
    if(st.busy){st.loading=false;return}
    if(m.folder&&chats.has(id))Object.assign(chats.get(id),m.folder);
    if(shown&&st.messages)storeScroll();
    st.loading=false;st.readFailed=false;st.messages=m.messages;st.more=m.more;st.external=m.active;st.live.clear();
    if(st.advance){
      st.advance=false;
      if(!m.active&&tabs.includes(id)&&chats.get(id)?.local&&st.queue.length&&!st.queue[0].paused)
        start(id,st,st.queue[0]);
    }
  }
  if(m.type==='steerFailed'||m.type==='steered'){
    const q=st.steering;
    if(!q||q.turnId!==m.turnId)return;
    st.steering=null;
    if(m.type==='steerFailed'){pause(st);st.note=m.message}
    else{
      st.queue=st.queue.filter(entry=>entry!==q);
      const images=q.images.map(shot=>shot.url);
      if(st.busy&&st.turnId===m.turnId){
        st.live.set(Symbol(),{who:'You',time:Date.now(),images,text:[m.text,...m.files.map(f=>f.name)].filter(Boolean).join('\n')});
      }else request(id);
    }
  }
  if(m.type==='sent'){
    st.turnId=m.turnId;
    const entry=st.sending;st.sending=null;
    const images=(entry?.images||[]).map(shot=>shot.url);
    if(st.queue.includes(entry))st.queue=st.queue.filter(q=>q!==entry);
    else{
      st.images=[];st.files=[];
      if(st.draft===m.text)setDraft(id,'');
      if(shown){previews(st);draft.value=st.draft}
    }
    st.waiting=false;st.activity='Thinking';
    st.pending={who:'You',time:Date.now(),images,text:[m.text,...(m.files||[]).map(f=>f.name)].join('\n')};
    st.messages.push(st.pending);
  }
  if(m.type==='rejected'){
    pause(st);st.sending=null;st.waiting=false;st.busy=false;st.note=m.message;
    if(st.pending&&st.messages?.at(-1)===st.pending)st.messages.pop();st.pending=null;
    if(shown)draft.value=st.draft;
  }
  if(m.type==='notice')st.note=m.text;
  if(m.type==='done'){
    if(m.status==='completed'&&!m.error&&!st.steering&&st.queue.length&&!st.queue[0].paused)st.advance=true;
    else pause(st);
    st.turnId=null;st.pending=null;st.busy=false;st.waiting=false;st.unread=!shown;if(m.error)st.note=m.error;
  }
  strip();if(picker)results();
  if(shown){controls();transcript()}
});
tell('ready');
