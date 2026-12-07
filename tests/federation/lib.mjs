export const P={alice:18191,bob:18192,chloe:18193};
export const ok=(c,m)=>{console.log((c?'OK   ':'FAIL ')+m)};
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function until(f,ms=30000){const t=Date.now();for(;;){try{const v=await f();if(v)return v}catch{} if(Date.now()-t>ms)return false;await sleep(300)}}
export class C{constructor(h){this.b='http://localhost:'+P[h]}
 async q(m,u,d){const r=await fetch(this.b+u,{method:m,headers:{'X-Partage':'1','Content-Type':'application/json',...(this.c?{Cookie:this.c}:{})},body:d===undefined?undefined:JSON.stringify(d)});let j=null;try{j=await r.json()}catch{}this.s=r.status;const sc=r.headers.get('set-cookie');if(sc)this.c=sc.split(';')[0];return j}
 async login(n,p='motdepasse1'){if(!this.old){this.sid=(await this.q('GET','/api/status')).server.id;n=n+'@'+this.sid}this.name=n;const r=await this.q('POST','/couchdb/_session',{name:n,password:p});return r&&r.ok}
 signup(u,code){return this.q('POST','/api/signup',{username:u,password:'motdepasse1',displayName:u[0].toUpperCase()+u.slice(1),code})}
 doc(db,id){return this.q('GET',`/couchdb/${db}/${encodeURIComponent(id)}`)}
 put(db,d){return this.q('PUT',`/couchdb/${db}/${encodeURIComponent(d._id)}`,d)}}
