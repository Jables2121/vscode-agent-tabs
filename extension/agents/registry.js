'use strict';

// Legacy Codex keys stay untouched. Only the client sees native IDs.
class Registry {
  constructor(adapters){
    this.entries=new Map();
    for(const adapter of adapters){
      const {agent}=adapter;
      if(!/^[a-z][a-z0-9_-]*$/.test(agent.id)||this.entries.has(agent.id))throw Error('Invalid or duplicate agent');
      const prefix=agent.id==='codex'?'':agent.id+':';
      const key=id=>{
        if(typeof id!=='string'||!id||(!prefix&&id.includes(':')))throw Error('Invalid chat ID');
        return prefix+id;
      };
      const raw=id=>{
        const native=id.slice(prefix.length);
        if(key(native)!==id)throw Error('Chat belongs to another agent.');
        return native;
      };
      this.entries.set(agent.id,{adapter,agent,key,raw,models:[],epoch:0});
    }
    this.all=[...this.entries.values()];
  }
  get(id){
    const entry=this.entries.get(id);
    if(!entry)throw Error('That agent is unavailable.');
    return entry;
  }
  agentId(id){return id.includes(':')?id.split(':',1)[0]:'codex'}
  owner(id){return this.get(this.agentId(id))}
}

class Session {
  constructor(entry,vscode,cwd,event,disconnect){
    this.entry=entry;
    const emit=(method,p={})=>{
      if(this.current)return event(entry,method,p.threadId==null?p:{...p,threadId:entry.key(p.threadId)});
    };
    this.client=new entry.adapter.Client(vscode,cwd,emit,e=>{
      if(this.current)disconnect(entry,e);
    });
  }
  get current(){return this.entry.connection===this}
  get dead(){return this.client.dead}
  get pending(){return this.client.pending}
  close(){return this.client.close()}
  dispose(){this.client.dispose()}
  raw(id){
    if(!this.current||this.dead)throw Error('Connection changed. Try again.');
    return this.entry.raw(id);
  }
  scope(t){return {...t,id:this.entry.key(t.id),agent:this.entry.agent.id}}
  async chats(archived=false){return (await this.client.chats(archived)).map(t=>this.scope(t))}
  async scoped(request){
    const res=await request;
    if(!this.current||this.dead)throw Error('Connection changed. Try again.');
    return this.scope(res);
  }
  read(id){return this.scoped(this.client.read(this.raw(id)))}
  resume(params){return this.scoped(this.client.resume({...params,threadId:this.raw(params.threadId)}))}
  create(params,source){return this.scoped(this.client.create(params,source&&this.raw(source)))}
  history(id,n){return this.client.history(this.raw(id),n)}
  exportPage(id,cursor){return this.client.exportPage(this.raw(id),cursor)}
  archive(id,restore){return this.client.archive(this.raw(id),restore)}
  rename(id,name){return this.client.rename(this.raw(id),name)}
  start(id,...args){return this.client.start(this.raw(id),...args)}
  steer(id,...args){return this.client.steer(this.raw(id),...args)}
  interrupt(id,turnId){return this.client.interrupt(this.raw(id),turnId)}
}
module.exports={Registry,Session};
