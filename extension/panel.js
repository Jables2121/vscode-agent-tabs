'use strict';
const api=acquireVsCodeApi();
const el=id=>document.getElementById(id);
const tell=(type,data={})=>api.postMessage({type,...data});
const state=new Map();
let chats=new Map(),tabs=[],pins=[],active=null,picker=true,ready=false;
const log=el('log'),draft=el('draft');
function item(id){
  if(!state.has(id))state.set(id,{draft:'',messages:null,live:new Map(),note:'',activity:'',busy:false,scroll:null});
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
function save(){tell('layout',{tabs,pins,active})}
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
  if(!item(id).draft)state.delete(id);
  save();paint();
}
function pin(id){
  pins=pins.includes(id)?pins.filter(x=>x!==id):[id,...pins];
  save();if(picker)results();else controls();
}
function strip(){
  const bar=el('tabs');bar.replaceChildren();el('picker').classList.toggle('active',picker);
  for(const id of tabs){
    const t=chats.get(id),st=item(id);if(!t)continue;
    const box=node('div','tab'+(id===active&&!picker?' active':''));
    const b=button((st.busy?'◌ ':st.unread?'● ':'')+t.title,t.title,()=>openTab(id));
    const close=button('×','Close '+t.title,()=>closeTab(id),'close');close.disabled=st.busy;
    box.append(b,close);bar.append(box);
    if(id===active&&!picker)box.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}
function results(){
  const area=el('results');area.replaceChildren();
  const q=el('search').value.trim().toLowerCase();
  const filtered=[...chats.values()].filter(t=>(el('scope').value==='all'||t.local)&&(t.title+' '+t.cwd).toLowerCase().includes(q));
  for(const pinned of [true,false]){
    const group=filtered.filter(t=>pins.includes(t.id)===pinned);
    if(!group.length)continue;
    area.append(node('div','group',(pinned?'Pinned':'Recent')+'  ·  '+group.length));
    for(const t of group){
      const row=node('div','row'+(tabs.includes(t.id)?' open':''));
      const b=button('',t.title+' — '+t.cwd,()=>openTab(t.id),'entry');
      const dt=t.updated?new Date(t.updated*1000).toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
      const name=t.cwd.split(/[\\/]/).filter(Boolean).pop()||'Local';
      b.append(node('span','title',(item(t.id).busy?'◌ ':'')+t.title),node('span','sub',name+'  ·  '+dt));
      row.append(b,button(pinned?'★':'☆',(pinned?'Unpin ':'Pin ')+t.title,()=>pin(t.id),'star'+(pinned?' pinned':'')));
      area.append(row);
    }
  }
  if(!filtered.length)area.append(node('p','sub',chats.size?'No matching chats.':'No local Codex chats found. Refresh after opening a chat in Codex.'));
}
function controls(){
  if(!active||picker)return;
  const t=chats.get(active),st=item(active);
  el('folder').textContent=t.cwd;el('folder').title=t.cwd;
  el('pin').textContent=pins.includes(active)?'★ Pinned':'☆ Pin';
  el('official').disabled=st.busy;
  const locked=!t.local||t.provider!=='openai'||st.external;
  const note=st.note||(!t.local?'Open this folder in VS Code to reply here.':st.external?'This thread is active. Refresh when it finishes.':t.provider!=='openai'?'Only ChatGPT-backed replies are enabled.':'');
  el('notice').hidden=!note;el('notice').textContent=note;
  draft.disabled=!!locked||st.messages===null||st.readFailed;
  el('send').textContent=st.busy?'Stop':'Send';
  el('send').disabled=st.busy?st.waiting:draft.disabled||!draft.value.trim();
  el('status').textContent=st.busy?st.activity:locked?'Read only':'Codex  ·  Ctrl+Enter to send';
}
function format(box,text){
  // Render only text nodes and a few safe Markdown elements. No remote resources or HTML.
  const fence=String.fromCharCode(96).repeat(3);
  String(text).split(fence).forEach((part,i)=>{
    if(i%2){box.append(node('pre','',part.replace(/^[\w.+#-]*\r?\n/,'').trimEnd()));return}
    for(const token of part.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g)){
      if(token.startsWith('**')&&token.endsWith('**')&&token.length>4)box.append(node('strong','',token.slice(2,-2)));
      else if(token.charCodeAt(0)===96&&token.charCodeAt(token.length-1)===96&&token.length>2)box.append(node('code','',token.slice(1,-1)));
      else box.append(document.createTextNode(token));
    }
  });
}
function article(who,text){
  const box=node('article',who.toLowerCase());
  if(who!=='You')box.append(node('span','tag',who));
  format(box,text);log.append(box);return box;
}
function transcript(){
  if(!active||picker)return;
  const st=item(active);
  log.replaceChildren();
  if(st.more)log.append(button('Load earlier messages','Load earlier messages',()=>{
    st.oldHeight=log.scrollHeight;request(active,true);
  }));
  if(st.messages===null)log.append(node('p','sub',st.note?'Unable to load messages.':'Loading conversation…'));
  for(const m of st.messages||[])article(m.who,m.text);
  for(const live of st.live.values())live.box=article('Codex',live.text);
  log.scrollTop=st.scroll??log.scrollHeight;
  if(st.oldHeight){log.scrollTop=log.scrollHeight-st.oldHeight;delete st.oldHeight}
}
function paint(){
  strip();el('library').hidden=!picker;el('conversation').hidden=picker;
  if(picker){results();return}
  draft.value=item(active).draft;controls();transcript();
}
el('picker').onclick=()=>{storeScroll();picker=!picker||!active;paint();if(picker)el('search').focus()};
el('refresh').onclick=()=>{banner('');tell('refresh')};
el('scope').onchange=results;el('search').oninput=results;
el('pin').onclick=()=>pin(active);
el('official').onclick=()=>tell('official',{id:active});
draft.oninput=()=>{item(active).draft=draft.value;controls()};
draft.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();if(!item(active).busy)el('send').click()}};
el('send').onclick=()=>{
  const st=item(active);
  if(st.busy){tell('stop',{id:active});return}
  if(!draft.value.trim())return;
  st.busy=true;st.waiting=true;st.activity='Connecting…';st.note='';st.scroll=null;
  tell('send',{id:active,text:draft.value});strip();controls();
};
window.addEventListener('message',e=>{
  const m=e.data,id=m.id;
  if(m.type==='list'){
    storeScroll();banner('');
    chats=new Map(m.items.map(t=>[t.id,t]));
    if(!ready&&m.restore){({tabs=[],pins=[],active=null}=m.restore);picker=!active}
    ready=true;
    tabs=tabs.filter(k=>chats.has(k));pins=pins.filter(k=>chats.has(k));
    if(!tabs.includes(active)){active=tabs[0]||null;picker=!active||picker}
    for(const k of m.running||[])item(k).busy=true;
    if(active&&!picker&&!item(active).busy)request(active);
    paint();return;
  }
  if(m.type==='offline'||(m.type==='problem'&&!id)){
    banner(m.message);if(!ready)el('results').textContent='Use ↻ to reconnect.';
    if(m.type==='offline'){for(const st of state.values()){st.busy=false;st.loading=false;st.waiting=false}strip();controls()}
    return;
  }
  const st=item(id),shown=id===active&&!picker;
  if(m.type==='delta'){
    let live=st.live.get(m.item);
    if(!live){live={text:''};st.live.set(m.item,live)}
    live.text+=m.text;
    if(shown){
      const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48;
      if(!live.box)live.box=article('Codex','');
      live.box.append(document.createTextNode(m.text));
      if(bottom)log.scrollTop=log.scrollHeight;
    }
    return;
  }
  if(m.type==='activity'){st.activity=m.text;st.waiting=false;if(shown)controls();return}
  if(m.type==='problem'){st.readFailed=st.loading;st.loading=false;st.note=m.message}
  if(m.type==='history'){
    if(st.busy){st.loading=false;return}
    if(shown&&st.messages)storeScroll();
    st.loading=false;st.readFailed=false;st.messages=m.messages;st.more=m.more;st.external=m.active;st.live.clear();
  }
  if(m.type==='sent'){
    st.waiting=false;st.activity='Working…';st.pending={who:'You',text:m.text};st.messages.push(st.pending);
    if(st.draft===m.text)st.draft='';
    if(shown)draft.value=st.draft;
  }
  if(m.type==='rejected'){
    st.waiting=false;st.busy=false;st.note=m.message;
    if(!st.draft)st.draft=m.text;
    if(st.pending&&st.messages?.at(-1)===st.pending)st.messages.pop();st.pending=null;
    if(shown)draft.value=st.draft;
  }
  if(m.type==='notice')st.note=m.text;
  if(m.type==='done'){st.pending=null;st.busy=false;st.waiting=false;st.unread=!shown;if(m.error)st.note=m.error}
  strip();if(picker)results();
  if(shown){controls();transcript()}
});
tell('ready');
