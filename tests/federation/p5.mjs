import {C,ok,until} from './lib.mjs'; import fs from 'fs';
const {v}=JSON.parse(fs.readFileSync('st.json')); const a=new C('alice'),b=new C('bob'),d=new C('alice'); await a.login('alice'); await b.login('alice'); await d.login('david');
if(process.argv[2]==='avant'){console.log('-- réseau coupé entre Alice et les autres, modifications contradictoires');
 await b.q('POST',`/api/circles/${v}/members/${d.name}/role`,{role:'admin'}); ok(b.s===200,'Bob nomme David administrateur'); await b.q('POST',`/api/circles/${v}/members/${d.name}/role`,{role:'member'});
 await a.q('DELETE',`/api/circles/${v}/members/${d.name}`); ok(a.s===200,'Alice retire David au même moment');
 await a.q('PATCH','/api/circles/'+v,{name:'Voisins A'}); await b.q('PATCH','/api/circles/'+v,{name:'Voisins B'});
}else{console.log('-- réseau rétabli');
 const has=async c=>(await c.q('GET','/api/circles/'+v)).members.some(m=>m.name===d.name);
 ok(await until(async()=>!(await has(a))&&!(await has(b)),60000),'le retrait de David l’emporte des deux côtés');
 ok(await until(async()=>(await a.doc(v,'circle:meta')).name===(await b.doc(v,'circle:meta')).name),'même nom de groupe des deux côtés : '+(await a.doc(v,'circle:meta')).name);
 const m=await a.q('GET',`/couchdb/${v}/member:${d.name}?conflicts=true`); ok(await until(async()=>!(await a.q('GET',`/couchdb/${v}/member:${d.name}?conflicts=true`))._conflicts),'plus de conflit');
 await a.q('PATCH','/api/circles/'+v,{name:'Voisins'}); ok(await until(async()=>(await b.doc(v,'circle:meta')).name==='Voisins'),'nom remis');
}
